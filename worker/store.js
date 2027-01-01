// The app's server. Everything is stored in this one Durable Object in the owner's Cloudflare account.
// This file holds the tables, the rights and the list of calls. What each call does is in store/.
import { DurableObject } from "cloudflare:workers";
import { openapi } from "./openapi.js";
import { TYPES, EVERY } from "./access.js";
import { results } from "./results.js";
import * as wa from "./whatsapp.js";
import { MIN, text, json, isoDay, withOwn, Refused } from "./util.js";
import { session } from "./store/session.js";
import { leads } from "./store/leads.js";
import { pages } from "./store/pages.js";
import { stages } from "./store/stages.js";
import { ai } from "./store/ai.js";
import { finder } from "./store/finder.js";
import { blocklist } from "./store/blocklist.js";
import { reports } from "./store/reports.js";
import { giftflow } from "./store/giftflow.js";
import { team } from "./store/team.js";
import { activity } from "./store/activity.js";
import { ingest } from "./store/ingest.js";
import { register } from "./store/register.js";
import { admin } from "./store/admin.js";
import { api } from "./store/api.js";
import { webhooks } from "./store/webhooks.js";

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.calls = new Map();
    this.early = new Map();
    this.pulse = null;
    // The app asks "anything new?" all day. The answer is kept in memory until something is written, because Cloudflare counts every row read.
    this.sql = {
      exec: (q, ...a) => {
        if (!/^\s*SELECT/i.test(q) && /\b(leads|own|found|team|history|kv|chats)\b/.test(q)) this.pulse = null;
        return ctx.storage.sql.exec(q, ...a);
      },
    };
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS leads(id TEXT PRIMARY KEY, data TEXT, sheet TEXT, status TEXT, status_at INTEGER, follow TEXT, pending INTEGER, live INTEGER, first INTEGER, changed INTEGER);
      CREATE INDEX IF NOT EXISTS leads_changed ON leads(changed);
      CREATE TABLE IF NOT EXISTS team(kind TEXT, key TEXT, data TEXT, at INTEGER, PRIMARY KEY(kind, key));
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, team TEXT, made INTEGER, seen INTEGER, admin_until INTEGER, agent TEXT);
      CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY, name TEXT, hash TEXT UNIQUE, hint TEXT, private INTEGER, write INTEGER, made INTEGER, used INTEGER);
      CREATE TABLE IF NOT EXISTS hooks(id TEXT PRIMARY KEY, name TEXT, url TEXT, auth TEXT, secret TEXT, events TEXT, private INTEGER, paused INTEGER, made INTEGER, last INTEGER, result TEXT);
      CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, hook TEXT, body TEXT, tries INTEGER, due INTEGER);
      CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, what TEXT);
      CREATE TABLE IF NOT EXISTS handed(kind TEXT, id TEXT, at INTEGER, PRIMARY KEY(kind, id));
      CREATE TABLE IF NOT EXISTS history(id TEXT, signal TEXT, at INTEGER, title TEXT, PRIMARY KEY(id, signal));
      CREATE TABLE IF NOT EXISTS found(id TEXT PRIMARY KEY, data TEXT, at INTEGER, auto INTEGER);
      CREATE TABLE IF NOT EXISTS staff(id TEXT PRIMARY KEY, name TEXT, role TEXT, hash TEXT UNIQUE, made INTEGER, seen INTEGER);
      CREATE TABLE IF NOT EXISTS whose(hash TEXT PRIMARY KEY, staff TEXT);
      CREATE TABLE IF NOT EXISTS tosheet(id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS blocked(hash TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS guess(id TEXT PRIMARY KEY, sector TEXT);
      CREATE TABLE IF NOT EXISTS own(id TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS dates(id TEXT PRIMARY KEY, follow TEXT, sheet TEXT);
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, who TEXT, kind TEXT, lead TEXT, company TEXT, detail TEXT);
      CREATE TABLE IF NOT EXISTS steps(id TEXT, status TEXT, was TEXT, at INTEGER, who TEXT, signal TEXT);
      CREATE INDEX IF NOT EXISTS steps_id ON steps(id);
      CREATE TABLE IF NOT EXISTS done(id TEXT, who TEXT, due TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS register(part INTEGER PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS hot(id TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS tries(who TEXT, at INTEGER);${wa.TABLES}`);
    if (this.get("sendKeys") !== 1) {
      this.sql.exec("ALTER TABLE keys ADD COLUMN send INTEGER DEFAULT 0");
      this.set("sendKeys", 1);
    }
    this.views = new Map();
    // Activity written before the audit log existed, and the stage each company had then.
    if (this.get("moved") !== 1) {
      this.sql.exec(
        "INSERT INTO audit(at, who, kind, lead, company, detail) SELECT at, '', 'Settings', '', '', what FROM log ORDER BY id",
      );
      this.sql.exec("DELETE FROM log");
      for (const l of this.all("SELECT * FROM leads WHERE status NOT IN ('', 'Skipped')"))
        this.step(l, l.status, "", "", l.status_at || l.first);
      this.set("moved", 1);
    }
  }

  no(status, message, extra) {
    throw new Refused(status, message, extra);
  }

  drop(k) {
    this.sql.exec("DELETE FROM kv WHERE k = ?", k);
  }

  phoneOf(id) {
    return (
      withOwn(JSON.parse(this.all("SELECT sheet FROM leads WHERE id = ?", id)[0]?.sheet || "{}"), this.own(id)).phone ||
      ""
    );
  }

  all(q, ...a) {
    return this.sql.exec(q, ...a).toArray();
  }

  get(k, other = null) {
    const [r] = this.all("SELECT v FROM kv WHERE k = ?", k);
    return r ? JSON.parse(r.v) : other;
  }

  set(k, v) {
    this.sql.exec("INSERT OR REPLACE INTO kv VALUES(?, ?)", k, JSON.stringify(v));
  }

  /** The audit log: who did what, and when. It never holds phone numbers, emails or the text of a note. */
  audit(me, kind, detail, l) {
    this.sql.exec(
      "INSERT INTO audit(at, who, kind, lead, company, detail) VALUES(?, ?, ?, ?, ?, ?)",
      Date.now(),
      me?.actor || "The app",
      kind,
      l?.id || "",
      l ? (l.company ?? JSON.parse(l.data).company) : "",
      text(detail, 500),
    );
  }

  note(what, me) {
    this.audit(me, "Settings", what);
  }

  /** One change of stage, for the results page. An undo within ten minutes takes the step back. */
  step(l, status, was, who, at = Date.now()) {
    const [last] = this.all("SELECT rowid r, * FROM steps WHERE id = ? ORDER BY at DESC, rowid DESC LIMIT 1", l.id);
    if (last && last.was === status && last.status === was && at - last.at < 10 * MIN)
      return void this.sql.exec("DELETE FROM steps WHERE rowid = ?", last.r);
    this.sql.exec(
      "INSERT INTO steps VALUES(?, ?, ?, ?, ?, ?)",
      l.id,
      status,
      was,
      at,
      who,
      JSON.parse(l.data).signals?.[0] || "",
    );
  }

  types() {
    return this.get("types") || TYPES;
  }

  can(me, right) {
    return !me || me.rights.has(right);
  }

  need(me, ...list) {
    for (const r of list)
      if (!this.can(me, r))
        throw new Refused(403, `Your user type may not do this: ${EVERY[r].toLowerCase()}. Ask the admin.`, {
          right: r,
        });
  }

  /** Someone without the right to see every lead sees those they own. */
  sees(me, id) {
    return this.can(me, "all") || (!!me.name && this.own(id).owner === me.name);
  }

  lead_(me, id) {
    const [l] = this.all("SELECT * FROM leads WHERE id = ?", text(id));
    if (!l || !this.sees(me, l.id)) throw new Refused(404, "That company is no longer in the list.");
    return l;
  }

  /** What this person may see of a company. */
  veil(me, r) {
    if (!this.can(me, "contacts")) {
      const { name, role, phone, email, linkedin, notes, ...own } = r.own,
        f = r.found;
      r = {
        ...r,
        hidden: !!(
          name ||
          r.sheet.phone ||
          r.sheet.email ||
          f?.emails?.length ||
          f?.phones?.length ||
          f?.people?.length
        ),
        own,
        sheet: { line: r.sheet.line, status: r.sheet.status },
        found: f && { site: f.site, staff: f.staff, founded: f.founded, at: f.at, emails: [], phones: [], people: [] },
      };
    }
    if (!this.can(me, "money")) {
      const { value, ...own } = r.own;
      r = { ...r, own, offer: { ...r.offer, min: 0, max: 0, each: null } };
    }
    return r;
  }

  veilOwn(me, own) {
    return this.veil(me, { own, sheet: {}, found: null, offer: {} }).own;
  }

  async fetch(request) {
    const url = new URL(request.url),
      path = url.pathname.slice(4),
      way = request.method + " " + path;
    try {
      if (path === "/v1/openapi.json") return json(openapi(url.origin));
      if (path.startsWith("/v1/")) return await this.api(request, url, path.slice(3));
      if (path.startsWith("/whatsapp/")) return await wa.hook(this, request, url, path.slice(10));
      if (way === "POST /ingest") return await this.ingest(request);
      if (way === "GET /alerts") return await this.alertsFor(request);
      // The app's own calls. Another site cannot make them with this browser's sign-in.
      if (request.method !== "GET" && request.headers.get("Origin") !== url.origin)
        throw new Refused(403, "This call must come from the app.");
      if (way === "POST /login") return await this.login(request);
      const me = await this.session(request),
        as = (b) => (me.staff ? { ...b, by: me.staff.name } : b),
        id = async () => this.body(request);
      const route = {
        "GET /me": () => json(this.me(me)),
        "POST /touch": () => json({ ok: true }),
        "POST /logout": () => this.logout(me),
        "GET /data": () => json(this.data(me)),
        "GET /changes": () => json(this.changes(Number(url.searchParams.get("since")) || 0, me)),
        "POST /status": async () => {
          const b = await id();
          this.need(me, "status");
          this.lead_(me, b.id);
          return json(await this.mark(b, me));
        },
        "POST /lead": async () => {
          const { lost, ...b } = as(await id());
          this.lead_(me, b.id);
          this.mayEdit(me, b);
          const a = await this.edit(b, me);
          return json({ ...a, own: this.veilOwn(me, a.own) });
        },
        "POST /lead/add": async () => {
          this.need(me, "add");
          const a = await this.addLead(as(await id()), me);
          return json({ ...a, row: this.veil(me, a.row) });
        },
        "POST /lead/import": async () => {
          this.need(me, "add");
          return json(await this.importLeads(as(await id()), me));
        },
        "POST /register": async () => {
          this.need(me, "add", "all");
          return json(await this.takeFile(await id(), me));
        },
        "POST /seen": async () => json(this.seen(await id(), me)),
        "POST /export": async () => json(await this.exported(await id(), me)),
        "GET /audit": () => {
          this.need(me, "audit");
          return json(this.auditList(url.searchParams));
        },
        "GET /results": () => {
          this.need(me, "report");
          return json(results(this, me, url.searchParams.get("period"), isoDay));
        },
        "GET /summary": () => {
          this.need(me, "export");
          this.audit(me, "Exported", "The day's list, to share");
          return json({ text: this.reportText(me) });
        },
        "POST /find": async () => {
          const b = await id();
          this.need(me, "contacts", "edit");
          const l = this.lead_(me, b.id),
            a = await this.find(b);
          this.audit(me, "Viewed", "Looked for public contacts", l);
          return json(a);
        },
        "POST /block": async () => {
          const b = await id();
          this.need(me, "remove");
          if (b.id) this.lead_(me, b.id);
          return json(await this.block(b, me));
        },
        "GET /chat": () => json(wa.read(this, url.searchParams.get("phone"), me)),
        "POST /chat": async () => json(await wa.send(this, await id(), me)),
        "POST /chat/link": async () => json(wa.link(this, await id(), me)),
        "POST /chat/resume": async () => json(wa.resumeChat(this, (await id()).phone, me)),
        "POST /follow": async () => {
          const b = await id();
          this.need(me, "status");
          this.lead_(me, b.id);
          return json(this.followOn(b, me));
        },
        "POST /team": async () => json(await this.team(await id(), me.staff?.name, me)),
        "POST /write": async () => {
          const b = await id();
          this.need(me, "ai");
          this.lead_(me, b.id);
          return json(await this.write(b));
        },
        "POST /ask": async () => {
          this.need(me, "ai");
          return json(await this.ask(await id(), me));
        },
        "POST /handover": async () => {
          const b = await id();
          this.need(me, "crm", "contacts");
          const l = b.kind === "lead" ? this.lead_(me, b.id) : null,
            a = await this.handover(b);
          this.audit(me, "Exported", "Sent to GiftFlow", l || { id: "", company: text(b.company) });
          return json(a);
        },
        "POST /admin/setup": async () => this.adminSetup(me, await this.body(request)),
        "POST /admin/unlock": async () => this.adminUnlock(me, request),
      }[way];
      if (route) return await route();
      if (path === "/admin" || path.startsWith("/admin/")) {
        if (
          !me.admin &&
          !(
            this.can(me, "people") &&
            me.staff &&
            (way === "GET /admin" || (path.startsWith("/admin/staff/") && path !== "/admin/staff/only"))
          )
        )
          throw new Refused(403, "Enter the admin password first.", { admin: false });
        return await this.admin(me, way, request);
      }
      throw new Refused(404, "Not found.");
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message, ...e.extra }, e.status, e.headers);
      console.error(e.name, e.message);
      return json({ error: "Something went wrong on the server. Try again." }, 500);
    }
  }

  async body(request) {
    try {
      const b = await request.json();
      if (b && typeof b === "object") return b;
    } catch {}
    throw new Refused(400, "The request must be JSON.");
  }
}

// Each part is a plain object of functions. A name used twice would silently replace the first, so that is an error.
for (const part of [
  session,
  leads,
  pages,
  stages,
  ai,
  finder,
  blocklist,
  reports,
  giftflow,
  team,
  activity,
  ingest,
  register,
  admin,
  api,
  webhooks,
]) {
  for (const [name, run] of Object.entries(part)) {
    if (Object.hasOwn(Store.prototype, name)) throw Error(`Two parts of the store have a function called "${name}".`);
    Object.defineProperty(Store.prototype, name, { value: run, writable: true, configurable: true });
  }
}
