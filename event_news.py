"""Spots newly announced South India events in news headlines.

signals.py calls find() on every update. Results are leads to check, kept apart from the checked list in events.json.
"""

import re
import time
import urllib.parse
from datetime import date, timedelta

from signals import ERRORS, get, parse_news

PLACES = '(Chennai OR Bengaluru OR Hyderabad OR Kochi OR Coimbatore OR Visakhapatnam OR Mysuru OR Mangaluru OR Kerala OR "Tamil Nadu" OR Karnataka OR Telangana)'
SEARCHES = [
    '(expo OR exhibition OR "trade fair" OR "trade show") ("to host" OR "to be held" OR 2027 OR 2028)',
    '(summit OR conclave) ("to host" OR "to be held" OR "set to" OR 2027 OR 2028)',
    '(conference OR convention) ("to host" OR "to be held" OR "will host")',
    '("HR conclave" OR "HR summit" OR "HR conference" OR "people summit" OR "talent summit")',
    '("GCC summit" OR "GCC conclave" OR "startup summit" OR "tech summit" OR "investors meet")',
    "(CII OR FICCI OR NASSCOM OR TiE OR BNI OR CREDAI) (summit OR conclave OR expo OR conference)",
]
CITIES = {
    "Bengaluru": ["Bangalore"],
    "Chennai": [],
    "Hyderabad": [],
    "Kochi": ["Cochin"],
    "Coimbatore": [],
    "Visakhapatnam": ["Vizag"],
    "Vijayawada": [],
    "Mysuru": ["Mysore"],
    "Mangaluru": ["Mangalore"],
    "Hubballi": [],
    "Madurai": [],
    "Tiruppur": ["Tirupur"],
    "Tiruchirappalli": ["Trichy"],
    "Kozhikode": ["Calicut"],
    "Thrissur": [],
    "Thiruvananthapuram": ["Trivandrum"],
    "Puducherry": [],
    "Tirupati": [],
    "Warangal": [],
    "Kerala": ["Keralam"],
    "Tamil Nadu": [],
    "Karnataka": [],
    "Telangana": [],
    "Andhra Pradesh": ["Andhra"],
}
KIND = r"expo|exhibitions?|summit|conclave|conference|convention|trade (?:fair|show)|investors meet|techfest"
FUTURE = r"to host|to be held|will host|to hold|set to|to take place|upcoming|announces?|unveils?|registrations?"
PAST = (
    r"conclude[sd]?|hosted|highlights|kick(?:s|ed)? off|began|begins|inaugurate[sd]?|opens? in|(?<!be )held in|wraps? up|traffic|"
    r"diversions?|today|tomorrow|this weekend|on (?:mon|tues|wednes|thurs|fri|satur|sun)day|arrest\w*|dies|murder|temple|police|cricket|film|wedding|abvp|party|congress|bjp|dmk"
)
MONTHS = {m: i + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split())}
MONTH = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?"
DAY, TO = r"(\d{1,2})(?:st|nd|rd|th)?", r"(?:\s*(?:-|–|to|and|&|,)\s*(\d{1,2})(?:st|nd|rd|th)?\b)?"
YEAR = r"(?:,?\s*(20\d\d))?"
GENERIC = set(
    "the a an of for and in on at to its with from by india indian south international global national annual edition "
    "expo exhibition summit conclave conference convention trade fair show awards host held day two three day".split()
)


def when(title, published):
    """The dates a headline names, or None. A date with no year means the next one after publication."""
    for pattern, order in (
        (rf"(?i)\b{MONTH}\s+{DAY}\b{TO}{YEAR}", (0, 1, 2)),
        (rf"(?i)\b{DAY}{TO}\s+{MONTH}{YEAR}", (2, 0, 1)),
    ):
        m = re.search(pattern, title)
        if not m:
            continue
        g = m.groups()
        month, first, last = MONTHS[g[order[0]][:3].lower()], int(g[order[1]]), int(g[order[2]] or g[order[1]])
        try:
            start = date(int(g[3] or published.year), month, first)
            if not g[3] and start < published:
                start = date(start.year + 1, month, first)
                if (start - published).days > 300:
                    return None  # the headline is about something just past
            end = start.replace(day=last) if last >= first else start
        except ValueError:
            continue
        return start, end
    return None


def city(title):
    return next(
        (c for c, also in CITIES.items() if any(re.search(rf"(?i)\b{re.escape(n)}\b", title) for n in [c, *also])), None
    )


def words(name):
    places = {w.lower() for c, also in CITIES.items() for n in [c, *also] for w in n.split()}
    return {
        w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in GENERIC | places and not re.fullmatch(r"\d+", w)
    }


def known(title, events):
    """True if the checked list already has this event."""
    have = words(title)
    for e in events:
        w = words(e["name"])
        if w and len(w & have) >= max(1, round(len(w) * 0.7)):
            return True
    return False


def read(item, now):
    """Turn a headline into an event lead, or None."""
    title, published = item["title"], item["date"].date()
    place = city(title)
    if not place or not re.search(rf"(?i)\b(?:{KIND})\b", title) or re.search(rf"(?i)\b(?:{PAST})\b", title):
        return None
    dates = when(title, published)
    if dates:
        if dates[1] < now.date() or dates[0] > now.date() + timedelta(days=400):
            return None
    elif (now.date() - published).days > 30 or not (
        re.search(rf"(?i)\b(?:{FUTURE})\b", title)
        and not re.search(rf"\b{now.year - 1}\b", title)
        or re.search(rf"\b{now.year + 1}\b", title)
    ):
        return None
    return {
        "title": title,
        "city": place,
        "start": dates and dates[0].isoformat(),
        "end": dates and dates[1].isoformat(),
        "source": item["source"],
        "url": item["url"],
        "published": published.isoformat(),
    }


def organisers(events, now, count=4):
    """Searches for a few organisers already on the list, a different few each hour, so the search widens as the list grows."""
    names = sorted(
        {re.split(r",| with | and |\(", e.get("organiser") or "")[0].strip().replace('"', "") for e in events} - {""}
    )
    first = int(now.timestamp() // 3600) * count
    return [
        f'"{names[(first + i) % len(names)]}" (expo OR exhibition OR summit OR conclave OR conference OR fair)'
        for i in range(min(count, len(names)))
    ]


def find(events, now, fetch=get, pause=1):
    """Return (leads, number of searches that failed)."""
    leads, found, failed = [], [], 0
    for s in SEARCHES + organisers(events, now):
        url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
            {"q": f"when:45d {s} {PLACES}", "hl": "en-IN", "gl": "IN", "ceid": "IN:en"}
        )
        try:
            items = list(parse_news(fetch(url)))
        except ERRORS:
            failed += 1
            continue
        finally:
            time.sleep(pause)
        leads += [lead for i in items if (lead := read(i, now))]
    for lead in sorted(leads, key=lambda f: not f["start"]):  # keep the headline that names the dates
        if not lead["url"].startswith("https://") or known(lead["title"], events):
            continue
        mine = words(lead["title"])
        if not any(
            f["city"] == lead["city"]
            and (
                f["start"]
                and f["start"] == lead["start"]
                or len(mine & words(f["title"])) >= 0.5 * min(len(mine), len(words(f["title"])) or 1)
            )
            for f in found
        ):
            found.append(lead)
    return sorted(found, key=lambda f: (f["start"] or "9999", f["published"]))[:40], failed
