// Files that the team downloads from official sites and brings in: company registers and stock exchange announcements.
// The browser reads the file and sends only the companies that fit (web/files.js). The register is kept, so that the app
// finds the next anniversaries by itself every day.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { roundAge } from "../insight.js";
import { DAY, sha, same, text, json, words, isoDay, Refused } from "../util.js";

const MOST = 6000, // companies kept, those with the most capital first
  PART = 500, // companies in one row of the table, because each row that is written costs allowance
  A_DAY = 15, // new leads from the register each day, so that they do not bury the news
  AHEAD = 75, // days before an anniversary
  YOUNG = 120; // days in which a company counts as new

/** The next birthday: {age, day}. */
export function birthday(born, now) {
  const today = isoDay(now),
    year = Number(today.slice(0, 4)),
    rest = born.slice(4) === "-02-29" ? "-02-28" : born.slice(4),
    day = (year + rest >= today ? year : year + 1) + rest;
  return { age: Number(day.slice(0, 4)) - Number(born.slice(0, 4)), day };
}
const nice = (day) =>
  new Date(day).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const idOf = async (company) => (await sha(company.toLowerCase())).slice(0, 16);

export const register = {
  /** The addresses of the Google Alerts, for the hourly update. It knows the shared password, and nobody else may ask. */
  async alertsFor(request) {
    const wrong = this.guard(request),
      given = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!this.env.TEAM_HASH || !same(await sha(given), this.env.TEAM_HASH)) {
      wrong();
      throw new Refused(401, "Wrong key.");
    }
    return json({ alerts: this.get("alerts", []) });
  },

  registered() {
    return this.all("SELECT data FROM register ORDER BY part").flatMap((p) => JSON.parse(p.data));
  },

  registerSize() {
    return { ...this.get("registerInfo", {}), companies: this.registered().length };
  },

  keep(list) {
    this.sql.exec("DELETE FROM register");
    for (let i = 0; i < list.length; i += PART)
      this.sql.exec("INSERT INTO register VALUES(?, ?)", i / PART, JSON.stringify(list.slice(i, i + PART)));
  },

  async takeFile({ kind, rows, by }, me) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 3000)
      throw new Refused(400, "Send 1 to 3,000 companies at a time.");
    if (kind === "exchange") return this.takeExchange(rows, me);
    if (kind !== "register") throw new Refused(400, "That kind of file is not known.");
    const all = new Map(this.registered().map((c) => [c.name.toLowerCase(), c]));
    let taken = 0;
    for (const r of rows) {
      const c = {
        name: text(r?.name, 100),
        born: text(r?.born, 10),
        city: text(r?.city, 60),
        capital: Math.round(Number(r?.capital)) || 0,
      };
      if (!c.name || !/^\d{4}-\d\d-\d\d$/.test(c.born) || !(Date.parse(c.born) <= Date.now())) continue;
      all.set(c.name.toLowerCase(), { ...all.get(c.name.toLowerCase()), ...c });
      taken++;
    }
    if (!taken) throw new Refused(400, "No company with a name and a registration date was found.");
    const list = [...all.values()].sort((a, b) => b.capital - a.capital).slice(0, MOST);
    this.ctx.storage.transactionSync(() => this.keep(list));
    this.set("registerInfo", { at: Date.now(), by: text(by, 60) });
    this.audit(me, "Added", `Company register brought in, ${taken} companies`);
    return { ok: true, kept: list.length, added: await this.release(A_DAY) };
  },

  /** Companies from the register whose reason to call has come. Runs with each update, and at most A_DAY leads a day come from it. */
  async release(more = 0) {
    const now = Date.now(),
      today = isoDay(now),
      count = this.get("released"),
      used = count?.day === today ? count.n : 0,
      room = A_DAY + (more && used ? more : 0) - used;
    if (room <= 0) return 0;
    const list = this.registered(),
      due = [];
    for (const c of list) {
      const { age, day } = birthday(c.born, now),
        days = (Date.parse(day) - Date.parse(today)) / DAY;
      if (roundAge(age) && days <= AHEAD && c.told !== day) due.push({ c, age, day, told: day });
      else if (!c.told && now - Date.parse(c.born) < YOUNG * DAY) due.push({ c, told: c.born });
    }
    if (!due.length) return 0;
    const known = this.known(),
      names = new Set(known.map((k) => k.words.join("")));
    let added = 0;
    for (const { c, age, day, told } of due.sort((a, b) => b.c.capital - a.c.capital)) {
      if (added >= room) break;
      c.told = told;
      const key = words(c.name).join("");
      if (!key || names.has(key) || this.companyBlocked(c.name)) continue;
      names.add(key);
      const size =
        c.capital >= 1e7 ? `, paid-up capital ₹${Math.round(c.capital / 1e7).toLocaleString("en-IN")} crore` : "";
      await this.plant({
        company: c.name,
        signals: [age ? "Milestone" : "New company"],
        title: age ? `${c.name} turns ${age} on ${nice(day)}` : `${c.name} was registered on ${nice(c.born)}`,
        why: (age ? `${age} years on ${nice(day)}` : `Registered on ${nice(c.born)}`) + size,
        source: "Company register",
        places: c.city ? [c.city] : [],
        due: age ? day : isoDay(Date.parse(c.born) + YOUNG * DAY),
      });
      added++;
    }
    this.ctx.storage.transactionSync(() => this.keep(list));
    this.set("released", { day: today, n: used + added });
    return added;
  },

  async takeExchange(rows, me) {
    const known = this.known();
    let added = 0,
      existed = 0;
    for (const r of rows.slice(0, 200)) {
      const company = text(r?.company, 100),
        at = Date.parse(r?.date),
        key = words(company).join("");
      if (!key || !(at <= Date.now() + DAY) || this.companyBlocked(company)) continue;
      const old = known.find((k) => k.words.join("") === key);
      if (old) {
        // A company that is already there keeps its news. The announcement joins its history, which is one more reason to call.
        this.sql.exec(
          "INSERT INTO history VALUES(?, ?, ?, ?) ON CONFLICT(id, signal) DO UPDATE SET at = excluded.at, title = excluded.title WHERE excluded.at > at",
          old.id,
          text(r.signal, 40),
          at,
          text(r.title, 300),
        );
        this.sql.exec("UPDATE leads SET changed = ? WHERE id = ?", Date.now(), old.id);
        existed++;
        continue;
      }
      const id = await this.plant({
        company,
        signals: [text(r.signal, 40)],
        title: text(r.title, 300),
        why: text(r.signal, 40) + ", told to the stock exchange",
        source: "Stock exchange",
        places: (Array.isArray(r.places) ? r.places : []).slice(0, 3).map((p) => text(p, 60)),
        date: new Date(at).toISOString(),
        due: isoDay(at + 60 * DAY),
      });
      known.push({ id, company, words: words(company) });
      added++;
    }
    this.audit(me, "Added", `Stock exchange announcements brought in, ${added} new companies`);
    return { ok: true, added, existed };
  },

  /** A new lead from a file. live = 2, because no news update knows it; "due" is the day after which it leaves the list again. */
  async plant(data) {
    const id = await idOf(data.company),
      now = Date.now();
    data = {
      url: "",
      score: 70,
      priority: "B",
      early: false,
      size: "",
      sector: "Other companies",
      ask: "HR head",
      date: new Date(now).toISOString(),
      find_contact:
        "https://www.linkedin.com/search/results/people/?" +
        new URLSearchParams({ keywords: data.company + " HR head" }),
      ...data,
    };
    this.sql.exec(
      "INSERT OR IGNORE INTO leads VALUES(?, ?, '{}', '', ?, '', 0, 2, ?, ?)",
      id,
      JSON.stringify(data),
      now,
      now,
      now,
    );
    return id;
  },

  /** A lead from a file leaves the list when its day has passed, unless someone has worked on it. */
  clearOld(now) {
    const today = isoDay(now);
    for (const l of this.all(
      "SELECT id, data FROM leads WHERE live = 2 AND status = '' AND id NOT IN (SELECT id FROM own)",
    )) {
      const { due } = JSON.parse(l.data);
      if (due && due < today) this.sql.exec("UPDATE leads SET live = 0, changed = ? WHERE id = ?", now, l.id);
    }
  },
};
