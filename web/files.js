// Files from official sites: company registers (data.gov.in, MCA) and stock exchange announcements (NSE, BSE).
// They can hold hundreds of thousands of companies, so this browser reads them piece by piece and sends only those that fit.
const REGION = [
  ["Bengaluru", "bengaluru|bangalore"],
  ["Mysuru", "mysuru|mysore"],
  ["Mangaluru", "mangaluru|mangalore"],
  ["Hubballi", "hubballi|hubli"],
  ["Belagavi", "belagavi|belgaum"],
  ["Hosur", "hosur"],
  ["Coimbatore", "coimbatore"],
  ["Madurai", "madurai"],
  ["Tiruchirappalli", "tiruchirappalli|trichy"],
  ["Tiruppur", "tiruppur|tirupur"],
  ["Salem", "salem"],
  ["Vellore", "vellore"],
  ["Chennai", "chennai|sriperumbudur|oragadam"],
  ["Visakhapatnam", "visakhapatnam|vizag"],
  ["Vijayawada", "vijayawada"],
  ["Tirupati", "tirupati|sri city"],
  ["Hyderabad", "hyderabad|secunderabad"],
  ["Warangal", "warangal"],
  ["Kochi", "kochi|cochin|ernakulam"],
  ["Thiruvananthapuram", "thiruvananthapuram|trivandrum"],
  ["Kozhikode", "kozhikode|calicut"],
  ["Thrissur", "thrissur"],
  ["Puducherry", "puducherry|pondicherry"],
  ["Karnataka", "karnataka"],
  ["Tamil Nadu", "tamil ?nadu"],
  ["Telangana", "telangana"],
  ["Andhra Pradesh", "andhra pradesh|andhra"],
  ["Kerala", "kerala|keralam"],
].map(([name, words]) => [name, new RegExp(`\\b(?:${words})\\b`, "i")]);
const STATE_CODES = {
  KA: "Karnataka",
  TN: "Tamil Nadu",
  TZ: "Tamil Nadu",
  TG: "Telangana",
  TS: "Telangana",
  AP: "Andhra Pradesh",
  KL: "Kerala",
  PY: "Puducherry",
};
const regionOf = (t) => REGION.filter(([, re]) => re.test(t)).map(([name]) => name);

// The headings that each site uses, with everything but letters taken out.
const REGISTER = {
    name: /^(company|llp|companyllp|entity)?name(of(the)?(company|llp))?$|^companyname/,
    born: /^(company)?(dateof)?(registration|incorporation)(date)?(date)?$|^companyregistrationdate/,
    id: /^(cin|llpin|corporateidentificationnumber|cinllpin|cinnumber)$/,
    status: /^(company|llp)?status$/,
    capital: /^paidupcapital/,
    wider: /^(authori[sz]edcapital|totalobligationofcontribution)/,
    address: /address/,
    state: /^(company|registered)?state(code|name)?$/,
  },
  EXCHANGE = {
    company: /^(companyname|nameofthecompany|scripname|slongname|company)$/,
    subject: /^(subject|newssubject|newssub|headline|category|categoryname)$/,
    details: /^(details|description|more|announcement|headline)$/,
    when: /^(broadcastdatetime|broadcastdate|exchangedisseminatedtime|disseminationtime|dissemdt|newsdt|date|datetime|receipt)$/,
    file: /^(attachment|attachmentname|link)$/,
  };
