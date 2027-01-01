#!/usr/bin/env python3
"""Find public buying signals, score them, and build the web app's data file.

  SITE_PASSWORD=... python3 signals.py     writes build/payload.json for the app's server (see publish.py)
  python3 signals.py --csv signals.csv     writes a plain spreadsheet instead

Needs Python 3.11+. Building the site also needs the `cryptography` package.
"""

import argparse
import base64
import csv
import html
import json
import math
import os
import re
import subprocess
import sys
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, UTC
from email.utils import parsedate_to_datetime
from pathlib import Path

ATOM = "{http://www.w3.org/2005/Atom}"
VERBS = (
    r"raises?|raised|secures?|secured|bags|closes|opens|expands|enters|launches|"
    r"appoints|names|plans|to hire|to open|to expand|hires|gets|receives|announces|sets up|to set up|acquires|inaugurates|"
    r"to add|to recruit|will hire|celebrates|completes|marks|ramps up|doubles|leases|takes up|picks up|elevates|ropes in|"
    r"inaugurated|unveils|introduces|forays|signs|to launch|to build|to develop|to start|rolls out|hands over|debuts|adds|sells|launched|merges|to merge|to acquire|wins|earns|recogni[sz]ed|certified|is now|is (?:a )?great place|named|commissions|begins work|to invest|picks"
)


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "buying-signals/0.1"})
    for wait in (20, 40, None):
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429 or wait is None:
                raise
            time.sleep(wait)  # asked to slow down


def ungarble(s):
    """Some newspapers publish broken headlines, such as "â‚¹820 Crore" for "₹820 Crore"."""

    def repair(m):
        try:
            return m[0].encode("cp1252").decode()
        except UnicodeError:
            return m[0]

    return re.sub(r"[ÂÃ][^\x00-\x7f]|â[^\x00-\x7f]{2}", repair, s)


def strip_tags(s):
    return re.sub(r"\s+", " ", ungarble(html.unescape(re.sub(r"<[^>]+>", " ", s or "")))).strip()


def parse_news(data):
    for i in ET.fromstring(data).iter("item"):
        source = i.findtext("source") or ""
        title = strip_tags(i.findtext("title"))
        if source and title.endswith(" - " + source):
            title = title[: -len(source) - 3]
        yield {
            "title": title,
            "url": i.findtext("link") or "",
            "text": "",
            "date": parsedate_to_datetime(i.findtext("pubDate")),
            "source": urllib.parse.urlsplit(source).hostname.removeprefix("www.")
            if re.match(r"https?://\w", source)
            else source or "Google News",
        }


def parse_reddit(data):
    for e in ET.fromstring(data).iter(ATOM + "entry"):
        when = e.findtext(ATOM + "published") or e.findtext(ATOM + "updated")
        if not when:  # subreddit suggestions carry no post date
            continue
        yield {
            "title": strip_tags(e.findtext(ATOM + "title")),
            "url": e.find(ATOM + "link").get("href"),
            "text": strip_tags(e.findtext(ATOM + "content")),
            "date": datetime.fromisoformat(when),
            "source": "Reddit",
        }


def parse_hn(data):
    for h in json.loads(data)["hits"]:
        text = strip_tags(h.get("comment_text") or h.get("story_text"))
        yield {
            "title": h.get("title") or text[:140],
            "text": text,
            "source": "Hacker News",
            "url": f"https://news.ycombinator.com/item?id={h['objectID']}",
            "date": datetime.fromtimestamp(h["created_at_i"], UTC),
        }


def requests_for(signal, market):
    days, q = signal.get("days", market["max_age_days"]), urllib.parse.urlencode
    lang, country = market["language"], market["country"]
    # Google reads only about the first 32 words of a search, so the days come first and the region is asked for in parts.
    for s, place in ((s, p) for s in signal.get("news", []) for p in market.get("parts") or [market["place"]]):
        yield (
            "Google News",
            parse_news,
            "https://news.google.com/rss/search?"
            + q(
                {
                    "q": f"when:{days}d {s} {place}",
                    "hl": f"{lang}-{country}",
                    "gl": country,
                    "ceid": f"{country}:{lang}",
                }
            ),
        )
    for s in signal.get("reddit", []):
        yield "Reddit", parse_reddit, "https://www.reddit.com/search.rss?" + q({"q": s, "sort": "new", "t": "week"})
    for s in signal.get("hackernews", []):
        yield (
            "Hacker News",
            parse_hn,
            "https://hn.algolia.com/api/v1/search_by_date?"
            + q(
                {
                    "query": s,
                    "tags": "(story,comment)",
                    "advancedSyntax": "true",
                    "hitsPerPage": 30,
                    "numericFilters": f"created_at_i>{int(time.time()) - days * 86400}",
                }
            ),
        )


