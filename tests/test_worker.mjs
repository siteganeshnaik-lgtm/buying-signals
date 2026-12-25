// Runs the app's server (worker/index.js) in Node with a stand-in for Cloudflare, so that time and other sites can be faked.
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
registerHooks({resolve: (s, c, next) => s === "cloudflare:workers" ? {url: "data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env}}", shortCircuit: true} : next(s, c)});
const { Store } = await import("../worker/index.js");
const { createHash, createHmac } = await import("node:crypto");
const sha = s => createHash("sha256").update(s).digest("hex"), TEAM = "a".repeat(64), ADMIN = "b".repeat(64), O = "https://app.example";

let store, clock, calls, answer, alarm, jobs;
Date.now = () => clock;
beforeEach(() => {
  const db = new DatabaseSync(":memory:"); clock = Date.parse("2026-12-25T06:00:00Z"); calls = []; alarm = null; jobs = [];
  answer = () => Response.json({ok: true});
  globalThis.fetch = async (url, o) => { calls.push({url: String(url), body: JSON.parse(o.body), headers: o.headers}); return answer(String(url)) };
  const sql = {exec(q, ...a) { if (!a.length && q.includes("CREATE")) { db.exec(q); return {toArray: () => []} } const rows = db.prepare(q).all(...a); return {toArray: () => rows} }};
  store = new Store({storage: {sql, transactionSync: f => f(), setAlarm: async t => { alarm = t }}, waitUntil: p => jobs.push(p)}, {TEAM_HASH: sha(TEAM), INGEST_KEY: "ingest"});
});
const call = async (path, body, o = {}) => {
  const r = await store.fetch(new Request(O + "/api" + path, {method: o.method || (body ? "POST" : "GET"), body: body && JSON.stringify(body), headers: {Origin: O, ...(o.cookie && {Cookie: o.cookie}), ...o.headers}}));
  await Promise.all(jobs.splice(0)); const text = await r.text(); let j; try { j = JSON.parse(text) } catch { j = text }
  return {status: r.status, body: j, cookie: r.headers.get("Set-Cookie")?.split(";")[0]};
};
const lead = (company, more = {}) => ({company, title: company + " opens an office in Chennai", signals: ["New office"], priority: "A", score: 90, date: "2026-12-24T00:00:00Z", places: ["Chennai"], why: "New office", url: "https://news.example/1", ...more});
const SHEET = {open: "https://docs.google.com/x", post: "https://script.google.com/macros/s/x/exec"};
const ingest = (rows, more = {}) => call("/ingest", {updated: new Date(clock).toISOString(), rows, sheet: SHEET, ...more}, {headers: {Authorization: "Bearer ingest"}});
const signIn = async (proof = TEAM) => (await call("/login", {proof})).cookie;
const admin = async cookie => { await call("/admin/setup", {proof: ADMIN}, {cookie}); return (p, b) => call("/admin" + p, b, {cookie}) };

test("only the right password signs in, and guessing is stopped", async () => {
  assert.equal((await call("/data")).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await call("/login", {proof: "x"})).status, 401);
  assert.equal((await call("/login", {proof: TEAM})).status, 429);
  clock += 16 * 60e3; assert.equal((await call("/login", {proof: TEAM})).status, 200);
  assert.equal((await call("/login", {proof: TEAM}, {headers: {Origin: "https://evil.example"}})).status, 403);
});

test("auto logout counts real use only, and follows the admin's setting", async () => {
  const cookie = await signIn(), a = await admin(cookie);
  assert.equal((await a("/settings", {logout: 15})).status, 200); assert.equal((await a("/settings", {logout: 7})).status, 400);
  await call("/touch", {}, {cookie, headers: {"X-Active": "1"}});
  clock += 10 * 60e3; assert.equal((await call("/me", null, {cookie})).body.idle, 10 * 60e3);   // a background call
  clock += 6 * 60e3; assert.equal((await call("/me", null, {cookie})).status, 401);
  const c2 = await signIn(ADMIN); for (let i = 0; i < 5; i++) { clock += 14 * 60e3; assert.equal((await call("/touch", {}, {cookie: c2, headers: {"X-Active": "1"}})).status, 200) }
  assert.equal((await call("/admin/settings", {logout: 0}, {cookie: c2})).status, 200);
  clock += 100 * 864e5; assert.equal((await call("/me", null, {cookie: c2})).status, 200);
});

