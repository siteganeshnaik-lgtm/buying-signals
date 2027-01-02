// Runs the app's server (worker/index.js) in Node with a stand-in for Cloudflare, so that time and other sites can be faked.
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
registerHooks({
  resolve: (s, c, next) =>
    s === "cloudflare:workers"
      ? {
          url: "data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env}}",
          shortCircuit: true,
        }
      : next(s, c),
});
const { Store } = await import("../worker/index.js");
const { createHash, createHmac } = await import("node:crypto");
const sha = (s) => createHash("sha256").update(s).digest("hex"),
  TEAM = "a".repeat(64),
  ADMIN = "b".repeat(64),
  O = "https://app.example";

let store, clock, calls, answer, alarm, jobs;
Date.now = () => clock;
beforeEach(() => {
  const db = new DatabaseSync(":memory:");
  clock = Date.parse("2026-12-25T06:00:00Z");
  calls = [];
  alarm = null;
  jobs = [];
  answer = () => Response.json({ ok: true });
  globalThis.fetch = async (url, o) => {
    calls.push({ url: String(url), body: o.body ? JSON.parse(o.body) : null, headers: o.headers });
    return answer(String(url));
  };
  const sql = {
    exec(q, ...a) {
      if (!a.length && q.includes("CREATE")) {
        db.exec(q);
        return { toArray: () => [] };
      }
      const rows = db.prepare(q).all(...a);
      return { toArray: () => rows };
    },
  };
  store = new Store(
    {
      storage: {
        sql,
        transactionSync: (f) => f(),
        setAlarm: async (t) => {
          alarm = t;
        },
      },
      waitUntil: (p) => jobs.push(p),
    },
    { TEAM_HASH: sha(TEAM), INGEST_KEY: "ingest" },
  );
});
const call = async (path, body, o = {}) => {
  const r = await store.fetch(
    new Request(O + "/api" + path, {
      method: o.method || (body ? "POST" : "GET"),
      body: body && JSON.stringify(body),
      headers: { Origin: O, ...(o.cookie && { Cookie: o.cookie }), ...o.headers },
    }),
  );
  await Promise.all(jobs.splice(0));
  const text = await r.text();
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    j = text;
  }
  return { status: r.status, body: j, cookie: r.headers.get("Set-Cookie")?.split(";")[0] };
};
const lead = (company, more = {}) => ({
  company,
  title: company + " opens an office in Chennai",
  signals: ["New office"],
  priority: "A",
  score: 90,
  date: "2026-12-24T00:00:00Z",
  places: ["Chennai"],
  why: "New office",
  url: "https://news.example/1",
  ...more,
});
const SHEET = { open: "https://docs.google.com/x", post: "https://script.google.com/macros/s/x/exec" };
const ingest = (rows, more = {}) =>
  call(
    "/ingest",
    { updated: new Date(clock).toISOString(), rows, sheet: SHEET, ...more },
    { headers: { Authorization: "Bearer ingest" } },
  );
const signIn = async (proof = TEAM) => (await call("/login", { proof })).cookie;
const admin = async (cookie) => {
  await call("/admin/setup", { proof: ADMIN }, { cookie });
  return (p, b) => call("/admin" + p, b, { cookie });
};

test("only the right password signs in, and guessing is stopped", async () => {
  assert.equal((await call("/data")).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await call("/login", { proof: "x" })).status, 401);
  assert.equal((await call("/login", { proof: TEAM })).status, 429);
  clock += 16 * 60e3;
  assert.equal((await call("/login", { proof: TEAM })).status, 200);
  assert.equal((await call("/login", { proof: TEAM }, { headers: { Origin: "https://evil.example" } })).status, 403);
});

test("auto logout counts real use only, and follows the admin's setting", async () => {
  const cookie = await signIn(),
    a = await admin(cookie);
  assert.equal((await a("/settings", { logout: 15 })).status, 200);
  assert.equal((await a("/settings", { logout: 7 })).status, 400);
  await call("/touch", {}, { cookie, headers: { "X-Active": "1" } });
  clock += 10 * 60e3;
  assert.equal((await call("/me", null, { cookie })).body.idle, 10 * 60e3); // a background call
  clock += 6 * 60e3;
  assert.equal((await call("/me", null, { cookie })).status, 401);
  const c2 = await signIn(ADMIN);
  for (let i = 0; i < 5; i++) {
    clock += 14 * 60e3;
    assert.equal((await call("/touch", {}, { cookie: c2, headers: { "X-Active": "1" } })).status, 200);
  }
  assert.equal((await call("/admin/settings", { logout: 0 }, { cookie: c2 })).status, 200);
  clock += 100 * 864e5;
  assert.equal((await call("/me", null, { cookie: c2 })).status, 200);
});

test("changing the app password signs everyone out", async () => {
  const cookie = await signIn();
  store.env.TEAM_HASH = sha("c".repeat(64));
  assert.equal((await call("/me", null, { cookie })).status, 401);
});

test("settings need the admin password, which can be set only once and reset from GitHub", async () => {
  const cookie = await signIn(),
    staff = await signIn();
  await admin(cookie);
  assert.equal((await call("/admin", null, { cookie: staff })).status, 403);
  assert.equal((await call("/admin/setup", { proof: "d".repeat(64) }, { cookie: staff })).status, 409);
  assert.equal((await call("/admin/unlock", { proof: TEAM }, { cookie: staff })).status, 401);
  assert.equal((await call("/admin/unlock", { proof: ADMIN }, { cookie: staff })).status, 200);
  assert.equal(
    (await call("/ingest", { reset_admin: true }, { headers: { Authorization: "Bearer wrong" } })).status,
    401,
  );
  await call("/ingest", { reset_admin: true }, { headers: { Authorization: "Bearer ingest" } });
  assert.equal((await call("/admin", null, { cookie })).status, 403);
  assert.equal((await call("/me", null, { cookie })).body.adminSet, false);
});

test("statuses from the app and the sheet: the newer one wins, and nothing is lost while the sheet is away", async () => {
  await ingest([lead("Acme", { sheet: { status: "New", phone: "1" } }), lead("Beta", { sheet: { status: "Skip" } })]);
  const cookie = await signIn(),
    rows = async () => Object.fromEntries((await call("/data", null, { cookie })).body.rows.map((r) => [r.company, r]));
  let r = await rows();
  assert.equal(r.Acme.status, "");
  assert.equal(r.Beta.status, "Skipped");
  assert.equal(JSON.stringify(r).includes("macros"), false);
  answer = () => Response.json({ ok: true, follow: "2026-12-30" });
  clock += 60e3;
  const m = await call("/status", { id: r.Acme.id, status: "Contacted" }, { cookie });
  assert.equal(m.body.follow, "2026-12-28");
  assert.equal((await rows()).Acme.follow, "2026-12-30");
  assert.deepEqual(calls.at(-1).body, { status: { company: "Acme", status: "Contacted" } });
  clock += HOUR;
  await ingest([lead("Acme", { sheet: { status: "Quoted" } }), lead("Beta", { sheet: { status: "New" } })]);
  r = await rows();
  assert.equal(r.Acme.status, "Quoted");
  assert.equal(r.Beta.status, "");
  answer = () => {
    throw Error("down");
  };
  await call("/status", { id: r.Acme.id, status: "Won" }, { cookie });
  assert.equal(store.all("SELECT pending FROM leads WHERE status = 'Won'")[0].pending, 1);
  clock += HOUR;
  await ingest([lead("Acme", { sheet: { status: "Quoted" } })]);
  assert.equal((await rows()).Acme.status, "Won");
  answer = () => Response.json({ ok: true });
  clock += HOUR;
  await ingest([lead("Acme", { sheet: { status: "Quoted" } })]); // sent again now
  clock += HOUR;
  await ingest([lead("Acme")], { sheet: undefined });
  r = await rows();
  assert.equal(r.Acme.status, "Won");
  assert.equal(r.Beta, undefined);
  assert.equal((await call("/data", null, { cookie })).body.sheetMissed, true);
});
const HOUR = 3600e3;

test("the API needs a key, hides contact details unless allowed, and changes a status only with permission", async () => {
  await ingest([lead("Acme", { sheet: { status: "New", phone: "98", line: "Hi" } }), lead("=Beta", { priority: "B" })]);
  const a = await admin(await signIn()),
    k1 = (await a("/keys/add", { name: "Read" })).body.key,
    k2 = (await a("/keys/add", { name: "All", private: true, write: true })).body.key;
  const v1 = (p, key, o) => call("/v1" + p, o?.body, { ...o, headers: { "X-API-Key": key } });
  assert.equal((await v1("/leads", "bsk_no")).status, 401);
  assert.equal((await call("/v1/leads", null, { cookie: await signIn() })).status, 401);
  let r = (await v1("/leads?search=acme", k1)).body;
  assert.equal(r.total, 1);
  assert.equal(r.data[0].grade, "Warm");
  assert.equal("phone" in r.data[0], false);
  const id = r.data[0].id;
  assert.equal((await v1("/leads?search=acme&grade=warm", k2)).body.data[0].phone, "98");
  assert.equal((await v1("/people", k1)).status, 403);
  assert.equal((await v1("/leads/" + id, k1, { method: "PATCH", body: { status: "Won" } })).status, 403);
  assert.equal((await v1("/leads/" + id, k2, { method: "PATCH", body: { status: "Won" } })).body.status, "Won");
  assert.match((await v1("/leads?format=csv", k1)).body, /"'=Beta"/);
  const t = new Date(clock + 1).toISOString();
  clock += 5000;
  await v1("/leads/" + id, k2, { method: "PATCH", body: { status: "Lost" } });
  assert.equal((await v1("/leads?updated_since=" + t, k1)).body.total, 1);
  assert.equal(JSON.stringify((await a("")).body).includes(k1), false);
  const keyId = (await a("")).body.keys[0].id;
  await a("/keys/remove", { id: keyId });
  assert.equal((await v1("/leads", k1)).status, 401);
  let last;
  for (let i = 0; i < 125; i++) last = await v1("/me", k2);
  assert.equal(last.status, 429);
});

test("webhooks: new companies and changes are sent, signed and retried", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    a = await admin(cookie);
  for (const url of ["http://x.example/", "https://127.0.0.1/", "https://localhost/", O + "/api/x", "nonsense"])
    assert.equal((await a("/hooks/add", { name: "x", url, events: ["lead.created"] })).status, 400, url);
  const { body: h } = await a("/hooks/add", {
    name: "CRM",
    url: "https://crm.example/in",
    auth: "Token 1",
    events: ["lead.created", "lead.status_changed", "person.saved"],
  });
  assert.equal(JSON.stringify((await a("")).body).includes(h.secret), false);
  await call("/team", { people: [{ key: "p", name: "Ravi", at: 1 }] }, { cookie });
  assert.equal((await a("")).body.hooks[0].waiting, 0); // no contact details allowed
  calls = [];
  await ingest([lead("Acme"), lead("New Co", { sheet: { status: "New", phone: "98" } })]);
  assert.ok(alarm);
  clock += 1000;
  answer = () => new Response("", { status: 500 });
  await store.alarm();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.event, "lead.created");
  assert.equal(calls[0].body.company, "New Co");
  assert.equal("phone" in calls[0].body, false);
  assert.equal(calls[0].headers.Authorization, "Token 1");
  assert.equal(
    calls[0].headers["X-Signature"],
    "sha256=" + createHmac("sha256", h.secret).update(JSON.stringify(calls[0].body)).digest("hex"),
  );
  store.set("findAt", 0);
  await store.wake();
  assert.equal(alarm, clock + 60e3);
  await store.alarm();
  assert.equal(calls.length, 1);
  clock += 61e3;
  answer = () => Response.json({ ok: true });
  await store.alarm();
  assert.equal(calls.length, 2);
  assert.equal((await a("")).body.hooks[0].waiting, 0);
  answer = () => new Response("", { status: 500 });
  await a("/hooks/sendall", { id: h.hooks[0].id });
  for (let i = 0; i < 8; i++) {
    clock += 13 * HOUR;
    await store.alarm();
  }
  const { body: later } = await call("/admin", null, { cookie: await signIn(ADMIN) });
  assert.deepEqual([later.hooks[0].failed, later.hooks[0].waiting], [2, 0]);
});

