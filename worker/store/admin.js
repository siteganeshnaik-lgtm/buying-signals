// Settings. Every call under /api/admin.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { SHARED, EVERY, typeOf, rights } from "../access.js";
import * as wa from "../whatsapp.js";
import { EXTRA, askOther, sha, random, text, json, isoDay, Refused } from "../util.js";

const LOGOUT = [0, 15, 30, 60, 240, 480, 1440, 10080, 43200]; // minutes without use; 0 is never

const ALERT = /^https:\/\/www\.google\.[a-z.]{2,6}\/alerts\/feeds\/\d+\/\d+$/;

const HOOK_EVENTS = ["lead.created", "lead.status_changed", "person.saved", "message.received", "message.sent"];

export const admin = {
  async admin(me, way, request) {
    if (way === "GET /admin") return json(this.adminState(me, new URL(request.url).origin));
    if (way === "GET /admin/backup") {
      this.audit(me, "Exported", "Full backup");
      return json(
        {
          saved: new Date().toISOString(),
          leads: this.all("SELECT * FROM leads").map((l) => this.lead(l, true)),
          team: (await this.team({})).team,
          events: this.get("events"),
          settings: this.settings(),
          types: this.types(),
          messages: wa.records(this, 0),
          stages: this.all("SELECT * FROM steps"),
          audit: this.all("SELECT * FROM audit ORDER BY id DESC LIMIT 20000"),
        },
        200,
        { "Content-Disposition": `attachment; filename="buying-signals-backup-${isoDay(Date.now())}.json"` },
      );
    }
    if (request.method !== "POST") throw new Refused(404, "Not found.");
    const b = await this.body(request),
      extra = {};
    const [hook] = way.includes("/hooks/") ? this.all("SELECT * FROM hooks WHERE id = ?", text(b.id)) : [];
    if (way.includes("/hooks/") && way !== "POST /admin/hooks/add" && !hook)
      throw new Refused(404, "That connection no longer exists.");
    switch (way) {
      case "POST /admin/settings":
        if (!LOGOUT.includes(b.logout)) throw new Refused(400, "Choose one of the listed times.");
        this.set("settings", { ...this.settings(), logout: b.logout });
        this.note("Auto logout changed to " + (b.logout ? b.logout + " minutes" : "never"), me);
        break;
      case "POST /admin/staff/add": {
        let name = text(b.name, 60);
        if (!name || !/^[0-9a-f]{64}$/.test(b.proof || "")) throw new Refused(400, "Type the person's name.");
        const [had] = this.all("SELECT * FROM staff WHERE lower(name) = lower(?)", name),
          id = had?.id || random(6);
        // Leads are owned by name, so someone already in the team list keeps the spelling used there.
        name =
          this.all("SELECT data FROM team WHERE kind = 'members'")
            .map((m) => JSON.parse(m.data))
            .find((m) => !m.gone && m.name.toLowerCase() === name.toLowerCase())?.name || name;
        if (had && !b.renew) throw new Refused(409, `${had.name} already has a sign-in.`);
        const type = had
          ? typeOf(this.types(), had.role)
          : this.types().find((t) => t.id === (b.type || text(b.role).toLowerCase() || "staff"));
        if (!type?.id) throw new Refused(400, "Choose a user type.");
        this.below(me, type, had?.id);
        if (had) this.signOutStaff(id);
        this.sql.exec(
          "INSERT OR REPLACE INTO staff VALUES(?, ?, ?, ?, ?, 0)",
          id,
          had?.name || name,
          type.id,
          await sha(b.proof),
          Date.now(),
        );
        // They also belong in the team list, where owners are chosen.
        const now = Date.now();
        if (
          !this.all("SELECT data FROM team WHERE kind = 'members'").some((m) => {
            const d = JSON.parse(m.data);
            return !d.gone && d.name.toLowerCase() === name.toLowerCase();
          })
        )
          this.sql.exec(
            "INSERT OR REPLACE INTO team VALUES('members', ?, ?, ?)",
            "staff-" + id,
            JSON.stringify({ name, role: type.name, by: "", at: now }),
            now,
          );
        this.note(had ? `New password made for ${had.name}` : `Sign-in made for ${name}, ${type.name}`, me);
        break;
      }
      case "POST /admin/staff/remove": {
        const p = this.person_(b.id);
        this.below(me, typeOf(this.types(), p.role), p.id);
        this.signOutStaff(p.id);
        this.sql.exec("DELETE FROM staff WHERE id = ?", p.id);
        const own = this.get("own rights", {});
        delete own[p.id];
        this.set("own rights", own);
        this.note(`Sign-in of ${p.name} removed`, me);
        break;
      }
      case "POST /admin/staff/type": {
        const p = this.person_(b.id),
          type = this.types().find((t) => t.id === b.type);
        if (!type) throw new Refused(400, "Choose a user type.");
        this.below(me, typeOf(this.types(), p.role), p.id);
        this.below(me, type);
        this.sql.exec("UPDATE staff SET role = ? WHERE id = ?", type.id, p.id);
        const own = this.get("own rights", {});
        delete own[p.id];
        this.set("own rights", own);
        this.note(`${p.name} is now ${type.name}`, me);
        break;
      }
      // Rights for one person that differ from their user type.
      case "POST /admin/staff/rights": {
        const p = this.person_(b.id),
          type = typeOf(this.types(), p.role),
          own = this.get("own rights", {}),
          want = {};
        this.below(me, type, p.id);
        for (const [r, on] of Object.entries(b.rights && typeof b.rights === "object" ? b.rights : {}))
          if (Object.hasOwn(EVERY, r) && !!on !== type.rights.includes(r)) {
            if (on) this.need(me, r);
            want[r] = !!on;
          }
        if (Object.keys(want).length) own[p.id] = want;
        else delete own[p.id];
        this.set("own rights", own);
        this.note(
          `Rights of ${p.name}: ` +
            (Object.entries(want)
              .map(([r, on]) => `${EVERY[r].toLowerCase()} ${on ? "on" : "off"}`)
              .join("; ") || `the same as ${type.name}`),
          me,
        );
        break;
      }
      case "POST /admin/types/save": {
        const list = structuredClone(this.types()),
          name = text(b.name, 40),
          rightsOf = Object.keys(EVERY).filter((r) => b.rights?.includes?.(r));
        if (!Array.isArray(b.rights)) throw new Refused(400, "Choose the rights.");
        if (b.id === "shared") {
          this.set("shared", {
            rights: rightsOf.filter((r) => r !== "people").concat(rightsOf.includes("all") ? [] : ["all"]),
          });
          this.note("Rights of the shared password changed", me);
          break;
        }
        if (!name) throw new Refused(400, "Give the user type a name.");
        if (list.some((t) => t.id !== b.id && t.name.toLowerCase() === name.toLowerCase()))
          throw new Refused(409, "There is already a user type with that name.");
        const t = list.find((t) => t.id === b.id);
        if (b.id && !t) throw new Refused(404, "That user type no longer exists.");
        if (!t && list.length >= 20) throw new Refused(400, "20 user types is the most.");
        if (t) Object.assign(t, { name, rights: rightsOf });
        else list.push({ id: random(4), name, rights: rightsOf });
        this.set("types", list);
        this.note(
          t
            ? `User type ${name} changed: ${rightsOf.length} of ${Object.keys(EVERY).length} rights`
            : `User type ${name} added`,
          me,
        );
        break;
      }
      case "POST /admin/types/move": {
        const list = structuredClone(this.types()),
          i = list.findIndex((t) => t.id === b.id),
          j = i + (b.up ? -1 : 1);
        if (i < 0 || j < 0 || j >= list.length) break;
        [list[i], list[j]] = [list[j], list[i]];
        this.set("types", list);
        this.note(`User type ${list[j].name} moved ${b.up ? "up" : "down"}`, me);
        break;
      }
      case "POST /admin/types/remove": {
        const list = this.types(),
          t = list.find((t) => t.id === b.id);
        if (!t) break;
        const n = this.all("SELECT role FROM staff").filter((p) => typeOf(list, p.role).id === t.id).length;
        if (n)
          throw new Refused(
            409,
            `${n} ${n === 1 ? "person has" : "people have"} this user type. Give them another one first.`,
          );
        this.set(
          "types",
          list.filter((x) => x !== t),
        );
        this.note(`User type ${t.name} removed`, me);
        break;
      }
      case "POST /admin/templates": {
        const out = {};
        for (const [k, v] of Object.entries(b.templates && typeof b.templates === "object" ? b.templates : {}).slice(
          0,
          20,
        ))
          if (text(v, 1500)) out[text(k, 60)] = text(v, 1500);
        this.set("templates", out);
        this.note("Message templates changed", me);
        break;
      }
      case "POST /admin/whatsapp":
        if (b.test) await wa.report(this);
        else await wa.save(this, b, me, new URL(request.url).origin, (u) => this.outside(u, request));
        break;
      case "POST /admin/mail": {
        if (b.off) {
          this.sql.exec("DELETE FROM kv WHERE k = 'mail'");
          this.note("Daily email switched off", me);
          break;
        }
        const now = this.get("mail");
        if (b.test) {
          if (!now) throw new Refused(409, "Connect the email first.");
          await this.sendMail(now);
          break;
        }
        const hour = b.hour === undefined ? (now?.hour ?? 8) : Number(b.hour);
        if (!(Number.isInteger(hour) && hour >= 5 && hour <= 22))
          throw new Refused(400, "Choose an hour between 5 in the morning and 10 at night.");
        if (!b.key) {
          if (!now) throw new Refused(409, "Connect the email first.");
          this.set("mail", { ...now, hour, next: this.nextReport(hour) });
          await this.wake();
          this.note("Hour of the daily email changed", me);
          break;
        }
        const mail = {
          key: text(b.key, 200),
          to: text(b.to),
          origin: new URL(request.url).origin + "/",
          hour,
          next: this.nextReport(hour),
        };
        if (!/^re_[\w-]{10,}$/.test(mail.key) || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(mail.to))
          throw new Refused(400, "Paste the whole key from Resend, which starts with re_, and one email address.");
        await this.sendMail(mail);
        this.set("mail", mail);
        await this.wake();
        this.note("Daily email connected", me);
        break;
      }
      case "POST /admin/staff/only": {
        if (b.on && !this.all("SELECT 1 FROM staff LIMIT 1").length)
          throw new Refused(400, "Make a sign-in for at least one person first.");
        this.set("settings", { ...this.settings(), ownOnly: !!b.on });
        if (b.on)
          this.sql.exec("DELETE FROM sessions WHERE hash != ? AND hash NOT IN (SELECT hash FROM whose)", me.hash);
        this.note(b.on ? "Shared password switched off" : "Shared password switched on", me);
        break;
      }
      case "POST /admin/kit": {
        const min = Number(b.min),
          max = Number(b.max);
        if (!(min >= 0 && max >= min && max <= 1e7))
          throw new Refused(400, "Type the lowest and highest usual price of one kit.");
        this.set("kit", max ? { min, max } : null);
        this.note("Usual kit price changed", me);
        break;
      }
      case "POST /admin/report": {
        if (b.off) {
          this.sql.exec("DELETE FROM kv WHERE k = 'report'");
          this.note("Morning report switched off", me);
          break;
        }
        if (b.test) {
          const p = this.get("report");
          if (!p) throw new Refused(409, "Connect Telegram first.");
          await this.telegram(p.token, "sendMessage", {
            chat_id: p.chat,
            text: this.reportText(),
            link_preview_options: { is_disabled: true },
          });
          break;
        }
        const now = this.get("report"),
          hour = b.hour === undefined ? (now?.hour ?? 8) : Number(b.hour);
        if (!(Number.isInteger(hour) && hour >= 5 && hour <= 22))
          throw new Refused(400, "Choose an hour between 5 in the morning and 10 at night.");
        if (!b.token && !b.again) {
          if (!now) throw new Refused(409, "Connect Telegram first.");
          this.set("report", { ...now, hour, next: this.nextReport(hour) });
          await this.wake();
          this.note("Hour of the report changed", me);
          break;
        }
        const token = b.again ? now?.token || "" : text(b.token, 100);
        if (!/^\d+:[\w-]{30,}$/.test(token)) throw new Refused(400, "Paste the whole token from BotFather.");
        const chats = (await this.telegram(token, "getUpdates", {}))
            .map((u) => u.message?.chat || u.my_chat_member?.chat)
            .filter(Boolean),
          chat = chats.at(-1);
        if (!chat)
          throw new Refused(409, "The bot has no messages yet. Open your bot in Telegram, press Start, and try again.");
        this.set("report", {
          token,
          chat: chat.id,
          to: text(chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || "your chat", 80),
          origin: new URL(request.url).origin + "/",
          hour,
          next: this.nextReport(hour),
        });
        await this.telegram(token, "sendMessage", {
          chat_id: chat.id,
          text: `Connected. Your daily report comes here at ${hour % 12 || 12} ${hour < 12 ? "in the morning" : hour < 17 ? "in the afternoon" : "in the evening"}.`,
        });
        await this.wake();
        this.note("Morning report connected to Telegram", me);
        break;
      }
      case "POST /admin/block":
        await this.block({ value: b.value }, me);
        break;
      case "POST /admin/unblock":
        await this.unblock(b.value, me);
        break;
      case "POST /admin/goal": {
        const clients = Number(b.clients),
          value = Number(b.value);
        if (!(clients >= 0 && clients <= 1e5 && value >= 0 && value <= 1e11))
          throw new Refused(400, "Type a number of clients and an order value.");
        this.set("goal", clients ? { clients: Math.round(clients), value: Math.round(value) } : null);
        this.note("Goal changed", me);
        break;
      }
      case "POST /admin/ai": {
        if (!b.provider) {
          this.sql.exec("DELETE FROM kv WHERE k = 'extraAI'");
          this.note("Extra AI service removed", me);
          break;
        }
        const extra = { provider: b.provider, key: text(b.key, 300) };
        if (!Object.hasOwn(EXTRA, b.provider) || !/^[\x21-\x7e]{10,}$/.test(extra.key))
          throw new Refused(400, "Choose a service and paste its whole key.");
        try {
          await askOther(extra, { messages: [{ role: "user", content: "Say OK." }], max_tokens: 200 });
        } catch (e) {
          throw new Refused(
            400,
            `${EXTRA[b.provider].name} did not accept the key` +
              (/402/.test(e.message) ? " because the account has no balance." : ` (${text(e.message, 80)}).`),
          );
        }
        this.set("extraAI", extra);
        this.note(EXTRA[b.provider].name + " connected for the AI helper", me);
        break;
      }
      case "POST /admin/about":
        this.set("about", text(b.about, 2000));
        this.note("Business description for the AI helper changed", me);
        break;
      case "POST /admin/alerts": {
        const list = [...new Set((Array.isArray(b.alerts) ? b.alerts : []).map((u) => text(u, 300)).filter(Boolean))];
        if (list.length > 20) throw new Refused(400, "Add at most 20 alerts.");
        if (list.some((u) => !ALERT.test(u)))
          throw new Refused(
            400,
            "That is not the address of a Google Alert. It starts with https://www.google.com/alerts/feeds/.",
          );
        this.set("alerts", list);
        this.note(list.length ? `Google Alerts changed, ${list.length} connected` : "Google Alerts removed", me);
        break;
      }
      case "POST /admin/register/clear":
        this.sql.exec("DELETE FROM register");
        this.note("The company register was removed", me);
        break;
      case "POST /admin/giftflow": {
        if (!b.url) {
          this.sql.exec("DELETE FROM kv WHERE k = 'giftflow'");
          this.note("GiftFlow disconnected", me);
          break;
        }
        let u;
        try {
          u = new URL(text(b.url, 1000));
        } catch {}
        if (!u || u.protocol !== "https:" || u.origin === new URL(request.url).origin || u.pathname.length < 2)
          throw new Refused(
            400,
            'Paste the whole address from GiftFlow: Settings, Connections, under "Website, JustDial and Sulekha".',
          );
        u.pathname = u.pathname.replace(/\/website\/?$/, "/buying-signals"); // GiftFlow reads the last word as the lead's source
        this.set("giftflow", u.href);
        this.note("GiftFlow connected", me);
        break;
      }
      case "POST /admin/password":
        await this.saveAdmin(b.proof);
        this.sql.exec("UPDATE sessions SET admin_until = 0 WHERE hash != ?", me.hash);
        this.note("Admin password changed", me);
        break;
      case "POST /admin/lock":
        this.sql.exec("UPDATE sessions SET admin_until = 0 WHERE hash = ?", me.hash);
        return json({ ok: true });
      case "POST /admin/signout": {
        if (b.id) this.sql.exec("DELETE FROM sessions WHERE substr(hash, 1, 12) = ?", text(b.id));
        else this.sql.exec("DELETE FROM sessions WHERE hash != ?", me.hash);
        this.note(b.id ? "One device signed out" : "All other devices signed out", me);
        break;
      }
      case "POST /admin/keys/add": {
        const name = text(b.name, 60);
        if (!name) throw new Refused(400, "Give the key a name, for example the CRM it is for.");
        const key = "bsk_" + random(24);
        extra.key = key;
        this.sql.exec(
          "INSERT INTO keys(id, name, hash, hint, private, write, made, used, send) VALUES(?, ?, ?, ?, ?, ?, ?, 0, ?)",
          random(6),
          name,
          await sha(key),
          key.slice(-4),
          b.private || b.send ? 1 : 0,
          b.write ? 1 : 0,
          Date.now(),
          b.send ? 1 : 0,
        );
        this.note(`API key "${name}" created`, me);
        break;
      }
      case "POST /admin/keys/remove": {
        const [k] = this.all("DELETE FROM keys WHERE id = ? RETURNING name", text(b.id));
        if (k) this.note(`API key "${k.name}" removed`, me);
        break;
      }
      case "POST /admin/hooks/add": {
        const name = text(b.name, 60),
          url = text(b.url, 1000),
          events = HOOK_EVENTS.filter((e) => b.events?.includes?.(e)),
          auth = text(b.auth, 1000);
        const ok = this.outside(url, request);
        if (!name) throw new Refused(400, "Give the connection a name, for example the CRM it is for.");
        if (!ok) throw new Refused(400, "The address must start with https:// and be a full web address.");
        if (!events.length) throw new Refused(400, "Choose at least one thing to send.");
        if (/[^\x20-\x7e]/.test(auth))
          throw new Refused(400, "The Authorization value has characters that cannot be sent.");
        extra.secret = "whs_" + random(24);
        this.sql.exec(
          "INSERT INTO hooks VALUES(?, ?, ?, ?, ?, ?, ?, 0, ?, 0, '')",
          random(6),
          name,
          url,
          auth,
          extra.secret,
          JSON.stringify(events),
          b.private ? 1 : 0,
          Date.now(),
        );
        this.note(`Connection "${name}" added`, me);
        break;
      }
      case "POST /admin/hooks/remove":
        this.sql.exec("DELETE FROM hooks WHERE id = ?", hook.id);
        this.sql.exec("DELETE FROM outbox WHERE hook = ?", hook.id);
        this.note(`Connection "${hook.name}" removed`, me);
        break;
      case "POST /admin/hooks/pause":
        this.sql.exec("UPDATE hooks SET paused = ? WHERE id = ?", b.paused ? 1 : 0, hook.id);
        if (!b.paused) await this.wake();
        this.note(`Connection "${hook.name}" ${b.paused ? "paused" : "switched on"}`, me);
        break;
      case "POST /admin/hooks/test": {
        const [l] = this.all("SELECT * FROM leads WHERE live > 0 ORDER BY changed DESC LIMIT 1");
        const example = l ? this.lead(l, hook.private) : { company: "Example Company" };
        extra.result = await this.deliver(
          hook,
          JSON.stringify({ event: "test", event_id: random(8), event_at: new Date().toISOString(), ...example }),
        );
        break;
      }
      case "POST /admin/hooks/sendall": {
        let n = 0;
        for (const l of this.all("SELECT * FROM leads WHERE live > 0")) {
          this.queue(hook, "lead.created", this.lead(l, hook.private));
          n++;
        }
        await this.wake();
        extra.queued = n;
        this.note(`All ${n} current companies sent to "${hook.name}"`, me);
        break;
      }
      case "POST /admin/hooks/retry":
        this.sql.exec("UPDATE outbox SET due = ?, tries = 0 WHERE hook = ?", Date.now(), hook.id);
        await this.wake();
        break;
      default:
        throw new Refused(404, "Not found.");
    }
    return json({ ok: true, ...this.adminState(me, new URL(request.url).origin), ...extra });
  },

  /** A full https address of another system. */
  outside(url, request) {
    try {
      const u = new URL(url);
      return (
        u.protocol === "https:" &&
        !u.username &&
        u.hostname.includes(".") &&
        !/^[\d.]+$|^\[/.test(u.hostname) &&
        u.origin !== new URL(request.url).origin
      );
    } catch {
      return false;
    }
  },

  person_(id) {
    const [p] = this.all("SELECT * FROM staff WHERE id = ?", text(id));
    if (!p) throw new Refused(404, "That sign-in no longer exists.");
    return p;
  },

  /** The order of the user types is the hierarchy: without the admin password a person manages only types below their own, with no right they lack. */
  below(me, type, person) {
    if (me.admin) return;
    const at = (id) => this.types().findIndex((t) => t.id === id),
      own = (person && this.get("own rights", {})[person]) || {};
    if (
      at(type.id) <= at(me.type.id) ||
      type.rights.concat(Object.keys(own).filter((r) => own[r])).some((r) => !me.rights.has(r))
    )
      throw new Refused(403, "You can manage only people whose user type is below yours.");
  },

  signOutStaff(id) {
    this.sql.exec("DELETE FROM sessions WHERE hash IN (SELECT hash FROM whose WHERE staff = ?)", id);
    this.sql.exec("DELETE FROM whose WHERE staff = ?", id);
  },

  adminState(me, origin) {
    const types = this.types(),
      own = this.get("own rights", {}),
      at = (id) => types.findIndex((t) => t.id === id);
    const people = this.all(
      "SELECT s.id, s.name, s.role, s.made, (SELECT max(x.seen) FROM sessions x JOIN whose w ON w.hash = x.hash WHERE w.staff = s.id) seen FROM staff s ORDER BY s.name",
    ).map((p) => {
      const t = typeOf(types, p.role);
      return {
        ...p,
        role: t.name,
        type: t.id,
        rights: [...rights(t, own[p.id])],
        own: Object.keys(own[p.id] || {}).length,
      };
    });
    const access = { every: EVERY, types, shared: { ...SHARED, ...this.get("shared", {}) } };
    if (!me.admin) {
      const may = (t) => at(t.id) > at(me.type.id) && t.rights.every((r) => me.rights.has(r));
      return {
        limited: true,
        ...access,
        types: types.filter(may),
        staff: people.filter((p) => at(p.type) > at(me.type.id) && p.rights.every((r) => me.rights.has(r))),
      };
    }
    const whose = Object.fromEntries(
      this.all("SELECT w.hash, s.name FROM whose w JOIN staff s ON s.id = w.staff").map((w) => [w.hash, w.name]),
    );
    return {
      ...access,
      staff: people,
      whatsapp: wa.shown(this, origin),
      templates: this.get("templates", {}),
      mail: this.get("mail") && { to: this.get("mail").to, hour: this.get("mail").hour },
      about: this.get("about", ""),
      sources: this.get("sources", {}),
      alerts: this.get("alerts", []),
      register: this.registerSize(),
      goal: this.get("goal"),
      kit: this.get("kit"),
      report: this.get("report") && { to: this.get("report").to, hour: this.get("report").hour ?? 8 },
      stopped: this.stopped(),
      blocked: this.all("SELECT count(*) n FROM blocked")[0].n,
      extraAI: this.get("extraAI") && EXTRA[this.get("extraAI").provider].name,
      settings: this.settings(),
      choices: LOGOUT,
      updated: this.get("updated"),
      sheet: !!this.get("sheet"),
      giftflow: this.get("giftflow") && new URL(this.get("giftflow")).hostname,
      sessions: this.all("SELECT * FROM sessions ORDER BY seen DESC").map((s) => ({
        id: s.hash.slice(0, 12),
        made: s.made,
        seen: s.seen,
        agent: s.agent,
        name: whose[s.hash] || "",
        here: s.hash === me.hash,
      })),
      keys: this.all("SELECT id, name, hint, private, write, send, made, used FROM keys ORDER BY made"),
      hooks: this.all("SELECT * FROM hooks ORDER BY made").map(({ secret, auth, ...h }) => ({
        ...h,
        events: JSON.parse(h.events),
        auth: !!auth,
        waiting: this.all("SELECT count(*) n FROM outbox WHERE hook = ? AND due IS NOT NULL", h.id)[0].n,
        failed: this.all("SELECT count(*) n FROM outbox WHERE hook = ? AND due IS NULL", h.id)[0].n,
      })),
    };
  },
};