test("changing the app password signs everyone out", async () => {
  const cookie = await signIn(); store.env.TEAM_HASH = sha("c".repeat(64)); assert.equal((await call("/me", null, {cookie})).status, 401);
});

test("settings need the admin password, which can be set only once and reset from GitHub", async () => {
  const cookie = await signIn(), staff = await signIn(); await admin(cookie);
  assert.equal((await call("/admin", null, {cookie: staff})).status, 403);
  assert.equal((await call("/admin/setup", {proof: "d".repeat(64)}, {cookie: staff})).status, 409);
  assert.equal((await call("/admin/unlock", {proof: TEAM}, {cookie: staff})).status, 401);
  assert.equal((await call("/admin/unlock", {proof: ADMIN}, {cookie: staff})).status, 200);
  assert.equal((await call("/ingest", {reset_admin: true}, {headers: {Authorization: "Bearer wrong"}})).status, 401);
  await call("/ingest", {reset_admin: true}, {headers: {Authorization: "Bearer ingest"}});
  assert.equal((await call("/admin", null, {cookie})).status, 403); assert.equal((await call("/me", null, {cookie})).body.adminSet, false);
});

test("statuses from the app and the sheet: the newer one wins, and nothing is lost while the sheet is away", async () => {
  await ingest([lead("Acme", {sheet: {status: "New", phone: "1"}}), lead("Beta", {sheet: {status: "Skip"}})]);
  const cookie = await signIn(), rows = async () => Object.fromEntries((await call("/data", null, {cookie})).body.rows.map(r => [r.company, r]));
  let r = await rows(); assert.equal(r.Acme.status, ""); assert.equal(r.Beta.status, "Skipped"); assert.equal(JSON.stringify(r).includes("macros"), false);
  answer = () => Response.json({ok: true, follow: "2026-12-30"}); clock += 60e3;
  const m = await call("/status", {id: r.Acme.id, status: "Contacted"}, {cookie}); assert.deepEqual([m.body.sheet, m.body.follow], [true, "2026-12-30"]);
  assert.deepEqual(calls.at(-1).body, {status: {company: "Acme", status: "Contacted"}});
  clock += HOUR; await ingest([lead("Acme", {sheet: {status: "Quoted"}}), lead("Beta", {sheet: {status: "New"}})]);
  r = await rows(); assert.equal(r.Acme.status, "Quoted"); assert.equal(r.Beta.status, "");
  answer = () => { throw Error("down") }; assert.equal((await call("/status", {id: r.Acme.id, status: "Won"}, {cookie})).body.sheet, false);
  clock += HOUR; await ingest([lead("Acme", {sheet: {status: "Quoted"}})]); assert.equal((await rows()).Acme.status, "Won");
  answer = () => Response.json({ok: true}); clock += HOUR; await ingest([lead("Acme", {sheet: {status: "Quoted"}})]);   // sent again now
  clock += HOUR; await ingest([lead("Acme")], {sheet: undefined}); r = await rows(); assert.equal(r.Acme.status, "Won"); assert.equal(r.Beta, undefined);
  assert.equal((await call("/data", null, {cookie})).body.sheetMissed, true);
});
const HOUR = 3600e3;

