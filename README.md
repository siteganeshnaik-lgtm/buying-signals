# Buying signals

Finds companies in South India that are hiring, opening offices or factories, merging, raising money, appointing HR leaders, winning workplace awards or marking milestones. It scores them and shows them in a password-protected web app. GitHub runs it every 30 minutes and hosts it, at no cost.

## Put it online
1. In **Settings > Secrets and variables > Actions**, add a secret named `SITE_PASSWORD`. Use a long random password of at least 14 characters.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**. On GitHub's free plan the repository must be public for this.
3. In **Actions > Update signals**, press **Run workflow**. The run shows the web address.

## What others can see
In a public repository, anyone can read the code and `config.toml`, so keep private plans out of that file. The signals are encrypted with your password before they are published. Anyone can download the encrypted file and try passwords, which is why it must be long.

## Change what it tracks
Edit `config.toml`: the searches, the places, the words that describe a good match, and the company job boards.

Each signal can look back a different number of days, because a new HR leader stays relevant longer than a funding round. "Not open yet" means the headline says a place is planned or leased, so there may still be time before it opens.

## Send it to a Google Sheet
Add a secret named `SHEET_WEBHOOK` holding the web app address of the sheet's own Apps Script. Each update then adds new companies and refreshes the ones already there. The app then also shows each company's opening line, contact and status from the sheet, and a status you choose in the app is saved to the sheet. Treat that address like a password. It is published only inside the encrypted data file, so that the signed-in app can save to the sheet.

## Where the companies come from
- Google News searches, chosen in `config.toml`.
- LinkedIn, Naukri, foundit, Shine and Apna, only through the headlines Google News lists for their public pages (`jobsites.py`). The sites themselves are never opened. Google decides what it lists, so this is a sample, not every job. Recruiting agencies are left out by name.
- Companies' own public job boards: those in `config.toml` plus those in `boards.json`.
- On the 1st and 15th of each month, `discover.py` checks about 4,000 boards and rewrites `boards.json` with the companies hiring most in the region. It starts from the [StoreSignal ATS job boards directory](https://github.com/storesignalhq/ats-job-boards), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); only a filtered selection is kept here.

## Events and Report
After you sign in, **Events** lists upcoming expos, trade fairs and HR meetups in South India.
- The checked list is in `events.json`. A scheduled Claude task outside GitHub refreshes it about every 3 days. Past events disappear by themselves, and events added in the last 14 days are marked New.
- `event_news.py` also looks for newly announced events in Google News headlines on every update. These appear as "Just spotted in the news" and are not checked.
- The score is a simple points guide: type of audience, how well checked the event is, timing, and companies with signals in the same city. "Plan this visit" shows the points, next steps, other events for the same trip and date clashes.

**Report** sums up the best events, trips, companies and next steps for the period you choose, with PDF, Excel and calendar downloads.

**Team notes** (`web/team.js`): each event can have an owner, a follow-up date, a result, notes and the people met there. The Report tab shows what is due, who is doing what and a short summary to copy.
- Staff and partners are added under "Your team" in Report. Owners are chosen from that list. It is a list of names, not separate logins: everyone uses the same password.
- Notes are kept in the browser. When the encrypted data holds the address of the sheet's script, they are also shared through the Google Sheet, never through this repository.
- Scores learn from the team: once two or more events of the same type or city have a status or result, similar events move up or down by at most 10 and 6 points. The reason is always shown.
- `event_history.py` lists what changed in `events.json`, read from this repository's own history. Do not rename events, because notes are matched by name.
- `event_news.py` also searches for a few organisers already on the list, a different few each hour, so the search widens as the list grows.

In a public repository anyone can read `events.json`, so keep private notes out of it.

## Good to know
- Refresh loads the newest finished update. The page also does this by itself every 30 minutes. GitHub can start updates late when it is busy.
- Priority A, B or C comes from how strong and recent the signals are, not from any private information.
- Without a Google Sheet, statuses are saved only in the browser you use.
- Company names are read from headlines and can be wrong. Check before you contact anyone.
- GitHub pauses scheduled runs after 60 days with no change to a public repository. Re-enable it in the Actions tab.
