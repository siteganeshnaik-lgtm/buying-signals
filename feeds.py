"""More news for signals.py: feeds that publishers offer, GDELT, and Google Alerts that the admin added in the app.

A search asks for one kind of news, but a feed holds everything a site publishes. So each headline is tried against the
signals in config.toml, the most exact one first, and it must also carry one of that signal's "feed" words.
"""

import hashlib
import io
import json
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, UTC
from email.utils import parsedate_to_datetime
from pathlib import Path

import signals

ALERT = re.compile(r"https://www\.google\.[a-z.]{2,6}/alerts/feeds/\d+/\d+")


def parse_feed(data, source):
    """Headlines from RSS or Atom. Only the headline and the short summary are read, never the article."""
    for i in ET.fromstring(data.strip()).iter("item"):
        when = i.findtext("pubDate")
        if when:
            yield entry(i.findtext("title"), i.findtext("link"), i.findtext("description"), moment(when), source)


def parse_alerts(data, source="Google Alerts"):
    """A Google Alert as a feed. Its links lead through Google, so the article's own address is taken out."""
    a = signals.ATOM
    for e in ET.fromstring(data).iter(a + "entry"):
        link = e.find(a + "link").get("href") or ""
        real = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query).get("url", [link])[0]
        host = (urllib.parse.urlsplit(real).hostname or source).removeprefix("www.")
        title = e.findtext(a + "title")
        yield entry(title, real, e.findtext(a + "content"), moment(e.findtext(a + "published")), host)


def parse_gdelt(data, market):
    """Indian headlines from one of GDELT's files, with the place in the region that the article names most often.

    GDELT publishes a file with all the news of the world every 15 minutes, free for any use. Its search is often
    too busy to answer, so the files are read instead.
    """
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        lines = z.read(z.namelist()[0]).decode("utf-8", "replace").split("\n")
    for f in (line.split("\t") for line in lines):
        if len(f) < 27 or "#IN#" not in f[10] or not f[4].startswith("https://"):
            continue
        title = re.search(r"<PAGE_TITLE>(.*?)</PAGE_TITLE>", f[26])
        if not title:
            continue
        found = [x.split("#") for x in f[10].split(";") if x.count("#") > 3]
        # A story that is mostly about another country is not ours: there is a Hyderabad in Pakistan too.
        if Counter(x[2] for x in found).most_common(1)[0][0] != "IN":
            continue
        spots = Counter(x[1] for x in found if x[2] == "IN" and x[0] != "1")
        most = spots.most_common(1)[0][0] if spots else ""
        text = " ".join(signals.places(most, market)[:1])
        words = re.sub(r"(?<=\w) ([,.:;%’!?)])(?=\s|$)", r"\1", title[1])  # GDELT splits marks from words
        yield entry(words, f[4], text, datetime.strptime(f[1], "%Y%m%d%H%M%S").replace(tzinfo=UTC), f[3])


def moment(text):
    """A date with a time zone. Some feeds leave the zone out, or write the date the other way."""
    try:
        when = parsedate_to_datetime(text)
    except (TypeError, ValueError):
        when = datetime.fromisoformat(text.strip())
    return when if when.tzinfo else when.replace(tzinfo=UTC)


def entry(title, url, text, when, source):
    title = signals.strip_tags(title)
    title = re.sub(r"\s+[|–-]\s+[^|–-]{2,30}$", "", title) if " | " in title else title  # 'Headline | Site'
    return {
        "title": title,
        "url": (url or "").strip().replace("http://", "https://", 1),
        "text": signals.strip_tags(signals.strip_tags(text))[:300],
        "date": when,
        "source": source,
    }


def match(item, cfg, now):
    """The row for a headline, under the most exact signal that fits, or None."""
    for signal in sorted(cfg["signal"], key=lambda s: "also" not in s):
        words = signal.get("feed") or signal.get("also")
        if not words or not any(signals.has(w, item["title"]) for w in words):
            continue
        # The summary helps to find the city. Every other word must be in the headline itself.
        if not signals.score(item | {"text": ""}, {**signal, "need_place": False}, cfg, now):
            continue
        named = signals.places(item["title"], cfg["market"])
        place = "" if named else " ".join(signals.places(item["text"], cfg["market"])[:1])
        result = signals.score(item | {"text": place}, signal, cfg, now)
        name = signals.company(item["title"])
        if name.lower() in {n.lower() for n in cfg["score"]["skip"] + cfg["market"]["inside"]}:
            return None
        # A feed covers all of India, so without a city nobody knows whether the company is near.
        if result and name and result[2]:
            return {
                "score": result[0],
                "signal": signal["name"],
                "company": name,
                "people": signals.people(item["title"]) if signal["name"] == "Hiring" else 0,
                "title": item["title"],
                "why": result[1],
                "source": item["source"],
                "date": item["date"].isoformat(),
                "url": item["url"],
                "places": result[2],
                "early": result[3],
            }
    return None


