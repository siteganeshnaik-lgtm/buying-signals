// The page's own code: signing in, Leads, Events and Report. Team notes are in team.js and Settings in settings.js.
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
const ORDER = [
  "New office",
  "New factory",
  "Hiring 100+",
  "New HR leader",
  "New hospital",
  "New school",
  "New college",
  "Real estate launch",
  "New hotel",
  "New showroom",
  "Medical device launch",
  "Product launch",
  "Big order win",
  "Merger",
  "Award win",
  "Funding",
  "Milestone",
  "Hiring",
];
const title = (s) => ({ Hiring: "Other hiring", Milestone: "Anniversary or milestone" })[s] || s;
// The kinds of news in a few groups, so the choice stays short.
const GROUPS = {
  Openings: ["New office", "New factory", "New hospital", "New school", "New college", "New hotel", "New showroom"],
  Launches: ["Real estate launch", "Medical device launch", "Product launch"],
  Hiring: ["Hiring 100+", "New HR leader", "Hiring"],
};
const groupOf = (s) => Object.keys(GROUPS).find((g) => GROUPS[g].includes(s)) || "Company news";
const inCat = (r, c) =>
  c === "all" ||
  (["Hot", "Warm", "Cold"].includes(c)
    ? r.grade === c && r.signals.length > 0
    : c.startsWith("group ")
      ? r.signals.some((s) => groupOf(s) === c.slice(6))
      : r.signals.includes(c));
// Earlier kinds of news about a company. A bigger or smaller hiring wave is still the same kind.
const kindOf = (s) => s.replace(/ 100\+$/, "");
const earlier = (r) =>
  (r.history || []).filter(
    (h, i, all) =>
      !r.signals.some((s) => kindOf(s) === kindOf(h.signal)) &&
      all.findIndex((o) => kindOf(o.signal) === kindOf(h.signal)) === i,
  );
const isDue = (r) =>
  (!["Lost", "Skipped"].includes(marks[id(r)]) && !!r.follow && r.follow <= iso(today())) || isLow(r);
// In progress, but nobody owns it or nothing is planned next.
const isLoose = (r) => ACTIVE.includes(marks[id(r)]) && (!r.own?.owner || !r.follow);
// Company sizes, for the filter.
const SIZES = [
  ["s", "Up to 50 employees", 0, 50],
  ["m", "51 to 200 employees", 51, 200],
  ["l", "201 to 1,000 employees", 201, 1000],
  ["x", "Over 1,000 employees", 1001, Infinity],
];
const sizeOf = (r) => (r.staff?.count ? SIZES.find((s) => r.staff.count >= s[2] && r.staff.count <= s[3])[0] : "none");
// A client whose kits we store is running out.
const isLow = (r) =>
  marks[id(r)] === "Won" && Number.isFinite(r.own?.stock) && Number.isFinite(r.own?.low) && r.own.stock <= r.own.low;
// Money the Indian way: 1200000 is ₹12 lakh. People may type 12L, 1.5 cr or 12,00,000.
const rupees = (n) =>
  n >= 1e7
    ? `₹${+(n / 1e7).toFixed(2)} crore`
    : n >= 1e5
      ? `₹${+(n / 1e5).toFixed(2)} lakh`
      : "₹" + Math.round(n).toLocaleString("en-IN");
function amount(s) {
  const m = /^(?:₹|rs\.?|inr)?\s*([\d,]*\.?\d+)\s*(k|l|lac|lacs|lakh|lakhs|cr|crore|crores)?\s*(?:\/-)?\s*$/i.exec(
    s.trim(),
  );
  if (!s.trim()) return null;
  if (!m) return NaN;
  const unit = (m[2] || "").toLowerCase();
  return Math.round(
    +m[1].replace(/,/g, "") * (unit === "k" ? 1e3 : unit.startsWith("l") ? 1e5 : unit.startsWith("c") ? 1e7 : 1),
  );
}
// The number for tel: and wa.me links. Ten digits is an Indian number without its country code, unless a + stands in front.
const dial = (p) => {
  const d = (p || "").replace(/\D/g, "").replace(/^0+/, "");
  return d.length === 10 && /^\s*(\+|00)/.test(p) ? d : d.length === 10 ? "91" + d : d.length > 10 ? d : "";
};
let only = null; // a set of companies chosen on the Today page: {label, ids}
// Everything the search, type, place and status filters allow, before a category is chosen.
function matching() {
  const q = $("q").value.trim().toLowerCase(),
    st = $("st").value,
    place = $("place").value;
  return data.rows.filter((r) => {
    const m = marks[id(r)];
    return (
      [r.company, r.title, r.own?.name, r.sheet?.phone, r.sheet?.email, r.own?.site]
        .join(" ")
        .toLowerCase()
        .includes(q) &&
      (!only || only.ids.has(id(r))) &&
      (!$("sector").value || r.sector === $("sector").value) &&
      (!place || (r.places || []).includes(place)) &&
      (!$("own").value || ($("own").value === "-" ? !r.own?.owner : r.own?.owner === $("own").value)) &&
      (!$("size").value || sizeOf(r) === $("size").value) &&
      (!$("occ").value || r.offer?.occasion === $("occ").value) &&
      (!$("fest").value || fitsFestival(r, $("fest").value)) &&
      (!st ||
        (st === "open"
          ? !m
          : st === "due"
            ? isDue(r)
            : st === "done"
              ? [...ACTIVE, "Won", "Lost"].includes(m)
              : st === "active"
                ? ACTIVE.includes(m)
                : st === "closed"
                  ? ["Won", "Lost"].includes(m)
                  : m === st))
    );
  });
}
function shown() {
  const rows = matching().filter((r) => inCat(r, cat));
  return $("sort").value === "new" ? rows.sort((a, b) => (b.date || "").localeCompare(a.date || "")) : strongest(rows);
}
// Sending a company or a person met to GiftFlow, the CRM. A person checks the details first, because GiftFlow needs a phone number.
function giftflow(kind, key, start) {
  const box = el("div", "", ""),
    sent = data.giftflow?.[kind + "|" + key];
  if (!can("crm") || !can("contacts")) return box;
  if (!data.giftflow) {
    if (kind === "lead")
      box.append(
        button("Add to CRM", () =>
          tellAll("GiftFlow is not connected yet. The admin can connect it in Settings, under Connections.", null, {
            text: "Open Settings",
            act: () => {
              setTab = "Connections";
              show("settings");
            },
          }),
        ),
      );
    return box;
  }
  if (sent) {
    box.append(el("p", "soft tag", `In GiftFlow since ${short(new Date(sent))}.`));
    return box;
  }
  const b = button("Add to CRM", () => {
    const form = el("form", "grid", ""),
      at = {},
      said = el("p", "wide", "");
    for (const [k, label, type] of [
      ["name", "Contact name", "text"],
      ["phone", "Phone", "tel"],
      ["company", "Company", "text"],
      ["city", "City", "text"],
      ["email", "Email", "email"],
      ["note", "Note", "text"],
    ]) {
      const [f, x] = field(label, "input", start[k], () => {});
      x.type = type;
      x.required = k === "name" || k === "phone";
      x.maxLength = k === "note" ? 1000 : 200;
      at[k] = x;
      if (k === "note") f.classList.add("wide");
      form.append(f);
    }
    const go = el("button", "main", "Add to GiftFlow as a new lead");
    said.setAttribute("role", "status");
    form.append(go, said);
    form.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      said.textContent = "Sending…";
      try {
        const a = await api("/handover", {
          kind,
          id: key,
          ...Object.fromEntries(Object.entries(at).map(([k, x]) => [k, x.value])),
        });
        data.giftflow[kind + "|" + key] = a.at;
        box.replaceChildren(el("p", "soft tag", "Sent to GiftFlow."));
      } catch (x) {
        said.textContent = x.status ? x.message : "The server could not be reached. Try again.";
        go.disabled = false;
      }
    };
    b.replaceWith(form);
    (start.name ? at.phone : at.name).focus();
  });
  box.append(b);
  return box;
}
// ---- What the team adds to a company: contact, owner, value and notes
async function saveLead(r, change) {
  const a = await api("/lead", { id: r.id, by: me, ...change });
  r.own = a.own;
  for (const [k, f] of [
    ["phone", "phone"],
    ["email", "email"],
    ["person", "linkedin"],
  ])
    if (a.own[f]) (r.sheet ||= {})[k] = a.own[f];
}
function contactFields(form, own, extra) {
  const at = {};
  for (const [k, label, type, most] of [
    ["name", "Contact name", "text", 100],
    ["role", "Job title", "text", 100],
    ["phone", "Phone or WhatsApp", "tel", 40],
    ["email", "Email", "email", 200],
    ["linkedin", "LinkedIn address", "url", 300],
    ["site", "Website", "text", 200],
    ...extra,
  ]) {
    const [box, x] = field(label, "input", own[k] ?? "", () => {});
    x.type = type;
    x.maxLength = most;
    at[k] = x;
    form.append(box);
  }
  return at;
}
function editor(r) {
  const box = el("div", "", ""),
    b = button(r.own?.name || r.sheet?.phone || r.sheet?.email ? "Edit contact and order" : "Add contact", () => {
      const own = r.own || {},
        won = marks[id(r)] === "Won",
        first = {
          value: own.value,
          owner: own.owner,
          site: own.site,
          staff: own.staff,
          stock: own.stock,
          low: own.low,
          name: own.name,
          role: own.role,
          phone: own.phone || r.sheet?.phone,
          email: own.email || r.sheet?.email,
          linkedin: own.linkedin || r.sheet?.person,
        };
      const form = el("form", "grid", ""),
        at = contactFields(
          form,
          {
            ...own,
            phone: own.phone || r.sheet?.phone,
            email: own.email || r.sheet?.email,
            linkedin: own.linkedin || r.sheet?.person,
          },
          [],
        ),
        said = el("p", "wide", "");
      const [ownerBox, owner] = field("Owner", "select", own.owner, () => {}, [
        ["", names().length ? "Nobody yet" : "Add your team in Report"],
        ...names().map((n) => [n, n]),
      ]);
      const [valueBox, value] = field(
        "Order value, such as 12L",
        "input",
        own.value ? own.value.toLocaleString("en-IN") : "",
        () => {},
      );
      at.value = value;
      at.owner = owner;
      owner.disabled = !can("assign");
      if (!can("money")) valueBox.hidden = true;
      form.append(ownerBox, valueBox);
      {
        const [f, x] = field("Employees, if you know", "input", own.staff ?? "", () => {});
        x.type = "number";
        x.min = 0;
        at.staff = x;
        form.append(f);
      }
      if (won)
        for (const [k, label] of [
          ["stock", "Kits we hold for them"],
          ["low", "Tell me when only this many are left"],
        ]) {
          const [f, x] = field(label, "input", own[k] ?? "", () => {});
          x.type = "number";
          x.min = 0;
          at[k] = x;
          form.append(f);
        }
      const [noteBox, note] = field("Add a note", "textarea", "", () => {});
      note.maxLength = 1000;
      noteBox.classList.add("wide");
      form.append(noteBox);
      const acts = el("div", "acts wide", ""),
        go = el("button", "main", "Save this company");
      said.setAttribute("role", "status");
      acts.append(
        go,
        button("Close without saving", () => {
          box.replaceChildren(b);
          b.focus();
        }),
        said,
      );
      form.append(acts);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const money = amount(value.value);
        if (Number.isNaN(money)) {
          said.textContent = "Type the value like 12L, 1.5 cr or 1200000.";
          value.focus();
          return;
        }
        const set = { value: money, owner: owner.value };
        for (const k of ["name", "role", "phone", "email", "linkedin", "site"]) set[k] = at[k].value.trim();
        set.staff = at.staff.value === "" ? null : +at.staff.value;
        if (won) for (const k of ["stock", "low"]) set[k] = at[k].value === "" ? null : +at[k].value;
        // Only what this person changed, so that a colleague's change to another box stays.
        for (const k of Object.keys(set)) if (String(set[k] ?? "") === String(first[k] ?? "")) delete set[k];
        go.disabled = true;
        said.textContent = "Saving…";
        try {
          await saveLead(r, { set, note: note.value });
          box.replaceChildren();
          draw();
          drawReport();
          tellAll(`${r.company}: saved.`);
          look();
        } catch (x) {
          said.textContent = x.status ? x.message : "The server could not be reached. Try again.";
          go.disabled = false;
        }
      };
      box.at = at;
      box.replaceChildren(form);
      at.name.focus();
    });
  box.append(b);
  return box;
}
/** Show one company on the Leads page with its form open. */
function openLead(r, focus) {
  only = { label: r.company, ids: new Set([id(r)]) };
  cat = "all";
  for (const i of [...PICKS, "st"]) $(i).value = "";
  show("signals");
  draw();
  scrollTo(0, 0);
  $("said").hidden = true;
  const card = $("list").querySelector("details");
  if (card) card.open = true;
  const box = $("list").querySelector(".edit");
  if (focus !== "") box?.querySelector("button:only-child")?.click();
  if (focus) box?.at?.[focus]?.focus();
}
// "Did you send it?" after WhatsApp or email was opened.
const sentAsk = (r, question = "Did you send it?") =>
  marks[id(r)] || !can("status")
    ? null
    : tellAll(question, null, { text: "Yes, mark as contacted", act: () => mark(r, "Contacted") });
