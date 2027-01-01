// Plain rules that need no storage: the two scores, the order estimate, and reading public contacts from a company's own web pages.

const DAY = 864e5;
// ---- The score. Change the points here; the reasons shown in the app follow by themselves.
const BASE = {
  Hiring: 40,
  "Hiring 100+": 40,
  "New HR leader": 35,
  "New office": 40,
  "New factory": 40,
  "New hospital": 40,
  "New school": 40,
  "New college": 40,
  "New hotel": 40,
  "Real estate launch": 35,
  "New showroom": 30,
  Merger: 30,
  Funding: 30,
  "Medical device launch": 30,
  "Product launch": 25,
  "Big order win": 25,
  Milestone: 25,
  "New company": 20,
  "Award win": 15,
  "Added by the team": 50,
};
const JOB_SITES = /^(LinkedIn|Naukri|foundit|Shine|Apna|Cutshort|Wellfound|Internshala)\b/;
const HOT = 70,
  WARM = 45,
  EXPIRES = 60;

const num = (s) => Number(String(s).replace(/,/g, ""));
/** Numbers the news itself states. */
export function counts(r) {
  const t = `${r.title || ""} ${r.why || ""} ${r.size || ""}`,
    first = (re) => {
      const m = re.exec(t);
      return m ? num(m[1]) : 0;
    },
    area = /(\d[\d,.]*)\s*(million|lakh|lakhs|mn)?\s*(?:sq\.?\s?ft|square feet|sft)/i.exec(t);
  return {
    people:
      first(/hiring of about ([\d,]+) people/i) || first(/([\d,]+) new openings/i) || first(/opened ([\d,]+) roles/i),
    homes: first(/(\d[\d,]*) homes/i),
    rooms: first(/(\d[\d,]*) rooms/i),
    beds: first(/(\d[\d,]*) beds/i),
    students: first(/(\d[\d,]*) students/i),
    crore: first(/₹\s?(\d[\d,.]*) crore/i),
    area: area ? num(area[1]) * (/^m/i.test(area[2] || "") ? 1e6 : /^l/i.test(area[2] || "") ? 1e5 : 1) : 0,
  };
}

/** One score from 0 to 100, its grade, and the points that make it up. */
export function rate(r, { named = false, contact = false, earlier = false, birthday = 0, now = Date.now() } = {}) {
  const c = counts(r),
    signals = r.signals || [],
    days = r.date ? (now - Date.parse(r.date)) / DAY : 999,
    why = [];
  let score = 0;
  const add = (points, text) => {
    if (points) {
      score += points;
      why.push(`+${points} ${text}`);
    }
  };
  const best = [...signals].sort((a, b) => (BASE[b] || 20) - (BASE[a] || 20))[0];
  if (!best) return { score: 0, grade: "Cold", why: ["no news now"] };
  // A handful of open jobs is a weaker reason than a hiring drive.
  const few = best === "Hiring" && c.people > 0 && c.people < 10,
    ad = best === "Hiring" && !c.people && JOB_SITES.test(r.source || ""),
    drive = ad && /walk-?\s?in/i.test(r.title || "");
  // A single ad on a job site says little: it may be one vacancy at a small firm. A walk-in drive fills many places at once.
  add(
    drive || few ? 30 : ad ? 20 : BASE[best] || 20,
    drive
      ? "a walk-in hiring drive"
      : ad
        ? "job ads, number of openings not known"
        : few
          ? "a few open jobs"
          : best === "Hiring 100+"
            ? "hiring"
            : best.toLowerCase(),
  );
  add(days <= 7 ? 20 : days <= 30 ? 10 : 0, days <= 7 ? "news from the last 7 days" : "news from the last 30 days");
  add(
    c.people >= 25 ? 20 : c.people >= 10 ? 10 : 0,
    `${c.people.toLocaleString("en-IN")} openings or people in the news`,
  );
  add(
    c.area >= 5e4 || c.beds >= 100 || c.rooms >= 100 || c.homes >= 100 || c.students >= 500 || c.crore >= 100 ? 10 : 0,
    "a large place or project",
  );
  add(signals.length > 1 || earlier ? 10 : 0, "more than one kind of news");
  add(r.early ? 10 : 0, "not open yet, so there is time");
  add(r.due && signals.includes("Milestone") && Date.parse(r.due) >= now - DAY ? 10 : 0, "the day is still ahead");
  add(birthday && !signals.includes("Milestone") ? 10 : 0, `turns ${birthday} soon`);
  add(named ? 10 : contact ? 5 : 0, named ? "a named HR or admin contact is known" : "a phone, email or name is known");
  if (score > 100) {
    score = 100;
    why.push("100 is the most");
  }
  // Old news is no longer a reason to call.
  if (days > EXPIRES && best !== "Added by the team" && score >= WARM) {
    score = WARM - 1;
    why.push("the news is older than 60 days");
  }
  return { score, grade: score >= HOT ? "Hot" : score >= WARM ? "Warm" : "Cold", why };
}

