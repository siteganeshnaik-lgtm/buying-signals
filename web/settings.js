// Settings, for the admin only: auto logout, devices, API keys and connections to CRMs. Uses the helpers in app.js and team.js.
// Each setting under the heading where someone would look for it.
const SECTIONS = {People: ["Staff sign-ins", "Auto logout", "Signed-in devices"], Selling: ["Your goal", "Order estimate", "AI helper", "Do not contact", "Where contacts come from"], Connections: ["Daily report on Telegram", "GiftFlow", "Automatic push", "API keys"], "Backup and activity": ["Backup and admin password", "Activity"]};
let setTab = "People";
let state = null, once = null;   // "once" is a new key or secret, shown until the page is left
const LOGOUT_TEXT = {0: "Never", 15: "After 15 minutes without use", 30: "After 30 minutes without use", 60: "After 1 hour without use", 240: "After 4 hours without use", 480: "After 8 hours without use", 1440: "After 1 day without use", 10080: "After 7 days without use", 43200: "After 30 days without use"};
const HOOK_TEXT = {"lead.created": "New companies", "lead.status_changed": "Status changes", "person.saved": "People met at events (needs contact details)"};
const ago = ms => { if (!ms) return "never"; const m = Math.round((Date.now() - ms) / 6e4); return m < 2 ? "just now" : m < 60 ? m + " minutes ago" : m < 2880 ? Math.round(m / 60) + (Math.round(m / 60) === 1 ? " hour ago" : " hours ago") : Math.round(m / 1440) + " days ago" };
const device = a => (/iPhone|iPad/.test(a) ? "iPhone or iPad" : /Android/.test(a) ? "Android" : /Mac OS/.test(a) ? "Mac" : /Windows/.test(a) ? "Windows" : /Linux/.test(a) ? "Linux" : "Unknown device")
  + (/Edg\//.test(a) ? ", Edge" : /Firefox\//.test(a) ? ", Firefox" : /Chrome\//.test(a) ? ", Chrome" : /Safari\//.test(a) ? ", Safari" : "");
const say = (text, bad) => { $("setSaid").textContent = text; $("setSaid").className = bad ? "hot" : "soft" };

async function act(path, body, done) {
  try { state = await api("/admin" + path, body); drawPanel(); say(typeof done === "function" ? done(state) : done || "Saved."); return state }
  catch (e) { if (e.admin === false) { state = null; drawSettings(e.message) } else say(e.status ? e.message : "The server could not be reached.", true) }
}
async function drawSettings(message) {
  if (state) drawPanel(); else $("setOut").replaceChildren(el("p", "soft", "Opening…"));
  try { const m = await api("/me"); logoutAfter = m.logout; if (!m.admin) { state = null; return askPassword(m.adminSet, message) } state = await api("/admin"); if (!$("setOut").contains(document.activeElement)) drawPanel() }
  catch (e) { say(e.status ? e.message : "The server could not be reached. Check your connection.", true) }
}
function passwordForm(label, press, save, twice) {
  const form = el("form", "bar", ""), boxes = (twice ? [label, "Type it again"] : [label]).map(l => { const [box, x] = field(l, "input", "", () => {}); x.type = "password"; x.required = true; x.autocomplete = twice ? "new-password" : "current-password"; if (twice) x.minLength = 10; form.append(box); return x });
  form.append(el("button", "main", press));
  form.onsubmit = async e => {
    e.preventDefault(); if (twice && boxes[0].value !== boxes[1].value) return say("The two passwords are not the same.", true);
    const b = form.querySelector("button"); b.disabled = true; say("Checking…");
    try { await save(await proof(boxes[0].value)) } catch (x) { say(x.status ? x.message : "The server could not be reached.", true) }
    b.disabled = false;
  };
  return form;
}
function askPassword(set, message) {
  const after = path => async p => { await api(path, {proof: p}); say(""); await drawSettings() };
  $("setTabs").hidden = true; const card = el("section", "card", ""); $("setOut").replaceChildren(card); card.append(...(set ? [el("p", "", "Only the admin can open the settings."), passwordForm("Admin password", "Open settings", after("/admin/unlock"))]
    : [el("p", "", "Choose an admin password. Whoever has it can change these settings, so keep it to yourself and make it different from the app password."), passwordForm("New admin password, at least 10 characters", "Save", after("/admin/setup"), true)]));
  say(message || "");
}
const copyLine = (label, value) => { const box = el("div", "offer", ""), b = button("Copy", async () => { try { await navigator.clipboard.writeText(value); b.textContent = "Copied" } catch { b.textContent = "Select it to copy" } setTimeout(() => b.textContent = "Copy", 2500) }), p = el("p", "", label + " "); p.append(el("code", "", value)); box.append(p, b); return box };
function listOf(items, empty) { if (!items.length) return el("p", "soft", empty); const ul = el("ul", "", ""); ul.append(...items.map(([name, lines, buttons]) => { const li = el("li", "", ""), box = el("div", "", ""), acts = el("div", "acts", ""); box.append(el("div", "name", name), ...lines.filter(Boolean).map(t => el("p", "soft", t))); acts.append(...buttons); li.append(box, acts); return li })); return ul }
const tick = (text, on) => { const l = el("label", "", ""), x = el("input", "", ""); x.type = "checkbox"; x.checked = !!on; l.append(x, text); return [l, x] };
const sure = (question, go) => () => { if (confirm(question)) go() };

function drawPanel() {
  const s = state, out = [], base = location.origin + "/api/v1"; let card;
  const part = (title, ...items) => { card = el("section", "card", ""); card.append(el("h2", "", title), ...items); out.push([title, card]) };

  // People with their own password. It is made here in the browser, and only a value worked out from it is sent.
  const stForm = el("form", "bar", ""), [snBox, sn] = field("Name", "input", "", () => {}), [srBox, sr] = field("Role", "select", "Staff", () => {}, [["Staff", "Staff"], ["Partner", "Partner"]]); sn.required = true; sn.maxLength = 60; stForm.append(snBox, srBox, el("button", "main", "Make a sign-in"));
  const give = async (name, role, renew) => {
    once = null; say("Making a password…"); const pick = "abcdefghjkmnpqrstuvwxyz23456789", pw = [...crypto.getRandomValues(new Uint32Array(16))].map((n, i) => (i && i % 4 === 0 ? "-" : "") + pick[n % pick.length]).join("");
    act("/staff/add", {name, role, renew, proof: await proof(pw)}, () => { once = {text: `Give this password to ${name} yourself. It is shown only once. They open ${location.origin} and type it in the Password box.`, label: `Password for ${name}:`, value: pw}; drawPanel(); scrollTo(0, 0); sync(); return `${name} can sign in now.` });
  };
  stForm.onsubmit = e => { e.preventDefault(); give(sn.value.trim(), sr.value) };
  part("Staff sign-ins", el("p", "soft", "Give each staff member and partner a password of their own. Their notes and leads are then saved under their name, and you can take away one person's access without changing it for the others. Everyone who signs in sees the same leads and contacts. Only the admin password opens Settings."),
    listOf(s.staff.map(p => [`${p.name}, ${p.role.toLowerCase()}`, [p.seen ? `Last used ${ago(p.seen)}.` : "Not signed in now."], [button("New password", sure(`Make a new password for ${p.name}? The old one stops working.`, () => give(p.name, p.role, true))), button("Remove", sure(`Remove ${p.name}'s sign-in? They are signed out at once.`, () => { once = null; act("/staff/remove", {id: p.id}, `${p.name} can no longer sign in.`) }))]]), "Nobody has their own sign-in yet."), stForm);
  const [ownLabel, ownOnly] = tick("Switch off the shared password, so that people must use their own", s.settings.ownOnly), ownBox = el("div", "ticks", ""); ownBox.append(ownLabel); card.append(ownBox);
  ownOnly.onchange = () => { if (ownOnly.checked && !confirm("Sign out everyone who used the shared password? Your admin password still works.")) { ownOnly.checked = false; return } act("/staff/only", {on: ownOnly.checked}, ownOnly.checked ? "The shared password is off." : "The shared password works again.").then(ok => { if (!ok) ownOnly.checked = !!state?.settings.ownOnly }) };

  const [box, choice] = field("Sign people out automatically", "select", s.settings.logout, () => act("/settings", {logout: +choice.value}, "Auto logout saved for everyone.").then(() => { logoutAfter = state?.settings.logout ?? logoutAfter }), s.choices.map(c => [c, LOGOUT_TEXT[c]]));
  choice.value = String(s.settings.logout);
  part("Auto logout", el("p", "soft", "A refresh never signs anyone out. This time counts from the last tap, click, scroll or key press."), box);

  part(`Signed-in devices (${s.sessions.length})`, listOf(s.sessions.map(d => [(d.name ? d.name + ": " : "") + device(d.agent) + (d.here ? " (this one)" : ""), [`Last used ${ago(d.seen)}. Signed in ${ago(d.made)}.`], d.here ? [] : [button("Sign out", () => act("/signout", {id: d.id}, "That device is signed out."))]]), ""));
  if (s.sessions.length > 1) { const p = el("div", "acts", ""); p.append(button("Sign out all other devices", sure("Sign out every device except this one?", () => act("/signout", {}, "All other devices are signed out.")))); card.append(p) }

  // What the AI helper knows
  const abForm = el("form", "grid", ""), [abBox, ab] = field("What you sell, to whom, and what makes you different. Leave prices out if staff should not send them.", "textarea", s.about, () => {}); ab.maxLength = 2000; abBox.classList.add("wide"); abForm.append(abBox, el("button", "main", "Save"));
  abForm.onsubmit = e => { e.preventDefault(); act("/about", {about: ab.value}, "Saved. New messages will use it.") };
  part("AI helper", el("p", "soft", "The AI reads this when it writes messages and answers questions. It is kept on your server and never shown publicly. Phone numbers, emails and notes are not given to the AI."), abForm);

  const aiForm = el("form", "bar", ""), [aiBox, ai] = field("Service", "select", "", () => {}, [["groq", "Groq (free, 100 answers a day)"], ["deepseek", "DeepSeek (paid, very cheap)"]]), [akBox, ak] = field("Key from that service", "input", "", () => {}); ai.selectedIndex = 0; ak.type = "password"; ak.required = true; ak.autocomplete = "off"; aiForm.append(aiBox, akBox, el("button", "main", "Connect"));
  aiForm.onsubmit = e => { e.preventDefault(); say("Checking the key…"); act("/ai", {provider: ai.value, key: ak.value}, "Connected. The AI helper can use it now.") };
  const aiMore = el("details", "", ""); aiMore.append(el("summary", "", s.extraAI ? `Extra AI service: ${s.extraAI} is connected` : "Add an extra AI service (optional)"), el("p", "soft", "The app already has free AI built in. Groq takes over when the day's free allowance is used up. DeepSeek is asked first. They get company facts and your description above, never phone numbers, emails or notes. DeepSeek keeps data in China."), ...(s.extraAI ? [button("Remove " + s.extraAI, () => act("/ai", {}, "Removed."))] : [aiForm])); card.append(aiMore);

  // Goal
  const glForm = el("form", "bar", ""), [gnBox, gn] = field("Number of clients", "input", s.goal?.clients || "", () => {}), [gvBox, gv] = field("Smallest order that counts, such as 10L", "input", s.goal?.value ? rupees(s.goal.value).replace("₹", "") : "", () => {}); gn.type = "number"; gn.min = 0; glForm.append(gnBox, gvBox, el("button", "main", "Save"));
  glForm.onsubmit = e => { e.preventDefault(); const v = amount(gv.value); if (Number.isNaN(v)) return say("Type the order value like 10L or 1000000.", true); act("/goal", {clients: +gn.value || 0, value: v || 0}, "Goal saved. It now shows on Today.").then(ok => { if (ok) { data.goal = ok.goal; drawToday() } }) };
  part("Your goal", el("p", "soft", "Shown on the Today page, so the team sees how close you are."), glForm);

  // Order estimate
  const kForm = el("form", "bar", ""), [k1Box, k1] = field("Lowest usual price of one kit (₹)", "input", s.kit?.min || "", () => {}), [k2Box, k2] = field("Highest usual price of one kit (₹)", "input", s.kit?.max || "", () => {}); k1.type = k2.type = "number"; k1.min = k2.min = 0; kForm.append(k1Box, k2Box, el("button", "main", "Save"));
  kForm.onsubmit = e => { e.preventDefault(); act("/kit", {min: +k1.value || 0, max: +k2.value || 0}, "Saved. Leads with a number of people in the news now show an order range.").then(async ok => { if (ok) { await load().catch(() => {}); draw() } }) };
  part("Order estimate", el("p", "soft", "Used to show a rough order value on a lead, such as 200 kits, ₹2 lakh to ₹4 lakh. Everyone who signs in can see that estimate."), kForm);

  // Daily report on Telegram: connect, change or switch off at any time
  const tgForm = el("form", "bar", ""), [tgBox, tg] = field(s.report ? "New bot token from BotFather" : "Bot token from BotFather", "input", "", () => {}); tg.type = "password"; tg.required = true; tg.autocomplete = "off"; tgForm.append(tgBox, el("button", "main", "Connect"));
  tgForm.onsubmit = e => { e.preventDefault(); say("Connecting to Telegram…"); act("/report", {token: tg.value.trim(), hour: +hour.value}, "Connected. Telegram should show a message now.") };
  const [hourBox, hour] = field("Send it at (India time)", "select", String(s.report?.hour ?? 8), () => { if (s.report) act("/report", {hour: +hour.value}, "The hour is changed.") }, Array.from({length: 18}, (_, i) => [i + 5, `${(i + 5) % 12 || 12} ${i + 5 < 12 ? "AM" : "PM"}`]));
  const tgOn = el("div", "acts", ""), steps = el("ol", "soft", ""), tgMore = el("details", "", ""); steps.append(...["In Telegram, search for BotFather, send /newbot and follow its two questions.", "Open the new bot, or add it to your team's group, and send it any message.", "Copy the token BotFather gave you and paste it here."].map(t => el("li", "", t)));
  tgOn.append(button("Send today's report now", () => act("/report", {test: true}, "Sent.")), button("Disconnect", sure("Disconnect Telegram? The daily report stops. You can connect again at any time.", () => act("/report", {off: true}, "Telegram is disconnected."))));
  tgMore.append(el("summary", "", "Change the chat or the bot"), el("p", "soft", "To send it to another person or group: add the bot there, send it a message in that chat, then press this."), button("Use the newest chat", () => act("/report", {again: true}, r => `Reports now go to ${r.report.to}.`)), el("p", "soft", "To use another bot, paste its token. The present one keeps working until the new one is accepted."), tgForm);
  part("Daily report on Telegram", el("p", "soft", s.report ? `Connected to ${s.report.to}. It lists the best new leads and the day's follow-ups, without phone numbers or emails.` : "Optional and free. Once a day it sends the best new leads and the follow-ups due, and tells you if the news updates stop. Everything else works without it."), hourBox, ...(s.report ? [tgOn, tgMore] : [steps, tgForm]));

  // Do not contact
  const dnForm = el("form", "bar", ""), [dnBox, dn] = field("Email, phone number or web domain", "input", "", () => {}); dn.required = true; dn.autocomplete = "off"; dnForm.append(dnBox, el("button", "main", "Add to the list"), button("Take off the list", () => dn.value.trim() ? act("/unblock", {value: dn.value}, "Taken off the list.") : say("Type what to take off the list.", true)));
  dnForm.onsubmit = e => { e.preventDefault(); if (confirm(`Delete everything about "${dn.value.trim()}" and never show it again?`)) act("/block", {value: dn.value}, "Deleted, and it will not come back.").then(async ok => { if (ok) { places = null; await load().catch(() => {}); draw(); drawReport(); sync() } }) };
  part("Do not contact", el("p", "soft", "When someone asks you to stop, add them here. Their details are deleted from this app and cannot be saved again. Delete them in your Google Sheet and GiftFlow yourself."),
    listOf([...s.stopped.companies, ...s.stopped.domains].map(x => [x, [], [button("Take off the list", () => act("/unblock", {value: x}, `${x} is off the list. It returns when it is next in the news.`))]]), "No companies or domains yet."), s.blocked ? el("p", "soft", `${s.blocked} hidden details of people are on the list. The app keeps only a fingerprint of them, so it cannot show them.`) : "", dnForm);
  part("Where contacts come from", el("p", "soft", "The app reads only the public pages of a company's own website, and only where that website allows it. It keeps the page and date for each contact and checks again after 90 days. It never opens LinkedIn, never guesses an email address and never sends a message by itself. Names, phone numbers and emails are not given to the AI. Start with a call or a personal email, and stop when someone asks."));

  // GiftFlow
  const gfForm = el("form", "bar", ""), [gfBox, gf] = field("Lead address from GiftFlow", "input", "", () => {}); gf.type = "url"; gf.required = true; gf.autocomplete = "off"; gfForm.append(gfBox, el("button", "main", "Connect"));
  gfForm.onsubmit = e => { e.preventDefault(); act("/giftflow", {url: gf.value}, "GiftFlow is connected. Open Leads to send a company.").then(async ok => { if (ok) { await load().catch(() => {}); draw(); drawReport(); drawEvents() } }) };
  const gfOff = el("div", "acts", ""); gfOff.append(button("Disconnect", sure("Disconnect GiftFlow? Leads already sent stay there.", () => act("/giftflow", {}, "GiftFlow is disconnected.").then(() => { data.giftflow = null; draw(); drawReport(); drawEvents() }))));
  part("GiftFlow", el("p", "soft", s.giftflow ? `Connected to ${s.giftflow}. Companies and people met now have a “Send to GiftFlow” button.` : "In GiftFlow, open Settings, then Connections. Copy the address under “Website, JustDial and Sulekha” and paste it here."), s.giftflow ? gfOff : gfForm);

  // Keys
  const keyForm = el("form", "bar", ""), [nameBox, name] = field("Name, such as Zoho CRM", "input", "", () => {}); name.required = true; name.maxLength = 60;
  const [t1, priv] = tick("May read phone, email, messages and notes"), [t2, write] = tick("May change a company's status"), ticks = el("div", "ticks", ""); ticks.append(t1, t2);
  keyForm.append(nameBox, el("button", "main", "Create key"), ticks); ticks.style.flexBasis = "100%";
  keyForm.onsubmit = e => { e.preventDefault(); once = null; act("/keys/add", {name: name.value, private: priv.checked, write: write.checked}, r => { once = {text: "Copy this key now. It is shown only once.", label: "New API key:", value: r.key}; drawPanel(); scrollTo(0, 0); return "Key created." }) };
  part("API keys: let a CRM pull your data", el("p", "soft", "Any CRM or tool that can call a web address can read your companies, events and people met. Give each one its own key, so you can remove one without affecting the others."),
    listOf(s.keys.map(k => [`${k.name} (ends in ${k.hint})`, [[k.private ? "Reads contact details" : "No contact details", k.write ? "can change statuses" : "read only"].join(", ") + ".", `Last used ${ago(k.used)}.`], [button("Remove", sure(`Remove the key "${k.name}"? Whatever uses it stops working.`, () => { once = null; act("/keys/remove", {id: k.id}, "Key removed.") }))]]), "No keys yet."), keyForm);
  const help = el("details", "", ""), pre = t => { const x = el("pre", "", t); x.tabIndex = 0; return x }; help.append(el("summary", "", "How to connect"),
    copyLine("Companies:", base + "/leads"), copyLine("Events:", base + "/events"), copyLine("People met:", base + "/people"),
    el("p", "", "Send the key in a header called X-API-Key. For example:"), pre(`curl -H "X-API-Key: YOUR_KEY" "${base}/leads?priority=A&per_page=50"`),
    el("p", "", "Only what changed since your last pull:"), pre(`${base}/leads?updated_since=2026-12-25T00:00:00Z`),
    el("p", "", "Also available: status, signal, place, search and has_contact as filters, and format=csv for a spreadsheet. A key that may change statuses can send:"), pre(`curl -X PATCH -H "X-API-Key: YOUR_KEY" -H "Content-Type: application/json" -d '{"status":"Contacted"}' "${base}/leads/LEAD_ID"`),
    copyLine("Full description, which Postman, Make and n8n can import:", base + "/openapi.json"));
  card.append(help);

  // Webhooks
  const hookForm = el("form", "grid", ""), [b1, hName] = field("Name, such as HubSpot through Zapier", "input", "", () => {}), [b2, url] = field("Web address to send to (https://…)", "input", "", () => {}), [b3, auth] = field("Authorization header, if the CRM asks for one", "input", "", () => {});
  hName.required = url.required = true; hName.maxLength = 60; url.type = "url"; auth.type = "password"; auth.autocomplete = "off";
  const boxes = Object.entries(HOOK_TEXT).map(([k, t]) => [k, ...tick(t, k !== "person.saved")]), [t3, hPriv] = tick("Include phone, email, messages and notes"), row2 = el("div", "ticks wide", ""); row2.append(...boxes.map(b => b[1]), t3);
  const add = el("button", "main", "Add connection"); hookForm.append(b1, b2, b3, row2, add);
  hookForm.onsubmit = e => { e.preventDefault(); once = null; act("/hooks/add", {name: hName.value, url: url.value, auth: auth.value, private: hPriv.checked, events: boxes.filter(b => b[2].checked).map(b => b[0])},
    r => { once = {text: "Connection added. This secret is only needed if the other side checks signatures. It is shown once.", label: "Signing secret:", value: r.secret}; drawPanel(); scrollTo(0, 0); return "Connection added. Press Send a test next." }) };
  part("Automatic push: send changes to a CRM", el("p", "soft", "The app sends each new company or change to a web address as it happens. In Zapier, Make, n8n, Pabbly or Zoho Flow, create a webhook trigger and paste its address here."),
    listOf(s.hooks.map(h => [h.name + (h.paused ? " (paused)" : ""), [new URL(h.url).hostname + ". Sends: " + h.events.map(e => HOOK_TEXT[e].split(" (")[0].toLowerCase()).join(", ") + (h.private ? ", with contact details." : ", without contact details."),
      h.last ? `Last try ${ago(h.last)}: ${h.result}.` : "Nothing sent yet.", (h.waiting || h.failed) && `${h.waiting} waiting, ${h.failed} given up after six tries.`],
      [button("Send a test", () => act("/hooks/test", {id: h.id}, r => r.result.ok ? "Test delivered." : "Test failed. " + r.result.result + ".")),
        button("Send all companies now", sure(`Send all current companies to "${h.name}"? Each one arrives as a new company, so do this once.`, () => act("/hooks/sendall", {id: h.id}, r => `${r.queued} companies are on their way.`))),
        ...(h.failed ? [button("Try failed ones again", () => act("/hooks/retry", {id: h.id}, "Trying again now."))] : []),
        button(h.paused ? "Switch on" : "Pause", () => act("/hooks/pause", {id: h.id, paused: !h.paused})), button("Remove", sure(`Remove "${h.name}"?`, () => { once = null; act("/hooks/remove", {id: h.id}, "Connection removed.") }))]]), "No connections yet."), hookForm);

  const save_ = button("Download a full backup", async () => { try { save(`buying-signals-backup-${iso(today())}.json`, JSON.stringify(await api("/admin/backup"), null, 1), "application/json"); say("Backup downloaded. It holds contact details, so keep it safe.") } catch (e) { say(e.message, true) } });
  const acts = el("div", "acts", ""); acts.append(save_, button("Lock settings", async () => { try { await api("/admin/lock", {}); state = once = null; drawSettings("Settings are locked.") } catch (e) { say(e.message, true) } }));
  const change_ = el("details", "", ""); change_.append(el("summary", "", "Change the admin password"), passwordForm("New admin password, at least 10 characters", "Save", p => act("/password", {proof: p}, "Admin password changed."), true));
  part("Backup and admin password", acts, change_);
  const log = el("details", "", ""); log.append(el("summary", "", "Recent activity"), ...s.log.map(l => el("p", "soft", new Date(l.at).toLocaleString("en-IN", {day: "numeric", month: "short", hour: "numeric", minute: "2-digit"}) + ": " + l.what)));
  part("Activity", log);
  const chips = Object.keys(SECTIONS), at = t => { const g = SECTIONS[setTab].findIndex(x => t.startsWith(x)); return g < 0 ? 99 : g };
  $("setTabs").hidden = false; $("setTabs").replaceChildren(...chips.map(c => { const b = button(c, () => { setTab = c; say(""); drawPanel(); $("setTabs").children[chips.indexOf(c)].focus() }); b.ariaPressed = String(c === setTab); return b }));
  $("setOut").replaceChildren(...(once ? [el("p", "hot", once.text), copyLine(once.label, once.value)] : []), ...out.filter(([t]) => at(t) < 99).sort((a, b) => at(a[0]) - at(b[0])).map(x => x[1]));
}
addEventListener("hashchange", () => { once = null });
resume();
