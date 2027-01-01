// The hourly update from GitHub.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { MIN, DAY, STATUSES, sha, same, text, json, words, sameWords, Refused } from "../util.js";

const fromSheet = (s) => (s === "Skip" ? "Skipped" : STATUSES.slice(1).includes(s) ? s : "");

export const ingest = {
  async ingest(request) {
    const key = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!this.env.INGEST_KEY || !same(await sha(key), await sha(this.env.INGEST_KEY)))
      throw new Refused(401, "Wrong key.");
    const sent = await this.body(request);
    if (sent.reset_admin) {
      this.sql.exec("DELETE FROM kv WHERE k = 'admin'");
      this.sql.exec("UPDATE sessions SET admin_until = 0");
      this.set("settings", { ...this.settings(), ownOnly: false });
      this.note("Admin password removed from GitHub");
      return json({ ok: true });
    }
    if (sent.check_ai) {
      const [l] = this.all("SELECT * FROM leads WHERE live > 0 LIMIT 1");
      const letters = (await this.write({ id: l?.id, kind: "whatsapp", language: "English" })).text.length;
      return json({ ok: true, letters, model: this.lastModel });
    }
    if (!Array.isArray(sent.rows) || !sent.rows.length || !Date.parse(sent.updated))
      throw new Refused(400, "No companies were sent.");
    const at = Date.parse(sent.updated),
      now = Date.now(),
      firstRun = this.get("updated") === null;
    if (at < Date.parse(this.get("updated") || 0)) return json({ ok: true, skipped: "older than the current data" });
    const rows = [];
    for (const r of sent.rows)
      if (!this.companyBlocked(r.company))
        rows.push([
          (await sha(text(r.company || r.title, 500).toLowerCase())).slice(0, 16),
          r.sheet ? { ...r, sheet: await this.cleanSheet(r.sheet) } : r,
        ]);
    let added = 0;
    this.ctx.storage.transactionSync(() => {
      const old = new Map(this.all("SELECT * FROM leads").map((l) => [l.id, l])),
        seen = new Set();
      // The news may use a longer or shorter name for a company we already have. It keeps its place, status and history.
      const inBatch = new Set(rows.map(([id]) => id)),
        spare = [...old.values()]
          .filter((o) => !inBatch.has(o.id))
          .map((o) => [o, words(JSON.parse(o.data).company)])
          .filter(([, w]) => w.length)
          .sort(([a], [b]) => !!b.status - !!a.status || b.changed - a.changed);
      const guess = new Map(this.all("SELECT * FROM guess").map((g) => [g.id, g.sector]));
      for (let [id, { sheet, ...r }] of rows) {
        let renamed = false;
        if (!old.has(id) && r.company) {
          const w = words(r.company),
            i = spare.findIndex(([, x]) => sameWords(w, x));
          if (i >= 0) {
            id = spare[i][0].id;
            spare.splice(i, 1);
          }
        }
        if (seen.has(id)) continue;
        seen.add(id);
        const before = old.has(id) ? JSON.parse(old.get(id).data) : null;
        if (before && r.company && (before.company !== r.company || before.was)) {
          renamed = before.company !== r.company;
          r.was = renamed ? before.company : before.was;
          const had = JSON.parse(old.get(id).sheet || "{}");
          if (sheet && Object.keys(sheet).length)
            for (const k of ["phone", "email", "person", "notes"]) sheet[k] ||= had[k];
        }
        for (const s of r.signals || [])
          this.sql.exec(
            "INSERT INTO history VALUES(?, ?, ?, ?) ON CONFLICT(id, signal) DO UPDATE SET at = excluded.at, title = excluded.title WHERE excluded.title != title AND excluded.at > at",
            id,
            s,
            Date.parse(r.date) || at,
            r.title || "",
          );
        if (guess.get(id) && r.sector === "Other companies") r.sector = guess.get(id);
        const o = old.get(id),
          known = sheet && Object.keys(sheet).length > 0,
          mine = o && (o.pending || o.status_at > at || ((renamed || o.live === 2) && o.status));
        // A company known only from the sheet has no headline of its own any more, so keep the one we had.
        const data = JSON.stringify(o && !r.date ? JSON.parse(o.data) : r),
          sheetText = known ? JSON.stringify(sheet) : o?.sheet || "{}";
        const status = known && !mine ? fromSheet(sheet.status) : o?.status || "";
        let follow = known && !mine ? this.followOf(id, sheet.follow || "") : o?.follow || "";
        if (status === "Won" && o?.status !== "Won" && follow) {
          this.won(id, sheet.follow || "");
          follow = "";
        }
        if (!o) {
          this.sql.exec(
            "INSERT INTO leads VALUES(?, ?, ?, ?, ?, ?, 0, 1, ?, ?)",
            id,
            data,
            sheetText,
            status,
            at,
            follow,
            Date.parse(sheet?.first) || now,
            now,
          );
          if (status && status !== "Skipped") this.step({ id, data }, status, "", "", at);
          added++;
          if (!firstRun && r.date)
            this.emit("lead.created", {
              id,
              data,
              sheet: sheetText,
              status,
              follow,
              live: 1,
              first: now,
              changed: now,
            });
          continue;
        }
        const main = (d, s) => {
          const x = JSON.parse(d),
            y = JSON.parse(s);
          return JSON.stringify([x.title, x.signals, x.priority, x.url, y.line, y.phone, y.email, y.person, y.notes]);
        };
        const changed =
          status !== o.status || follow !== o.follow || !o.live || main(data, sheetText) !== main(o.data, o.sheet)
            ? now
            : o.changed;
        if (changed === o.changed && data === o.data && sheetText === o.sheet) continue;
        this.sql.exec(
          "UPDATE leads SET data = ?, sheet = ?, status = ?, status_at = ?, follow = ?, live = ?, changed = ?, pending = ? WHERE id = ?",
          data,
          sheetText,
          status,
          status !== o.status ? at : o.status_at,
          follow,
          o.live === 2 && !r.date ? 2 : 1,
          changed,
          (renamed || o.live === 2) && status ? 1 : o.pending,
          id,
        );
        if (status !== o.status) {
          this.step({ ...o, data }, status, o.status, this.own(id).owner || "");
          this.audit({ actor: "Google Sheet" }, "Stage changed", `${o.status || "New"} to ${status || "New"}`, {
            ...o,
            data,
          });
        }
        if (status !== o.status)
          this.emit(
            "lead.status_changed",
            { ...o, data, sheet: sheetText, status, follow, changed },
            { previous_status: o.status || "To review" },
          );
      }
      for (const [id, o] of old)
        if (o.live === 1 && !seen.has(id))
          this.sql.exec("UPDATE leads SET live = 0, changed = ? WHERE id = ?", now, id);
      this.sql.exec(
        "DELETE FROM leads WHERE live = 0 AND status = '' AND changed < ? AND id NOT IN (SELECT id FROM own)",
        now - 90 * DAY,
      );
      this.sql.exec("DELETE FROM history WHERE at < ? OR id NOT IN (SELECT id FROM leads)", now - 365 * DAY);
      this.sql.exec("DELETE FROM found WHERE id NOT IN (SELECT id FROM leads)");
      this.sql.exec("DELETE FROM tosheet WHERE id NOT IN (SELECT id FROM leads)");
      this.sql.exec("DELETE FROM whose WHERE hash NOT IN (SELECT hash FROM sessions)");
      this.sql.exec("DELETE FROM hot WHERE id NOT IN (SELECT id FROM leads)");
      this.sql.exec("DELETE FROM audit WHERE at < ? OR id <= (SELECT max(id) FROM audit) - 50000", now - 365 * DAY);
      this.sql.exec("DELETE FROM guess WHERE id NOT IN (SELECT id FROM leads)");
      this.sql.exec("DELETE FROM own WHERE id NOT IN (SELECT id FROM leads)");
      this.sql.exec("DELETE FROM dates WHERE id NOT IN (SELECT id FROM leads)");
      this.sql.exec("DELETE FROM msgs WHERE at < ?", now - 730 * DAY);
      this.sql.exec("DELETE FROM chats WHERE last < ? AND last > 0 AND stopped = 0", now - 730 * DAY);
      this.sql.exec("DELETE FROM sessions WHERE seen < ?", now - 180 * DAY);
      this.set("updated", sent.updated);
      this.set("failed", sent.failed || 0);
      if (sent.sources) this.set("sources", sent.sources);
      if (sent.events) this.set("events", sent.events);
      if (sent.sheet?.post?.startsWith("https://script.google.com/macros/s/")) {
        // The first time the sheet can take contacts, it gets everything the team has typed so far.
        if (sent.sheet.v >= 5 && !(this.get("sheet")?.v >= 5))
          for (const l of this.all("SELECT * FROM leads WHERE id IN (SELECT id FROM own)")) {
            const own = this.own(l.id);
            this.sql.exec(
              "INSERT OR REPLACE INTO tosheet VALUES(?, ?)",
              l.id,
              JSON.stringify({
                ...this.sheetFields(
                  own,
                  Object.keys(own).filter((k) => own[k]),
                ),
                ...(l.follow ? { follow: l.follow } : {}),
              }),
            );
          }
        this.set("sheet", { open: sent.sheet.open, post: sent.sheet.post, v: sent.sheet.v || 4 });
      }
      this.set("sheetMissed", !sent.sheet);
    });
    this.clearOld(now);
    await this.release();
    // When each company became Hot, to see how fast the team reaches them. Those that were Hot before this was counted start at their first day.
    const known = new Set(this.all("SELECT id FROM hot").map((h) => h.id)),
      begun = this.get("hotFrom");
    if (!begun) this.set("hotFrom", now);
    for (const r of this.full(this.all("SELECT * FROM leads WHERE live > 0")))
      if (r.grade === "Hot" && !known.has(r.id))
        this.sql.exec("INSERT INTO hot VALUES(?, ?)", r.id, begun ? now : Math.min(now, r.first || now));
    this.ctx.waitUntil(
      (async () => {
        for (const l of this.all(
          "SELECT id FROM leads WHERE pending = 1 OR (? AND id IN (SELECT id FROM tosheet)) ORDER BY pending DESC LIMIT 15",
          this.get("sheet")?.v >= 5 ? 1 : 0,
        ))
          await this.toSheet(l.id);
        await this.sortOut();
        if (!this.get("findAt") && !this.env.OFFLINE) this.set("findAt", now + MIN);
        await this.wake();
      })(),
    );
    const looked = this.all("SELECT data FROM found").map((f) => JSON.parse(f.data));
    // Counts only, because the log of a public repository is public.
    return json({
      ok: true,
      companies: rows.length,
      added,
      looked_up: looked.length,
      sites_read: looked.filter((f) => f.site).length,
      with_contact: looked.filter((f) => f.emails.length || f.phones.length).length,
      with_person: looked.filter((f) => f.people?.length).length,
    });
  },
};