def alerts():
    """The Google Alerts typed in the app's Settings. They are private, so they are neither in this repository nor in its log."""
    password, app = (
        os.environ.get("SITE_PASSWORD", ""),
        os.environ.get("APP_URL", "https://buying-signals.ninaigift.workers.dev"),
    )
    if not password:
        return []
    proof = hashlib.pbkdf2_hmac("sha256", password.encode(), b"buying-signals/v2", 600_000).hex()
    req = urllib.request.Request(
        app + "/api/alerts", headers={"Authorization": "Bearer " + proof, "User-Agent": "buying-signals/0.1"}
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return [u for u in json.loads(r.read())["alerts"] if ALERT.fullmatch(u)]
    except signals.ERRORS as e:
        print(f"::warning::The Google Alerts could not be asked for: {type(e).__name__}")
        return []


class Kept:
    """What earlier updates found. A feed shows a headline for a day or two, but a lead must stay longer.

    The workflow keeps this small file between updates. Only public feeds go in, never the private Google Alerts.
    """

    def __init__(self, file):
        self.file, self.until, self.rows = Path(file), "", []
        try:
            had = json.loads(self.file.read_text(encoding="utf-8"))
            self.until, self.rows = had["until"], had["rows"]
        except (OSError, ValueError, KeyError):
            pass

    def save(self, now, new):
        """Add the new rows, drop the old ones, and return all."""
        since = (now - timedelta(days=21)).isoformat()
        rows = {r["url"]: r for r in [*self.rows, *new] if r["date"] > since}
        self.rows = list(rows.values())
        self.file.parent.mkdir(exist_ok=True)
        self.file.write_text(json.dumps({"until": self.until, "rows": self.rows}), encoding="utf-8")
        return self.rows


def gdelt(cfg, now, fetch, kept):
    """Return (rows, headlines read, error). Each update reads only the files that came out since the last one."""
    g, market = cfg["gdelt"], cfg["market"]
    quarter = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0) - timedelta(minutes=15)
    names = [(quarter - timedelta(minutes=15 * n)).strftime("%Y%m%d%H%M%S") for n in range(4 * g["hours"])]
    names = sorted(n for n in names if n > kept.until)

    def one(name):
        try:
            found = list(parse_gdelt(fetch(f"{g['files']}{name}.gkg.csv.zip"), market))
            return [r for r in (match(i, cfg, now) for i in found) if r], len(found), None
        except (*signals.ERRORS, zipfile.BadZipFile) as e:
            return [], 0, f"GDELT: {type(e).__name__} {getattr(e, 'code', '')}".strip()

    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(one, names))
    errors = [e for *_, e in results if e]
    # One file is now and then missing at GDELT. Only when none could be read is something wrong.
    bad = errors[0] if errors and len(errors) == len(results) else None
    if names and not bad:
        kept.until = names[-1]
    return [r for found, *_ in results for r in found], sum(n for _, n, _ in results), bad


def once(url):
    """One try only, so that a slow or busy site cannot hold up the update."""
    req = urllib.request.Request(url, headers={"User-Agent": "buying-signals/0.1"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read(30_000_000)


def find(cfg, now, fetch=once, private=None, file="build/news.json"):
    """Return (rows, feeds that worked, error messages, what each source gave)."""
    jobs = [(f["name"], f["url"], parse_feed) for f in cfg.get("feed", [])]
    jobs += [("Google Alerts", u, parse_alerts) for u in (alerts() if private is None else private)]

    def read(job):
        name, url, parse = job
        try:
            return name, list(parse(fetch(url), name)), None
        except signals.ERRORS as e:
            # The address of an alert is private, and an error message could repeat it.
            return name, [], f"{name}: {type(e).__name__} {getattr(e, 'code', '')}".strip()

    with ThreadPoolExecutor(6) as pool:
        results = list(pool.map(read, jobs))
    public, alerted, given, kept = [], [], {}, Kept(file)
    for name, found, error in results:
        good = [r for r in (match(i, cfg, now) for i in found if i["url"].startswith("https://")) if r]
        (alerted if name == "Google Alerts" else public).extend(good)
        had = given.get(name, {"read": 0, "used": 0, "failed": 0})
        given[name] = {
            "read": had["read"] + len(found),
            "used": had["used"] + len({r["company"] for r in good}),
            "failed": had["failed"] + bool(error),
        }
    errors = [e for *_, e in results if e]
    worked = len(results) - len(errors)
    if cfg.get("gdelt"):
        more, count, bad = gdelt(cfg, now, fetch, kept)
        public += more
        errors += [bad] if bad else []
        worked += not bad
        given["GDELT"] = {"read": count, "used": len({r["company"] for r in more}), "failed": int(bool(bad))}
    return kept.save(now, public) + alerted, worked, errors, given