def has(word, text):
    return re.search(r"(?<!\w)" + re.escape(word) + r"(?!\w)", text, re.I) is not None


def company(title):
    """Best guess from a headline such as 'Acme raises $2M'. Blank when unsure."""
    # 'WeWork leases 3 lakh sq ft to Amgen Technology': the one moving in is the buyer, not the landlord.
    if tenant := re.search(
        r"(?i:\bleases\b.*?\b(?:sq\.? ?ft|square feet|office|space)\b.*?\bto) ((?:[A-Z][\w&.'’-]*)(?: (?:[A-Z&][\w&.'’-]*))*)",
        title,
    ):
        return tenant[1].rstrip(".")
    m = re.match(rf"(?i)(?:\{{.*?\}}\s*)?(.{{2,60}}?)\s+(?:{VERBS})\b", title)
    if not m:
        return ""
    name = re.sub(
        r"\b(University|Institute|College|Academy|Bank) of (?=[A-Z])", "\\1\x01of\x01", m[1].split(": ")[-1]
    )  # keeps the name in one piece
    first, comma, rest = name.partition(", ")
    # 'Acme, a Pune start-up, raises' starts with the name; 'After 18 months, Acme raises' ends with it.
    name = name.split(", ")[-1] if comma and re.match(r"(?i)(after|in|with|as|from|at)\b", first) else first
    name = re.sub(r"\b(Resort|Hotel|Hotels|Resorts) and (?=Spa\b)", "\\1\x01and\x01", name)
    name = re.sub(r"^(?:.*\b(?i:start-up|startup|firm|platform|company|maker|brand)\s+)(?=[A-Z0-9])", "", name)
    name = re.sub(r"^\S+(?:[’']s|-owned|-backed|-based|-bound|-run)\s+(?=[A-Z])", "", name)
    # In 'Jaipur healthtech Zoomedo' the name follows the lowercase word; in 'MCIA looking' it comes before.
    runs = [x.strip() for x in re.split(r"(?:(?<=\s)|^)[a-z]+(?=\s|$)", name) if x.strip()]
    name = runs[-1].strip(" ,:'\"") if runs else ""
    name = name.replace("\x01", " ")
    name = re.sub(r"^.*\b[A-Za-z]{4,}\. (?=[A-Z])", "", name)  # 'Movements. Fernandez Hospital'
    name = re.sub(r"(\s+(CEO|CFO|MD|chairman|founder|subsidiary)|(-led)?\s+JV)$", "", name, flags=re.I)
    # A politician, a crowd or a whole sentence, not one company.
    if re.search(
        r"(?i)\b(CM|minister|companies|firms|startups|giants|majors?|rush|rewrites|set|1st|first)$|\b(CM|minister|rewrites|giants)\b",
        name,
    ):
        return ""
    # Not buyers: people who cut ribbons, sums of money, and words too general to be a name. '3M', '1mg' and 'Union Bank' are names.
    if re.match(
        r"(?i)(cm|pm|mp|dy|deputy|chief|mayor|governor|collector|president|actor|minister|union(?! bank))\b|([₹$]|\d[\d,.]*(?:\W|$)|rs\.?\s|inr\s|usd\s)|(new |private |the |city |us |uk |india )?"
        r"(hospital|hospitals|school|schools|college|university|hotel|hotels|ivf|spa|developer|developers|builder|company|firm|bank|startup|group|realty)$",
        name,
    ):
        return ""
    if len(name.split()) > 5 or re.match(
        r"(?i)(this|these|why|how|when|india|india[’']s|indian|govt|guv)$|this\s|(government|govt|state)-|.*-based$|.*[’']s$",
        name,
    ):
        return ""
    return name


