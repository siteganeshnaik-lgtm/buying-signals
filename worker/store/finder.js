// Public contacts from a company's own website. Other sites are never opened, robots.txt is followed, and nothing goes to an AI service.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { base, readStaff, important } from "../insight.js";
import { lookup, LOOKUP } from "../lookup.js";
import { MIN, DAY, text, words, BLOCKED, Refused } from "../util.js";

/** Version 2 of the lookup could take the website of a company with a similar name. What it found by itself is checked again, and dropped if it does not hold. */
const UNSURE = (auto, d) => !!auto && d.v === 2;

export const finder = {
  async find({ id, site, auto }) {
    const [l] = this.all("SELECT * FROM leads WHERE id = ?", text(id));
    if (!l) throw new Refused(404, "That company is no longer in the list.");
    const r = JSON.parse(l.data),
      given = base((text(site) || this.own(l.id).site || "").replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "")),
      save = (data) => {
        this.sql.exec(
          "INSERT OR REPLACE INTO found VALUES(?, ?, ?, ?)",
          l.id,
          JSON.stringify(data),
          Date.now(),
          auto ? 1 : 0,
        );
        this.sql.exec("UPDATE leads SET changed = ? WHERE id = ?", Date.now(), l.id);
        return { ok: true, found: data };
      };
    const got = await lookup(r, given, {
      staff: readStaff,
      places: () => this.placeSites(),
      guess: () => this.guessSite(r, auto),
    });
    if (got?.refused) throw new Refused(409, "That website asks not to be read by apps. Open it yourself instead.");
    if (!got)
      throw new Refused(
        404,
        given
          ? "That website could not be opened. Check the address."
          : "Their website could not be found. Type its address and try again.",
      );
    if (this.domainBlocked(got.host)) throw new Refused(409, BLOCKED);
    const { emails, phones, people, staff, founded } = got;
    const order = ["HR", "Purchase and admin", "Marketing", "Named or other", "General"],
      list = (await this.keepAllowed([...emails.values()], (e) => ({ email: e.value })))
        .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
        .slice(0, 12);
    // Does the domain take mail at all? null means that the check itself did not work.
    let mail = null;
    if (list.length)
      try {
        const m = await (
          await fetch(
            `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(list[0].value.split("@")[1])}&type=MX`,
            { signal: AbortSignal.timeout(5e3), headers: { Accept: "application/dns-json" } },
          )
        ).json();
        if (m.Status === 0 || m.Status === 3) mail = (m.Answer || []).some((a) => a.type === 15);
      } catch {}
    return save({
      site: got.site,
      emails: list,
      phones: (await this.keepAllowed([...phones.values()], (t) => ({ phone: t.value }))).slice(0, 6),
      people: (await this.keepAllowed([...people.values()], (p) => ({ name: p.name, company: r.company })))
        .sort((a, b) => important(a.role) - important(b.role))
        .slice(0, 8),
      mail,
      staff: staff || (await this.wikidata(r.company)),
      founded,
      sized: 1,
      v: LOOKUP,
      pages: got.pages,
      at: Date.now(),
    });
  },

  /** The number of employees from Wikidata, only when exactly one entry carries the company's own name. It counts everyone worldwide. */
  async wikidata(company) {
    const ask = async (q) => {
        const r = await fetch("https://www.wikidata.org/w/api.php?format=json&" + new URLSearchParams(q), {
          signal: AbortSignal.timeout(8e3),
          headers: { "User-Agent": "buying-signals/0.1" },
        });
        return r.ok ? r.json() : {};
      },
      flat = (s) =>
        words(s)
          .filter((w) => !["inc", "plc", "corporation", "company", "co"].includes(w))
          .join("");
    try {
      const ids = (
        (await ask({ action: "wbsearchentities", type: "item", language: "en", limit: "7", search: company })).search ||
        []
      ).map((x) => x.id);
      if (!ids.length || !flat(company)) return null;
      const all = Object.values(
        (await ask({ action: "wbgetentities", props: "claims|labels", languages: "en", ids: ids.join("|") }))
          .entities || {},
      ).filter((e) => flat(e.labels?.en?.value) === flat(company) && e.claims?.P1128);
      if (all.length !== 1) return null;
      const best = all[0].claims.P1128.map((c) => ({
        count: Number(c.mainsnak?.datavalue?.value?.amount),
        year: Number(c.qualifiers?.P585?.[0]?.datavalue?.value?.time?.slice(1, 5)) || 0,
      }))
        .filter((c) => c.count > 0)
        .sort((a, b) => b.year - a.year)[0];
      return best
        ? {
            count: best.count,
            year: best.year,
            from: "Wikidata",
            world: true,
            url: "https://www.wikidata.org/wiki/" + all[0].id,
          }
        : null;
    } catch {
      return null;
    }
  },

  /** Websites from the places list, by name: schools, colleges and hospitals that OpenStreetMap knows. */
  async placeSites() {
    try {
      return (await (await this.env.ASSETS.fetch("https://app/places.json")).json()).places;
    } catch {
      return [];
    }
  },

  /** The AI's guess at a website. It is only used when the page itself carries the company's name. By itself the app asks at most 30 times a day, so that the free allowance stays for people. */
  async guessSite(r, auto) {
    if (auto) {
      const day = new Date().toISOString().slice(0, 10),
        used = this.get("guessed"),
        n = used?.day === day ? used.n : 0;
      if (n >= 30) return "";
      this.set("guessed", { day, n: n + 1 });
    }
    try {
      const said = await this.think(
        "You know the official websites of companies in India. Answer with one domain name only, such as example.com, or the word unknown. Never guess.",
        `Official website of: ${r.company} (${r.sector || "company"}, ${(r.places || []).join(", ") || "India"})`,
        60,
      );
      return /\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/i.exec(said)?.[1] || "";
    } catch {
      return "";
    }
  },

  /** The next company to look up by itself: the strongest one not looked up yet, or not for 90 days. Where no email or phone was found, again after 21 days, and at once when the way of looking has improved. One a minute, at most 300 a day, and 100 more for new companies. */
  nextFind() {
    const today = this.all("SELECT count(*) n FROM found WHERE auto = 1 AND at > ?", Date.now() - DAY)[0].n;
    if (today >= 400) return null;
    const rows = this.all("SELECT id, data, at, auto FROM found"),
      known = new Set(rows.map((f) => f.id));
    const done = rows.filter((f) => {
        const d = JSON.parse(f.data);
        return (
          f.at > Date.now() - 90 * DAY &&
          d.sized &&
          (UNSURE(f.auto, d)
            ? false
            : d.emails?.length || d.phones?.length || (d.v === LOOKUP && f.at > Date.now() - 21 * DAY))
        );
      }),
      skip = new Set(done.map((f) => f.id));
    // The last 100 of the day are kept for companies that are new, so that a fresh lead never waits behind old ones.
    return (
      this.full(
        this.all("SELECT * FROM leads WHERE live > 0 AND status != 'Skipped'").filter(
          (l) => !skip.has(l.id) && (today < 300 || !known.has(l.id)),
        ),
      ).find((r) => r.company && r.signals?.length)?.id ||
      // With nothing else to do: websites read before the app looked for the founding year, at most 200 a day.
      (today < 200 && rows.find((f) => JSON.parse(f.data).site && JSON.parse(f.data).founded === undefined)?.id) ||
      null
    );
  },

  async findOne() {
    const id = this.nextFind();
    this.set("findAt", id ? Date.now() + MIN : 0);
    if (!id) return;
    let ok = true;
    try {
      await this.find({ id, auto: true });
    } catch {
      ok = false;
    }
    // A site that refused or failed counts as looked up too, so that it is not asked again and again.
    if (!ok) {
      const [f] = this.all("SELECT data, auto FROM found WHERE id = ?", id),
        [l] = this.all("SELECT data FROM leads WHERE id = ?", id),
        had =
          f && !UNSURE(f.auto, JSON.parse(f.data))
            ? JSON.parse(f.data)
            : { site: "", emails: [], phones: [], people: [], at: Date.now() };
      if (l) {
        const staff = had.staff || (await this.wikidata(JSON.parse(l.data).company));
        this.sql.exec(
          "INSERT OR REPLACE INTO found VALUES(?, ?, ?, 1)",
          id,
          JSON.stringify({ ...had, staff, founded: had.founded || null, sized: 1, v: LOOKUP }),
          Date.now(),
        );
        if (staff) this.sql.exec("UPDATE leads SET changed = ? WHERE id = ?", Date.now(), id);
      }
    }
  },
};
