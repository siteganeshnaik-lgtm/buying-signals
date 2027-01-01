// The Report page's parts for sales: results, and the audit log. Uses the helpers in app.js and team.js.
const REPORTS = { sales: "Results", work: "Events and team", audit: "Audit log" },
  PERIODS = { week: "this week", month: "this month", quarter: "in the last 90 days", all: "in all" };
let reportTab = "sales";
const percent = (n, of) => (of ? Math.round((100 * n) / of) + "%" : "–");
/** A table with words on the left and numbers on the right. */
function grid(head, rows, words = 1) {
  const box = el("div", "scroll", ""),
    t = el("table", "", ""),
    line = (cells, tag) => {
      const tr = el("tr", "", "");
      tr.append(...cells.map((c, i) => el(tag, i < words ? "l" + (tag === "td" && i ? " wrap" : "") : "", c)));
      return tr;
    };
  t.append(line(head, "th"), ...rows.map((r) => line(r, "td")));
  box.append(t);
  box.tabIndex = 0;
  return box;
}
function drawReportTab() {
  const may = Object.keys(REPORTS).filter((t) => t !== "audit" || can("audit"));
  if (!may.includes(reportTab)) reportTab = "sales";
  $("rpTabs").replaceChildren(
    ...may.map((t) => {
      const b = button(REPORTS[t], () => {
        reportTab = t;
        drawReportTab();
        $("rpTabs").children[may.indexOf(t)].focus();
      });
      b.ariaPressed = String(t === reportTab);
      return b;
    }),
  );
  $("rpSales").hidden = reportTab !== "sales";
  $("rpWork").hidden = $("rpMeta").hidden = reportTab !== "work";
  $("rpAudit").hidden = reportTab !== "audit";
  $("rpMenu").hidden = reportTab !== "work" || !can("export");
  if (reportTab === "sales") drawResults();
  if (reportTab === "audit") drawAudit();
}
async function drawResults() {
  const out = $("rsOut"),
    mine = (drawResults.last = {});
  if (!out.childNodes.length) out.append(el("p", "soft", "Adding up…"));
  let r;
  try {
    r = await api("/results?period=" + $("rsPeriod").value);
  } catch (x) {
    if (drawResults.last === mine)
      return out.replaceChildren(el("p", "hot", x.status ? x.message : "The server could not be reached."));
  }
  if (drawResults.last !== mine) return; // another period was chosen meanwhile
  const f = r.funnel,
    c = f.chosen,
    more = !["week", "month"].includes(r.period),
    stats = el("div", "stats", ""),
    tile = (n, text) => {
      const d = el("div", "", "");
      d.append(el("b", "", n), text);
      stats.append(d);
    };
  tile(
    percent(r.hot.fast, r.hot.counted),
    `of Hot leads contacted within 24 hours (${r.hot.fast} of ${r.hot.counted})`,
  );
  tile(percent(c.replies, c.contacted), `of contacted companies replied, ${PERIODS[r.period]}`);
  tile(f.week.meetings, "meetings this week");
  tile(f.week.quotes, "quotes sent this week");
  const won = r.signals.reduce((n, s) => n + s.value, 0),
    part = (name, note, body) => [el("h2", "", name), ...(note ? [el("p", "soft", note)] : []), body],
    none = (t) => el("p", "soft card", t);
  out.replaceChildren(
    stats,
    ...part(
      "From lead to order",
      "",
      grid(
        ["", "This week", "This month", ...(more ? [r.period === "all" ? "All time" : "Last 90 days"] : [])],
        [
          ["Leads added", "added"],
          ["Contacted", "contacted"],
          ["Replies", "replies"],
          ["Meetings", "meetings"],
          ["Quotes sent", "quotes"],
          ["Orders won", "orders"],
        ].map(([t, k]) => [t, f.week[k], f.month[k], ...(more ? [c[k]] : [])]),
      ),
    ),
    ...part(
      "Money by buying signal",
      r.money
        ? `Orders won ${PERIODS[r.period]}${won ? ": " + rupees(won) : ""}. Type the order value on each won company to see it here.`
        : "",
      r.signals.length
        ? grid(
            ["Signal", "Contacted", "Won", ...(r.money ? ["Order value"] : [])],
            r.signals.map((s) => [
              title(s.name),
              s.contacted,
              s.won,
              ...(r.money ? [s.value ? rupees(s.value) : "–"] : []),
            ]),
          )
        : none("Nothing was contacted in this period yet."),
    ),
    ...part(
      "Results per person",
      "A follow-up counts as on time when it was done on or before its date.",
      r.owners.length
        ? grid(
            [
              "Owner",
              "Contacted",
              "Reply rate",
              "Meeting rate",
              "Follow-ups on time",
              "Late now",
              "Open leads",
              "Won",
              ...(r.money ? ["Order value"] : []),
            ],
            r.owners.map((o) => [
              o.name,
              o.contacted,
              o.contacted ? percent(o.replied, o.contacted) : "–",
              o.contacted ? percent(o.meetings, o.contacted) : "–",
              o.done ? `${percent(o.onTime, o.done)} of ${o.done}` : "–",
              o.late,
              o.open,
              o.won,
              ...(r.money ? [o.value ? rupees(o.value) : "–"] : []),
            ]),
          )
        : none("Nobody has contacted a company in this period yet."),
    ),
    ...part(
      "Why leads were lost",
      "",
      r.lost.length ? grid(["Reason", "Leads"], r.lost) : none("No lead was marked as lost in this period."),
    ),
  );
}
$("rsPeriod").oninput = drawResults;