const GIFT = {
  "Hiring 100+": "Welcome kits for new joiners",
  Hiring: "Welcome kits for new joiners",
  "New HR leader": "Welcome kits and a yearly gifting plan",
  "New office": "Welcome kits for the office team",
  "New factory": "Kits for the plant team and opening gifts",
  "New hospital": "Kits for doctors and nurses, and opening gifts",
  "New school": "Kits for students and teachers",
  "New college": "Kits for students and faculty, and mementos",
  "New hotel": "Kits for the opening team and gifts for guests",
  "New showroom": "Gifts for first customers",
  "Real estate launch": "Booking and handover gifts for home buyers",
  "Product launch": "Launch kits for dealers and press",
  "Medical device launch": "Gifts for doctor meets and dealers",
  Merger: "One kit for the joined teams",
  "Award win": "Mementos for the team",
  Milestone: "Mementos for the team",
  "New company": "Welcome kits for the first team",
  "Big order win": "Gifts for the project team",
  Funding: "Welcome kits as the team grows",
};
// The moment to give a gift, and why the news is a reason to call. The app shows both on the card.
const OPENING = "Opening",
  ONBOARD = "Onboarding kits",
  LAUNCH = "Launch event",
  TEAM = "Team celebration",
  CLIENTS = "Client appreciation",
  YEARS = "Anniversary or milestone";
const OCCASION = {
  Hiring: ONBOARD,
  "Hiring 100+": ONBOARD,
  "New HR leader": ONBOARD,
  Funding: ONBOARD,
  "New company": ONBOARD,
  "New office": OPENING,
  "New factory": OPENING,
  "New hospital": OPENING,
  "New school": OPENING,
  "New college": OPENING,
  "New hotel": OPENING,
  "New showroom": OPENING,
  "Product launch": LAUNCH,
  "Medical device launch": LAUNCH,
  "Real estate launch": CLIENTS,
  Merger: TEAM,
  "Award win": TEAM,
  "Big order win": TEAM,
  Milestone: YEARS,
};
const OPENS = "An opening needs gifts for the first team and for guests, and suppliers are chosen before the day.",
  JOINS = "New people join in the next weeks, and each of them can get a welcome kit.";
