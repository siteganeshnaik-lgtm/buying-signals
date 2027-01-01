// The Today page: whom to contact now, gifting dates, reach and gaps. Also the ranking, the advice and the AI writer that other pages use.
const HEALTH = "Hospitals and health",
  LEARN = "Schools and colleges",
  HOMES = "Real estate",
  WORKS = "Factories and engineering",
  SHOPS = "Shops and consumer brands",
  STAY = "Hotels and travel";
const STATES = {
  "Tamil Nadu": [
    "Chennai",
    "Coimbatore",
    "Hosur",
    "Madurai",
    "Tiruchirappalli",
    "Vellore",
    "Salem",
    "Tiruppur",
    "Erode",
    "Thanjavur",
    "Tirunelveli",
    "Puducherry",
  ],
  Kerala: ["Kochi", "Thiruvananthapuram", "Kozhikode", "Thrissur", "Kollam", "Kannur"],
  Karnataka: ["Bengaluru", "Mysuru", "Mangaluru", "Hubballi", "Belagavi", "Davanagere"],
  Telangana: ["Hyderabad", "Warangal"],
  "Andhra Pradesh": ["Visakhapatnam", "Vijayawada", "Tirupati", "Guntur", "Nellore"],
};
// [date, name, days before it to start, types of organisation or null for all, states or null for all]. Festival dates checked for 2027.
const DATES = [
  ["2027-01-01", "New Year", 40],
  ["2027-01-15", "Pongal and Sankranti", 40, null, ["Tamil Nadu", "Telangana", "Andhra Pradesh", "Karnataka"]],
  ["2027-01-26", "Republic Day", 30, [LEARN, WORKS]],
  ["2027-03-04", "National Safety Day", 45, [WORKS, HOMES]],
  ["2027-03-08", "Women's Day", 45],
  ["2027-03-31", "Financial year end: awards and client gifts", 60],
  ["2027-04-07", "Ugadi", 45, null, ["Karnataka", "Telangana", "Andhra Pradesh"]],
  ["2027-04-14", "Tamil New Year", 45, null, ["Tamil Nadu"]],
  ["2027-04-15", "Vishu", 45, null, ["Kerala"]],
  ["2027-05-09", "Akshaya Tritiya: new homes and shops", 50, [HOMES, SHOPS]],
  ["2027-05-12", "Nurses Day", 50, [HEALTH]],
  ["2027-06-01", "New school year", 75, [LEARN]],
  ["2027-07-01", "Doctors' Day", 50, [HEALTH]],
  ["2027-08-15", "Independence Day", 40],
  ["2027-09-05", "Teachers' Day", 60, [LEARN]],
  ["2027-09-12", "Onam", 60, null, ["Kerala"]],
  ["2027-09-15", "Engineers' Day", 45, [WORKS, HOMES, "Technology"]],
  ["2027-10-08", "Ayudha Puja", 60, [WORKS]],
  ["2027-10-28", "Deepavali", 90],
  ["2027-12-25", "Christmas", 50],
  ["2028-01-01", "New Year", 50],
];

/** The order of the list: the signal's own score, then what this team's results and the company's history add. */
function smart(r) {
  const why = [...(r.points || [])];
  let points = (r.score || 0) + (r.base || 0) / 1000; // the news score only decides between equals
  const give = (p, text) => {
    if (p) {
      points += p;
      why.push(`${p > 0 ? "+" : "−"}${Math.abs(p)} ${text}`);
    }
  };
  if (pipeline) {
    const all = Object.values(pipeline.sectors || {}),
      tried = all.reduce((n, s) => n + s.tried, 0),
      usual = tried ? all.reduce((n, s) => n + s.good, 0) / tried : 0;
    // Counted only after five tries, and pulled towards the usual rate while there are few.
    const learn = (s, most) =>
      s && s.tried >= 5
        ? Math.round(Math.max(-most, Math.min(most, ((s.good + 3 * usual) / (s.tried + 3) - usual) * 40)))
        : 0;
    give(learn(pipeline.sectors?.[r.sector], 10), `from your results with ${(r.sector || "").toLowerCase()}`);
    const best = r.signals
      .map((x) => [learn(pipeline.signals?.[x], 8), x])
      .sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]))[0];
    if (best) give(best[0], `from your results with "${title(best[1]).toLowerCase()}" news`);
  }
  return { points, why };
}
// Hot always comes before Warm, and Warm before Cold. The news date decides between equals.
const LEVEL = { Hot: 2, Warm: 1, Cold: 0 },
  strongest = (rows) =>
    rows
      .map((r) => [smart(r).points, r])
      .sort(
        (a, b) =>
          LEVEL[b[1].grade] - LEVEL[a[1].grade] || b[0] - a[0] || (b[1].date || "").localeCompare(a[1].date || ""),
      )
      .map((x) => x[1]);

