"""Checks events.json, so a bad edit is caught before the site is published."""

import json
from datetime import date
from pathlib import Path

data = json.loads((Path(__file__).parent.parent / "events.json").read_text(encoding="utf-8"))
date.fromisoformat(data["checked"])
events = data["events"]
assert events
assert len({e["name"] for e in events}) == len(events), "event names must be unique"
assert [e["start"] or "9999" for e in events] == sorted(e["start"] or "9999" for e in events), (
    "keep events in date order"
)
for e in events:
    assert e["name"] and e["city"] and e["who"] and e["kind"], e
    assert e["url"].startswith("https://"), e["name"]
    assert e["fit"] in ("High", "Medium"), e["name"]
    if e["end"]:
        assert date.fromisoformat(e["start"]) <= date.fromisoformat(e["end"]), e["name"]
    elif e["start"]:
        date.fromisoformat(e["start"] + "-01")  # only the month is known
    if e.get("added"):
        date.fromisoformat(e["added"])
    if e["official"]:
        assert e["end"], e["name"] + " is marked official but has no exact date"
print(len(events), "events OK")
