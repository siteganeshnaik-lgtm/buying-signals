// WhatsApp messages in and out, through the official API: either straight from Meta or through a provider that resells it.
// Nothing here works until the admin types the details in Settings. Messages are never given to the AI helper.
const GRAPH = "https://graph.facebook.com/v26.0/",
  HOUR = 3600e3,
  DAY = 24 * HOUR,
  WINDOW = DAY;
const RANK = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
const text = (v, max = 200) =>
  String(v ?? "")
    .trim()
    .slice(0, max);
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const same = (a, b) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return d === 0;
};
/** One form for every number. WhatsApp can also give an id such as IN.123 instead of a number, and that stays as it is. */
export const number = (v) => {
  const s = text(v, 160);
  if (/^[A-Z]{2}\.[\w.]+$/.test(s)) return s;
  const d = s.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 && /^(\+|00)/.test(s)) return "";
  return d.length === 10 ? "91" + d : d.length > 10 && d.length < 16 ? d : "";
};
const isId = (p) => /^[A-Z]{2}\./.test(p);
const STOP = /^\s*(stop|unsubscribe|opt[ -]?out|stop promotions)\s*[.!]*\s*$/i;

export const TABLES = `
  CREATE TABLE IF NOT EXISTS msgs(id TEXT PRIMARY KEY, phone TEXT, out INTEGER, at INTEGER, who TEXT, text TEXT, status TEXT, error TEXT, changed INTEGER);
  CREATE INDEX IF NOT EXISTS msgs_phone ON msgs(phone, at);
  CREATE INDEX IF NOT EXISTS msgs_changed ON msgs(changed);
  CREATE TABLE IF NOT EXISTS chats(phone TEXT PRIMARY KEY, lead TEXT, name TEXT, last INTEGER, fresh INTEGER, heard INTEGER, line TEXT, agreed TEXT, stopped INTEGER, changed INTEGER);`;

async function call(url, options, who) {
  let r,
    a = {};
  try {
    r = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(20e3) });
  } catch (e) {
    return { unsure: e.name === "TimeoutError", error: `${who} could not be reached. Try again in a minute.` };
  }
  const said = await r.text();
  try {
    a = JSON.parse(said) || {};
  } catch {}
  if (r.ok && !a.error) return { a };
  const why =
      a.error?.error_data?.details || a.error?.message || (typeof a.error === "string" ? a.error : a.message) || "",
    code = a.error?.code;
  return {
    status: r.status,
    error:
      code === 190 || r.status === 401
        ? `${who} did not accept the key or token. The admin can paste a new one in Settings.`
        : `${who} answered: ${text(typeof why === "string" ? why : "", 300) || "error " + r.status}`,
  };
}
const meta = (w, path, body) =>
  call(
    GRAPH + path,
    {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + w.token, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    },
    "WhatsApp",
  );
/** The blanks in an approved template: {{1}}, {{2}} or {{first_name}}. */
const blanks = (t) => [...new Set([...t.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)].map((m) => m[1]))];
const fill = (t, values) =>
  blanks(t).reduce((x, b, i) => x.replaceAll(new RegExp(`\\{\\{\\s*${b}\\s*\\}\\}`, "g"), () => values[i] ?? ""), t);
/** Puts the message into the shape a provider asks for. The shape is JSON with words such as {to} and {text} in it. */
function shaped(shape, words) {
  const walk = (v) =>
    typeof v === "string"
      ? v === "{values}"
        ? words.values
        : v.replace(/\{(to|text|template|language|name)\}/g, (_, k) => words[k] ?? "")
      : Array.isArray(v)
        ? v.map(walk)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
          : v;
  return walk(JSON.parse(shape));
}

