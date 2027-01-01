// The audit log: views, downloads and the list an admin reads.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { MIN, DAY, text, Refused } from "../util.js";

const SEEN = {
  details: "Opened the details",
  call: "Pressed Call",
  whatsapp: "Opened WhatsApp",
  email: "Opened an email",
  linkedin: "Opened LinkedIn",
  copy: "Copied a message",
  chat: "Opened the WhatsApp conversation",
};

export const activity = {
  /** Someone opened a company's details or pressed one of its contact buttons. */
  seen({ id, how }, me) {
    if (!Object.hasOwn(SEEN, how)) throw new Refused(400, "Unknown action.");
    this.lead_(me, id);
    return this.view(me, id, how);
  },

  view(me, id, how) {
    const [l] = this.all("SELECT * FROM leads WHERE id = ?", id);
    if (!l) return { ok: true };
    const key = [me.actor, l.id, how].join("|"),
      now = Date.now();
    if (now - (this.views.get(key) || 0) > 30 * MIN) {
      if (this.views.size > 5000) this.views.clear();
      this.views.set(key, now);
      this.audit(me, ["details", "chat"].includes(how) ? "Viewed" : "Contacted", SEEN[how], l);
    }
    return { ok: true };
  },

  /** Asked before a list is downloaded, so that every download is in the log. With "crm" the same list goes to the connected CRMs. */
  async exported({ what, count, filters, ids }, me) {
    this.need(me, "export");
    const said =
      `${text(what, 60)}: ${Math.max(0, Math.round(Number(count)) || 0)} rows` +
      (text(filters, 300) ? `. Filters: ${text(filters, 300)}` : "");
    if (!Array.isArray(ids)) {
      this.audit(me, "Exported", said);
      return { ok: true };
    }
    this.need(me, "crm");
    const hooks = this.all("SELECT * FROM hooks WHERE paused = 0");
    if (!hooks.length)
      throw new Refused(409, "No CRM is connected for this. The admin can add one in Settings, under Connections.");
    let n = 0;
    for (const id of new Set(ids.slice(0, 1000).map(String))) {
      const [l] = this.all("SELECT * FROM leads WHERE id = ?", id);
      if (!l || !this.sees(me, id)) continue;
      for (const h of hooks) this.queue(h, "lead.created", this.lead(l, h.private && this.can(me, "contacts")));
      n++;
    }
    await this.wake();
    this.audit(me, "Exported", `Sent to ${hooks.map((h) => h.name).join(", ")}. ${said}`);
    return { ok: true, sent: n };
  },

  auditList(q) {
    const where = [],
      args = [],
      add = (sql, v) => {
        if (v) {
          where.push(sql);
          args.push(v);
        }
      },
      most = Math.min(5000, Math.max(1, Number(q.get("limit")) || 100));
    add("id < ?", Number(q.get("before")));
    add("who = ?", q.get("who"));
    add("kind = ?", q.get("kind"));
    add("lead = ?", q.get("lead"));
    if (/^\d{4}-\d\d-\d\d$/.test(q.get("from") || "")) add("at >= ?", Date.parse(q.get("from") + "T00:00:00+05:30"));
    if (/^\d{4}-\d\d-\d\d$/.test(q.get("to") || "")) add("at < ?", Date.parse(q.get("to") + "T00:00:00+05:30") + DAY);
    return {
      rows: this.all(
        `SELECT * FROM audit ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ${most}`,
        ...args,
      ),
      people: this.all("SELECT DISTINCT who FROM (SELECT who FROM audit ORDER BY id DESC LIMIT 2000) ORDER BY who")
        .map((w) => w.who)
        .filter(Boolean),
    };
  },
};
