// The numbers on the Results page, worked out from every change of stage and every follow-up.
const DAY = 864e5,
  WORKED = ["Contacted", "Replied", "Meeting", "Quoted", "Won"];
/** When a period starts, by the calendar in India. A week starts on Monday. */
export function since(period, now, isoDay) {
  const day = isoDay(now),
    start = (d) => Date.parse(d + "T00:00:00+05:30");
  if (period === "week")
    return start(isoDay(start(day) - ((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7) * DAY + DAY / 2));
  if (period === "month") return start(day.slice(0, 8) + "01");
  return period === "quarter" ? start(day) - 89 * DAY : 0;
}
export function results(store, me, period, isoDay) {
  const now = Date.now(),
    today = isoDay(now),
    money = store.can(me, "money"),
    rows = store.mineOnly(me, store.full(store.all("SELECT * FROM leads"))),
    byId = new Map(rows.map((r) => [r.id, r]));
  if (!["week", "month", "quarter", "all"].includes(period)) period = "month";
  // The first time each company reached each stage. A later stage means that the company was contacted and answered.
  const first = { contacted: {}, replied: {}, Meeting: {}, Quoted: {}, Won: {} },
    signal = {},
    put = (o, id, at) => {
      if (!(id in o)) o[id] = at;
    };
  for (const s of store.all("SELECT * FROM steps ORDER BY at")) {
    if (!byId.has(s.id)) continue;
    signal[s.id] ||= s.signal || byId.get(s.id).signals?.[0] || "";
    if (WORKED.includes(s.status)) put(first.contacted, s.id, s.at);
    if (WORKED.slice(1).includes(s.status)) put(first.replied, s.id, s.at);
    if (["Meeting", "Quoted", "Won"].includes(s.status)) put(first[s.status], s.id, s.at);
  }
  const from = since(period, now, isoDay),
    inside = (o, at) =>
      Object.entries(o)
        .filter(([, t]) => t >= at)
        .map(([id]) => byId.get(id));
  const funnel = (at) => ({
    added: rows.filter((r) => r.first >= at).length,
    contacted: inside(first.contacted, at).length,
    replies: inside(first.replied, at).length,
    meetings: inside(first.Meeting, at).length,
    quotes: inside(first.Quoted, at).length,
    orders: inside(first.Won, at).length,
  });
  const value = (r) => (money && r.own.value) || 0,
    signals = {},
    owners = {};
  const of = (o, k, empty) => (o[k] ||= { ...empty }),
    kind = (r) => signal[r.id] || r.signals?.[0] || "Not known",
    owner = (r) => r.own.owner || "No owner",
    blank = { contacted: 0, replied: 0, meetings: 0, won: 0, value: 0, open: 0, late: 0, onTime: 0, done: 0 };
  for (const r of inside(first.contacted, from)) {
    of(signals, kind(r), { contacted: 0, won: 0, value: 0 }).contacted++;
    of(owners, owner(r), blank).contacted++;
  }
  for (const r of inside(first.replied, from)) of(owners, owner(r), blank).replied++;
  for (const r of inside(first.Meeting, from)) of(owners, owner(r), blank).meetings++;
  for (const r of inside(first.Won, from).filter((r) => r.status === "Won")) {
    const s = of(signals, kind(r), { contacted: 0, won: 0, value: 0 }),
      o = of(owners, owner(r), blank);
    s.won++;
    s.value += value(r);
    o.won++;
    o.value += value(r);
  }
  for (const r of rows)
    if (WORKED.slice(0, 4).includes(r.status)) {
      const o = of(owners, owner(r), blank);
      o.open++;
      if (r.follow && r.follow < today) o.late++;
    }
  for (const d of store.all("SELECT * FROM done WHERE at >= ?", from)) {
    const r = byId.get(d.id);
    if (!r) continue;
    const o = of(owners, d.who || owner(r), blank);
    o.done++;
    if (isoDay(d.at) <= d.due) o.onTime++;
  }
  const hot = store.all("SELECT * FROM hot WHERE at >= ? AND at <= ?", from, now - DAY).filter((h) => byId.has(h.id));
  return {
    period,
    funnel: {
      week: funnel(since("week", now, isoDay)),
      month: funnel(since("month", now, isoDay)),
      chosen: funnel(from),
    },
    money,
    signals: Object.entries(signals)
      .map(([name, s]) => ({ name, ...s }))
      .sort((a, b) => b.value - a.value || b.won - a.won || b.contacted - a.contacted),
    owners: Object.entries(owners)
      .map(([name, o]) => ({ name, ...o }))
      .sort((a, b) => b.value - a.value || b.contacted - a.contacted),
    hot: { counted: hot.length, fast: hot.filter((h) => (first.contacted[h.id] ?? Infinity) - h.at <= DAY).length },
    lost: Object.entries(
      rows
        .filter((r) => r.status === "Lost" && (r.own.lost?.at || 0) >= from)
        .reduce((n, r) => {
          const k = String(r.own.lost?.reason || "No reason given").split(":")[0];
          n[k] = (n[k] || 0) + 1;
          return n;
        }, {}),
    ).sort((a, b) => b[1] - a[1]),
  };
}
