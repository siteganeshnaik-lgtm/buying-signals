// Finds a company's own website and reads its public contacts. Only that website is read, and its robots.txt is followed. Runs by itself in the app (findOne in index.js).
import { allowed, base, pageTitle, readContacts, readPeople, usefulLinks } from "./insight.js";

/** Raise this when looking gets better: companies without an email or phone are then looked up again by themselves. */
export const LOOKUP = 3;
const MOST = 36; // pages asked for one company; the server may make 50 requests at a time
const words = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/\b(limited|ltd|pvt|private|inc|group|india)\b|[^\p{L}\p{N}_\s]/gu, "")
    .split(/\s+/)
    .filter(Boolean);
const flat = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/,
  OTHERS =
    /^[\d.]+$|(^|\.)(linkedin|facebook|instagram|naukri|indeed|x|twitter|youtube|wikipedia|justdial|google|blogspot|wordpress)\.|workers\.dev$/;
const INDIA =
  /\+\s?91\b|\bindia\b|bengaluru|bangalore|chennai|hyderabad|kochi|coimbatore|tamil nadu|karnataka|kerala|telangana|andhra/i;

function reader() {
  let asked = 0;
  const rules = new Map(),
    get = async (url) => {
      if (++asked > MOST) return { status: 0, html: "", url };
      try {
        const r = await fetch(url, {
          signal: AbortSignal.timeout(9e3),
          headers: { "User-Agent": "Mozilla/5.0 (compatible; buying-signals/0.1)", Accept: "text/html,text/plain" },
        });
        if (!r.ok || !r.url.startsWith("https://") || !/text\/(html|plain)/.test(r.headers.get("Content-Type") || "")) {
          await r.body?.cancel();
          return { status: r.status, html: "", url: r.url };
        }
        return { status: r.status, html: (await r.text()).slice(0, 6e5), url: r.url };
      } catch {
        return { status: 0, html: "", url };
      }
    };
  const may = async (url) => {
    const u = new URL(url);
    if (!rules.has(u.origin)) rules.set(u.origin, get(u.origin + "/robots.txt"));
    const r = await rules.get(u.origin);
    return (r.status >= 400 && r.status < 500) || (r.status === 200 && allowed(r.html, u.pathname));
  };
  return async (url) => {
    if (!(await may(url))) return { html: "", url, refused: (await rules.get(new URL(url).origin)).status === 200 };
    const p = await get(url);
    return p.html && new URL(p.url).origin !== new URL(url).origin && !(await may(p.url))
      ? { html: "", url, refused: true }
      : p;
  };
}
/** The official website in Wikidata, only when exactly one entry carries the company's own name. */
async function known(company) {
  const ask = async (q) => {
      const r = await fetch("https://www.wikidata.org/w/api.php?format=json&" + new URLSearchParams(q), {
        signal: AbortSignal.timeout(8e3),
        headers: { "User-Agent": "buying-signals/0.1" },
      });
      return r.ok ? r.json() : {};
    },
    name = words(company).join("");
  try {
    const ids = (
      (await ask({ action: "wbsearchentities", type: "item", language: "en", limit: "7", search: company })).search ||
      []
    ).map((x) => x.id);
    if (!ids.length || !name) return "";
    const all = Object.values(
      (await ask({ action: "wbgetentities", props: "claims|labels", languages: "en", ids: ids.join("|") })).entities ||
        {},
    ).filter((e) => words(e.labels?.en?.value).join("") === name && e.claims?.P856);
    return all.length === 1 ? base(new URL(all[0].claims.P856.at(-1).mainsnak.datavalue.value).hostname) : "";
  } catch {
    return "";
  }
}
async function website(r, given, read, { places, guess }) {
  const name = flat(words(r.company).join("")),
    first = flat(words(r.company)[0] || ""),
    seen = new Set();
  // sure: a person typed it, or a list names it for this company. Otherwise the page's title must carry the name, and for a rarer address the page must also speak of India.
  const open = async (host, sure, rare) => {
    if (!host || seen.has(host) || !HOST.test(host) || OTHERS.test(host)) return null;
    seen.add(host);
    let p = await read("https://" + host + "/");
    if (p.refused && given) return p;
    if (!p.html) p = await read("https://www." + host + "/");
    if (!p.html) return null;
    const title = flat(pageTitle(p.html));
    // One shared word, such as "South" or "Global", is not enough where the address itself was only a guess.
    const fits =
      title.includes(name) ||
      (rare
        ? words(r.company)
            .filter((w) => flat(w).length > 2)
            .every((w) => title.includes(flat(w)))
        : first.length >= 5 && title.includes(first));
    return sure || (name && fits && (!rare || INDIA.test(p.html))) ? p : null;
  };
  if (given) return open(given, true);
  const listed = ((await places?.()) || []).filter(
    (p) => flat(p[0]) === flat(r.company) && p[4] && p[2] && (r.places || []).includes(p[2]),
  ); // many schools share a name, so the city must fit too
  if (listed.length === 1) {
    try {
      const p = await open(base(new URL(listed[0][4]).hostname), true);
      if (p) return p;
    } catch {}
  }
  const usual = /^[a-z0-9]{4,30}$/.test(name) ? [".com", ".in", ".co.in"].map((x) => name + x) : [];
  for (const host of usual) {
    const p = await open(host);
    if (p) return p;
  }
  const wiki = await open(await known(r.company), true);
  if (wiki) return wiki;
  const said = base(String((await guess?.()) || ""));
  if (said) {
    const p = await open(said, false, true);
    if (p) return p;
  }
  const school = /school|college|universit|institut|academy/i.test(r.company),
    all = flat(r.company.replace(/\b(limited|ltd|pvt|private)\b/gi, ""));
  const rare = /^[a-z0-9]{3,30}$/.test(name)
    ? [
        ...(all !== name && all.length <= 30 ? [all + ".com", all + ".in"] : []),
        ...(school
          ? [name + ".edu.in", name + ".ac.in", name + ".org"]
          : [name + "india.com", name + "group.com", name + ".org"]),
      ]
    : [];
  for (const host of rare.slice(0, 4)) {
    const p = await open(host, false, true);
    if (p) return p;
  }
  return null;
}
/** {site, host, emails, phones, people, staff, pages}, or {refused}, or null when no website was found. */
export async function lookup(r, given, { staff: readStaff, ...from } = {}) {
  const read = reader(),
    home = await website(r, given, read, from);
  if (!home) return null;
  if (home.refused) return { refused: true };
  const origin = new URL(home.url).origin,
    host = base(new URL(home.url).hostname),
    links = usefulLinks(home.html, home.url);
  // Some pages draw their menu later, so the usual address of a contact page is tried as well.
  if (!links.some((u) => /contact|reach-?us/i.test(u))) links.push(origin + "/contact-us", origin + "/contact");
  const pages = [home, ...(await Promise.all(links.map(read)))].filter((p) => p.html),
    emails = new Map(),
    phones = new Map(),
    people = new Map();
  let staff = null;
  for (const p of pages) {
    const c = readContacts(p.html, p.url, host);
    staff ||= readStaff?.(c.text, p.url) || null;
    for (const e of c.emails) if (!emails.has(e.value)) emails.set(e.value, e);
    for (const t of c.phones) if (!phones.has(t.value)) phones.set(t.value, t);
    for (const x of readPeople(c.text, p.url)) if (!people.has(x.name)) people.set(x.name, x);
  }
  return { site: origin, host, emails, phones, people, staff, pages: pages.length };
}
