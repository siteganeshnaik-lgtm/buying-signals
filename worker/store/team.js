// Shared notes on events, people met and the team list.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { text } from "../util.js";

const KINDS = ["plans", "people", "members"];

export const team = {
  async team(sent, by, me = null) {
    const secret = ["phone", "email", "note"],
      open = this.can(me, "contacts");
    for (const kind of this.can(me, "events") ? KINDS : [])
      for (const x of (Array.isArray(sent[kind]) ? sent[kind] : []).slice(0, 300)) {
        let { key, only, ...value } = x || {};
        if (typeof key === "string" && Array.isArray(only)) {
          const [o] = this.all("SELECT data, at FROM team WHERE kind = ? AND key = ?", kind, key);
          if (o) {
            const was = JSON.parse(o.data);
            value = {
              ...was,
              ...Object.fromEntries(only.filter((k) => k in value).map((k) => [k, value[k]])),
              by: value.by,
              at: o.at >= value.at ? o.at + 1 : value.at,
            };
          }
        }
        // Someone who cannot see contact details cannot overwrite them either.
        if (kind === "people" && !open) {
          const [o] = this.all("SELECT data FROM team WHERE kind = 'people' AND key = ?", text(key, 300));
          if (o) {
            const was = JSON.parse(o.data);
            for (const k of secret) {
              delete value[k];
              if (k in was) value[k] = was[k];
            }
          }
          delete value.veiled;
        }
        if (by) value.by = by;
        const body = JSON.stringify(value);
        if (typeof key !== "string" || !key || key.length > 300 || !(Number(value.at) > 0) || body.length > 5000)
          continue;
        if (kind === "people" && !value.gone && (await this.isBlocked(value))) {
          this.forget(key, value);
          continue;
        }
        const [old] = this.all("SELECT data, at FROM team WHERE kind = ? AND key = ?", kind, key);
        if (old && (old.at > value.at || old.data === body)) continue;
        this.sql.exec("INSERT OR REPLACE INTO team VALUES(?, ?, ?, ?)", kind, key, body, Number(value.at));
        if (kind === "people" && !value.gone) this.emit("person.saved", { key, ...value });
        if (me && kind !== "members")
          this.audit(
            me,
            value.gone ? "Deleted" : "Edited",
            kind === "people" ? `Person met at ${text(value.event, 100) || "an event"}` : `Event: ${text(key, 100)}`,
          );
        if (me && kind === "members")
          this.audit(me, value.gone ? "Deleted" : "Added", `Team list: ${text(value.name, 60)}`);
      }
    const out = { plans: [], people: [], members: [] };
    for (const r of this.all("SELECT * FROM team")) {
      const d = JSON.parse(r.data);
      if (r.kind === "people" && !open) {
        for (const k of secret) delete d[k];
        d.veiled = true;
      }
      out[r.kind]?.push({ ...d, key: r.key });
    }
    const status = {},
      signals = {},
      sectors = {};
    for (const l of this.can(me, "all") ? this.all("SELECT data, status FROM leads") : []) {
      const s = l.status || "To review";
      status[s] = (status[s] || 0) + 1;
      if (!l.status || l.status === "Skipped") continue;
      const d = JSON.parse(l.data),
        good = ["Replied", "Meeting", "Quoted", "Won"].includes(l.status),
        count = (to, x) => {
          const n = (to[x] ||= { tried: 0, good: 0 });
          n.tried++;
          if (good) n.good++;
        };
      for (const x of d.signals || []) count(signals, x);
      count(sectors, d.sector || "Other companies");
    }
    return { ok: true, team: { ...out, pipeline: { status, signals, sectors } } };
  },
};
