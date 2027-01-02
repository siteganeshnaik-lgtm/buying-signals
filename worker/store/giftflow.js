// Sending one company or person to GiftFlow.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { text, BLOCKED, Refused } from "../util.js";

export const giftflow = {
  /** Send one company or person to GiftFlow as a new lead. Only when someone presses the button, and a second time only when asked ("again"). */
  async handover({ kind, id, again, ...b }) {
    const url = this.get("giftflow");
    if (!url) throw new Refused(409, "GiftFlow is not connected yet. The admin can connect it in Settings.");
    const known =
      kind === "lead"
        ? this.all("SELECT id FROM leads WHERE id = ?", text(id))
        : kind === "person"
          ? this.all("SELECT key FROM team WHERE kind = 'people' AND key = ?", text(id, 300))
          : [];
    if (!known.length) throw new Refused(404, "That entry has not reached the server yet. Try again in a moment.");
    const [before] = this.all("SELECT at FROM handed WHERE kind = ? AND id = ?", kind, text(id, 300));
    if (before && !again) throw new Refused(409, "This was already sent to GiftFlow.");
    const digits = text(b.phone).replace(/\D/g, "").replace(/^0+/, ""),
      phone = digits.length === 10 ? "91" + digits : digits,
      // A lead called "nil" cannot be found again in GiftFlow, so the company's name stands in for an unknown person.
      name = text(b.name).replace(/^(nil|null|none|n\/?a|not known|unknown|[\s.?-]+)$/i, "") || text(b.company);
    if (phone.length < 11 || phone.length > 15) throw new Refused(400, "GiftFlow needs a full phone number.");
    if (!name) throw new Refused(400, "GiftFlow needs a name.");
    if (await this.isBlocked({ name, company: b.company, email: b.email, phone })) throw new Refused(409, BLOCKED);
    const note = text(b.note, 1000);
    // Nothing here says that the person agreed to WhatsApp messages, because they have not.
    const body = {
      name,
      phone,
      company: text(b.company),
      city: text(b.city),
      email: text(b.email),
      notes: note,
      message: note,
      source: "Buying signals",
    };
    // The address ends in "?src=website". GiftFlow shows that word as the lead's source.
    const to = new URL(url);
    to.searchParams.set("src", "Buying signals");
    let r;
    try {
      r = await fetch(to.href, {
        method: "POST",
        signal: AbortSignal.timeout(20e3),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Refused(502, "GiftFlow could not be reached. Try again in a minute.");
    }
    const said = await r.text();
    let answer = {};
    try {
      answer = JSON.parse(said) || {};
    } catch {}
    if (!r.ok || answer.error || answer.ok === false || /^\s*</.test(said))
      throw new Refused(
        502,
        "GiftFlow did not accept it" +
          (typeof answer.error === "string"
            ? ": " + text(answer.error)
            : ` (answer ${r.status}). Check the address in Settings.`),
      );
    this.sql.exec("INSERT OR REPLACE INTO handed VALUES(?, ?, ?)", kind, text(id, 300), Date.now());
    // An answer without an error is no proof that GiftFlow made a lead, so the person sees its words, without the secret in the address.
    const secrets = to.pathname.split("/").filter((x) => x.length > 11);
    return {
      ok: true,
      at: Date.now(),
      said: text(
        secrets.reduce((t, x) => t.replaceAll(x, "…"), said),
        200,
      ),
    };
  },
};
