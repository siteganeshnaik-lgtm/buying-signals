// Signing in and out, sessions and the admin password. The browser stretches the password first (PBKDF2, 600,000 rounds), so the password itself is never sent.
// These functions become part of the Store class in ../store.js, so "this" is the store.
import { SHARED, typeOf, rights } from "../access.js";
import { MIN, HOUR, DAY, sha, random, same, text, json, Refused } from "../util.js";

const ADMIN_FOR = 12 * HOUR;

export const session = {
  guard(request) {
    const who = request.headers.get("CF-Connecting-IP") || "local",
      since = Date.now() - 15 * MIN;
    this.sql.exec("DELETE FROM tries WHERE at < ?", since);
    if (this.all("SELECT count(*) n FROM tries WHERE who = ?", who)[0].n >= 10)
      throw new Refused(429, "Too many wrong passwords. Wait 15 minutes and try again.");
    return () => this.sql.exec("INSERT INTO tries VALUES(?, ?)", who, Date.now());
  },

  async isAdmin(proof) {
    const a = this.get("admin");
    return !!a && same(await sha(a.salt + proof), a.hash);
  },

  async login(request) {
    const wrong = this.guard(request),
      { proof } = await this.body(request);
    if (!this.env.TEAM_HASH) throw new Refused(503, "The app is still being set up. Try again in a few minutes.");
    const given = await sha(text(proof)),
      isTeam = same(given, this.env.TEAM_HASH),
      admin = !isTeam && (await this.isAdmin(text(proof))),
      [staff] = this.all("SELECT * FROM staff WHERE hash = ?", given);
    if (isTeam && this.settings().ownOnly)
      throw new Refused(401, "The shared password is switched off. Use your own password.");
    if (!isTeam && !admin && !staff) {
      wrong();
      throw new Refused(401, "That password is not right.");
    }
    const token = random(32),
      now = Date.now();
    if (staff) this.sql.exec("INSERT INTO whose VALUES(?, ?)", await sha(token), staff.id);
    this.sql.exec(
      "INSERT INTO sessions VALUES(?, ?, ?, ?, ?, ?)",
      await sha(token),
      this.env.TEAM_HASH,
      now,
      now,
      admin ? now + ADMIN_FOR : 0,
      text(request.headers.get("User-Agent")),
    );
    this.audit(
      { actor: staff?.name || (admin ? "Admin" : "Shared password") },
      "Signed in",
      /iPhone|iPad|Android/.test(request.headers.get("User-Agent") || "") ? "On a phone or tablet" : "On a computer",
    );
    return json({ ok: true }, 200, {
      "Set-Cookie": `__Host-session=${token}; Path=/; Max-Age=15552000; Secure; HttpOnly; SameSite=Strict`,
    });
  },

  async session(request) {
    const token = /(?:^|;\s*)__Host-session=([0-9a-f]{64})/.exec(request.headers.get("Cookie") || "")?.[1];
    if (!token) throw new Refused(401, "Please sign in.");
    const hash = await sha(token),
      [s] = this.all("SELECT * FROM sessions WHERE hash = ?", hash);
    if (!s) throw new Refused(401, "You were signed out.");
    const limit = this.settings().logout * MIN || 180 * DAY,
      now = Date.now();
    [s.staff] = this.all("SELECT s.* FROM whose w JOIN staff s ON s.id = w.staff WHERE w.hash = ?", hash);
    // A change of the shared password signs out those who used it, not people with a password of their own.
    const changed = !s.staff && s.team !== this.env.TEAM_HASH;
    if (now - s.seen > limit || changed) {
      this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
      this.sql.exec("DELETE FROM whose WHERE hash = ?", hash);
      throw new Refused(
        401,
        changed
          ? "The app password was changed. Sign in with the new one."
          : "You were signed out because the app was not used for a while.",
      );
    }
    s.admin = s.admin_until > now;
    s.type = s.staff ? typeOf(this.types(), s.staff.role) : { ...SHARED, ...this.get("shared", {}) };
    s.rights = rights(s.type, s.staff && this.get("own rights", {})[s.staff.id], s.admin);
    // With the shared password the name is the one chosen on the page, so the log says that it is not proven.
    let said = "";
    try {
      said = text(decodeURIComponent(request.headers.get("X-Name") || ""), 60);
    } catch {}
    s.name = s.staff?.name || said;
    s.actor = s.staff?.name || (s.admin ? "Admin" : "Shared password") + (said ? ` (${said})` : "");
    // Only real use keeps a session alive. The page's own background updates do not send this header.
    if (request.headers.get("X-Active")) {
      this.sql.exec("UPDATE sessions SET seen = ? WHERE hash = ?", now, hash);
      s.seen = now;
    }
    return s;
  },

  settings() {
    return { logout: 10080, ...this.get("settings", {}) };
  },

  me(s) {
    return {
      name: s.staff?.name || "",
      role: s.staff ? s.type.name : "",
      rights: [...s.rights],
      admin: s.admin,
      types: this.types().map((t) => t.name),
      adminSet: !!this.get("admin"),
      logout: this.settings().logout,
      idle: Date.now() - s.seen,
    };
  },

  logout(s) {
    this.sql.exec("DELETE FROM sessions WHERE hash = ?", s.hash);
    this.sql.exec("DELETE FROM whose WHERE hash = ?", s.hash);
    return json({ ok: true }, 200, {
      "Set-Cookie": "__Host-session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict",
    });
  },

  async saveAdmin(proof) {
    if (!/^[0-9a-f]{64}$/.test(proof || "")) throw new Refused(400, "Choose a password first.");
    if (same(await sha(proof), this.env.TEAM_HASH))
      throw new Refused(400, "Choose a password that is different from the app password.");
    const salt = random(16);
    this.set("admin", { salt, hash: await sha(salt + proof) });
  },

  async adminSetup(s, { proof }) {
    if (this.get("admin")) throw new Refused(409, "An admin password is already set.");
    await this.saveAdmin(proof);
    this.sql.exec("UPDATE sessions SET admin_until = ? WHERE hash = ?", Date.now() + ADMIN_FOR, s.hash);
    this.note("Admin password set", s);
    return json({ ok: true });
  },

  async adminUnlock(s, request) {
    const wrong = this.guard(request),
      { proof } = await this.body(request);
    if (!(await this.isAdmin(text(proof)))) {
      wrong();
      this.note("A wrong admin password was typed", s);
      throw new Refused(401, "That admin password is not right.", { admin: false });
    }
    this.sql.exec("UPDATE sessions SET admin_until = ? WHERE hash = ?", Date.now() + ADMIN_FOR, s.hash);
    return json({ ok: true });
  },
};
