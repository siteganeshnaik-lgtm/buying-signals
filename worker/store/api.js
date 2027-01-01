// The API that a CRM pulls from, and the shape of its records.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { EVERY } from "../access.js";
import * as wa from "../whatsapp.js";
import { MIN, sha, json, isoDay, Refused } from "../util.js";

// A phone number may start with a plus sign. Anything else that a spreadsheet could run as a formula gets a ' in front.
const cellText = (v) => {
  const s = Array.isArray(v) ? v.join(", ") : String(v ?? "");
  return '"' + (/^\+?[\d\s()-]+$/.test(s) ? s : s.replace(/^[=+\-@\t\r]/, "'$&")).replace(/"/g, '""') + '"';
};

export const api = {
  lead(l, all) {
    const r = this.row(l),
      own = r.own,
      s = r.sheet,
      f = r.found,
      when = (ms) => (ms ? new Date(ms).toISOString() : null);
    return {
      id: l.id,
      company: r.company || "",
      status: l.status || "To review",
      priority: r.priority || "",
      score: r.score || 0,
      type: r.sector || "",
      size: r.size || "",
      ask_for: r.ask || "",
      signals: r.signals || [],
      reason: r.why || "",
      headline: r.title || "",
      source: r.source || "",
      source_url: r.url || "",
      signal_date: r.date || null,
      places: r.places || [],
      not_open_yet: !!r.early,
      grade: r.grade,
      score_reasons: r.points,
      suggested_gift: r.offer.gift,
      estimated_quantity: r.offer.count || null,
      occasion: r.offer.occasion,
      why_it_matters: r.offer.why,
      employees: r.staff?.count || null,
      employees_source: r.staff?.from || "",
      website: f?.site || "",
      news: (r.news || []).map((n) => n.url),
      find_contact_url: r.find_contact || "",
      follow_up: l.follow || null,
      active: !!l.live,
      first_seen: when(l.first),
      updated_at: when(l.changed),
      ...(all
        ? {
            public_emails: (f?.emails || []).map((e) => e.value),
            public_phones: (f?.phones || []).map((e) => e.value),
            public_people: (f?.people || []).map((p) => `${p.name}, ${p.role}`),
            contact_sources: [
              ...new Set([...(f?.people || []), ...(f?.emails || []), ...(f?.phones || [])].map((x) => x.url)),
            ],
            contacts_checked_at: f?.site ? when(f.at) : null,
            opening_line: s.line || "",
            phone: s.phone || "",
            email: s.email || "",
            contact_linkedin: s.person || "",
            notes: s.notes || "",
            contact_name: own.name || "",
            contact_job_title: own.role || "",
            owner: own.owner || "",
            order_value: own.value ?? null,
            loss_reason: own.lost?.reason || "",
            contact_checked_at: when(own.checked?.at || (f?.site ? f.at : 0)),
            stock_held: own.stock ?? null,
            team_notes: (own.notes || []).map((n) => `${isoDay(n.at)}${n.by ? " " + n.by : ""}: ${n.text}`).join("\n"),
          }
        : {}),
    };
  },

  person(p) {
    return {
      id: p.key,
      name: p.name || "",
      company: p.company || "",
      job_title: p.role || "",
      phone: p.phone || "",
      email: p.email || "",
      event: p.event || "",
      owner: p.owner || "",
      follow_up: p.next || null,
      followed_up: !!p.done,
      notes: p.note || "",
      updated_at: new Date(Number(p.at) || 0).toISOString(),
    };
  },

  event(e, plan, all) {
    return {
      id: e.name,
      name: e.name,
      start: e.start || null,
      end: e.end || null,
      city: e.city || "",
      venue: e.venue || "",
      type: e.kind || "",
      audience: e.who || "",
      organiser: e.organiser || "",
      organiser_contact: e.contact || "",
      url: e.url || "",
      date_checked_with_organiser: !!e.official,
      high_priority: e.fit === "High",
      status: plan.status || "To decide",
      owner: plan.owner || "",
      follow_up: plan.follow || null,
      result: plan.result || "",
      ...(all ? { notes: plan.note || "" } : {}),
    };
  },

  async api(request, url, path) {
    const given =
      request.headers.get("X-API-Key") || (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const [key] = given ? this.all("SELECT * FROM keys WHERE hash = ?", await sha(given)) : [];
    if (!key) throw new Refused(401, "Send a valid API key in the X-API-Key header, or as Authorization: Bearer.");
    const now = Date.now(),
      minute = Math.floor(now / MIN),
      c = this.calls.get(key.id);
    if (c?.minute === minute && c.n >= 120)
      return json({ error: "Too many calls. The limit is 120 a minute." }, 429, { "Retry-After": "60" });
    this.calls.set(key.id, { minute, n: c?.minute === minute ? c.n + 1 : 1 });
    if (now - key.used > MIN) this.sql.exec("UPDATE keys SET used = ? WHERE id = ?", now, key.id);
    const q = url.searchParams,
      [, kind, rawId, more] = path.split("/");
    let one;
    try {
      one = rawId && decodeURIComponent(rawId);
    } catch {
      throw new Refused(400, "That id is not valid.");
    }
    if (request.method === "GET" && kind === "me")
      return json({
        name: key.name,
        contact_details: !!key.private,
        can_change_status: !!key.write,
        can_send_messages: !!key.send,
        data_updated: this.get("updated"),
      });
    if (kind === "leads" && one && !more) {
      if (request.method === "PATCH" || request.method === "POST") {
        if (!key.write) throw new Refused(403, "This key can only read. Create one that may change statuses.");
        const b = await this.body(request);
        if (b.status === undefined) throw new Refused(400, "Send a status.");
        await this.mark(
          { id: one, status: b.status, reason: b.loss_reason || "No reason given (from the CRM)" },
          { actor: `API key: ${key.name}`, rights: new Set(Object.keys(EVERY)), name: "" },
        );
      } else if (request.method !== "GET") throw new Refused(405, "Use GET or PATCH here.");
      const [l] = this.all("SELECT * FROM leads WHERE id = ?", one);
      if (!l) throw new Refused(404, "No lead has that id.");
      return json(this.lead(l, key.private));
    }
    if (request.method === "POST" && kind === "messages" && !one) {
      if (!key.send) throw new Refused(403, "This key may not send messages. Create one that may.");
      const b = await this.body(request),
        a = await wa.send(
          this,
          {
            phone: b.to,
            lead: b.lead_id,
            text: b.text,
            template: b.template && b.language ? `${b.template}|${b.language}` : b.template,
            values: b.values,
            agreed: b.agreed === true,
          },
          { actor: `API key: ${key.name}`, rights: new Set(Object.keys(EVERY)), name: "" },
        );
      return json(
        wa.records(this, 0).find((m) => m.id === a.message.id),
        201,
      );
    }
    if (request.method !== "GET") throw new Refused(405, "Use GET here.");
    if (one || more) throw new Refused(404, "Not found. See /api/v1/openapi.json.");
    const since = q.get("updated_since"),
      from = since ? Date.parse(since) : 0;
    if (Number.isNaN(from))
      throw new Refused(400, "updated_since must be a date and time such as 2026-12-25T00:00:00Z.");
    const yes = (k) => ["1", "true", "yes"].includes((q.get(k) || "").toLowerCase()),
      is = (k, v) => !q.get(k) || q.get(k).toLowerCase() === String(v).toLowerCase();
    const has = (k, list) => !q.get(k) || list.some((x) => x.toLowerCase() === q.get(k).toLowerCase()),
      find = (...s) => !q.get("search") || s.join(" ").toLowerCase().includes(q.get("search").toLowerCase());
    let list;
    if (kind === "leads") {
      // Companies that left the news are included when asked for, or when catching up on changes.
      list = this.all("SELECT * FROM leads WHERE changed >= ? ORDER BY changed DESC, id", from)
        .filter((l) => l.live || l.status || yes("include_inactive") || since)
        .map((l) => this.lead(l, key.private))
        .filter(
          (l) =>
            is("status", l.status) &&
            is("priority", l.priority) &&
            is("grade", l.grade === "Cold" && /^watch$/i.test(q.get("grade") || "") ? "Watch" : l.grade) &&
            is("type", l.type) &&
            has("signal", l.signals) &&
            has("place", l.places) &&
            find(l.company, l.headline) &&
            (!yes("has_contact") || l.phone || l.email || l.public_phones?.length || l.public_emails?.length),
        );
    } else if (kind === "events") {
      const plans = Object.fromEntries(
          this.all("SELECT key, data FROM team WHERE kind = 'plans'").map((r) => [r.key, JSON.parse(r.data)]),
        ),
        today = isoDay(now);
      list = (this.get("events")?.events || [])
        .filter((e) => yes("include_past") || !e.end || e.end >= today)
        .map((e) => this.event(e, plans[e.name] || {}, key.private))
        .filter((e) => is("status", e.status) && is("city", e.city) && find(e.name, e.audience, e.organiser))
        .sort((a, b) => (a.start || "9").localeCompare(b.start || "9"));
    } else if (kind === "people") {
      if (!key.private) throw new Refused(403, "This key may not read contact details. Create one that may.");
      list = this.all("SELECT key, data FROM team WHERE kind = 'people' AND at >= ? ORDER BY at DESC", from)
        .map((r) => ({ ...JSON.parse(r.data), key: r.key }))
        .filter((p) => !p.gone)
        .map((p) => this.person(p))
        .filter((p) => find(p.name, p.company, p.event));
    } else if (kind === "messages") {
      if (!key.private)
        throw new Refused(403, "This key may not read messages. Create one that may read contact details.");
      list = wa
        .records(this, from)
        .filter(
          (m) =>
            is("direction", m.direction) &&
            is("lead_id", m.lead_id) &&
            (!q.get("phone") || m.phone === wa.number(q.get("phone"))) &&
            find(m.contact_name, m.text),
        );
    } else throw new Refused(404, "Not found. See /api/v1/openapi.json.");
    const whole = (k, other, most) => {
      const n = q.get(k) === null ? other : Number(q.get(k));
      if (!Number.isInteger(n) || n < 1 || n > most)
        throw new Refused(400, `${k} must be a whole number from 1 to ${most}.`);
      return n;
    };
    const csv = q.get("format") === "csv",
      size = whole("per_page", csv ? 1000 : 100, 1000),
      page = whole("page", 1, 1e6),
      total = list.length,
      part = list.slice((page - 1) * size, page * size);
    if (!csv)
      return json({
        data: part,
        page,
        per_page: size,
        total,
        next_page: page * size < total ? page + 1 : null,
        data_updated: this.get("updated"),
      });
    const cols = Object.keys(part[0] || { id: 1 });
    return new Response(
      "\ufeff" + [cols.join(","), ...part.map((r) => cols.map((c) => cellText(r[c])).join(","))].join("\r\n"),
      {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Total-Count": String(total),
        },
      },
    );
  },
};
