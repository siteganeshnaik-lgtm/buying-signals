// The "Events and team" part of the Report page. Sales results are in results.js.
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