/** The city, or the state where the news names no city. */
const cityOf = (r) => {
  const p = r.places || [],
    city = p.filter((x) => !STATES[x]);
  return (
    (city.length ? city.slice(0, 2) : p.slice(0, 1)).join(" and ") +
    (p.length && city.length > 2 ? ` and ${city.length - 2} more` : "")
  );
};
const staffLine = (r) =>
  r.staff?.count
    ? `${r.staff.count.toLocaleString("en-IN")} employees${r.staff.world ? " worldwide" : ""} (${r.staff.from}${r.staff.year ? ", " + r.staff.year : ""})`
    : "size not known";
/** The year a company was founded, as its own website says, and a round birthday that is near. */
const foundedLine = (r) =>
  r.found?.founded ? `founded ${r.found.founded.year}` + (r.birthday ? `, turns ${r.birthday} soon` : "") : "";
/** When somebody last checked the contact: the team, or the app on the company's website. */
const checkedAt = (r) =>
  r.own?.checked?.at ||
  (!r.sheet?.phone && !r.sheet?.email && (r.found?.people?.length || r.found?.phones?.length || r.found?.emails?.length)
    ? r.found.at
    : 0);
const pitchLine = (r) => `${r.offer?.occasion || "Client appreciation"}: ${(r.offer?.gift || "gifts").toLowerCase()}.`;
function budgetLine(r) {
  const o = r.offer;
  if (!o?.each) return o?.count ? `About ${o.count.toLocaleString("en-IN")} kits, from ${o.basis}.` : "";
  const guess = o.each.guess
      ? " This is a market guess" + (can("people") ? ". Type your own kit prices in Settings." : ".")
      : "",
    one = `₹${o.each.min.toLocaleString("en-IN")} to ₹${o.each.max.toLocaleString("en-IN")} a kit`;
  return o.count
    ? `Budget guess: ${rupees(o.min)} to ${rupees(o.max)}, for about ${o.count.toLocaleString("en-IN")} kits (${o.basis}).${guess}`
    : `Budget guess: ${one}. Ask how many people it is for.${guess}`;
}
/** The size of the order in one line, for the card. */
function sizeLine(r) {
  const o = r.offer;
  if (!o?.count) return "";
  const kits = `About ${o.count.toLocaleString("en-IN")} kits`;
  return o.each && o.max ? `${kits}, ${rupees(o.min)} to ${rupees(o.max)}` : kits;
}
/** Festivals and gifting days that are still ahead. */
const festivals = () =>
  DATES.map(([d, name, lead, sectors, states]) => ({
    key: d + "|" + name,
    name,
    on: day(d),
    start: add(day(d), -lead),
    sectors,
    states,
  })).filter((x) => x.on >= today() && x.on - today() < 330 * 864e5);
const fits = (r, x) => (!x.sectors || x.sectors.includes(r.sector)) && inState(r, x.states);
const fitsFestival = (r, key) => {
  const x = festivals().find((f) => f.key === key);
  return !x || fits(r, x);
};
/** The next one that this company may give for and that still leaves time to deliver. */
const nextFestival = (r) => {
  const now = today(),
    x = festivals().find((f) => f.start <= add(now, 14) && f.on - now >= 12 * 864e5 && fits(r, f));
  return x ? `Also pitch for ${x.name}, ${short(x.on)}, ${Math.round((x.on - now) / 864e5)} days from now.` : "";
};

