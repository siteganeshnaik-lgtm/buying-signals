"""Checks events.json, so a bad edit is caught before the site is published."""

import json
import unittest
from datetime import date
from pathlib import Path

DATA = json.loads((Path(__file__).parent.parent / "events.json").read_text(encoding="utf-8"))
EVENTS = DATA["events"]


class T(unittest.TestCase):
    def test_list(self):
        date.fromisoformat(DATA["checked"])
        self.assertTrue(EVENTS)
        names, starts = [e["name"] for e in EVENTS], [e["start"] or "9999" for e in EVENTS]
        self.assertEqual(len(set(names)), len(names), "event names must be unique")
        self.assertEqual(starts, sorted(starts), "keep events in date order")

    def test_each_event(self):
        for e in EVENTS:
            with self.subTest(e["name"]):
                self.assertTrue(e["name"] and e["city"] and e["who"] and e["kind"])
                self.assertTrue(e["url"].startswith("https://"))
                self.assertIn(e["fit"], ("High", "Medium"))
                if e["end"]:
                    self.assertLessEqual(date.fromisoformat(e["start"]), date.fromisoformat(e["end"]))
                elif e["start"]:
                    date.fromisoformat(e["start"] + "-01")  # only the month is known
                if e.get("added"):
                    date.fromisoformat(e["added"])
                if e["official"]:
                    self.assertTrue(e["end"], "marked official but has no exact date")


if __name__ == "__main__":
    unittest.main()
