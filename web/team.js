// Team notes for events: owner, notes, result, people met and follow-ups. Uses the helpers in app.js.
// They are kept on the app's server, so everyone who signs in sees them. A copy here covers times without a connection.
let team = { plans: {}, people: {}, members: {}, ...kept.get("team", {}) },
  me = "",
  lessons = null,
  syncState = "",
  pipeline = null,
  syncing = false;
try {
  me = localStorage.me || "";
} catch {}
let unsent = new Set(kept.get("unsent", [])),
  edits = kept.get("edits", {}); // "edits": which boxes were changed in each entry not sent yet
// Marks made before team notes existed.
for (const [name, status] of Object.entries(evMarks))
  if (status && !team.plans[name]) {
    team.plans[name] = { status, at: 1 };
    unsent.add("plans|" + name);
  }
const RESULTS = ["Order or enquiry", "Good contacts", "Not useful"];
const openPlans = new Set(),
  drafts = {};

function keep() {
  for (const [name, p] of Object.entries(team.plans)) evMarks[name] = p.status || "";
  kept.set("team", team);
  kept.set("eventMarks", evMarks);
  kept.set("unsent", [...unsent]);
  kept.set("edits", edits);
  lessons = null;
}
let timer;
function change(kind, key, values) {
  if (!can("events")) return tellAll("Your user type may not change this.");
  const old = team[kind][key] || {},
    k = kind + "|" + key;
  if (team[kind][key] && (!unsent.has(k) || edits[k]))
    edits[k] = [...new Set([...(edits[k] || []), ...Object.keys(values)])];
  // Always newer than the copy it replaces, even if another computer's clock runs ahead.
  team[kind][key] = { ...old, ...values, by: me, at: Math.max(Date.now(), (old.at || 0) + 1) };
  unsent.add(kind + "|" + key);
  keep();
  clearTimeout(timer);
  timer = setTimeout(sync, 1500);
}
const people = () =>
  Object.entries(team.people)
    .filter(([, p]) => !p.gone)
    .map(([key, p]) => ({ ...p, key }));
const planOf = (e) => team.plans[e.name] || {};
const members = () =>
  Object.entries(team.members)
    .filter(([, m]) => !m.gone)
    .map(([key, m]) => ({ ...m, key }))
    .sort((a, b) => a.name.localeCompare(b.name));
// The team list, plus anyone who still owns work after leaving it.
const names = () =>
  [
    ...new Set(
      [
        ...members().map((m) => m.name),
        ...Object.values(team.plans).map((p) => p.owner),
        ...people().map((p) => p.owner),
      ].filter(Boolean),
    ),
  ].sort();

async function sync() {
  if (!data || syncing) return;
  syncing = true;
  const sent = [...unsent]
    .map((k) => {
      const [kind, ...rest] = k.split("|"),
        key = rest.join("|");
      return { k, kind, key, value: team[kind][key] };
    })
    .filter((x) => x.value)
    .slice(0, 200);
  try {
    const pack = (kind) =>
      sent
        .filter((x) => x.kind === kind)
        .map((x) => ({ ...x.value, key: x.key, ...(edits[x.k] && { only: edits[x.k] }) }));
    const answer = await api("/team", { plans: pack("plans"), people: pack("people"), members: pack("members") });
    for (const x of sent)
      if (team[x.kind][x.key].at === x.value.at) {
        unsent.delete(x.k);
        delete edits[x.k];
      }
    let fresh = false;
    for (const kind of Object.keys(team))
      for (const { key, ...value } of answer.team[kind] || []) {
        const mine = team[kind][key];
        if (unsent.has(kind + "|" + key) || (mine && mine.at > value.at)) continue;
        if (JSON.stringify(mine) !== JSON.stringify(value)) {
          team[kind][key] = value;
          fresh = true;
        }
      }
    // Anything kept only here, for example from the old address, still has to be sent.
    for (const kind of Object.keys(team)) {
      const there = new Set(answer.team[kind].map((x) => x.key));
      for (const key in team[kind])
        if (!there.has(key) && team[kind][key].at && !sent.some((x) => x.k === kind + "|" + key))
          unsent.add(kind + "|" + key);
    }
    if (!pipeline) fresh = true;
    pipeline = answer.team.pipeline || null;
    keep();
    syncState = "Shared with everyone who signs in to this app.";
    if (fresh && !typing()) {
      draw();
      drawEvents();
      drawReport();
    }
  } catch {
    syncState = "Not shared yet. The app will try again by itself.";
  }
  syncing = false;
  showSync();
  if (unsent.size && syncState.startsWith("Shared")) {
    clearTimeout(timer);
    timer = setTimeout(sync, 1500);
  }
}
const typing = () =>
  /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) &&
  !!document.activeElement.closest("#evList, #rpOut, #list form, #tdList form, #tdFollow form, #addBox");