def same_company(a, b):
    """'Norton' = 'Norton Motorcycles' = 'TVS Motor Norton Motorcycles'."""
    if re.sub(r"[\W_]", "", a.lower()) == re.sub(r"[\W_]", "", b.lower()) != "":
        return True  # also covers short names such as DSP; the sheet cannot take one name twice
    a, b = (re.sub(r"\b(limited|ltd|pvt|private|inc|group|india|and)\b|[^\w\s]", "", x.lower()).split() for x in (a, b))
    a, b = sorted((a, b), key=len)
    return bool(a) and len("".join(a)) >= 4 and (b[: len(a)] == a or b[-len(a) :] == a)


def people(title):
    """How many people a headline says are being hired or employed, or 0."""
    found = re.findall(
        r"(?i)(?<![\w$₹.])(\d[\d,]*)\+?(?=\s+(?:[\w-]+\s+){0,2}(?:employees|engineers|people|professionals|"
        r"freshers|jobs|staff|roles|graduates|techies)\b)",
        title,
    )
    return max((int(n.replace(",", "")) for n in found), default=0)


def size(title):
    """How big it is, when the headline says so: '300 beds', '625 rooms', '₹650 crore'."""
    found = []
    for words, name in (
        (r"beds?|bedded", "beds"),
        (r"rooms?|keys?", "rooms"),
        (r"homes|apartments|flats|villas|units", "homes"),
        (r"students|seats", "students"),
    ):
        if m := re.search(
            rf"(?i)(?<![\d,.])(\d[\d,]*)[\s-]+(?:luxury |premium |new |residential )?(?:{words})\b", title
        ):
            found.append(f"{m[1]} {name}")
    if m := re.search(r"(?i)(?:₹|\brs\.?|\binr)\s?(\d[\d,.]*)[\s-]?(?:crore|cr)\b", title):
        found.append(f"₹{m[1].rstrip('.')} crore")
    return ", ".join(found)


def sector(row, cfg):
    """The kind of organisation, or "Other companies"."""
    kinds = cfg.get("sector", [])
    named = lambda text, words="words": next(
        (k["name"] for k in kinds if any(has(w, text) for w in k.get(words, k["words"]))), None
    )
    known = next((k["name"] for k in kinds if row["company"].lower() in {n.lower() for n in k.get("names", [])}), None)
    by_signal = next((k["name"] for k in kinds if set(k["signals"]) & set(row["signals"])), None)
    # Headlines about jobs and HR leaders say nothing about the trade: 'Learning & Development' does not make a school.
    about = [x for x in row["signals"] if x not in ("Hiring", "New HR leader")]
    if found := known or named(row["company"]) or by_signal or (about and named(row["title"], "title_words")):
        return found
    return "Other companies"


def places(text, market):
    """The region's cities and states named in a text, each under one spelling."""
    same = market.get("same", {})
    found = [same.get(w, w) for w in market["inside"] if has(w, text)]
    return [w for w in dict.fromkeys(found) if w != market["region"]]


def score(item, signal, cfg, now):
    """Return (points, reason, places, not open yet), or None if the item is not a real match."""
    s, body = cfg["score"], f"{item['title']} {item['text']}"
    age = max(0.0, (now - item["date"]).total_seconds() / 86400)
    window = signal.get("days", cfg["market"]["max_age_days"])
    if age > window or any(has(w, body) for w in s["ignore_words"] + signal.get("drop", [])):
        return None
    if signal.get("must") and not any(has(w, body) for w in signal["must"]):
        return None
    if signal.get("also") and not any(has(w, body) for w in signal["also"]):
        return None
    if signal.get("need_company") and not company(item["title"]):
        return None
    # They rent offices out to others, so a lease or a contract of theirs is not a team that moves in.
    if signal["name"] in ("New office", "Big order win") and any(
        same_company(company(item["title"]), n) for n in s.get("landlords", [])
    ):
        return None
    m = cfg["market"]
    near = [w for w in m["inside"] if has(w, body)]
    # A lease names the size more often than the city, and Google was already asked for the region.
    if signal.get("need_place") and not near and not (signal["name"] == "New office" and has("sq ft", body)):
        return None
    if not near and any(has(w, body) for w in m["outside"]):
        return None
    fit = [w for w in s["fit_words"] if has(w, body)]
    fresh = round(20 * (1 - age / window))
    count = people(item["title"])
    early = any(has(w, item["title"]) for w in signal.get("early", []))
    size = 20 if count >= 500 else 15 if count >= 100 else 0
    where = places(body, m)
    why = [
        signal["name"]
        + (f" of about {count:,} people" if size and signal["name"] == "Hiring" else "")
        + (f" in {where[0]}" if where else f" in {near[0]}" if near else "")
        + (f", {age:.0f} days ago" if age >= 2 else ", in the last 2 days")
        + (", not open yet" if early else "")
    ]
    return (
        min(
            100,
            signal["weight"]
            + fresh
            + bool(near) * s["region_points"]
            + min(3, len(fit)) * s["fit_points"]
            + size
            + 10 * early,
        ),
        why[0],
        where,
        early,
    )


