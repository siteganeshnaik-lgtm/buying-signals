// Temporary, for the move from GitHub Pages: carries notes and marks kept in this browser to the new address. Delete it once everyone has moved.
const OLD = "https://siteganeshnaik-lgtm.github.io",
  NEW = "https://buying-signals.ninaigift.workers.dev/",
  KEPT = ["team", "eventMarks", "leadMarks", "marks", "unsent", "me"];
if (location.hash.startsWith("#move=")) {
  // Only what the old address sent, so a link from anyone else cannot add notes.
  if (document.referrer.startsWith(OLD + "/"))
    try {
      const got = JSON.parse(decodeURIComponent(location.hash.slice(6)));
      const join = (a, b) => ({ ...a, ...b }); // what is already here wins
      for (const k of KEPT.filter((k) => typeof got[k] === "string")) {
        if (k === "me") {
          localStorage.me ||= got.me;
          continue;
        }
        const a = JSON.parse(got[k]),
          b = JSON.parse(localStorage[k] || "null");
        localStorage[k] = JSON.stringify(
          !b
            ? a
            : k === "unsent"
              ? [...new Set([...a, ...b])]
              : k === "team"
                ? Object.fromEntries(["plans", "people", "members"].map((p) => [p, join(a[p], b[p])]))
                : join(a, b),
        );
      }
    } catch {}
  history.replaceState(null, "", location.pathname);
}
if (location.origin === OLD)
  addEventListener("DOMContentLoaded", () => {
    const p = document.createElement("p"),
      b = document.createElement("button"),
      s = document.createElement("span");
    p.className = "note";
    b.className = "main";
    b.textContent = "Go to the new address";
    s.textContent = "This app has moved. The button takes the notes saved in this browser with you.";
    b.onclick = () => {
      location.href =
        NEW +
        "#move=" +
        encodeURIComponent(
          JSON.stringify(Object.fromEntries(KEPT.filter((k) => localStorage[k]).map((k) => [k, localStorage[k]]))),
        );
    };
    p.append(s, b);
    document.querySelector("main").prepend(p);
  });
