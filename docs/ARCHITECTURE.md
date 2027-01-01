# How the app is built

```text
GitHub, once an hour                         Cloudflare                          People
signals.py ─ build/payload.json ─ publish.py ─▶ /api/ingest ─▶ Store (SQLite) ◀─▶ /api/… ◀─▶ web/ in the browser
                                                                 │
                                                                 ├─▶ Google Sheet, webhooks, WhatsApp, daily report
                                                                 └─▶ companies' own websites (contact finder)
```

There is one server object, `Store`, a Cloudflare Durable Object with its own SQLite database. All data is in it. The page is plain HTML, CSS and JavaScript, with no build step.

## Where to look

| To change                                     | Look in                                                                    |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| What is searched, places, types of company    | `config.toml`                                                              |
| How news becomes a company with signals       | `signals.py`, `jobsites.py` (job sites), `event_news.py` (new events)      |
| Feeds, GDELT, Google Alerts                   | `feeds.py`, and `[[feed]]` and `[gdelt]` in `config.toml`                  |
| Anniversaries of known companies              | `founded.py`, which makes `founded.json`                                   |
| Registers and stock exchange files            | `web/files.js` (reading them), `worker/store/register.js` (keeping them)   |
| The score, its reasons, what to pitch         | `worker/insight.js`                                                        |
| The list of calls, tables, and who sees what  | `worker/store.js`                                                          |
| What a call does                              | `worker/store/`, one file per subject; its first line says what is in it   |
| User types and rights                         | `worker/access.js`                                                         |
| Finding public contacts                       | `worker/lookup.js` (reading a site), `worker/store/finder.js` (whose turn) |
| WhatsApp                                      | `worker/whatsapp.js`, `web/chat.js`                                        |
| The API for other systems and its description | `worker/store/api.js`, `worker/openapi.js`                                 |
| A page                                        | `web/today.js`, `leads.js`, `events.js`, `report.js`, `settings.js`, …     |
| Colours, spacing, phone layout                | `web/style.css`                                                            |
| Signing in, moving between pages              | `web/start.js`; the small helpers every page uses are in `web/app.js`      |

## The server

`worker/index.js` passes calls under `/api/` to `Store`. `fetch()` in `worker/store.js` finds out who is asking and looks the call up in one list, `route`. Calls under `/admin` are in `worker/store/admin.js`.

Each file in `worker/store/` is a plain object of functions that become part of `Store`, so they call each other with `this.`. Two functions with the same name stop the server from starting, so that none is replaced by accident.

To refuse something, throw `new Refused(status, "What to do instead.")`. The page shows that text to the person.

**To add a call:** add a line to `route`, check the right with `this.need()`, write the function in the file of its subject, and add a test to `tests/test_worker.mjs`.

**To add a table or column:** tables are made with `CREATE TABLE IF NOT EXISTS` at every start. A new column needs a step that runs once, as `sendKeys` shows. The live data has been there since December 2026, so never change a table in place without such a step.

### Tables

| Table                     | Holds                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `leads`                   | One row per company. `data` comes from the news and is replaced every hour.                 |
| `own`                     | What the team typed about a company: contact, owner, value, notes. Updates never change it. |
| `register`                | Companies from uploaded registers, 500 to a row, for their next anniversary                 |
| `found`                   | Public contacts from the company's website                                                  |
| `history`, `steps`, `hot` | Earlier signals, each change of stage, and when a lead became Hot                           |
| `team`                    | Notes on events, people met and the team list                                               |
| `staff`, `sessions`       | Sign-ins and who is signed in, with `whose` for the link between them                       |
| `keys`, `hooks`, `outbox` | API keys, webhooks, and what still has to be sent                                           |
| `blocked`                 | Fingerprints of people and companies that must stay out                                     |
| `audit`                   | Who did what. No phone numbers, emails or texts of notes.                                   |
| `kv`                      | Settings and single values, through `this.get()` and `this.set()`                           |
| `chats` and others        | WhatsApp, at the top of `worker/whatsapp.js`                                                |

### Work without anyone asking

A Durable Object has one alarm. `worker/store/webhooks.js` sets it to the next thing that is due and then runs what is due: webhooks, the contact finder and the daily reports. Changes for the Google Sheet wait in `leads.pending` and `tosheet`.

## The page

The scripts in `web/` share one scope and are loaded in the order of `web/index.html`: `app.js` first, `start.js` last. A new file needs a `<script>` tag there. ESLint knows all shared names, and reports a name that exists twice or nowhere.

Every 15 seconds the page asks `/api/changes` what colleagues changed. It draws again only when nobody is typing. What someone is typing in a form must therefore be kept outside the page's elements, as `drafts` in `web/team.js` does.

## Publishing

| Workflow       | When                                          | What it does                                                           |
| -------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| `update.yml`   | Every hour, and a push to `main`              | Tests, gathers, publishes the server and the page, sends the companies |
| `check.yml`    | A push to any other branch, or a pull request | Layout, lint, all tests and the browser test. Publishes nothing.       |
| `discover.yml` | Twice a month                                 | Finds new company job boards and rewrites `boards.json`                |
| `places.yml`   | Once a month, or when it was changed          | Rewrites `web/places.json`                                             |

Programs also write to `main`: the last two workflows, and a scheduled task that keeps `events.json` up to date. So pull before you push.

The secrets are in GitHub, under **Settings > Secrets and variables > Actions**: `SITE_PASSWORD`, `CLOUDFLARE_API_TOKEN` and, if used, `SHEET_WEBHOOK`. Everything else, such as the keys for WhatsApp, AI and email, is typed in the app's Settings.

## Words used in the code

- **Lead, company:** the same thing, one row in `leads`.
- **Signal:** a reason to call now, such as hiring or a new office.
- **Stage, status:** New, Contacted, Replied, Meeting, Quote sent, Won or Lost. `Skipped` hides a company.
- **me:** who is asking, with their rights.
- **live:** 1 is in the newest update, 2 was added by the team, 0 is neither.
- **ingest:** taking in the hourly update.
- **veil:** taking out what this person may not see.
