// Settings, for the admin only: auto logout, devices, API keys and connections to CRMs. Uses the helpers in app.js and team.js.
// Each setting under the heading where someone would look for it.
const SECTIONS = {
  People: ["Staff sign-ins", "User types", "Auto logout", "Signed-in devices"],
  Selling: [
    "Your goal",
    "Order estimate",
    "Message templates",
    "AI helper",
    "Do not contact",
    "Where contacts come from",
    "Lead sources",
  ],
  Connections: [
    "Daily report on Telegram",
    "Daily report by email",
    "WhatsApp messages",
    "GiftFlow",
    "Automatic push",
    "API keys",
  ],
  "Backup and activity": ["Backup and admin password", "Activity"],
};
let setTab = "People";
let state = null,
  once = null; // "once" is a new key or secret, shown until the page is left
const LOGOUT_TEXT = {
  0: "Never",
  15: "After 15 minutes without use",
  30: "After 30 minutes without use",
  60: "After 1 hour without use",
  240: "After 4 hours without use",
  480: "After 8 hours without use",
  1440: "After 1 day without use",
  10080: "After 7 days without use",
  43200: "After 30 days without use",
};
const HOOK_TEXT = {
  "lead.created": "New companies",
  "lead.status_changed": "Status changes",
  "person.saved": "People met at events (needs contact details)",
  "message.received": "WhatsApp messages that come in (needs contact details)",
  "message.sent": "WhatsApp messages you send (needs contact details)",
};
const ago = (ms) => {
  if (!ms) return "never";
  const m = Math.round((Date.now() - ms) / 6e4);
  return m < 2
    ? "just now"
    : m < 60
      ? m + " minutes ago"
      : m < 2880
        ? Math.round(m / 60) + (Math.round(m / 60) === 1 ? " hour ago" : " hours ago")
        : Math.round(m / 1440) + " days ago";
};
const device = (a) =>
  (/iPhone|iPad/.test(a)
    ? "iPhone or iPad"
    : /Android/.test(a)
      ? "Android"
      : /Mac OS/.test(a)
        ? "Mac"
        : /Windows/.test(a)
          ? "Windows"
          : /Linux/.test(a)
            ? "Linux"
            : "Unknown device") +
  (/Edg\//.test(a)
    ? ", Edge"
    : /Firefox\//.test(a)
      ? ", Firefox"
      : /Chrome\//.test(a)
        ? ", Chrome"
        : /Safari\//.test(a)
          ? ", Safari"
          : "");
const say = (text, bad) => {
  $("setSaid").textContent = text;
  $("setSaid").className = bad ? "hot" : "soft";
};

async function act(path, body, done) {
  try {
    state = await api("/admin" + path, body);
    drawPanel();
    say(typeof done === "function" ? done(state) : done || "Saved.");
    return state;
  } catch (e) {
    if (e.admin === false) {
      state = null;
      drawSettings(e.message);
    } else say(e.status ? e.message : "The server could not be reached.", true);
  }
}
async function drawSettings(message) {
  if (state) drawPanel();
  else $("setOut").replaceChildren(el("p", "soft", "Opening…"));
  try {
    const m = await api("/me");
    logoutAfter = m.logout;
    if (!m.admin) {
      if (!signedName || !can("people")) {
        state = null;
        return askPassword(m.adminSet, message);
      }
      state = await api("/admin");
      if (state.limited) return drawPanel();
    } else if (!can("audit")) regain().catch(() => {});
    state = await api("/admin");
    if (!$("setOut").contains(document.activeElement)) drawPanel();
  } catch (e) {
    say(e.status ? e.message : "The server could not be reached. Check your connection.", true);
  }
}
function passwordForm(label, press, save, twice) {
  const form = el("form", "bar", ""),
    boxes = (twice ? [label, "Type it again"] : [label]).map((l) => {
      const [box, x] = field(l, "input", "", () => {});
      x.type = "password";
      x.required = true;
      x.autocomplete = twice ? "new-password" : "current-password";
      if (twice) x.minLength = 10;
      form.append(box);
      return x;
    });
  form.append(el("button", "main", press));
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (twice && boxes[0].value !== boxes[1].value) return say("The two passwords are not the same.", true);
    const b = form.querySelector("button");
    b.disabled = true;
    say("Checking…");
    try {
      await save(await proof(boxes[0].value));
    } catch (x) {
      say(x.status ? x.message : "The server could not be reached.", true);
    }
    b.disabled = false;
  };
  return form;
}
const rightsForm = (every, on, limit = () => true) => {
  const box = el("div", "rights", ""),
    at = {};
  for (const [r, text] of Object.entries(every)) {
    const [l, x] = tick(text, on.includes(r));
    x.disabled = !limit(r);
    at[r] = x;
    box.append(l);
  }
  return [box, () => Object.keys(at).filter((r) => at[r].checked)];
};
function askPassword(set, message) {
  const after = (path) => async (p) => {
    await api(path, { proof: p });
    say("");
    await drawSettings();
  };
  $("setTabs").hidden = true;
  const card = el("section", "card", "");
  $("setOut").replaceChildren(card);
  card.append(
    ...(set
      ? [
          el("p", "", "Only the admin can open the settings."),
          passwordForm("Admin password", "Open settings", after("/admin/unlock")),
        ]
      : [
          el(
            "p",
            "",
            "Choose an admin password. Whoever has it can change these settings, so keep it to yourself and make it different from the app password.",
          ),
          passwordForm(
            "New admin password, at least 10 characters",
            "Set this admin password",
            after("/admin/setup"),
            true,
          ),
        ]),
  );
  say(message || "");
}
const copyLine = (label, value) => {
  const box = el("div", "offer", ""),
    b = button("Copy to clipboard", async () => {
      try {
        await navigator.clipboard.writeText(value);
        b.textContent = "Copied";
      } catch {
        b.textContent = "Select it to copy";
      }
      setTimeout(() => (b.textContent = "Copy to clipboard"), 2500);
    }),
    p = el("p", "", label + " ");
  p.append(el("code", "", value));
  box.append(p, b);
  return box;
};
function listOf(items, empty) {
  if (!items.length) return el("p", "soft", empty);
  const ul = el("ul", "", "");
  ul.append(
    ...items.map(([name, lines, buttons]) => {
      const li = el("li", "", ""),
        box = el("div", "", ""),
        acts = el("div", "acts", "");
      box.append(el("div", "name", name), ...lines.filter(Boolean).map((t) => el("p", "soft", t)));
      acts.append(...buttons);
      li.append(box, acts);
      return li;
    }),
  );
  return ul;
}
const tick = (text, on) => {
  const l = el("label", "", ""),
    x = el("input", "", "");
  x.type = "checkbox";
  x.checked = !!on;
  l.append(x, text);
  return [l, x];
};
const sure = (question, go) => () => {
  if (confirm(question)) go();
};