test("team notes: the newer copy wins and everyone gets it", async () => {
  const cookie = await signIn();
  await call("/team", { members: [{ key: "a", name: "A", role: "Staff", at: 10 }] }, { cookie });
  const r = await call(
    "/team",
    { members: [{ key: "a", name: "A", role: "Old", at: 5 }, { key: 5, at: 1 }, null] },
    { cookie: await signIn() },
  );
  assert.deepEqual(r.body.team.members, [{ name: "A", role: "Staff", at: 10, key: "a" }]);
});

test("a company goes to GiftFlow once, with a phone number, and problems are shown", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    a = await admin(cookie),
    id = (await call("/data", null, { cookie })).body.rows[0].id;
  const send = (b) =>
    call("/handover", { kind: "lead", id, name: "Ravi", phone: "098765 43210", company: "Acme", ...b }, { cookie });
  assert.equal((await send()).status, 409);
  assert.equal((await call("/data", null, { cookie })).body.giftflow, null);
  assert.equal((await a("/giftflow", { url: "http://x.example/a" })).status, 400);
  const { body } = await a("/giftflow", { url: "https://crm.example/hook/lead/SECRET?src=website" });
  assert.equal(body.giftflow, "crm.example");
  assert.equal(JSON.stringify(body).includes("SECRET"), false);
  assert.equal((await send({ phone: "123" })).status, 400);
  assert.equal((await send({ id: "nope" })).status, 404);
  answer = () => Response.json({ error: "Phone is missing" }, { status: 400 });
  assert.match((await send()).body.error, /Phone is missing/);
  answer = () => new Response("<html>", { status: 200 });
  assert.equal((await send()).status, 502);
  answer = () => Response.json({ ok: true, lead: 7 });
  calls = [];
  const first = await send();
  assert.equal(first.status, 200);
  assert.equal(first.body.said, '{"ok":true,"lead":7}');
  assert.equal(calls[0].url, "https://crm.example/hook/lead/SECRET?src=Buying+signals");
  assert.equal(calls[0].body.phone, "919876543210");
  assert.equal(calls[0].body.name, "Ravi");
  assert.equal((await send()).status, 409);
  assert.equal(calls.length, 1);
  assert.equal((await send({ again: true, name: "nil" })).status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.name, "Acme");
  assert.ok((await call("/data", null, { cookie })).body.giftflow["lead|" + id]);
});

test("the AI helper gets facts but no contact details, and says when it cannot help", async () => {
  await ingest([
    lead("Acme", {
      sector: "Real estate",
      ask: "marketing head",
      sheet: { status: "New", phone: "98111", email: "a@b.in", notes: "secret" },
    }),
  ]);
  const cookie = await signIn(),
    id = (await call("/data", null, { cookie })).body.rows[0].id,
    write = (b) => call("/write", { id, kind: "email", language: "Tamil", ...b }, { cookie });
  assert.equal((await write()).status, 503);
  const asked = [];
  let tries = 0;
  store.env.AI = {
    run: async (m, o) => {
      if (!tries++) throw Error("busy");
      asked.push(JSON.stringify(o));
      return { choices: [{ message: { content: "**Hello** [name]" } }] };
    },
  };
  assert.equal((await write()).body.text, "Hello [name]");
  assert.match(asked[0], /Acme/);
  assert.doesNotMatch(asked[0], /98111|a@b\.in|secret/);
  assert.equal((await write({ kind: "constructor" })).status, 400);
  assert.equal((await write({ id: "x" })).status, 404);
  assert.equal((await call("/ask", { question: "Which real estate companies?" }, { cookie })).status, 200);
  assert.match(asked[1], /Real estate: 1, 0, 0, 0/);
  assert.doesNotMatch(asked[1], /98111|secret/);
  store.env.AI.run = async () => {
    throw Error("4006: you have used up your daily free allocation of 10,000 neurons");
  };
  assert.match((await write()).body.error, /allowance/);
});

test("news about a company adds up over time, and reach is counted by type and place", async () => {
  await ingest([lead("Acme", { sector: "Technology" })]);
  clock += 5 * HOUR;
  await ingest([lead("Acme", { sector: "Technology", signals: ["Funding"] }), lead("Beta", { sector: "Technology" })]);
  const cookie = await signIn();
  let d = (await call("/data", null, { cookie })).body;
  const acme = d.rows.find((r) => r.company === "Acme");
  assert.deepEqual(acme.history.map((h) => h.signal).sort(), ["Funding", "New office"]);
  await call("/status", { id: acme.id, status: "Won" }, { cookie });
  d = (await call("/data", null, { cookie })).body;
  assert.deepEqual(d.market, [{ sector: "Technology", place: "Chennai", found: 2, contacted: 1, talking: 0, won: 1 }]);
});

test("a company keeps its status and contact when the news writes its name differently", async () => {
  const cookie = await signIn(),
    rows = async () => (await call("/data", null, { cookie })).body.rows;
  await ingest([lead("Norton", { sheet: { status: "New", phone: "9811111111" } })]);
  const [a] = await rows();
  await call("/status", { id: a.id, status: "Quoted" }, { cookie });
  clock += 36e5;
  await ingest([lead("Norton Motorcycles", { sheet: { status: "New", phone: "" } })]);
  let list = await rows();
  assert.equal(list.length, 1);
  assert.deepEqual(
    [list[0].id, list[0].company, list[0].status, list[0].sheet.phone],
    [a.id, "Norton Motorcycles", "Quoted", "9811111111"],
  );
  assert.deepEqual(calls.at(-1).body, { status: { company: "Norton Motorcycles", status: "Quoted" } });
  clock += 36e5;
  await ingest([lead("Norton Motorcycles", { sheet: { status: "Won", phone: "" } })]);
  list = await rows();
  assert.deepEqual([list.length, list[0].status, list[0].sheet.phone], [1, "Won", "9811111111"]);
  clock += 36e5;
  await ingest([lead("Acme")]);
  assert.deepEqual((await rows()).map((r) => r.company).sort(), ["Acme", "Norton Motorcycles"]); // a customer stays in the list
});

test("a follow-up date chosen in the app stands until the sheet's date changes", async () => {
  const cookie = await signIn(),
    one = async () => (await call("/data", null, { cookie })).body.rows[0],
    run = (follow) => {
      clock += 36e5;
      return ingest([lead("Acme", { sheet: { status: "Contacted", follow } })]);
    };
  await run("2026-12-20");
  const { id } = await one();
  assert.equal((await call("/follow", { id, follow: "2027-01-05" }, { cookie })).status, 200);
  assert.equal((await call("/follow", { id, follow: "soon" }, { cookie })).status, 400);
  await run("2026-12-20");
  await run("2026-12-20");
  assert.equal((await one()).follow, "2027-01-05");
  answer = () => Response.json({ ok: true, follow: "2026-12-20" });
  await call("/status", { id, status: "Replied" }, { cookie });
  assert.equal((await one()).follow, "2027-01-05");
  await run("2027-02-01");
  assert.equal((await one()).follow, "2027-02-01");
  await call("/follow", { id, follow: "" }, { cookie });
  await run("2027-02-01");
  assert.equal((await one()).follow, "");
});

test("phone numbers with a plus sign stay as they are in a spreadsheet, and formulas do not run", async () => {
  const cookie = await signIn(),
    a = await admin(cookie),
    { key } = (await a("/keys/add", { name: "CRM", private: true })).body;
  await ingest([lead("Acme", { title: "=1+1", sheet: { status: "New", phone: "+91 98111 11111" } })]);
  const csv = (await call("/v1/leads?format=csv", null, { headers: { "X-API-Key": key } })).body;
  assert.match(csv, /"\+91 98111 11111"/);
  assert.match(csv, /"'=1\+1"/);
});

test("the team can add a lead, its contact, value and notes, and no update removes them", async () => {
  let cookie = await signIn();
  const rows = async () => (await call("/data", null, { cookie })).body.rows;
  await ingest([lead("Acme")]);
  const made = (
    await call(
      "/lead/add",
      {
        company: "Kaveri Mills",
        city: "Coimbatore",
        name: "Ravi",
        phone: "98",
        note: "Met through a friend",
        by: "Priya",
      },
      { cookie },
    )
  ).body;
  assert.deepEqual(
    [made.existed, made.row.own.name, made.row.sheet.phone, made.row.own.notes[0].by],
    [false, "Ravi", "98", "Priya"],
  );
  assert.equal((await call("/lead/add", { company: "Acme Ltd", name: "Zoya" }, { cookie })).body.existed, true);
  const { id } = made.row;
  assert.equal((await call("/status", { id, status: "Quoted" }, { cookie })).body.status, "Quoted");
  assert.equal(
    (await call("/lead", { id, set: { value: 1200000, owner: "Priya" } }, { cookie })).body.own.value,
    1200000,
  );
  assert.equal((await call("/lead", { id, set: { value: -5 } }, { cookie })).status, 400);
  assert.equal((await call("/lead", { id, set: { linkedin: "javascript:1" } }, { cookie })).status, 400);
  clock += 200 * 864e5;
  cookie = await signIn();
  const a = await admin(cookie);
  await ingest([lead("Bolt")]);
  const all = await rows(),
    one = all.find((r) => r.id === id);
  assert.deepEqual(all.map((r) => r.company).sort(), ["Acme", "Bolt", "Kaveri Mills"]);
  assert.equal(one.status, "Quoted");
  await ingest([lead("Kaveri Mills", { sheet: { status: "New", follow: "" } })]);
  assert.equal((await rows()).find((r) => r.id === id).status, "Quoted"); // now in the news as well
  assert.deepEqual(calls.at(-1).body, { status: { company: "Kaveri Mills", status: "Quoted" } });
  const { key } = (await a("/keys/add", { name: "CRM", private: true })).body,
    sent = (await call("/v1/leads/" + id, null, { headers: { "X-API-Key": key } })).body;
  assert.deepEqual(
    [sent.contact_name, sent.owner, sent.order_value, sent.team_notes],
    ["Ravi", "Priya", 1200000, "2026-12-25 Priya: Met through a friend"],
  );
  const at = one.own.notes[0].at;
  assert.equal((await call("/lead", { id, drop: at }, { cookie })).body.own.notes.length, 0);
});

test("winning a client clears the old follow-up, so the next date is for a repeat order", async () => {
  const cookie = await signIn(),
    one = async () => (await call("/data", null, { cookie })).body.rows[0],
    run = (status, follow) => {
      clock += 36e5;
      return ingest([lead("Acme", { sheet: { status, follow } })]);
    };
  await run("Quoted", "2026-12-20");
  const { id } = await one();
  answer = () => Response.json({ ok: true, follow: "2026-12-20" });
  await call("/status", { id, status: "Won" }, { cookie });
  assert.equal((await one()).follow, "");
  await run("Won", "2026-12-20");
  assert.equal((await one()).follow, "");
  await call("/follow", { id, follow: "2027-03-01" }, { cookie });
  await run("Won", "2026-12-20");
  assert.equal((await one()).follow, "2027-03-01");
  const a = await admin(cookie);
  assert.equal((await a("/goal", { clients: 4, value: 500000 })).status, 200);
  assert.deepEqual((await call("/data", null, { cookie })).body.goal, { clients: 4, value: 500000 });
});

