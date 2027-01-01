# Working on this app

## Set up

You need Node 24 (22.15 or newer also works), Python 3.13 and, for the browser test, Google Chrome.

```sh
npm ci
python3 -m venv .venv && . .venv/bin/activate   # optional, keeps Python packages apart
pip install -r requirements-dev.txt
```

## Run it

| Command                | What it does                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run dev`          | Starts the app at http://localhost:8787. The password is `local-test-password`.                   |
| `npm run seed`         | Sends made-up companies to that local app. Run it in a second terminal.                           |
| `npm test`             | The server tests and the Python tests, in a few seconds.                                          |
| `npm run test:browser` | Opens every page in Chrome, on a computer and a phone size. Set `CHROME_PATH` if it is not found. |
| `npm run format`       | Lays out the code. Run it before you commit.                                                      |
| `npm run check`        | Layout, lint and `npm test`. GitHub runs the same on every branch, plus the browser test.         |

The first person to open Settings chooses the admin password, also in the local app. Delete `dev/.wrangler/` to start again with an empty app. The local app has no AI helper and does not look up companies' websites by itself.

To run one server test: `node --test --test-name-pattern="same list" tests/test_worker.mjs`.

## Make a change

1. Make a branch. Never work on `main`: **every push to `main` publishes the live app**.
2. Change the code. For a bug, first write a test that fails because of it.
3. Run `npm run format`, `npm run check` and, if you changed `web/`, `npm run test:browser`.
4. Push the branch and wait for the green **Check** in GitHub. Then merge.
5. Watch **Actions > Update signals**. If it fails at a test, nothing was published and the live app stays as it was.

**To go back:** `git revert` the commit and push to `main`. The data stays as it is, so a change to stored data must be one that the version before it can still read.

## Rules that are easy to break

- **This repository is public.** Put no passwords, prices, customer names, offers or plans in it, also not in tests and commit messages. Such things are typed in Settings and stay on the server.
- **The server decides, not the page.** Each new call checks a right with `need()`, checks the company with `lead_()`, and sends companies through `veil()`, which hides contacts and money from people who may not see them.
- **Show text as text.** Names come from news headlines and other websites. Build pages with `el()` and `textContent`, never `innerHTML`.
- **Do not rename events** in `events.json`. The team's notes are found by the event's name.
- **Do not raise `LOOKUP`** in `worker/lookup.js` unless the contact finder itself got better. It makes the app look up many companies again.
- **Keep `fetch-depth: 0`** and the step for the old address in `update.yml`. The first is the history of the events, the second keeps old links working.
- **Do not test against the live app or GiftFlow.** Use the local copy.
- **Stay within the free limits:** reading many rows, calling the AI or running workflows often costs allowance.

## Style

Prettier, ESLint and Ruff settle the layout. Beyond that: short names, comments that say why and not what, and messages to people in plain English that say what to do next. The app uses no framework and no packages at run time; the packages in `package.json` are only tools.