const SITES = [
  [
    "Company master data, data.gov.in",
    "https://www.data.gov.in/resource/registrars-companies-roc-wise-company-master-data",
    "Every company with its registration date. Download the file of a state. Good once or twice a year.",
  ],
  [
    "New companies and LLPs, MCA",
    "https://www.mca.gov.in/content/mca/global/en/data-and-reports/company-statistics/indian-foreign-companies-llps.html",
    "The companies registered in each month. Good once a month.",
  ],
  [
    "Announcements, NSE",
    "https://www.nseindia.com/companies-listing/corporate-filings-announcements",
    "What listed companies tell the exchange. Choose the last week and press Download.",
  ],
  [
    "Announcements, BSE",
    "https://www.bseindia.com/corporates/ann.html",
    "The same for BSE. Use it only for companies that are not on NSE.",
  ],
];
/** What the app reads by itself, what the last update got from it, and what a person can bring in. */
function sourcesPart(s) {
  const auto = Object.entries(s.sources || {}).map(([name, n]) => [
      name,
      [
        n.read || !n.failed
          ? `${n.read.toLocaleString("en-IN")} new headlines read in the last update, ${n.used} with a reason to call.`
          : "Could not be read in the last update. The app tries again in the next one.",
      ],
      [],
    ]),
    form = el("form", "", ""),
    [aBox, a] = field("Google Alerts, one address on each line", "textarea", (s.alerts || []).join("\n"), () => {}),
    steps = el("ol", "soft", ""),
    first = el("li", "", ""),
    bar = el("div", "acts", ""),
    r = s.register || {},
    sites = listOf(
      SITES.map(([name, url, text]) => [name, [text], [link("Open the site", url)]]),
      "",
    );
  first.append(
    "Open ",
    link("Google Alerts", "https://www.google.com/alerts"),
    ' and type what to watch, for example "new office" Chennai.',
  );
  steps.append(
    first,
    el("li", "", "Press Show options. At Deliver to, choose RSS feed, then Create alert."),
    el("li", "", "Right-click the small orange feed sign beside the alert, copy the link, and paste it here."),
  );
  a.rows = 4;
  form.append(aBox, el("button", "main", "Save the alerts"));
  form.onsubmit = (e) => {
    e.preventDefault();
    act(
      "/alerts",
      { alerts: a.value.split(/\s+/).filter(Boolean) },
      "Saved. The next update reads them, within about an hour.",
    );
  };
  if (r.companies)
    bar.append(
      button(
        "Remove the register",
        sure("Remove the company register? Leads already added stay.", () => act("/register/clear", {}, "Removed.")),
      ),
    );
  return [
    el(
      "p",
      "soft",
      "The app reads Google News, companies' own job boards and the sources below by itself, about once an hour. Google offers its news feeds for personal use, so the app reads headlines only, and the other sources keep it going if Google ever stops them.",
    ),
    el("h3", "", "By itself"),
    listOf(auto, "The next update shows here what each source gave."),
    el("h3", "", "Google Alerts"),
    steps,
    form,
    el("h3", "", "Files you bring in"),
    el(
      "p",
      "soft",
      "These sites do not allow a program to collect their data, or give it only as files. Download the file yourself, then open Leads, Add a company, Import a list, and choose it. The app finds the anniversaries, the new companies and the news by itself.",
    ),
    sites,
    el(
      "p",
      "soft",
      r.companies
        ? `${many(r.companies, "company", "companies")} kept from registers, last brought in ${ago(r.at)}. Each day up to 15 with a round anniversary in the next 75 days, or newly registered, join your leads.`
        : "No company register has been brought in yet.",
    ),
    bar,
  ];
}
/** People with their own password. It is made here in the browser, and only a value worked out from it is sent. */
function staffPart(s) {
  const types = s.types.map((t) => [t.id, t.name]),
    form = el("form", "bar", ""),
    [snBox, sn] = field("Name", "input", "", () => {}),
    [srBox, sr] = field(
      "User type",
      "select",
      types.some((t) => t[0] === "staff") ? "staff" : types.at(-1)?.[0],
      () => {},
      types,
    );
  sn.required = true;
  sn.maxLength = 60;
  form.append(snBox, srBox, el("button", "main", "Make a sign-in"));
  const give = async (name, type, renew) => {
    once = null;
    say("Making a password…");
    const pick = "abcdefghjkmnpqrstuvwxyz23456789",
      pw = [...crypto.getRandomValues(new Uint32Array(16))]
        .map((n, i) => (i && i % 4 === 0 ? "-" : "") + pick[n % pick.length])
        .join("");
    act("/staff/add", { name, type, renew, proof: await proof(pw) }, () => {
      once = {
        text: `Give this password to ${name} yourself. It is shown only once. They open ${location.origin} and type it in the Password box.`,
        label: `Password for ${name}:`,
        value: pw,
      };
      drawPanel();
      scrollTo(0, 0);
      sync();
      return `${name} can sign in now.`;
    });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    give(sn.value.trim(), sr.value);
  };
  const list = listOf(
    s.staff.map((p) => {
      const edit = el("details", "", ""),
        [box, chosen] = rightsForm(s.every, p.rights, (r) => !s.limited || can(r)),
        [tBox] = field(
          "User type",
          "select",
          p.type,
          (v) => act("/staff/type", { id: p.id, type: v }, `${p.name} has a new user type.`),
          p.type ? types : [["", "Choose one"], ...types],
        );
      edit.append(
        el("summary", "", `Change what ${p.name} may do`),
        tBox,
        el("p", "soft", "Single rights for this person only. Choosing another user type clears them."),
        box,
        button("Save these rights", () => {
          const on = chosen();
          act(
            "/staff/rights",
            { id: p.id, rights: Object.fromEntries(Object.keys(s.every).map((r) => [r, on.includes(r)])) },
            `Saved. ${p.name}'s app changes within seconds.`,
          );
        }),
      );
      return [
        `${p.name}, ${p.role}` + (p.own ? ` with ${many(p.own, "change", "changes")}` : ""),
        [p.seen ? `Last used ${ago(p.seen)}.` : "Not signed in now."],
        [
          button(
            "Make a new password",
            sure(`Make a new password for ${p.name}? The old one stops working.`, () => give(p.name, p.type, true)),
          ),
          button(
            "Remove this sign-in",
            sure(`Remove ${p.name}'s sign-in? They are signed out at once.`, () => {
              once = null;
              act("/staff/remove", { id: p.id }, `${p.name} can no longer sign in.`);
            }),
          ),
          edit,
        ],
      ];
    }),
    s.limited ? "Nobody below your user type has a sign-in yet." : "Nobody has their own sign-in yet.",
  );
  return [
    el(
      "p",
      "soft",
      "Give each person a password of their own. Their work is saved under their name, and you can take away one person's access without changing it for the others. The user type decides what they see and may do.",
    ),
    list,
    form,
  ];
}
/** WhatsApp through the official API: Meta itself or a provider. The keys are typed here and never shown again. */
let waWay = "";
function whatsappPart(s) {
  const w = s.whatsapp,
    way = waWay || w?.way || "meta",
    other = way === "other",
    form = el("form", "grid", ""),
    at = {},
    same_ = w?.way === way,
    steps = (list) => {
      const o = el("ol", "soft", "");
      o.append(...list.map((t) => el("li", "", t)));
      return o;
    };
  const input = (k, label, value = "", secret = false, wide = false) => {
    const [f, x] = field(label, "input", value, () => {});
    if (secret) {
      x.type = "password";
      x.placeholder = same_ ? "Saved. Leave empty to keep it" : "";
    }
    x.required = !secret || !same_;
    x.autocomplete = "off";
    if (wide) f.classList.add("wide");
    at[k] = x;
    form.append(f);
    return x;
  };
  const [wBox] = field(
    "Where your WhatsApp API is from",
    "select",
    way,
    (v) => {
      waWay = v;
      drawPanel();
    },
    [
      ["meta", "Meta itself (WhatsApp Cloud API)"],
      ["other", "Another provider, such as AiSensy, Interakt, WATI or Gupshup"],
    ],
  );
  wBox.classList.add("wide");
  form.append(wBox);
  if (!other) {
    input("phoneId", "Phone number ID", w?.phoneId).inputMode = "numeric";
    input("business", "WhatsApp Business account ID", w?.business).inputMode = "numeric";
    input("token", "Permanent access token", "", true);
    input("secret", "App secret", "", true);
  } else {
    input("url", "Address for sending messages (https://…)", w?.url, false, true);
    input("header", "Name of the header for the key", w?.header || "Authorization");
    input("key", "API key, exactly as the provider writes it", "", true);
    input("number", "Your WhatsApp number", same_ ? w.number : "").required = false;
    const [f, x] = field(
      "Message shape, only if your provider does not use Meta's own form",
      "textarea",
      same_ ? w.shape : "",
      () => {},
    );
    x.placeholder = '{"phone": "{to}", "message": "{text}", "templateName": "{template}", "params": "{values}"}';
    x.maxLength = 3000;
    f.classList.add("wide");
    at.shape = x;
    form.append(f);
  }
  form.append(el("button", "main", w ? "Save the new details" : "Connect WhatsApp"));
  form.onsubmit = (e) => {
    e.preventDefault();
    say("Checking the details…");
    act(
      "/whatsapp",
      { way, ...Object.fromEntries(Object.entries(at).map(([k, x]) => [k, x.value.trim()])) },
      other
        ? "Saved. Now paste the receiving address at your provider."
        : "WhatsApp is connected. Now do the last step at Meta, so that replies arrive.",
    ).then(async (ok) => {
      if (ok) {
        waWay = "";
        await afterWa();
      }
    });
  };
  const intro = el(
    "p",
    "soft",
    "Send and receive WhatsApp messages inside the app. You need a WhatsApp Business API account, from Meta or a provider. They charge for messages, not this app. Nothing is sent by itself, except the daily report if you switch it on.",
  );
  if (!w)
    return [
      intro,
      other
        ? steps([
            "Ask your provider for the address for sending messages and an API key.",
            "Paste them here and press Connect WhatsApp.",
            "The app then gives you an address for receiving messages. Paste it at your provider under webhook.",
          ])
        : steps([
            "At developers.facebook.com, open your app, then WhatsApp, API setup. Copy the phone number ID and the business account ID.",
            "In Meta Business settings, under System users, make a permanent token with the rights whatsapp_business_messaging and whatsapp_business_management.",
            "The app secret is under App settings, Basic.",
            "Use a number that is not in use on the normal WhatsApp app, unless your provider says that both work together.",
          ]),
      form,
    ];
  const change = el("details", "", "");
  change.open = !!waWay;
  change.append(el("summary", "", "Change the WhatsApp details"), form);
  const info = el("div", "", "");
  info.append(
    el(
      "p",
      "",
      `Connected${w.number ? ` with ${w.number}` : ""}${w.name ? ", " + w.name : ""}, ${w.way === "meta" ? "through Meta" : "through " + new URL(w.url).hostname}.`,
    ),
    el(
      "p",
      "soft",
      w.heard
        ? `Last news from WhatsApp ${ago(w.heard)}.`
        : "Nothing has come in from WhatsApp yet. Do the step below, then write to your business number from another phone.",
    ),
  );
  if (w.last) info.append(el("p", "hot", "Replies may not arrive yet. " + w.last));
  const get = el("details", "", "");
  get.open = !w.heard;
  get.append(
    el("summary", "", "Receive replies: paste this at " + (w.way === "meta" ? "Meta" : "your provider")),
    copyLine(w.way === "meta" ? "Callback URL:" : "Webhook address:", w.hook),
    ...(w.way === "meta" ? [copyLine("Verify token:", w.verify)] : []),
    el(
      "p",
      "soft",
      w.way === "meta"
        ? "At Meta, open your app, then WhatsApp, Configuration. Paste both, press Verify and save, and switch on the field called messages. If the same Meta app already serves GiftFlow or another system, make a separate Meta app, because one app sends its replies to one address only."
        : 'Paste it where your provider asks for a webhook for incoming messages. Meta\'s own form is understood, and so is a simple one: {"from": "919876543210", "text": "Hello", "name": "Ravi", "id": "1"}. Keep this address private.',
    ),
  );
  const tpl = el("details", "", ""),
    usable = w.templates.filter((t) => t.fits);
  tpl.append(
    el("summary", "", `Approved templates (${usable.length})`),
    el(
      "p",
      "soft",
      "Only an approved template can start a conversation, or continue one after 24 hours. Templates are written and approved at Meta or your provider.",
    ),
    listOf(
      w.templates.map((t) => [
        `${t.name} (${t.language})`,
        [
          t.body,
          !t.fits &&
            "Cannot be sent from here, because it has a picture, a special button or a blank outside the main text.",
        ],
        w.way === "other"
          ? [
              button("Remove this template", () =>
                act("/whatsapp", { template: { ...t, remove: true } }, "Template removed.").then(afterWa),
              ),
            ]
          : [],
      ]),
      "No templates yet.",
    ),
  );
  if (w.way === "meta")
    tpl.append(
      button("Get the newest templates", () =>
        act("/whatsapp", { refresh: true }, "The list is up to date.").then(afterWa),
      ),
    );
  else {
    const f = el("form", "grid", ""),
      [a, n] = field("Template name", "input", "", () => {}),
      [b, l] = field("Language code, such as en", "input", "en", () => {}),
      [c, t] = field("Its text, with {{1}} for each blank", "textarea", "", () => {});
    n.required = l.required = t.required = true;
    c.classList.add("wide");
    f.append(a, b, c, el("button", "main", "Add this template"));
    f.onsubmit = (e) => {
      e.preventDefault();
      act("/whatsapp", { template: { name: n.value, language: l.value, body: t.value } }, "Template added.").then(
        afterWa,
      );
    };
    tpl.append(f);
  }
  const day_ = el("details", "", ""),
    rf = el("form", "bar", ""),
    [tB, to] = field("Your own WhatsApp number", "input", w.report?.to || "", () => {}),
    [hB, hour] = field(
      "Send it at (India time)",
      "select",
      String(w.report?.hour ?? 8),
      () => {},
      Array.from({ length: 18 }, (_, i) => [i + 5, `${(i + 5) % 12 || 12} ${i + 5 < 12 ? "AM" : "PM"}`]),
    ),
    [pB, pick] = field("Template for days when you did not write", "select", w.report?.template || "", () => {}, [
      ["", "None"],
      ...usable
        .filter((t) => new Set(t.body.match(/\{\{\s*\w+\s*\}\}/g)).size === 1)
        .map((t) => [t.key, `${t.name} (${t.language})`]),
    ]);
  to.type = "tel";
  to.required = true;
  rf.append(tB, hB, pB, el("button", "main", w.report ? "Save the daily report" : "Switch on the daily report"));
  rf.onsubmit = (e) => {
    e.preventDefault();
    act("/whatsapp", { report: { to: to.value, hour: +hour.value, template: pick.value } }, "The daily report is on.");
  };
  day_.append(
    el("summary", "", `Daily report on WhatsApp (${w.report ? "on" : "off"})`),
    el(
      "p",
      "soft",
      "Sends new leads and follow-ups to one number each day. WhatsApp allows the full report only within 24 hours after that number last wrote to your business number. On other days it goes as one line in a template with exactly one blank.",
    ),
    rf,
  );
  if (w.report) {
    const a = el("div", "acts", "");
    a.append(
      button("Send the report now", () => act("/whatsapp", { test: true }, "Sent.")),
      button("Switch off the daily report", () =>
        act("/whatsapp", { report: null }, "The daily report on WhatsApp is off."),
      ),
    );
    day_.append(a);
  }
  const off = el("div", "acts", "");
  off.append(
    button(
      "Disconnect WhatsApp",
      sure("Disconnect WhatsApp? Messages stay saved, but nothing can be sent or received.", () => {
        waWay = "";
        act("/whatsapp", { off: true }, "WhatsApp is disconnected.").then(afterWa);
      }),
    ),
  );
  return [intro, info, get, tpl, day_, change, off];
}
/** The Messages page appears or goes as soon as WhatsApp is connected or disconnected. */
async function afterWa() {
  try {
    await load();
    showRights();
    draw();
  } catch {}
}
/** What a person sees here who may manage the sign-ins of others but does not have the admin password. */
function drawLimited() {
  const card = el("section", "card", ""),
    all = el("details", "card", "");
  card.append(el("h2", "", "Staff sign-ins"), ...staffPart(state));
  all.append(
    el("summary", "", "Open all settings with the admin password"),
    passwordForm("Admin password", "Open all settings", async (p) => {
      await api("/admin/unlock", { proof: p });
      say("");
      await regain();
      await drawSettings();
    }),
  );
  $("setTabs").hidden = true;
  $("setOut").replaceChildren(
    ...(once ? [el("p", "hot", once.text), copyLine(once.label, once.value)] : []),
    card,
    all,
  );
}
/** The user types from the top of the hierarchy to the bottom, and the shared password. */
function typesPart(s) {
  const editor_ = (t, title_) => {
    const box = el("details", "", ""),
      form = el("form", "", ""),
      [nBox, n] = field("Name of the user type", "input", t.name, () => {}),
      every =
        t.id === "shared"
          ? Object.fromEntries(Object.entries(s.every).filter(([r]) => !["all", "people"].includes(r)))
          : s.every,
      [rights, chosen] = rightsForm(every, t.rights || []);
    n.maxLength = 40;
    n.required = true;
    if (t.id !== "shared") form.append(nBox);
    form.append(rights, el("button", "main", t.id ? "Save this user type" : "Add this user type"));
    box.append(el("summary", "", title_), form);
    form.onsubmit = (e) => {
      e.preventDefault();
      act("/types/save", { id: t.id, name: n.value.trim(), rights: chosen() }, "Saved. It applies within seconds.");
    };
    return box;
  };
  const list = listOf(
    [
      ...s.types.map((t, i) => [
        `${i + 1}. ${t.name}`,
        [
          `${t.rights.length} of ${Object.keys(s.every).length} rights. ${many(s.staff.filter((p) => p.type === t.id).length, "person", "people")}.` +
            (t.rights.includes("all") ? "" : " Sees only their own leads."),
        ],
        [
          ...(i
            ? [button("Move up", () => act("/types/move", { id: t.id, up: true }, `${t.name} is higher now.`))]
            : []),
          ...(i < s.types.length - 1
            ? [button("Move down", () => act("/types/move", { id: t.id }, `${t.name} is lower now.`))]
            : []),
          button(
            "Remove this type",
            sure(`Remove the user type ${t.name}?`, () => act("/types/remove", { id: t.id }, `${t.name} is removed.`)),
          ),
          editor_(t, `Change what ${t.name} may do`),
        ],
      ]),
      [
        "Shared password",
        [
          "For people without a sign-in of their own. They always see every lead, because the app cannot know who they are.",
        ],
        [editor_(s.shared, "Change what the shared password allows")],
      ],
    ],
    "",
  );
  return [
    el(
      "p",
      "soft",
      "The list runs from the top to the bottom. Someone who may manage sign-ins can do so only for types below their own, and cannot give a right they do not have. The admin password always allows everything.",
    ),
    list,
    editor_({ name: "", rights: ["contacts", "status", "edit"] }, "Add a new user type"),
  ];
}