test("the AI sorts companies of unknown type once, and an extra AI service helps when the free allowance is used up", async () => {
  const seen = [];
  store.env.AI = {
    run: async (m, o) => {
      seen.push([m, o]);
      return { choices: [{ message: { content: "1: Technology\n2: Not sure" } }] };
    },
  };
  const send = () =>
    ingest([lead("Vertage", { sector: "Other companies" }), lead("Zed", { sector: "Other companies" })]);
  await send();
  clock += 36e5;
  await send();
  assert.equal(seen.length, 1);
  assert.match(seen[0][0], /gpt-oss-120b/);
  const cookie = await signIn(),
    a = await admin(cookie),
    { rows } = (await call("/data", null, { cookie })).body;
  assert.deepEqual(rows.map((r) => r.sector).sort(), ["Other companies", "Technology"]);
  answer = () => new Response("no", { status: 401 });
  assert.equal((await a("/ai", { provider: "groq", key: "gsk_wrong_key_1" })).status, 400);
  answer = (u) =>
    u.includes("groq")
      ? Response.json({ choices: [{ message: { content: "From Groq" } }] })
      : Response.json({ ok: true });
  const s = (await a("/ai", { provider: "groq", key: "gsk_right_key_1" })).body;
  assert.equal(s.extraAI, "Groq");
  assert.doesNotMatch(JSON.stringify(s), /gsk_right/);
  store.env.AI.run = async () => {
    throw Error("4006: daily free allocation");
  };
  assert.equal(
    (await call("/write", { id: rows[0].id, kind: "followup", language: "English" }, { cookie })).body.text,
    "From Groq",
  );
});

const { rate, estimate, allowed, readPeople, readContacts } = await import("../worker/insight.js");
const site = (pages) => (u) => {
  const at = pages[u];
  const r = new Response(at ?? "", {
    status: at === undefined ? 404 : 200,
    headers: { "Content-Type": u.endsWith(".txt") ? "text/plain" : "text/html" },
  });
  Object.defineProperty(r, "url", { value: u });
  return r;
};
const ACME = {
  "https://acme.com/robots.txt": "User-agent: *\nDisallow: /team/private",
  "https://acme.com/":
    '<title>Acme | Home</title><a href="/contact">Contact</a><a href="/team">Team</a><a href="/team/private">x</a><a href="https://other.com/contact">y</a>',
  "https://acme.com/contact":
    'Call <a href="tel:+914422334455">044 2233 4455</a> or hr&#64;acme.com, info@acme.com, someone@gmail.com',
  "https://acme.com/team":
    "<h3>Meena Rajan</h3><p>Head of Human Resources</p><h3>Arun Das</h3><p>Software Engineer</p><h3>Our Team</h3><p>Marketing Manager</p>",
  "https://acme.com/team/private": "secret@acme.com",
};

test("the score follows the news, says why, and old news is no longer a reason to call", () => {
  const now = Date.parse("2026-12-25T00:00:00Z"),
    at = (d) => new Date(now - d * 864e5).toISOString();
  const big = { signals: ["Hiring 100+"], why: "Hiring of about 200 people in Chennai", title: "", date: at(1) };
  let r = rate(big, { now, named: true });
  assert.deepEqual([r.score, r.grade], [90, "Hot"]);
  assert.equal(r.why.length, 4);
  assert.equal(rate({ signals: ["New office"], date: at(2) }, { now }).grade, "Warm");
  assert.equal(rate({ signals: ["Award win"], date: at(20) }, { now }).grade, "Cold");
  assert.equal(rate({ ...big, date: at(70) }, { now, named: true }).grade, "Cold");
  assert.equal(rate({ signals: [] }, { now }).score, 0);
  const ad = { signals: ["Hiring"], source: "Shine + Naukri", title: "Acme: HR Manager", date: at(1) }; // one vacancy is not a hiring drive
  assert.equal(rate(ad, { now }).grade, "Cold");
  assert.equal(rate({ ...ad, title: "Acme: Mega Walk-In for freshers" }, { now }).grade, "Warm");
  assert.equal(rate(ad, { now, named: true }).grade, "Warm");
  const office = {
    signals: ["New office", "Hiring"],
    title: "Acme leases 6.55 lakh sq ft office space in Bengaluru",
    why: "New office. Also: 19 new openings in 30 days",
  };
  assert.equal(estimate({ signals: ["New office"], title: "UST opens 450-seat office" }, null).count, 450);
  assert.equal(estimate({ signals: ["Big order win"], title: "RPP wins contract to build 240 homes" }, null).count, 0);
  assert.equal(estimate(office, null).count, 6550);
  assert.equal(
    estimate({ ...office, title: "X leases 3 lakh sq ft to Acme, Beta and five other firms" }, null).count,
    0,
  );
  const e = estimate(big, { min: 500, max: 1000 });
  assert.deepEqual([e.count, e.min, e.max], [200, 100000, 200000]);
  assert.equal(estimate({ signals: ["Funding"], title: "Raises ₹50 crore" }, { min: 1, max: 2 }).count, 0);
});

test("robots.txt rules are followed", () => {
  const t =
    "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/contact\nDisallow: /*.php$\nDisallow:";
  assert.deepEqual(
    ["/", "/private/x", "/private/contact", "/a.php", "/a.php5"].map((p) => allowed(t, p)),
    [true, false, true, false, true],
  );
  assert.equal(allowed("User-agent: *\nDisallow: /", "/"), false);
  assert.equal(allowed("", "/"), true);
});

test("only people whose name and fitting job are on the page are read", () => {
  const names = (t) => readPeople(t, "u").map((p) => p.name);
  assert.deepEqual(
    names(
      "Meena Rajan\nHead of HR\nArun Das\nSoftware Engineer\nDr. Latha Iyer, Managing Director\nOur Services\nMarketing Head",
    ),
    ["Meena Rajan", "Dr. Latha Iyer"],
  );
  assert.deepEqual(names("We are looking for an HR manager\nJoin Us\nHuman Resources Manager\nChennai Office"), []);
  assert.deepEqual(
    readContacts(
      "Fax 2020 12 25, ph: +91 98765 43210, 0422-2572177, logo@2x.png a@acme.com",
      "u",
      "acme.com",
    ).phones.map((p) => p.value),
    ["+91 98765 43210", "+91 42225 72177"],
  );
});

test("public contacts come from the company's own site, with the page they were on", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    id = (await call("/data", null, { cookie })).body.rows[0].id,
    f = site({ ...ACME });
  answer = (u) => (u.includes("dns-query") ? Response.json({ Status: 0, Answer: [{ type: 15 }] }) : f(u));
  calls = [];
  const { body } = await call("/find", { id }, { cookie }),
    at = "https://acme.com/";
  assert.deepEqual(
    body.found.emails.map((e) => [e.value, e.kind, e.url]),
    [
      ["hr@acme.com", "HR", at + "contact"],
      ["info@acme.com", "General", at + "contact"],
    ],
  );
  assert.deepEqual(
    body.found.phones.map((p) => p.value),
    ["+91 44223 34455"],
  );
  assert.deepEqual(body.found.people, [{ name: "Meena Rajan", role: "Head of Human Resources", url: at + "team" }]);
  assert.equal(body.found.mail, true);
  assert.equal(
    calls.some((c) => /private|other\.com/.test(c.url)),
    false,
  );
  const [r] = (await call("/data", null, { cookie })).body.rows;
  assert.equal(r.score, 70);
  assert.equal(r.grade, "Hot");
  const a = await admin(cookie),
    k = (await a("/keys/add", { name: "Read" })).body.key,
    k2 = (await a("/keys/add", { name: "All", private: true })).body.key,
    get = async (key) => (await call("/v1/leads/" + id, null, { headers: { "X-API-Key": key } })).body;
  assert.equal(JSON.stringify(await get(k)).includes("Meena"), false);
  assert.deepEqual((await get(k2)).public_people, ["Meena Rajan, Head of Human Resources"]);
  answer = site({ "https://shut.com/robots.txt": "User-agent: *\nDisallow: /", "https://shut.com/": "x" });
  assert.equal((await call("/find", { id, site: "shut.com" }, { cookie })).status, 409);
  assert.equal(
    calls.some((c) => c.url === "https://shut.com/"),
    false,
  );
  answer = site({});
  assert.equal((await call("/find", { id, site: "none.example" }, { cookie })).status, 404);
  assert.equal((await call("/find", { id, site: "10.0.0.1" }, { cookie })).status, 404);
});

test("the strongest companies are looked up by themselves, one a minute, and not again for 90 days", async () => {
  await ingest([lead("Acme"), lead("Beta Corp", { signals: ["Award win"] })]);
  const f = site(ACME);
  answer = (u) => (u.includes("dns-query") ? new Response("no", { status: 500 }) : f(u));
  clock += 61e3;
  calls = [];
  await store.alarm();
  assert.ok(calls.some((c) => c.url === "https://acme.com/"));
  assert.equal(
    calls.some((c) => c.url.includes("beta")),
    false,
  );
  assert.equal(alarm, clock + 60e3);
  clock += 61e3;
  await store.alarm();
  assert.ok(calls.some((c) => c.url.includes("betacorp")));
  clock += 61e3;
  await store.alarm();
  assert.equal(store.get("findAt"), 0);
  calls = [];
  await ingest([lead("Acme"), lead("Beta Corp")]);
  clock += 61e3;
  await store.alarm();
  assert.equal(calls.filter((c) => /acme|beta/.test(c.url)).length, 0);
});

test("more websites and contacts are found, and only on pages that belong to the company", async () => {
  const { lookup } = await import("../worker/lookup.js"),
    was = globalThis.fetch,
    seen = [],
    web = (pages) => {
      const f = site(pages);
      globalThis.fetch = async (u) => {
        seen.push(String(u));
        return f(String(u));
      };
    },
    list = (m) => [...m.keys()];
  try {
    // From the places list, with a contact page that the menu does not show, and a mailbox with the school's own name.
    web({
      "https://greenvale.edu.in/": "<title>Welcome</title>",
      "https://greenvale.edu.in/contact-us": "greenvale.office@gmail.com private.person@gmail.com Phone: 98765 43210",
    });
    let a = await lookup({ company: "Green Vale School", places: ["Kochi"] }, "", {
      places: () => [["Green Vale School", "School", "Kochi", "", "https://www.greenvale.edu.in/x"]],
    });
    assert.deepEqual(
      [a.site, list(a.emails), [...a.phones.values()].map((x) => x.value)],
      ["https://greenvale.edu.in", ["greenvale.office@gmail.com"], ["+91 98765 43210"]],
    );
    // A rarer address counts only with the company's name in the title and India on the page.
    web({ "https://zentrix.org/": "<title>Zentrix</title>Ohio, call 6505551234" });
    assert.equal(await lookup({ company: "Zentrix" }, "", {}), null);
    web({
      "https://zentrix.org/": "<title>Zentrix</title>Bengaluru, India. +91 80 4123 4567 mail hello@zentrix.co.in",
    });
    a = await lookup({ company: "Zentrix" }, "", {});
    assert.deepEqual(
      [list(a.emails), [...a.phones.values()].map((x) => x.value)],
      [["hello@zentrix.co.in"], ["+91 80412 34567"]],
    );
    // The AI's guess is checked in the same way, and one company never needs more requests than the server may make.
    web({ "https://wrong.com/": "<title>Another firm</title>India" });
    seen.length = 0;
    assert.equal(await lookup({ company: "Zentrix" }, "", { guess: () => "wrong.com" }), null);
    assert.ok(seen.includes("https://wrong.com/") && seen.length < 45, String(seen.length));
    // Sharing one word with another company is not enough, and a school of the same name in another city is another school.
    web({ "https://southwood.in/": "<title>South Wood Exports</title>India" });
    assert.equal(await lookup({ company: "South Indian Bank" }, "", { guess: () => "southwood.in" }), null);
    for (const [city, at] of [
      ["", "Kochi"],
      ["Chennai", "Kochi"],
      ["Chennai", null],
    ]) {
      web({ "https://stmary.in/": "<title>x</title>" });
      assert.equal(
        await lookup({ company: "St Marys School", places: at ? [at] : [] }, "", {
          places: () => [["St Marys School", "School", city, "", "https://stmary.in/"]],
        }),
        null,
      );
    }
    // A foreign number of ten digits is not taken for an Indian one.
    web({ "https://zentrix.com/": "<title>Zentrix</title>Phone: 6505551234" });
    assert.equal((await lookup({ company: "Zentrix" }, "", {})).phones.size, 0);
  } finally {
    globalThis.fetch = was;
  }
});

