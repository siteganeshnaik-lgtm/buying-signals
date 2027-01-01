// Public contacts from a company's website, the do-not-contact choice, and the list of places from OpenStreetMap. Uses the helpers in app.js and team.js.
const host = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const digits = (phone) => (phone || "").replace(/\D/g, "").slice(-10);
/** The first public phone and email of a company, for the buttons on its card. */
const publicPhone = (r) => r.found?.phones?.[0]?.value || "",
  publicEmail = (r) => (r.found?.mail === false ? "" : r.found?.emails?.[0]?.value || "");

function finder(r) {
  const box = el("div", "", ""),
    f = r.found,
    said = el("p", "", ""),
    form = el("form", "bar", ""),
    any = f && (f.people?.length || f.emails.length || f.phones.length);
  said.setAttribute("role", "status");
  const use = (text, set) =>
    button(text, async () => {
      try {
        await saveLead(r, { set });
        draw();
        drawReport();
        tellAll(`${r.company}: contact saved.`);
      } catch (x) {
        tellAll(x.status ? x.message : "The server could not be reached. Try again.");
      }
    });
  const line = (text, x, set) => {
    const p = el("p", "pub", ""),
      a = link(host(x.url) + new URL(x.url).pathname.replace(/\/$/, ""), x.url);
    p.append(el("span", "", text), a, can("edit") ? use("Use this contact", set) : "");
    return p;
  };
  if (any) {
    box.append(
      el("p", "", `Public contacts on their website, read on ${short(new Date(f.at))}:`),
      ...(f.people || []).map((p) => line(`${p.name}, ${p.role}`, p, { name: p.name, role: p.role })),
      ...f.emails.map((e) =>
        line(`${e.value} (${e.kind === "HR" ? "HR" : e.kind.toLowerCase()})`, e, { email: e.value }),
      ),
      ...f.phones.map((t) => line(t.value, t, { phone: t.value })),
    );
    if (f.mail === false) box.append(el("p", "hot", "Their domain does not seem to accept email. Call instead."));
  } else if (f)
    box.append(
      el("p", "", f.site ? `No contact details were found on ${host(f.site)}.` : "Their website was not found."),
    );
  const [siteBox, site] = field("Their website, if you know it", "input", host(f?.site) || r.own?.site || "", () => {});
  site.defaultValue = site.value;
  site.placeholder = "example.com";
  site.maxLength = 200;
  const go = el("button", "", f ? "Look again" : "Find public contacts");
  form.append(siteBox, go);
  form.onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = true;
    said.textContent = "Reading their website… this can take up to 30 seconds.";
    try {
      const a = await api("/find", {
          id: r.id,
          site: site.value.trim() === host(f?.site) && !f?.site ? "" : site.value.trim(),
        }),
        n = (a.found.people?.length || 0) + a.found.emails.length + a.found.phones.length;
      site.defaultValue = site.value;
      await load();
      draw();
      drawReport();
      tellAll(
        n ? `${r.company}: ${many(n, "contact", "contacts")} found.` : `${r.company}: nothing found on their website.`,
      );
    } catch (x) {
      said.textContent = x.status ? x.message : "The server could not be reached. Try again.";
      go.disabled = false;
    }
  };
  box.append(form, said);
  return box;
}

function stopper(r) {
  const box = el("div", "acts", ""),
    done = async (whole, question) => {
      if (!confirm(question)) return;
      try {
        await api("/block", { id: r.id, whole });
        if (only?.ids.has(id(r))) only = null;
        await load();
        draw();
        drawReport();
        tellAll(
          whole
            ? `${r.company} is removed and will not come back.`
            : `${r.company}: that contact is deleted and will not come back.`,
        );
      } catch (x) {
        tellAll(x.status ? x.message : "The server could not be reached. Try again.");
      }
    };
  if (r.own?.name || r.sheet?.phone || r.sheet?.email || r.sheet?.person)
    box.append(
      button("Never contact this person", () =>
        done(
          false,
          "Delete this person's details from the app and never show them again? Delete them in your Google Sheet yourself if they are there too.",
        ),
      ),
    );
  box.append(
    button("Never contact this company", () =>
      done(
        true,
        `Remove ${r.company} with its notes and never show it again? Only the admin can take it off the list later.`,
      ),
    ),
  );
  return box;
}