function showSync() {
  $("rpSync").textContent = syncState || "Getting the team's notes…";
}

// What the team's own choices and results say about a type of event or a city.
const worth = (name, p) =>
  (({ "Order or enquiry": 4, "Good contacts": 2, "Not useful": -3 })[p.result] ??
    { Going: 1, Contacted: 1, Skipped: -1 }[p.status] ??
    0) + Math.min(2, people().filter((x) => x.event === name).length / 2);
function learned(e) {
  if (!lessons) {
    lessons = { own: {}, sum: {} };
    for (const o of events()) {
      const p = team.plans[o.name];
      if (!p) continue;
      const v = worth(o.name, p);
      if (!v) continue;
      lessons.own[o.name] = v;
      for (const g of [o.kind, o.city]) {
        const s = (lessons.sum[g] ||= { n: 0, v: 0 });
        s.n++;
        s.v += v;
      }
    }
  }
  const own = lessons.own[e.name] || 0;
  return [
    [e.kind, 10, `${e.kind} events`],
    [e.city, 6, `events in ${e.city}`],
  ].flatMap(([g, most, text]) => {
    const s = lessons.sum[g];
    if (!s) return [];
    const n = s.n - (own ? 1 : 0); // an event must not raise its own score
    if (n < 2) return []; // one event is not a pattern
    const p = Math.round(Math.max(-most, Math.min(most, ((s.v - own) / (n + 2)) * 5)));
    return p
      ? [
          [
            p,
            `${p > 0 ? "+" : "−"}${Math.abs(p)} because your team ${p > 0 ? "does well with" : "gets little from"} ${text}`,
          ],
        ]
      : [];
  });
}

function field(label, tag, value, set, options) {
  const box = el("label", "field", label),
    x = el(tag, "", "");
  if (options) for (const [v, t] of options) x.add(new Option(t, v));
  x.value = value || "";
  x.onchange = () => set(x.value.trim());
  box.append(x);
  return [box, x];
}
const who = (value, set) =>
  field("Owner", "select", value, set, [
    ["", names().length ? "Nobody yet" : "Add your team in Report"],
    ...names().map((n) => [n, n]),
  ])[0];
function drawTeam() {
  const list = members(),
    choose = (box, first, all) => {
      const was = box.value;
      box.replaceChildren(new Option(first, ""), ...all.map((n) => new Option(n)));
      box.value = all.includes(was) ? was : "";
    };
  $("rpTeam").firstChild.textContent = list.length
    ? `Your team (${list.length}): add or remove people`
    : "Your team: add your staff and partners here first";
  $("teamList").replaceChildren(
    ...list.map((m) => {
      const box = el("div", "person", ""),
        act = el("div", "acts", "");
      act.append(
        button("Remove " + m.name, () => {
          change("members", m.key, { gone: true });
          redraw();
        }),
      );
      box.append(el("div", "", m.name + ", " + m.role.toLowerCase()), act);
      return box;
    }),
  );
  $("meBox").hidden = !list.length || !!signedName;
  choose(
    $("me"),
    "Choose your name",
    list.map((m) => m.name),
  );
  $("me").value = list.some((m) => m.name === me) ? me : "";
  choose($("rpWho"), "Everyone", names());
}
function redraw() {
  drawEvents();
  drawReport();
}
function button(text, act) {
  const b = el("button", "", text);
  b.type = "button";
  b.onclick = act;
  return b;
}
function dated(label, value, set) {
  const [box, x] = field(label, "input", "", set);
  x.type = "date";
  x.value = value || "";
  return box;
}