test("the API needs a key, hides contact details unless allowed, and changes a status only with permission", async () => {
  await ingest([lead("Acme", {sheet: {status: "New", phone: "98", line: "Hi"}}), lead("=Beta", {priority: "B"})]);
  const a = await admin(await signIn()), k1 = (await a("/keys/add", {name: "Read"})).body.key, k2 = (await a("/keys/add", {name: "All", private: true, write: true})).body.key;
  const v1 = (p, key, o) => call("/v1" + p, o?.body, {...o, headers: {"X-API-Key": key}});
  assert.equal((await v1("/leads", "bsk_no")).status, 401); assert.equal((await call("/v1/leads", null, {cookie: await signIn()})).status, 401);
  let r = (await v1("/leads?priority=a", k1)).body; assert.equal(r.total, 1); assert.equal("phone" in r.data[0], false); const id = r.data[0].id;
  assert.equal((await v1("/leads?priority=a", k2)).body.data[0].phone, "98");
  assert.equal((await v1("/people", k1)).status, 403); assert.equal((await v1("/leads/" + id, k1, {method: "PATCH", body: {status: "Won"}})).status, 403);
  assert.equal((await v1("/leads/" + id, k2, {method: "PATCH", body: {status: "Won"}})).body.status, "Won");
  assert.match((await v1("/leads?format=csv", k1)).body, /"'=Beta"/);
  const t = new Date(clock + 1).toISOString(); clock += 5000; await v1("/leads/" + id, k2, {method: "PATCH", body: {status: "Lost"}});
  assert.equal((await v1("/leads?updated_since=" + t, k1)).body.total, 1);
  assert.equal(JSON.stringify((await a("")).body).includes(k1), false);
  const keyId = (await a("")).body.keys[0].id; await a("/keys/remove", {id: keyId}); assert.equal((await v1("/leads", k1)).status, 401);
  let last; for (let i = 0; i < 125; i++) last = await v1("/me", k2); assert.equal(last.status, 429);
});

test("webhooks: new companies and changes are sent, signed and retried", async () => {
  await ingest([lead("Acme")]);
  const cookie = await signIn(), a = await admin(cookie);
  for (const url of ["http://x.example/", "https://127.0.0.1/", "https://localhost/", O + "/api/x", "nonsense"]) assert.equal((await a("/hooks/add", {name: "x", url, events: ["lead.created"]})).status, 400, url);
  const {body: h} = await a("/hooks/add", {name: "CRM", url: "https://crm.example/in", auth: "Token 1", events: ["lead.created", "lead.status_changed", "person.saved"]});
  assert.equal(JSON.stringify((await a("")).body).includes(h.secret), false);
  await call("/team", {people: [{key: "p", name: "Ravi", at: 1}]}, {cookie}); assert.equal(alarm, null);   // no contact details allowed
  calls = []; await ingest([lead("Acme"), lead("New Co", {sheet: {status: "New", phone: "98"}})]); assert.ok(alarm);
  clock += 1000; answer = () => new Response("", {status: 500}); await store.alarm();
  assert.equal(calls.length, 1); assert.equal(calls[0].body.event, "lead.created"); assert.equal(calls[0].body.company, "New Co"); assert.equal("phone" in calls[0].body, false);
  assert.equal(calls[0].headers.Authorization, "Token 1"); assert.equal(calls[0].headers["X-Signature"], "sha256=" + createHmac("sha256", h.secret).update(JSON.stringify(calls[0].body)).digest("hex"));
  assert.equal(alarm, clock + 60e3); await store.alarm(); assert.equal(calls.length, 1);
  clock += 61e3; answer = () => Response.json({ok: true}); await store.alarm(); assert.equal(calls.length, 2);
  assert.equal((await a("")).body.hooks[0].waiting, 0);
  answer = () => new Response("", {status: 500}); await a("/hooks/sendall", {id: h.hooks[0].id});
  for (let i = 0; i < 8; i++) { clock += 13 * HOUR; await store.alarm() }
  const {body: later} = await call("/admin", null, {cookie: await signIn(ADMIN)}); assert.deepEqual([later.hooks[0].failed, later.hooks[0].waiting], [2, 0]);
});