def lever_jobs(board):
    for j in json.loads(get(f"https://api.lever.co/v0/postings/{board}?mode=json")):
        yield (
            j["text"],
            f"{j['categories'].get('location')} {'India' if j.get('country') == 'IN' else ''}",
            datetime.fromtimestamp(j["createdAt"] / 1000, UTC),
        )


def ashby_jobs(board):
    for j in json.loads(get(f"https://api.ashbyhq.com/posting-api/job-board/{board}"))["jobs"]:
        country = ((j.get("address") or {}).get("postalAddress") or {}).get("addressCountry")
        yield j["title"], f"{j.get('location')} {country}", datetime.fromisoformat(j["publishedAt"])


def greenhouse_jobs(board):
    for j in json.loads(get(f"https://boards-api.greenhouse.io/v1/boards/{board}/jobs"))["jobs"]:
        yield j["title"], j["location"]["name"], datetime.fromisoformat(j.get("first_published") or j["updated_at"])


def smartrecruiters_jobs(board, days=30):
    since = datetime.fromtimestamp(time.time() - days * 86400, UTC).strftime("%Y-%m-%dT00:00:00.000Z")
    for offset in range(0, 500, 100):  # newest first, so very large employers are cut at 500
        page = json.loads(
            get(
                f"https://api.smartrecruiters.com/v1/companies/{board}/postings?"
                + urllib.parse.urlencode({"country": "in", "limit": 100, "offset": offset, "releasedAfter": since})
            )
        )
        for j in page["content"]:
            yield j["name"], j["location"].get("city") or "", datetime.fromisoformat(j["releasedDate"])
        if offset + 100 >= page["totalFound"]:
            return


BOARDS = {
    "smartrecruiters": (smartrecruiters_jobs, "https://careers.smartrecruiters.com/"),
    "lever": (lever_jobs, "https://jobs.lever.co/"),
    "ashby": (ashby_jobs, "https://jobs.ashbyhq.com/"),
    "greenhouse": (greenhouse_jobs, "https://job-boards.greenhouse.io/"),
}


def hiring(b, cfg, now):
    """One row per company: the openings it published in the chosen period, on its own job board."""
    h, (read, base) = cfg["hiring"], BOARDS[b["on"]]
    m, where = cfg["market"], Counter()
    roles = [
        (when, title.strip(), place)
        for title, place, when in read(b["board"])
        if 0 <= (now - when).total_seconds() < h["days"] * 86400
        and any(has(w, place) for w in cfg["market"]["inside"])
        and (not h["roles"] or any(has(w, title) for w in h["roles"]))
    ]
    if len(roles) < h["min_roles"]:
        return None
    for *_, place in roles:
        where.update(places(place, m))
    roles = sorted(((when, title) for when, title, _ in roles), reverse=True)
    names = list(dict.fromkeys(t for _, t in roles))
    title = (
        f"{b['company']} opened {len(roles)} role{'s' * (len(roles) > 1)} in {cfg['market']['region']}: "
        + ", ".join(names[:4])
    )
    days = lambda r: (now - r[0]).total_seconds() / 86400
    recent = sum(days(r) < h["days"] / 2 for r in roles)
    rising = recent >= 4 and recent >= 2 * (len(roles) - recent)
    size = round(25 * min(1, math.log(len(roles)) / math.log(60)))  # 3 roles: 7 points, 10: 14, 60 or more: 25
    key = [n for n in names if any(has(w, n) for w in h["key_roles"])]
    why = f"{len(roles)} new openings in {h['days']} days"
    if rising:
        why += f", speeding up ({recent} in the last {h['days'] // 2})"
    if key:
        why += f"; also hiring for {key[0]}"
    fresh = round(10 * (1 - (now - roles[0][0]).total_seconds() / 86400 / h["days"]))
    return {
        "score": min(100, h["weight"] + fresh + size + 10 * rising + 10 * bool(key)),
        "signal": "Hiring",
        "people": len(roles),
        "company": b["company"],
        "title": title + (" and more" if len(names) > 4 else ""),
        "why": why,
        "source": "Company job board",
        "date": roles[0][0].isoformat(),
        "url": base + b["board"],
        "places": [w for w, _ in where.most_common()],
    }


