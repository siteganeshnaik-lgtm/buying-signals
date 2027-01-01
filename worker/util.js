// Small helpers and fixed lists that several parts of the server share.

export const MIN = 60e3,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;

export const STATUSES = ["To review", "Contacted", "Replied", "Meeting", "Quoted", "Won", "Lost", "Skipped"];

// Other services the admin may add with a key of their own. They get the same facts: no phone numbers, emails or notes.
export const EXTRA = {
  groq: { name: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-120b" },
  deepseek: {
    name: "DeepSeek",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-flash",
    more: { thinking: { type: "disabled" } },
  },
};

export async function askOther({ provider, key }, input) {
  const p = EXTRA[provider],
    r = await fetch(p.url, {
      method: "POST",
      signal: AbortSignal.timeout(30e3),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({ model: p.model, ...input, ...p.more }),
    });
  if (!r.ok) throw Error(`answer ${r.status}`);
  return r.json();
}

export const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

export const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

export const same = (a, b) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return d === 0;
};

export const text = (v, max = 200) =>
  String(v ?? "")
    .trim()
    .slice(0, max);

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });

export const isoDay = (ms) => new Date(ms + 5.5 * HOUR).toISOString().slice(0, 10); // the date in India

// 'Norton' and 'Norton Motorcycles' are one company. signals.py has the same rule in same_company().
export const words = (name) =>
  String(name || "")
    .toLowerCase()
    .replace(/\b(limited|ltd|pvt|private|inc|group|india)\b|[^\p{L}\p{N}_\s]/gu, "")
    .split(/\s+/)
    .filter(Boolean);

export const sameWords = (a, b) => {
  if (a.length > b.length) [a, b] = [b, a];
  return (
    (a.join("").length >= 4 &&
      (a.every((w, i) => w === b[i]) || a.every((w, i) => w === b[b.length - a.length + i]))) ||
    (a.length > 0 && a.join("") === b.join(""))
  );
};

export const withOwn = (sheet, own) => ({
  ...sheet,
  phone: own.phone || sheet.phone,
  email: own.email || sheet.email,
  person: own.linkedin || sheet.person,
});

export const BLOCKED =
  "This is on the do-not-contact list, so it cannot be saved or sent. The admin can change the list in Settings.";

export class Refused extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