function drawPanel() {
  if (state.limited) return drawLimited();
  const s = state,
    out = [],
    base = location.origin + "/api/v1";
  let card;
  const part = (title, ...items) => {
    card = el("section", "card", "");
    card.append(el("h2", "", title), ...items);
    out.push([title, card]);
  };

  part("Staff sign-ins", ...staffPart(s));
  const [ownLabel, ownOnly] = tick(
      "Switch off the shared password, so that people must use their own",
      s.settings.ownOnly,
    ),
    ownBox = el("div", "ticks", "");
  ownBox.append(ownLabel);
  card.append(ownBox);
  ownOnly.onchange = () => {
    if (
      ownOnly.checked &&
      !confirm("Sign out everyone who used the shared password? Your admin password still works.")
    ) {
      ownOnly.checked = false;
      return;
    }
    act(
      "/staff/only",
      { on: ownOnly.checked },
      ownOnly.checked ? "The shared password is off." : "The shared password works again.",
    ).then((ok) => {
      if (!ok) ownOnly.checked = !!state?.settings.ownOnly;
    });
  };

  part("User types", ...typesPart(s));

  const tpForm = el("form", "grid", ""),
    tpAt = {};
  for (const name of [...new Set([...Object.keys(READY), ...Object.keys(s.templates)])]) {
    const [f, x] = field(name, "textarea", s.templates[name] || READY[name], () => {});
    x.maxLength = 1500;
    f.classList.add("wide");
    tpAt[name] = x;
    tpForm.append(f);
  }
  const [tnBox, tn] = field("Name of one more template, if you need it", "input", "", () => {});
  tn.maxLength = 60;
  const [ttBox, tt] = field("Its text", "textarea", "", () => {});
  tt.maxLength = 1500;
  tnBox.classList.add("wide");
  ttBox.classList.add("wide");
  tpForm.append(tnBox, ttBox, el("button", "main", "Save the templates"));
  tpForm.onsubmit = (e) => {
    e.preventDefault();
    const own = Object.fromEntries(
      Object.entries(tpAt)
        .map(([k, x]) => [k, x.value.trim()])
        .filter(([k, v]) => v && v !== READY[k]),
    );
    if (tn.value.trim() && tt.value.trim()) own[tn.value.trim()] = tt.value.trim();
    act("/templates", { templates: own }, "Templates saved. “Write message” uses them now.").then((ok) => {
      if (ok) data.templates = ok.templates;
    });
  };
  const tpMore = el("details", "", "");
  tpMore.append(el("summary", "", "Read and change the templates"), tpForm);
  part(
    "Message templates",
    el(
      "p",
      "soft",
      "Ready first messages for each occasion. The app fills in {company}, {name}, {city}, {festival} and {me}. Empty a box to get its first text back.",
    ),
    tpMore,
  );

  const [box, choice] = field(
    "Sign people out automatically",
    "select",
    s.settings.logout,
    () =>
      act("/settings", { logout: +choice.value }, "Auto logout saved for everyone.").then(() => {
        logoutAfter = state?.settings.logout ?? logoutAfter;
      }),
    s.choices.map((c) => [c, LOGOUT_TEXT[c]]),
  );
  choice.value = String(s.settings.logout);
  part(
    "Auto logout",
    el(
      "p",
      "soft",
      "A refresh never signs anyone out. This time counts from the last tap, click, scroll or key press.",
    ),
    box,
  );

  part(
    `Signed-in devices (${s.sessions.length})`,
    listOf(
      s.sessions.map((d) => [
        (d.name ? d.name + ": " : "") + device(d.agent) + (d.here ? " (this one)" : ""),
        [`Last used ${ago(d.seen)}. Signed in ${ago(d.made)}.`],
        d.here
          ? []
          : [button("Sign out this device", () => act("/signout", { id: d.id }, "That device is signed out."))],
      ]),
      "",
    ),
  );
  if (s.sessions.length > 1) {
    const p = el("div", "acts", "");
    p.append(
      button(
        "Sign out all other devices",
        sure("Sign out every device except this one?", () => act("/signout", {}, "All other devices are signed out.")),
      ),
    );
    card.append(p);
  }

  // What the AI helper knows
  const abForm = el("form", "grid", ""),
    [abBox, ab] = field(
      "What you sell, to whom, and what makes you different. Leave prices out if staff should not send them.",
      "textarea",
      s.about,
      () => {},
    );
  ab.maxLength = 2000;
  abBox.classList.add("wide");
  abForm.append(abBox, el("button", "main", "Save the description"));
  abForm.onsubmit = (e) => {
    e.preventDefault();
    act("/about", { about: ab.value }, "Saved. New messages will use it.");
  };
  part(
    "AI helper",
    el(
      "p",
      "soft",
      "The AI reads this when it writes messages and answers questions. It is kept on your server and never shown publicly. Phone numbers, emails and notes are not given to the AI.",
    ),
    abForm,
  );

  const aiForm = el("form", "bar", ""),
    [aiBox, ai] = field("Service", "select", "", () => {}, [
      ["groq", "Groq (free, 100 answers a day)"],
      ["deepseek", "DeepSeek (paid, very cheap)"],
    ]),
    [akBox, ak] = field("Key from that service", "input", "", () => {});
  ai.selectedIndex = 0;
  ak.type = "password";
  ak.required = true;
  ak.autocomplete = "off";
  aiForm.append(aiBox, akBox, el("button", "main", "Connect this AI service"));
  aiForm.onsubmit = (e) => {
    e.preventDefault();
    say("Checking the key…");
    act("/ai", { provider: ai.value, key: ak.value }, "Connected. The AI helper can use it now.");
  };
  const aiMore = el("details", "", "");
  aiMore.append(
    el("summary", "", s.extraAI ? `Extra AI service: ${s.extraAI} is connected` : "Add an extra AI service (optional)"),
    el(
      "p",
      "soft",
      "The app already has free AI built in. Groq takes over when the day's free allowance is used up. DeepSeek is asked first. They get company facts and your description above, never phone numbers, emails or notes. DeepSeek keeps data in China.",
    ),
    ...(s.extraAI ? [button("Remove " + s.extraAI, () => act("/ai", {}, "Removed."))] : [aiForm]),
  );
  card.append(aiMore);

  // Goal
  const glForm = el("form", "bar", ""),
    [gnBox, gn] = field("Number of clients", "input", s.goal?.clients || "", () => {}),
    [gvBox, gv] = field(
      "Smallest order that counts, such as 10L",
      "input",
      s.goal?.value ? s.goal.value.toLocaleString("en-IN") : "",
      () => {},
    );
  gn.type = "number";
  gn.min = 0;
  glForm.append(gnBox, gvBox, el("button", "main", "Save the goal"));
  glForm.onsubmit = (e) => {
    e.preventDefault();
    const v = amount(gv.value);
    if (Number.isNaN(v)) return say("Type the order value like 10L or 1000000.", true);
    act("/goal", { clients: +gn.value || 0, value: v || 0 }, "Goal saved. It now shows on Today.").then((ok) => {
      if (ok) {
        data.goal = ok.goal;
        drawToday();
      }
    });
  };
  part("Your goal", el("p", "soft", "Shown on the Today page, so the team sees how close you are."), glForm);

  // Order estimate
  const kForm = el("form", "bar", ""),
    [k1Box, k1] = field("Lowest usual price of one kit (₹)", "input", s.kit?.min || "", () => {}),
    [k2Box, k2] = field("Highest usual price of one kit (₹)", "input", s.kit?.max || "", () => {});
  k1.type = k2.type = "number";
  k1.min = k2.min = 0;
  kForm.append(k1Box, k2Box, el("button", "main", "Save the prices"));
  kForm.onsubmit = (e) => {
    e.preventDefault();
    act(
      "/kit",
      { min: +k1.value || 0, max: +k2.value || 0 },
      "Saved. Leads with a number of people in the news now show an order range.",
    ).then(async (ok) => {
      if (ok) {
        await load().catch(() => {});
        draw();
      }
    });
  };
  part(
    "Order estimate",
    el(
      "p",
      "soft",
      "Used to show a rough order value on a lead, such as 200 kits, ₹2 lakh to ₹4 lakh. People who may see order values see that estimate. Until you type your prices, cards show a market guess of ₹800 to ₹2,000 a kit.",
    ),
    kForm,
  );

  // Daily report on Telegram: connect, change or switch off at any time
  const tgForm = el("form", "bar", ""),
    [tgBox, tg] = field(s.report ? "New bot token from BotFather" : "Bot token from BotFather", "input", "", () => {});
  tg.type = "password";
  tg.required = true;
  tg.autocomplete = "off";
  tgForm.append(tgBox, el("button", "main", "Connect Telegram"));
  tgForm.onsubmit = (e) => {
    e.preventDefault();
    say("Connecting to Telegram…");
    act("/report", { token: tg.value.trim(), hour: +hour.value }, "Connected. Telegram should show a message now.");
  };
  const [hourBox, hour] = field(
    "Send it at (India time)",
    "select",
    String(s.report?.hour ?? 8),
    () => {
      if (s.report) act("/report", { hour: +hour.value }, "The hour is changed.");
    },
    Array.from({ length: 18 }, (_, i) => [i + 5, `${(i + 5) % 12 || 12} ${i + 5 < 12 ? "AM" : "PM"}`]),
  );
  const tgOn = el("div", "acts", ""),
    steps = el("ol", "soft", ""),
    tgMore = el("details", "", "");
  steps.append(
    ...[
      "In Telegram, search for BotFather, send /newbot and follow its two questions.",
      "Open the new bot, or add it to your team's group, and send it any message.",
      "Copy the token BotFather gave you and paste it here.",
    ].map((t) => el("li", "", t)),
  );
  tgOn.append(
    button("Send today's report now", () => act("/report", { test: true }, "Sent.")),
    button(
      "Disconnect Telegram",
      sure("Disconnect Telegram? The daily report stops. You can connect again at any time.", () =>
        act("/report", { off: true }, "Telegram is disconnected."),
      ),
    ),
  );
  tgMore.append(
    el("summary", "", "Change the chat or the bot"),
    el(
      "p",
      "soft",
      "To send it to another person or group: add the bot there, send it a message in that chat, then press this.",
    ),
    button("Use the newest chat", () => act("/report", { again: true }, (r) => `Reports now go to ${r.report.to}.`)),
    el(
      "p",
      "soft",
      "To use another bot, paste its token. The present one keeps working until the new one is accepted.",
    ),
    tgForm,
  );
  part(
    "Daily report on Telegram",
    el(
      "p",
      "soft",
      s.report
        ? `Connected to ${s.report.to}. It lists the best new leads and the day's follow-ups, without phone numbers or emails.`
        : "Optional and free. Once a day it sends the best new leads and the follow-ups due, and tells you if the news updates stop. Everything else works without it.",
    ),
    hourBox,
    ...(s.report ? [tgOn, tgMore] : [steps, tgForm]),
  );

  // The same report by email, through a free Resend account of the admin's own.
  const mlForm = el("form", "bar", ""),
    [mkBox, mk] = field(s.mail ? "New key from Resend" : "Key from Resend", "input", "", () => {}),
    [mtBox, mt] = field("Your email address", "input", s.mail?.to || "", () => {});
  mk.type = "password";
  mk.required = mt.required = true;
  mk.autocomplete = "off";
  mt.type = "email";
  mlForm.append(mkBox, mtBox, el("button", "main", "Connect the email"));
  const [mhBox, mh] = field(
    "Send it at (India time)",
    "select",
    String(s.mail?.hour ?? 8),
    () => {
      if (s.mail) act("/mail", { hour: +mh.value }, "The hour is changed.");
    },
    Array.from({ length: 18 }, (_, i) => [i + 5, `${(i + 5) % 12 || 12} ${i + 5 < 12 ? "AM" : "PM"}`]),
  );
  mlForm.onsubmit = (e) => {
    e.preventDefault();
    say("Sending a first email…");
    act(
      "/mail",
      { key: mk.value.trim(), to: mt.value.trim(), hour: +mh.value },
      "Connected. The first report is in your inbox now, or in spam.",
    );
  };
  const mlOn = el("div", "acts", ""),
    mlSteps = el("ol", "soft", "");
  mlOn.append(
    button("Send today's email now", () => act("/mail", { test: true }, "Sent.")),
    button(
      "Disconnect the email",
      sure("Stop the daily email?", () => act("/mail", { off: true }, "The daily email is off.")),
    ),
  );
  mlSteps.append(
    ...[
      "Open resend.com and make a free account with the email address that should get the report.",
      "Choose API Keys, then Create API Key, and copy the key.",
      "Paste it here with the same email address.",
    ].map((t) => el("li", "", t)),
  );
  part(
    "Daily report by email",
    el(
      "p",
      "soft",
      s.mail
        ? `Goes to ${s.mail.to} once a day, with new Hot leads and the follow-ups due.`
        : "Optional and free. Once a day it sends new Hot leads and the follow-ups due. Resend delivers it, so it sees the company names in it, but no phone numbers or emails.",
    ),
    mhBox,
    ...(s.mail ? [mlOn] : [mlSteps, mlForm]),
  );
  part("WhatsApp messages", ...whatsappPart(s));

  // Do not contact
  const dnForm = el("form", "bar", ""),
    [dnBox, dn] = field("Email, phone number or web domain", "input", "", () => {});
  dn.required = true;
  dn.autocomplete = "off";
  dnForm.append(
    dnBox,
    el("button", "main", "Add to the list"),
    button("Take off the list", () =>
      dn.value.trim()
        ? act("/unblock", { value: dn.value }, "Taken off the list.")
        : say("Type what to take off the list.", true),
    ),
  );
  dnForm.onsubmit = (e) => {
    e.preventDefault();
    if (confirm(`Delete everything about "${dn.value.trim()}" and never show it again?`))
      act("/block", { value: dn.value }, "Deleted, and it will not come back.").then(async (ok) => {
        if (ok) {
          places = null;
          await load().catch(() => {});
          draw();
          drawReport();
          sync();
        }
      });
  };
  part(
    "Do not contact",
    el(
      "p",
      "soft",
      "When someone asks you to stop, add them here. Their details are deleted from this app and cannot be saved again. Delete them in your Google Sheet and GiftFlow yourself.",
    ),
    listOf(
      [...s.stopped.companies, ...s.stopped.domains].map((x) => [
        x,
        [],
        [
          button("Take off the list", () =>
            act("/unblock", { value: x }, `${x} is off the list. It returns when it is next in the news.`),
          ),
        ],
      ]),
      "No companies or domains yet.",
    ),
    s.blocked
      ? el(
          "p",
          "soft",
          `${s.blocked} hidden details of people are on the list. The app keeps only a fingerprint of them, so it cannot show them.`,
        )
      : "",
    dnForm,
  );
  part(
    "Where contacts come from",
    el(
      "p",
      "soft",
      "The app reads only the public pages of a company's own website, and only where that website allows it. It keeps the page and date for each contact and checks again after 90 days. It never opens LinkedIn, never guesses an email address and never sends a message by itself. Names, phone numbers and emails are not given to the AI. Start with a call or a personal email, and stop when someone asks.",
    ),
  );

  part("Lead sources", ...sourcesPart(s));

  // GiftFlow
  const gfForm = el("form", "bar", ""),
    [gfBox, gf] = field("Lead address from GiftFlow", "input", "", () => {});
  gf.type = "url";
  gf.required = true;
  gf.autocomplete = "off";
  gfForm.append(gfBox, el("button", "main", "Connect GiftFlow"));
  gfForm.onsubmit = (e) => {
    e.preventDefault();
    act("/giftflow", { url: gf.value }, "GiftFlow is connected. Open Leads to send a company.").then(async (ok) => {
      if (ok) {
        await load().catch(() => {});
        draw();
        drawReport();
        drawEvents();
      }
    });
  };
  const gfOff = el("div", "acts", "");
  gfOff.append(
    button(
      "Disconnect GiftFlow",
      sure("Disconnect GiftFlow? Leads already sent stay there.", () =>
        act("/giftflow", {}, "GiftFlow is disconnected.").then(() => {
          data.giftflow = null;
          draw();
          drawReport();
          drawEvents();
        }),
      ),
    ),
  );
  part(
    "GiftFlow",
    el(
      "p",
      "soft",
      s.giftflow
        ? `Connected to ${s.giftflow}. Companies and people met now have a “Send to GiftFlow” button.`
        : "In GiftFlow, open Settings, then Connections. Copy the address under “Website, JustDial and Sulekha” and paste it here.",
    ),
    s.giftflow ? gfOff : gfForm,
  );

  // Keys
  const keyForm = el("form", "bar", ""),
    [nameBox, name] = field("Name, such as Zoho CRM", "input", "", () => {});
  name.required = true;
  name.maxLength = 60;
  const [t1, priv] = tick("May read phone, email, messages and notes"),
    [t2, write] = tick("May change a company's status"),
    [t4, sendTick] = tick("May send WhatsApp messages"),
    ticks = el("div", "ticks", "");
  ticks.append(t1, t2, t4);
  sendTick.onchange = () => {
    if (sendTick.checked) priv.checked = true;
  };
  keyForm.append(nameBox, el("button", "main", "Create key"), ticks);
  ticks.style.flexBasis = "100%";
  keyForm.onsubmit = (e) => {
    e.preventDefault();
    once = null;
    act("/keys/add", { name: name.value, private: priv.checked, write: write.checked, send: sendTick.checked }, (r) => {
      once = { text: "Copy this key now. It is shown only once.", label: "New API key:", value: r.key };
      drawPanel();
      scrollTo(0, 0);
      return "Key created.";
    });
  };
  part(
    "API keys: let a CRM pull your data",
    el(
      "p",
      "soft",
      "Any CRM or tool that can call a web address can read your companies, events and people met. Give each one its own key, so you can remove one without affecting the others.",
    ),
    listOf(
      s.keys.map((k) => [
        `${k.name} (ends in ${k.hint})`,
        [
          [
            k.private ? "Reads contact details" : "No contact details",
            k.write ? "can change statuses" : !k.send && "read only",
            k.send && "can send WhatsApp messages",
          ]
            .filter(Boolean)
            .join(", ") + ".",
          `Last used ${ago(k.used)}.`,
        ],
        [
          button(
            "Remove this key",
            sure(`Remove the key "${k.name}"? Whatever uses it stops working.`, () => {
              once = null;
              act("/keys/remove", { id: k.id }, "Key removed.");
            }),
          ),
        ],
      ]),
      "No keys yet.",
    ),
    keyForm,
  );
  const help = el("details", "", ""),
    pre = (t) => {
      const x = el("pre", "", t);
      x.tabIndex = 0;
      return x;
    };
  help.append(
    el("summary", "", "How to connect"),
    copyLine("Companies:", base + "/leads"),
    copyLine("Events:", base + "/events"),
    copyLine("People met:", base + "/people"),
    el("p", "", "Send the key in a header called X-API-Key. For example:"),
    pre(`curl -H "X-API-Key: YOUR_KEY" "${base}/leads?priority=A&per_page=50"`),
    el("p", "", "Only what changed since your last pull:"),
    pre(`${base}/leads?updated_since=2026-12-25T00:00:00Z`),
    el(
      "p",
      "",
      "Also available: status, signal, place, search and has_contact as filters, and format=csv for a spreadsheet. A key that may change statuses can send:",
    ),
    pre(
      `curl -X PATCH -H "X-API-Key: YOUR_KEY" -H "Content-Type: application/json" -d '{"status":"Contacted"}' "${base}/leads/LEAD_ID"`,
    ),
    copyLine("WhatsApp messages:", base + "/messages"),
    el("p", "", "Read messages with a key that may read contact details. Send one with a key that may send:"),
    pre(
      `curl -X POST -H "X-API-Key: YOUR_KEY" -H "Content-Type: application/json" -d '{"to":"919876543210","text":"Hello"}' "${base}/messages"`,
    ),
    copyLine("Full description, which Postman, Make and n8n can import:", base + "/openapi.json"),
  );
  card.append(help);

  // Webhooks
  const hookForm = el("form", "grid", ""),
    [b1, hName] = field("Name, such as HubSpot through Zapier", "input", "", () => {}),
    [b2, url] = field("Web address to send to (https://…)", "input", "", () => {}),
    [b3, auth] = field("Authorization header, if the CRM asks for one", "input", "", () => {});
  hName.required = url.required = true;
  hName.maxLength = 60;
  url.type = "url";
  auth.type = "password";
  auth.autocomplete = "off";
  const boxes = Object.entries(HOOK_TEXT).map(([k, t]) => [k, ...tick(t, k.startsWith("lead."))]),
    [t3, hPriv] = tick("Include phone, email, messages and notes"),
    row2 = el("div", "ticks wide", "");
  row2.append(...boxes.map((b) => b[1]), t3);
  const add = el("button", "main", "Add connection");
  hookForm.append(b1, b2, b3, row2, add);
  hookForm.onsubmit = (e) => {
    e.preventDefault();
    once = null;
    act(
      "/hooks/add",
      {
        name: hName.value,
        url: url.value,
        auth: auth.value,
        private: hPriv.checked,
        events: boxes.filter((b) => b[2].checked).map((b) => b[0]),
      },
      (r) => {
        once = {
          text: "Connection added. This secret is only needed if the other side checks signatures. It is shown once.",
          label: "Signing secret:",
          value: r.secret,
        };
        drawPanel();
        scrollTo(0, 0);
        return "Connection added. Press Send a test next.";
      },
    );
  };
  part(
    "Automatic push: send changes to a CRM",
    el(
      "p",
      "soft",
      "The app sends each new company or change to a web address as it happens. In Zapier, Make, n8n, Pabbly or Zoho Flow, create a webhook trigger and paste its address here.",
    ),
    listOf(
      s.hooks.map((h) => [
        h.name + (h.paused ? " (paused)" : ""),
        [
          new URL(h.url).hostname +
            ". Sends: " +
            h.events.map((e) => HOOK_TEXT[e].split(" (")[0].toLowerCase()).join(", ") +
            (h.private ? ", with contact details." : ", without contact details."),
          h.last ? `Last try ${ago(h.last)}: ${h.result}.` : "Nothing sent yet.",
          (h.waiting || h.failed) && `${h.waiting} waiting, ${h.failed} given up after six tries.`,
        ],
        [
          button("Send a test", () =>
            act("/hooks/test", { id: h.id }, (r) =>
              r.result.ok ? "Test delivered." : "Test failed. " + r.result.result + ".",
            ),
          ),
          button(
            "Send all companies now",
            sure(`Send all current companies to "${h.name}"? Each one arrives as a new company, so do this once.`, () =>
              act("/hooks/sendall", { id: h.id }, (r) => `${r.queued} companies are on their way.`),
            ),
          ),
          ...(h.failed
            ? [button("Try failed ones again", () => act("/hooks/retry", { id: h.id }, "Trying again now."))]
            : []),
          button(h.paused ? "Switch this on again" : "Pause this connection", () =>
            act("/hooks/pause", { id: h.id, paused: !h.paused }),
          ),
          button(
            "Remove this connection",
            sure(`Remove "${h.name}"?`, () => {
              once = null;
              act("/hooks/remove", { id: h.id }, "Connection removed.");
            }),
          ),
        ],
      ]),
      "No connections yet.",
    ),
    hookForm,
  );

  const save_ = button("Download a full backup", async () => {
    try {
      save(
        `buying-signals-backup-${iso(today())}.json`,
        JSON.stringify(await api("/admin/backup"), null, 1),
        "application/json",
      );
      say("Backup downloaded. It holds contact details, so keep it safe.");
    } catch (e) {
      say(e.message, true);
    }
  });
  const acts = el("div", "acts", "");
  acts.append(
    save_,
    button("Lock settings", async () => {
      try {
        await api("/admin/lock", {});
        state = once = null;
        await regain();
        drawSettings("Settings are locked.");
      } catch (e) {
        say(e.message, true);
      }
    }),
  );
  const change_ = el("details", "", "");
  change_.append(
    el("summary", "", "Change the admin password"),
    passwordForm(
      "New admin password, at least 10 characters",
      "Change the admin password",
      (p) => act("/password", { proof: p }, "Admin password changed."),
      true,
    ),
  );
  part("Backup and admin password", acts, change_);
  const open_ = el("div", "acts", "");
  open_.append(
    button("Open the audit log", () => {
      reportTab = "audit";
      show("report");
    }),
  );
  part(
    "Activity",
    el(
      "p",
      "soft",
      "Every sign-in, view, change, download and deletion is in the audit log, with the person and the time.",
    ),
    open_,
  );
  const chips = Object.keys(SECTIONS),
    at = (t) => {
      const g = SECTIONS[setTab].findIndex((x) => t.startsWith(x));
      return g < 0 ? 99 : g;
    };
  $("setTabs").hidden = false;
  $("setTabs").replaceChildren(
    ...chips.map((c) => {
      const b = button(c, () => {
        setTab = c;
        say("");
        drawPanel();
        $("setTabs").children[chips.indexOf(c)].focus();
      });
      b.ariaPressed = String(c === setTab);
      return b;
    }),
  );
  $("setOut").replaceChildren(
    ...(once ? [el("p", "hot", once.text), copyLine(once.label, once.value)] : []),
    ...out
      .filter(([t]) => at(t) < 99)
      .sort((a, b) => at(a[0]) - at(b[0]))
      .map((x) => x[1]),
  );
}
addEventListener("hashchange", () => {
  once = null;
});