// ---- Places: schools, colleges, hospitals and offices that publish a phone or website, from OpenStreetMap
let places = null,
  placesMax = 30,
  stoppedMarks = new Set();
const sectorOf = {
  College: "Schools and colleges",
  School: "Schools and colleges",
  Hospital: "Hospitals and health",
  Office: "Other companies",
};
async function openPlaces() {
  if (places) return drawPlaces();
  $("plMeta").textContent = "Opening the list…";
  try {
    const r = await fetch("places.json");
    if (!r.ok) throw Error();
    const d = await r.json(),
      stop = data.stopped || {};
    stoppedMarks = new Set(stop.marks);
    const hash = async (s) =>
      [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    const names = new Set((stop.companies || []).map((c) => c.toLowerCase())),
      out = [];
    for (const [name, kind, city, phone, site, email, lat, lon] of d.places) {
      if (
        names.has(name.toLowerCase()) ||
        (stop.domains || []).some((x) => [host(site), email.split("@")[1]].some((h) => h === x || h?.endsWith("." + x)))
      )
        continue;
      if (
        stoppedMarks.size &&
        ((phone && stoppedMarks.has(await hash("p:" + digits(phone)))) ||
          (email && stoppedMarks.has(await hash("e:" + email))))
      )
        continue;
      out.push({ name, kind, city, phone, site, email, lat, lon });
    }
    places = out;
    $("plSource").firstChild.textContent =
      `List of ${new Date(d.updated).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}. Data © `;
    for (const [box, key] of [
      ["plKind", "kind"],
      ["plCity", "city"],
    ]) {
      const n = {};
      for (const p of places) if (p[key]) n[p[key]] = (n[p[key]] || 0) + 1;
      for (const [k, c] of Object.entries(n).sort((a, b) => b[1] - a[1])) $(box).add(new Option(`${k} (${c})`, k));
    }
    drawPlaces();
  } catch {
    $("plMeta").textContent = "The list is not ready yet. Try again later.";
  }
}
function drawPlaces() {
  if (!places) return;
  const q = $("plQ").value.trim().toLowerCase(),
    have = new Set(data.rows.map((r) => (r.company || "").toLowerCase())),
    rows = places.filter(
      (p) =>
        (!$("plKind").value || p.kind === $("plKind").value) &&
        (!$("plCity").value || p.city === $("plCity").value) &&
        (!$("plHas").value || p[$("plHas").value]) &&
        p.name.toLowerCase().includes(q),
    );
  $("plMeta").textContent =
    `${rows.length.toLocaleString("en-IN")} places in South India that publish a phone, website or email. There is no news about them, so use this list to reach out yourself.`;
  $("plList").replaceChildren(
    ...rows.slice(0, placesMax).map((p) => {
      const li = el("li", "", ""),
        acts = el("div", "acts", ""),
        go = (t, href) => {
          const a = el("a", "btn", t);
          a.href = href;
          if (href.startsWith("https:")) {
            a.target = "_blank";
            a.rel = "noreferrer";
          }
          acts.append(a);
        };
      li.append(
        el("div", "name", p.name),
        el("p", "soft", [p.kind, p.city, p.phone, p.email].filter(Boolean).join(" · ")),
      );
      if (have.has(p.name.toLowerCase())) acts.append(el("span", "soft", "Already in your leads"));
      else if (can("add")) {
        const b = button("Add to leads", () =>
          addForm({
            company: p.name,
            city: p.city,
            phone: p.phone,
            email: p.email,
            site: p.site,
            sector: sectorOf[p.kind],
            source: "Places list (OpenStreetMap)",
          }),
        );
        b.className = "lead";
        acts.append(b);
      }
      if (dial(p.phone)) go("Call", "tel:+" + dial(p.phone));
      if (p.site) go("Website", p.site);
      go(
        "Find on LinkedIn",
        "https://www.linkedin.com/search/results/people/?" +
          new URLSearchParams({ keywords: `${p.name} HR ${p.city}`.trim() }),
      );
      go("Map", `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=17/${p.lat}/${p.lon}`);
      li.append(acts);
      return li;
    }),
  );
  $("plList").hidden = !rows.length;
  $("plNone").hidden = !!rows.length;
  $("plMore").hidden = rows.length <= placesMax;
  countFilters();
}
$("openPlaces").onclick = () => show("places");
$("plBack").onclick = () => show("signals");
$("plMore").onclick = () => {
  placesMax += 30;
  drawPlaces();
};
for (const i of ["plQ", "plKind", "plCity", "plHas"])
  $(i).oninput = () => {
    placesMax = 30;
    drawPlaces();
  };

// ---- Bringing in a list of companies from a spreadsheet
const COLUMNS = {
  company: "company|company name|organisation|organization|account|client|customer",
  name: "name|contact|contact name|contact person|person",
  role: "role|job title|designation|title|position",
  phone: "phone|mobile|whatsapp|phone number|mobile number|contact number",
  email: "email|e mail|email id|email address|mail",
  linkedin: "linkedin|linkedin url|linkedin address",
  city: "city|location|place|town",
  site: "website|web site|site|url|web address",
  staff: "employees|employee size|company size|staff|headcount|number of employees",
  sector: "type|sector",
  value: "value|order value|deal value",
  source: "source|how you found them",
  note: "note|notes|remarks|comments",
  owner: "owner|sales person",
};
const separator = (text) => {
  const first = text.slice(0, 1e4).split("\n")[0];
  return [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
};
/** Read CSV text, with quotes and either commas, semicolons or tabs. */
function readCsv(text, cut = separator(text)) {
  text = text.replace(/^\ufeff/, "");
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i],
      row = rows.at(-1);
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') {
        row[row.length - 1] += c;
        i++;
      } else quoted = false;
    } else if (c === '"' && !row.at(-1)) quoted = true;
    else if (c === cut) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}