/** What the admin sees. Keys and tokens never leave the server again. */
export function shown(s, origin) {
  const w = s.get("wa");
  if (!w) return null;
  return {
    way: w.way,
    number: w.number,
    name: w.name,
    phoneId: w.phoneId,
    business: w.business,
    url: w.url,
    header: w.header,
    shape: w.shape,
    hook: `${origin}/api/whatsapp/${w.path}`,
    verify: w.verify,
    templates: w.templates || [],
    heard: w.heard || 0,
    linked: !!w.linked,
    signed: !!w.secret,
    report: w.report || null,
    last: w.last || "",
  };
}
export async function save(s, b, me, origin, okUrl) {
  const now = s.get("wa") || {};
  if (b.off) {
    s.drop("wa");
    s.note("WhatsApp disconnected", me);
    return;
  }
  if (b.report !== undefined) {
    if (!now.way) s.no(409, "Connect WhatsApp first.");
    if (!b.report) {
      s.set("wa", { ...now, report: null });
      s.note("Daily report on WhatsApp switched off", me);
      return;
    }
    const to = number(b.report.to),
      hour = Number(b.report.hour);
    if (!to || isId(to)) s.no(400, "Type the whole phone number for the report.");
    if (!(Number.isInteger(hour) && hour >= 5 && hour <= 22))
      s.no(400, "Choose an hour between 5 in the morning and 10 at night.");
    const t = b.report.template ? templateOf(now, b.report.template) : null;
    if (b.report.template && blanks(t?.body || "").length !== 1)
      s.no(400, "Choose an approved template with exactly one blank. The report goes there.");
    s.set("wa", { ...now, report: { to, hour, template: t ? t.key : "", next: s.nextReport(hour) } });
    s.note("Daily report on WhatsApp changed", me);
    await s.wake();
    return;
  }
  if (b.refresh) {
    if (now.way !== "meta") s.no(409, "Only the direct connection to Meta has a list of templates.");
    s.set("wa", { ...now, templates: await templates(s, now) });
    return;
  }
  if (b.template) {
    if (now.way !== "other") s.no(409, "Templates come from Meta by themselves.");
    const name = text(b.template.name, 100),
      language = text(b.template.language, 10) || "en",
      body = text(b.template.body, 1024);
    const list = (now.templates || []).filter((t) => t.key !== `${name}|${language}`);
    if (!b.template.remove) {
      if (!name || !body) s.no(400, "Type the template's name and its text.");
      list.push({ key: `${name}|${language}`, name, language, body, fits: true });
    }
    s.set("wa", { ...now, templates: list.slice(0, 100) });
    s.note("WhatsApp templates changed", me);
    return;
  }
  const w = {
    way: b.way === "other" ? "other" : "meta",
    path: now.path || random(16),
    verify: now.verify || random(12),
    templates: now.way === b.way ? now.templates || [] : [],
    report: now.report || null,
    linked: false,
    last: "",
    heard: 0,
  };
  const kept = (k, max = 1000) => text(b[k], max) || (now.way === w.way ? now[k] || "" : "");
  if (w.way === "meta") {
    w.token = kept("token");
    w.secret = kept("secret", 100);
    w.phoneId = kept("phoneId", 40);
    w.business = kept("business", 40);
    if (!/^\d{5,}$/.test(w.phoneId) || !/^\d{5,}$/.test(w.business))
      s.no(400, "The phone number ID and the account ID are long numbers. Copy them from the API setup page at Meta.");
    if (!/^[\x21-\x7e]{20,}$/.test(w.token) || !/^[0-9a-f]{32}$/i.test(w.secret))
      s.no(400, "Paste the whole access token and the app secret, which has 32 letters and digits.");
    const got = await meta(w, `${w.phoneId}?fields=display_phone_number,verified_name`);
    if (got.error) s.no(400, got.error);
    w.number = text(got.a.display_phone_number, 40);
    w.name = text(got.a.verified_name, 100);
    w.templates = await templates(s, w);
    // Without this Meta does not send replies to the app, even when the address is typed in.
    const sub = await meta(w, `${w.business}/subscribed_apps`, {});
    w.linked = !sub.error;
    w.last = sub.error || "";
  } else {
    w.url = kept("url");
    w.header = kept("header", 60) || "Authorization";
    w.key = kept("key");
    w.shape = b.shape === undefined ? now.shape || "" : text(b.shape, 3000);
    w.number = text(b.number, 40) || now.number || "";
    w.name = "";
    if (!okUrl(w.url)) s.no(400, "The sending address must start with https:// and be a full web address.");
    if (
      !/^[A-Za-z][\w-]*$/.test(w.header) ||
      /^(host|content-length|content-type|cookie)$/i.test(w.header) ||
      /[^\x20-\x7e]/.test(w.key) ||
      !w.key
    )
      s.no(400, "Type the header's name and paste the whole key.");
    if (w.shape) {
      let ok;
      try {
        const o = JSON.parse(w.shape);
        ok = o && typeof o === "object" && w.shape.includes("{to}") && w.shape.includes("{text}");
      } catch {}
      if (!ok) s.no(400, "The message shape must be JSON and contain {to} and {text}.");
    }
  }
  s.set("wa", w);
  s.note(`WhatsApp connected ${w.way === "meta" ? "through Meta" : "through " + new URL(w.url).hostname}`, me);
  await s.wake();
}
async function templates(s, w) {
  const got = await meta(
    w,
    `${w.business}/message_templates?status=APPROVED&limit=100&fields=name,language,status,category,components`,
  );
  if (got.error) s.no(400, got.error);
  // Only templates whose blanks are all in the main text can be filled in here.
  return (got.a.data || [])
    .filter((t) => t.status === "APPROVED" && t.category !== "AUTHENTICATION")
    .map((t) => {
      const part = (k) => (t.components || []).find((c) => c.type === k),
        head = part("HEADER"),
        body = part("BODY")?.text || "",
        keys = (part("BUTTONS")?.buttons || []).some(
          (x) => /\{\{/.test(x.url || "") || !["URL", "QUICK_REPLY", "PHONE_NUMBER"].includes(x.type),
        );
      return {
        key: `${t.name}|${t.language}`,
        name: text(t.name, 520),
        language: text(t.language, 20),
        kind: text(t.category, 30).toLowerCase(),
        body: text(body, 1100),
        fits:
          !!body &&
          !keys &&
          !(head && (head.format !== "TEXT" || /\{\{/.test(head.text || ""))) &&
          !(t.components || []).some((c) => !["HEADER", "BODY", "FOOTER", "BUTTONS"].includes(c.type)),
      };
    });
}
const templateOf = (w, key) => (w.templates || []).find((t) => t.fits && (t.key === key || t.name === key));

/** What the page needs to know. Someone who may not read messages gets nothing. */
export function state(s, me) {
  const w = s.get("wa");
  if (!w || !allowed(s, me)) return null;
  return {
    number: w.number,
    chats: list(s, me),
    templates: (w.templates || [])
      .filter((t) => t.fits)
      .map((t) => ({
        key: t.key,
        name: t.name,
        language: t.language,
        kind: t.kind || "",
        body: t.body,
        blanks: blanks(t.body),
      })),
  };
}
const allowed = (s, me) => s.can(me, "chat") && s.can(me, "contacts");
/** Messages from numbers that belong to no lead are for people who may see every lead. */
const mayRead = (s, me, c) => (c.lead ? s.sees(me, c.lead) : s.can(me, "all"));
export function list(s, me, since = 0) {
  if (!s.get("wa") || !allowed(s, me)) return [];
  return s
    .all("SELECT * FROM chats WHERE changed >= ? ORDER BY last DESC LIMIT 300", since)
    .filter((c) => mayRead(s, me, c))
    .map((c) => ({
      phone: c.phone,
      lead: c.lead,
      name: c.name,
      last: c.last,
      line: c.line,
      unread: !!c.fresh,
      heard: c.heard,
      stopped: !!c.stopped,
      agreed: c.agreed ? JSON.parse(c.agreed) : null,
    }));
}
/** The number typed on a lead, and the lead that a number belongs to. */
function leadOf(s, phone) {
  if (isId(phone)) return "";
  const p = phone.slice(-10);
  return s.known().find((k) => k.phones.includes(p))?.id || "";
}
function chat(s, phone) {
  const [c] = s.all("SELECT * FROM chats WHERE phone = ?", phone);
  if (c && (c.lead || isId(phone))) return c;
  const lead = leadOf(s, phone);
  if (c) {
    if (lead) {
      s.sql.exec("UPDATE chats SET lead = ?, changed = ? WHERE phone = ?", lead, Date.now(), phone);
      c.lead = lead;
    }
    return c;
  }
  s.sql.exec("INSERT INTO chats VALUES(?, ?, '', 0, 0, 0, '', '', 0, ?)", phone, lead, Date.now());
  return s.all("SELECT * FROM chats WHERE phone = ?", phone)[0];
}
/** After a phone number was typed on a lead, messages from that number belong to it. */
export function adopt(s, id, phone) {
  const p = number(phone);
  if (p)
    for (const c of s.all("SELECT phone FROM chats WHERE lead = '' AND substr(phone, -10) = ?", p.slice(-10)))
      s.sql.exec("UPDATE chats SET lead = ?, changed = ? WHERE phone = ?", id, Date.now(), c.phone);
}
export function link(s, { phone, id }, me) {
  const c = open(s, me, phone);
  s.lead_(me, id);
  s.sql.exec("UPDATE chats SET lead = ?, changed = ? WHERE phone = ?", id, Date.now(), c.phone);
  s.audit(me, "Edited", "Put a WhatsApp conversation on this lead", s.lead_(me, id));
  return { ok: true };
}
function open(s, me, phone) {
  s.need(me, "chat", "contacts");
  if (!s.get("wa")) s.no(409, "WhatsApp is not connected yet. The admin can connect it in Settings.");
  const [c] = s.all("SELECT * FROM chats WHERE phone = ?", number(phone));
  if (!c || !mayRead(s, me, c)) s.no(404, "That conversation is not in the list.");
  return c;
}
const view = (m) => ({ id: m.id, out: !!m.out, at: m.at, who: m.who, text: m.text, status: m.status, error: m.error });
export function read(s, phone, me) {
  const p = number(phone),
    [has] = s.all("SELECT * FROM chats WHERE phone = ?", p),
    lead = has ? has.lead : leadOf(s, p);
  s.need(me, "chat", "contacts");
  if (!p || (has ? !mayRead(s, me, has) : !lead || !s.sees(me, lead)))
    s.no(404, "That conversation is not in the list.");
  if (has?.fresh) s.sql.exec("UPDATE chats SET fresh = 0, changed = ? WHERE phone = ?", Date.now(), p);
  if (lead) s.view(me, lead, "chat");
  return {
    phone: p,
    lead,
    name: has?.name || "",
    messages: s.all("SELECT * FROM msgs WHERE phone = ? ORDER BY at DESC, rowid DESC LIMIT 200", p).reverse().map(view),
    until: has?.heard ? has.heard + WINDOW : 0,
    agreed: has?.agreed ? JSON.parse(has.agreed) : null,
    stopped: !!has?.stopped,
  };
}

/** Send one message. A free text is possible only for 24 hours after the person last wrote. After that WhatsApp takes only approved templates. */
export async function send(s, b, me) {
  s.need(me, "chat", "contacts");
  const w = s.get("wa");
  if (!w) s.no(409, "WhatsApp is not connected yet. The admin can connect it in Settings.");
  const lead = b.lead ? s.lead_(me, b.lead) : null,
    to = number(b.phone || (lead && s.phoneOf(lead.id)));
  if (!to) s.no(400, "There is no full phone number for this.");
  const [old] = s.all("SELECT * FROM chats WHERE phone = ?", to),
    belongs = old ? old.lead : lead?.id || leadOf(s, to);
  if (belongs ? !s.sees(me, belongs) : !s.can(me, "all")) s.no(404, "That conversation is not in the list.");
  if (await s.isBlocked({ phone: to })) s.no(409, "This person is on the do-not-contact list, so nothing was sent.");
  if (old?.stopped) s.no(409, "This person asked to stop, so nothing was sent.");
  const t = b.template ? templateOf(w, text(b.template, 600)) : null,
    values = (Array.isArray(b.values) ? b.values : []).map((v) => text(v, 900).replace(/\s+/g, " ")),
    now = Date.now();
  if (b.template && !t)
    s.no(400, "That template is not in the list of approved templates. The admin can refresh the list in Settings.");
  if (t && (values.length !== blanks(t.body).length || values.some((v) => !v)))
    s.no(400, "Fill in every blank of the template.");
  const words = t ? fill(t.body, values) : text(b.text, 4096);
  if (!words) s.no(400, "Type a message first.");
  if (!t && !(old?.heard > now - WINDOW))
    s.no(
      409,
      "WhatsApp allows a free message only for 24 hours after the person last wrote to you. Use an approved template now.",
      { template: true },
    );
  if (t && !old?.heard && !old?.agreed && !b.agreed)
    s.no(
      409,
      "WhatsApp asks that people agree before a business writes to them. Say that this person agreed, or open the chat on your own phone.",
      { agree: true },
    );
  const c = chat(s, to);
  if (lead && !c.lead) {
    s.sql.exec("UPDATE chats SET lead = ? WHERE phone = ?", lead.id, to);
    c.lead = lead.id;
  }
  if (b.agreed && !c.agreed)
    s.sql.exec(
      "UPDATE chats SET agreed = ? WHERE phone = ?",
      JSON.stringify({ at: now, by: me.name || me.actor || "" }),
      to,
    );
  const local = "local-" + random(8);
  s.sql.exec(
    "INSERT INTO msgs VALUES(?, ?, 1, ?, ?, ?, 'sending', '', ?)",
    local,
    to,
    now,
    me.name || me.actor || "",
    words,
    now,
  );
  s.sql.exec(
    "UPDATE chats SET last = ?, line = ?, fresh = 0, changed = ? WHERE phone = ?",
    now,
    "You: " + words.slice(0, 120),
    now,
    to,
  );
  const got = await post(w, to, words, t, values),
    id = got.id || local,
    after = Date.now();
  if (got.error) {
    s.sql.exec(
      "UPDATE msgs SET status = ?, error = ?, changed = ? WHERE id = ?",
      got.unsure ? "sending" : "failed",
      got.error,
      after,
      local,
    );
    s.sql.exec("UPDATE chats SET changed = ? WHERE phone = ?", after, to);
    s.no(
      502,
      got.unsure
        ? "WhatsApp did not answer in time. The message may have gone out, so check before you send it again."
        : got.error,
      { sent: false },
    );
  }
  // The news that it was delivered can come before the answer to our own call.
  const early = s.early.get(id);
  s.early.delete(id);
  s.sql.exec(
    "UPDATE OR REPLACE msgs SET id = ?, status = ?, error = ?, changed = ? WHERE id = ?",
    id,
    early?.status || "sent",
    early?.error || "",
    after,
    local,
  );
  if (c.lead) {
    const [l] = s.all("SELECT * FROM leads WHERE id = ?", c.lead);
    if (l) {
      s.audit(me, "Contacted", "Sent a WhatsApp message" + (t ? `, template ${t.name}` : ""), l);
      if (["", "Skipped"].includes(l.status) && s.can(me, "status"))
        await s.mark({ id: l.id, status: "Contacted" }, me);
    }
  } else s.audit(me, "Contacted", "Sent a WhatsApp message to a number that is no lead");
  const m = s.all("SELECT * FROM msgs WHERE id = ?", id)[0];
  s.emit("message.sent", { ...m, lead: c.lead, name: c.name });
  return { ok: true, message: view(m), lead: c.lead };
}
async function post(w, to, words, t, values) {
  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    ...(isId(to) ? { recipient: to } : { to }),
    ...(t
      ? {
          type: "template",
          template: {
            name: t.name,
            language: { code: t.language },
            ...(values.length && {
              components: [
                {
                  type: "body",
                  parameters: values.map((v, i) => ({
                    type: "text",
                    ...(/^\d+$/.test(blanks(t.body)[i]) ? {} : { parameter_name: blanks(t.body)[i] }),
                    text: v,
                  })),
                },
              ],
            }),
          },
        }
      : { type: "text", text: { body: words, preview_url: true } }),
  };
  const got =
    w.way === "meta"
      ? await meta(w, `${w.phoneId}/messages`, body)
      : await call(
          w.url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", [w.header]: w.key },
            body: JSON.stringify(
              w.shape ? shaped(w.shape, { to, text: words, template: t?.name, language: t?.language, values }) : body,
            ),
          },
          "The WhatsApp provider",
        );
  if (got.error) return got;
  const a = got.a,
    id = text(a.messages?.[0]?.id || a.messageId || a.message_id || a.id || a.data?.id || a.data?.messageId, 300);
  return { id };
}

/** What WhatsApp sends us: new messages, and whether ours arrived. The address is secret, and what comes from Meta is signed too. */
export async function hook(s, request, url, path) {
  const w = s.get("wa");
  if (!w || !same(path, w.path)) s.no(404, "Not found.");
  if (request.method === "GET") {
    const q = url.searchParams;
    if (q.get("hub.mode") !== "subscribe" || !same(q.get("hub.verify_token") || "", w.verify))
      s.no(403, "The verify token is not right.");
    return new Response(q.get("hub.challenge") || "", {
      headers: { "Content-Type": "text/plain", "X-Content-Type-Options": "nosniff" },
    });
  }
  if (request.method !== "POST") s.no(405, "Use POST here.");
  const raw = await request.arrayBuffer();
  if (raw.byteLength > 3e6) s.no(413, "Too large.");
  if (w.way === "meta") {
    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(w.secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      ),
      sign = "sha256=" + hex(await crypto.subtle.sign("HMAC", key, raw));
    if (!same(request.headers.get("X-Hub-Signature-256") || "", sign)) s.no(401, "The signature is not right.");
  }
  let b;
  try {
    b = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    try {
      b = Object.fromEntries(new URLSearchParams(new TextDecoder().decode(raw)));
    } catch {}
  }
  if (!b || typeof b !== "object") s.no(400, "The request must be JSON.");
  const got = parse(b, w);
  for (const x of got.statuses) status(s, x);
  for (const m of got.messages) await receive(s, m);
  if (got.messages.length || got.statuses.length) {
    const n = s.get("wa");
    if (n && Date.now() - (n.heard || 0) > 60e3) s.set("wa", { ...n, heard: Date.now() });
  }
  return new Response(JSON.stringify({ ok: true, messages: got.messages.length, statuses: got.statuses.length }), {
    headers: { "Content-Type": "application/json" },
  });
}
const KIND = {
  image: "[Photo]",
  video: "[Video]",
  audio: "[Voice message]",
  document: "[File]",
  sticker: "[Sticker]",
  location: "[Location]",
  contacts: "[Contact card]",
  order: "[Order]",
};
/** Meta's own form, which many providers pass on unchanged, or a simple one: {"from": "9198…", "text": "Hello", "name": "Ravi", "id": "1"}. */
export function parse(b, w = {}) {
  const out = { messages: [], statuses: [] },
    values = Array.isArray(b.entry)
      ? b.entry.flatMap((e) => (e?.changes || []).map((c) => c?.value)).filter((v) => v && typeof v === "object")
      : Array.isArray(b.messages) || Array.isArray(b.statuses)
        ? [b]
        : null;
  if (values)
    for (const v of values) {
      // One account can have several numbers. Only the connected one belongs here.
      if (w.phoneId && v.metadata?.phone_number_id && String(v.metadata.phone_number_id) !== w.phoneId) continue;
      for (const m of v.messages || []) {
        if (!m || ["reaction", "system"].includes(m.type)) continue;
        const who =
            (v.contacts || []).find(
              (c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id),
            ) || (v.contacts?.length === 1 ? v.contacts[0] : null),
          part = m[m.type] || {};
        out.messages.push({
          id: m.id,
          from: m.from || m.from_user_id,
          name: who?.profile?.name,
          at: Number(m.timestamp) * 1000,
          text:
            m.text?.body ||
            m.button?.text ||
            m.interactive?.button_reply?.title ||
            m.interactive?.list_reply?.title ||
            [KIND[m.type] || "[A kind of message this app cannot show]", part.filename, part.caption, part.name]
              .filter((x) => typeof x === "string")
              .join(" "),
        });
      }
      for (const x of v.statuses || [])
        if (x)
          out.statuses.push({
            id: x.id,
            status: x.status,
            error: x.errors?.[0]?.error_data?.details || x.errors?.[0]?.message || x.errors?.[0]?.title,
          });
    }
  else {
    const list = Array.isArray(b) ? b : [b];
    for (const x of list.slice(0, 100)) {
      if (!x || typeof x !== "object") continue;
      const say = x.text?.body ?? x.text ?? x.message ?? x.body;
      if (x.from && typeof say === "string")
        out.messages.push({ id: x.id, from: x.from, name: x.name, text: say, at: Date.parse(x.at || "") });
      else if (x.id && x.status) out.statuses.push({ id: x.id, status: x.status, error: x.error });
    }
  }
  return out;
}
function status(s, x) {
  const id = text(x.id, 300),
    to = text(x.status, 20).toLowerCase();
  if (!id || !Object.hasOwn(RANK, to) || to === "sending") return;
  const [m] = s.all("SELECT * FROM msgs WHERE id = ? AND out = 1", id);
  if (!m) {
    if (s.early.size > 500) s.early.clear();
    s.early.set(id, { status: to, error: text(x.error, 300) });
    return;
  }
  if (RANK[to] <= RANK[m.status] || (to === "failed" && ["delivered", "read"].includes(m.status))) return;
  const now = Date.now();
  s.sql.exec(
    "UPDATE msgs SET status = ?, error = ?, changed = ? WHERE id = ?",
    to,
    to === "failed" ? text(x.error, 300) || "WhatsApp could not deliver it." : "",
    now,
    id,
  );
  s.sql.exec("UPDATE chats SET changed = ? WHERE phone = ?", now, m.phone);
}
async function receive(s, m) {
  const from = number(m.from),
    words = text(m.text, 4096),
    now = Date.now();
  if (!from || !words) return;
  // WhatsApp counts in whole seconds, so a quick answer would otherwise stand above the message it answers.
  const told = m.at > now - 8 * DAY && m.at <= now ? m.at : now,
    at = now - told < 60e3 ? now : told,
    id =
      text(m.id, 300) ||
      "in-" +
        from +
        "-" +
        hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(words + Math.floor(at / 60e3)))).slice(
          0,
          16,
        );
  // WhatsApp repeats what it is not sure about, so each message counts once.
  if (s.all("SELECT 1 FROM msgs WHERE id = ?", id).length || (await s.isBlocked({ phone: from }))) return;
  const c = chat(s, from);
  if (s.all("SELECT 1 FROM msgs WHERE id = ?", id).length) return;
  const name = text(m.name, 100) || c.name,
    stop = STOP.test(words) ? 1 : 0;
  s.sql.exec("INSERT INTO msgs VALUES(?, ?, 0, ?, ?, ?, 'received', '', ?)", id, from, at, name, words, now);
  s.sql.exec(
    "UPDATE chats SET name = ?, fresh = 1, last = max(last, ?), heard = max(heard, ?), line = CASE WHEN ? >= last THEN ? ELSE line END, stopped = CASE WHEN ? THEN 1 ELSE stopped END, changed = ? WHERE phone = ?",
    name,
    at,
    told,
    at,
    words.slice(0, 120),
    stop,
    now,
    from,
  );
  const [l] = c.lead ? s.all("SELECT * FROM leads WHERE id = ?", c.lead) : [];
  if (l) {
    s.sql.exec("UPDATE leads SET changed = ? WHERE id = ?", now, l.id);
    if (stop)
      s.audit({ actor: "WhatsApp" }, "Edited", "The contact asked to stop. Nothing more can be sent to them.", l);
    else if (l.status === "Contacted")
      await s.mark({ id: l.id, status: "Replied" }, { actor: "WhatsApp", name: "", rights: new Set() });
  }
  s.emit("message.received", {
    id,
    phone: from,
    out: 0,
    at,
    who: name,
    text: words,
    status: "received",
    error: "",
    changed: now,
    lead: c.lead,
    name,
  });
}
export function resumeChat(s, phone, me) {
  const c = open(s, me, phone);
  s.sql.exec("UPDATE chats SET stopped = 0, changed = ? WHERE phone = ?", Date.now(), c.phone);
  s.audit(
    me,
    "Edited",
    "Allowed WhatsApp messages again after a request to stop",
    c.lead ? s.all("SELECT * FROM leads WHERE id = ?", c.lead)[0] : undefined,
  );
  return { ok: true };
}
/** Someone on the do-not-contact list leaves no messages behind. */
export async function forget(s) {
  for (const c of s.all("SELECT phone FROM chats"))
    if (await s.isBlocked({ phone: c.phone })) {
      s.sql.exec("DELETE FROM msgs WHERE phone = ?", c.phone);
      s.sql.exec("DELETE FROM chats WHERE phone = ?", c.phone);
    }
}

