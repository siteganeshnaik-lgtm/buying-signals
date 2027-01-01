// Do not contact. For people only a fingerprint is kept, so that the same details cannot come back. Companies and domains are kept by name.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { base } from "../insight.js";
import * as wa from "../whatsapp.js";
import { sha, text, words, withOwn, Refused } from "../util.js";

export const blocklist = {
  async marksOf({ name, company, email, phone, linkedin }) {
    const digits = text(phone).replace(/\D/g, "").slice(-10),
      keys = [
        text(email) && "e:" + text(email).toLowerCase(),
        digits.length === 10 && "p:" + digits,
        text(linkedin, 300) &&
          "l:" +
            text(linkedin, 300)
              .toLowerCase()
              .replace(/^https?:\/\/(\w+\.)?/, "")
              .replace(/[/?#]*$/, ""),
        text(name) &&
          text(company) &&
          "n:" + text(name).toLowerCase().replace(/\s+/g, " ") + "|" + words(company).join(" "),
      ].filter(Boolean);
    return Promise.all(keys.map(sha));
  },

  stopped() {
    return { companies: [], domains: [], ...this.get("stopped", {}) };
  },

  companyBlocked(name) {
    const w = words(name);
    return (
      w.length > 0 &&
      this.stopped().companies.some((c) => {
        const b = words(c);
        return b.join("") === w.join("") || (b.length > 1 && b.every((x, i) => x === w[i]));
      })
    );
  },

  domainBlocked(host) {
    return !!host && this.stopped().domains.some((d) => host === d || host.endsWith("." + d));
  },

  async isBlocked(person) {
    if (this.companyBlocked(person.company) || this.domainBlocked(text(person.email).toLowerCase().split("@")[1]))
      return true;
    if (!this.all("SELECT 1 FROM blocked LIMIT 1").length) return false;
    for (const h of await this.marksOf(person))
      if (this.all("SELECT 1 FROM blocked WHERE hash = ?", h).length) return true;
    return false;
  },

  async keepAllowed(list, as) {
    const out = [];
    for (const x of list || []) if (!(await this.isBlocked(as(x)))) out.push(x);
    return out;
  },

  async block(b, me = null) {
    const [l] = b.id ? this.all("SELECT * FROM leads WHERE id = ?", text(b.id)) : [];
    if (b.id && !l) throw new Refused(404, "That company is no longer in the list.");
    const s = this.stopped(),
      company = l && JSON.parse(l.data).company,
      given = text(b.value).toLowerCase(),
      gone = new Set();
    if (b.whole) {
      if (!company) throw new Refused(400, "Choose a company.");
      s.companies.push(company);
      gone.add(l.id);
    } else if (
      given &&
      !given.includes("@") &&
      /^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/.test(given) &&
      !/^[\d.+-]+$/.test(given)
    ) {
      const domain = base(given.replace(/^https?:\/\//, "").replace(/\/$/, ""));
      if (/^(gmail|yahoo|outlook|hotmail|rediffmail|icloud|live|proton|protonmail|zoho)\./.test(domain))
        throw new Refused(400, "Many people share that mail service. Type the person's whole email address.");
      if (!s.domains.includes(domain)) s.domains.push(domain);
      this.set("stopped", s);
      for (const x of this.all("SELECT * FROM leads").map((o) => this.row(o)))
        if (
          x.company &&
          (this.domainBlocked(text(x.sheet.email).toLowerCase().split("@")[1]) ||
            (x.found?.site && this.domainBlocked(base(new URL(x.found.site).hostname))))
        ) {
          gone.add(x.id);
          s.companies.push(x.company);
        }
    } else {
      const own = l ? this.own(l.id) : {},
        sheet = l ? withOwn(JSON.parse(l.sheet || "{}"), own) : {},
        person = l
          ? { name: own.name, company, email: sheet.email, phone: sheet.phone, linkedin: sheet.person }
          : given.includes("@")
            ? { email: given }
            : { phone: given },
        marks = await this.marksOf(person);
      if (!marks.length)
        throw new Refused(
          400,
          l
            ? "No person is saved for this company."
            : "Type a whole email address, a 10-digit phone number or a web domain.",
        );
      for (const h of marks) this.sql.exec("INSERT OR IGNORE INTO blocked VALUES(?, ?)", h, Date.now());
    }
    s.companies = [...new Set(s.companies)];
    this.set("stopped", s);
    // The sheet and any connected CRM hear "Skipped" before the company is removed here.
    for (const id of gone) {
      const [x] = this.all("SELECT status FROM leads WHERE id = ?", id);
      if (x.status !== "Skipped") await this.mark({ id, status: "Skipped" }, me);
      for (const t of ["leads", "own", "found", "history", "dates", "guess", "hot", "tosheet"])
        this.sql.exec(`DELETE FROM ${t} WHERE id = ?`, id);
      this.sql.exec("DELETE FROM handed WHERE kind = 'lead' AND id = ?", id);
      this.sql.exec("DELETE FROM msgs WHERE phone IN (SELECT phone FROM chats WHERE lead = ?)", id);
      this.sql.exec("DELETE FROM chats WHERE lead = ?", id);
    }
    // Delete the person everywhere the app keeps contacts.
    for (const x of this.all("SELECT id, data, sheet FROM leads")) {
      const name = JSON.parse(x.data).company,
        o = this.own(x.id),
        sheet = JSON.parse(x.sheet || "{}"),
        now = Date.now();
      let touched = false;
      if (await this.isBlocked({ ...o, company: name })) {
        for (const k of ["name", "role", "phone", "email", "linkedin"]) delete o[k];
        this.sql.exec("INSERT OR REPLACE INTO own VALUES(?, ?)", x.id, JSON.stringify(o));
        touched = true;
      }
      const clean = await this.cleanSheet(sheet);
      if (clean !== sheet || touched) this.forSheet(x.id, { contact: "", phone: "", email: "", person: "" });
      if (clean !== sheet) {
        this.sql.exec("UPDATE leads SET sheet = ? WHERE id = ?", JSON.stringify(clean), x.id);
        touched = true;
      }
      const [f] = this.all("SELECT data FROM found WHERE id = ?", x.id);
      if (f) {
        const d = JSON.parse(f.data),
          after = JSON.stringify({
            ...d,
            emails: await this.keepAllowed(d.emails, (e) => ({ email: e.value })),
            phones: await this.keepAllowed(d.phones, (e) => ({ phone: e.value })),
            people: await this.keepAllowed(d.people, (e) => ({ name: e.name, company: name })),
          });
        if (after !== f.data) {
          this.sql.exec("UPDATE found SET data = ? WHERE id = ?", after, x.id);
          touched = true;
        }
      }
      if (touched) this.sql.exec("UPDATE leads SET changed = ? WHERE id = ?", now, x.id);
    }
    for (const p of this.all("SELECT key, data FROM team WHERE kind = 'people'")) {
      const d = JSON.parse(p.data);
      if (!d.gone && (await this.isBlocked(d))) this.forget(p.key, d);
    }
    await wa.forget(this);
    // Messages to a CRM that are still waiting may hold the details.
    for (const o of this.all("SELECT id, body FROM outbox")) {
      const m = JSON.parse(o.body);
      if (
        m.status !== "Skipped" &&
        (await this.isBlocked({
          name: m.contact_name || m.name,
          company: m.company,
          email: m.email,
          phone: m.phone,
          linkedin: m.contact_linkedin,
        }))
      )
        this.sql.exec("DELETE FROM outbox WHERE id = ?", o.id);
    }
    this.audit(
      me,
      "Deleted",
      gone.size
        ? "Company removed and put on the do-not-contact list"
        : "Contact deleted and put on the do-not-contact list",
      l || { id: "", company: "" },
    );
    return { ok: true, removed: gone.size };
  },

  async unblock(value, me) {
    const v = text(value).toLowerCase(),
      s = this.stopped(),
      before = JSON.stringify(s),
      marks = await this.marksOf(v.includes("@") ? { email: v } : { phone: v });
    let n = 0;
    s.companies = s.companies.filter((c) => c.toLowerCase() !== v);
    s.domains = s.domains.filter((d) => d !== v);
    this.set("stopped", s);
    n += JSON.stringify(s) !== before;
    for (const h of marks) n += this.all("DELETE FROM blocked WHERE hash = ? RETURNING hash", h).length;
    if (!n) throw new Refused(404, "That is not on the list.");
    this.note("Something was taken off the do-not-contact list", me);
  },

  /** Remove a person met at an event. The empty entry tells every browser to remove it too. */
  forget(key, d) {
    const at = Math.max(Date.now(), Number(d.at) + 1);
    this.sql.exec(
      "INSERT OR REPLACE INTO team VALUES('people', ?, ?, ?)",
      key,
      JSON.stringify({ gone: true, name: "", event: d.event, at }),
      at,
    );
  },

  async cleanSheet(s) {
    const hit =
      (s.phone && (await this.isBlocked({ phone: s.phone }))) ||
      (s.email && (await this.isBlocked({ email: s.email }))) ||
      (s.person && (await this.isBlocked({ linkedin: s.person })));
    return hit ? { ...s, phone: "", email: "", person: "" } : s;
  },
};
