#!/usr/bin/env python3
"""Round birthdays of well-known companies in South India, from Wikidata.

  python3 founded.py     makes founded.json again; places.yml runs it once a month

signals.py then reads founded.json in every update and turns a round birthday that is near into a "Milestone".
Wikidata is free for any use (CC0). It knows a few hundred larger companies here, not the small ones.
"""

import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, UTC
from pathlib import Path

FILE = Path("founded.json")
STATES = {
    "Karnataka": "Q1185",
    "Tamil Nadu": "Q1445",
    "Kerala": "Q1186",
    "Telangana": "Q677037",
    "Andhra Pradesh": "Q1159",
    "Puducherry": "Q66743",
}
# Everything with its head office in the state and a founding date that is known to the year at least.
QUERY = """SELECT ?x ?xLabel ?born ?exact ?cityLabel (GROUP_CONCAT(DISTINCT ?k; separator="|") AS ?kinds) WHERE {
  ?city wdt:P131* wd:%s . ?x wdt:P159 ?city ; p:P571/psv:P571 ?when .
  ?when wikibase:timeValue ?born ; wikibase:timePrecision ?exact . FILTER(?exact >= 9)
  FILTER NOT EXISTS { ?x wdt:P576 ?closed }
  OPTIONAL { ?x wdt:P31/rdfs:label ?k . FILTER(LANG(?k) = "en") }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} GROUP BY ?x ?xLabel ?born ?exact ?cityLabel"""
BUYERS = re.compile(
    r"business|company|enterprise|\bbank\b|universit|college|school|hospital|airline|manufacturer|retail|chain|limited|factory|hotel|developer"
)
OTHERS = re.compile(
    r"government|political|diocese|consulate|religio|football|cricket|film|record label|park|"
    r"\b(films?|movies|pictures|productions|cinema|substation)\b",
    re.I,
)
AHEAD = 90  # days before the birthday when it becomes a lead


def round_age(age):
    return age in (10, 15, 20, 25, 30, 40, 50, 60, 75) or (age >= 100 and age % 25 == 0)


def tidy(found):
    """One line per company: name, founded (2001 or 2001-04-12), city."""
    out = {}
    for b in found:
        v = {k: x["value"] for k, x in b.items() if k != "state"}
        name = v.get("xLabel", "")
        if not name or re.fullmatch(r"Q\d+", name) or v["born"].startswith("-"):
            continue
        kinds = v.get("kinds", "")
        if not BUYERS.search(kinds) or OTHERS.search(kinds + " " + name):
            continue
        born = v["born"][:10] if v["exact"] == "11" else v["born"][:4]
        if len(born) > len(out.get(name, [""] * 2)[1]):
            out[name] = [name, born, v.get("cityLabel", ""), b["state"]]
    return sorted(out.values())


def rows(cfg, now, file=FILE):
    """Milestones in the next months: on the day when it is known, otherwise during the year."""
    try:
        known = json.loads(Path(file).read_text(encoding="utf-8"))["companies"]
    except (OSError, ValueError, KeyError):
        return []
    import signals

    weight = next((s["weight"] for s in cfg["signal"] if s["name"] == "Milestone"), 45)
    today, out = now.date(), []
    for name, born, city, state in known:
        where = signals.places(city, cfg["market"]) or [state]
        if len(born) == 10:
            y, m, d = map(int, born.split("-"))
            days = [date(today.year + n, m, 28 if (m, d) == (2, 29) else d) for n in (0, 1)]
            day = next(x for x in days if x >= today)
            age, near = day.year - y, (day - today).days <= AHEAD
            when, seen = f"on {day.day} {day:%B %Y}", day - timedelta(days=AHEAD)
        else:
            # Only the year is known, so it is a lead in the first half of it, while plans are still open.
            day, age, near = date(today.year, 12, 31), today.year - int(born), today.month <= 6
            when, seen = f"in {today.year}", date(today.year, 1, 1)
        if near and round_age(age) and name and where:
            out.append(
                {
                    "score": weight + 20 * (len(born) == 10),
                    "signal": "Milestone",
                    "company": name,
                    "people": 0,
                    "title": f"{name} turns {age} {when}",
                    "why": f"{age} years {when}, founded in {born[:4]} according to Wikidata, so check the year",
                    "source": "Wikidata",
                    # The day it became a lead, so that it makes room for fresher news as time goes by.
                    "date": f"{seen}T00:00:00+00:00",
                    "url": "https://www.wikidata.org/w/index.php?" + urllib.parse.urlencode({"search": name}),
                    "places": where,
                }
                | ({"due": day.isoformat()} if len(born) == 10 else {})
            )
    return out


def main():
    found = []
    for state, q in STATES.items():
        url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": QUERY % q, "format": "json"})
        req = urllib.request.Request(url, headers={"User-Agent": "buying-signals/0.1 (monthly list)"})
        with urllib.request.urlopen(req, timeout=90) as r:
            found += [b | {"state": state} for b in json.loads(r.read())["results"]["bindings"]]
        time.sleep(1)
    found = tidy(found)
    if len(found) < 50:
        print(f"::warning::Wikidata gave only {len(found)} companies, so the last list stays")
        return 1
    FILE.write_text(
        json.dumps(
            {"updated": datetime.now(UTC).date().isoformat(), "source": "Wikidata, CC0", "companies": found},
            ensure_ascii=False,
            indent=0,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"{len(found)} companies with a founding date")
    return 0


if __name__ == "__main__":
    sys.exit(main())