test("companies without an email or phone are looked up again by themselves", async () => {
  await ingest([lead("Acme")]);
  answer = () => new Response("", { status: 404 });
  const id = store.all("SELECT id FROM leads")[0].id;
  clock += 61e3;
  await store.alarm();
  assert.equal(store.nextFind(), null);
  clock += 22 * 24 * HOUR;
  assert.equal(store.nextFind(), id);
  store.sql.exec(
    "UPDATE found SET at = ?, data = ? WHERE id = ?",
    clock,
    JSON.stringify({ emails: [], phones: [], people: [], sized: 1 }),
    id,
  );
  assert.equal(store.nextFind(), id); // looked up the old way
  // What version 2 found by itself is checked again, and a wrong find goes away.
  store.sql.exec(
    "UPDATE found SET auto = 1, data = ? WHERE id = ?",
    JSON.stringify({ emails: [{ value: "x@other.in" }], phones: [], people: [], sized: 1, v: 2 }),
    id,
  );
  assert.equal(store.nextFind(), id);
  await store.findOne();
  assert.equal(JSON.parse(store.all("SELECT data FROM found")[0].data).emails.length, 0);
  assert.equal(store.nextFind(), null);
  // New companies still get their turn when 300 were looked up today, and nobody after 400.
  for (let i = 0; i < 300; i++) store.sql.exec("INSERT INTO found VALUES(?, '{}', ?, 1)", "x" + i, clock);
  await ingest([lead("Acme"), lead("Newcomer")]);
  for (let i = 0; i < 300; i++) store.sql.exec("INSERT OR REPLACE INTO found VALUES(?, '{}', ?, 1)", "x" + i, clock);
  const fresh = store.all("SELECT id FROM leads WHERE id != ?", id)[0].id;
  assert.equal(store.nextFind(), fresh);
  for (let i = 300; i < 401; i++) store.sql.exec("INSERT INTO found VALUES(?, '{}', ?, 1)", "x" + i, clock);
  assert.equal(store.nextFind(), null);
  store.sql.exec(
    "UPDATE found SET data = ? WHERE id = ?",
    JSON.stringify({ emails: [{ value: "hr@acme.com" }], phones: [], people: [], sized: 1 }),
    id,
  );
  assert.equal(store.nextFind(), null);
});

test("a person, a domain and a company that must not be contacted are deleted and stay away", async () => {
  const rows = () => [
    lead("Acme", { sheet: { status: "New", phone: "98765 43210" } }),
    lead("Beta", { sheet: { status: "New", email: "a@beta.in" } }),
    lead("Gamma"),
  ];
  await ingest(rows());
  const cookie = await signIn(),
    a = await admin(cookie),
    data = async () => Object.fromEntries((await call("/data", null, { cookie })).body.rows.map((r) => [r.company, r])),
    d = await data();
  await call("/lead", { id: d.Gamma.id, set: { name: "Ravi", phone: "+91 98765 43210" } }, { cookie });
  await call("/team", { people: [{ key: "p", name: "Ravi", phone: "9876543210", event: "E", at: 5 }] }, { cookie });
  assert.equal((await call("/block", { id: d.Gamma.id }, { cookie })).status, 200);
  let n = await data();
  assert.equal(n.Acme.sheet.phone, "");
  assert.equal(n.Gamma.own.phone, undefined);
  assert.equal(n.Gamma.own.name, undefined);
  assert.equal((await call("/team", {}, { cookie })).body.team.people[0].gone, true);
  assert.equal(JSON.stringify(store.all("SELECT * FROM blocked")).includes("98765"), false);
  clock += HOUR;
  await ingest(rows());
  assert.equal((await data()).Acme.sheet.phone, "");
  assert.equal((await call("/lead", { id: d.Acme.id, set: { phone: "098765-43210" } }, { cookie })).status, 409);
  assert.equal((await call("/lead/add", { company: "Delta", phone: "9876543210" }, { cookie })).status, 409);
  assert.equal((await a("/block", { value: "gmail.com" })).status, 400);
  assert.equal((await a("/block", { value: "beta.in" })).status, 200);
  assert.equal((await data()).Beta, undefined);
  await call("/block", { id: d.Gamma.id, whole: true }, { cookie });
  clock += HOUR;
  await ingest([...rows(), lead("Gamma Limited")]);
  assert.deepEqual(Object.keys(await data()), ["Acme"]);
  assert.equal((await call("/lead/add", { company: "Gamma" }, { cookie })).status, 409);
  assert.deepEqual((await a("")).body.stopped, { companies: ["Beta", "Gamma"], domains: ["beta.in"] });
  assert.equal((await a("/unblock", { value: "nobody@x.in" })).status, 404);
  assert.equal((await a("/unblock", { value: "Gamma" })).status, 200);
  clock += HOUR;
  await ingest([...rows()]);
  assert.ok((await data()).Gamma);
});

test("the morning report goes to Telegram at eight, once a day, without contact details", async () => {
  await ingest([lead("Acme", { sheet: { status: "New", phone: "98765 43210" } })]);
  const a = await admin(await signIn()),
    token = "123456:" + "x".repeat(35);
  answer = () => Response.json({ ok: true, result: [] });
  assert.equal((await a("/report", { token: "abc" })).status, 400);
  assert.equal((await a("/report", { token })).status, 409);
  answer = () => Response.json({ ok: true, result: [{ message: { chat: { id: 7, first_name: "Priya" } } }] });
  const s = await a("/report", { token });
  assert.equal(s.body.report.to, "Priya");
  assert.equal(JSON.stringify(s.body).includes("xxxx"), false);
  store.set("findAt", 0);
  store.set("quietTold", store.get("updated"));
  clock = Date.parse("2026-12-26T02:30:00Z");
  calls = [];
  await store.alarm();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.chat_id, 7);
  assert.match(calls[0].body.text, /1 new company[\s\S]*Acme/);
  assert.doesNotMatch(calls[0].body.text, /98765/);
  assert.match(calls[0].body.text, /no news update/);
  clock += 60e3;
  await store.alarm();
  assert.equal(calls.length, 1);
  assert.equal(alarm, Date.parse("2026-12-27T02:30:00Z"));
  clock += HOUR;
  await ingest([lead("Acme")]);
  store.set("findAt", 0);
  calls = [];
  clock += 7 * HOUR;
  await store.alarm();
  await store.alarm();
  assert.equal(calls.filter((c) => /more than 6 hours/.test(c.body?.text)).length, 1);
});

test("two people at once: the second is told, and different fields of one note are both kept", async () => {
  await ingest([lead("Acme"), lead("Beta")]);
  const one = await signIn(),
    two = await signIn(),
    { rows, at } = (await call("/data", null, { cookie: one })).body,
    id = rows.find((r) => r.company === "Acme").id;
  clock += 1000;
  assert.deepEqual((await call("/changes?since=" + clock, null, { cookie: two })).body.rows, []);
  await call("/status", { id, status: "Quoted", was: "" }, { cookie: one });
  const c = await call("/status", { id, status: "Contacted", was: "" }, { cookie: two });
  assert.deepEqual([c.body.conflict, c.body.status], [true, "Quoted"]);
  assert.equal((await call("/status", { id, status: "Won", was: "Quoted" }, { cookie: two })).body.status, "Won");
  const { body: ch } = await call("/changes?since=" + (at + 1), null, { cookie: two });
  assert.deepEqual(
    ch.rows.map((r) => [r.company, r.status]),
    [["Acme", "Won"]],
  );
  assert.equal(ch.total, 2);
  const plan = (cookie, more) => call("/team", { plans: [{ key: "Expo", at: 10, ...more }] }, { cookie });
  await plan(one, { status: "Going", note: "", owner: "" });
  await plan(one, { status: "Going", note: "Stall 4", owner: "", at: 20, only: ["note"] });
  const { body } = await plan(two, { status: "Going", note: "", owner: "Priya", at: 15, only: ["owner"] });
  const [p] = body.team.plans;
  assert.deepEqual([p.note, p.owner, p.status, p.at, p.only], ["Stall 4", "Priya", "Going", 21, undefined]);
});

test("each person can have a sign-in of their own, and it can be taken away", async () => {
  await ingest([lead("Acme")]);
  const boss = await signIn(),
    a = await admin(boss),
    P = "c".repeat(64),
    Q = "d".repeat(64);
  assert.equal((await a("/staff/only", { on: true })).status, 400);
  assert.equal((await a("/staff/add", { name: "Priya", proof: "x" })).status, 400);
  const s = await a("/staff/add", { name: "Priya", role: "Partner", proof: P });
  assert.equal(s.body.staff[0].name, "Priya");
  assert.equal(JSON.stringify(s.body).includes(sha(P)), false);
  assert.equal((await a("/staff/add", { name: "priya", proof: Q })).status, 409);
  const priya = await signIn(P),
    shared = await signIn();
  assert.equal((await call("/me", null, { cookie: priya })).body.name, "Priya");
  assert.equal((await call("/admin", null, { cookie: priya })).status, 403);
  const id = (await call("/data", null, { cookie: priya })).body.rows[0].id;
  assert.equal(
    (await call("/lead", { id, note: "Hi", by: "Someone else" }, { cookie: priya })).body.own.notes[0].by,
    "Priya",
  );
  assert.equal((await call("/team", {}, { cookie: priya })).body.team.members[0].name, "Priya");
  assert.equal((await a("/staff/only", { on: true })).status, 200);
  assert.equal((await call("/me", null, { cookie: shared })).status, 401);
  assert.equal((await call("/login", { proof: TEAM })).status, 401);
  assert.equal((await call("/me", null, { cookie: boss })).status, 200);
  assert.equal((await call("/me", null, { cookie: priya })).status, 200);
  store.env.TEAM_HASH = sha("e".repeat(64));
  assert.equal((await call("/me", null, { cookie: priya })).status, 200);
  store.env.TEAM_HASH = sha(TEAM);
  await a("/staff/add", { name: "Priya", proof: Q, renew: true });
  assert.equal((await call("/me", null, { cookie: priya })).status, 401);
  assert.equal((await call("/login", { proof: P })).status, 401);
  const again = await signIn(Q);
  assert.equal((await call("/me", null, { cookie: again })).body.role, "Partner");
  await a("/staff/remove", { id: s.body.staff[0].id });
  assert.equal((await call("/me", null, { cookie: again })).status, 401);
  await call("/ingest", { reset_admin: true }, { headers: { Authorization: "Bearer ingest" } });
  assert.equal((await call("/login", { proof: TEAM })).status, 200);
});

