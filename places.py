#!/usr/bin/env python3
"""Make web/places.json: schools, colleges, hospitals and offices in South India that publish a phone, website or email.

The data is from OpenStreetMap (https://www.openstreetmap.org/copyright), under the Open Database Licence, read
through the public Overpass servers. Those are shared and free, so run this about once a month, not hourly.
"""

import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, UTC
from pathlib import Path

SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"]
STATES = {
    "Tamil Nadu": ["IN-TN"],
    "Karnataka": ["IN-KA"],
    "Kerala": ["IN-KL"],
    "Telangana": ["IN-TS", "IN-TG"],
    "Andhra Pradesh": ["IN-AP"],
    "Puducherry": ["IN-PY"],
}
KINDS = {"college": "College", "university": "College", "hospital": "Hospital", "school": "School"}
CITIES = {
    "Chennai": (13.08, 80.27),
    "Coimbatore": (11.02, 76.96),
    "Hosur": (12.74, 77.83),
    "Madurai": (9.93, 78.12),
    "Tiruchirappalli": (10.79, 78.70),
    "Vellore": (12.92, 79.13),
    "Salem": (11.66, 78.15),
    "Tiruppur": (11.11, 77.34),
    "Erode": (11.34, 77.72),
    "Thanjavur": (10.79, 79.14),
    "Tirunelveli": (8.71, 77.76),
    "Puducherry": (11.94, 79.81),
    "Kochi": (9.96, 76.29),
    "Thiruvananthapuram": (8.52, 76.94),
    "Kozhikode": (11.26, 75.78),
    "Thrissur": (10.53, 76.21),
    "Kollam": (8.89, 76.61),
    "Kannur": (11.87, 75.37),
    "Bengaluru": (12.97, 77.59),
    "Mysuru": (12.30, 76.64),
    "Mangaluru": (12.91, 74.86),
    "Hubballi": (15.36, 75.12),
    "Belagavi": (15.85, 74.50),
    "Davanagere": (14.46, 75.92),
    "Hyderabad": (17.39, 78.49),
    "Warangal": (17.97, 79.59),
    "Visakhapatnam": (17.69, 83.22),
    "Vijayawada": (16.51, 80.65),
    "Tirupati": (13.63, 79.42),
    "Guntur": (16.31, 80.44),
    "Nellore": (14.44, 79.99),
}
NEAR_KM = 35
CONTACT = (
    "phone",
    "contact:phone",
    "contact:mobile",
    "mobile",
    "website",
    "contact:website",
    "url",
    "email",
    "contact:email",
)


def query(codes):
    areas = "".join(f'area["ISO3166-2"="{c}"];' for c in codes)
    # Only places with a way to reach them. A bare name on a map is no lead.
    wants = "".join(
        f'nwr["name"][{what}]["{key}"](area.a);'
        for key in CONTACT
        for what in ('"amenity"~"^(college|university|hospital|school)$"', '"office"~"^(company|it)$"')
    )
    return f"[out:json][timeout:170];({areas})->.a;({wants});out center tags;"


def ask(text):
    problem = None
    for turn in range(4):
        try:
            req = urllib.request.Request(
                SERVERS[turn % 2],
                urllib.parse.urlencode({"data": text}).encode(),
                {"User-Agent": "buying-signals/0.1 (monthly list)"},
            )
            with urllib.request.urlopen(req, timeout=200) as r:
                answer = json.loads(r.read())
            if not answer.get("remark"):  # a remark means that the server gave up half way
                return answer["elements"]
            problem = "incomplete answer"
        except (OSError, ValueError, KeyError) as e:
            problem = f"{type(e).__name__} {getattr(e, 'code', '')}".strip()
        time.sleep(20 * (turn + 1))
    raise RuntimeError(problem)


def city(lat, lon, tags):
    km = lambda c: math.hypot((lat - c[0]) * 111, (lon - c[1]) * 111 * math.cos(math.radians(lat)))
    name = min(CITIES, key=lambda n: km(CITIES[n]))
    return (
        name if km(CITIES[name]) <= NEAR_KM else (tags.get("addr:city") or tags.get("addr:district") or "").strip()[:40]
    )


def phone(tags):
    for key in ("phone", "contact:phone", "contact:mobile", "mobile"):
        for part in re.split(r"[;,/]", tags.get(key, "")):
            d = re.sub(r"\D", "", part).lstrip("0")
            d = d if d.startswith("91") and len(d) == 12 else "91" + d if len(d) == 10 else ""
            if d:
                return f"+91 {d[2:7]} {d[7:]}"
    return ""


def website(tags):
    raw = (tags.get("website") or tags.get("contact:website") or tags.get("url") or "").split(";")[0].strip()
    raw = re.sub(r"(?i)^(https?:)?//", "", raw)
    return (
        "https://" + raw
        if re.fullmatch(r"[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:\d+)?(/[^\s\"<>]*)?", raw) and len(raw) < 200
        else ""
    )


def email(tags):
    raw = (tags.get("email") or tags.get("contact:email") or "").split(";")[0].strip().lower()
    return raw if re.fullmatch(r"[^\s@<>\"]+@[a-z0-9.-]+\.[a-z]{2,}", raw) else ""


def tidy(elements):
    """One row per place: name, kind, city, phone, website, email, latitude, longitude."""
    out = {}
    for e in elements:
        t, at = e.get("tags", {}), e.get("center") or e
        name = (t.get("name:en") or t.get("name") or "").strip()[:100]
        if not name or "lat" not in at or not re.search(r"[A-Za-z]{3}", name):
            continue
        kind = KINDS.get(t.get("amenity"), "Office")
        row = [
            name,
            kind,
            city(at["lat"], at["lon"], t),
            phone(t),
            website(t),
            email(t),
            round(at["lat"], 4),
            round(at["lon"], 4),
        ]
        if not any(row[3:6]):
            continue
        key = (name.lower(), row[2])
        # The same place is often drawn twice, as a point and as a building. Keep the one that says more.
        if key not in out or sum(map(bool, row[3:6])) > sum(map(bool, out[key][3:6])):
            out[key] = row
    return sorted(out.values(), key=lambda r: (-sum(map(bool, r[3:6])), r[0].lower()))


def main():
    elements, failed = [], []
    for state, codes in STATES.items():
        try:
            found = ask(query(codes))
            print(f"{state}: {len(found)}")
            elements += found
            if not found:
                failed.append(state)
        except RuntimeError as e:
            print(f"::warning::{state} could not be read: {e}")
            failed.append(state)
        time.sleep(10)
    if failed:
        return 1  # keep the last whole list
    rows = tidy(elements)
    Path("web/places.json").write_text(
        json.dumps(
            {
                "updated": datetime.now(UTC).isoformat(),
                "source": "OpenStreetMap contributors, ODbL",
                "places": rows,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"{len(rows)} places kept")
    return 0


if __name__ == "__main__":
    sys.exit(main())
