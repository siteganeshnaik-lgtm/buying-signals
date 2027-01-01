// What every page uses: talking to the server, auto logout, the stage of each company, news from colleagues, and small helpers.
// The scripts are loaded in the order of index.html and share one scope, so a name may be used in all of them.
const $ = (id) => document.getElementById(id);
// Some browsers block storage in private windows. The app then works without keeping anything.
const kept = {
  get(k, other) {
    try {
      return JSON.parse(localStorage[k] ?? "null") ?? other;
    } catch {
      return other;
    }
  },
  set(k, v) {
    try {
      localStorage[k] = JSON.stringify(v);
    } catch {}
  },
  drop(k) {
    try {
      delete localStorage[k];
    } catch {}
  },
};
let data = null,
  marks = {},
  evMarks = kept.get("eventMarks", {}),
  waiting = {},
  cat = "Hot",
  limit = 15,
  logoutAfter = 0;
const id = (r) => (r.company || r.title).toLowerCase();
const STEPS = ["Contacted", "Replied", "Meeting", "Quoted", "Won", "Lost", "Skipped"],
  ACTIVE = STEPS.slice(0, 4);
// "waiting" holds statuses the server has not received yet, by company. An older version of the app kept them as leadMarks.
const older =
  kept.get("leadMarks", null) ||
  Object.fromEntries(
    Object.entries(kept.get("marks", {}))
      .filter(([, s]) => s)
      .map(([k, s]) => [k.split("|").pop(), { s }]),
  );
waiting = {
  ...Object.fromEntries(
    Object.entries(older)
      .filter(([, m]) => m && !m.ok)
      .map(([k, m]) => [k, m.s || ""]),
  ),
  ...kept.get("waiting", {}),
};
kept.set("waiting", waiting);
kept.drop("leadMarks");
kept.drop("marks");
let lostWhy = kept.get("lostWhy", {}); // the reason that belongs to a "Lost" still waiting to be sent
/** What a stage is called on the page. The server and the sheet keep their older words. */
const stageName = (s) => ({ "": "New", Quoted: "Quote sent" })[s || ""] ?? s;
/** May this person do that? The server checks again. */
let allowedTo = new Set(),
  access = "";
const can = (right) => allowedTo.has(right);
const toSend = () => data.rows.filter((r) => id(r) in waiting);