test("a list can be imported, and nothing that is there is replaced", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    id = (await call("/data", null, { cookie })).body.rows[0].id;
  await call("/lead", { id, set: { name: "Ravi" } }, { cookie });
  const { body } = await call(
    "/lead/import",
    {
      by: "Priya",
      rows: [
        { company: "Acme Ltd", name: "Anu", phone: "9876543210", value: "500000" },
        { company: "Kaveri Mills", city: "Coimbatore" },
        { company: "" },
      ],
    },
    { cookie },
  );
  assert.deepEqual([body.added, body.existed, body.problems.length], [1, 1, 1]);
  const r = (await call("/data", null, { cookie })).body.rows.find((x) => x.company === "Acme");
  assert.deepEqual([r.own.name, r.own.phone, r.own.value], ["Ravi", "9876543210", 500000]);
  assert.match(r.own.notes[0].text, /Another contact: Anu/);
  assert.equal((await call("/lead/import", { rows: [] }, { cookie })).status, 400);
});

test("contacts and dates reach a sheet that can take them, without its status being touched", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    id = (await call("/data", null, { cookie })).body.rows[0].id;
  calls = [];
  await call("/lead", { id, set: { phone: "98", owner: "Priya" }, note: "Hi" }, { cookie });
  assert.equal(calls.length, 0);
  clock += HOUR;
  answer = () => Response.json({ ok: true, follow: "" });
  await ingest([lead("Acme")], { sheet: { ...SHEET, v: 5 } });
  assert.deepEqual(calls.at(-1).body.status, {
    company: "Acme",
    contact: "",
    notes: "2026-12-25: Hi",
    phone: "98",
    owner: "Priya",
  });
  answer = () => Response.json({ ok: true, follow: "2027-01-05" });
  await call("/follow", { id, follow: "2027-01-05" }, { cookie });
  assert.deepEqual(calls.at(-1).body.status, { company: "Acme", follow: "2027-01-05" });
  assert.equal(store.all("SELECT * FROM tosheet").length, 0);
  // A date taken away stays away, also after the sheet has answered.
  answer = () => Response.json({ ok: true, follow: "" });
  await call("/follow", { id, follow: "" }, { cookie });
  assert.deepEqual(calls.at(-1).body.status, { company: "Acme", follow: "" });
  assert.equal((await call("/data", null, { cookie })).body.rows[0].follow, "");
  answer = () => {
    throw Error("down");
  };
  await call("/lead", { id, set: { email: "a@b.in" } }, { cookie });
  clock += HOUR;
  answer = () => Response.json({ ok: true, follow: "" });
  calls = [];
  await ingest([lead("Acme")], { sheet: { ...SHEET, v: 5 } });
  assert.equal(calls[0].body.status.email, "a@b.in");
  await call("/lead/add", { company: "Kaveri", phone: "99" }, { cookie });
  assert.deepEqual(
    [calls.at(-1).body.status.add, calls.at(-1).body.status.status, calls.at(-1).body.status.phone],
    [true, "New", "99"],
  );
  await call("/block", { id }, { cookie });
  assert.equal(calls.at(-1).body.status.phone, "");
});

test("the Telegram report can be moved to another hour, connected again and switched off", async () => {
  await ingest([lead("Acme")]);
  const a = await admin(await signIn()),
    token = "123456:" + "x".repeat(35),
    chat = (n) =>
      (answer = () => Response.json({ ok: true, result: [{ message: { chat: { id: 7, first_name: n } } }] }));
  assert.equal((await a("/report", { hour: 9 })).status, 409);
  chat("Priya");
  await a("/report", { token, hour: 9 });
  assert.equal(store.get("report").next, Date.parse("2026-12-26T03:30:00Z"));
  const s = await a("/report", { hour: 18 });
  assert.deepEqual(s.body.report, { to: "Priya", hour: 18 });
  assert.equal(store.get("report").next, Date.parse("2026-12-25T12:30:00Z"));
  assert.equal((await a("/report", { hour: 3 })).status, 400);
  chat("Sales team");
  assert.deepEqual((await a("/report", { again: true })).body.report, { to: "Sales team", hour: 18 });
  answer = () => Response.json({ ok: false, description: "Unauthorized" }, { status: 401 });
  assert.equal((await a("/report", { token: "9" + token })).status, 400);
  assert.equal(store.get("report").token, token); // a wrong new token leaves the old one working
  await a("/report", { off: true });
  assert.equal(store.get("report"), null);
});

const person = async (a, name, type, letter) => {
  const r = await a("/staff/add", { name, type, proof: letter.repeat(64) });
  assert.equal(r.status, 200, r.body.error);
  return signIn(letter.repeat(64));
};

test("a user type decides what a person sees and may do, on the server too", async () => {
  await ingest([lead("Acme", { sheet: { status: "New", phone: "98765 43210", line: "Hi" } }), lead("Beta")]);
  const a = await admin(await signIn()),
    get = async (c) => (await call("/data", null, { cookie: c })).body;
  const viewer = await person(a, "Vani", "viewer", "1"),
    caller = await person(a, "Kumar", "caller", "2"),
    staff = await person(a, "Priya", "staff", "3"),
    acme = (await get(staff)).rows.find((r) => r.company === "Acme").id,
    beta = (await get(staff)).rows.find((r) => r.company === "Beta").id;
  await call(
    "/lead",
    { id: acme, set: { name: "Ravi", value: 500000, owner: "Kumar" }, note: "Call 98765 43210" },
    { cookie: staff },
  );
  const seen = await get(viewer),
    row = seen.rows.find((r) => r.id === acme);
  assert.equal(seen.rows.length, 2);
  assert.equal(/98765|Ravi|500000/.test(JSON.stringify(seen)), false);
  assert.equal(row.hidden, true);
  assert.equal(row.offer.max, 0);
  assert.equal(seen.sheet, null);
  for (const [path, body] of [
    ["/status", { id: acme, status: "Won" }],
    ["/lead", { id: acme, note: "x" }],
    ["/lead/add", { company: "New" }],
    ["/export", { what: "x", count: 1 }],
    ["/find", { id: acme }],
    ["/block", { id: acme }],
    ["/follow", { id: acme, follow: "" }],
    ["/ask", { question: "x" }],
  ])
    assert.equal((await call(path, body, { cookie: viewer })).status, 403, path);
  assert.equal((await call("/audit", null, { cookie: viewer })).status, 403);
  assert.equal(
    (await call("/changes?since=0", null, { cookie: viewer })).body.rows.some((r) => r.own.name),
    false,
  );
  // A caller has only their own leads.
  let mine = await get(caller);
  assert.deepEqual(
    mine.rows.map((r) => r.company),
    ["Acme"],
  );
  assert.equal(mine.rows[0].own.name, "Ravi");
  assert.equal(mine.rows[0].own.value, undefined);
  assert.equal(
    mine.market.reduce((n, m) => n + m.found, 0),
    1,
  );
  assert.equal((await call("/status", { id: beta, status: "Contacted" }, { cookie: caller })).status, 404);
  assert.equal((await call("/lead", { id: acme, set: { owner: "Priya" } }, { cookie: caller })).status, 403);
  assert.equal((await call("/lead", { id: acme, set: { value: 5 } }, { cookie: caller })).status, 403);
  clock += 1000;
  await call("/lead", { id: acme, set: { owner: "Priya" } }, { cookie: staff });
  const c = (await call("/changes?since=" + (clock - 500), null, { cookie: caller })).body;
  assert.deepEqual([c.total, c.rows.length, c.gone], [0, 0, [acme]]);
  // One right can be switched on for one person, and a whole type can be changed.
  const access = mine.access,
    kumar = (await a("")).body.staff.find((p) => p.name === "Kumar").id;
  await a("/staff/rights", { id: kumar, rights: { all: true, contacts: true, status: true, edit: true, ai: false } });
  mine = await get(caller);
  assert.equal(mine.rows.length, 2);
  assert.notEqual(mine.access, access);
  assert.equal((await call("/ask", { question: "x" }, { cookie: caller })).status, 403);
  assert.equal((await a("/types/save", { name: "Intern", rights: ["all", "contacts", "nonsense"] })).status, 200);
  const types = (await a("")).body.types,
    intern = types.find((t) => t.name === "Intern");
  assert.deepEqual(intern.rights, ["all", "contacts"]);
  assert.equal((await a("/types/save", { name: "intern", rights: [] })).status, 409);
  await a("/staff/type", { id: kumar, type: intern.id });
  assert.equal((await a("/types/remove", { id: intern.id })).status, 409);
  assert.equal((await call("/status", { id: beta, status: "Contacted" }, { cookie: caller })).status, 403);
  await a("/types/save", { id: "shared", rights: ["contacts"] });
  const shared = await signIn();
  assert.equal((await get(shared)).rows.length, 2);
  assert.equal((await call("/export", { what: "x", count: 1 }, { cookie: shared })).status, 403);
});

test("a manager handles only people below them, and gives no right they lack", async () => {
  await ingest([lead("Acme")]);
  const a = await admin(await signIn()),
    boss = await person(a, "Meena", "manager", "1"),
    other = await person(a, "Mohan", "manager", "2");
  await person(a, "Priya", "staff", "3");
  const m = (p, b) => call("/admin" + p, b, { cookie: boss }),
    s = (await m("")).body,
    all = (await a("")).body.staff,
    id = (n) => all.find((p) => p.name === n).id;
  assert.equal(s.limited, true);
  assert.deepEqual(
    s.staff.map((p) => p.name),
    ["Priya"],
  );
  assert.equal("sessions" in s, false);
  assert.equal(
    s.types.some((t) => t.id === "manager"),
    false,
  );
  assert.equal((await m("/staff/add", { name: "Anu", type: "caller", proof: "4".repeat(64) })).status, 200);
  assert.equal((await m("/staff/add", { name: "Boss", type: "manager", proof: "5".repeat(64) })).status, 403);
  assert.equal((await m("/staff/remove", { id: id("Mohan") })).status, 403);
  assert.equal((await m("/staff/remove", { id: id("Meena") })).status, 403);
  assert.equal((await m("/staff/type", { id: id("Priya"), type: "manager" })).status, 403);
  assert.equal((await m("/staff/rights", { id: id("Meena"), rights: {} })).status, 403);
  for (const p of ["/staff/only", "/types/save", "/settings", "/keys/add", "/mail"])
    assert.equal((await m(p, { on: true })).status, 403, p);
  assert.equal((await m("/backup")).status, 403);
  await a("/staff/rights", {
    id: id("Meena"),
    rights: Object.fromEntries((await a("")).body.types[0].rights.map((r) => [r, r !== "export"])),
  });
  assert.equal((await m("/staff/rights", { id: id("Priya"), rights: { export: true } })).status, 403);
  assert.ok(other);
});