function columns(head, kinds) {
  const at = {};
  for (const [i, h] of head.entries()) {
    const k = String(h)
      .toLowerCase()
      .replace(/[^a-z]/g, "");
    for (const [name, re] of Object.entries(kinds)) if (!(name in at) && re.test(k)) at[name] = i;
  }
  return at;
}
/** What kind of file it is, told by its headings: [kind, columns], or null. */
function fileKind(head) {
  const r = columns(head, REGISTER),
    x = columns(head, EXCHANGE);
  if ("name" in r && "born" in r) return ["register", r];
  if ("company" in x && "when" in x && ("subject" in x || "details" in x)) return ["exchange", x];
  return null;
}
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** 2001-04-12 from 12-04-2001, 12/04/2001, 12-Apr-2001, 2001-04-12 or the number of days that Excel keeps. */
function dayOf(v) {
  const t = String(v || "").trim(),
    put = (y, m, d) =>
      m >= 1 && m <= 12 && d >= 1 && d <= 31 ? [y, m, d].map((n) => String(n).padStart(2, "0")).join("-") : "";
  let m;
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date((Math.floor(Number(t)) - 25569) * 864e5).toISOString().slice(0, 10);
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) return put(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t))) return put(+m[3], +m[2], +m[1]);
  if ((m = /^(\d{1,2})[-/ ]([a-z]{3})[a-z]*[-/ ,]+(\d{4})/i.exec(t)))
    return put(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  return "";
}
const NAME_CASE = (s) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s.&(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : s;
/** One line of a register, or null when the company is closed or elsewhere. */
function registerRow(r, at) {
  const get = (k) => (k in at ? String(r[at[k]] ?? "").trim() : ""),
    born = dayOf(get("born")),
    status = get("status"),
    state = STATE_CODES[/^[A-Z]\d{5}([A-Z]{2})\d{4}/.exec(get("id"))?.[1]] || regionOf(get("state")).at(-1);
  const places = regionOf(get("address")),
    city = places[0] || state;
  if (!get("name") || !born || !city || (status && !/^act/i.test(status))) return null;
  if (!state && get("id").length === 21) return null; // registered in another state; only the address sounds like ours
  const number = (k) => Number(get(k).replace(/[^\d.]/g, "")) || 0;
  return { name: NAME_CASE(get("name")), born, city, capital: number("capital") || number("wider") };
}
// The kinds of announcement that are a reason to call. The first that fits counts.
const TOLD = [
  ["New HR leader", /\b(chief human resources?|chief people officer|chro|head[ -–of]{1,5}(hr|human resources?))\b/i],
  ["Award win", /great place to work|best (employer|workplace)|best companies to work/i],
  ["New hospital", /\b(open|launch|inaugurat|commenc|commission)\w*\b.{0,80}\bhospitals?\b/i],
  ["New hotel", /\b(open|launch|inaugurat|commenc|sign)\w*\b.{0,80}\b(hotel|resort)s?\b/i],
  ["New showroom", /\b(open|launch|inaugurat)\w*\b.{0,60}\b(showroom|store|branch)(es|s)?\b/i],
  [
    "New factory",
    /\b(commenc|commission|inaugurat|set(ting)? up|new|expan)\w*\b.{0,80}\b(plant|factory|manufacturing (facility|unit)|production)\b/i,
  ],
  [
    "New office",
    /\b(open|inaugurat|set(ting)? up|new)\w*\b.{0,60}\b(office|campus|development cent(re|er)|capability cent(re|er)|delivery cent(re|er))s?\b/i,
  ],
  ["Merger", /\b(amalgamation|merger|acquisition|acquires?|acquired)\b/i],
  ["Big order win", /\b(receiv|secur|bag|win|won|award)\w*\b.{0,60}\b(orders?|contracts?|letter of award)\b/i],
  ["Milestone", /\b(anniversary|\d+ years of|(silver|golden|diamond|platinum) jubilee)\b/i],
];
const NOT_NEWS =
  /\b(resign|cessation|retire|penalt|tax|gst|court|tribunal|nclt|show cause|demand|litigation|trading window|loss of (share )?certificate|registered office)\w*\b/i;
function exchangeRow(r, at) {
  const get = (k) => (k in at ? String(r[at[k]] ?? "").trim() : ""),
    title = [get("subject"), get("details")].filter((x, i, a) => x && a.indexOf(x) === i).join(": "),
    date = dayOf(get("when")),
    signal = NOT_NEWS.test(title) ? "" : TOLD.find(([, re]) => re.test(title))?.[0],
    places = regionOf(title);
  // An HR head is for the whole company. Everything else must name a place here, or the news may be from any part of India.
  if (!get("company") || !date || !signal || (!places.length && signal !== "New HR leader")) return null;
  return { company: NAME_CASE(get("company")), title: title.slice(0, 300), signal, places, date };
}

// ---- Reading the file
/** The rows of a CSV file of any size, in pieces. */
async function* csvRows(file) {
  let rest = "",
    cut;
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    rest += value || "";
    let end = done ? rest.length : rest.lastIndexOf("\n") + 1;
    // A line break inside quotes does not end a row.
    if (!done && (rest.slice(0, end).split('"').length - 1) % 2) end = 0;
    if (end) {
      cut ||= separator(rest);
      yield readCsv(rest.slice(0, end), cut);
      rest = rest.slice(end);
    }
    if (done) return;
  }
}
/** The rows of each sheet of an Excel file (.xlsx), which is a ZIP file with XML in it. */
async function* excelRows(file) {
  const view = new DataView(await file.arrayBuffer()),
    parts = {};
  let p = view.byteLength - 22;
  while (p >= 0 && view.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw Error("not a ZIP file");
  let at = view.getUint32(p + 16, true);
  for (let n = view.getUint16(p + 10, true); n; n--) {
    const length = view.getUint16(at + 28, true),
      name = new TextDecoder().decode(new Uint8Array(view.buffer, at + 46, length));
    parts[name] = {
      packed: view.getUint16(at + 10, true) === 8,
      size: view.getUint32(at + 20, true),
      from: view.getUint32(at + 42, true),
    };
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  const open = async (name) => {
    const { packed, size, from } = parts[name],
      begin = from + 30 + view.getUint16(from + 26, true) + view.getUint16(from + 28, true),
      part = new Blob([new Uint8Array(view.buffer, begin, size)]);
    return packed
      ? new Response(part.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text()
      : part.text();
  };
  const plain = (xml) =>
    [...xml.matchAll(/<(?:\w+:)?t(?: [^>]*)?>([^<]*)</g)]
      .map((m) => m[1])
      .join("")
      .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  const shared = parts["xl/sharedStrings.xml"]
    ? [...(await open("xl/sharedStrings.xml")).matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) =>
        plain(m[1]),
      )
    : [];
  for (const name of Object.keys(parts).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n))) {
    const rows = [];
    for (const [, line] of (await open(name)).matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row = [];
      for (const [, a, body = ""] of line.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const letters = /\br="([A-Z]+)/.exec(a)?.[1],
          i = letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : row.length,
          v = /<(?:\w+:)?v>([^<]*)</.exec(body)?.[1] || "";
        row[i] = /\bt="s"/.test(a) ? shared[+v] : /\bt="inlineStr"/.test(a) ? plain(body) : v;
      }
      rows.push(Array.from(row, (x) => (x || "").trim()));
    }
    yield rows;
    yield null; // the next sheet has headings of its own
  }
}
/** {kind, rows, read}, or null when the file is an ordinary list. */
async function readOfficial(file, tell) {
  let kind = null,
    at,
    read = 0,
    tries = 0;
  const rows = [];
  for await (const some of /\.xlsx$/i.test(file.name) ? excelRows(file) : csvRows(file)) {
    if (!some) {
      at = null;
      continue;
    }
    for (const r of some) {
      if (!at) {
        // Some files have a title and a date above the headings.
        const k = tries++ < 200 && fileKind(r);
        if (k && (!kind || k[0] === kind)) [kind, at] = k;
        continue;
      }
      read++;
      const row = kind === "register" ? registerRow(r, at) : exchangeRow(r, at);
      if (row) rows.push(row);
    }
    if (!kind && tries > 20 && !/\.xlsx$/i.test(file.name)) return null;
    if (kind) tell(read);
  }
  return kind && { kind, rows, read };
}
/** The companies worth keeping from a register: new ones, and the ones with the most capital. */
function pickRegister(rows) {
  const since = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10),
    big = (a, b) => b.capital - a.capital;
  return [
    ...rows
      .filter((r) => r.born >= since)
      .sort(big)
      .slice(0, 400),
    ...rows
      .filter((r) => r.born < since)
      .sort(big)
      .slice(0, 2600),
  ];
}
async function sendOfficial({ kind, rows }) {
  if (kind === "register") {
    const a = await api("/register", { kind, rows: pickRegister(rows), by: me });
    return `${many(a.kept, "company", "companies")} kept from the register, ${a.added} added to Leads now. The app adds up to 15 more each day when an anniversary comes near.`;
  }
  const a = await api("/register", { kind, rows: rows.slice(0, 200), by: me });
  return `${many(a.added, "company", "companies")} added, ${a.existed} were already there and got the news in their history.`;
}
