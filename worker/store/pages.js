// What the page loads, and what changed since it last asked.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import * as wa from "../whatsapp.js";

export const pages = {
  shown(me = null, more = "", ...args) {
    return this.mineOnly(
      me,
      this.full(
        this.all(
          "SELECT * FROM leads WHERE (live > 0 OR status NOT IN ('', 'Skipped') OR (status = '' AND id IN (SELECT id FROM own)))" +
            more,
          ...args,
        ),
      ),
    ).map((r) => this.veil(me, r));
  },

  mineOnly(me, rows) {
    return this.can(me, "all") ? rows : rows.filter((r) => me.name && r.own.owner === me.name);
  },

  data(me) {
    const rows = this.shown(me),
      goal = this.get("goal"),
      sheet = this.get("sheet");
    return {
      at: Date.now(),
      stopped: { ...this.stopped(), marks: this.all("SELECT hash FROM blocked").map((b) => b.hash) },
      goal: goal && !this.can(me, "money") ? { ...goal, value: 0 } : goal,
      templates: this.get("templates", {}),
      kitSet: !!this.get("kit"),
      crm: !!this.all("SELECT 1 FROM hooks WHERE paused = 0 LIMIT 1").length,
      access: this.access(me),
      market: this.market(me),
      updated: this.get("updated"),
      failed: this.get("failed", 0),
      rows,
      events: this.get("events"),
      wa: wa.state(this, me),
      sheet: sheet && this.can(me, "contacts") && this.can(me, "all") ? { open: sheet.open } : null,
      sheetMissed: this.get("sheetMissed", false),
      giftflow: this.get("giftflow")
        ? Object.fromEntries(this.all("SELECT kind, id, at FROM handed").map((h) => [h.kind + "|" + h.id, h.at]))
        : null,
    };
  },

  /** What colleagues changed since the last look. The app asks every few seconds, so this reads only what is new. */
  access(me) {
    return [...me.rights].sort().join() + "|" + me.name;
  },

  changes(since, me) {
    const at = Date.now(),
      p = (this.pulse ||= {
        last: this.all("SELECT max(changed) m FROM leads")[0].m || 0,
        updated: this.get("updated"),
        team: this.all("SELECT max(at) m FROM team")[0].m || 0,
        wa: !!this.get("wa"),
        chat: this.all("SELECT max(changed) m FROM chats")[0].m || 0,
        total: this.all(
          "SELECT count(*) n FROM leads WHERE live > 0 OR status NOT IN ('', 'Skipped') OR (status = '' AND id IN (SELECT id FROM own))",
        )[0].n,
      });
    const all = this.can(me, "all"),
      total = all ? p.total : ((p.of ||= {})[me.name] ??= this.shown(me).length),
      rows = p.last >= since ? this.shown(null, " AND changed >= ?", since) : [],
      mine = this.mineOnly(me, rows);
    return {
      at,
      total,
      chats: p.chat >= since ? wa.list(this, me, since) : [],
      wa: p.wa,
      updated: p.updated,
      team: p.team,
      access: this.access(me),
      rows: mine.map((r) => this.veil(me, r)),
      gone: all ? [] : rows.filter((r) => !mine.includes(r)).map((r) => r.id),
    };
  },

  /** How far the team has come with each kind of organisation in each place, over everything ever found. */
  market(me = null) {
    const out = {},
      mine = this.can(me, "all") ? null : new Set(this.shown(me).map((r) => r.id));
    for (const l of this.all("SELECT id, data, status FROM leads")) {
      if (mine && !mine.has(l.id)) continue;
      const r = JSON.parse(l.data);
      if (!r.company || l.status === "Skipped") continue;
      const sector = r.sector || "Other companies",
        place = r.places?.[0] || "",
        c = (out[sector + "|" + place] ||= { sector, place, found: 0, contacted: 0, talking: 0, won: 0 });
      c.found++;
      if (l.status) c.contacted++;
      if (["Replied", "Meeting", "Quoted"].includes(l.status)) c.talking++;
      if (l.status === "Won") c.won++;
    }
    return Object.values(out);
  },
};