// Ready first messages, one for each occasion. The admin can write their own in Settings; those stay on the server.
const READY = {
  "Diwali and festivals":
    "Hi {name}, {festival} is coming up. We make gift boxes for teams and clients and deliver them to any address in India. Shall I send {company} a few ideas with prices?",
  "Onboarding kits":
    "Hi {name}, I saw that {company} is growing. We put together welcome kits for new joiners and send one to each person before their first day. How do you welcome new people today?",
  "Office opening":
    "Hi {name}, congratulations on the opening. We make kits for the first team and gifts for the guests, ready before the day. Is someone at {company} planning this already?",
  Anniversary:
    "Hi {name}, congratulations to {company} on the milestone. We make gifts for whole teams, with your logo, delivered to each person. Are you planning something for everyone?",
  "Client appreciation":
    "Hi {name}, we help companies thank their best clients with a gift they keep. We pack and deliver each one. Would {company} like to see a few options?",
  "Team celebration":
    "Hi {name}, congratulations to {company} on the good news. We make gifts for teams that have something to celebrate. Shall I send a few ideas?",
  "Launch event":
    "Hi {name}, I saw the news about the launch. We make launch kits for dealers, guests and your own team. Is an event planned at {company}?",
};
const TEMPLATE_FOR = { Opening: "Office opening", "Anniversary or milestone": "Anniversary" };
const template = (name) => data.templates?.[name] || READY[name];
const filled = (name, r) =>
  template(name)
    .replaceAll("{company}", r.company)
    .replaceAll("{name}", r.own?.name?.split(" ")[0] || "[name]")
    .replaceAll("{city}", cityOf(r) || "your city")
    .replaceAll("{me}", me || "[your name]")
    .replaceAll(
      "{festival}",
      (
        festivals().find(
          (f) => fits(r, f) && !f.sectors && !/year end/i.test(f.name) && f.on - today() >= 12 * 864e5,
        ) || { name: "The festive season" }
      ).name,
    );

const TIMING = {
  "New HR leader": "Contact in their first 90 days",
  "Hiring 100+": "Contact before the joining dates",
  "Real estate launch": "Contact while bookings are open, and again before handover",
  "Product launch": "Contact this week, before dealer and press events end",
  "Medical device launch": "Contact this week, before doctor meets and conferences",
  Merger: "Contact while the two teams are being brought together",
  "Award win": "Contact this week, while the news is fresh",
  Funding: "Contact this month, before the team grows",
  "Big order win": "Contact this week, while the team is celebrating",
  "New company": "Contact this month, while they set up",
  Milestone: "Contact now, before the celebration",
};
function advice(r) {
  if (!r.signals.length) return "";
  const when = r.early
    ? "Contact now, before it opens"
    : TIMING[r.signals[0]] || (/^New /.test(r.signals[0]) ? "Contact this week, while the opening is fresh" : "");
  return when && when + ".";
}