test("the audit log tells who viewed, changed, exported and deleted, without contact details", async () => {
  await ingest([lead("Acme"), lead("Beta")]);
  const a = await admin(await signIn()),
    priya = await person(a, "Priya", "staff", "3"),
    id = (await call("/data", null, { cookie: priya })).body.rows.find((r) => r.company === "Acme").id,
    go = (p, b) => call(p, b, { cookie: priya });
  await go("/seen", { id, how: "details" });
  await go("/seen", { id, how: "details" });
  await go("/seen", { id, how: "call" });
  await go("/lead", { id, set: { phone: "98765 43210" }, note: "Secret note" });
  await go("/status", { id, status: "Contacted" });
  await go("/export", { what: "Leads", count: 2, filters: "City: Chennai" });
  await go("/block", { id, whole: true });
  const boss = await signIn(ADMIN),
    log = (await call("/audit?who=Priya", null, { cookie: boss })).body;
  assert.deepEqual(
    log.rows.map((r) => r.kind),
    [
      "Deleted",
      "Stage changed",
      "Exported",
      "Assigned",
      "Stage changed",
      "Edited",
      "Edited",
      "Contacted",
      "Viewed",
      "Signed in",
    ],
  );
  assert.equal(/98765|Secret/.test(JSON.stringify(log)), false);
  assert.match(log.rows.find((r) => r.kind === "Exported").detail, /2 rows. Filters: City: Chennai/);
  assert.equal(log.rows[0].company, "Acme");
  assert.ok(log.people.includes("Admin"));
  assert.equal((await call("/audit?kind=Viewed", null, { cookie: boss })).body.rows.length, 1);
  assert.equal((await call("/audit?from=2026-12-26", null, { cookie: boss })).body.rows.length, 0);
  assert.equal((await call("/seen", { id: "x", how: "details" }, { cookie: boss })).status, 404);
  const c2 = await signIn();
  await call("/lead/add", { company: "Kaveri" }, { cookie: c2, headers: { "X-Name": "Anu%20K" } });
  assert.equal((await call("/audit?kind=Added", null, { cookie: boss })).body.rows[0].who, "Shared password (Anu K)");
});

test("Lost needs a reason, each stage sets the next step, and the first person to act owns the lead", async () => {
  await ingest([lead("Acme")]);
  const a = await admin(await signIn()),
    priya = await person(a, "Priya", "staff", "3"),
    get = async () => (await call("/data", null, { cookie: priya })).body.rows[0],
    id = (await get()).id,
    go = (b) => call("/status", { id, ...b }, { cookie: priya });
  await go({ status: "Contacted" });
  let r = await get();
  assert.deepEqual([r.own.owner, r.follow], ["Priya", "2026-12-28"]);
  clock += 5 * 864e5;
  await go({ status: "Quoted" });
  assert.equal((await get()).follow, "2027-01-02");
  const no = await go({ status: "Lost" });
  assert.deepEqual([no.status, no.body.reason], [400, true]);
  await go({ status: "Lost", reason: "Price too high: 20% over" });
  r = await get();
  assert.deepEqual([r.status, r.follow, r.own.lost.reason], ["Lost", "", "Price too high: 20% over"]);
  assert.match(r.own.notes[0].text, /^Lost: Price/);
});

test("a company is not added twice under another name, website or phone", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    add = (b) => call("/lead/add", b, { cookie });
  await add({
    company: "Kaveri Mills",
    phone: "+91 98765 43210",
    site: "https://www.kaveri.example/about",
    email: "hr@kaveri.example",
  });
  for (const [b, why] of [
    [{ company: "KM Textiles", phone: "09876543210" }, /same phone/],
    [{ company: "KM Textiles", site: "kaveri.example" }, /same website/],
    [{ company: "KM Textiles", email: "ceo@kaveri.example" }, /same website/],
    [{ company: "Kaveri Mills Textiles" }, /nearly the same name/],
  ]) {
    const r = await add(b);
    assert.equal(r.status, 409);
    assert.match(r.body.error, why);
    assert.equal(r.body.twins[0].company, "Kaveri Mills");
  }
  assert.equal((await add({ company: "KM Textiles", phone: "9876543210", sure: true })).status, 200);
  assert.equal((await add({ company: "Lotus", email: "a@gmail.com" })).status, 200);
  assert.equal((await add({ company: "Rose", email: "b@gmail.com" })).status, 200);
  const { body } = await call(
    "/lead/import",
    {
      rows: [
        { company: "One Co", phone: "9000000001" },
        { company: "Two Co", phone: "9000000001" },
      ],
    },
    { cookie },
  );
  assert.deepEqual([body.added, body.problems.length], [1, 1]);
});

test("results count each stage once, the money by kind of news, and follow-ups on time", async () => {
  clock = Date.parse("2026-12-02T06:00:00Z");
  await ingest([lead("Acme"), lead("Beta", { signals: ["Funding"] }), lead("Gamma")]);
  const a = await admin(await signIn());
  await a("/settings", { logout: 0 });
  const priya = await person(a, "Priya", "staff", "3"),
    rows = (await call("/data", null, { cookie: priya })).body.rows,
    id = (n) => rows.find((r) => r.company === n).id,
    go = (n, status, more) => call("/status", { id: id(n), status, ...more }, { cookie: priya });
  clock = Date.parse("2026-12-20T06:00:00Z");
  await go("Acme", "Contacted");
  await go("Gamma", "Contacted");
  await go("Gamma", "");
  clock += 2 * 864e5;
  await go("Acme", "Quoted");
  clock += 10 * 864e5;
  await go("Acme", "Won");
  await call("/lead", { id: id("Acme"), set: { value: 500000 } }, { cookie: priya });
  await go("Beta", "Lost", { reason: "No budget now" });
  const r = async (p) => (await call("/results?period=" + p, null, { cookie: priya })).body,
    all = await r("all");
  assert.deepEqual(all.funnel.chosen, { added: 3, contacted: 1, replies: 1, meetings: 0, quotes: 1, orders: 1 });
  assert.deepEqual([all.signals[0].name, all.signals[0].value], ["New office", 500000]);
  assert.deepEqual(all.lost, [["No budget now", 1]]);
  const p = all.owners.find((o) => o.name === "Priya");
  assert.deepEqual([p.done, p.onTime, p.won, p.value], [2, 1, 1, 500000]);
  const m = await r("month");
  assert.deepEqual([m.funnel.chosen.added, m.funnel.chosen.orders, m.funnel.chosen.contacted], [0, 1, 0]);
});

test("employees come from the company's own site or an exact match in Wikidata, and the card gets a budget", async () => {
  await ingest([lead("Acme", { signals: ["Milestone"], title: "Acme marks 25 years" }), lead("Stripe")]);
  const cookie = await signIn(),
    get = async (n) => (await call("/data", null, { cookie })).body.rows.find((r) => r.company === n),
    page = (t) => new Response(t, { headers: { "Content-Type": "text/html" } }),
    at = (u, r) => Object.defineProperty(r, "url", { value: u });
  answer = (u) =>
    at(
      u,
      u.includes("robots.txt")
        ? new Response("", { status: 404 })
        : u.includes("wbsearch")
          ? Response.json({ search: [{ id: "Q1" }, { id: "Q2" }] })
          : u.includes("wbget")
            ? Response.json({
                entities: {
                  Q1: {
                    id: "Q1",
                    labels: { en: { value: "Stripe" } },
                    claims: {
                      P1128: [
                        {
                          mainsnak: { datavalue: { value: { amount: "+2500" } } },
                          qualifiers: { P585: [{ datavalue: { value: { time: "+2020-01-01" } } }] },
                        },
                        {
                          mainsnak: { datavalue: { value: { amount: "+8000" } } },
                          qualifiers: { P585: [{ datavalue: { value: { time: "+2022-01-01" } } }] },
                        },
                      ],
                    },
                  },
                  Q2: { id: "Q2", labels: { en: { value: "Striped Group" } }, claims: { P1128: [] } },
                },
              })
            : u.includes("acme.example")
              ? page("<title>Acme</title><p>We are 1,200+ employees.</p>")
              : page("<title>Stripe</title><p>Payments</p>"),
    );
  const one = await get("Acme");
  assert.equal(one.offer.occasion, "Anniversary or milestone");
  assert.deepEqual([one.offer.each.guess, one.offer.count], [true, 0]);
  const f1 = await call("/find", { id: one.id, site: "acme.example" }, { cookie });
  assert.equal(f1.status, 200, f1.body.error);
  let r = await get("Acme");
  assert.equal(r.staff.count, 1200);
  assert.equal(r.offer.max, 1200 * 2000);
  await call("/find", { id: (await get("Stripe")).id, site: "stripe.example" }, { cookie });
  r = await get("Stripe");
  assert.deepEqual([r.staff.count, r.staff.year, r.staff.world, r.offer.count], [8000, 2022, true, 0]);
  await call("/lead", { id: r.id, set: { staff: 40 } }, { cookie });
  assert.equal((await get("Stripe")).staff.count, 40);
});

test("the daily email goes to one address, and a wrong key changes nothing", async () => {
  await ingest([lead("Acme", { sheet: { status: "New", phone: "98765 43210" } })]);
  const a = await admin(await signIn()),
    key = "re_" + "x".repeat(20);
  assert.equal((await a("/mail", { key: "abc", to: "a@b.in" })).status, 400);
  answer = () => Response.json({ message: "no" }, { status: 401 });
  assert.equal((await a("/mail", { key, to: "a@b.in" })).status, 400);
  assert.equal(store.get("mail"), null);
  answer = () => Response.json({ id: "1" });
  const s = await a("/mail", { key, to: "a@b.in", hour: 9 });
  assert.deepEqual(s.body.mail, { to: "a@b.in", hour: 9 });
  assert.equal(JSON.stringify(s.body).includes(key), false);
  store.set("findAt", 0);
  clock = Date.parse("2026-12-26T03:30:00Z");
  calls = [];
  await store.alarm();
  await store.alarm();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.to, ["a@b.in"]);
  assert.match(calls[0].body.text, /Acme/);
  assert.doesNotMatch(calls[0].body.text, /98765/);
});

test("activity and stages from before the audit log are kept", async () => {
  await ingest([lead("Acme", { sheet: { status: "Won" } })]);
  store.sql.exec("DELETE FROM steps");
  store.sql.exec("DELETE FROM audit");
  store.sql.exec("INSERT INTO log(at, what) VALUES(5, 'Goal changed')");
  store.set("moved", 0);
  store = new Store(store.ctx, store.env);
  assert.deepEqual(
    store.all("SELECT kind, detail FROM audit").map((r) => ({ ...r })),
    [{ kind: "Settings", detail: "Goal changed" }],
  );
  assert.equal(store.all("SELECT status FROM steps")[0].status, "Won");
  store = new Store(store.ctx, store.env);
  assert.equal(store.all("SELECT 1 FROM steps").length, 1);
});

// ---- WhatsApp
const WA = {
  way: "meta",
  phoneId: "1234567890",
  business: "9876543210",
  token: "T".repeat(40),
  secret: "a".repeat(32),
};
const graph =
  (more = {}) =>
  (url) =>
    url.includes("fields=display_phone")
      ? Response.json({ display_phone_number: "+91 90000 00000", verified_name: "Gifts" })
      : url.includes("message_templates")
        ? Response.json({
            data: [
              {
                name: "hello",
                language: "en",
                status: "APPROVED",
                category: "MARKETING",
                components: [{ type: "BODY", text: "Hi {{1}}, about {{2}}" }],
              },
              {
                name: "pic",
                language: "en",
                status: "APPROVED",
                category: "MARKETING",
                components: [
                  { type: "HEADER", format: "IMAGE" },
                  { type: "BODY", text: "x" },
                ],
              },
              {
                name: "named",
                language: "en",
                status: "APPROVED",
                category: "UTILITY",
                components: [{ type: "BODY", text: "News: {{news}}" }],
              },
            ],
          })
        : url.includes("subscribed_apps")
          ? Response.json({ success: true })
          : url.endsWith("/messages")
            ? more.send
              ? more.send()
              : Response.json({ messages: [{ id: "wamid.out" + calls.length }] })
            : Response.json({ ok: true });
