// The Events page: the list, the score of an event, its plan and the calendar file.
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
            .map((f) => `${f.company} (${(f.signals[0] || "in your sheet").toLowerCase()})`)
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
