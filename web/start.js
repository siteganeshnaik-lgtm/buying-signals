// Moving between pages, signing in and starting. Loaded last, because it starts everything.
const TABS = {
  today: "tabToday",
  signals: "tabSignals",
  places: "tabSignals",
  chats: "tabChats",
  events: "tabEvents",
  report: "tabReport",
  settings: "tabSettings",
};
function show(tab) {
  if (!TABS[tab] || (tab === "report" && !can("report")) || (tab === "chats" && !data.wa)) tab = "today";
  if ($(tab).hidden) {
    $("said").hidden = true;
    scrollTo(0, 0);
  }
  for (const [t, b] of Object.entries(TABS)) {
    $(t).hidden = t !== tab;
    $(b).ariaPressed = String(b === TABS[tab]);
  }
  if (tab === "places") openPlaces();
  if (tab === "chats") drawChats();
  if (tab === "report") {
    if (later.report) drawReport();
    drawReportTab();
  }
  if (tab === "events" && later.events) drawEvents();
  if (tab === "settings") drawSettings();
  // Kept in the address, so a refresh and the back button return to the same tab.
  if (location.hash.slice(1) !== tab) history[location.hash ? "pushState" : "replaceState"](null, "", "#" + tab);
}
addEventListener("popstate", () => {
  if (data) show(location.hash.slice(1));
});

async function refresh(byHand) {
  // A background update must not wipe a note that someone is writing.
  if (
    !byHand &&
    (document.querySelector("#list form, #tdList form") || typing() || $("settings").contains(document.activeElement))
  )
    return;
  $("re").disabled = true;
  $("re").textContent = "Getting them…";
  try {
    await load();
    if (byHand || !typing()) {
      draw();
      drawEvents();
      drawReport();
    }
    resend();
    sync();
  } catch (e) {
    $("meta").textContent = "Could not refresh. " + (e.status ? e.message : "Check your connection and try again.");
  }
  $("re").disabled = false;
  $("re").textContent = "Get the newest leads";
}
// Filters survive a refresh of the page, in this tab only.
const FILTERS = [
  "q",
  "sector",
  "place",
  "own",
  "size",
  "occ",
  "fest",
  "rsPeriod",
  "st",
  "sort",
  "evQ",
  "evCity",
  "evKind",
  "evFit",
  "evSt",
  "evSort",
  "rpDays",
  "rpCity",
  "rpWho",
];
function saveFilters() {
  try {
    sessionStorage.filters = JSON.stringify({ cat, ...Object.fromEntries(FILTERS.map((i) => [i, $(i).value])) });
  } catch {}
}
function restoreFilters() {
  let f = {};
  try {
    f = JSON.parse(sessionStorage.filters || "{}");
  } catch {}
  if (f.cat) cat = f.cat === "best" ? "Hot" : f.cat;
  for (const i of FILTERS)
    if (f[i] !== undefined) {
      $(i).value = f[i];
      if ($(i).selectedIndex === -1) $(i).selectedIndex = 0;
    }
  if (!can("all")) $("own").value = ""; // this choice is hidden for them
}
addEventListener("pagehide", () => {
  if (data) saveFilters();
});
let signedName = ""; // set for people with a sign-in of their own
function signedAs(m) {
  logoutAfter = m.logout;
  signedName = m.name || "";
  if (signedName) me = signedName;
  allowedTo = new Set(m.rights);
}
/** Hide what this person may not use. */
function showRights() {
  for (const [i, right] of [
    ["addLead", "add"],
    ["csv", "export"],
    ["evCsv", "export"],
    ["rpMenu", "export"],
    ["tdShare", "export"],
    ["tabReport", "report"],
    ["askForm", "ai"],
    ["askTry", "ai"],
    ["rpTeam", "events"],
  ])
    $(i).hidden = !can(right);
  $("tabChats").hidden = !data.wa;
  countChats();
  $("toCrm").hidden = !(can("export") && can("crm") && data.crm);
}
async function start() {
  await load();
  $("wait").hidden = $("login").hidden = true;
  $("app").hidden = false;
  showRights();
  // The lists of places, cities and people are filled by the first drawing, so a saved choice can only be put back after it.
  draw();
  drawEvents(true);
  drawReport(true);
  restoreFilters();
  draw();
  later.events = later.report = true;
  show(location.hash.slice(1));
  resend();
  sync();
  setInterval(refresh, 30 * 60 * 1000);
}
$("login").querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const b = $("login").querySelector("button");
  $("err").textContent = "Opening…";
  b.disabled = true;
  try {
    await api("/login", { proof: await proof($("pw").value) });
    signedAs(await api("/me"));
    $("pw").value = "";
    await start();
    $("err").textContent = "";
  } catch (x) {
    $("err").textContent = x.status
      ? x.message
      : x instanceof TypeError
        ? "The server could not be reached. Check your connection."
        : x.message;
  }
  b.disabled = false;
};
$("out").onclick = $("outPhone").onclick = async () => {
  if (
    (unsent.size || toSend().length) &&
    !confirm(
      "Some notes have not reached the server yet. They stay on this computer until you sign in again. Sign out?",
    )
  )
    return;
  try {
    await api("/logout", {});
    signedOut("You are signed out.");
  } catch {
    $("meta").textContent = "Could not sign out. Check your connection and try again.";
    show("signals");
  }
};
$("idle").lastChild.onclick = () => {
  active = true;
  api("/touch", {}).catch(() => {});
  $("idle").hidden = true;
};
// A refresh of the page continues the same sign-in.
async function resume() {
  let said = "";
  try {
    said = sessionStorage.said || "";
    delete sessionStorage.said;
  } catch {}
  try {
    signedAs(await api("/me"));
    await start();
  } catch (e) {
    // No answer is not a sign-out: wait for the server instead of asking for the password again.
    if (!e.status || e.status >= 500) {
      if (data) return;
      try {
        if (said) sessionStorage.said = said;
      } catch {}
      $("wait").textContent =
        e.status || e instanceof TypeError ? "The server could not be reached. Trying again…" : e.message;
      setTimeout(resume, 5000);
      return;
    }
    $("wait").hidden = true;
    $("app").hidden = true;
    $("login").hidden = false;
    $("pw").focus();
    $("err").textContent = said || (e.message === "Please sign in." ? "" : e.message);
  }
}
$("re").onclick = () => refresh(true);
for (const i of [...PICKS, "sort"])
  $(i).oninput = () => {
    limit = 15;
    draw();
  };
$("st").oninput = () => {
  limit = 15;
  if ($("st").value !== "open") cat = "all";
  draw();
};
// Clears the other filters, so that the number on the button is what appears.
function showDue() {
  only = null;
  for (const i of PICKS) $(i).value = "";
  $("st").value = "due";
  $("st").oninput();
  show("signals");
}
$("due").lastChild.onclick = showDue;
$("more").onclick = () => {
  limit += 15;
  draw();
};
for (const i of ["evQ", "evCity", "evKind", "evFit", "evSt", "evSort"]) $(i).oninput = () => drawEvents();
for (const i of ["rpDays", "rpCity"]) $(i).oninput = () => drawReport();
$("tabToday").onclick = () => show("today");
$("focus").lastChild.onclick = () => {
  only = null;
  if (!$("st").value) $("st").value = "open";
  draw();
};
$("tabSignals").onclick = () => show("signals");
$("tabEvents").onclick = () => show("events");
$("tabChats").onclick = () => show("chats");
$("tabReport").onclick = () => show("report");
$("tabSettings").onclick = () => show("settings");

resume();