def all_boards(cfg, found="boards.json"):
    """The boards chosen in config.toml plus the ones discover.py found."""
    boards = list(cfg["hiring"]["boards"])
    if Path(found).exists():
        known = {(b["on"], b["board"].lower()) for b in boards}
        boards += [
            b for b in json.loads(Path(found).read_text(encoding="utf-8")) if (b["on"], b["board"].lower()) not in known
        ]
    return boards


SOURCES = {}  # what each feed gave in this update, shown in the app under Settings, Lead sources
ERRORS = (OSError, ValueError, KeyError, TypeError, AttributeError, ET.ParseError)


def collect(cfg, now, fetch=get, pause=1, boards=True):
    """Return (rows, searches that worked, error messages)."""
    rows, ok, errors = [], 0, []

    def board(b):
        try:
            return hiring(b, cfg, now), None
        except ERRORS as e:
            return None, f"{b['company']} job board: {e}"

    def read(job):
        signal, (source, parse, url) = job
        try:
            return signal, list(parse(fetch(url))), None
        except ERRORS as e:
            return signal, [], f"{source} ({signal['name']}): {e}"
        finally:
            time.sleep(pause)

    with ThreadPoolExecutor(3) as pool:
        for signal, items, error in pool.map(
            read, [(s, r) for s in cfg["signal"] for r in requests_for(s, cfg["market"])]
        ):
            ok += error is None
            errors += [error] if error else []
            for i in items:
                result = score(i, signal, cfg, now)
                if result and i["url"].startswith("https://"):
                    rows.append(
                        {
                            "score": result[0],
                            "signal": signal["name"],
                            "company": company(i["title"]),
                            "people": people(i["title"]) if signal["name"] == "Hiring" else 0,
                            "title": i["title"],
                            "why": result[1],
                            "source": i["source"],
                            "date": i["date"].isoformat(),
                            "url": i["url"],
                            "places": result[2],
                            "early": result[3],
                        }
                    )
    if boards:
        with ThreadPoolExecutor(3) as pool:
            for row, error in pool.map(board, all_boards(cfg)):
                ok += error is None
                rows += [row] if row else []
                errors += [error] if error else []
        import jobsites

        more, worked, failed = jobsites.find(cfg, now, fetch, pause)
        rows, ok, errors = rows + more, ok + worked, errors + failed
        import feeds
        import founded

        more, worked, failed, given = feeds.find(cfg, now)
        rows, ok, errors = rows + more + founded.rows(cfg, now), ok + worked, errors + failed
        SOURCES.update(given)
    alias = {k.lower(): v for k, v in cfg.get("alias", {}).items()}
    for r in rows:
        r["company"] = alias.get(r["company"].lower(), r["company"])
    return by_company(merge(rows), cfg), ok, errors


def merge(rows):
    """Many outlets report one event: keep the best row per company and signal."""
    kept = []
    for r in sorted(rows, key=lambda r: (r["score"], r["date"]), reverse=True):
        if not any(
            k["signal"] == r["signal"]
            and (
                k["title"].lower() == r["title"].lower()
                or (k["company"] and r["company"] and same_company(k["company"], r["company"]))
            )
            for k in kept
        ):
            kept.append(r)
    return kept


def news(r):
    """The source of one signal, so that a company with several shows a link for each."""
    return {k: r.get(k, "") for k in ("signal", "title", "url", "source", "date")}