function sendButtons(r, text) {
  const out = [],
    go = (label, href) => {
      const a = el("a", "", label);
      a.href = href();
      a.target = "_blank";
      a.rel = "noreferrer";
      a.onclick = () => {
        a.href = href();
        seen(r, label.includes("email") ? "email" : "whatsapp");
        sentAsk(r);
      };
      out.push(a);
    },
    mail = (r.sheet?.email || publicEmail(r)).match(/^[^\s@?&]+@[^\s@?&]+$/)?.[0] || "";
  go(
    dial(r.sheet?.phone) ? "Open in WhatsApp" : "Open in WhatsApp and choose a contact",
    () =>
      `https://wa.me/${dial(r.sheet?.phone)}?text=${encodeURIComponent(text().replace(/^\s*subject\s*:.*\n+/i, ""))}`,
  );
  if (data.wa && r.id && dial(r.sheet?.phone).length > 10)
    out.push(
      button("Send from the app", () => openChat(dial(r.sheet.phone), text().replace(/^\s*subject\s*:.*\n+/i, ""), r)),
    );
  go("Open in email", () => {
    const m = /^\s*subject\s*:\s*(.+)\n+([\s\S]*)$/i.exec(text());
    return `mailto:${encodeURIComponent(mail).replace("%40", "@")}?subject=${encodeURIComponent(m ? m[1].trim() : "A gifting idea for " + r.company)}&body=${encodeURIComponent(m ? m[2] : text())}`;
  });
  return out;
}
/** Tells the audit log that this person opened a lead or used a contact button. */
const seen = (r, how) => {
  if (r.id) api("/seen", { id: r.id, how }).catch(() => {});
};
let fresh = new Set();
// Puts companies in a list and keeps the opened ones open.
function fill(where, rows) {
  const open = new Set([...$(where).querySelectorAll("details[open]")].map((d) => d.dataset.id));
  $(where).replaceChildren(
    ...rows.map((r) => {
      const li = lead(r, where),
        d = li.querySelector("details");
      d.dataset.id = id(r);
      d.open = open.has(id(r));
      return li;
    }),
  );
}
// A line at the top of the page, for example after a status was saved.
let quiet;
function tellAll(text, undo, next) {
  $("saidNext").hidden = !next;
  if (next) {
    $("saidNext").textContent = next.text;
    $("saidNext").onclick = next.act;
  }
  clearTimeout(quiet);
  quiet = setTimeout(() => {
    $("said").hidden = true;
  }, 12e3);
  $("said").hidden = false;
  $("said").firstChild.textContent = text;
  $("said").lastChild.hidden = !undo;
  $("said").lastChild.onclick = undo || null;
}
// Forms being filled in, and messages just written, stay when the list is drawn again.
const working = new Map();
function keepForm(where, kind, r, make) {
  const key = [where, kind, id(r)].join("|"),
    old = working.get(key);
  if (old?.querySelector("form")) return old;
  const box = make();
  working.set(key, box);
  return box;
}
function lead(r, where) {
  const li = el("li", "row", ""),
    mid = el("div", "", ""),
    s = el("select", "", ""),
    head = el("div", "name", ""),
    sheet = r.sheet || {},
    own = r.own || {},
    status = marks[id(r)] || "",
    over = ["Lost", "Skipped"].includes(status);
  const pill = (text, key) => head.append(el("span", "pill" + (key ? " key" : ""), text)),
    phone = (sheet.phone || publicPhone(r)).replace(/[^\d+]/g, ""),
    mail = sheet.email || publicEmail(r),
    old = r.date && Date.now() - Date.parse(r.date) > 60 * 864e5;
  const facts = el("dl", "facts", ""),
    fact = (name, ...parts) => {
      const dd = el("dd", "", "");
      dd.append(...parts.filter(Boolean));
      facts.append(el("dt", "", name), dd);
    },
    soft = (t) => el("span", "soft", t);
  head.append(el("span", "", r.company || "Company not clear"));
  if (r.company && r.signals.length) head.append(el("span", "pill " + r.grade, `${r.grade} ${r.score}`));
  if (r.early) pill("Not open yet", true);
  if (fresh.has(r)) pill("Just in", true);
  if (old && !status) pill("Old news");
  // Seen at once: where they are, the reason to call, the size of the order and whom to ask for. The rest opens with "More".
  // Below that, 1. the company, 2. the news and why it matters, 3. what to pitch, 4. whom to ask for, 5. how old the contact is.
  fact("Company", [cityOf(r) || "City not known", r.sector || "Industry not known", staffLine(r)].join(" · "));
  const when_ = r.date && r.signals[0] !== "Added by the team" ? short(new Date(r.date)) : "",
    why = [
      r.early ? r.why.replace(", not open yet", "") : r.why,
      r.size && !r.why.includes(r.size) && r.size + " in the news",
    ]
      .filter(Boolean)
      .join(". ");
  const news = el("span", "", "");
  news.append(
    el("b", "", r.signals.map(title).join(" + ") || "No news now"),
    [when_ && `, ${when_}`, why && why !== r.signals[0] && `. ${why}`].filter(Boolean).join("") + ". ",
  );
  if (r.url)
    news.append(
      link(
        r.source === "Company job board"
          ? "See their open jobs"
          : "Read the news" + (r.source ? ` in ${r.source}` : ""),
        r.url,
      ),
    );
  fact("Buying signal", news, r.offer?.why && r.signals.length ? soft(r.offer.why) : null);
  if (!over && r.signals.length)
    fact("What to pitch", pitchLine(r), soft(budgetLine(r)), nextFestival(r) && soft(nextFestival(r)));
  const people_ = r.found?.people || [],
    known =
      [own.name, own.role].filter(Boolean).join(", ") || (people_[0] ? `${people_[0].name}, ${people_[0].role}` : ""),
    reach = [sheet.phone || publicPhone(r), mail].filter(Boolean).join(" · ");
  if (r.company)
    fact(
      "Decision-maker",
      r.hidden ? "Hidden for your user type" : known || `Not known yet. Ask for the ${r.ask || "HR head"}`,
      reach && soft(reach),
      advice(r) && !status && soft(advice(r)),
    );
  const seen_ = when_ && `News from ${when_}.`;
  if (r.company && !(can("contacts") && (known || reach)))
    fact("Last checked", soft([seen_, !r.hidden && "No contact found or checked yet."].filter(Boolean).join(" ")));
  else if (r.company) {
    const at = checkedAt(r),
      late = !at || Date.now() - at > 90 * 864e5,
      line = el(
        "span",
        late ? "hot" : "",
        !at
          ? "Never checked"
          : `${short(new Date(at))}${new Date(at).getFullYear() !== new Date().getFullYear() ? " " + new Date(at).getFullYear() : ""}${own.checked ? (own.checked.by ? " by " + own.checked.by : "") : ", read on their website"}${late ? ". Check it again" : ""}`,
      );
    fact(
      "Last checked",
      seen_ && seen_ + " ",
      "Contact: ",
      line,
      " ",
      can("edit") && r.id
        ? button("Mark as checked today", async () => {
            try {
              await saveLead(r, { checked: true });
              draw();
              tellAll(`${r.company}: contact marked as checked.`);
            } catch (x) {
              tellAll(x.status ? x.message : "The server could not be reached.");
            }
          })
        : null,
    );
  }
  const order = [
    own.value && "Order " + rupees(own.value),
    status === "Won" && Number.isFinite(own.stock) && `${own.stock.toLocaleString("en-IN")} kits held`,
  ].filter(Boolean);
  if (order.length) fact("Order", el("span", "tag", order.join(" · ")));
  if (status === "Lost") fact("Lost because", own.lost?.reason || "No reason given");
  if (r.follow && !over)
    fact(
      "Next step",
      el(
        "span",
        isDue(r) ? "hot" : "",
        (status === "Won" ? "Ask for the next order" : "Follow up") +
          (r.follow <= iso(today()) ? ", due since " : " on ") +
          short(day(r.follow)),
      ),
    );
  if (isLow(r)) fact("Kits running low", el("span", "hot", `Only ${own.stock} left. Ask about the next batch.`));
  if (own.notes?.length)
    fact(
      "Last note",
      `${short(new Date(own.notes[0].at))}${own.notes[0].by ? ", " + own.notes[0].by : ""}: ${own.notes[0].text.slice(0, 160)}`,
    );
  const brief = el("div", "brief", ""),
    line = (cls, text) => {
      if (text) brief.append(el("p", cls, text));
    };
  line(
    "soft",
    [cityOf(r), r.signals.length ? r.signals.map(title).join(" + ") : "No news now", when_].filter(Boolean).join(" · "),
  );
  line(
    "reason",
    r.title && r.signals[0] !== "Added by the team"
      ? r.source === "Company job board"
        ? r.title.split(": ")[0]
        : r.title.replace(/ \| [^|]*$/, "")
      : r.why,
  );
  if (!over && r.signals.length) line("size", sizeLine(r));
  if (r.company && !over)
    line("soft", r.hidden ? "" : known ? `Ask for ${known}` : `Ask for the ${r.ask || "HR head"}`);
  if (order.length) line("tag", order.join(" · "));
  if (r.follow && !over)
    line(
      isDue(r) ? "hot" : "soft",
      (status === "Won" ? "Next order" : "Follow up") +
        (r.follow <= iso(today()) ? ", due since " : " on ") +
        short(day(r.follow)) +
        (own.owner ? " · " + own.owner : ""),
    );
  else if (own.owner) line("soft", "Owner: " + own.owner);
  if (isLow(r)) line("hot", `Only ${own.stock} kits left. Ask about the next batch.`);
  mid.append(head, brief);
  // One tap to reach them. The best way stands on the card, the others are under "More".
  const acts = el("div", "acts", ""),
    go = (text, href, how) => {
      const a = el("a", "btn", text);
      a.href = href;
      if (href.startsWith("https:")) {
        a.target = "_blank";
        a.rel = "noreferrer";
      }
      a.addEventListener("click", () => {
        seen(r, how);
        if (how === "call") sentAsk(r, "Did you speak to them?");
        else if (how !== "linkedin") sentAsk(r);
      });
      acts.append(a);
    };
  if (phone) go(sheet.phone ? "Call" : "Call their office", "tel:" + (dial(phone) ? "+" + dial(phone) : phone), "call");
  if (dial(sheet.phone)) go("WhatsApp", "https://wa.me/" + dial(sheet.phone), "whatsapp");
  if (r.id && dial(sheet.phone).length > 10 && data.wa) acts.append(chatButton(r));
  if (/^[^\s@]+@[^\s@]+$/.test(mail))
    go(
      sheet.email ? "Email" : "Email " + mail.split("@")[0] + "@",
      "mailto:" + encodeURIComponent(mail).replace("%40", "@"),
      "email",
    );
  if ((sheet.person || "").startsWith("https://")) go("Contact on LinkedIn", sheet.person, "linkedin");
  else if ((r.find_contact || "").startsWith("https://")) go("Find on LinkedIn", r.find_contact, "linkedin");
  if (r.company) acts.append(keepForm(where, "write", r, () => writer(r)));
  if (r.company && r.id && can("edit") && can("contacts")) {
    const e = keepForm(where, "edit", r, () => editor(r));
    e.classList.add("edit");
    acts.append(e);
  }
  if (r.company)
    acts.append(
      keepForm(where, "giftflow", r, () =>
        giftflow("lead", r.id, {
          name: own.name,
          company: r.company,
          phone: sheet.phone,
          email: sheet.email,
          city: cityOf(r),
          note: [r.why, r.title, r.url].filter(Boolean).join(". "),
        }),
      ),
    );
  // Who does it, and when.
  const next = el("div", "acts next", ""),
    save_ = async (go, text) => {
      try {
        await go();
        draw();
        drawReport();
        tellAll(text());
      } catch (x) {
        draw();
        tellAll(x.status ? x.message : "Not saved. The server could not be reached.");
      }
    };
  if (r.company && r.id && !over) {
    if (can("assign")) {
      const all = [...new Set([me, own.owner, ...names()].filter(Boolean))];
      next.append(
        field(
          "Owner",
          "select",
          own.owner,
          (v) =>
            v === "+"
              ? ((reportTab = "work"),
                show("report"),
                ($("teamForm").closest("details").open = true),
                $("teamName").focus())
              : save_(
                  () => saveLead(r, { set: { owner: v } }),
                  () => `${r.company}: ${v ? v + " owns this lead" : "no owner"}.`,
                ),
          [["", "Nobody yet"], ...all.map((n) => [n, n]), ...(can("events") ? [["+", "Add a team member"]] : [])],
        )[0],
      );
    } else if (!own.owner && me && can("status"))
      next.append(
        button("Take this lead", () =>
          save_(
            () => saveLead(r, { set: { owner: me } }),
            () => `${r.company} is yours.`,
          ),
        ),
      );
    if (can("status")) {
      const set = (follow) =>
        save_(
          async () => {
            const a = await api("/follow", { id: r.id, follow });
            r.follow = a.follow;
          },
          () =>
            r.follow
              ? `${r.company}: ${status === "Won" ? "ask again" : "follow up"} on ${short(day(r.follow))}.`
              : `${r.company}: no follow-up planned.`,
        );
      next.append(
        dated(status === "Won" ? "Next order: ask them on" : "Follow up on", r.follow, (v) => {
          if (v !== (r.follow || "") && (!v || v > "2020")) set(v);
        }),
        ...(status === "Won"
          ? [
              ["In a month", 30],
              ["In 3 months", 90],
            ]
          : [
              ["In 3 days", 3],
              ["In a week", 7],
            ]
        ).map(([t, n]) => button(t, () => set(iso(add(today(), n))))),
        ...(r.follow ? [button("Clear the date", () => set(""))] : []),
      );
    }
  }
  if (!can("assign") && own.owner) next.prepend(el("span", "soft", "Owner: " + own.owner));
  const main = el("div", "main1", ""),
    way = acts.querySelector(":scope > a");
  if (way) {
    way.classList.add("lead");
    if (way.textContent === "Find on LinkedIn") way.textContent = "Find contact";
    main.append(way);
  }
  const more = el("details", "soft open1", "");
  more.append(el("summary", "", "Details"), facts, acts, ...(next.childNodes.length ? [next] : []));
  more.addEventListener("toggle", () => {
    if (more.open && more.isConnected && !more.told) {
      more.told = true;
      seen(r, "details");
    }
  });
  if (sheet.line) {
    const box = el("div", "offer", ""),
      b = el("button", "", "Copy this message");
    b.onclick = async () => {
      seen(r, "copy");
      try {
        await navigator.clipboard.writeText(sheet.line);
        b.textContent = "Copied";
      } catch {
        b.textContent = "Select the text to copy";
      }
      setTimeout(() => (b.textContent = "Copy this message"), 2500);
    };
    box.append(el("p", "", sheet.line), b);
    const send = el("div", "acts", "");
    send.append(...sendButtons(r, () => sheet.line));
    more.append(el("p", "", "Ready first message:"), box, send);
  }
  if (own.notes?.length) {
    const box = el("div", "notes", "");
    box.append(
      ...own.notes.map((n) => {
        const p = el("p", "", `${short(new Date(n.at))}${n.by ? ", " + n.by : ""}: ${n.text}`);
        if (can("edit"))
          p.append(
            button("Delete this note", async () => {
              if (!confirm("Delete this note?")) return;
              try {
                await saveLead(r, { drop: n.at });
                draw();
              } catch (x) {
                tellAll(x.status ? x.message : "The server could not be reached.");
              }
            }),
          );
        return p;
      }),
    );
    more.append(el("p", "", "Notes:"), box);
  }
  if (sheet.notes) more.append(el("p", "", "Note in your sheet: " + sheet.notes));
  if (r.company && r.id && can("contacts") && can("edit")) {
    // Drawn anew each time, unless someone is typing a website in it.
    const key = [where, "find", id(r)].join("|"),
      old = working.get(key),
      typed = old?.querySelector("input");
    if (!typed || typed.value === typed.defaultValue) working.set(key, finder(r));
    more.append(working.get(key));
  }
  for (const n of r.news?.length ? r.news : r.title ? [r] : []) {
    const p = el("p", "", n.signal ? title(n.signal) + ": " : "Source: ");
    p.append(
      link(n.title, n.url),
      [n.source, n.date && short(new Date(n.date))]
        .filter(Boolean)
        .map((t) => ", " + t)
        .join(""),
    );
    more.append(p);
  }
  const past = earlier(r);
  if (past.length)
    more.append(
      el(
        "p",
        "",
        "Earlier: " +
          past
            .slice(0, 3)
            .map(
              (h) =>
                `${title(h.signal).toLowerCase()} in ${new Date(h.at).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`,
            )
            .join(", ") +
          ".",
      ),
    );
  more.append(
    el(
      "p",
      "",
      [r.sector, (r.places || []).slice(0, 4).join(", "), r.date && short(new Date(r.date)), r.source]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  if (r.company && r.signals.length)
    more.append(el("p", "", `Score ${r.score}, ${r.grade}: ` + smart(r).why.join(", ") + "."));
  if (r.company && r.id && can("audit")) more.append(historyOf(r));
  if (r.company && r.id && can("remove")) more.append(stopper(r));
  s.ariaLabel = "Stage of " + (r.company || r.title);
  s.disabled = !can("status");
  s.dataset.s = status;
  for (const v of ["", ...STEPS]) s.add(new Option(stageName(v), v));
  s.value = status;
  s.onchange = () => {
    if (s.value !== "Lost") return mark(r, s.value);
    s.value = status;
    askLost(r, mid);
  };
  const opener = button("More", () => {
    more.open = !more.open;
  });
  more.addEventListener("toggle", () => {
    opener.textContent = more.open ? "Less" : "More";
    opener.ariaExpanded = String(more.open);
  });
  opener.ariaExpanded = "false";
  opener.ariaLabel = "More about " + (r.company || "this lead");
  main.append(s, opener);
  mid.append(main, more);
  const asked = working.get("lost|" + id(r));
  if (asked) mid.append(asked);
  li.append(mid);
  return li;
}
/** Lost needs a reason, so that the team learns why. */
const LOSSES = [
  "Price too high",
  "Chose another vendor",
  "No budget now",
  "No need for gifts",
  "Never answered",
  "Too late for the date",
  "Other",
];
function askLost(r, where) {
  if (working.has("lost|" + id(r))) return;
  const form = el("form", "grid lost", ""),
    [f, pick] = field("Why was it lost?", "select", "", () => {}, [
      ["", "Choose a reason"],
      ...LOSSES.map((x) => [x, x]),
    ]),
    [m, more] = field("More, such as the other vendor's price", "input", "", () => {}),
    acts = el("div", "acts wide", ""),
    close = () => {
      working.delete("lost|" + id(r));
      form.remove();
    };
  pick.required = true;
  more.maxLength = 150;
  pick.oninput = () => {
    more.required = pick.value === "Other";
  };
  acts.append(el("button", "main", "Mark as lost"), button("Keep it open", close));
  form.append(f, m, acts);
  form.onsubmit = (e) => {
    e.preventDefault();
    close();
    mark(r, "Lost", false, pick.value + (more.value.trim() ? ": " + more.value.trim() : ""));
  };
  working.set("lost|" + id(r), form);
  where.append(form);
  pick.focus();
}
// On a phone the choices are behind one button, which says how many are set.
function countFilters() {
  for (const box of document.querySelectorAll(".filters")) {
    const n = [...box.querySelectorAll("select")].filter((s) => s.selectedIndex > 0).length,
      b = box.querySelector(".more");
    b.textContent = n ? `Filters (${n})` : "Filters";
    b.onclick = () => {
      b.ariaExpanded = String(box.classList.toggle("open"));
    };
  }
}
function draw() {
  const pool = matching(),
    rows = shown(),
    firsts = data.rows.filter((r) => r.first && Date.now() - r.first < 2 * 864e5);
  fresh = new Set(firsts.length < data.rows.length / 3 ? firsts : []); // when most are new, the label says nothing
  const present = new Set(data.rows.flatMap((r) => r.signals)),
    kinds = [...ORDER.filter((s) => present.has(s)), ...[...present].filter((s) => !ORDER.includes(s)).sort()];
  if (!["Hot", "Warm", "Cold", "all", ...kinds].includes(cat) && !kinds.some((k) => "group " + groupOf(k) === cat))
    cat = "Hot"; // chosen before the last update, and now empty
  const group = cat.startsWith("group ") ? cat.slice(6) : kinds.includes(cat) ? groupOf(cat) : "",
    at = document.activeElement?.dataset?.cat;
  const chip = (c, text, on) => {
    const b = el("button", "", text + " ");
    b.append(el("span", "", pool.filter((r) => inCat(r, c)).length));
    b.dataset.cat = c;
    b.ariaPressed = String(on);
    b.onclick = () => {
      cat = c;
      limit = 15;
      draw();
    };
    return b;
  };
  $("cats").replaceChildren(
    ...["Hot", "Warm", "Cold"].map((g) => chip(g, g, cat === g)),
    chip("all", "All", cat === "all"),
    ...[...Object.keys(GROUPS), "Company news"]
      .filter((g) => kinds.some((k) => groupOf(k) === g))
      .map((g) => chip("group " + g, g, g === group)),
  );
  $("kinds").hidden = !group;
  $("kinds").replaceChildren(
    ...(group ? kinds.filter((k) => groupOf(k) === group).map((k) => chip(k, title(k), k === cat)) : []),
  );
  if (at) document.querySelector(`#cats [data-cat="${at}"], #kinds [data-cat="${at}"]`)?.focus();
  countFilters();
  const places = new Map();
  for (const r of data.rows) for (const p of r.places || []) places.set(p, (places.get(p) || 0) + 1);
  const have = [...$("place").options].map((o) => o.value);
  for (const [p] of [...places].sort((a, b) => b[1] - a[1])) if (!have.includes(p)) $("place").add(new Option(p));
  for (const s of [...new Set(data.rows.map((r) => r.sector).filter(Boolean))].sort())
    if (![...$("sector").options].some((o) => o.value === s)) $("sector").add(new Option(s));
  for (const o of [...new Set(data.rows.map((r) => r.offer?.occasion).filter(Boolean))].sort())
    if (![...$("occ").options].some((x) => x.value === o)) $("occ").add(new Option(o));
  if ($("size").options.length === 1)
    for (const [v, t] of [...SIZES, ["none", "Size not known"]]) $("size").add(new Option(t, v));
  if ($("fest").options.length === 1)
    for (const x of festivals()) $("fest").add(new Option(`${x.name}, ${short(x.on)}`, x.key));
  if ($("own").options.length === 1) $("own").add(new Option("No owner yet", "-"));
  for (const n of new Set([...names(), ...data.rows.map((r) => r.own?.owner).filter(Boolean)]))
    if (![...$("own").options].some((o) => o.value === n)) $("own").add(new Option(n));
  $("own").hidden = !can("all");
  $("focus").hidden = !only;
  if (only) $("focus").firstChild.textContent = "Showing: " + only.label;
  fill("list", rows.slice(0, limit));
  drawToday();
  $("list").hidden = !rows.length;
  $("none").hidden = !!rows.length;
  $("none").textContent =
    cat === "Hot" && $("st").value === "open" && !PICKS.some((i) => $(i).value)
      ? can("all")
        ? "No Hot leads are waiting. Choose Warm above to see the next best ones."
        : "No Hot leads of yours are waiting. Choose All above to see the rest of your leads."
      : "Nothing here. Try another group, city or stage.";
  $("more").hidden = rows.length <= limit;
  $("more").textContent = `Show ${Math.min(15, rows.length - limit)} more of ${rows.length}`;
  const due = data.rows.filter(isDue).length;
  $("due").hidden = !due || $("st").value === "due";
  $("due").lastChild.textContent = due === 1 ? "Show the follow-up" : "Show follow-ups";
  $("due").firstChild.textContent = due === 1 ? "1 company needs a follow-up." : `${due} companies need a follow-up.`;
  $("sheet").hidden = !(data.sheet?.open || "").startsWith("https://docs.google.com/");
  if (!$("sheet").hidden) $("sheet").href = data.sheet.open;
  $("meta").textContent =
    `${data.rows.length} ${can("all") ? "companies in South India" : data.rows.length === 1 ? "lead of yours" : "leads of yours"}. Updated ${new Date(data.updated).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.` +
    (data.failed ? ` ${data.failed} ${data.failed === 1 ? "source" : "sources"} failed in this update.` : "") +
    (data.sheetMissed ? " Your sheet was not reached in this update." : "");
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
function when(e) {
  if (!e.start) return "Date to confirm";
  if (!e.end) return "Date to confirm";
  return e.start === e.end
    ? short(day(e.start))
    : (e.start.slice(0, 7) === e.end.slice(0, 7) ? day(e.start).getDate() : short(day(e.start))) +
        " to " +
        short(day(e.end));
}
const month = (e) =>
  e.start
    ? new Date(+e.start.slice(0, 4), +e.start.slice(5, 7) - 1, 1).toLocaleDateString("en-IN", {
        month: "long",
        year: "numeric",
      })
    : "Date not known yet";
const events = () => data.events?.events || [];
function shownEvents() {
  const q = $("evQ").value.toLowerCase(),
    st = $("evSt").value;
  return events().filter(
    (e) =>
      (st === "after" ? past(e) && visited(e) : !past(e)) &&
      (!$("evCity").value || e.city === $("evCity").value) &&
      (!$("evKind").value || e.kind === $("evKind").value) &&
      (!$("evFit").value || e.fit === $("evFit").value) &&
      [e.name, e.who, e.organiser, e.venue, e.city].join(" ").toLowerCase().includes(q) &&
      (st === "after" || (st === "open" ? evMarks[e.name] !== "Skipped" : evMarks[e.name] === st)),
  );
}
const PICKS = ["q", "sector", "place", "own", "size", "occ", "fest"];
const visited = (e) => ["Going", "Contacted"].includes(evMarks[e.name]) || people().some((p) => p.event === e.name);
const add = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const iso = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
const away = (e) => (e.end ? Math.round((day(e.start) - today()) / 864e5) : null);
const ALSO = {
  Bengaluru: "Bengaluru|Bangalore",
  Kochi: "Kochi|Cochin",
  Mysuru: "Mysuru|Mysore",
  Mangaluru: "Mangaluru|Mangalore",
  Visakhapatnam: "Visakhapatnam|Vizag",
};
let cache = {};
// Companies with a current signal that names this city.
function companiesIn(city) {
  return (cache[city] ||= data.rows.filter(
    (r) =>
      r.company &&
      marks[id(r)] !== "Skipped" &&
      ((r.places || []).includes(city) || new RegExp("\\b(" + (ALSO[city] || city) + ")\\b", "i").test(r.title)),
  ));
}
const near = (e) =>
  (cache["near " + e.name] ||= e.end
    ? events().filter(
        (o) =>
          o !== e &&
          o.end &&
          !past(o) &&
          o.city === e.city &&
          evMarks[o.name] !== "Skipped" &&
          day(o.start) <= add(day(e.end), 3) &&
          day(o.end) >= add(day(e.start), -3),
      )
    : []);
const clashes = (e) =>
  e.end
    ? events().filter(
        (o) =>
          o !== e && o.end && evMarks[o.name] === "Going" && o.city !== e.city && o.start <= e.end && o.end >= e.start,
      )
    : [];
// A 0 to 100 guide built only from the points listed in "why".
function rate(e) {
  const why = [],
    n = away(e);
  let points = 0;
  const give = (p, text) => {
    points += p;
    why.push(text);
  };
  give(
    { "HR and work": 34, "Technology and GCC": 27, "Gifting trade": 22, "Business network": 20 }[e.kind] || 14,
    e.kind,
  );
  if (e.fit === "High") give(22, "strong audience");
  if (e.official) give(10, "date checked with the organiser");
  if (e.contact) give(8, "organiser contact ready");
  if (n !== null && n >= 0) n >= 7 && n <= 60 ? give(12, "right time to plan") : n < 120 && give(6, "coming up");
  const firms = companiesIn(e.city).length,
    others = near(e).length;
  if (firms)
    give(Math.min(8, 2 * firms), `${firms} ${firms === 1 ? "company" : "companies"} with signals in ${e.city}`);
  if (others) give(6, `${others} more ${others === 1 ? "event" : "events"} nearby in time`);
  for (const [p, text] of learned(e)) give(p, text);
  return { points: Math.max(0, Math.min(100, points)), why };
}
function steps(e) {
  if (!e.end) return [[today(), "Confirm the date with the organiser"]];
  const soon = (d) => (d < today() ? today() : d);
  return [
    ...(past(e) || away(e) < 0
      ? []
      : [
          [
            soon(add(day(e.start), -21)),
            e.official
              ? "Contact the organiser and ask for the exhibitor list"
              : "Confirm the date and ask for the exhibitor list",
          ],
          [soon(add(day(e.start), -7)), "Pick the companies to meet"],
        ]),
    [add(day(e.end), 1), "Follow up with everyone you met"],
  ];
}
function calendar(list, name) {
  const esc = (s) =>
    String(s || "")
      .replace(/\\/g, "\\\\")
      .replace(/([;,])/g, "\\$1")
      .replace(/\r?\n/g, "\\n");
  const fold = (s) => {
    const out = [];
    let line = "",
      size = 0;
    for (const c of s) {
      const n = new TextEncoder().encode(c).length;
      if (size + n > 73) {
        out.push(line);
        line = " ";
        size = 1;
      }
      line += c;
      size += n;
    }
    return [...out, line].join("\r\n");
  };
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, ""),
    plain = (d) => iso(d).replaceAll("-", "");
  const entry = (key, from, to, title, place, text, alarm) => [
    "BEGIN:VEVENT",
    `UID:${key}@south-india-events`,
    "DTSTAMP:" + stamp,
    "DTSTART;VALUE=DATE:" + plain(from),
    "DTEND;VALUE=DATE:" + plain(add(to, 1)),
    "SUMMARY:" + esc(title),
    "LOCATION:" + esc(place),
    "DESCRIPTION:" + esc(text),
    ...(alarm ? ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(title), "TRIGGER:-P7D", "END:VALARM"] : []),
    "END:VEVENT",
  ];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//South India events//EN",
    ...list
      .filter((e) => e.end)
      .flatMap((e) => {
        const key = e.start + "-" + e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          after = add(day(e.end), 1);
        return [
          ...entry(
            key,
            day(e.start),
            day(e.end),
            e.name,
            [e.venue, e.city].filter(Boolean).join(", "),
            `${e.official ? "" : "Confirm the date first. "}${e.who}. ${e.url}`,
            true,
          ),
          ...entry(
            key + "-follow-up",
            after,
            after,
            "Follow up: " + e.name,
            "",
            "Follow up with everyone you met.",
            false,
          ),
        ];
      }),
    "END:VCALENDAR",
  ];
  save(name, lines.map(fold).join("\r\n") + "\r\n", "text/calendar");
}
function plan(e, r) {
  const box = el("details", "soft", "");
  box.append(el("summary", "", "Plan, organiser and people met"));
  if (e.organiser || e.contact)
    box.append(
      el("p", "", (e.organiser ? "Organiser: " : "Contact: ") + [e.organiser, e.contact].filter(Boolean).join(" · ")),
    );
  if (e.note) box.append(el("p", "", e.note + "."));
  box.append(el("p", "", "Why this score: " + r.why.join(", ") + "."));
  for (const [d, text] of steps(e)) box.append(el("p", "", (+d === +today() ? "Now" : short(d)) + ": " + text + "."));
  const others = near(e),
    hits = clashes(e),
    firms = companiesIn(e.city);
  if (others.length)
    box.append(
      el(
        "p",
        "",
        "Same trip: " +
          others
            .slice(0, 4)
            .map((o) => `${o.name} (${when(o)})`)
            .join("; ") +
          ".",
      ),
    );
  if (hits.length)
    box.append(el("p", "hot", "Clashes with: " + hits.map((o) => `${o.name} in ${o.city}`).join("; ") + "."));
  if (firms.length)
    box.append(
      el(
        "p",
        "",
        `Also meet in ${e.city}: ` +
          firms
            .slice(0, 6)
            .map((f) => `${f.company} (${f.signals[0].toLowerCase()})`)
            .join(", ") +
          ".",
      ),
    );
  if (e.end) {
    const b = el("button", "", "Add to calendar");
    b.onclick = () => calendar([e], "event.ics");
    box.append(b);
  }
  // The team's form is built only when opened, and stays open when the list is redrawn.
  const fill = () => {
    if (!box.querySelector(".team")) box.append(teamPlan(e));
  };
  if (openPlans.has(e.name)) {
    box.open = true;
    fill();
  }
  box.ontoggle = () => {
    if (box.open) {
      openPlans.add(e.name);
      fill();
    } else openPlans.delete(e.name);
  };
  return box;
}
function newsItem(n) {
  const li = el("li", "", ""),
    box = el("div", "", ""),
    line = el("p", "name", "");
  line.append(link(n.title, n.url));
  box.append(
    line,
    el("p", "soft", [n.city, n.start ? "Dates in headline: " + when(n) : "Date not in headline", n.source].join(" · ")),
  );
  li.append(box);
  return li;
}
function row(e) {
  const r = rate(e),
    li = el("li", "ev", ""),
    left = el("div", "", ""),
    mid = el("div", "", ""),
    s = el("select", "", ""),
    head = el("div", "name", "");
  const pill = (text, key) => head.append(el("span", "pill" + (key ? " key" : ""), text));
  left.append(el("div", "when", when(e)), el("div", "soft", "Score " + r.points));
  head.append(el("span", "", e.name));
  if (e.fit === "High") pill("High priority", true);
  if (e.added && today() - day(e.added) < 14 * 864e5) pill("New", true);
  pill(e.official ? "Date checked" : "Confirm the date");
  mid.append(
    head,
    el("p", "", [e.city, e.venue].filter(Boolean).join(", ")),
    el("p", "soft", "Who will be there: " + e.who + "."),
  );
  for (const c of data.events.changes || [])
    if (c.name === e.name && today() - day(c.on) < 14 * 864e5)
      mid.append(el("p", "hot", `Changed ${short(day(c.on))}: ${c.what}.`));
  const p = planOf(e),
    met = people().filter((x) => x.event === e.name).length;
  if (p.owner || p.result || met)
    mid.append(
      el("p", "soft tag", [p.owner && "Owner: " + p.owner, p.result, met && `${met} met`].filter(Boolean).join(" · ")),
    );
  const acts = el("div", "acts", "");
  acts.append(link("Event page", e.url), link("Find exhibitors", search(e.name + " " + e.city + " exhibitor list")));
  if (!e.contact)
    acts.append(link("Find organiser contact", search(e.name + " " + e.city + " organiser contact email phone")));
  mid.append(acts, plan(e, r));
  if (!can("events")) s.disabled = true;
  s.ariaLabel = "Status for " + e.name;
  s.dataset.s = evMarks[e.name] || "";
  for (const [v, t] of [
    ["", "To decide"],
    ["Going", "Going"],
    ["Contacted", "Contacted"],
    ["Skipped", "Skipped"],
  ])
    s.add(new Option(t, v));
  s.value = evMarks[e.name] || "";
  s.onchange = () => {
    change("plans", e.name, { status: s.value });
    drawEvents();
    drawReport();
  };
  li.append(left, mid, s);
  return li;
}
// Pages out of sight are drawn when someone opens them, so that a tap on Leads never waits for the Report.
const later = { events: false, report: false };
function drawEvents(now) {
  if (!now && $("events").hidden) {
    cache = {};
    later.events = true;
    return;
  }
  later.events = false;
  if (!data.events) {
    $("evMeta").textContent = "The events could not be loaded in this update.";
    return;
  }
  for (const [i, key] of [
    ["evCity", "city"],
    ["evKind", "kind"],
  ]) {
    const have = [...$(i).options].map((o) => o.value);
    for (const v of [...new Set(events().map((e) => e[key]))].sort()) if (!have.includes(v)) $(i).add(new Option(v));
  }
  cache = {};
  countFilters();
  const rows = shownEvents(),
    groups = new Map(),
    best = $("evSort").value === "best";
  rows.sort(
    best ? (a, b) => rate(b).points - rate(a).points : (a, b) => (a.start || "9").localeCompare(b.start || "9"),
  );
  const news = data.events.news || [];
  $("evNews").hidden = !news.length;
  $("evNews").firstChild.textContent = `Just spotted in the news (${news.length}), not checked yet`;
  $("evNews").lastChild.replaceChildren(...news.map(newsItem));
  for (const e of rows) {
    const m = best ? "Best first" : month(e);
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(e);
  }
  $("evList").replaceChildren(
    ...[...groups].flatMap(([m, list]) => {
      const ul = el("ul", "", "");
      ul.append(...list.map(row));
      return [el("h2", "", m), ul];
    }),
  );
  $("evNone").hidden = !!rows.length;
  $("evSources").textContent = data.events.sources ? "Sources checked: " + data.events.sources.join(", ") + "." : "";
  $("evMeta").textContent =
    `${rows.length} ${$("evSt").value === "after" ? "past" : "upcoming"} ${rows.length === 1 ? "event" : "events"}. Dates last checked ${day(data.events.checked).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}. New events are added every 3 days.`;
}
const TABS = {
  today: "tabToday",
  signals: "tabSignals",
  places: "tabSignals",
  chats: "tabChats",
  events: "tabEvents",
  report: "tabReport",
  settings: "tabSettings",
};
function show(tab) {
  if (!TABS[tab] || (tab === "report" && !can("report")) || (tab === "chats" && !data.wa)) tab = "today";
  if ($(tab).hidden) {
    $("said").hidden = true;
    scrollTo(0, 0);
  }
  for (const [t, b] of Object.entries(TABS)) {
    $(t).hidden = t !== tab;
    $(b).ariaPressed = String(b === TABS[tab]);
  }
  if (tab === "places") openPlaces();
  if (tab === "chats") drawChats();
  if (tab === "report") {
    if (later.report) drawReport();
    drawReportTab();
  }
  if (tab === "events" && later.events) drawEvents();
  if (tab === "settings") drawSettings();
  // Kept in the address, so a refresh and the back button return to the same tab.
  if (location.hash.slice(1) !== tab) history[location.hash ? "pushState" : "replaceState"](null, "", "#" + tab);
}
addEventListener("popstate", () => {
  if (data) show(location.hash.slice(1));
});
// Events in one city within a week of each other, best groups first.
function trips(list) {
  const out = [];
  for (const city of new Set(list.map((e) => e.city))) {
    let group = [];
    const close = () => {
      if (group.length > 1) out.push(group);
      group = [];
    };
    for (const e of list.filter((x) => x.city === city && x.end)) {
      if (group.length && day(e.start) - day(group[0].start) > 6 * 864e5) close();
      group.push(e);
    }
    close();
  }
  const worth = (g) =>
    g
      .map((e) => rate(e).points)
      .sort((a, b) => b - a)
      .slice(0, 3)
      .reduce((a, b) => a + b, 0);
  return out.sort((a, b) => worth(b) - worth(a)).slice(0, 5);
}
function inReport() {
  const last = add(today(), +$("rpDays").value);
  return events().filter(
    (e) =>
      !past(e) &&
      e.end &&
      day(e.start) <= last &&
      evMarks[e.name] !== "Skipped" &&
      (!$("rpCity").value || e.city === $("rpCity").value),
  );
}
const byScore = (list) =>
  list
    .map((e) => [rate(e).points, e])
    .sort((a, b) => b[0] - a[0])
    .map((x) => x[1]);