test("team notes: the newer copy wins and everyone gets it", async () => {
  const cookie = await signIn(); await call("/team", {members: [{key: "a", name: "A", role: "Staff", at: 10}]}, {cookie});
  const r = await call("/team", {members: [{key: "a", name: "A", role: "Old", at: 5}, {key: 5, at: 1}, null]}, {cookie: await signIn()});
  assert.deepEqual(r.body.team.members, [{name: "A", role: "Staff", at: 10, key: "a"}]);
});

test("a company goes to GiftFlow once, with a phone number, and problems are shown", async () => {
  await ingest([lead("Acme")]); const cookie = await signIn(), a = await admin(cookie), id = (await call("/data", null, {cookie})).body.rows[0].id;
  const send = b => call("/handover", {kind: "lead", id, name: "Ravi", phone: "098765 43210", company: "Acme", ...b}, {cookie});
  assert.equal((await send()).status, 409); assert.equal((await call("/data", null, {cookie})).body.giftflow, null);
  assert.equal((await a("/giftflow", {url: "http://x.example/a"})).status, 400);
  const {body} = await a("/giftflow", {url: "https://crm.example/in/leads/SECRET/website"}); assert.equal(body.giftflow, "crm.example"); assert.equal(JSON.stringify(body).includes("SECRET"), false);
  assert.equal((await send({phone: "123"})).status, 400); assert.equal((await send({id: "nope"})).status, 404);
  answer = () => Response.json({error: "Phone is missing"}, {status: 400}); assert.match((await send()).body.error, /Phone is missing/);
  answer = () => new Response("<html>", {status: 200}); assert.equal((await send()).status, 502);
  answer = () => Response.json({ok: true}); calls = []; assert.equal((await send()).status, 200);
  assert.equal(calls[0].url, "https://crm.example/in/leads/SECRET/buying-signals"); assert.equal(calls[0].body.phone, "919876543210"); assert.equal(calls[0].body.name, "Ravi");
  assert.equal((await send()).status, 409); assert.ok((await call("/data", null, {cookie})).body.giftflow["lead|" + id]);
});

test("the AI helper gets facts but no contact details, and says when it cannot help", async () => {
  await ingest([lead("Acme", {sector: "Real estate", ask: "marketing head", sheet: {status: "New", phone: "98111", email: "a@b.in", notes: "secret"}})]);
  const cookie = await signIn(), id = (await call("/data", null, {cookie})).body.rows[0].id, write = b => call("/write", {id, kind: "email", language: "Tamil", ...b}, {cookie});
  assert.equal((await write()).status, 503); const asked = []; let tries = 0;
  store.env.AI = {run: async (m, o) => { if (!tries++) throw Error("busy"); asked.push(JSON.stringify(o)); return {choices: [{message: {content: "**Hello** [name]"}}]} }};
  assert.equal((await write()).body.text, "Hello [name]"); assert.match(asked[0], /Acme/); assert.doesNotMatch(asked[0], /98111|a@b\.in|secret/);
  assert.equal((await write({kind: "constructor"})).status, 400); assert.equal((await write({id: "x"})).status, 404);
  assert.equal((await call("/ask", {question: "Which real estate companies?"}, {cookie})).status, 200); assert.match(asked[1], /Real estate: 1, 0, 0, 0/); assert.doesNotMatch(asked[1], /98111|secret/);
  store.env.AI.run = async () => { throw Error("4006: you have used up your daily free allocation of 10,000 neurons") }; assert.match((await write()).body.error, /allowance/);
});

test("news about a company adds up over time, and reach is counted by type and place", async () => {
  await ingest([lead("Acme", {sector: "Technology"})]); clock += 5 * HOUR; await ingest([lead("Acme", {sector: "Technology", signals: ["Funding"]}), lead("Beta", {sector: "Technology"})]);
  const cookie = await signIn(); let d = (await call("/data", null, {cookie})).body; const acme = d.rows.find(r => r.company === "Acme");
  assert.deepEqual(acme.history.map(h => h.signal).sort(), ["Funding", "New office"]); await call("/status", {id: acme.id, status: "Won"}, {cookie}); d = (await call("/data", null, {cookie})).body;
  assert.deepEqual(d.market, [{sector: "Technology", place: "Chennai", found: 2, contacted: 1, talking: 0, won: 1}]);
});

