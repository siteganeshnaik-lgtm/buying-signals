import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
import event_history as h


def event(name, start="2027-01-05", **more):
    return {"name": name, "start": start, "end": start, "city": "Kochi", "venue": "Hall", "official": False} | more


class History(unittest.TestCase):
    def test_compare(self):
        got = h.compare(
            [event("A"), event("B"), event("C")],
            [event("A", "2027-02-01"), event("B", official=True), event("D")],
            "2026-12-25",
        )
        self.assertEqual(
            [(c["name"], c["what"]) for c in got],
            [
                ("1 new event", "D"),
                ("A", "dates changed, was 2027-01-05, now 2027-02-01"),
                ("B", "date now checked with the organiser"),
                ("C", "taken off the list"),
            ],
        )

    def test_reads_versions_from_git(self):
        here = os.getcwd()
        with tempfile.TemporaryDirectory() as folder:
            os.chdir(folder)
            try:
                run = lambda *a: subprocess.run(
                    ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", *a],
                    check=True,
                    capture_output=True,
                )
                run("init")
                for text in (
                    json.dumps({"events": [event("A")]}),
                    "broken",
                    json.dumps({"events": [event("A", venue="Big hall")]}),
                ):
                    Path("events.json").write_text(text)
                    run("add", "."), run("commit", "-m", "x")
                self.assertEqual([c["what"] for c in h.changes()], ["venue changed, was Hall, now Big hall"])
            finally:
                os.chdir(here)


if __name__ == "__main__":
    unittest.main()
