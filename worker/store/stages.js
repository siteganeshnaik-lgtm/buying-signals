// Stages and follow-up dates, and saving them to the Google Sheet.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { DAY, STATUSES, text, isoDay, Refused } from "../util.js";

const ACTIVE = ["Contacted", "Replied", "Meeting", "Quoted"];

const NEXT = { Contacted: 3, Replied: 2, Meeting: 3, Quoted: 3 }; // days to the follow-up that a new stage sets by itself

export const stages = {
  async mark({ id, status, was, reason }, me = null) {
    status = status === "To review" ? "" : text(status);
    if (status && !STATUSES.includes(status))
      throw new Refused(400, "Status must be one of: " + STATUSES.join(", ") + ".");
    const [l] = this.all("SELECT * FROM leads WHERE id = ?", text(id));
    if (!l) throw new Refused(404, "That company is no longer in the list.");
    const now = Date.now();
    // Someone else changed it after this person's screen was drawn. Theirs stays, and this person is told.
    if (typeof was === "string" && l.status !== was && l.status !== status)
      return { ok: true, conflict: true, status: l.status, follow: l.follow };
    reason = text(reason);
    if (status === "Lost" && l.status !== "Lost" && !reason)
      throw new Refused(400, "Say why it was lost.", { reason: true });
    if (l.status !== status) {
      // Every company in progress has a next step: a stage without a coming date gets one.
      const over = ["Won", "Lost"].includes(status),
        follow = over ? "" : NEXT[status] && !(l.follow > isoDay(now)) ? isoDay(now + NEXT[status] * DAY) : l.follow,
        own = this.own(l.id),
        who = own.owner || me?.name || "";
      if (l.follow && status) this.finished(l, who);
      this.step(l, status, l.status, who);
      this.audit(me, "Stage changed", `${l.status || "New"} to ${status || "New"}` + (reason ? `: ${reason}` : ""), l);
      this.sql.exec(
        "UPDATE leads SET status = ?, status_at = ?, follow = ?, pending = 1, changed = ? WHERE id = ?",
        status,
        now,
        follow,
        now,
        l.id,
      );
      if (follow !== l.follow || over) this.sql.exec("DELETE FROM dates WHERE id = ?", l.id);
      if (over) this.won(l.id, null);
      if (status === "Lost")
        await this.edit({ id: l.id, note: "Lost: " + reason, by: me?.name, lost: { reason, at: now } });
      if (ACTIVE.includes(status) && !own.owner && me?.name)
        await this.edit({ id: l.id, set: { owner: me.name }, by: me.name }, me);
      if (follow !== l.follow) this.forSheet(l.id, { follow }, false);
      this.emit(
        "lead.status_changed",
        { ...l, status, follow, changed: now },
        { previous_status: l.status || "To review" },
      );
    }
    // The sheet can take several seconds, so nobody waits for it. What fails stays pending for the next update.
    this.ctx.waitUntil(this.toSheet(l.id));
    const [after] = this.all("SELECT * FROM leads WHERE id = ?", l.id);
    return { ok: true, status: after.status, follow: after.follow };
  },

  /** The follow-up date to use. A date chosen in the app stands until someone changes the date in the sheet. */
  followOf(id, sheet) {
    const [d] = this.all("SELECT * FROM dates WHERE id = ?", id);
    if (!d) return sheet;
    if (d.sheet === null) {
      this.sql.exec("UPDATE dates SET sheet = ? WHERE id = ?", sheet, id);
      return d.follow;
    }
    if (d.sheet === sheet) return d.follow;
    this.sql.exec("DELETE FROM dates WHERE id = ?", id);
    return sheet;
  },

  /** The date that belonged to the sale is done. The next one is for a repeat order. */
  won(id, sheet) {
    this.sql.exec("INSERT OR REPLACE INTO dates VALUES(?, '', ?)", id, sheet);
  },

  /** A follow-up that was due is dealt with. Moving a date before its day is only planning, so it does not count. */
  finished(l, who) {
    if (l.follow <= isoDay(Date.now()) || l.status)
      this.sql.exec("INSERT INTO done VALUES(?, ?, ?, ?)", l.id, who, l.follow, Date.now());
  },

  followOn({ id, follow }, me = null) {
    const [l] = this.all("SELECT * FROM leads WHERE id = ?", text(id));
    if (!l) throw new Refused(404, "That company is no longer in the list.");
    if (
      follow !== "" &&
      !(/^\d{4}-\d\d-\d\d$/.test(follow) && new Date(Date.parse(follow) || 0).toISOString().startsWith(follow))
    )
      throw new Refused(400, "Choose a date.");
    // The sheet's own date is noted at the next update, to notice when someone changes it there.
    const [d] = this.all("SELECT sheet FROM dates WHERE id = ?", l.id);
    this.sql.exec("INSERT OR REPLACE INTO dates VALUES(?, ?, ?)", l.id, follow, d ? d.sheet : null);
    this.forSheet(l.id, { follow });
    if (l.follow !== follow) {
      if (l.follow && l.follow <= isoDay(Date.now())) this.finished(l, this.own(l.id).owner || me?.name || "");
      this.audit(me, "Edited", follow ? `Follow-up set for ${follow}` : "Follow-up date cleared", l);
      const now = Date.now();
      this.sql.exec("UPDATE leads SET follow = ?, changed = ? WHERE id = ?", follow, now, l.id);
      this.emit("lead.status_changed", { ...l, follow, changed: now }, { previous_status: l.status || "To review" });
    }
    return { ok: true, follow };
  },

  /** Remember what the sheet still has to hear about a company, and tell it. Only version 5 of its script understands this. */
  forSheet(id, given, send = true) {
    const [q] = this.all("SELECT data FROM tosheet WHERE id = ?", id);
    this.sql.exec(
      "INSERT OR REPLACE INTO tosheet VALUES(?, ?)",
      id,
      JSON.stringify({ ...(q ? JSON.parse(q.data) : {}), ...given }),
    );
    if (send && this.get("sheet")?.v >= 5) this.ctx.waitUntil(this.toSheet(id));
  },

  /** Save a lead's status in the Google Sheet. If that fails it stays pending, and the next update tries again. */
  async toSheet(id) {
    const sheet = this.get("sheet"),
      [l] = this.all("SELECT * FROM leads WHERE id = ?", id);
    if (!l) return null; // removed meanwhile
    const company = JSON.parse(l.data).company;
    const full = sheet?.v >= 5,
      [q] = this.all("SELECT data FROM tosheet WHERE id = ?", id),
      extra = full && q ? JSON.parse(q.data) : {};
    if (l.live === 2 && !full) {
      this.sql.exec("UPDATE leads SET pending = 0 WHERE id = ?", id);
      return null;
    } // the older script cannot add a row for it
    if (!sheet?.post || !company) return null;
    try {
      const r = await fetch(sheet.post, {
        method: "POST",
        signal: AbortSignal.timeout(20e3),
        body: JSON.stringify({
          status: {
            company,
            ...(l.pending || l.live === 2 || !full
              ? { status: l.status === "Skipped" ? "Skip" : l.status || "New" }
              : {}),
            ...(full && l.live === 2 ? { add: true, why: JSON.parse(l.data).why } : {}),
            ...extra,
          },
        }),
      });
      const answer = await r.json();
      if (!answer.ok) return false;
      if (q && full) this.sql.exec("DELETE FROM tosheet WHERE id = ? AND data = ?", id, q.data); // unless something was added meanwhile
      // The date is read again, because it may have been changed or taken away while the sheet was answering.
      const [now] = this.all("SELECT follow FROM leads WHERE id = ?", id);
      if (!now) return null;
      this.sql.exec(
        "UPDATE leads SET pending = 0, follow = ? WHERE id = ? AND status = ?",
        this.followOf(id, answer.follow || "") || now.follow,
        id,
        l.status,
      );
      return true;
    } catch {
      return false;
    }
  },
};
