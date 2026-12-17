"""Publish one release for each squash commit on main, in commit order."""

import argparse
import json
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import NamedTuple


TITLE = re.compile(
    r"(?P<type>build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)"
    r"(?:\([^()\r\n]+\))?(?P<breaking>!)?: \S.*"
)
BREAKING_FOOTER = re.compile(r"^(?:BREAKING CHANGE|BREAKING-CHANGE):[ \t]+\S", re.M)


class Commit(NamedTuple):
    sha: str
    subject: str
    body: str


def release_plan(commits):
    """Derive stable versions from the main history after its initial empty commit."""
    major, minor, patch = 0, 0, 0
    for commit in commits:
        title = TITLE.fullmatch(commit.subject)
        if (title and title["breaking"]) or BREAKING_FOOTER.search(commit.body):
            major, minor, patch = major + 1, 0, 0
        elif title and title["type"] == "feat":
            minor, patch = minor + 1, 0
        else:
            patch += 1
        yield f"v{major}.{minor}.{patch}", commit.sha


def output(*args):
    return subprocess.check_output(args, encoding="utf-8")


def main_commits():
    history = output("git", "log", "--first-parent", "--reverse", "-z", "--format=%H%x00%s%x00%b", "HEAD")
    fields = iter(history.removesuffix("\0").split("\0"))
    commits = zip(fields, fields, fields, strict=True)
    next(commits)  # The root commit establishes v0.0.0 without a release.
    return (Commit(*parts) for parts in commits)


class PendingRelease(NamedTuple):
    tag: str
    sha: str
    previous_tag: str | None
    draft: bool
    has_dmg: bool

    def dmg_path(self, directory):
        return directory / f"Granary-{self.tag}-macOS-arm64.dmg"


def pending_releases(repository):
    releases = {}
    for line in output(
        "gh", "api", "--paginate", f"repos/{repository}/releases",
        "--jq", ".[] | [.tag_name, .draft, .target_commitish] | @tsv",
    ).splitlines():
        tag, draft, target = line.split("\t")
        releases[tag] = (draft == "true", target)

    tags = {}
    for line in output(
        "git", "for-each-ref", "--format=%(refname:strip=2)%09%(objectname)%09%(*objectname)", "refs/tags"
    ).splitlines():
        tag, object_sha, peeled_sha = line.split("\t")
        tags[tag] = peeled_sha or object_sha

    previous = None
    for tag, sha in release_plan(main_commits()):
        if tag in tags and tags[tag] != sha:
            raise SystemExit(f"{tag} already points to {tags[tag]}, expected {sha}")
        if tag in releases:
            draft, target = releases[tag]
            if not draft and tag not in tags:
                raise SystemExit(f"GitHub lists {tag}, but its tag is missing from this checkout")
            if draft and tag not in tags and target != sha:
                raise SystemExit(f"Draft {tag} targets {target}, expected {sha}")
        else:
            draft = False

        if tag not in releases or draft:
            has_dmg = bool(output("git", "ls-tree", sha, "--", "desktop/make-dmg.sh").strip())
            yield PendingRelease(tag, sha, previous, draft, has_dmg)
        previous = tag


def build_dmgs(directory):
    directory = directory.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    # The release token is needed to list drafts, but not by packaging or dependency installs.
    build_env = {key: value for key, value in os.environ.items() if key not in {"GH_TOKEN", "GITHUB_TOKEN"}}
    for release in pending_releases(os.environ["GITHUB_REPOSITORY"]):
        if not release.has_dmg:
            continue
        with TemporaryDirectory(prefix="granary-release-") as source:
            archive = subprocess.check_output(["git", "archive", release.sha])
            subprocess.run(["tar", "-xf", "-"], input=archive, cwd=source, check=True)

            package = Path(source) / "package.json"
            manifest = json.loads(package.read_text())
            manifest["version"] = release.tag.removeprefix("v")
            package.write_text(json.dumps(manifest, indent=2) + "\n")

            subprocess.run(["pnpm", "install", "--frozen-lockfile"], cwd=source, env=build_env, check=True)
            subprocess.run(["pnpm", "package"], cwd=source, env=build_env, check=True)
            subprocess.run(
                ["bash", "desktop/make-dmg.sh", str(release.dmg_path(directory))],
                cwd=source, env=build_env, check=True,
            )


def publish(directory):
    repository = os.environ["GITHUB_REPOSITORY"]
    for release in pending_releases(repository):
        tag = release.tag
        asset = release.dmg_path(directory)
        if release.has_dmg:
            if not asset.is_file():
                raise SystemExit(f"Missing release asset: {asset}")
            subprocess.run(["xcrun", "stapler", "validate", str(asset)], check=True)
        if not release.draft:
            command = [
                "gh", "release", "create", tag, "--repo", repository, "--target", release.sha,
                "--title", tag, "--generate-notes",
            ]
            if release.previous_tag:
                command.extend(["--notes-start-tag", release.previous_tag])
            if release.has_dmg:
                command.append("--draft")
            subprocess.run(command, check=True)
        if release.has_dmg:
            subprocess.run(["gh", "release", "upload", tag, str(asset), "--repo", repository, "--clobber"], check=True)
        if release.draft or release.has_dmg:
            subprocess.run(["gh", "release", "edit", tag, "--repo", repository, "--draft=false"], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["check-title", "build-dmgs", "publish"])
    parser.add_argument("assets_dir", type=Path, nargs="?")
    args = parser.parse_args()
    if args.command == "check-title":
        if not TITLE.fullmatch(os.environ["PR_TITLE"]):
            parser.exit(1, "Use a Conventional Commit PR title, such as feat: add a profile picker.\n")
    elif args.assets_dir is None:
        parser.error("build-dmgs and publish require an assets directory")
    elif args.command == "build-dmgs":
        build_dmgs(args.assets_dir)
    else:
        publish(args.assets_dir)


if __name__ == "__main__":
    main()