const WHY = {
  Hiring: JOINS,
  "Hiring 100+": "A large group joins together, so one order can cover all of them.",
  "New HR leader": "A new HR head often reviews suppliers and wants a quick, visible win.",
  Funding: "New money usually means new people, and a wish to thank the team.",
  "New office": "Staff move to new desks, a natural day for a kit on each one.",
  "New factory": OPENS,
  "New hospital": OPENS,
  "New school": OPENS,
  "New college": OPENS,
  "New hotel": OPENS,
  "New showroom": OPENS,
  "Product launch": "Launches need gifts for dealers, press and the team that built it.",
  "Medical device launch": "Launches come with doctor and dealer meets, where gifts are usual.",
  "Real estate launch": "Home buyers get gifts at booking and at handover.",
  Merger: "Two teams become one, and a shared gift helps to mark it.",
  "Award win": "The people who won it deserve something to keep.",
  "Big order win": "A new project team is being formed and celebrated.",
  "New company": "A company that has just been registered is hiring its first team and has no gifting supplier yet.",
  Milestone: "Anniversaries are planned weeks ahead, with a gift for every employee.",
  "Added by the team": "Your own contact, so the first call is warm.",
};
// What kits commonly cost in India, used until the admin types their own prices.
const COMMON = { min: 800, max: 2000 };
/** What to offer and roughly how many, only where the news gives a number to count from. */
export function estimate(r, kit, staff = null) {
  const s = (r.signals || [])[0],
    gift = GIFT[s] || "Corporate gifts and kits",
    c = counts(r),
    each = kit?.max ? { ...kit, guess: false } : { ...COMMON, guess: true };
  const seats = num(/(\d[\d,]*)[\s-]?seat(?:er|s)?\b/i.exec(r.title || "")?.[1] || 0),
    office = c.area >= 1000 && (r.signals || []).includes("New office"),
    shared = /\band (\w+ )?other (firms|companies|tenants)\b/i.test(r.title || "");
  // The size of a new office says more than the jobs open there this month. A lease shared by several firms says nothing about one of them.
  const [count, basis] = office
    ? shared
      ? [0, ""]
      : [Math.round(c.area / 100 / 10) * 10, "one seat for every 100 sq ft of the office, a rough guide"]
    : seats && (r.signals || []).includes("New office")
      ? [seats, "seats in the new office"]
      : c.people >= 10
        ? [c.people, `${c.people.toLocaleString("en-IN")} people or openings in the news`]
        : c.homes && !(r.signals || []).includes("Big order win")
          ? [c.homes, `${c.homes.toLocaleString("en-IN")} homes in the news`]
          : c.students
            ? [c.students, `${c.students.toLocaleString("en-IN")} students in the news`]
            : // Occasions for everyone who works there. A worldwide number says little about one office, so large ones are left out.
              staff && !staff.world && staff.count <= 5000 && [TEAM, YEARS].includes(OCCASION[s])
              ? [staff.count, "one for each employee"]
              : [0, ""];
  return {
    gift,
    occasion: OCCASION[s] || CLIENTS,
    why: WHY[s] || "",
    count,
    basis,
    each,
    min: count * each.min,
    max: count * each.max,
  };
}

