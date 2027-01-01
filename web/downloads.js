// Spreadsheets, the calendar file and the menu of the Report page.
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