def by_company(rows, cfg):
    """One row per company. Several different signals at once make a stronger lead."""
    out = []
    skip = {n.lower() for n in cfg["score"]["skip"] + cfg["market"]["inside"]}
    for r in rows:  # best first
        if r["company"].lower() in skip:
            continue
        first = r["company"] and next(
            (o for o in out if o["company"] and same_company(o["company"], r["company"])), None
        )
        if first:
            first["score"] = min(100, first["score"] + 10)
            first["signals"].append(r["signal"])
            first["news"].append(news(r))
            first["people"] = max(first.get("people", 0), r.get("people", 0))
            first["places"] = list(
                dict.fromkeys(first["places"] + (r.get("places") or places(r["title"] + " " + r["why"], cfg["market"])))
            )
            first["early"] = first["early"] or r.get("early", False)
            first["why"] += ". Also: " + r["why"]
        else:
            out.append(
                r
                | {
                    "signals": [r["signal"]],
                    "news": [news(r)],
                    "early": r.get("early", False),
                    "places": r.get("places") or places(r["title"] + " " + r["why"], cfg["market"]),
                }
            )
    s = cfg["score"]
    roles = {x["name"]: x.get("contact_role") for x in cfg["signal"]}
    for r in out:
        r["size"], r["sector"] = size(r["title"]), sector(r, cfg)
        role = roles.get(r["signals"][0]) or s["contact_role"]
        r["ask"] = role.replace(" OR ", " or ")
        if r.pop("people", 0) >= s["many"]:
            r["signals"] = [f"Hiring {s['many']}+" if x == "Hiring" else x for x in r["signals"]]
        r["priority"] = "A" if r["score"] >= s["hot"] else "B" if r["score"] >= s["warm"] else "C"
        r["find_contact"] = r[
            "company"
        ] and "https://www.linkedin.com/search/results/people/?" + urllib.parse.urlencode(
            {"keywords": f"{r['company']} {role}"}
        )
    return sorted(out, key=lambda r: (r["score"], r["date"]), reverse=True)


SHEET_NAMES = {"New factory": "New office"}


def app_scores(rows):
    """The app's own score for each row (worker/insight.js), so that the sheet shows the same number. Without Node the news score stays."""
    try:
        out = subprocess.run(
            ["node", str(Path(__file__).parent / "worker/score.mjs")],
            input=json.dumps(rows),
            capture_output=True,
            text=True,
            timeout=60,
            check=True,
        ).stdout
        return [
            r | {"score": score, "priority": priority}
            for r, (score, priority) in zip(rows, json.loads(out), strict=True)
        ]
    except (OSError, subprocess.SubprocessError, ValueError) as e:
        print(f"::warning::The sheet has the older score: {type(e).__name__}")
        return rows