function writer(r) {
  const box = el("div", "", ""),
    b = button("Write message", () => {
      const form = el("form", "bar", ""),
        pick = (label, list) => {
          const [f, x] = field(label, "select", "", () => {}, list);
          x.selectedIndex = 0;
          form.append(f);
          return x;
        };
      const ready = [...new Set([...Object.keys(READY), ...Object.keys(data.templates || {})])],
        kind = pick("What to write", [
          ...ready.map((t) => ["t:" + t, "Ready: " + t]),
          ...(!can("ai")
            ? []
            : [
                ["whatsapp", "WhatsApp message"],
                ["email", "Email"],
                ["followup", "Follow-up message"],
                ["proposal", "Proposal outline"],
                ["linkedin", "LinkedIn note"],
                ["call", "Phone call plan"],
                ["ideas", "Gift ideas for them"],
              ].map(([v, t]) => [v, "AI: " + t])),
        ]),
        language = pick(
          "Language",
          ["English", "Tamil", "Kannada", "Telugu", "Malayalam", "Hindi"].map((l) => [l, l]),
        );
      const go = el("button", "main", "Use this template"),
        said = el("p", "", ""),
        out = el("div", "", "");
      said.setAttribute("role", "status");
      form.append(
        go,
        button("Close the message", () => {
          box.replaceChildren(b);
          b.focus();
        }),
      );
      const fit = TEMPLATE_FOR[r.offer?.occasion] || r.offer?.occasion;
      kind.value =
        ACTIVE.includes(marks[id(r)]) && can("ai") ? "followup" : "t:" + (READY[fit] ? fit : "Client appreciation");
      const tell = () => {
        const ai = !kind.value.startsWith("t:");
        language.closest("label").hidden = !ai;
        go.hidden = !ai;
        go.textContent = "Write it with AI";
        if (!ai) {
          said.textContent = "Ready to send. You can change the text here.";
          put(filled(kind.value.slice(2), r));
        } else {
          said.textContent = "";
          out.replaceChildren();
        }
      };
      kind.onchange = tell;
      const put = (words) => {
        const area = el("textarea", "", ""),
          send = el("div", "acts", ""),
          copy = button("Copy this message", async () => {
            seen(r, "copy");
            try {
              await navigator.clipboard.writeText(area.value);
              copy.textContent = "Copied";
            } catch {
              area.select();
              copy.textContent = "Press Ctrl or Cmd and C";
            }
            setTimeout(() => (copy.textContent = "Copy this message"), 2500);
          });
        area.value = words;
        area.rows = Math.min(16, 2 + Math.ceil(words.length / 80) + words.split("\n").length);
        area.style.width = "100%";
        area.ariaLabel = "Message";
        send.append(copy, ...(["call", "ideas"].includes(kind.value) ? [] : sendButtons(r, () => area.value)));
        out.replaceChildren(area, send);
      };
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (kind.value.startsWith("t:")) return tell();
        go.disabled = true;
        said.textContent = "Writing… this can take up to 20 seconds.";
        try {
          const a = await api("/write", { id: r.id, kind: kind.value, language: language.value });
          put(r.own?.name ? a.text.replace(/\[name\]/gi, r.own.name.split(" ")[0]) : a.text);
          said.textContent = "Read it before you send it. AI can make mistakes. You can change the text here.";
          go.textContent = "Write another with AI";
        } catch (x) {
          said.textContent = x.status ? x.message : "The server could not be reached. Try again.";
        }
        go.disabled = false;
      };
      box.replaceChildren(form, said, out);
      tell();
      kind.focus();
    });
  b.className = "lead";
  box.append(b);
  return box;
}

function focusOn(label, rows, open_ = true) {
  only = { label, ids: new Set(rows.map(id)) };
  cat = "all";
  limit = 15;
  for (const i of PICKS) $(i).value = "";
  $("st").value = open_ ? "open" : "";
  show("signals");
  draw();
  scrollTo(0, 0);
}
const inState = (r, states) =>
  !states || (r.places || []).some((p) => states.some((s) => s === p || STATES[s]?.includes(p)));
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