function importForm() {
  const card = el("form", "card", ""),
    [fileBox, file] = field("Spreadsheet file (CSV or Excel)", "input", "", () => {}),
    said = el("p", "", ""),
    go = el("button", "main", "Import this list"),
    acts = el("div", "acts", "");
  let ready = [],
    official = null;
  file.type = "file";
  file.accept = ".csv,.xlsx,text/csv";
  go.disabled = true;
  said.setAttribute("role", "status");
  acts.append(
    go,
    button("Close without importing", () => $("addBox").replaceChildren()),
  );
  card.append(
    el("h2", "", "Import a list"),
    el(
      "p",
      "soft",
      "In Excel choose Save as, CSV. In Google Sheets choose File, Download, CSV. The first row must hold headings. Only Company is needed. Contact name, Job title, Phone, Email, Website, City, Employees, Order value, Notes, Source and Owner are read too. Nothing already in the app is replaced.",
    ),
    el(
      "p",
      "soft",
      "A company register from data.gov.in or MCA, or a list of announcements from NSE or BSE, can be chosen here as it was downloaded, also as Excel (.xlsx) and of any size. The app keeps only companies in South India that have a reason to call.",
    ),
    fileBox,
    said,
    acts,
  );
  file.onchange = async () => {
    ready = [];
    go.disabled = true;
    const f = file.files[0];
    if (!f) return;
    official = null;
    if (/\.xls$/i.test(f.name)) {
      said.textContent = "That is an old kind of Excel file. Save it as .xlsx or CSV first, then choose it here.";
      return;
    }
    if (/\.zip$/i.test(f.name)) {
      said.textContent = "Open the ZIP file first, then choose the file inside it.";
      return;
    }
    said.textContent = "Reading the file…";
    try {
      official = await readOfficial(f, (n) => {
        said.textContent = `Reading the file… ${n.toLocaleString("en-IN")} rows`;
      });
    } catch {
      said.textContent = "That file could not be read. Download it again, or save it as CSV.";
      return;
    }
    if (file.files[0] !== f) return; // another file was chosen meanwhile
    if (official) {
      const n = official.rows.length,
        read = official.read.toLocaleString("en-IN");
      said.textContent = !n
        ? `${read} rows read. None of them is a company in South India with a reason to call.`
        : official.kind === "register"
          ? `A company register. ${read} rows read, ${many(n, "active company", "active companies")} in South India. The app keeps the new ones and the largest.`
          : `Stock exchange announcements. ${read} rows read, ${n} with a reason to call.`;
      go.disabled = !n;
      return;
    }
    if (/\.xlsx$/i.test(f.name)) {
      said.textContent =
        "That Excel file is not a company register or a list of announcements. For your own list, save it as CSV first.";
      return;
    }
    if (f.size > 3e6) {
      said.textContent = "That file is too large. Split it into parts of about 5,000 rows.";
      return;
    }
    const [head = [], ...rows] = readCsv(await f.text()),
      at = {};
    head.forEach((h, i) => {
      const k = Object.keys(COLUMNS).find((k) =>
        COLUMNS[k].split("|").includes(
          h
            .toLowerCase()
            .replace(/[^a-z]+/g, " ")
            .trim(),
        ),
      );
      if (k && !(k in at)) at[k] = i;
    });
    if (at.company === undefined) {
      said.textContent = "No column called Company was found in the first row.";
      return;
    }
    ready = rows
      .map((r) => Object.fromEntries(Object.entries(at).map(([k, i]) => [k, (r[i] || "").replace(/^'(?=[+=@-])/, "")])))
      .filter((r) => r.company)
      .map((r) => ({
        ...r,
        value: amount(r.value || "") || 0,
        linkedin: /^https:/.test(r.linkedin || "") ? r.linkedin : "",
        source: r.source || "Imported list",
      }));
    said.textContent = ready.length
      ? `${many(ready.length, "company", "companies")} found. Columns read: ${Object.keys(at)
          .map((k) => head[at[k]])
          .join(", ")}.`
      : "No companies were found in that file.";
    go.disabled = !ready.length;
  };
  card.onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = file.disabled = true;
    if (official) {
      said.textContent = "Importing…";
      try {
        const done = await sendOfficial(official);
        await load();
        $("addBox").replaceChildren();
        draw();
        tellAll(done);
      } catch (x) {
        said.textContent = x.status ? x.message : "The server could not be reached. Try again.";
        go.disabled = file.disabled = false;
      }
      return;
    }
    let added = 0,
      existed = 0,
      done = 0;
    const problems = [];
    try {
      for (; done < ready.length; done += 100) {
        said.textContent = `Importing… ${done} of ${ready.length}`;
        const a = await api("/lead/import", { rows: ready.slice(done, done + 100), by: me });
        added += a.added;
        existed += a.existed;
        problems.push(...a.problems);
      }
      await load();
      $("addBox").replaceChildren();
      draw();
      drawReport();
      tellAll(
        `${added} added, ${existed} were already there.` +
          (problems.length ? ` ${problems.length} could not be added. The first: ${problems[0]}` : ""),
      );
    } catch (x) {
      said.textContent = `Stopped after ${added + existed} of ${ready.length}. ${x.status ? x.message : "The server could not be reached."} Press “Import this list” to try again. Nothing is added twice.`;
      go.disabled = file.disabled = false;
    }
  };
  $("addBox").replaceChildren(card);
  file.focus();
}