/** The daily report to the admin's own number: the whole list while the 24 hours are open, one line in a template otherwise. */
export async function report(s) {
  const w = s.get("wa"),
    r = w?.report;
  if (!r) s.no(409, "Set up the daily report on WhatsApp first.");
  const [c] = s.all("SELECT heard FROM chats WHERE phone = ?", r.to),
    whole = s.reportText();
  const free = c?.heard > Date.now() - WINDOW,
    t = free ? null : templateOf(w, r.template);
  if (!free && !t)
    s.no(
      409,
      "Write any message from that phone to your WhatsApp business number first, or choose a template for the report.",
    );
  const got = await post(w, r.to, whole, t, t ? [whole.replace(/\s*\n+\s*/g, " ").slice(0, 700)] : []);
  if (got.error) s.no(502, got.error);
}

/** Messages as other systems see them. */
export const record = (m) => ({
  id: m.id,
  lead_id: m.lead || null,
  direction: m.out ? "out" : "in",
  phone: m.phone,
  contact_name: m.name || "",
  sent_by: m.out ? m.who : "",
  text: m.text,
  status: m.status,
  error: m.error || "",
  at: new Date(m.at).toISOString(),
  updated_at: new Date(m.changed).toISOString(),
});
export const records = (s, from) =>
  s
    .all(
      "SELECT m.*, c.lead, c.name FROM msgs m LEFT JOIN chats c ON c.phone = m.phone WHERE m.changed >= ? ORDER BY m.changed DESC, m.id LIMIT 20000",
      from,
    )
    .map(record);