const leads = () => data.rows.filter((r) => r.company && marks[id(r)] !== "Skipped");
const toContact = () => data.rows.filter((r) => r.company && !marks[id(r)]);
function drawReport(now) {
  if (!now && $("report").hidden) {
    cache = {};
    drawTeam();
    later.report = true;
    return;
  }
  later.report = false;
  if (!data.events) {
    $("rpMeta").textContent = "The events could not be loaded in this update.";
    return;
  }
  cache = {};
  const have = [...$("rpCity").options].map((o) => o.value);
  for (const c of [...new Set(events().map((e) => e.city))].sort())
    if (!have.includes(c)) $("rpCity").add(new Option(c));
  const list = inReport(),
    top = byScore(list).slice(0, 10),
    out = [];
  const part = (title, items) => {
    if (!items.length) return;
    const ul = el("ul", "", "");
    ul.append(
      ...items.map(([name, ...rest]) => {
        const li = el("li", "", ""),
          box = el("div", "", "");
        box.append(el("div", "name", name), ...rest.filter(Boolean).map((t) => el("p", "soft", t)));
        li.append(box);
        return li;
      }),
    );
    out.push(el("h2", "", title), ul);
  };
  const stats = el("div", "stats", "");
  for (const [n, label] of [
    [list.length, "events"],
    [list.filter((e) => e.fit === "High").length, "high priority events"],
    [list.filter((e) => e.kind === "HR and work").length, "HR and work events"],
    [list.filter((e) => evMarks[e.name] === "Going").length, "marked Going"],
    [leads().filter((r) => r.grade === "Hot").length, "Hot leads"],
  ]) {
    const d = el("div", "", "");
    d.append(el("b", "", n), label);
    stats.append(d);
  }
  for (const [n, label] of [
    [people().length, "people met"],
    [late().length, "follow-ups due"],
    [Object.values(team.plans).filter((p) => p.result === "Order or enquiry").length, "orders or enquiries"],
  ]) {
    const d = el("div", "", "");
    d.append(el("b", "", n), label);
    stats.append(d);
  }
  out.push(stats);
  // Orders, from first contact to won.
  const sum = (rows) => {
      const v = rows.reduce((n, r) => n + (r.own?.value || 0), 0);
      return v ? " · " + rupees(v) : "";
    },
    stage = (s) => data.rows.filter((r) => marks[id(r)] === s);
  part(
    "Orders in progress",
    ACTIVE.map((s) => [s, stage(s)])
      .filter(([, rows]) => rows.length)
      .map(([s, rows]) => [
        `${stageName(s)}: ${many(rows.length, "company", "companies")}${sum(rows)}`,
        rows
          .slice(0, 12)
          .map(
            (r) =>
              r.company + (r.own?.value ? ` (${rupees(r.own.value)})` : "") + (r.own?.owner ? `, ${r.own.owner}` : ""),
          )
          .join("; ") + ".",
      ]),
  );
  part(
    "Clients won",
    stage("Won").map((r) => [
      r.company + (r.own?.value ? " · " + rupees(r.own.value) : ""),
      r.own?.owner && "Owner: " + r.own.owner,
      Number.isFinite(r.own?.stock) && `${r.own.stock} kits held for them.`,
      r.follow ? `Ask for the next order on ${short(day(r.follow))}.` : "No date set for the next order.",
    ]),
  );
  const teamParts = teamReport()
    .filter(([, items]) => items.length)
    .map(([title, items]) => {
      const ul = el("ul", "", "");
      ul.append(
        ...items.map((x) => {
          const li = el("li", "", "");
          li.append(x);
          return li;
        }),
      );
      return [el("h2", "", title), ul];
    });
  out.push(...teamParts[0]);
  const chosen = list.filter((e) => evMarks[e.name] === "Going"),
    focus = chosen.length ? chosen : top;
  const week = add(today(), 7),
    todo = focus
      .flatMap((e) =>
        steps(e)
          .filter(([d]) => d <= week)
          .slice(0, 1)
          .map(([d, t]) => [d, e, t]),
      )
      .sort((a, b) => a[0] - b[0]);
  part(
    chosen.length ? "Do this week for events you marked Going" : "Do this week for the best events",
    todo.map(([d, e, t]) => [
      `${+d === +today() ? "Now" : short(d)}: ${e.name}`,
      t + ".",
      e.contact && "Contact: " + e.contact,
    ]),
  );
  part(
    "Best events to attend",
    top.map((e) => {
      const r = rate(e);
      return [
        `${e.name} · score ${r.points}`,
        [when(e), e.city, e.venue].filter(Boolean).join(" · "),
        "Who will be there: " + e.who + ".",
        (e.official ? "" : "Confirm the date first. ") + "Why: " + r.why.join(", ") + ".",
      ];
    }),
  );
  part(
    "Trips that cover several events",
    trips(list).map((g) => [
      `${g[0].city}, ${short(day(g[0].start))} to ${short(
        day(
          g
            .map((e) => e.end)
            .sort()
            .at(-1),
        ),
      )}: ${g.length} events`,
      byScore(g)
        .slice(0, 5)
        .map((e) => `${e.name} (${when(e)})`)
        .join("; ") + ".",
    ]),
  );
  part(
    "Companies to contact first",
    toContact()
      .slice(0, 10)
      .map((r) => [`${r.company} · ${r.grade} ${r.score}`, r.signals.join(" + ") + ". " + r.title]),
  );
  const cities = new Map();
  for (const e of list) cities.set(e.city, (cities.get(e.city) || 0) + 1);
  part(
    "Events by city",
    [...cities].sort((a, b) => b[1] - a[1]).map(([c, n]) => [`${c}: ${n}`]),
  );
  part(
    "Just spotted in the news, not checked yet",
    (data.events.news || [])
      .filter((n) => !$("rpCity").value || n.city === $("rpCity").value)
      .slice(0, 10)
      .map((n) => [n.title, [n.city, n.start && when(n), n.source].filter(Boolean).join(" · ")]),
  );
  $("rpOut").replaceChildren(...out, ...teamParts.slice(1).flat());
  showSync();
  $("rpMeta").textContent =
    `${$("rpCity").value || "South India"}, ${short(today())} to ${short(add(today(), +$("rpDays").value))}. Events without a confirmed date are left out. Updated ${new Date(data.updated).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`;
}
async function refresh(byHand) {
  // A background update must not wipe a note that someone is writing.
  if (
    !byHand &&
    (document.querySelector("#list form, #tdList form") || typing() || $("settings").contains(document.activeElement))
  )
    return;
  $("re").disabled = true;
  $("re").textContent = "Getting them…";
  try {
    await load();
    if (byHand || !typing()) {
      draw();
      drawEvents();
      drawReport();
    }
    resend();
    sync();
  } catch (e) {
    $("meta").textContent = "Could not refresh. " + (e.status ? e.message : "Check your connection and try again.");
  }
  $("re").disabled = false;
  $("re").textContent = "Get the newest leads";
}
// Filters survive a refresh of the page, in this tab only.
const FILTERS = [
  "q",
  "sector",
  "place",
  "own",
  "size",
  "occ",
  "fest",
  "rsPeriod",
  "st",
  "sort",
  "evQ",
  "evCity",
  "evKind",
  "evFit",
  "evSt",
  "evSort",
  "rpDays",
  "rpCity",
  "rpWho",
];
function saveFilters() {
  try {
    sessionStorage.filters = JSON.stringify({ cat, ...Object.fromEntries(FILTERS.map((i) => [i, $(i).value])) });
  } catch {}
}
function restoreFilters() {
  let f = {};
  try {
    f = JSON.parse(sessionStorage.filters || "{}");
  } catch {}
  if (f.cat) cat = f.cat === "best" ? "Hot" : f.cat;
  for (const i of FILTERS)
    if (f[i] !== undefined) {
      $(i).value = f[i];
      if ($(i).selectedIndex === -1) $(i).selectedIndex = 0;
    }
  if (!can("all")) $("own").value = ""; // this choice is hidden for them
}
addEventListener("pagehide", () => {
  if (data) saveFilters();
});
let signedName = ""; // set for people with a sign-in of their own
function signedAs(m) {
  logoutAfter = m.logout;
  signedName = m.name || "";
  if (signedName) me = signedName;
  allowedTo = new Set(m.rights);
}
/** Hide what this person may not use. */
function showRights() {
  for (const [i, right] of [
    ["addLead", "add"],
    ["csv", "export"],
    ["evCsv", "export"],
    ["rpMenu", "export"],
    ["tdShare", "export"],
    ["tabReport", "report"],
    ["askForm", "ai"],
    ["askTry", "ai"],
    ["rpTeam", "events"],
  ])
    $(i).hidden = !can(right);
  $("tabChats").hidden = !data.wa;
  countChats();
  $("toCrm").hidden = !(can("export") && can("crm") && data.crm);
}
async function start() {
  await load();
  $("wait").hidden = $("login").hidden = true;
  $("app").hidden = false;
  showRights();
  // The lists of places, cities and people are filled by the first drawing, so a saved choice can only be put back after it.
  draw();
  drawEvents(true);
  drawReport(true);
  restoreFilters();
  draw();
  later.events = later.report = true;
  show(location.hash.slice(1));
  resend();
  sync();
  setInterval(refresh, 30 * 60 * 1000);
}
$("login").querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const b = $("login").querySelector("button");
  $("err").textContent = "Opening…";
  b.disabled = true;
  try {
    await api("/login", { proof: await proof($("pw").value) });
    signedAs(await api("/me"));
    $("pw").value = "";
    await start();
    $("err").textContent = "";
  } catch (x) {
    $("err").textContent = x.status
      ? x.message
      : x instanceof TypeError
        ? "The server could not be reached. Check your connection."
        : x.message;
  }
  b.disabled = false;
};
$("out").onclick = $("outPhone").onclick = async () => {
  if (
    (unsent.size || toSend().length) &&
    !confirm(
      "Some notes have not reached the server yet. They stay on this computer until you sign in again. Sign out?",
    )
  )
    return;
  try {
    await api("/logout", {});
    signedOut("You are signed out.");
  } catch {
    $("meta").textContent = "Could not sign out. Check your connection and try again.";
    show("signals");
  }
};
$("idle").lastChild.onclick = () => {
  active = true;
  api("/touch", {}).catch(() => {});
  $("idle").hidden = true;
};
// A refresh of the page continues the same sign-in.
async function resume() {
  let said = "";
  try {
    said = sessionStorage.said || "";
    delete sessionStorage.said;
  } catch {}
  try {
    signedAs(await api("/me"));
    await start();
  } catch (e) {
    // No answer is not a sign-out: wait for the server instead of asking for the password again.
    if (!e.status || e.status >= 500) {
      if (data) return;
      try {
        if (said) sessionStorage.said = said;
      } catch {}
      $("wait").textContent =
        e.status || e instanceof TypeError ? "The server could not be reached. Trying again…" : e.message;
      setTimeout(resume, 5000);
      return;
    }
    $("wait").hidden = true;
    $("app").hidden = true;
    $("login").hidden = false;
    $("pw").focus();
    $("err").textContent = said || (e.message === "Please sign in." ? "" : e.message);
  }
}
$("re").onclick = () => refresh(true);
for (const i of [...PICKS, "sort"])
  $(i).oninput = () => {
    limit = 15;
    draw();
  };
