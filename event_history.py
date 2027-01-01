"""Works out what changed in events.json from the repository's own history.

Nothing extra is stored: every saved version of the file is already in git, so the log grows by itself.
"""

import json
import subprocess

WATCHED = [("start", "dates"), ("end", "dates"), ("venue", "venue"), ("city", "city")]


def git(*args):
    return subprocess.run(
        ["git", *args], capture_output=True, text=True, encoding="utf-8", check=True, timeout=60
    ).stdout


def dates(e):
    if not e.get("start"):
        return "not known"
    return e["start"] if e.get("end") in (None, e["start"]) else f"{e['start']} to {e['end']}"


def compare(old, new, on):
    """The differences between two versions, as [{on, name, what}]."""
    out, before = [], {e["name"]: e for e in old}
    fresh = [e["name"] for e in new if e["name"] not in before]
    if fresh:
        out.append(
            {
                "on": on,
                "name": f"{len(fresh)} new event{'s' if len(fresh) > 1 else ''}",
                "what": ", ".join(fresh[:5]) + (f" and {len(fresh) - 5} more" if len(fresh) > 5 else ""),
            }
        )
    for e in new:
        was = before.pop(e["name"], None)
        if not was:
            continue
        parts = []
        for label in dict.fromkeys(l for k, l in WATCHED if was.get(k) != e.get(k)):
            a, b = (
                (dates(was), dates(e))
                if label == "dates"
                else (was.get(label) or "not known", e.get(label) or "not known")
            )
            parts.append(f"{label} changed, was {a}, now {b}")
        if e.get("official") and not was.get("official"):
            parts.append("date now checked with the organiser")
        if parts:
            out.append({"on": on, "name": e["name"], "what": ", ".join(parts)})
    out += [{"on": on, "name": name, "what": "taken off the list"} for name in before]
    return out


def changes(path="events.json", versions=60, keep=40):
    """Newest first. Needs the full history, so the workflow checks out with fetch-depth 0."""
    log = [line.split() for line in git("log", f"-{versions}", "--format=%H %cs", "--", path).splitlines()]
    out, newer = [], None
    for commit, on in log:
        try:
            events = json.loads(git("show", f"{commit}:{path}"))["events"]
        except (ValueError, KeyError, TypeError, subprocess.CalledProcessError):
            continue  # a version that was broken or deleted
        if newer:
            out += compare(events, newer[0], newer[1])
        newer = events, on
        if len(out) >= keep:
            break
    return out[:keep]
