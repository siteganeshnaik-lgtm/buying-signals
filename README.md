# Buying signals

Finds organisations in South India that are likely to buy soon: hiring, new offices, factories, hospitals, schools, colleges, hotels and showrooms, real estate, product and medical device launches, big orders, mergers, funding, new HR leaders, workplace awards and milestones. It scores them and shows them in a password-protected web app. GitHub gathers the signals once an hour, and Cloudflare runs the app.

## How it fits together

- `signals.py` gathers and scores the signals. `publish.py` sends them to the app's server.
- `web/` is the page people see. It holds no company data.
- `worker/` is the server on Cloudflare. It keeps the companies, statuses, team notes, sign-ins, API keys and settings in one Durable Object in the owner's Cloudflare account, and gives data only to someone signed in or with an API key.
- `.github/workflows/update.yml` tests, gathers, publishes and sends, in that order.

## For developers

```sh
npm ci
pip install -r requirements-dev.txt
npm run dev     # the whole app on your own computer, at http://localhost:8787
npm run seed    # in a second terminal: fills it with made-up companies
npm run check   # layout, lint and all tests
```

No Cloudflare account or password is needed for this, and nothing you do there reaches the live app. Read [CONTRIBUTING.md](CONTRIBUTING.md) before your first change, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) to find your way around. **A push to `main` goes live**, so work on a branch.

## Put it online

1. In **Settings > Secrets and variables > Actions**, add `SITE_PASSWORD` (at least 14 characters) and `CLOUDFLARE_API_TOKEN` (permission: edit Workers Scripts).
2. In **Actions > Update signals**, press **Run workflow**.
3. Open the app, sign in, and choose an admin password under **Settings**. Do this straight away, because the first person to open Settings chooses it.

Changing `SITE_PASSWORD` signs everyone out at the next update. **Forgot the admin password?** Run the workflow with "Forgot the admin password?" ticked, then choose a new one in the app.

## Signing in

A sign-in is kept in a cookie that page code cannot read, so a refresh does not sign anyone out. The admin chooses in Settings after how long without use people are signed out. Background updates do not count as use. The password itself is never sent: the browser works out a value from it, and the server compares that.

**User types** (`worker/access.js`): Manager, Staff, Partner, Caller and Viewer to begin with, in order from top to bottom. The admin can change what each may do, add types, move them up or down, and switch single rights on or off for one person. Someone with the right to manage sign-ins can do so only for types below their own, and only with rights they have. The server checks every right; the page only hides what is not allowed.

**Audit log:** who viewed, contacted, edited, exported, deleted or signed in, and when, under Report. "Viewed" means that the details were opened or a contact button was pressed, not that the lead was seen in the list. Phone numbers, emails and the text of notes are not written to it. Entries are kept for a year.

## API and webhooks

Settings creates keys and connections, and shows examples.

- **Pull:** `GET /api/v1/leads`, `/events` and `/people` with the header `X-API-Key`. Filters, pages, `updated_since` and `format=csv` are described in `/api/v1/openapi.json`.
- **Write back:** `PATCH /api/v1/leads/{id}` with `{"status": "Won"}`, if the key allows it.
- **Push:** webhooks send new companies, status changes and people met as they happen. `X-Signature` is `sha256=` and the HMAC-SHA256 of the body with the connection's secret. A failed delivery is tried five more times over about 15 hours.

**GiftFlow:** the admin pastes GiftFlow's lead address in Settings. Each company and person met then has a "Send to GiftFlow" button, which asks for a phone number because GiftFlow needs it. Without a contact name, the lead gets the company's name. The app then shows GiftFlow's answer, and the same entry can be sent again. Nothing is sent by itself.

## WhatsApp

`worker/whatsapp.js` sends and receives through the official WhatsApp API. It is off until the admin types the details in Settings, under Connections. They stay on the server.

