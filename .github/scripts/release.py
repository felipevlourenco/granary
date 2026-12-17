"""Publish one release for each squash commit on main, in commit order."""

import argparse
import os
import re
import subprocess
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


def publish():
    repository = os.environ["GITHUB_REPOSITORY"]
    published = set(output(
        "gh", "api", "--paginate", f"repos/{repository}/releases", "--jq", ".[].tag_name"
    ).splitlines())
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
        if tag in published and tag not in tags:
            raise SystemExit(f"GitHub lists {tag}, but its tag is missing from this checkout")
        if tag not in published:
            command = [
                "gh", "release", "create", tag, "--repo", repository, "--target", sha,
                "--title", tag, "--generate-notes",
            ]
            if previous:
                command.extend(["--notes-start-tag", previous])
            subprocess.run(command, check=True)
        previous = tag


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["check-title", "publish"])
    args = parser.parse_args()
    if args.command == "check-title":
        if not TITLE.fullmatch(os.environ["PR_TITLE"]):
            parser.exit(1, "Use a Conventional Commit PR title, such as feat: add a profile picker.\n")
    else:
        publish()


if __name__ == "__main__":
    main()