const KINDS_ = [
    "Viewed",
    "Contacted",
    "Edited",
    "Stage changed",
    "Assigned",
    "Added",
    "Exported",
    "Deleted",
    "Signed in",
    "Settings",
  ],
  stamp = (at) =>
    new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const auditLine = (a) => [stamp(a.at), a.who || "Not recorded", a.kind, a.company, a.detail];
// A phone has no room for five columns, so there each entry is a small block.
function auditTable(rows) {
  if (innerWidth >= 800) return grid(["When", "Who", "What", "Company", "Details"], rows.map(auditLine), 5);
  return listOf(
    rows
      .map(auditLine)
      .map(([when, who_, what, company, detail]) => [
        `${what}${company ? ": " + company : ""}`,
        [detail, `${who_}, ${when}`],
        [],
      ]),
    "",
  );
}
function drawAudit() {
  const box = $("rpAudit");
  if (box.childNodes.length) return box.again();
  const bar = el("div", "bar", ""),
    out = el("div", "", ""),
    at = {},
    more = button("Show older activity", () => read(true)),
    acts = el("div", "acts", "");
  let rows = [];
  for (const [k, label, tag, list] of [
    ["who", "Person", "select", [["", "Everyone"]]],
    ["kind", "What they did", "select", [["", "Everything"], ...KINDS_.map((k) => [k, k])]],
    ["from", "From", "input"],
    ["to", "Until", "input"],
  ]) {
    const [f, x] = field(label, tag, "", () => read(), list);
    if (tag === "input") x.type = "date";
    else x.value = "";
    at[k] = x;
    bar.append(f);
  }
  const ask = (extra) =>
    "/audit?" +
    new URLSearchParams({
      ...Object.fromEntries(
        Object.entries(at)
          .map(([k, x]) => [k, x.value])
          .filter(([, v]) => v),
      ),
      ...extra,
    });
  const read = async (older) => {
    try {
      const a = await api(ask(older ? { before: rows.at(-1).id } : {}));
      rows = older ? rows.concat(a.rows) : a.rows;
      const was = at.who.value;
      at.who.replaceChildren(new Option("Everyone", ""), ...a.people.map((p) => new Option(p)));
      at.who.value = a.people.includes(was) ? was : "";
      out.replaceChildren(
        rows.length ? auditTable(rows) : el("p", "soft card", "Nothing was recorded for this choice."),
      );
      more.hidden = a.rows.length < 100;
    } catch (x) {
      out.replaceChildren(el("p", "hot", x.status ? x.message : "The server could not be reached."));
    }
  };
  if (can("export"))
    acts.append(
      button("Download this log for Excel", async () => {
        try {
          const a = await api(ask({ limit: 5000 }));
          download(
            "Audit log",
            "audit-log.csv",
            ["when", "who", "what", "company", "details"],
            a.rows.map((r) => ({
              when: new Date(r.at).toLocaleString("en-IN"),
              who: r.who,
              what: r.kind,
              company: r.company,
              details: r.detail,
            })),
            Object.values(at)
              .map((x) => x.value)
              .filter(Boolean)
              .join(", "),
          );
        } catch (x) {
          tellAll(x.status ? x.message : "The server could not be reached.");
        }
      }),
    );
  acts.prepend(more);
  box.append(
    el(
      "p",
      "soft",
      "Who viewed, contacted, changed, downloaded or deleted something, and when. Phone numbers, emails and the text of notes are not written here. Entries are kept for a year.",
    ),
    bar,
    out,
    acts,
  );
  box.again = () => read();
  read();
}
/** The same log for one company, on its card. */
function historyOf(r) {
  const box = el("div", "", ""),
    b = button("Show who worked on this lead", async () => {
      try {
        const a = await api("/audit?lead=" + r.id);
        box.replaceChildren(
          ...(a.rows.length
            ? a.rows
                .slice(0, 30)
                .map((x) =>
                  el("p", "", `${stamp(x.at)}, ${x.who || "not recorded"}: ${x.kind.toLowerCase()}. ${x.detail}`),
                )
            : [el("p", "", "Nothing is recorded yet.")]),
        );
      } catch (x) {
        tellAll(x.status ? x.message : "The server could not be reached.");
      }
    });
  const line = el("div", "acts", "");
  line.append(b);
  box.append(line);
  return box;
}