const connectWa = async () => {
  const cookie = await signIn(),
    a = await admin(cookie);
  await ingest([lead("Acme Foods"), lead("Beta Homes")]);
  answer = graph();
  const s = await a("/whatsapp", WA);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const rows = (await call("/data", null, { cookie })).body.rows,
    id = rows.find((r) => r.company === "Acme Foods").id;
  await call("/lead", { id, set: { name: "Ravi", phone: "98765 43210" } }, { cookie });
  const path = new URL(s.body.whatsapp.hook).pathname.replace("/api", ""),
    push = (value, o = {}) => {
      const raw = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            id: "1",
            changes: [
              { field: "messages", value: { metadata: { phone_number_id: o.phoneId || WA.phoneId }, ...value } },
            ],
          },
        ],
      });
      return store.fetch(
        new Request(O + "/api" + path, {
          method: "POST",
          body: raw,
          headers: {
            "X-Hub-Signature-256": "sha256=" + (o.sign || createHmac("sha256", WA.secret).update(raw).digest("hex")),
          },
        }),
      );
    };
  const says = (text, id = "wamid.in" + Math.random(), from = "919876543210") =>
    push({
      contacts: [{ wa_id: from, profile: { name: "Ravi K" } }],
      messages: [{ from, id, timestamp: String(Math.floor(clock / 1000)), type: "text", text: { body: text } }],
    });
  return {
    cookie,
    a,
    id,
    path,
    push,
    says,
    state: s.body.whatsapp,
    chat: (b) => call("/chat", b, { cookie }),
    read: async (p) => (await call("/chat?phone=" + (p || "919876543210"), null, { cookie })).body,
  };
};

test("WhatsApp: the details are checked, the keys never come back, and Meta can verify the address", async () => {
  const w = await connectWa();
  assert.ok(!JSON.stringify((await w.a("")).body).includes(WA.token));
  assert.ok(!JSON.stringify((await w.a("")).body).includes(WA.secret));
  assert.equal(w.state.linked, true);
  assert.deepEqual(
    w.state.templates.map((t) => t.fits),
    [true, false, true],
  );
  assert.equal(
    (await call(`${w.path}?hub.mode=subscribe&hub.verify_token=${w.state.verify}&hub.challenge=42`)).body,
    42,
  );
  assert.equal((await call(`${w.path}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42`)).status, 403);
  assert.equal((await call("/whatsapp/" + "0".repeat(32) + "?hub.mode=subscribe")).status, 404);
  answer = () => Response.json({ error: { code: 190, message: "Bad token" } }, { status: 401 });
  assert.equal((await w.a("/whatsapp", { ...WA, token: "X".repeat(40) })).status, 400);
  assert.equal((await w.a("")).body.whatsapp.number, "+91 90000 00000");
  answer = graph();
  assert.equal((await w.a("/whatsapp", { ...WA, token: "", secret: "" })).status, 200); // empty keeps the saved ones
});

test("WhatsApp: replies must be signed, count once, reach the right lead and move it to Replied", async () => {
  const w = await connectWa();
  await call("/status", { id: w.id, status: "Contacted" }, { cookie: w.cookie });
  assert.equal((await w.push({ messages: [] }, { sign: "0".repeat(64) })).status, 401);
  clock += 1000;
  await w.says("Send me prices", "wamid.1");
  await w.says("Send me prices", "wamid.1");
  await w.push(
    { messages: [{ from: "919876543210", id: "other", timestamp: "1", type: "text", text: { body: "x" } }] },
    { phoneId: "999" },
  );
  const t = await w.read();
  assert.equal(t.messages.length, 1);
  assert.equal(t.lead, w.id);
  assert.equal(t.name, "Ravi K");
  assert.ok(t.until > clock);
  const d = (await call("/data", null, { cookie: w.cookie })).body;
  assert.equal(d.rows.find((r) => r.id === w.id).status, "Replied");
  assert.equal(d.wa.chats[0].unread, false);
  await w.says("One more", "wamid.2");
  const c = (await call("/changes?since=" + (clock - 1), null, { cookie: w.cookie })).body;
  assert.equal(c.chats[0].line, "One more");
  assert.equal(c.chats[0].unread, true);
  await w.push({
    contacts: [{ user_id: "IN.77", profile: { name: "Hidden" } }],
    messages: [
      {
        from_user_id: "IN.77",
        id: "wamid.3",
        timestamp: String(clock / 1000),
        type: "image",
        image: { caption: "Our logo" },
      },
    ],
  });
  assert.equal((await w.read("IN.77")).messages[0].text, "[Photo] Our logo");
  assert.equal((await w.chat({ phone: "IN.77", text: "Thanks" })).status, 200);
  assert.equal(calls.at(-1).body.recipient, "IN.77");
});

test("WhatsApp: free text only within 24 hours, templates need consent, and the status follows", async () => {
  const w = await connectWa(),
    text = { phone: "9876543210", lead: w.id, text: "Hello" },
    tpl = { phone: "9876543210", lead: w.id, template: "hello|en", values: ["Ravi", "kits"] };
  assert.equal((await w.chat(text)).body.template, true);
  assert.equal((await w.chat(tpl)).body.agree, true);
  assert.equal((await w.chat({ ...tpl, agreed: true, values: ["Ravi"] })).status, 400);
  const sent = await w.chat({ ...tpl, agreed: true });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.message.text, "Hi Ravi, about kits");
  const post = calls.find((c) => c.url.endsWith("/messages"));
  assert.deepEqual(post.body.template, {
    name: "hello",
    language: { code: "en" },
    components: [
      {
        type: "body",
        parameters: [
          { type: "text", text: "Ravi" },
          { type: "text", text: "kits" },
        ],
      },
    ],
  });
  assert.equal(post.headers.Authorization, "Bearer " + WA.token);
  assert.equal(
    (await call("/data", null, { cookie: w.cookie })).body.rows.find((r) => r.id === w.id).status,
    "Contacted",
  );
  const id = sent.body.message.id;
  await w.push({ statuses: [{ id, status: "read" }] });
  await w.push({ statuses: [{ id, status: "delivered" }] });
  assert.equal((await w.read()).messages[0].status, "read");
  await w.says("Yes please");
  assert.equal((await w.chat(text)).status, 200);
  clock += 25 * 3600e3;
  assert.equal((await w.chat(text)).status, 409);
  answer = graph({ send: () => Response.json({ error: { code: 1, message: "Down" } }, { status: 500 }) });
  assert.equal((await w.chat(tpl)).status, 502);
  assert.equal((await w.read()).messages.at(-1).status, "failed");
  answer = graph();
  await w.says("STOP");
  assert.equal((await w.chat(text)).status, 409);
  await call("/chat/resume", { phone: "919876543210" }, { cookie: w.cookie });
  assert.equal((await w.chat(text)).status, 200);
});

test("WhatsApp: only people with the right read messages, and do-not-contact deletes them", async () => {
  const w = await connectWa();
  await w.says("Private words");
  await w.says("Who is this", "wamid.x", "919111111111");
  await w.a("/staff/add", { name: "Asha", type: "viewer", proof: "c".repeat(64) });
  await w.a("/staff/add", { name: "Kumar", type: "caller", proof: "d".repeat(64) });
  const viewer = await signIn("c".repeat(64)),
    caller = await signIn("d".repeat(64));
  assert.equal((await call("/data", null, { cookie: viewer })).body.wa, null);
  assert.equal((await call("/chat?phone=919876543210", null, { cookie: viewer })).status, 403);
  assert.equal((await call("/chat", { phone: "919876543210", text: "x" }, { cookie: viewer })).status, 403);
  assert.equal((await call("/data", null, { cookie: caller })).body.wa.chats.length, 0);
  assert.equal((await call("/chat?phone=919876543210", null, { cookie: caller })).status, 404);
  assert.equal((await call("/chat", { phone: "919111111111", text: "x" }, { cookie: caller })).status, 404);
  await call("/lead", { id: w.id, set: { owner: "Kumar" } }, { cookie: w.cookie });
  assert.equal((await call("/chat?phone=919876543210", null, { cookie: caller })).status, 200);
  assert.ok(
    !JSON.stringify((await call("/audit?limit=500", null, { cookie: w.cookie })).body).includes("Private words"),
  );
  await w.a("/block", { value: "9876543210" });
  assert.equal(store.all("SELECT * FROM msgs WHERE phone = '919876543210'").length, 0);
  await w.says("Me again");
  assert.equal(store.all("SELECT * FROM msgs WHERE phone = '919876543210'").length, 0);
  const beta = (await call("/data", null, { cookie: w.cookie })).body.rows.find((r) => r.company === "Beta Homes").id;
  await call("/lead", { id: beta, set: { phone: "9111111111" } }, { cookie: w.cookie });
  assert.equal((await w.read("919111111111")).lead, beta);
});

test("WhatsApp: other systems pull and push messages with a key that may", async () => {
  const w = await connectWa(),
    key = async (o) => (await w.a("/keys/add", { name: "CRM", ...o })).body.key,
    api = (p, k, b) => call("/v1" + p, b, { headers: { "X-API-Key": k } }),
    full = await key({ send: true }),
    plain = await key({ write: true, private: true }),
    blind = await key({});
  await w.a("/hooks/add", {
    name: "CRM",
    url: "https://crm.example/in",
    events: ["message.received", "message.sent"],
    private: true,
  });
  await w.a("/hooks/add", { name: "Blind", url: "https://blind.example/in", events: ["message.received"] });
  await w.says("Hello there");
  await store.alarm();
  const got = calls.filter((c) => /crm\.example/.test(c.url));
  assert.equal(got[0].body.event, "message.received");
  assert.equal(got[0].body.text, "Hello there");
  assert.equal(got[0].body.lead_id, w.id);
  assert.ok(!calls.some((c) => /blind/.test(c.url)));
  assert.equal((await api("/messages", blind)).status, 403);
  assert.equal((await api("/messages", plain, { to: "9876543210", text: "x" })).status, 403);
  const out = await api("/messages", full, { to: "9876543210", text: "From the CRM" });
  assert.equal(out.status, 201);
  assert.equal(out.body.direction, "out");
  assert.equal(out.body.lead_id, w.id);
  assert.equal((await api("/messages?direction=in", plain)).body.total, 1);
  assert.equal((await api("/messages?phone=9876543210", plain)).body.total, 2);
  assert.equal(
    (await api("/messages", full, { to: "9000000009", template: "hello", language: "en", values: ["A", "B"] })).status,
    409,
  );
  assert.equal(
    (await api("/messages", full, { to: "9000000009", template: "hello", values: ["A", "B"], agreed: true })).status,
    201,
  );
});

