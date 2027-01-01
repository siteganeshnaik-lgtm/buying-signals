"""Companies hiring on public job sites, and their public LinkedIn and X posts, read from Google News search results.

Google News lists many public job pages, and their headlines name the role, the company and the city.
Only those headlines are read: the job sites themselves are never opened, copied or signed in to.
Indeed is not here because its headlines almost never name the company.
"""

import math
import re
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

# How each site words its headlines.
SITES = {
    "LinkedIn": ("linkedin.com/jobs", r"(?P<role>.+?) at (?P<company>.+?) — (?P<place>.+?) \| LinkedIn Jobs"),
    "Naukri": ("naukri.com", r"(?P<role>.+) - (?P<place>[^-]+) - (?P<company>.+?) - \d+ to \d+ years of experience"),
    "foundit": (
        "foundit.in",
        r"(?P<role>.+?) with \d+ - \d+ Years of Experience at (?P<company>.+?) in (?P<place>.+?)(?: - foundit)?$",
    ),
    "Shine": ("shine.com", r"(?P<role>.+) Job in (?P<company>.+) at (?P<place>.+?)(?: - shine\.com)?$"),
    "Apna": ("apna.co", r"(?P<role>.+?) in (?P<company>[^,]+), (?P<place>.+?)(?: - Apna(?: Jobs)?)?$"),
    "Cutshort": ("cutshort.io", r"(?P<company>.+?) is hiring (?P<role>.+?) job in (?P<place>.+?)(?: - Cutshort)?$"),
    "Wellfound": ("wellfound.com", r"(?P<role>.+?) at (?P<company>.+?) • (?P<place>.+?)(?: - Wellfound)?$"),
    "Internshala": (
        "internshala.com",
        r"(?P<role>.+?(?:Internship|Job)) in (?P<place>.+?) at (?P<company>.+?)(?: - Internshala)?$",
    ),
}
LEGAL = r"(?i)[\s,.]*\b(private limited|pvt\.? ?ltd|p\.? ltd|limited|ltd|llp|llc|inc|private)\b\.?\s*$"
OFFICE = re.compile(
    r"(?<!\w)(?<!of )(?<!and )(?<!& )(?P<company>[A-Z][\w&.'’]*(?: [A-Z][\w&.'’]*){0,3})(?: India)? (?:has |have |is )?(?:officially |just |proudly )?"
    r"(?:opened|opens|opening|inaugurated|inaugurates|launched|launches) (?:its|their|a|an|the|our)\b[^.!?]{0,60}?"
    r"\b(?:office|campus|GCC|global capability cent(?:re|er)|development cent(?:re|er)|innovation cent(?:re|er)|tech(?:nology)? (?:hub|cent(?:re|er)))\b"
)
NAME = r"(?P<company>[A-Z][\w&.'’-]*(?: (?:&|of|[A-Z0-9][\w&.'’-]*)){0,4}?)"
HR = (
    r"(?P<title>(?:[\w&,–-]+ ){0,4}?(?:CHRO|Chief Human Resources? Officer|Chief People(?: (?:and|&) Culture)? Officer|Head(?: of|-| -| –)? ?(?:HR|Human Resources|People)\b|"
    r"HR (?:Head|Director)|(?:President|VP|Director)(?: of| ?[-–,])? ?(?:HR|Human Resources|People)\b))[^.!?]{0,40}?"
)
END = r"(?=[,.!?;(#]|\s+(?:effective|with|as|where|and|in|on|from|bringing|marking|after|she|he)\b|\s*$|\s+An? |\s+[A-Z][a-z]+ (?:brings|will|has|is)\b)"
# 'X appointed as CHRO at Acme', 'X has joined Acme as Head of HR', 'Acme appoints X as CHRO'
HR_MOVES = [
    re.compile(p)
    for p in (
        r"(?:[Aa]ppointed|promoted|elevated|appointment|role)(?:[^.!?]{0,40}? (?:as|to|of))? (?:the |its |our |new |Global )*"
        + HR
        + r" (?:at|for) (?:the )?"
        + NAME
        + END,
        r"(?:has joined|joining|joins) " + NAME + r" as (?:the |its |our |new )*" + HR,
        r"(?:^|[.!:|] )"
        + NAME
        + r" (?:has |have )?(?:appoints|appointed|names|named|elevates|elevated|welcomes|promotes) [^.!?]{3,60}? as (?:the |its |our |new )*"
        + HR,
    )
]