- **From Meta:** phone number ID, business account ID, a permanent token and the app secret. Settings then shows the callback URL and verify token for Meta. Every call from Meta must carry a right `X-Hub-Signature-256`.
- **From another provider:** a sending address, a header with the key, and the shape of the message as JSON with `{to}`, `{text}`, `{template}`, `{language}` and `{values}`. Without a shape, Meta's own form is sent. The provider's webhook goes to the address that Settings shows, in Meta's form or as `{"from", "text", "name", "id"}`.
- **Rules it keeps:** free text only within 24 hours after the person last wrote, approved templates otherwise, a first message only to someone who agreed, and nothing to someone who wrote STOP or is on the do-not-contact list.
- **In the app:** the Messages page appears once WhatsApp is connected. A reply moves its lead from Contacted to Replied. Photos, files and voice messages are shown as a word only.
- **For other systems:** `GET` and `POST /api/v1/messages`, and the webhooks `message.received` and `message.sent`. A key needs its own right to send, because messages can cost money.

## Today, ranking and the AI helper

- **Today** (`web/today.js`) lists whom to contact now, gifting dates with the day to start, how far the team has come with each type of organisation, and the biggest gaps. Festival dates are typed in up to New Year 2028, so extend `DATES` during 2027.
- **Score:** one number from 0 to 100 with its reasons, worked out in `worker/insight.js`: the kind of news, how fresh it is, the number of openings (a job ad that gives no number counts little), size, time before opening, and a known contact. Hot is 70 or more, Warm 45 or more, and the rest is Cold. News older than 60 days never counts as Hot or Warm. The order of the list also learns from the team's own results after five tries. `signals.py` sends the same score to the Google Sheet, without the points for a known contact.
- **Public contacts:** the server reads the home, contact, team and about pages of a company's own website, follows its robots.txt, and keeps each email, phone and named person with the page and date. It looks up the strongest companies by itself, one a minute and at most 300 a day (100 more for new companies), and again after 90 days, or after 21 days where it found no email or phone. The website comes from the places list, the usual addresses, Wikidata or, at most 30 times a day, a guess by the AI, and a guessed page counts only when it carries the company's whole name (`worker/lookup.js`). It never opens LinkedIn, guesses an email address or gives people's names to an AI. When you improve the lookup, raise `LOOKUP`: companies without contacts are then tried again.
- **Sign-ins:** the shared app password, the admin password, and a password for each staff member or partner, made in Settings. The shared one can be switched off there.
- **Working together:** the page asks every 15 seconds what colleagues changed and shows it when nobody is typing. If two people change the same status, the second is told and chooses.
- **On each card:** the reason to call, a guess at the order size, whom to ask for and one button to reach them. "More" opens the rest: the company and its size, the news with its date, what to pitch with a budget guess, whom to ask for, and when the contact was last checked. The budget uses the kit prices from Settings, or a market guess. Company size comes from the company's own website or an exact name match in Wikidata, so many companies have none.
- **Stages:** New, Contacted, Replied, Meeting, Quote sent, Won, Lost. Lost needs a reason. A new stage sets the next follow-up date, and a lead without an owner goes to the first person who works on it.
- **Templates:** neutral first messages per occasion are in `web/today.js`. The admin's own wording is typed in Settings and stays on the server.
- **Duplicates:** a new lead is compared by name, website and phone, and the person decides.
- **Results** (`worker/results.js`, Report page): leads to orders per week and month, Hot leads contacted within 24 hours, money by signal, results per person, and reasons for lost leads.
- **Do not contact:** deletes a person, a company or a web domain and keeps them out. For people only a fingerprint (SHA-256) is stored.
- **Daily report:** optional, at an hour the admin chooses, to a Telegram bot or, through a Resend key, to an email address, both connected in Settings, with a warning when no update has arrived for 6 hours.
- **Places** (`places.py`, once a month): schools, colleges, hospitals and offices that publish a phone, website or email. Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database Licence, which also covers `web/places.json`.
- **More news** (`feeds.py`): feeds that publishers offer for feed readers, and GDELT's free files with the news of the world, filtered for the region. What they gave is kept for three weeks in the workflow's cache. Google Alerts are typed in Settings, stay on the server and never enter the cache or the log.
- **Anniversaries** (`founded.py`, once a month): founding dates from Wikidata (CC0) in `founded.json`. The contact finder also reads the founding year from a company's own website.
- **Files** (`web/files.js`): company registers and stock exchange announcements that a person downloaded. The browser reads them, the server keeps the 6,000 largest companies and adds at most 15 leads a day from them.
- **AI helper:** writes messages and answers questions with Cloudflare's own AI models on the free daily allowance. It gets company facts, never phone numbers, emails or notes. The description of the business is typed in Settings and is not in this repository.