test("a company keeps its status and contact when the news writes its name differently", async () => {
  const cookie = await signIn(), rows = async () => (await call("/data", null, {cookie})).body.rows;
  await ingest([lead("Norton", {sheet: {status: "New", phone: "9811111111"}})]); const [a] = await rows();
  await call("/status", {id: a.id, status: "Quoted"}, {cookie});
  clock += 36e5; await ingest([lead("Norton Motorcycles", {sheet: {status: "New", phone: ""}})]);
  let list = await rows(); assert.equal(list.length, 1); assert.deepEqual([list[0].id, list[0].company, list[0].status, list[0].sheet.phone], [a.id, "Norton Motorcycles", "Quoted", "9811111111"]);
  assert.deepEqual(calls.at(-1).body, {status: {company: "Norton Motorcycles", status: "Quoted"}});
  clock += 36e5; await ingest([lead("Norton Motorcycles", {sheet: {status: "Won", phone: ""}})]);
  list = await rows(); assert.deepEqual([list.length, list[0].status, list[0].sheet.phone], [1, "Won", "9811111111"]);
  clock += 36e5; await ingest([lead("Acme")]); assert.deepEqual((await rows()).map(r => r.company).sort(), ["Acme", "Norton Motorcycles"]);   // a customer stays in the list
});

test("a follow-up date chosen in the app stands until the sheet's date changes", async () => {
  const cookie = await signIn(), one = async () => (await call("/data", null, {cookie})).body.rows[0], run = follow => { clock += 36e5; return ingest([lead("Acme", {sheet: {status: "Contacted", follow}})]) };
  await run("2026-12-20"); const {id} = await one();
  assert.equal((await call("/follow", {id, follow: "2027-01-05"}, {cookie})).status, 200); assert.equal((await call("/follow", {id, follow: "soon"}, {cookie})).status, 400);
  await run("2026-12-20"); await run("2026-12-20"); assert.equal((await one()).follow, "2027-01-05");
  answer = () => Response.json({ok: true, follow: "2026-12-20"}); await call("/status", {id, status: "Replied"}, {cookie}); assert.equal((await one()).follow, "2027-01-05");
  await run("2027-02-01"); assert.equal((await one()).follow, "2027-02-01");
  await call("/follow", {id, follow: ""}, {cookie}); await run("2027-02-01"); assert.equal((await one()).follow, "");
});

test("phone numbers with a plus sign stay as they are in a spreadsheet, and formulas do not run", async () => {
  const cookie = await signIn(), a = await admin(cookie), {key} = (await a("/keys/add", {name: "CRM", private: true})).body;
  await ingest([lead("Acme", {title: "=1+1", sheet: {status: "New", phone: "+91 98111 11111"}})]);
  const csv = (await call("/v1/leads?format=csv", null, {headers: {"X-API-Key": key}})).body; assert.match(csv, /"\+91 98111 11111"/); assert.match(csv, /"'=1\+1"/);
});