// ---- Talking to the server
let active = true; // has a person used the page since the last call? Only that keeps someone signed in.
async function api(path, body) {
  const headers = {};
  if (typeof me === "string" && me) headers["X-Name"] = encodeURIComponent(me);
  if (active) headers["X-Active"] = "1";
  if (body) headers["Content-Type"] = "application/json";
  active = false;
  lastCall = headers["X-Active"] ? Date.now() : lastCall;
  const res = await fetch("/api" + path, {
    method: body ? "POST" : "GET",
    headers,
    cache: "no-store",
    body: body && JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({ error: "The server could not be reached. Try again in a minute." }));
  if (res.ok) return answer;
  if (res.status === 401 && data && !["/admin/unlock"].includes(path)) signedOut(answer.error);
  throw Object.assign(Error(answer.error), { status: res.status, admin: answer.admin, answer });
}
// The password never leaves this computer: only a value worked out from it does.
async function proof(pw) {
  const text = (s) => new TextEncoder().encode(s),
    raw = await crypto.subtle.importKey("raw", text(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: text("buying-signals/v2"), iterations: 600000 },
    raw,
    256,
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
let leaving = false;
function signedOut(why) {
  if (leaving) return;
  leaving = true;
  try {
    sessionStorage.said = why || "";
  } catch {}
  // On a shared computer nothing should stay behind, except notes that the server has not received yet.
  if (typeof unsent !== "undefined" && !unsent.size) for (const k of ["team", "eventMarks", "unsent"]) kept.drop(k);
  location.reload(); // clears everything the page holds in memory
}

// ---- Auto logout. The server decides, so all tabs agree. This part only reports use and warns in time.
let lastCall = Date.now(),
  lastUse = Date.now(),
  asking = false;
for (const e of ["pointerdown", "keydown", "wheel", "touchstart"])
  addEventListener(
    e,
    () => {
      active = true;
      lastUse = Date.now();
      if (data && !$("idle").hidden) $("idle").hidden = true;
      if (data && Date.now() - lastCall > Math.min(5 * 60e3, ((logoutAfter || 300) * 60e3) / 10)) {
        lastCall = Date.now();
        api("/touch", {}).catch(() => {});
      }
    },
    { passive: true },
  );
async function checkIdle() {
  if (!data || !logoutAfter || asking || Date.now() - lastUse < logoutAfter * 60e3 - 65e3) return;
  asking = true;
  try {
    // another tab may have been in use
    const m = await api("/me"),
      left = logoutAfter * 60e3 - m.idle;
    logoutAfter = m.logout;
    if (left < 65e3) {
      $("idle").firstChild.textContent = "You will be signed out in about a minute because the app is not being used.";
      $("idle").hidden = false;
    } else {
      lastUse = Date.now() - m.idle;
      $("idle").hidden = true;
    }
  } catch {}
  asking = false;
}
setInterval(checkIdle, 15e3);
addEventListener("visibilitychange", () => {
  if (!document.hidden) checkIdle();
});

// ---- Status of each company
function settle() {
  marks = {};
  for (const r of data.rows) marks[id(r)] = waiting[id(r)] ?? r.status;
}
// One after the other for each company, so that two quick changes are not taken for a colleague's.
const sending = new Map();
function push(r) {
  const go = (sending.get(r.id) || Promise.resolve()).then(() => send(r));
  sending.set(r.id, go);
  return go;
}
async function send(r) {
  const s = waiting[id(r)];
  if (s === undefined) return null;
  try {
    const a = await api("/status", {
      id: r.id,
      status: s,
      was: r.status || "",
      ...(s === "Lost" && { reason: lostWhy[id(r)] || "No reason given" }),
    });
    if (waiting[id(r)] === s) delete waiting[id(r)];
    r.status = a.status;
    r.follow = a.follow;
    kept.set("waiting", waiting);
    return a;
  } catch (e) {
    if (e.status === 404 || e.status === 400 || e.status === 403) {
      delete waiting[id(r)];
      kept.set("waiting", waiting);
    }
    return null;
  }
}
async function mark(r, s, undo, reason) {
  if (reason) {
    lostWhy[id(r)] = reason;
    kept.set("lostWhy", lostWhy);
  }
  const before = marks[id(r)],
    focus = document.activeElement?.closest("#list") && id(r);
  waiting[id(r)] = s;
  kept.set("waiting", waiting);
  settle();
  draw();
  drawReport();
  if (focus && document.activeElement === document.body)
    (
      [...$("list").querySelectorAll("details")]
        .find((d) => d.dataset.id === focus)
        ?.closest("li")
        .querySelector("select") || $("list").querySelector("select")
    )?.focus();
  const name = r.company || "This lead",
    text = undo ? `${name} is back to ${stageName(s)}.` : `${name}: ${stageName(s)}.`;
  const tell = (more) =>
    tellAll(
      text + more,
      undo ? null : () => mark(r, before, true),
      undo || !r.id
        ? null
        : {
            text:
              ["Quoted", "Won"].includes(s) && !r.own?.value
                ? "Add order value"
                : ACTIVE.includes(s) && !(r.own?.name || r.sheet?.phone)
                  ? "Add contact"
                  : "Show this lead",
            act: () => openLead(r, ["Quoted", "Won"].includes(s) ? "value" : "name"),
          },
    );
  tell(" Saving…");
  const a = await push(r);
  if (a?.conflict) {
    settle();
    draw();
    drawReport();
    return tellAll(`${name}: a colleague already changed this to ${stageName(a.status)}, so that was kept.`, null, {
      text: `Change to ${stageName(s)}`,
      act: () => mark(r, s),
    });
  }
  if (marks[id(r)] !== s) return;
  // The server gives a lead without an owner to the person who moved it.
  if (a && ACTIVE.includes(s) && me && !r.own?.owner) (r.own ||= {}).owner = me;
  if (a && s === "Lost") look();
  settle();
  draw();
  drawReport();
  tell(
    !a
      ? " Saved on this computer. It will be sent when the server can be reached."
      : " Saved." + (ACTIVE.includes(s) && a.follow ? ` Follow up on ${short(day(a.follow))}.` : ""),
  );
}
async function resend() {
  const left = toSend();
  if (!left.length) return;
  for (const r of left) await push(r);
  settle();
  draw();
  drawReport();
}
// What colleagues change shows up by itself. The server is asked every 15 seconds while the page is in view.
let stale = false,
  looking = false;
async function look() {
  if (!data || document.hidden || looking) return;
  looking = true;
  try {
    const c = await api("/changes?since=" + data.at),
      have = new Map(data.rows.map((r) => [r.id, r]));
    data.at = c.at;
    if (c.access !== access) {
      await regain();
      looking = false;
      return;
    }
    if (c.gone?.length) {
      const out = new Set(c.gone);
      data.rows = data.rows.filter((r) => !out.has(r.id));
      stale = true;
    }
    for (const n of c.rows) {
      const r = have.get(n.id);
      if (!r) {
        data.rows.push(n);
        stale = true;
        continue;
      }
      if (JSON.stringify(r) === JSON.stringify(n)) continue;
      for (const k of Object.keys(r)) if (!(k in n)) delete r[k];
      Object.assign(r, n);
      stale = true; // the same object, because an open form may be using it
    }
    if (c.updated !== data.updated || c.total !== data.rows.length) {
      await load();
      stale = true;
    }
    if (c.wa !== !!data.wa && can("chat") && can("contacts")) {
      await load();
      showRights();
      stale = true;
    }
    if (c.chats?.length) newChats(c.chats);
    if (c.team !== teamAt) {
      teamAt = c.team;
      sync();
    }
  } catch {}
  looking = false;
}
// Drawn only while nobody is tapping or typing, so that nothing moves under a finger.
setInterval(() => {
  if (!stale || typing() || Date.now() - lastUse < (document.activeElement?.tagName === "SELECT" ? 20e3 : 2500)) return;
  stale = false;
  settle();
  draw();
  drawReport();
}, 1000);
setInterval(look, 15e3);
addEventListener("visibilitychange", () => {
  if (!document.hidden) look();
});
let teamAt = 0;
async function load() {
  const d = await api("/data");
  if (!d.updated) throw Error("The first update is still running. Try again in a few minutes.");
  data = d;
  access = d.access;
  settle();
}
/** The admin changed what this person may do: take the new rights and draw everything again. */
async function regain() {
  signedAs(await api("/me"));
  await load();
  showRights();
  draw();
  drawEvents(true);
  drawReport(true);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

function link(text, url) {
  const a = el("a", "", text);
  if (url.startsWith("https://")) a.href = url;
  a.target = "_blank";
  a.rel = "noreferrer";
  return a;
}
const search = (words) => "https://www.google.com/search?q=" + encodeURIComponent(words);
// Dates are asked for thousands of times in one drawing, so each is worked out once. Nobody changes the date they are given: add() makes a new one.
const days = new Map(),
  day = (s) => {
    let d = days.get(s);
    if (!d) days.set(s, (d = new Date(s + "T00:00:00")));
    return d;
  };
const today = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};
const past = (e) =>
  e.end ? day(e.end) < today() : !!e.start && new Date(+e.start.slice(0, 4), +e.start.slice(5, 7), 1) <= today();
const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }),
  short = (d) => dayMonth.format(d);
