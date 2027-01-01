#!/usr/bin/env python3
"""Find more companies that are hiring in the region and save their job boards to boards.json.

Starts from the open "StoreSignal ATS job boards directory" (CC BY 4.0),
https://github.com/storesignalhq/ats-job-boards, and keeps the boards with enough new openings in the
places listed in config.toml. It makes a few thousand requests, so run it about twice a month, not hourly.
"""

import csv
import io
import json
import re
import sys
import tomllib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, UTC
from pathlib import Path

import signals

DIRECTORY = "https://raw.githubusercontent.com/storesignalhq/ats-job-boards/main/boards.csv"
SMALLEST = {"smartrecruiters": 1, "lever": 1, "ashby": 15, "greenhouse": 25}  # open jobs worldwide
KEEP, MIN_OPENINGS = 120, 3


def tidy(name):
    """'Careers at Tide' -> 'Tide'; 'Rubrik Job Board' -> 'Rubrik'; 'Arcesium LLC' -> 'Arcesium'."""
    name = re.sub(r"(?i)^careers at |( careers| job board| internal|_global)$", "", name.strip())
    return re.sub(
        r"(?i)[, ]+(software private limited|private limited|pvt\.? ltd\.?|limited|ltd\.?|llc|inc\.?|corp\.?)$",
        "",
        name,
    ).strip()


def openings(row, places, now):
    read = signals.BOARDS[row["ats"]][0]
    try:
        found = [
            t
            for t, place, when in read(row["slug"])
            if 0 <= (now - when).days < 30 and any(signals.has(p, place) for p in places)
        ]
        return row, len(found)
    except signals.ERRORS:
        return row, None


def main():
    cfg = tomllib.loads(Path("config.toml").read_text(encoding="utf-8"))
    rows = [
        r
        for r in csv.DictReader(io.StringIO(signals.get(DIRECTORY).decode("utf-8")))
        if int(r["open_jobs"] or 0) >= SMALLEST.get(r["ats"], 10**9)
    ]
    now, places, results = datetime.now(UTC), cfg["market"]["inside"], []
    # One small pool per service, so no single service gets many requests at once.
    pools = {ats: ThreadPoolExecutor(4) for ats in SMALLEST}
    jobs = [pools[r["ats"]].submit(openings, r, places, now) for r in rows]
    for j in jobs:
        results.append(j.result())
    failed = sum(n is None for _, n in results)
    print(f"checked {len(rows)} boards, {failed} could not be read")
    if failed > len(rows) / 2:
        return 1  # keep the last good list
    good = sorted((x for x in results if (x[1] or 0) >= MIN_OPENINGS), key=lambda x: -x[1])
    out, names = [], set()
    for r, _ in good:
        name = tidy(r["company_name"])
        if name and name.lower() not in names and len(out) < KEEP:
            names.add(name.lower())
            out.append({"company": name, "on": r["ats"], "board": r["slug"]})
    Path("boards.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(good)} companies are hiring in the region; kept {len(out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