def parse(site, headline):
    """(role, company, place), or None when the headline does not name all three."""
    m = re.match(SITES[site][1], headline)
    if not m or re.search(r"(?i)\b(vacanc|jobs in\b|openings)", headline):
        return None
    name = re.sub(LEGAL, "", re.sub(LEGAL, "", m["company"].strip())).strip(" .,-")
    name = re.sub(r"\s*[\[(][^\])]*[\])]\s*$", "", name)  # 'Acme Llp [ Pune ]'
    name = re.sub(LEGAL, "", name).strip(" .,-")
    name = re.sub(r"^(?i:m/s\.?|ms\.?) (?=[A-Z])", "", name)
    if name.islower() or (name.isupper() and len(name) > 5):
        name = name.title()
    return m["role"].strip(), name, m["place"].strip()


def news_url(query, days, market):
    lang, country = market["language"], market["country"]
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": f"when:{days}d {query}", "hl": f"{lang}-{country}", "gl": country, "ceid": f"{country}:{lang}"}
    )


def find(cfg, now, fetch, pause=1):
    """Return (rows, searches that worked, error messages)."""
    import signals

    j, inside = cfg.get("jobsites"), cfg["market"]["inside"]
    if not j:
        return [], 0, []
    jobs = [(s, f"site:{SITES[s][0]} {j['search']} {c}", j["days"]) for s in j["sites"] for c in j["cities"]]
    jobs += [(s, f'site:{SITES[s][0]} "walk-in" {cfg["market"]["place"]}', j["days"]) for s in j["sites"]]
    jobs += [
        ("office", f"site:{s} {j['office_search']} {c}", j["office_days"])
        for s in ("linkedin.com", "x.com")
        for c in j["cities"]
    ]
    # Sites with fewer useful results get one search for the whole region.
    jobs += [(s, f"site:{SITES[s][0]} {j['search']} {cfg['market']['place']}", j["days"]) for s in j["small_sites"]]
    jobs += [("leader", f"site:linkedin.com {j['leader_search']} {c}", j["leader_days"]) for c in j["cities"]]

    def read(job):
        try:
            return job, list(signals.parse_news(fetch(news_url(job[1], job[2], cfg["market"])))), None
        except signals.ERRORS as e:
            return job, [], f"{job[0]} through Google News: {e}"
        finally:
            time.sleep(pause)

    with ThreadPoolExecutor(3) as pool:
        results = list(pool.map(read, jobs))
    errors = [e for *_, e in results if e]
    found, rows = {}, []
    for (site, _, days), items, _ in results:
        for i in items:
            age = (now - i["date"]).total_seconds() / 86400
            if not 0 <= age <= days or not i["url"].startswith("https://"):
                continue
            if site in POSTS:
                row = POSTS[site](i, age, days, cfg)
                rows += [row] if row else []
                continue
            parts = parse(site, i["title"])
            if not parts or any(signals.has(w, parts[0]) for w in j["skip_roles"]) or usable(parts[1], j) is False:
                continue
            role, name, place = parts
            near = next((w for w in inside if signals.has(w, place)), None)
            if near:
                key = re.sub(r"[^\w]", "", name.lower())
                found.setdefault(key, []).append(
                    {"role": role, "company": name, "place": near, "site": site, "age": age, "item": i}
                )
    hiring = [r for r in (company_row(ads, cfg) for ads in found.values()) if r]
    hiring.sort(key=lambda r: (r["score"], r["date"]), reverse=True)
    return signals.merge(rows) + hiring[: j["keep"]], len(jobs) - len(errors), errors


def usable(name, j):
    """Leave out recruiters working for someone else, and adverts that hide the company."""
    return 2 < len(name) < 60 and not re.search(r"(?i)" + "|".join(map(re.escape, j["skip_companies"])), name)