- **Free AI:** GPT-OSS 120B first (Gemma 4 for Indian languages), both on Cloudflare's free daily allowance. The admin can add a Groq or DeepSeek key in Settings. The AI also sorts companies of unknown type, once each.
- **From lead to repeat order:** each company can have a contact, an owner, an order value, notes, and kits held in stock with a warning level. "Add a lead" is for companies that are not in the news. These details stay in the app and are not written to the Google Sheet.

## Change what it tracks

Edit `config.toml`: the searches, the types of organisation, the places, the words that describe a good match, and the company job boards.

Each signal can look back a different number of days, because a new HR leader stays relevant longer than a funding round. "Not open yet" means the headline says a place is planned or leased, so there may still be time before it opens.

## Send it to a Google Sheet

Add a secret named `SHEET_WEBHOOK` holding the web app address of the sheet's own Apps Script. Each update then adds new companies and refreshes the ones already there. The app then also shows each company's opening line, contact and status from the sheet, and a status you choose in the app is saved to the sheet. Treat that address like a password. Only the server uses it.

## Where the companies come from

- Google News searches, chosen in `config.toml`. Google reads only about the first 32 words of a search, so the date limit comes first and the region is asked for in two `parts`.
- LinkedIn, Naukri, foundit, Shine, Apna, Cutshort, Wellfound and Internshala, plus public LinkedIn and X posts about new offices and new heads of HR, only through the headlines Google News lists for their public pages (`jobsites.py`). The sites themselves are never opened. Google decides what it lists, so this is a sample, not every job. Recruiting agencies are left out by name.
- Companies' own public job boards: those in `config.toml` plus those in `boards.json`.
- On the 1st and 15th of each month, `discover.py` checks about 4,000 boards and rewrites `boards.json` with the companies hiring most in the region. It starts from the [StoreSignal ATS job boards directory](https://github.com/storesignalhq/ats-job-boards), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); only a filtered selection is kept here.

## Events and Report

After you sign in, **Events** lists upcoming expos, trade fairs and HR meetups in South India.

- The checked list is in `events.json`. A scheduled Claude task outside GitHub refreshes it about every 3 days. Past events disappear by themselves, and events added in the last 14 days are marked New.
- `event_news.py` also looks for newly announced events in Google News headlines on every update. These appear as "Just spotted in the news" and are not checked.
- The score is a simple points guide: type of audience, how well checked the event is, timing, and companies with signals in the same city. "Plan this visit" shows the points, next steps, other events for the same trip and date clashes.

**Report** sums up the best events, trips, companies and next steps for the period you choose, with PDF, Excel and calendar downloads.

**Follow-ups and names:** a follow-up date chosen in the app stands until someone changes the date in the sheet. When the news writes a company's name differently, it keeps its status, contact and history. Fixed names and types are under `[alias]` and `[[sector]]` in `config.toml`.

**Team notes** (`web/team.js`): each event can have an owner, a follow-up date, a result, notes and the people met there. The Report tab shows what is due, who is doing what and a short summary to copy.

- Staff and partners are added under "Your team" in Report. Owners are chosen from that list. It is a list of names; sign-ins are made in Settings.
- Notes are kept on the app's server and shared with everyone who signs in. Each browser also keeps a copy until sign-out, for times without a connection.
- Scores learn from the team: once two or more events of the same type or city have a status or result, similar events move up or down by at most 10 and 6 points. The reason is always shown.
- `event_history.py` lists what changed in `events.json`, read from this repository's own history. Do not rename events, because notes are matched by name.
- `event_news.py` also searches for a few organisers already on the list, a different few each hour, so the search widens as the list grows.

In a public repository anyone can read `events.json`, so keep private notes out of it.

## Good to know

- Refresh loads the newest finished update. The page also does this by itself every 30 minutes. GitHub can start updates late when it is busy.
- Hot, Warm and Cold come from public news and public contacts. In the API, priority A, B and C mean the same three grades.
- Company names are read from headlines and can be wrong. Check before you contact anyone.
- GitHub pauses scheduled runs after 60 days with no change to a public repository. Re-enable it in the Actions tab.
