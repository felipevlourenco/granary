import hashlib
import json
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import call, patch

from release import Commit, PendingRelease, build_assets, main_commits, publish, release_plan


class ReleasePlanTests(unittest.TestCase):
    def test_every_commit_bumps_one_version(self):
        messages = [
            ("chore: configure CI", ""),
            ("feat(desktop): add profiles", ""),
            ("docs: explain profiles", ""),
            ("fix!: change the profile format", ""),
            ("fix: correct the date", ""),
            ("feat: add invoice reminders", ""),
            ("refactor: revise the snapshot parser", "BREAKING CHANGE: use snapshot v2"),
        ]
        commits = [Commit(str(index), *message) for index, message in enumerate(messages)]

        self.assertEqual(list(release_plan(commits)), [
            ("v0.0.1", "0"), ("v0.1.0", "1"), ("v0.1.1", "2"), ("v1.0.0", "3"),
            ("v1.0.1", "4"), ("v1.1.0", "5"), ("v2.0.0", "6"),
        ])

    @patch("release.output", return_value="root\0feat: initial commit\0\0"
           "commit\0fix: repair release notes\0Multiple lines\n\nSigned-off-by: Example\n\0")
    def test_root_is_excluded_and_multiline_bodies_survive(self, _output):
        self.assertEqual(list(main_commits()), [
            Commit("commit", "fix: repair release notes", "Multiple lines\n\nSigned-off-by: Example\n"),
        ])

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": "example/granary"})
    @patch("release.subprocess.run")
    @patch("release.main_commits", return_value=[
        Commit("first", "chore: configure CI", ""),
        Commit("second", "feat: add profiles", ""),
    ])
    @patch("release.output", side_effect=["v0.0.1\tfalse\tmain\n", "v0.0.1\tfirst\t\n", ""])
    def test_publish_resumes_at_first_missing_release(self, _output, _commits, run):
        publish(Path("assets"))
        run.assert_called_once_with([
            "gh", "release", "create", "v0.1.0", "--repo", "example/granary", "--target", "second",
            "--title", "v0.1.0", "--generate-notes", "--notes-start-tag", "v0.0.1",
        ], check=True)

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": "example/granary"})
    @patch("release.subprocess.run")
    @patch("release.pending_releases")
    def test_dmg_must_exist_before_creating_a_release(self, pending, run):
        release = PendingRelease("v0.3.1", "commit", "v0.3.0", False, True)
        pending.return_value = [release]
        with TemporaryDirectory() as directory:
            with self.assertRaisesRegex(SystemExit, "Missing release asset"):
                publish(Path(directory))
        run.assert_not_called()

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": "example/granary"})
    @patch("release.subprocess.run")
    @patch("release.pending_releases")
    def test_uploads_dmg_before_publishing_and_can_resume_a_draft(self, pending, run):
        release = PendingRelease("v0.3.1", "commit", "v0.3.0", False, True)
        with TemporaryDirectory() as directory:
            path = Path(directory)
            asset = release.dmg_path(path)
            asset.touch()
            pending.return_value = [release]
            publish(path)

            validate = call(["xcrun", "stapler", "validate", str(asset)], check=True)
            create = call([
                "gh", "release", "create", "v0.3.1", "--repo", "example/granary", "--target", "commit",
                "--title", "v0.3.1", "--generate-notes", "--notes-start-tag", "v0.3.0", "--draft",
            ], check=True)
            upload = call(["gh", "release", "upload", "v0.3.1", str(asset), "--repo", "example/granary", "--clobber"], check=True)
            edit = call(["gh", "release", "edit", "v0.3.1", "--repo", "example/granary", "--draft=false"], check=True)
            self.assertEqual(run.call_args_list, [validate, create, upload, edit])

            run.reset_mock()
            pending.return_value = [release._replace(draft=True)]
            publish(path)
            self.assertEqual(run.call_args_list, [validate, upload, edit])

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": "example/granary"})
    @patch("release.subprocess.run", side_effect=subprocess.CalledProcessError(1, ["xcrun", "stapler"]))
    @patch("release.pending_releases")
    def test_refuses_to_publish_an_unstapled_dmg(self, pending, run):
        release = PendingRelease("v0.3.2", "commit", "v0.3.1", False, True)
        with TemporaryDirectory() as directory:
            path = Path(directory)
            asset = release.dmg_path(path)
            asset.touch()
            pending.return_value = [release]
            with self.assertRaises(subprocess.CalledProcessError):
                publish(path)
            run.assert_called_once_with(["xcrun", "stapler", "validate", str(asset)], check=True)

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": "example/granary"})
    @patch("release.subprocess.run")
    @patch("release.pending_releases")
    def test_publishes_the_update_feed_and_archive_with_the_installer(self, pending, run):
        release = PendingRelease("v0.4.0", "commit", "v0.3.2", True, True, True)
        pending.return_value = [release]
        with TemporaryDirectory() as directory:
            path = Path(directory)
            dmg = release.dmg_path(path)
            dmg.touch()
            zip_path = release.zip_path(path)
            feed = path / "Granary-macOS-arm64-updates.json"
            with self.assertRaisesRegex(SystemExit, r"Missing release asset: .*\.zip"):
                publish(path)
            run.assert_called_once_with(["xcrun", "stapler", "validate", str(dmg)], check=True)
            run.reset_mock()

            contents = b"fixture app archive"
            zip_path.write_bytes(contents)
            publish(path)
            self.assertEqual(json.loads(feed.read_text()), {
                "currentRelease": "0.4.0",
                "releases": [{
                    "version": "0.4.0",
                    "updateTo": {
                        "version": "0.4.0",
                        "url": "https://github.com/example/granary/releases/download/v0.4.0/Granary-v0.4.0-macOS-arm64.zip",
                        "sha256": hashlib.sha256(contents).hexdigest(),
                        "size": len(contents),
                    },
                }],
            })
            self.assertEqual(run.call_args_list, [
                call(["xcrun", "stapler", "validate", str(dmg)], check=True),
                call(["gh", "release", "upload", "v0.4.0", str(dmg), str(zip_path), str(feed),
                      "--repo", "example/granary", "--clobber"], check=True),
                call(["gh", "release", "edit", "v0.4.0", "--repo", "example/granary", "--draft=false", "--latest"], check=True),
            ])

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": "example/granary"})
    @patch("release.subprocess.check_output", return_value=b"archive")
    @patch("release.subprocess.run")
    @patch("release.pending_releases")
    def test_build_marks_update_capable_packages_and_keeps_old_release_scripts_compatible(
        self, pending, run, _archive,
    ):
        installer_only = PendingRelease("v0.3.2", "old", None, False, True)
        with_update = PendingRelease("v0.4.0", "new", installer_only.tag, False, True, True)
        pending.return_value = [installer_only, with_update]
        manifests = []
        commands = []

        def fake_run(command, *, cwd, **_kwargs):
            manifest = Path(cwd) / "package.json"
            if command[0] == "tar":
                manifest.write_text('{"name": "granary", "version": "0.2.0"}')
            elif command == ["pnpm", "package"]:
                manifests.append(json.loads(manifest.read_text()))
            elif command[0] == "bash":
                commands.append(command)

        run.side_effect = fake_run
        with TemporaryDirectory() as directory:
            path = Path(directory).resolve()
            build_assets(path)
            self.assertEqual(manifests, [
                {"name": "granary", "version": "0.3.2"},
                {"name": "granary", "version": "0.4.0", "granaryRelease": True},
            ])
            self.assertEqual(commands, [
                ["bash", "desktop/make-dmg.sh", str(installer_only.dmg_path(path))],
                ["bash", "desktop/make-dmg.sh", str(with_update.dmg_path(path)), str(with_update.zip_path(path))],
            ])