def company_row(ads, cfg):
    import signals

    j = cfg["jobsites"]
    ads.sort(key=lambda a: a["age"])
    roles = list({a["role"].lower(): a["role"] for a in reversed(ads)}.values())[::-1]
    sites = list(dict.fromkeys(a["site"] for a in ads))
    leaders = [r for r in roles if any(signals.has(w, r) for w in j["leader_roles"])]
    people = leaders or [r for r in roles if any(signals.has(w, r) for w in cfg["hiring"]["key_roles"])]
    walk_in = any(re.search(r"(?i)walk.?in", r) for r in roles)
    if not people and not walk_in and len(roles) < 3 or sites == ["Apna"] and len(roles) < 2:
        return None  # Apna is mostly very small shops
    size = round(20 * min(1, math.log(len(roles)) / math.log(12)))
    points = (
        j["weight"]
        + size
        + round(10 * (1 - ads[0]["age"] / j["days"]))
        + 5 * (len(sites) - 1)
        + 10 * bool(leaders)
        + 5 * walk_in
    )
    why = (
        f"Hiring for {people[0]}" if people else "Holding a walk-in hiring drive" if walk_in else "Hiring"
    ) + f" in {ads[0]['place']}"
    if people and walk_in:
        why += ", with a walk-in drive"
    if len(roles) > 1:
        why += f"; {len(roles)} openings seen"
    why += " on " + " and ".join(filter(None, [", ".join(sites[:-1]), sites[-1]]))
    first = ads[0]
    return {
        "score": min(100, points),
        "signal": "Hiring",
        "people": 0,
        "company": first["company"],
        "title": f"{first['company']}: " + ", ".join(roles[:4]),
        "why": why,
        "source": " + ".join(sites),
        "date": first["item"]["date"].isoformat(),
        "url": first["item"]["url"],
    }


def office(item, age, days, cfg):
    """A public post saying that a company opened an office in the region."""
    import signals

    m = OFFICE.search(item["title"])
    # The place must follow closely in the same sentence: many posts list several cities.
    near = m and next(
        (
            w
            for w in cfg["market"]["inside"]
            if signals.has(w, re.split(r"[.!?](?:\s|$)", item["title"][m.start() : m.end() + 60])[0])
        ),
        None,
    )
    name = m and m["company"].strip()
    if not near or re.split(r"\W", name.lower())[0] in {
        "we",
        "i",
        "today",
        "this",
        "the",
        "our",
        "india",
        "who",
        "it",
        "global",
        "chief",
        "minister",
    }:
        return None
    s = cfg["score"]
    return {
        "score": min(100, 60 + round(20 * (1 - age / days)) + s["region_points"]),
        "signal": "New office",
        "people": 0,
        "company": name,
        "title": item["title"][:200],
        "why": f"New office in {near}, posted on {post_site(item)}",
        "source": post_site(item),
        "date": item["date"].isoformat(),
        "url": item["url"],
    }


def leader(item, age, days, cfg):
    """A public LinkedIn post saying that a company in the region has a new head of HR."""
    import signals

    text, m = item["title"], cfg["market"]
    move = next((x for p in HR_MOVES if (x := p.search(text))), None)
    near = next((w for w in m["inside"] if signals.has(w, text)), None)
    if not move:
        return None
    # The search asked for our cities, but posts about other places turn up too. Without a city in the text,
    # it must at least look Indian and name no other place.
    here = signals.has("India", text) or re.search(r"\b(Limited|Ltd|Pvt)\b", text)
    if not near and (not here or any(signals.has(w, text) for w in m["outside"])):
        return None
    name = re.sub(LEGAL, "", re.sub(r" India$", "", move["company"].strip(" .,"))).strip(" .,-")
    if not usable(name, cfg["jobsites"]) or name.split()[0].lower() in {
        "head",
        "chief",
        "the",
        "our",
        "india",
        "global",
        "congratulations",
        "hr",
    }:
        return None
    return {
        "score": min(100, 60 + round(20 * (1 - age / days)) + bool(near) * cfg["score"]["region_points"]),
        "signal": "New HR leader",
        "people": 0,
        "company": name,
        "title": text[:200],
        "why": "New HR leader"
        + (f" in {near}" if near else " (check which city)")
        + f", {age:.0f} days ago, posted on LinkedIn",
        "source": "LinkedIn",
        "date": item["date"].isoformat(),
        "url": item["url"],
    }


def post_site(item):
    return "X" if item["source"].lower() in {"x", "x.com", "twitter"} or item["title"].endswith(" / X") else "LinkedIn"


POSTS = {"office": office, "leader": leader}