// ---- Public contacts, from the company's own website only
const plain = (html) =>
  html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/td|\/tr|\/span|\/a)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&rsquo;/g, "'")
    .replace(/&#64;|&commat;/g, "@")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
export const base = (host) => host.toLowerCase().replace(/^www\./, "");
export const pageTitle = (html) =>
  plain((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || "") +
  " " +
  ((/property=["']og:site_name["'][^>]*content=["']([^"']+)/i.exec(html) || [])[1] || "");
export function usefulLinks(html, from) {
  const out = new Map();
  for (const [, href] of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)/gi)) {
    let u;
    try {
      u = new URL(href.replace(/&amp;/g, "&"), from);
    } catch {
      continue;
    }
    if (
      u.protocol !== "https:" ||
      base(u.hostname) !== base(new URL(from).hostname) ||
      /\.(pdf|jpe?g|png|zip|docx?)$/i.test(u.pathname)
    )
      continue;
    const p = u.pathname.toLowerCase(),
      rank = /contact|reach-?us/.test(p)
        ? 1
        : /leader|management|team|people/.test(p)
          ? 2
          : /about|who-we-are|company/.test(p)
            ? 3
            : 0;
    u.search = "";
    if (rank && p.split("/").length <= 5 && !out.has(u.href)) out.set(u.href, rank);
  }
  const list = [...out].sort((a, b) => a[1] - b[1] || a[0].length - b[0].length),
    take = (n, most) =>
      list
        .filter((x) => x[1] === n)
        .slice(0, most)
        .map((x) => x[0]);
  return [...take(1, 2), ...take(2, 2), ...take(3, 1)];
}
const kindOf = (box) =>
  /^(hr|humanresources?|people|talent|careers?|jobs|recruit)/.test(box)
    ? "HR"
    : /^(purchase|procurement|vendor|sourcing|admin|facilit)/.test(box)
      ? "Purchase and admin"
      : /^(marketing|events?|brand|pr|media|communications?)/.test(box)
        ? "Marketing"
        : /^(info|contact|hello|enquir|inquir|office|mail|support|sales|help|care|reception|general|reach)/.test(box)
          ? "General"
          : "Named or other";
export function readContacts(html, url, site) {
  const text = plain(html),
    emails = new Map(),
    phones = new Map();
  for (const m of (html.replace(/%40|&#64;|&commat;/gi, "@") + "\n" + text).matchAll(
    /\b[a-z0-9][a-z0-9._%+-]{0,63}@([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4})/gi,
  )) {
    const value = m[0].toLowerCase(),
      host = m[1].toLowerCase(),
      label = (h) => h.split(".").sort((a, b) => b.length - a.length)[0];
    // Their own domain, the same name under another ending, or a free mailbox with their name in it. Other free mailboxes may be private.
    const own =
        host === site ||
        host.endsWith("." + site) ||
        site.endsWith("." + host) ||
        (label(host).length >= 5 && label(host) === label(site)),
      free =
        /^(gmail|yahoo|outlook|hotmail|rediffmail)\.(com|in|co\.in)$/.test(host) &&
        label(site).length >= 4 &&
        value
          .split("@")[0]
          .replace(/[^a-z0-9]/g, "")
          .includes(label(site).replace(/-/g, ""));
    if (!(own || free) || /\.(png|jpe?g|gif|svg|webp|css|js)$/.test(value)) continue;
    emails.set(value, { value, kind: kindOf(value.split("@")[0]), url });
  }
  const phone = (raw) => {
    let d = raw.replace(/\D/g, "");
    if (/^0+91\d{10}$/.test(d)) d = d.replace(/^0+/, "");
    if (/^0\d{10}$/.test(d)) d = "91" + d.slice(1);
    if (/^[6-9]\d{9}$/.test(d)) d = "91" + d;
    const free = /^1800\d{6,7}$/.test(d);
    if (free || /^91[1-9]\d{9}$/.test(d))
      phones.set(d, { value: free ? d : "+" + d.slice(0, 2) + " " + d.slice(2, 7) + " " + d.slice(7), url });
  };
  for (const m of html.matchAll(/href=["']tel:([^"']+)/gi)) {
    try {
      phone(decodeURIComponent(m[1]));
    } catch {}
  }
  for (const m of html.matchAll(/"telephone"\s*:\s*"([^"]{8,30})"/gi)) if (/^\s*(\+?\s?91|0)/.test(m[1])) phone(m[1]);
  // Ten digits without a country code are only taken for Indian on an Indian page.
  if (/\.in$/.test(site) || /\+\s?91\b/.test(text))
    for (const m of text.matchAll(
      /\b(?:ph|phone|tel|telephone|mob|mobile|call(?: us)?|contact(?: no| number)?)\b\.?\s*[:\-–]?\s*([6-9]\d{4}[\s-]?\d{5})\b/gi,
    ))
      phone(m[1]);
  for (const m of text.matchAll(/(?:\+\s?91|\b0)[\s-]?\(?\d{2,5}\)?[\s-]?\d{2,5}[\s-]?\d{2,5}(?:[\s-]?\d{1,4})?/g))
    phone(m[0]);
  return { emails: [...emails.values()], phones: [...phones.values()], text };
}
/** The number of employees a company states about itself. */
export function readStaff(text, url) {
  for (const m of text.matchAll(
    /(\d[\d,]{1,9})\s*\+?\s*(?:strong\s+)?(?:employees|team members|staff members|people strong)\b(?!\s+(?:trained|served|benefit|placed|of our clients))/gi,
  )) {
    const count = num(m[1]);
    if (count >= 10 && count <= 2e6) return { count, from: "their website", url };
  }
  return null;
}
/** The ages that companies celebrate. founded.py has the same rule. */
export const roundAge = (n) => [10, 15, 20, 25, 30, 40, 50, 60, 75].includes(n) || (n >= 100 && n % 25 === 0);
/** The round age a company reaches this year, or next year when this one is nearly over. 0 when there is none. */
export function nextBirthday(year, now = Date.now()) {
  const d = new Date(now),
    ages = [d.getUTCFullYear() - year, ...(d.getUTCMonth() >= 9 ? [d.getUTCFullYear() + 1 - year] : [])];
  return (year && ages.find(roundAge)) || 0;
}
/** The year a company says it was founded. "Since 1998" counts only where nothing clearer is written. */
export function readFounded(html, text, url, now = Date.now()) {
  const last = new Date(now).getUTCFullYear(),
    first = (list) => {
      const years = list.map((m) => Number(m[1])).filter((y) => y >= 1800 && y <= last);
      // Two different years on one page: nobody can tell which one is theirs.
      return new Set(years).size === 1 ? years[0] : 0;
    };
  const year =
    first([...html.matchAll(/"foundingDate"\s*:\s*"(\d{4})/g)]) ||
    first([
      ...text.matchAll(
        /\b(?:founded|established|incorporated|estd\.?|was started|inception)(?: back)?(?: in| on)?(?: the year)?[\s:]*(?:\d{1,2}(?:st|nd|rd|th)? )?(?:(?:january|february|march|april|may|june|july|august|september|october|november|december),? )?(\d{4})\b/gi,
      ),
    ]) ||
    first([...text.matchAll(/(?:^|\n)\s*since (\d{4})\b/gi)]);
  return year ? { year, url } : null;
}
/** Does robots.txt let everyone read this path? The longest rule that fits decides. */
export function allowed(robots, path) {
  let mine = false,
    last = "";
  const rules = [];
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(),
      v = m[2].trim();
    if (key === "user-agent") {
      mine = last === "user-agent" ? mine || v === "*" : v === "*";
    } else if (mine && v) rules.push([v.slice(0, 300).replace(/\*+/g, "*"), key === "allow"]);
    last = key;
  }
  const fits = rules
    .filter(([r]) =>
      new RegExp(
        "^" +
          r
            .replace(/[.+?^{}()|[\]\\]/g, "\\$&")
            .replace(/\*/g, ".*")
            .replace(/\$$/, "\\u0000"),
      ).test(path + "\u0000"),
    )
    .sort((a, b) => b[0].length - a[0].length || b[1] - a[1]);
  return !fits.length || fits[0][1];
}
// ---- People with a fitting job, read by plain rules. No page text or name goes to an AI service.
const AREA =
    /\b(human resources?|hr|people|talent|admin|administration|facilit(?:y|ies)|procurement|purchase|marketing|events?)\b/i,
  RANK = /\b(head|manager|director|chief|officer|lead|vp|vice president|president|gm)\b/i,
  TOP = /\b(chro|ceo|coo|cmo|cpo|founder|co-founder|managing director|chief (?:executive|operating) officer)\b/i;
const NOT_NAMES =
  /\b(join|us|we|meet|apply|now|all|get|quick|links?|follow|privacy|terms|policy|copyright|rights|reserved|menu|search|corporate|communications?|latest|key|open|positions?|our|the|team|about|contact|leadership|management|board|home|services?|solutions?|read|view|more|learn|limited|ltd|private|company|group|india|office|department|careers?|news|global|business|human|resources?|marketing|sales|technology|operations|finance|head|manager|director|chief|officer|president|founder|university|college|hospital|school|street|road|nagar|chennai|bengaluru|bangalore|hyderabad|kochi|coimbatore)\b/i;
const isJob = (s) =>
  s.length >= 2 &&
  s.length <= 90 &&
  (TOP.test(s) || (AREA.test(s) && RANK.test(s))) &&
  !/[.!?]\s+\S|@|\b(we|our|you|is|are|was|will|join|apply|looking|hiring|wanted|for the)\b/i.test(s);
const isName = (s) =>
  /^(?:(?:mr|ms|mrs|dr|shri|smt)\.?\s+)?\p{Lu}[\p{L}\p{M}.'’-]*(?:\s+\p{Lu}[\p{L}\p{M}.'’-]*){1,3}$/iu.test(s) &&
  /^\p{Lu}/u.test(s) &&
  s.length <= 50 &&
  !NOT_NAMES.test(s) &&
  !isJob(s) &&
  s.split(/\s+/).every((w) => /^\p{Lu}/u.test(w));
export const important = (role) =>
  /\b(hr|human|people|talent|chro)\b/i.test(role)
    ? 0
    : /\b(admin|administration|facilit|procurement|purchase)/i.test(role)
      ? 1
      : /\b(marketing|events?)\b/i.test(role)
        ? 2
        : 3;
export function readPeople(text, url) {
  const lines = text
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean),
    out = new Map(),
    keep = (name, role) => {
      if (!out.has(name)) out.set(name, { name, role, url });
    };
  lines.forEach((x, i) => {
    const both = /^(.{4,50}?)\s*(?:,|\||–|—|\s-\s)\s*(.{2,90})$/.exec(x);
    if (both && isName(both[1]) && isJob(both[2])) return keep(both[1], both[2]);
    if (!isJob(x)) return;
    // Most pages put the name just above the job title.
    if (isName(lines[i - 1] || "")) keep(lines[i - 1], x);
    else if (isName(lines[i + 1] || "") && !isJob(lines[i + 2] || "")) keep(lines[i + 1], x);
  });
  return [...out.values()].sort((a, b) => important(a.role) - important(b.role)).slice(0, 8);
}