test("the team can add a lead, its contact, value and notes, and no update removes them", async () => {
  let cookie = await signIn(); const rows = async () => (await call("/data", null, {cookie})).body.rows;
  await ingest([lead("Acme")]);
  const made = (await call("/lead/add", {company: "Kaveri Mills", city: "Coimbatore", name: "Ravi", phone: "98", note: "Met through a friend", by: "Priya"}, {cookie})).body;
  assert.deepEqual([made.existed, made.row.own.name, made.row.sheet.phone, made.row.own.notes[0].by], [false, "Ravi", "98", "Priya"]);
  assert.equal((await call("/lead/add", {company: "Acme Ltd", name: "Zoya"}, {cookie})).body.existed, true);
  const {id} = made.row; assert.equal((await call("/status", {id, status: "Quoted"}, {cookie})).body.sheet, null);
  assert.equal((await call("/lead", {id, set: {value: 1200000, owner: "Priya"}}, {cookie})).body.own.value, 1200000);
  assert.equal((await call("/lead", {id, set: {value: -5}}, {cookie})).status, 400); assert.equal((await call("/lead", {id, set: {linkedin: "javascript:1"}}, {cookie})).status, 400);
  clock += 200 * 864e5; cookie = await signIn(); const a = await admin(cookie); await ingest([lead("Bolt")]);
  const all = await rows(), one = all.find(r => r.id === id); assert.deepEqual(all.map(r => r.company).sort(), ["Acme", "Bolt", "Kaveri Mills"]); assert.equal(one.status, "Quoted");
  await ingest([lead("Kaveri Mills", {sheet: {status: "New", follow: ""}})]); assert.equal((await rows()).find(r => r.id === id).status, "Quoted");   // now in the news as well
  assert.deepEqual(calls.at(-1).body, {status: {company: "Kaveri Mills", status: "Quoted"}});
  const {key} = (await a("/keys/add", {name: "CRM", private: true})).body, sent = (await call("/v1/leads/" + id, null, {headers: {"X-API-Key": key}})).body;
  assert.deepEqual([sent.contact_name, sent.owner, sent.order_value, sent.team_notes], ["Ravi", "Priya", 1200000, "2026-12-25 Priya: Met through a friend"]);
  const at = one.own.notes[0].at; assert.equal((await call("/lead", {id, drop: at}, {cookie})).body.own.notes.length, 0);
});

test("winning a client clears the old follow-up, so the next date is for a repeat order", async () => {
  const cookie = await signIn(), one = async () => (await call("/data", null, {cookie})).body.rows[0], run = (status, follow) => { clock += 36e5; return ingest([lead("Acme", {sheet: {status, follow}})]) };
  await run("Quoted", "2026-12-20"); const {id} = await one(); answer = () => Response.json({ok: true, follow: "2026-12-20"});
  await call("/status", {id, status: "Won"}, {cookie}); assert.equal((await one()).follow, ""); await run("Won", "2026-12-20"); assert.equal((await one()).follow, "");
  await call("/follow", {id, follow: "2027-03-01"}, {cookie}); await run("Won", "2026-12-20"); assert.equal((await one()).follow, "2027-03-01");
  const a = await admin(cookie); assert.equal((await a("/goal", {clients: 4, value: 500000})).status, 200); assert.deepEqual((await call("/data", null, {cookie})).body.goal, {clients: 4, value: 500000});
});

test("the AI sorts companies of unknown type once, and an extra AI service helps when the free allowance is used up", async () => {
  const seen = []; store.env.AI = {run: async (m, o) => { seen.push([m, o]); return {choices: [{message: {content: "1: Technology\n2: Not sure"}}]} }};
  const send = () => ingest([lead("Vertage", {sector: "Other companies"}), lead("Zed", {sector: "Other companies"})]);
  await send(); clock += 36e5; await send(); assert.equal(seen.length, 1); assert.match(seen[0][0], /gpt-oss-120b/);
  const cookie = await signIn(), a = await admin(cookie), {rows} = (await call("/data", null, {cookie})).body; assert.deepEqual(rows.map(r => r.sector).sort(), ["Other companies", "Technology"]);
  answer = () => new Response("no", {status: 401}); assert.equal((await a("/ai", {provider: "groq", key: "gsk_wrong_key_1"})).status, 400);
  answer = u => u.includes("groq") ? Response.json({choices: [{message: {content: "From Groq"}}]}) : Response.json({ok: true});
  const s = (await a("/ai", {provider: "groq", key: "gsk_right_key_1"})).body; assert.equal(s.extraAI, "Groq"); assert.doesNotMatch(JSON.stringify(s), /gsk_right/);
  store.env.AI.run = async () => { throw Error("4006: daily free allocation") }; assert.equal((await call("/write", {id: rows[0].id, kind: "followup", language: "English"}, {cookie})).body.text, "From Groq");
});
