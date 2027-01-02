// The Leads page: filters, the card of a company, its forms, and adding a company by hand.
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
  "New company",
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
const answers = new Map(); // what GiftFlow said to each lead sent since the page was opened
function giftflow(kind, key, start) {
  const box = el("div", "crm", ""),
    sent = data.giftflow?.[kind + "|" + key];
  if (!can("crm") || !can("contacts")) return box;
  if (!data.giftflow) {
    if (kind === "lead")
      box.append(
        button("Send to GiftFlow", () =>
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
  // GiftFlow can accept a lead and still not show it, so this says "sent", shows its answer, and the lead can be sent again.
  if (sent) {
    const said = answers.get(kind + "|" + key);
    box.append(
      el(
        "p",
        "soft",
        `Sent to GiftFlow on ${short(new Date(sent))}.` + (said === undefined ? "" : " It answered: " + said),
      ),
    );
  }
  const b = button(sent ? "Send to GiftFlow again" : "Send to GiftFlow", () => {
    const form = el("form", "grid", ""),
      at = {},
      said = el("p", "wide", "");
    for (const [k, label, type] of [
      ["name", "Contact name, if known", "text"],
      ["phone", "Phone", "tel"],
      ["company", "Company", "text"],
      ["city", "City", "text"],
      ["email", "Email", "email"],
      ["note", "Note", "text"],
    ]) {
      const [f, x] = field(label, "input", start[k], () => {});
      x.type = type;
      x.required = k === "phone" || (k === "company" && kind === "lead");
      x.maxLength = k === "note" ? 1000 : 200;
      at[k] = x;
      if (k === "note") f.classList.add("wide");
      form.append(f);
    }
    const go = el("button", "main", "Send now");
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
          again: !!sent,
          ...Object.fromEntries(Object.entries(at).map(([k, x]) => [k, x.value])),
        });
        data.giftflow[kind + "|" + key] = a.at;
        answers.set(kind + "|" + key, a.said || "nothing");
        box.replaceChildren(...giftflow(kind, key, start).childNodes);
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
  fact(
    "Company",
    [cityOf(r) || "City not known", r.sector || "Industry not known", staffLine(r), foundedLine(r)]
      .filter(Boolean)
      .join(" · "),
  );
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
  mid.append(main);
  // On the card itself, not under "More", because this is how a lead moves on to the sales team.
  if (r.company && r.id)
    mid.append(
      keepForm(where, "giftflow", r, () =>
        giftflow("lead", r.id, {
          name: own.name,
          company: r.company,
          phone,
          email: mail,
          city: cityOf(r),
          note: [r.why, r.title, r.url].filter(Boolean).join(". "),
        }),
      ),
    );
  mid.append(more);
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