test("WhatsApp: another provider with its own message shape, and the daily report", async () => {
  const w = await connectWa(),
    own = {
      way: "other",
      url: "https://api.provider.example/send",
      header: "apikey",
      key: "secret-key",
      shape: '{"phone":"{to}","body":{"t":"{text}","p":"{values}"}}',
    };
  assert.equal((await w.a("/whatsapp", { ...own, url: "http://x.example" })).status, 400);
  assert.equal((await w.a("/whatsapp", { ...own, shape: '{"a":1}' })).status, 400);
  assert.equal((await w.a("/whatsapp", own)).status, 200);
  const r = await call(w.path, { from: "919876543210", text: 'He said "hi"', name: "Ravi", id: "p1" });
  assert.equal(r.body.messages, 1);
  assert.equal((await call(w.path, { from: "919876543210", text: 'He said "hi"', id: "p1" })).status, 200);
  answer = () => Response.json({ messageId: "p2" });
  assert.equal((await w.chat({ phone: "919876543210", text: 'Say "ok"' })).status, 200);
  const c = calls.find((x) => /provider/.test(x.url));
  assert.equal(c.headers.apikey, "secret-key");
  assert.deepEqual(c.body, { phone: "919876543210", body: { t: 'Say "ok"', p: [] } });
  await call(w.path, { id: "p2", status: "delivered" });
  assert.equal((await w.read()).messages.at(-1).status, "delivered");
  answer = graph();
  await w.a("/whatsapp", WA);
  assert.equal((await w.a("/whatsapp", { report: { to: "9222222222", hour: 8, template: "hello|en" } })).status, 400);
  assert.equal((await w.a("/whatsapp", { report: { to: "9222222222", hour: 8, template: "named|en" } })).status, 200);
  calls = [];
  clock = Date.parse("2026-12-26T02:31:00Z");
  await store.alarm();
  const sent = calls.filter((x) => x.url.endsWith("/messages"));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.to, "919222222222");
  assert.equal(sent[0].body.template.components[0].parameters[0].parameter_name, "news");
  assert.ok(!/\n/.test(sent[0].body.template.components[0].parameters[0].text));
  await w.says("hi", "wamid.r", "919222222222");
  await call("/admin/unlock", { proof: ADMIN }, { cookie: w.cookie });
  assert.equal((await w.a("/whatsapp", { test: true })).status, 200);
  assert.match(calls.filter((x) => x.url.endsWith("/messages")).at(-1).body.text.body, /daily report/);
  assert.equal((await w.a("/whatsapp", { off: true })).body.whatsapp, null);
  assert.equal((await call("/data", null, { cookie: w.cookie })).body.wa, null);
});

// ---- Found in the check of 31 December 2026
test("results open for all time when the sheet marked a lead as lost without a reason", async () => {
  await ingest([lead("Acme", { sheet: { status: "Lost" } })]);
  const r = await call("/results?period=all", null, { cookie: await signIn() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.lost, [["No reason given", 1]]);
});

test("nobody gets round the rights: owners, loss reasons, and every call without a sign-in", async () => {
  await ingest([lead("Acme"), lead("Beta")]);
  const a = await admin(await signIn());
  await a("/types/save", { name: "Finder", rights: ["contacts", "edit", "add"] });
  const type = (await a("")).body.types.at(-1).id;
  const finder = await person(a, "Anu", type, "1"),
    own = async () => (await call("/data", null, { cookie: finder })).body.rows;
  // They see only their own leads, so what they add is theirs, whatever name the file gives.
  assert.equal(
    (
      await call(
        "/lead/import",
        { rows: [{ company: "Kaveri", owner: "Priya" }, { company: "Lotus" }] },
        { cookie: finder },
      )
    ).body.added,
    2,
  );
  const rows = await own();
  assert.deepEqual(rows.map((r) => [r.company, r.own.owner]).sort(), [
    ["Kaveri", "Anu"],
    ["Lotus", "Anu"],
  ]);
  await call("/lead", { id: rows[0].id, set: { role: "HR" }, lost: { reason: { x: 1 }, at: 1 } }, { cookie: finder });
  assert.equal(store.own(rows[0].id).lost, undefined);
  for (const p of [
    "me",
    "data",
    "changes",
    "audit",
    "results",
    "summary",
    "chat?phone=1",
    "admin",
    "admin/backup",
    "v1/leads",
    "v1/messages",
  ])
    assert.equal((await call("/" + p)).status, 401, p);
  for (const p of [
    "status",
    "lead",
    "lead/add",
    "lead/import",
    "seen",
    "export",
    "find",
    "block",
    "chat",
    "chat/link",
    "chat/resume",
    "follow",
    "team",
    "write",
    "ask",
    "handover",
    "admin/setup",
    "admin/unlock",
    "admin/keys/add",
    "admin/staff/add",
    "ingest",
  ])
    assert.equal((await call("/" + p, { id: "x" })).status, 401, p);
  for (const p of [
    "follow",
    "status",
    "write",
    "handover",
    "chat/link",
    "chat/resume",
    "block",
    "export",
    "ask",
    "admin/keys/add",
    "admin/staff/add",
  ])
    assert.ok(
      [403, 404, 409].includes((await call("/" + p, { id: rows[0].id, kind: "lead" }, { cookie: finder })).status),
      p,
    );
});

test("a sign-in takes the spelling of the team list, so that the person sees their leads", async () => {
  await ingest([lead("Acme")]);
  const c = await signIn(),
    a = await admin(c);
  await call("/team", { members: [{ key: "m1", name: "ravi k", role: "Staff", at: clock }] }, { cookie: c });
  const id = (await call("/data", null, { cookie: c })).body.rows[0].id;
  await call("/lead", { id, set: { owner: "ravi k" } }, { cookie: c });
  const ravi = await person(a, "Ravi K", "caller", "1");
  assert.equal((await call("/data", null, { cookie: ravi })).body.rows.length, 1);
});

test("removing a company deletes its WhatsApp messages, and a foreign 10-digit number is not taken for an Indian one", async () => {
  const w = await connectWa();
  await w.says("Hello");
  await call("/block", { id: w.id, whole: true }, { cookie: w.cookie });
  assert.deepEqual([store.all("SELECT * FROM msgs").length, store.all("SELECT * FROM chats").length], [0, 0]);
  assert.equal(
    (await w.chat({ phone: "+65 8123 4567", template: "hello|en", values: ["a", "b"], agreed: true })).status,
    400,
  );
});

test("importing the same list again adds no second copy of a note", async () => {
  const cookie = await signIn(),
    rows = [{ company: "Acme", note: "Met at the fair" }],
    notes = async () => (await call("/data", null, { cookie })).body.rows[0].own.notes.map((n) => n.text);
  await ingest([lead("Acme")]);
  for (let i = 0; i < 2; i++) assert.equal((await call("/lead/import", { rows }, { cookie })).status, 200);
  assert.deepEqual(await notes(), ["Met at the fair"]);
  rows[0].note = "Called again";
  await call("/lead/import", { rows }, { cookie });
  assert.deepEqual((await notes()).sort(), ["Called again", "Met at the fair"]);
});

test("a local copy does not look up companies by itself", async () => {
  store.env.OFFLINE = "1";
  await ingest([lead("Acme")]);
  assert.equal(store.get("findAt"), null);
});

test("a company register brings anniversaries and new companies, a few each day, and they leave when the day has passed", async () => {
  await ingest([lead("Known Motors")]);
  const cookie = await signIn(),
    a = await admin(cookie);
  const send = (rows, kind = "register") => call("/register", { kind, rows, by: "Asha" }, { cookie });
  const rows = [
    { name: "Silver Mills Limited", born: "2002-02-10", city: "Coimbatore", capital: 9e7 },
    { name: "Known Motors Private Limited", born: "2002-02-10", city: "Chennai", capital: 9e7 },
    { name: "Uneven Limited", born: "2003-02-10", city: "Chennai", capital: 9e7 },
    { name: "Young Tech Private Limited", born: "2026-12-01", city: "Bengaluru", capital: 1e6 },
    { name: "Later Limited", born: "2002-06-10", city: "Kochi", capital: 9e7 },
    { name: "Broken", born: "soon" },
  ];
  assert.deepEqual((await send(rows)).body, { ok: true, kept: 5, added: 2 });
  const shown = async () =>
    (await call("/data", null, { cookie })).body.rows.filter((r) => r.source === "Company register");
  const [mill, young] = (await shown()).sort((x, y) => x.company.localeCompare(y.company));
  assert.equal(mill.title, "Silver Mills Limited turns 25 on 10 February 2027");
  assert.deepEqual(
    [mill.signals, mill.grade, mill.offer.occasion],
    [["Milestone"], "Warm", "Anniversary or milestone"],
  );
  assert.deepEqual(young.signals, ["New company"]);
  // The same file again adds nothing twice.
  assert.equal((await send(rows)).body.added, 0);
  assert.equal((await a("")).body.register.companies, 5);
  // Later the next anniversary comes by itself, and the one that has passed goes.
  clock = Date.parse("2027-04-20T06:00:00Z");
  await ingest([lead("Known Motors", { date: "2027-04-19T00:00:00Z" })]);
  const c2 = await signIn();
  const now = (await call("/data", null, { cookie: c2 })).body.rows.filter(
    (r) => r.source === "Company register" && r.live !== 0,
  );
  assert.ok(now.some((r) => r.title === "Later Limited turns 25 on 10 June 2027"));
  assert.ok(!now.some((r) => r.company.startsWith("Silver")));
});

test("a large register adds at most a few leads a day", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(),
    rows = Array.from({ length: 60 }, (_, i) => ({
      name: `Firm${i} Mills`,
      born: "2002-02-10",
      city: "Salem",
      capital: i,
    }));
  assert.equal((await call("/register", { kind: "register", rows }, { cookie })).body.added, 15);
  const count = () => store.all("SELECT count(*) n FROM leads")[0].n;
  clock += 36e5;
  await ingest([lead("Acme")]);
  assert.equal(count(), 16);
  clock += 864e5;
  await ingest([lead("Acme")]);
  assert.equal(count(), 31);
});

test("stock exchange news makes a lead, or joins the history of one that is there", async () => {
  await ingest([lead("Acme Limited")]);
  const cookie = await signIn(),
    row = (company) => ({
      company,
      signal: "New factory",
      title: "New plant at Hosur",
      places: ["Hosur"],
      date: "2026-12-24",
    });
  const send = () => call("/register", { kind: "exchange", rows: [row("Acme"), row("Beta Steel")] }, { cookie });
  assert.deepEqual((await send()).body, { ok: true, added: 1, existed: 1 });
  assert.deepEqual((await send()).body, { ok: true, added: 0, existed: 2 });
});

test("only the hourly update may ask for the Google Alerts, and only real ones are kept", async () => {
  const a = await admin(await signIn()),
    good = "https://www.google.com/alerts/feeds/123/456";
  assert.equal((await a("/alerts", { alerts: ["https://evil.example/alerts/feeds/1/2"] })).status, 400);
  assert.deepEqual((await a("/alerts", { alerts: [good, good] })).body.alerts, [good]);
  const ask = (key) => call("/alerts", null, { headers: { Authorization: "Bearer " + key } });
  assert.equal((await ask("x")).status, 401);
  assert.deepEqual((await ask(TEAM)).body, { alerts: [good] });
});

test("the founding year is read from a website only when it is clear", async () => {
  const { readFounded, nextBirthday } = await import("../worker/insight.js"),
    year = (text, html = "") => readFounded(html, text, "https://a.example", clock)?.year;
  assert.equal(year("Acme was founded in 1998 in Salem."), 1998);
  assert.equal(year("Established: 12 March 1987"), 1987);
  assert.equal(year("x", '{"foundingDate":"2001-04-01"}'), 2001);
  assert.equal(year("Since 1975\nTrusted"), 1975);
  for (const t of [
    "A customer since 2015",
    "founded in 1998. Our school was established in 2004",
    "founded in 2999",
    "",
  ])
    assert.equal(year(t), undefined, t);
  assert.equal(nextBirthday(2002, clock), 25);
  assert.equal(nextBirthday(2003, clock), 0);
});
