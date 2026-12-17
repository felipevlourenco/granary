import unittest
from unittest.mock import patch

from release import Commit, main_commits, publish, release_plan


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
    @patch("release.output", side_effect=["v0.0.1\n", "v0.0.1\tfirst\t\n"])
    def test_publish_resumes_at_first_missing_release(self, _output, _commits, run):
        publish()
        run.assert_called_once_with([
            "gh", "release", "create", "v0.1.0", "--repo", "example/granary", "--target", "second",
            "--title", "v0.1.0", "--generate-notes", "--notes-start-tag", "v0.0.1",
        ], check=True)