def send_to_sheet(rows, url):
    """Post the rows to the Google Sheet's own script. Return (problem, answer). The address is a secret, so never print it."""
    if not url.startswith("https://script.google.com/macros/s/"):
        return "the SHEET_WEBHOOK secret is not a Google Apps Script web app address", {}
    # The first version of the sheet's script picked an opening line by "signal" and knew a new factory as a new office.
    body = json.dumps(
        {
            "rows": [
                {k: v for k, v in r.items() if k != "news"} | {"signal": SHEET_NAMES.get(r["signal"], r["signal"])}
                for r in app_scores([r for r in rows if r["company"]][:500])
            ]
        }
    ).encode()
    try:
        req = urllib.request.Request(url, body, {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=120) as r:
            answer = json.loads(r.read())
        return (None, answer) if answer.get("ok") else ("the sheet's script reported an error", {})
    except ERRORS as e:
        return type(e).__name__, {}


def add_sheet(rows, answer):
    """Add what the sheet knows (status, opening line, contact) to each row, plus companies being followed up that left the news."""
    named = [r for r in rows if r["company"]]
    for r, extra in zip(named, answer.get("rows", [])):
        r["sheet"] = extra
    kept = []
    for k in answer.get("kept", []):
        # The news may now use a longer or shorter name for a company being followed up. Keep one row, with its status and contact.
        same = next((r for r in named if same_company(r["company"], k["company"])), None)
        if not same:
            kept.append(k)
        elif same.get("sheet", {}).get("status", "New") in ("", "New"):
            same["sheet"] = {**same.get("sheet", {}), **{a: b for a, b in k.get("sheet", {}).items() if b}}
    return rows + [
        {
            "score": 0,
            "priority": "C",
            "signals": [],
            "why": "",
            "title": "",
            "url": "",
            "source": "Your sheet",
            "find_contact": "",
            "places": [],
            "early": False,
            "date": "",
        }
        | k
        for k in kept
    ]


def write_csv(rows, path):
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        rows = [{k: v for k, v in r.items() if k != "news"} for r in rows]
        head = list(rows[0]) if rows else []
        w.writerow(head)
        # A leading ' stops spreadsheets running a stranger's headline as a formula.
        w.writerows(
            [
                [
                    "'" + c if isinstance(c, str) and c[:1] in "=+-@" and c else c
                    for c in (", ".join(v) if isinstance(v, list) else v for v in (r.get(k, "") for k in head))
                ]
                for r in rows
            ]
        )


def load_events(path="events.json", now=None):
    """The checked events list plus fresh leads from the news. Trouble here never stops the signals."""
    try:
        events = json.loads(Path(path).read_text(encoding="utf-8"))
        checked = events["events"]
    except (OSError, ValueError, KeyError, TypeError) as err:
        print(f"::warning::Events not included: {type(err).__name__}")
        return None
    if now:
        try:
            import event_news

            events["news"], failed = event_news.find(checked, now)
            print(
                f"{len(checked)} events, {len(events['news'])} more spotted in the news, {failed} event searches failed"
            )
        except Exception as err:
            print(f"::warning::Event news not included: {type(err).__name__}")
        try:
            import event_history

            events["changes"] = event_history.changes(path)
        except Exception as err:
            print(f"::warning::Event changes not included: {type(err).__name__}")
    return events


def encrypt(data, password):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.hashes import SHA256
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    salt, iv, rounds = os.urandom(16), os.urandom(12), 600_000
    aes = AESGCM(PBKDF2HMAC(SHA256(), 32, salt, rounds).derive(password.encode()))
    b64 = lambda b: base64.b64encode(b).decode()
    return {"salt": b64(salt), "iv": b64(iv), "rounds": rounds, "data": b64(aes.encrypt(iv, data, None))}


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--config", default="config.toml")
    a.add_argument("--csv", help="write a plain spreadsheet here instead of building the site")
    args = a.parse_args()
    password = os.environ.get("SITE_PASSWORD", "")
    if not args.csv and len(password) < 14:
        sys.exit("SITE_PASSWORD must be set and at least 14 characters. Nothing was published.")
    cfg = tomllib.loads(Path(args.config).read_text(encoding="utf-8"))
    now = datetime.now(UTC)
    rows, ok, errors = collect(cfg, now)
    # Counts only: logs of a public repository are public.
    print(f"{len(rows)} companies, {ok} sources worked, {len(errors)} failed")
    for err in errors:
        print("  failed:", err, file=sys.stderr)
    if not rows:
        return 1  # keep the last good site online
    if args.csv:
        write_csv(rows, args.csv)
        return 0
    payload = {
        "updated": now.isoformat(),
        "hot": cfg["score"]["hot"],
        "failed": len(errors),
        "sources": SOURCES,
        "rows": rows,
        "events": load_events(now=now),
    }
    if sheet := os.environ.get("SHEET_WEBHOOK", "").strip():
        problem, answer = send_to_sheet(rows, sheet)
        print(f"::warning::Google Sheet not updated: {problem}" if problem else "Google Sheet updated")
        if "rows" in answer:
            # The address is stored inside the encrypted file, so the signed-in app can save a status to the sheet.
            payload |= {
                "rows": add_sheet(rows, answer),
                "sheet": {"open": answer.get("url", ""), "post": sheet, "v": answer.get("v", 4)},
            }
    # For publish.py, which sends it to the app's server. Never publish this folder: it is not encrypted.
    Path("build").mkdir(exist_ok=True)
    Path("build/payload.json").write_text(json.dumps(payload))
    # For the old address on GitHub Pages, until everyone has moved.
    Path("site").mkdir(exist_ok=True)
    Path("site/data.json").write_text(json.dumps(encrypt(json.dumps(payload).encode(), password)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
