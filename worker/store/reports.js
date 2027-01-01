// The daily report, by Telegram or email. It holds company names and counts, never contact details.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { HOUR, DAY, text, isoDay, Refused } from "../util.js";

export const reports = {
  reportText(me = null) {
    const now = Date.now(),
      day = isoDay(now),
      rows = this.shown(me).filter((r) => r.company),
      fresh = rows.filter((r) => !r.status && r.first > now - DAY);
    const due = rows.filter((r) => !["Lost", "Skipped"].includes(r.status) && r.follow && r.follow <= day),
      low = rows.filter(
        (r) =>
          r.status === "Won" && Number.isFinite(r.own.stock) && Number.isFinite(r.own.low) && r.own.stock <= r.own.low,
      );
    const plans = Object.fromEntries(
        this.all("SELECT key, data FROM team WHERE kind = 'plans'").map((p) => [p.key, JSON.parse(p.data)]),
      ),
      events = (this.get("events")?.events || []).filter(
        (e) => plans[e.name]?.status === "Going" && e.start >= day && e.start <= isoDay(now + 7 * DAY),
      );
    const top = (fresh.length ? fresh : rows.filter((r) => !r.status))
      .sort((a, b) => b.score - a.score || b.base - a.base)
      .slice(0, 7);
    return [
      `Your daily report. ${fresh.length} new ${fresh.length === 1 ? "company" : "companies"} since yesterday.`,
      "",
      fresh.length ? "Best new leads:" : "Best leads nobody has contacted:",
      ...top.map((r, i) => `${i + 1}. ${r.company}: ${r.why.slice(0, 140)}. ${r.grade}, ${r.score}/100.`),
      ...(due.length
        ? [
            "",
            `Follow up today (${due.length}): ${due
              .slice(0, 10)
              .map((r) => r.company)
              .join(", ")}`,
          ]
        : []),
      ...(low.length ? ["", `Kits running low: ${low.map((r) => r.company).join(", ")}`] : []),
      ...(events.length ? ["", `Your events this week: ${events.map((e) => `${e.name}, ${e.city}`).join("; ")}`] : []),
      ...(now - Date.parse(this.get("updated") || 0) > 6 * HOUR
        ? ["", "Warning: no news update has arrived for more than 6 hours."]
        : []),
      ...(this.get("failed", 0) ? ["", `${this.get("failed")} news sources did not answer in the last update.`] : []),
      "",
      this.get("report")?.origin || this.get("mail")?.origin || "",
    ]
      .join("\n")
      .trim()
      .slice(0, 4000);
  },

  async telegram(token, method, body) {
    let r, a;
    try {
      r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        signal: AbortSignal.timeout(15e3),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      a = await r.json();
    } catch {
      throw new Refused(502, "Telegram could not be reached. Try again in a minute.");
    }
    if (!a.ok)
      throw new Refused(
        400,
        r.status === 401 || r.status === 404
          ? "Telegram does not know that bot token. Copy it again from BotFather."
          : "Telegram answered: " + text(a.description),
      );
    return a.result;
  },

  /** The next time the report is due, by the clock in India. */
  nextReport(hour = 8, now = Date.now()) {
    const at = Date.parse(`${isoDay(now)}T${String(hour).padStart(2, "0")}:00:00+05:30`);
    return at > now ? at : at + DAY;
  },

  async sendMail(m) {
    let r,
      a = {};
    try {
      r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        signal: AbortSignal.timeout(15e3),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + m.key },
        body: JSON.stringify({
          from: "Leads app <onboarding@resend.dev>",
          to: [m.to],
          subject: `Leads for ${isoDay(Date.now())}`,
          text: this.reportText(),
        }),
      });
      a = await r.json();
    } catch {
      if (!r) throw new Refused(502, "The email service could not be reached. Try again in a minute.");
    }
    if (!r.ok)
      throw new Refused(
        400,
        r.status === 401
          ? "Resend does not know that key. Copy it again."
          : r.status === 403
            ? "Resend sends only to the address of your own Resend account until you add a domain there. Use that address."
            : "Resend answered: " + text(a.message),
      );
  },
};
