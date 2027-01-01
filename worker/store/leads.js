// Companies: what a card shows, what the team typed about them, adding and importing.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { rate, estimate, base, important, nextBirthday } from "../insight.js";
import * as wa from "../whatsapp.js";
import { sha, text, isoDay, words, sameWords, withOwn, BLOCKED, Refused } from "../util.js";

const OWN_TEXT = { name: 100, role: 100, phone: 40, email: 200, linkedin: 300, owner: 60, site: 200 },
  OWN_NUMBER = ["value", "stock", "low", "staff"];

const LETTER = { Hot: "A", Warm: "B", Cold: "C" };

const FIELDS = {
  name: "contact name",
  role: "job title",
  phone: "phone",
  email: "email",
  linkedin: "LinkedIn",
  owner: "owner",
  site: "website",
  value: "order value",
  stock: "kits held",
  low: "warning level",
  staff: "employees",
};

const SHARED_MAIL = /^(gmail|yahoo|outlook|hotmail|rediffmail|icloud|live|proton|protonmail|zoho|ymail|aol)\./;

const hostOf = (v) =>
  base(
    text(v)
      .replace(/^https?:\/\//i, "")
      .replace(/[/?#].*$/, ""),
  );

export const leads = {
  row(l, earlier = this.all("SELECT count(*) n FROM history WHERE id = ?", l.id)[0].n > 1, more = null) {
    const own = more ? more.own.get(l.id) || {} : this.own(l.id),
      r = JSON.parse(l.data),
      sheet = withOwn(JSON.parse(l.sheet || "{}"), own),
      f = more ? more.found.get(l.id) : this.all("SELECT data FROM found WHERE id = ?", l.id)[0]?.data;
    const found = f ? JSON.parse(f) : null,
      birthday = nextBirthday(found?.founded?.year),
      rating = rate(r, {
        named: !!own.name || !!found?.people?.some((p) => important(p.role) < 2),
        contact: !!(
          found?.people?.length ||
          sheet.phone ||
          sheet.email ||
          found?.emails?.length ||
          found?.phones?.length
        ),
        earlier,
        birthday,
      }),
      staff = own.staff ? { count: own.staff, from: "your team" } : found?.staff || null;
    return {
      ...r,
      sheet,
      own,
      found,
      base: r.score || 0,
      score: rating.score,
      grade: rating.grade,
      points: rating.why,
      priority: LETTER[rating.grade],
      offer: estimate(r, more ? more.kit : this.get("kit"), staff),
      staff,
      birthday,
      id: l.id,
      status: l.status,
      follow: l.follow,
      first: l.first,
    };
  },

  /** What the team typed about a company: contact, owner, order value, stock held and notes. It wins over the sheet. */
  own(id) {
    const [o] = this.all("SELECT data FROM own WHERE id = ?", id);
    return o ? JSON.parse(o.data) : {};
  },

  /** Each box of the form needs its own right. Anyone who may change a stage may take a lead that nobody owns. */
  mayEdit(me, { id, set, note, drop, checked }) {
    const keys = Object.keys(set && typeof set === "object" ? set : {}),
      own = this.own(text(id));
    if (
      keys.includes("owner") &&
      set.owner !== (own.owner || "") &&
      !(set.owner && set.owner === me.name && !own.owner && this.can(me, "status"))
    )
      this.need(me, "assign");
    if (keys.includes("value")) this.need(me, "money", "edit");
    if (keys.some((k) => ["name", "role", "phone", "email", "linkedin"].includes(k)) || note || drop || checked)
      this.need(me, "contacts", "edit");
    else if (keys.some((k) => k !== "owner")) this.need(me, "edit");
  },

  async edit({ id, set, note, by, drop, checked, lost }, me = null) {
    const [l] = this.all("SELECT * FROM leads WHERE id = ?", text(id));
    if (!l) throw new Refused(404, "That company is no longer in the list.");
    // Asked first, because it takes a moment. From reading to saving nothing may wait, or a colleague's change could be lost.
    const typed =
      set && typeof set === "object"
        ? Object.fromEntries(
            Object.keys(OWN_TEXT)
              .filter((k) => k in set)
              .map((k) => [k, text(set[k], OWN_TEXT[k])]),
          )
        : {};
    if (await this.isBlocked({ ...this.own(l.id), ...typed, company: JSON.parse(l.data).company }))
      throw new Refused(409, BLOCKED);
    const own = this.own(l.id),
      now = Date.now(),
      before = { ...own };
    own.notes ||= [];
    for (const [k, v] of Object.entries(set && typeof set === "object" ? set : {})) {
      if (Object.hasOwn(OWN_TEXT, k)) own[k] = text(v, OWN_TEXT[k]);
      else if (OWN_NUMBER.includes(k)) {
        if (v !== null && !(Number.isFinite(v) && v >= 0 && v <= 1e11))
          throw new Refused(400, "That number is not valid.");
        own[k] = v === null ? null : Math.round(v);
      }
    }
    if (own.site) {
      own.site = hostOf(own.site);
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(own.site)) throw new Refused(400, "Type the website like example.com.");
    }
    const moved = Object.keys(FIELDS).filter((k) => String(own[k] ?? "") !== String(before[k] ?? ""));
    // Typing a contact, or saying that it is still right, counts as checking it.
    if (checked || moved.some((k) => ["name", "phone", "email", "linkedin"].includes(k) && own[k]))
      own.checked = { at: now, by: text(by, 60) };
    if (lost) own.lost = lost;
    if (own.linkedin && !/^https:\/\//.test(own.linkedin))
      throw new Refused(400, "The LinkedIn address must start with https://.");
    if (text(note, 1000)) own.notes.unshift({ at: now, by: text(by, 60), text: text(note, 1000) });
    if (drop) own.notes = own.notes.filter((n) => n.at !== drop);
    own.notes = own.notes.slice(0, 200);
    this.sql.exec("INSERT OR REPLACE INTO own VALUES(?, ?)", l.id, JSON.stringify(own));
    this.sql.exec("UPDATE leads SET changed = ? WHERE id = ?", now, l.id);
    if (own.phone && own.phone !== before.phone) wa.adopt(this, l.id, own.phone);
    this.forSheet(l.id, this.sheetFields(own, set && typeof set === "object" ? Object.keys(set) : []));
    const what = moved.filter((k) => k !== "owner").map((k) => FIELDS[k]);
    if (moved.includes("owner"))
      this.audit(me, "Assigned", own.owner ? `Owner is now ${own.owner}` : "Owner taken away", l);
    if (what.length) this.audit(me, "Edited", "Changed: " + what.join(", "), l);
    if (checked) this.audit(me, "Edited", "Marked the contact as checked", l);
    if (text(note, 1000) && !lost) this.audit(me, "Edited", "Added a note", l);
    if (drop) this.audit(me, "Deleted", "Deleted a note", l);
    return { ok: true, own };
  },

  sheetFields(own, keys) {
    const out = {
      contact: [own.name, own.role].filter(Boolean).join(", "),
      notes: (own.notes || [])
        .slice(0, 10)
        .map((n) => `${isoDay(n.at)}${n.by ? " " + n.by : ""}: ${n.text}`)
        .join("\n"),
    };
    for (const [k, to] of [
      ["phone", "phone"],
      ["email", "email"],
      ["linkedin", "person"],
      ["owner", "owner"],
      ["value", "value"],
    ])
      if (keys.includes(k)) out[to] = own[k] ?? "";
    return out;
  },

  /** A list from a spreadsheet, at most 100 rows a call. */
  async importLeads({ rows, by }, me = null) {
    if (!Array.isArray(rows) || !rows.length || rows.length > 100)
      throw new Refused(400, "Send 1 to 100 rows at a time.");
    const out = { ok: true, added: 0, existed: 0, problems: [] },
      known = this.known();
    for (const r of rows)
      try {
        const a = await this.addLead({ ...r, by }, me, known);
        a.existed ? out.existed++ : out.added++;
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        out.problems.push(`${text(r?.company, 60) || "A row without a company"}: ${e.message}`);
      }
    return out;
  },

  /** Everything that tells two companies apart, read once. */
  known() {
    const found = new Map(this.all("SELECT id, data FROM found").map((f) => [f.id, JSON.parse(f.data)])),
      own = new Map(this.all("SELECT id, data FROM own").map((o) => [o.id, JSON.parse(o.data)]));
    return this.all("SELECT * FROM leads")
      .map((l) => {
        const f = found.get(l.id),
          o = own.get(l.id) || {},
          s = withOwn(JSON.parse(l.sheet || "{}"), o),
          company = JSON.parse(l.data).company;
        return {
          id: l.id,
          company,
          words: words(company),
          ...this.traits({
            site: o.site || f?.site,
            email: s.email,
            phones: [s.phone, ...(f?.phones || []).map((p) => p.value)],
          }),
        };
      })
      .filter((k) => k.company);
  },

  traits({ site, email, phones }) {
    const mail = text(email).toLowerCase().split("@")[1] || "";
    return {
      hosts: [hostOf(site), SHARED_MAIL.test(mail) ? "" : base(mail)].filter(Boolean),
      phones: phones.map((p) => text(p).replace(/\D/g, "").slice(-10)).filter((p) => p.length === 10),
    };
  },

  /** Companies already in the list that look like this one: same website, same phone or nearly the same name. */
  alike(b, known) {
    const t = this.traits({ site: b.site, email: b.email, phones: [b.phone] }),
      w = words(b.company);
    return known
      .map((k) => ({
        id: k.id,
        company: k.company,
        why: k.hosts.some((h) => t.hosts.includes(h))
          ? "the same website"
          : k.phones.some((p) => t.phones.includes(p))
            ? "the same phone number"
            : sameWords(w, k.words)
              ? "nearly the same name"
              : "",
      }))
      .filter((k) => k.why)
      .slice(0, 3);
  },

  /** A company the team found itself. live = 2 marks it: it is in no news update, so no update may remove it. */
  async addLead(b, me = null, known = null) {
    const company = text(b.company, 100),
      now = Date.now();
    if (!company) throw new Refused(400, "Type the company's name.");
    let id = (await sha(company.toLowerCase())).slice(0, 16),
      [l] = this.all("SELECT * FROM leads WHERE id = ?", id);
    if (!l) {
      const w = words(company).join(""),
        k = w && (known ||= this.known()).find((k) => k.words.join("") === w);
      if (k) [l] = this.all("SELECT * FROM leads WHERE id = ?", k.id);
    }
    if (l && !this.sees(me, l.id))
      throw new Refused(409, "A colleague already has this company. Ask the admin to give it to you.");
    if (!l && !b.sure) {
      const twins = this.alike(b, (known ||= this.known()));
      if (twins.length)
        throw new Refused(
          409,
          this.can(me, "all")
            ? `This looks like ${twins.map((t) => `${t.company} (${t.why})`).join(", ")}, which is already in the list.`
            : "This company seems to be in the list already. Ask the admin.",
          { twins: this.can(me, "all") ? twins : [] },
        );
    }
    const existed = !!l,
      given = {};
    for (const k of Object.keys(OWN_TEXT)) if (text(b[k])) given[k] = b[k];
    // Without the right to choose owners a new company can only become their own. Who sees only their own leads always owns what they add.
    if (!this.can(me, "assign") && given.owner !== me.name) delete given.owner;
    if (!this.can(me, "all")) given.owner = me.name;
    if (given.linkedin && !/^https:\/\//.test(text(given.linkedin)))
      throw new Refused(400, "The LinkedIn address must start with https://.");
    if (await this.isBlocked({ ...given, company })) throw new Refused(409, BLOCKED);
    if (l) {
      id = l.id;
      if (!l.live) this.sql.exec("UPDATE leads SET live = 2 WHERE id = ?", id);
    } else {
      const from = text(b.source, 200),
        data = {
          company,
          title: "",
          url: "",
          source: "Added by the team",
          date: new Date(now).toISOString(),
          signals: ["Added by the team"],
          score: 90,
          priority: "A",
          early: false,
          places: text(b.city, 60) ? [text(b.city, 60)] : [],
          size: "",
          sector: text(b.sector, 60) || "Other companies",
          ask: "HR head",
          why: from || "Added by the team",
          find_contact:
            "https://www.linkedin.com/search/results/people/?" +
            new URLSearchParams({ keywords: company + " HR head" }),
        };
      this.sql.exec(
        "INSERT INTO leads VALUES(?, ?, '{}', '', ?, '', 0, 2, ?, ?)",
        id,
        JSON.stringify(data),
        now,
        now,
        now,
      );
    }
    // A contact that is already there stays. A different one is kept as a note.
    const had = this.own(id),
      set = {},
      other = [];
    for (const [k, v] of Object.entries(given))
      if (!had[k]) set[k] = v;
      else if (k !== "owner" && text(v).toLowerCase() !== had[k].toLowerCase()) other.push(text(v));
    if (known && !existed)
      known.push({
        id,
        company,
        words: words(company),
        ...this.traits({ site: b.site, email: b.email, phones: [b.phone] }),
      });
    if (!existed) this.audit(me, "Added", text(b.source, 200) || "Added by the team", { id, company });
    const staff = Number(b.staff);
    if (!had.staff && staff > 0 && staff < 1e7) set.staff = Math.round(staff);
    const value = Number(b.value);
    if (!had.value && value > 0 && value <= 1e11) set.value = value;
    const note = [text(b.note, 900), other.length && "Another contact: " + other.join(", ")].filter(Boolean).join(". ");
    // The same list may be imported again, for example after the connection broke half way.
    const repeated = had.notes?.some((n) => n.text === text(note, 1000));
    await this.edit({ id, set, note: repeated ? "" : note, by: b.by }, me);
    const [row] = this.all("SELECT * FROM leads WHERE id = ?", id);
    if (!existed) this.emit("lead.created", row);
    return { ok: true, existed, row: { ...this.row(row), history: [] } };
  },

  /** Leads with everything the app shows about them. For a long list each table is read once, not once for each company. */
  full(list) {
    const few = list.length < 40,
      many = (q) => (few ? list.flatMap((l) => this.all(q + " WHERE id = ?", l.id)) : this.all(q)),
      past = {},
      byId = (q) => new Map(many(q).map((x) => [x.id, x.data]));
    for (const h of many("SELECT * FROM history"))
      (past[h.id] ||= []).push({ signal: h.signal, at: h.at, title: h.title });
    const own = byId("SELECT id, data FROM own"),
      found = byId("SELECT id, data FROM found"),
      kit = this.get("kit");
    for (const [k, v] of own) own.set(k, JSON.parse(v));
    return list
      .map((l) => {
        const history = (past[l.id] || []).sort((x, y) => y.at - x.at);
        return { ...this.row(l, history.length > 1, { own, found, kit }), history };
      })
      .sort((a, b) => b.score - a.score || b.base - a.base || (b.date || "").localeCompare(a.date || ""));
  },
};