$("st").oninput = () => {
  limit = 15;
  if ($("st").value !== "open") cat = "all";
  draw();
};
// Clears the other filters, so that the number on the button is what appears.
function showDue() {
  only = null;
  for (const i of PICKS) $(i).value = "";
  $("st").value = "due";
  $("st").oninput();
  show("signals");
}
$("due").lastChild.onclick = showDue;
$("more").onclick = () => {
  limit += 15;
  draw();
};
for (const i of ["evQ", "evCity", "evKind", "evFit", "evSt", "evSort"]) $(i).oninput = () => drawEvents();
for (const i of ["rpDays", "rpCity"]) $(i).oninput = () => drawReport();
$("tabToday").onclick = () => show("today");
$("focus").lastChild.onclick = () => {
  only = null;
  if (!$("st").value) $("st").value = "open";
  draw();
};
$("tabSignals").onclick = () => show("signals");
$("tabEvents").onclick = () => show("events");
$("tabChats").onclick = () => show("chats");
$("tabReport").onclick = () => show("report");
$("tabSettings").onclick = () => show("settings");
/** The chosen filters in words, for the audit log. */
function filterWords() {
  const f = [
    only && only.label,
    cat !== "all" && title(cat.replace("group ", "")),
    ...[...PICKS, "st"].map(
      (i) => $(i).value && `${$(i).ariaLabel}: ${$(i).selectedOptions?.[0]?.textContent || $(i).value}`,
    ),
  ];
  return f.filter(Boolean).join("; ");
}
/** The server writes every download in the audit log first, and refuses it if this person may not download. */
async function download(what, name, cols, rows, filters = "") {
  try {
    await api("/export", { what, count: rows.length, filters });
  } catch (x) {
    return tellAll(x.status ? x.message : "The server could not be reached, so nothing was downloaded.");
  }
  // A phone number may start with a plus sign. Anything else that a spreadsheet could run as a formula gets a ' in front.
  const cell = (v) => {
    const s = String(v ?? "");
    return '"' + (/^\+?[\d\s()-]+$/.test(s) ? s : s.replace(/^[=+\-@\t\r]/, "'$&")).replace(/"/g, '""') + '"';
  };
  const text =
    "\ufeff" + [cols, ...rows.map((r) => cols.map((c) => r[c]))].map((r) => r.map(cell).join(",")).join("\r\n");
  save(name, text, "text/csv");
}
function save(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const LEAD_COLS = [
  "grade",
  "score",
  "company",
  "sector",
  "employees",
  "size",
  "occasion",
  "budget_min",
  "budget_max",
  "ask",
  "signals",
  "why",
  "title",
  "source",
  "date",
  "url",
  "find_contact",
];
const EVENT_COLS = [
  "name",
  "score",
  "start",
  "end",
  "city",
  "venue",
  "kind",
  "fit",
  "who",
  "organiser",
  "contact",
  "official",
  "note",
  "url",
  "status",
  "owner",
  "follow",
  "result",
  "notes",
];
const eventRows = (list) =>
  list.map((e) => ({
    ...e,
    score: rate(e).points,
    status: evMarks[e.name] || "To decide",
    owner: planOf(e).owner,
    follow: planOf(e).follow,
    result: planOf(e).result,
    notes: planOf(e).note,
  }));
const LEAD_FILE = [
  "company",
  "status",
  "follow_up",
  "loss_reason",
  "contact_checked",
  "contact_name",
  "job_title",
  "owner",
  "order_value",
  "kits_held",
  "team_notes",
  "message",
  "phone",
  "email",
  "website",
  "public_people",
  "public_phones",
  "public_emails",
  "places",
  ...LEAD_COLS.filter((c) => c !== "company"),
];
const leadRows = (list) =>
  list.map((r) => ({
    ...r,
    status: stageName(marks[id(r)]),
    employees: r.staff?.count,
    occasion: r.offer?.occasion,
    budget_min: r.offer?.min || "",
    budget_max: r.offer?.max || "",
    loss_reason: r.own?.lost?.reason,
    contact_checked: checkedAt(r) ? iso(new Date(checkedAt(r))) : "",
    follow_up: r.follow,
    contact_name: r.own?.name,
    job_title: r.own?.role,
    owner: r.own?.owner,
    order_value: r.own?.value,
    kits_held: r.own?.stock,
    team_notes: (r.own?.notes || []).map((n) => `${iso(new Date(n.at))} ${n.by || ""}: ${n.text}`).join(" | "),
    message: r.sheet?.line,
    phone: r.sheet?.phone,
    email: r.sheet?.email,
    website: r.own?.site || r.found?.site,
    public_phones: r.found?.phones?.map((x) => x.value).join(", "),
    public_emails: r.found?.emails?.map((x) => x.value).join(", "),
    public_people: r.found?.people?.map((x) => `${x.name}, ${x.role}`).join("; "),
    signals: r.signals.join(", "),
    places: (r.places || []).join(", "),
  }));
$("csv").onclick = () => download("Leads", "leads.csv", LEAD_FILE, leadRows(shown()), filterWords());
$("toCrm").onclick = async () => {
  const rows = shown().filter((r) => r.id);
  if (!confirm(`Send ${many(rows.length, "lead", "leads")} to your connected CRM? Each one arrives as a new company.`))
    return;
  try {
    let sent = 0;
    for (let i = 0; i < rows.length; i += 1000) {
      const ids = rows.slice(i, i + 1000).map((r) => r.id);
      sent += (await api("/export", { what: "Leads to the CRM", count: ids.length, filters: filterWords(), ids })).sent;
    }
    tellAll(`${many(sent, "lead is", "leads are")} on the way to your CRM.`);
  } catch (x) {
    tellAll(x.status ? x.message : "The server could not be reached.");
  }
};
$("evCsv").onclick = () => download("Events", "south-india-events.csv", EVENT_COLS, eventRows(shownEvents()));
$("rpEvents").onclick = () =>
  download("Events report", "events-report.csv", EVENT_COLS, eventRows(byScore(inReport())));
$("rpLeads").onclick = () => download("All companies", "companies-report.csv", LEAD_FILE, leadRows(leads()));
$("rpIcs").onclick = () => {
  const going = inReport().filter((e) => evMarks[e.name] === "Going");
  calendar(going.length ? going : byScore(inReport()).slice(0, 10), "events.ics");
};
$("rpPdf").onclick = async () => {
  document.querySelector(".menu").open = false;
  try {
    await api("/export", { what: "Report as PDF", count: 1 });
    print();
  } catch (x) {
    tellAll(x.status ? x.message : "The server could not be reached.");
  }
};
addEventListener("click", (e) => {
  const m = document.querySelector(".menu");
  if (m.open && !m.contains(e.target)) m.open = false;
});
addEventListener("keydown", (e) => {
  const m = document.querySelector(".menu");
  if (e.key === "Escape" && m.open) {
    m.open = false;
    m.querySelector("summary").focus();
  }
});

// A company the team found itself: a referral, a walk-in or someone from their network.
function addForm(start = {}) {
  const form = el("form", "card grid", ""),
    said = el("div", "wide", ""),
    head = el("div", "acts wide", ""),
    [cBox, company] = field("Company", "input", start.company, () => {}),
    [cityBox, city] = field("City", "input", start.city, () => {});
  head.append(
    el("span", "soft", "Add one company here, or bring in a whole list."),
    button("Import a list from a spreadsheet", importForm),
  );
  if (!start.company) form.append(head);
  company.required = true;
  company.maxLength = 100;
  city.maxLength = 60;
  form.append(cBox, cityBox);
  const [sBox, sector] = field(
    "Industry",
    "select",
    start.sector || "Other companies",
    () => {},
    [...new Set(["Technology", HEALTH, LEARN, HOMES, WORKS, SHOPS, STAY, "Banks and finance", "Other companies"])].map(
      (s) => [s, s],
    ),
  );
  form.append(sBox);
  const [fBox, source] = field("How you found them", "input", start.source, () => {});
  source.maxLength = 200;
  form.append(fBox);
  const at = contactFields(form, start, []),
    [nBox, note] = field("Note", "textarea", start.note, () => {});
  note.maxLength = 1000;
  nBox.classList.add("wide");
  form.append(nBox);
  const acts = el("div", "acts wide", ""),
    go = el("button", "main", "Save lead");
  said.setAttribute("role", "status");
  acts.append(
    go,
    button("Close without saving", () => $("addBox").replaceChildren()),
    said,
  );
  form.append(acts);
  let sure = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = true;
    said.textContent = "Saving…";
    try {
      const a = await api("/lead/add", {
        company: company.value,
        city: city.value,
        sector: sector.value,
        source: source.value,
        note: note.value,
        by: me,
        owner: me,
        sure,
        ...Object.fromEntries(Object.entries(at).map(([k, x]) => [k, x.value])),
      });
      await load();
      $("addBox").replaceChildren();
      const r = data.rows.find((x) => x.id === a.row.id) || a.row;
      only = { label: r.company, ids: new Set([id(r)]) };
      cat = "all";
      for (const i of [...PICKS, "st"]) $(i).value = "";
      draw();
      drawReport();
      show("signals");
      tellAll(
        a.existed
          ? `${r.company} was already in your list. Anything new was added to it.`
          : `${r.company} is now in your leads.`,
      );
    } catch (x) {
      said.textContent = x.status ? x.message : "The server could not be reached. Try again.";
      go.disabled = false;
      const twins = (x.answer?.twins || []).map((t) => data.rows.find((r) => r.id === t.id)).filter(Boolean);
      if (x.answer?.twins) {
        const pick = el("div", "acts", "");
        pick.append(
          ...twins.map((r) =>
            button(`Show ${r.company}`, () => {
              $("addBox").replaceChildren();
              openLead(r, "");
            }),
          ),
          button("It is a different company, add it", () => {
            sure = true;
            form.requestSubmit();
          }),
        );
        said.append(pick);
      }
    }
  };
  $("addBox").replaceChildren(form);
  show("signals");
  scrollTo(0, 0);
  (start.company ? at.phone : company).focus();
}
$("addLead").onclick = () => addForm();