function drawToday() {
  if (!data) return;
  const open = toContact(),
    li = (name, lines, act) => {
      const x = el("li", "", ""),
        box = el("div", "", "");
      box.append(el("div", "name", name), ...lines.filter(Boolean).map((t) => el("p", "soft", t)));
      x.append(box);
      if (act) x.append(act);
      return x;
    };
  // At most two of one kind, so the day covers different buyers.
  const count = {},
    picks = [];
  for (const r of strongest(open)) {
    const s = r.sector || "";
    if ((count[s] = (count[s] || 0) + 1) <= 2) picks.push(r);
    if (picks.length === 10) break;
  }
  fill("tdList", picks);
  $("tdList").hidden = !picks.length;
  $("tdNone").hidden = !!picks.length;
  const due = data.rows.filter(isDue),
    met = late();
  $("tdMeta").textContent =
    new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }) +
    (signedName ? `. Signed in as ${signedName}.` : "");
  $("tdNow").hidden = !due.length;
  fill("tdFollow", strongest(due).slice(0, 6));
  // The goal the admin set: so many clients of at least this order value.
  const big = data.rows.filter(
      (r) => marks[id(r)] === "Won" && (!data.goal?.value || r.own?.value >= data.goal.value),
    ).length,
    talks = data.rows.filter((r) => ACTIVE.includes(marks[id(r)])).reduce((n, r) => n + (r.own?.value || 0), 0);
  if (data.goal) {
    const g = el("div", "card goal", ""),
      m = el("meter", "", "");
    m.max = data.goal.clients;
    m.value = big;
    m.ariaLabel = "Goal";
    g.append(
      el("b", "", `${big} of ${many(data.goal.clients, "client", "clients")} won`),
      m,
      el(
        "span",
        "soft",
        [data.goal.value && `Counts orders of ${rupees(data.goal.value)} or more`, talks && `${rupees(talks)} in talks`]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    $("tdGoal").replaceChildren(g);
  } else $("tdGoal").replaceChildren();
  const tile = (n, text, act, alert) => {
    const b = button("", act);
    b.append(el("b", "", n), text);
    if (alert && n) b.className = "alert";
    return b;
  };
  const see =
      (st, group = "all") =>
      () => {
        only = null;
        for (const i of PICKS) $(i).value = "";
        $("st").value = st;
        cat = group;
        limit = 15;
        draw();
        show("signals");
      },
    having = (...s) => data.rows.filter((r) => s.includes(marks[id(r)])).length;
  const newest = open.filter((r) => fresh.has(r) && Date.now() - r.first < 864e5);
  const hot = open.filter((r) => r.grade === "Hot").length,
    loose = data.rows.filter(isLoose);
  $("tdLoose").hidden = !loose.length;
  if (loose.length) {
    $("tdLoose").firstChild.textContent =
      `${many(loose.length, "lead in progress has", "leads in progress have")} no owner or no next step.`;
    $("tdLoose").lastChild.onclick = () => focusOn("In progress without an owner or a next step", loose, false);
  }
  $("tdStats").replaceChildren(
    tile(hot, "Hot, not contacted yet", see("open", "Hot")),
    met.length && !due.length
      ? tile(
          met.length,
          met.length === 1 ? "person to follow up" : "people to follow up",
          () => {
            reportTab = "work";
            show("report");
          },
          true,
        )
      : tile(due.length, due.length === 1 ? "follow-up due" : "follow-ups due", showDue, true),
    tile(having(...ACTIVE), "in progress", see("active")),
    tile(having("Won"), "won", see("closed")),
  );
  if (newest.length)
    ($("tdStats").after($("tdNew")),
      ($("tdNew").firstChild.textContent =
        `${many(newest.length, "new company", "new companies")} since yesterday, ${newest.filter((r) => r.grade === "Hot").length} hot.`),
      ($("tdNew").lastChild.onclick = () => focusOn("New since yesterday", newest)));
  $("tdNew").hidden = !newest.length;
  if (met.length && due.length)
    $("tdStats").children[1].append(` (and ${many(met.length, "person", "people")} in Report)`);
  if (due.length + met.length) $("tabToday").dataset.n = due.length + met.length;
  else delete $("tabToday").dataset.n;

  const now = today(),
    soon = DATES.map(([d, name, lead, sectors, states]) => ({
      name,
      on: day(d),
      start: add(day(d), -lead),
      rows: open.filter((r) => (!sectors || sectors.includes(r.sector)) && inState(r, states)),
      sectors,
      states,
    }))
      .filter((x) => x.on >= now && x.on - now < 130 * 864e5)
      .slice(0, 5);
  $("tdDates").replaceChildren(
    ...soon.map((x) => {
      const left = Math.round((x.on - now) / 864e5),
        who = [x.sectors?.join(", "), x.states?.join(", ")].filter(Boolean).join(" in ");
      return li(
        `${x.name}, ${short(x.on)}`,
        [
          left < 10
            ? `${many(left, "day", "days")} left: only small, ready-made orders are realistic.`
            : x.start <= now
              ? `Start now. ${left} days left.`
              : `Start on ${short(x.start)}. ${left} days left.`,
          who && who + ".",
        ],
        x.rows.length
          ? button(`Show ${many(x.rows.length, "company", "companies")}`, () =>
              focusOn(`${x.name}, companies not contacted yet`, x.rows),
            )
          : null,
      );
    }),
  );

  const total = {};
  for (const m of data.market || []) {
    const t = (total[m.sector] ||= { found: 0, contacted: 0, talking: 0, won: 0 });
    for (const k in t) t[k] += m[k];
  }
  const table = el("table", "", ""),
    tr = (cells, tag) => {
      const row = el("tr", "", "");
      row.append(...cells.map((c) => el(tag, "", c)));
      return row;
    };
  const lines = Object.entries(total).sort((a, b) => b[1].found - a[1].found),
    sum = lines.reduce(
      (s, [, t]) => {
        for (const k in s) s[k] += t[k];
        return s;
      },
      { found: 0, contacted: 0, talking: 0, won: 0 },
    );
  const cells = (name, t) => [
    name,
    t.found,
    t.contacted,
    (t.found ? Math.round((100 * t.contacted) / t.found) : 0) + "%",
    t.talking,
    t.won,
  ];
  const bar = (row) => {
    const td = row.children[3],
      m = el("meter", "", "");
    m.max = 100;
    m.value = parseInt(td.textContent);
    m.ariaHidden = "true";
    td.prepend(m);
    return row;
  };
  table.append(
    tr(["Type", "Found", "Contacted", "Reached", "In talks", "Won"], "th"),
    ...lines.map(([n, t]) => bar(tr(cells(n, t), "td"))),
    bar(tr(cells("All", sum), "th")),
  );
  $("tdReach").replaceChildren(table);
  const gaps = (data.market || [])
    .filter(
      (m) => m.place && m.sector !== "Other companies" && m.found - m.contacted >= 2 && m.contacted / m.found < 0.25,
    )
    .map((m) => ({ ...m, rows: open.filter((r) => r.sector === m.sector && r.places?.[0] === m.place) }))
    .filter((m) => m.rows.length)
    .sort((a, b) => b.rows.reduce((n, r) => n + r.score, 0) - a.rows.reduce((n, r) => n + r.score, 0));
  const seen = {},
    shownGaps = gaps.filter((m) => (seen[m.sector] = (seen[m.sector] || 0) + 1) <= 2).slice(0, 6);
  $("tdGaps").replaceChildren(
    ...(shownGaps.length
      ? shownGaps.map((m) =>
          li(
            `${m.sector} in ${m.place}`,
            [`${m.contacted} of ${m.found} contacted.`],
            button(`Show ${many(m.rows.length, "company", "companies")}`, () =>
              focusOn(`${m.sector} in ${m.place}, not contacted yet`, m.rows),
            ),
          ),
        )
      : [li("No big gaps right now.", [])]),
  );
}
$("askForm").onsubmit = async (e) => {
  e.preventDefault();
  const b = $("askForm").querySelector("button"),
    out = $("askOut");
  b.disabled = true;
  out.hidden = false;
  out.textContent = "Thinking… this can take up to 20 seconds.";
  try {
    out.textContent =
      (await api("/ask", { question: $("askQ").value })).text +
      "\n\nAI can make mistakes. Check a company before you contact it.";
  } catch (x) {
    out.textContent = x.status ? x.message : "The server could not be reached. Try again.";
  }
  b.disabled = false;
};
for (const q of [
  "Which hospitals should I call first?",
  "Who is opening an office in Chennai?",
  "What should I do this week?",
])
  $("askTry").append(
    button(q, () => {
      $("askQ").value = q;
      $("askForm").requestSubmit();
    }),
  );
$("tdShare").onclick = async () => {
  const w = open("", "_blank");
  try {
    const a = await api("/summary"),
      url = "https://wa.me/?text=" + encodeURIComponent(a.text);
    if (w) {
      w.opener = null;
      w.location = url;
    } else location.href = url;
  } catch (x) {
    w?.close();
    tellAll(x.status ? x.message : "The server could not be reached.");
  }
};