function teamPlan(e) {
  if (!can("events")) return el("div", "team", "");
  const p = planOf(e),
    box = el("div", "team", ""),
    grid = el("div", "grid", ""),
    put = (k) => (v) => change("plans", e.name, { [k]: v });
  const [result] = field("Result", "select", p.result, put("result"), [
    ["", "Not known yet"],
    ...RESULTS.map((r) => [r, r]),
  ]);
  const [note, area] = field("Notes", "textarea", p.note, put("note"));
  area.maxLength = 900;
  note.classList.add("wide");
  grid.append(who(p.owner, put("owner")), dated("Next follow-up", p.follow, put("follow")), result, note);
  const list = el("div", "", ""),
    again = () => {
      const met = people().filter((x) => x.event === e.name);
      list.replaceChildren(
        el("p", "name", met.length ? `People met (${met.length})` : "People met"),
        ...met.map((x) => personLine(x, again)),
      );
    };
  again();
  box.append(grid, list, personForm(e.name, again));
  return box;
}
function personLine(p, again) {
  const box = el("div", "person", ""),
    act = el("div", "acts", "");
  const late = p.next && !p.done && day(p.next) < today();
  box.append(
    el("div", "", [p.name, p.role, p.company].filter(Boolean).join(", ")),
    el(
      "div",
      late ? "hot" : "soft",
      [
        p.done ? "Followed up" : p.next ? (late ? "Late, was due " : "Follow up ") + short(day(p.next)) : "",
        p.owner && "Owner: " + p.owner,
        p.phone,
        p.email,
        p.note,
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  const open = (text, href) => {
    const a = el("a", "", text);
    a.href = href;
    if (href.startsWith("https:")) {
      a.target = "_blank";
      a.rel = "noreferrer";
    }
    act.append(a);
  };
  const hello = `Hi ${p.name.split(" ")[0]}, it was good to meet you${p.event ? " at " + p.event : ""}. When is a good time to talk this week?`;
  if (dial(p.phone)) {
    open("Call", "tel:+" + dial(p.phone));
    open("WhatsApp", "https://wa.me/" + dial(p.phone) + "?text=" + encodeURIComponent(hello));
  }
  if (/^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(p.email || ""))
    open(
      "Email",
      `mailto:${encodeURIComponent(p.email).replace("%40", "@")}?subject=${encodeURIComponent("Good to meet you" + (p.event ? " at " + p.event : ""))}&body=${encodeURIComponent(hello)}`,
    );
  if (!p.done)
    act.append(
      button("Mark as followed up", () => {
        change("people", p.key, { done: true });
        again();
      }),
    );
  act.append(
    button("Remind in a week", () => {
      change("people", p.key, { done: false, next: iso(add(today(), 7)) });
      again();
    }),
  );
  act.append(
    button("Remove this person", () => {
      change("people", p.key, { gone: true });
      again();
    }),
  );
  if (p.company)
    act.append(
      button("Add to leads", () =>
        addForm({
          company: p.company,
          name: p.name,
          role: p.role,
          phone: p.phone,
          email: p.email,
          note: p.note,
          source: p.event && "Met at " + p.event,
          city: events().find((e) => e.name === p.event)?.city,
        }),
      ),
    );
  box.append(
    act,
    giftflow("person", p.key, {
      name: p.name,
      phone: p.phone,
      email: p.email,
      company: p.company,
      note: [p.role, p.event && "Met at " + p.event, p.note].filter(Boolean).join(". "),
      city: events().find((e) => e.name === p.event)?.city,
    }),
  );
  return box;
}
function personForm(event, again) {
  const form = el("form", "grid", ""),
    d = (drafts[event] ||= {}),
    inputs = {};
  for (const [k, label, type, need] of [
    ["name", "Name", "text", true],
    ["company", "Company", "text"],
    ["role", "Job title", "text"],
    ["phone", "Phone", "tel"],
    ["email", "Email", "email"],
    ["note", "What they need", "text"],
  ]) {
    const [box, x] = field(label, "input", d[k], () => {});
    x.type = type;
    x.required = !!need;
    x.maxLength = 200;
    x.oninput = () => {
      d[k] = x.value;
    };
    inputs[k] = x;
    form.append(box);
  }
  const b = el("button", "main", "Add person");
  form.append(b);
  form.onsubmit = (s) => {
    s.preventDefault();
    const e = events().find((o) => o.name === event),
      start = e?.end && day(e.end) > today() ? day(e.end) : today();
    const p = Object.fromEntries(Object.entries(inputs).map(([k, x]) => [k, x.value.trim()]));
    if (!p.name) return;
    change("people", crypto.randomUUID(), {
      ...p,
      event,
      owner: me || planOf({ name: event }).owner || "",
      next: iso(add(start, 1)),
      done: false,
    });
    drafts[event] = {};
    for (const k in d) delete d[k];
    for (const x of Object.values(inputs)) x.value = "";
    again();
    inputs.name.focus();
  };
  return form;
}

const mine = (o) => !$("rpWho").value || o === $("rpWho").value;
const late = () =>
  people()
    .filter((p) => !p.done && p.next && day(p.next) <= today() && mine(p.owner))
    .sort((a, b) => (a.next < b.next ? -1 : 1));
const plansDue = () =>
  Object.entries(team.plans).filter(
    ([, p]) => p.follow && p.status !== "Skipped" && day(p.follow) <= today() && mine(p.owner),
  );
// The team's part of the report. Each item is a heading and a list of ready elements.
function teamReport() {
  drawTeam();
  const parts = [],
    text = (name, ...rest) => {
      const b = el("div", "", "");
      b.append(el("div", "name", name), ...rest.filter(Boolean).map((t) => el("p", "soft", t)));
      return b;
    };
  const again = () => drawReport(),
    due = late(),
    plans = plansDue();
  parts.push([
    "To do today",
    [
      ...due.map((p) => personLine(p, again)),
      ...plans.map(([name, p]) => {
        const b = text("Event follow-up: " + name, p.owner && "Owner: " + p.owner, p.note),
          a = el("div", "acts", "");
        a.append(
          button("Mark as followed up", () => {
            change("plans", name, { follow: "" });
            again();
          }),
          button("Remind in a week", () => {
            change("plans", name, { follow: iso(add(today(), 7)) });
            again();
          }),
        );
        b.append(a);
        return b;
      }),
    ],
  ]);
  if (!parts[0][1].length) parts[0][1] = [text("Nothing is due today.")];
  const coming = people()
    .filter((p) => !p.done && p.next && day(p.next) > today() && mine(p.owner))
    .sort((a, b) => (a.next < b.next ? -1 : 1));
  parts.push(["Coming follow-ups", coming.slice(0, 15).map((p) => personLine(p, again))]);
  parts.push([
    "Who is doing what",
    names().map((n) => {
      const own = Object.values(team.plans).filter((p) => p.owner === n),
        met = people().filter((p) => p.owner === n);
      const slow = met.filter((p) => !p.done && p.next && day(p.next) < today()).length;
      return text(
        [
          n,
          members()
            .find((m) => m.name === n)
            ?.role.toLowerCase(),
        ]
          .filter(Boolean)
          .join(", "),
        `${own.filter((p) => p.status !== "Skipped").length} events, ${met.length} people met, ${met.filter((p) => p.done).length} followed up` +
          (slow ? `, ${slow} late` : "") +
          ".",
      );
    }),
  ]);
  if (pipeline) {
    parts.push([
      "Company pipeline",
      [
        text(
          Object.entries(pipeline.status)
            .map(([s, n]) => `${s === "To review" ? "New" : stageName(s)}: ${n}`)
            .join(" · "),
        ),
      ],
    ]);
    parts.push([
      "Signals that bring replies",
      Object.entries(pipeline.signals)
        .filter(([, s]) => s.tried >= 3)
        .sort((a, b) => b[1].good / b[1].tried - a[1].good / a[1].tried)
        .map(([name, s]) => text(name, `${s.good} of ${s.tried} contacted companies replied or went further.`)),
    ]);
  }
  const kinds = {};
  for (const e of events()) {
    const v = learned({ name: "", kind: e.kind, city: e.city });
    for (const [, why] of v) kinds[why] = 1;
  }
  parts.push([
    "What the app has learned from your team",
    Object.keys(kinds).length
      ? Object.keys(kinds).map((w) => text("Score " + w + "."))
      : [
          text(
            "Not enough yet.",
            "Mark events and choose a result after each visit. Two or more of the same type or city start to move the scores.",
          ),
        ],
  ]);
  parts.push([
    "What changed in the events list",
    (data.events.changes || []).slice(0, 10).map((c) => text(c.name, `${short(day(c.on))}: ${c.what}.`)),
  ]);
  return parts;
}
function summary() {
  const list = inReport(),
    going = list.filter((e) => evMarks[e.name] === "Going"),
    pick = going.length ? going : byScore(list).slice(0, 3),
    met = people();
  return [
    `Events update, ${short(today())}`,
    `${many(going.length, "event", "events")} marked Going in the next ${$("rpDays").value} days. ${many(met.length, "person", "people")} met, ${many(met.filter((p) => !p.done && p.next && day(p.next) < today()).length, "follow-up", "follow-ups")} late.`,
    going.length ? "Going to:" : "Best events coming up:",
    ...pick
      .slice(0, 5)
      .map(
        (e) =>
          `- ${e.name}, ${e.city}, ${when(e)}${e.official ? "" : " (date to confirm)"}${planOf(e).owner ? ", " + planOf(e).owner : ""}`,
      ),
    "Companies to contact first:",
    ...toContact()
      .slice(0, 5)
      .map((r) => `- ${r.company}: ${r.signals.join(", ").toLowerCase()}`),
  ].join("\n");
}
const PEOPLE_COLS = ["name", "company", "role", "phone", "email", "event", "owner", "next", "done", "note"];
$("me").onchange = () => {
  me = $("me").value;
  try {
    localStorage.me = me;
  } catch {}
  drawReport();
  tellAll(me ? `Notes and new contacts are now saved under ${me}.` : "No name chosen.");
};
$("teamForm").onsubmit = (s) => {
  s.preventDefault();
  const name = $("teamName").value.trim().replace(/\s+/g, " ");
  if (!name) return;
  // The same name typed again corrects the role instead of adding a second person.
  const old = members().find((m) => m.name.toLowerCase() === name.toLowerCase());
  change("members", name.toLowerCase(), { name: old?.name || name, role: $("teamRole").value, gone: false });
  $("teamName").value = "";
  redraw();
  $("teamName").focus();
};
$("rpWho").oninput = () => drawReport();
$("rpPeople").onclick = () =>
  download(
    "People met",
    "people-met.csv",
    PEOPLE_COLS,
    people().map((p) => ({ ...p, done: p.done ? "Yes" : "No" })),
  );
$("rpCopy").onclick = async () => {
  try {
    await api("/export", { what: "Short summary, copied", count: 1 });
    await navigator.clipboard.writeText(summary());
    $("rpCopy").textContent = "Copied";
  } catch {
    $("rpCopy").textContent = "Could not copy";
  }
  setTimeout(() => {
    $("rpCopy").textContent = "Copy short summary";
  }, 2000);
};
keep();
setInterval(
  () => {
    if (!document.hidden) sync();
  },
  2 * 60 * 1000,
);
