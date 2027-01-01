// Pushing changes to a CRM, and the alarm that runs everything on a schedule.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import * as wa from "../whatsapp.js";
import { MIN, HOUR, hex, random } from "../util.js";

const RETRY = [1, 5, 30, 120, 720]; // minutes between tries of a webhook

export const webhooks = {
  queue(hook, event, record) {
    this.sql.exec(
      "INSERT INTO outbox(hook, body, tries, due) VALUES(?, ?, 0, ?)",
      hook.id,
      JSON.stringify({ event, event_id: random(8), event_at: new Date().toISOString(), ...record }),
      Date.now(),
    );
  },

  emit(event, item, extra = {}) {
    let any = false;
    for (const h of this.all("SELECT * FROM hooks WHERE paused = 0")) {
      if (
        !JSON.parse(h.events).includes(event) ||
        ((event === "person.saved" || event.startsWith("message.")) && !h.private)
      )
        continue;
      this.queue(h, event, {
        ...(event.startsWith("message.")
          ? wa.record(item)
          : event === "person.saved"
            ? this.person(item)
            : this.lead(item, h.private)),
        ...extra,
      });
      any = true;
    }
    if (any) this.ctx.waitUntil(this.wake());
  },

  async wake() {
    const [{ due }] = this.all(
      "SELECT min(o.due) due FROM outbox o JOIN hooks h ON h.id = o.hook WHERE h.paused = 0 AND o.due IS NOT NULL",
    );
    const report = this.get("report"),
      times = [
        due,
        this.get("mail")?.next,
        this.get("wa")?.report?.next,
        report?.next,
        report && this.quietAt(),
        this.get("findAt"),
      ].filter(Boolean);
    if (times.length) await this.ctx.storage.setAlarm(Math.max(Math.min(...times), Date.now() + 500));
  },

  async deliver(hook, body) {
    let result,
      ok = false;
    try {
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(hook.secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const sign = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
      const r = await fetch(hook.url, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(15e3),
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "buying-signals-webhook/1",
          "X-Signature": "sha256=" + sign,
          ...(hook.auth ? { Authorization: hook.auth } : {}),
        },
      });
      await r.body?.cancel();
      ok = r.ok;
      result = ok ? "Delivered" : `The other side answered with error ${r.status}`;
    } catch (e) {
      result = e.name === "TimeoutError" ? "The other side did not answer in time" : "The address could not be reached";
    }
    this.sql.exec("UPDATE hooks SET last = ?, result = ? WHERE id = ?", Date.now(), result, hook.id);
    return { ok, result };
  },

  /** When to say that updates have stopped: 6 hours after the last one, once. */
  quietAt() {
    const last = this.get("updated");
    return last && this.get("quietTold") !== last ? Date.parse(last) + 6 * HOUR : null;
  },

  async alarm() {
    const m = this.get("mail");
    if (m && m.next <= Date.now()) {
      this.set("mail", { ...m, next: this.nextReport(m.hour) });
      try {
        await this.sendMail(m);
      } catch (e) {
        this.note("The daily email could not be sent: " + e.message);
      }
    }
    const w = this.get("wa");
    if (w?.report?.next <= Date.now()) {
      this.set("wa", { ...w, report: { ...w.report, next: this.nextReport(w.report.hour) } });
      try {
        await wa.report(this);
      } catch (e) {
        this.note("The daily WhatsApp report could not be sent: " + e.message);
      }
    }
    const p = this.get("report");
    if (p && p.next <= Date.now()) {
      // Moved on first, so that a problem cannot send the same report again and again.
      this.set("report", { ...p, next: this.nextReport(p.hour) });
      try {
        await this.telegram(p.token, "sendMessage", {
          chat_id: p.chat,
          text: this.reportText(),
          link_preview_options: { is_disabled: true },
        });
      } catch (e) {
        this.note("The morning report could not be sent: " + e.message);
      }
    }
    if (p && this.quietAt() && this.quietAt() <= Date.now()) {
      this.set("quietTold", this.get("updated"));
      try {
        await this.telegram(p.token, "sendMessage", {
          chat_id: p.chat,
          disable_notification: true,
          text: "No news update has arrived for more than 6 hours. The app still works, but new companies are not being added.",
        });
      } catch {}
    }
    if (this.get("findAt") && this.get("findAt") <= Date.now()) {
      await this.findOne();
      return this.wake();
    }
    const hooks = new Map(this.all("SELECT * FROM hooks WHERE paused = 0").map((h) => [h.id, h]));
    // At most 40 a round, because Cloudflare's free plan allows 50 outgoing calls each time.
    const due = this.all(
      "SELECT o.* FROM outbox o JOIN hooks h ON h.id = o.hook WHERE h.paused = 0 AND o.due <= ? ORDER BY o.id LIMIT 40",
      Date.now(),
    );
    for (let i = 0; i < due.length; i += 5)
      await Promise.all(
        due.slice(i, i + 5).map(async (o) => {
          const { ok } = await this.deliver(hooks.get(o.hook), o.body);
          if (ok) this.sql.exec("DELETE FROM outbox WHERE id = ?", o.id);
          else
            this.sql.exec(
              "UPDATE outbox SET tries = tries + 1, due = ? WHERE id = ?",
              o.tries < RETRY.length ? Date.now() + RETRY[o.tries] * MIN : null,
              o.id,
            );
        }),
      );
    await this.wake();
  },
};
