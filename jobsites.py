"""Companies hiring on LinkedIn, Naukri, foundit, Shine and Apna, read from Google News search results.

Google News lists many public job pages, and their headlines name the role, the company and the city.
Only those headlines are read: the job sites themselves are never opened, copied or signed in to.
Indeed is not here because its headlines almost never name the company.
"""
import math, re, time, urllib.parse
from concurrent.futures import ThreadPoolExecutor

# How each site words its headlines.
SITES = {
    "LinkedIn": ("linkedin.com/jobs", r"(?P<role>.+?) at (?P<company>.+?) — (?P<place>.+?) \| LinkedIn Jobs"),
    "Naukri": ("naukri.com", r"(?P<role>.+) - (?P<place>[^-]+) - (?P<company>.+?) - \d+ to \d+ years of experience"),
    "foundit": ("foundit.in", r"(?P<role>.+?) with \d+ - \d+ Years of Experience at (?P<company>.+?) in (?P<place>.+?)(?: - foundit)?$"),
    "Shine": ("shine.com", r"(?P<role>.+) Job in (?P<company>.+) at (?P<place>.+?)(?: - shine\.com)?$"),
    "Apna": ("apna.co", r"(?P<role>.+?) in (?P<company>[^,]+), (?P<place>.+?)(?: - Apna(?: Jobs)?)?$"),
}
LEGAL = r"(?i)[\s,.]*\b(private limited|pvt\.? ?ltd|p\.? ltd|limited|ltd|llp|llc|inc|private)\b\.?\s*$"
OFFICE = re.compile(
    r"(?P<company>[A-Z][\w&.'’]*(?: [A-Z][\w&.'’]*){0,3})(?: India)? (?:has |have |is )?(?:officially |just |proudly )?"
    r"(?:opened|opens|opening|inaugurated|inaugurates|launched|launches) (?:its|their|a|an|the|our)\b[^.!?]{0,60}?"
    r"\b(?:office|campus|GCC|global capability cent(?:re|er)|development cent(?:re|er)|innovation cent(?:re|er)|tech(?:nology)? (?:hub|cent(?:re|er)))\b")


def parse(site, headline):
    """(role, company, place), or None when the headline does not name all three."""
    m = re.match(SITES[site][1], headline)
    if not m or re.search(r"(?i)\b(vacanc|jobs in\b|openings)", headline):
        return None
    name = re.sub(LEGAL, "", re.sub(LEGAL, "", m["company"].strip())).strip(" .,-")
    name = re.sub(r"\s*[\[(][^\])]*[\])]\s*$", "", name)   # 'Acme Llp [ Pune ]'
    name = re.sub(LEGAL, "", name).strip(" .,-")
    name = re.sub(r"^(?i:m/s\.?|ms\.?) (?=[A-Z])", "", name)
    if name.islower() or (name.isupper() and len(name) > 5):
        name = name.title()
    return m["role"].strip(), name, m["place"].strip()


def news_url(query, days, market):
    lang, country = market["language"], market["country"]
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode({
        "q": f"{query} when:{days}d", "hl": f"{lang}-{country}", "gl": country, "ceid": f"{country}:{lang}"})


def find(cfg, now, fetch, pause=1):
    """Return (rows, searches that worked, error messages)."""
    import signals
    j, inside = cfg.get("jobsites"), cfg["market"]["inside"]
    if not j:
        return [], 0, []
    jobs = [(s, f"site:{SITES[s][0]} {j['search']} {c}", j["days"]) for s in j["sites"] for c in j["cities"]]
    jobs += [(s, f'site:{SITES[s][0]} "walk-in" {cfg["market"]["place"]}', j["days"]) for s in j["sites"]]
    jobs += [("post", f"site:linkedin.com {j['office_search']} {c}", j["office_days"]) for c in j["cities"]]

    def read(job):
        try:
            return job, list(signals.parse_news(fetch(news_url(job[1], job[2], cfg["market"])))), None
        except signals.ERRORS as e:
            return job, [], f"{job[0]} through Google News: {e}"
        finally:
            time.sleep(pause)

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(read, jobs))
    errors = [e for *_, e in results if e]
    found, rows = {}, []
    for (site, _, days), items, _ in results:
        for i in items:
            age = (now - i["date"]).total_seconds() / 86400
            if not 0 <= age <= days or not i["url"].startswith("https://"):
                continue
            if site == "post":
                row = office(i, age, days, cfg)
                rows += [row] if row else []
                continue
            parts = parse(site, i["title"])
            if not parts or any(signals.has(w, parts[0]) for w in j["skip_roles"]) or usable(parts[1], j) is False:
                continue
            role, name, place = parts
            near = next((w for w in inside if signals.has(w, place)), None)
            if near:
                key = re.sub(r"[^\w]", "", name.lower())
                found.setdefault(key, []).append({"role": role, "company": name, "place": near, "site": site, "age": age, "item": i})
    rows += [r for r in (company_row(ads, cfg) for ads in found.values()) if r]
    rows.sort(key=lambda r: (r["score"], r["date"]), reverse=True)
    return rows[: j["keep"]], len(jobs) - len(errors), errors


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
    points = j["weight"] + size + round(10 * (1 - ads[0]["age"] / j["days"])) + 5 * (len(sites) - 1) + 10 * bool(leaders) + 5 * walk_in
    why = (f"Hiring for {people[0]}" if people else "Holding a walk-in hiring drive" if walk_in else "Hiring") + f" in {ads[0]['place']}"
    if people and walk_in:
        why += ", with a walk-in drive"
    if len(roles) > 1:
        why += f"; {len(roles)} openings seen"
    why += " on " + " and ".join(filter(None, [", ".join(sites[:-1]), sites[-1]]))
    first = ads[0]
    return {"score": min(100, points), "signal": "Hiring", "people": 0, "company": first["company"],
            "title": f"{first['company']}: " + ", ".join(roles[:4]), "why": why, "source": " + ".join(sites),
            "date": first["item"]["date"].isoformat(), "url": first["item"]["url"]}


def office(item, age, days, cfg):
    """A public LinkedIn post saying that a company opened an office in the region."""
    import signals
    m = OFFICE.search(item["title"])
    # The place must be in the same sentence: many posts list several cities.
    near = m and next((w for w in cfg["market"]["inside"] if signals.has(w, re.split(r"[.!?](?:\s|$)", item["title"][m.start():])[0])), None)
    name = m and m["company"].strip()
    if not near or re.split(r"\W", name.lower())[0] in {"we", "i", "today", "this", "the", "our", "india", "who", "it", "global", "chief", "minister"}:
        return None
    s = cfg["score"]
    return {"score": min(100, 60 + round(20 * (1 - age / days)) + s["region_points"]), "signal": "New office", "people": 0,
            "company": name, "title": item["title"][:200], "why": f"New office in {near}, posted on LinkedIn",
            "source": "LinkedIn", "date": item["date"].isoformat(), "url": item["url"]}
