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
Add a secret named `SHEET_WEBHOOK` holding the web app address of the sheet's own Apps Script. Each update then adds new companies and refreshes the ones already there. Treat that address like a password.

## Where the companies come from
- Google News searches, chosen in `config.toml`.
- Companies' own public job boards: those in `config.toml` plus those in `boards.json`.
- On the 1st and 15th of each month, `discover.py` checks about 4,000 boards and rewrites `boards.json` with the companies hiring most in the region. It starts from the [StoreSignal ATS job boards directory](https://github.com/storesignalhq/ats-job-boards), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); only a filtered selection is kept here.

## Events
After you sign in, the Events button lists upcoming expos, trade fairs and HR meetups in South India. The list is in `events.json`, which a scheduled Claude task outside GitHub refreshes about every 3 days. Past events disappear by themselves, and events added in the last 14 days are marked New. In a public repository anyone can read `events.json`, so keep private notes out of it.

## Good to know
- Refresh loads the newest finished update. The page also does this by itself every 30 minutes. GitHub can start updates late when it is busy.
- Priority A, B or C comes from how strong and recent the signals are, not from any private information.
- Contacted and Skipped marks are saved only in the browser you use.
- Company names are read from headlines and can be wrong. Check before you contact anyone.
- GitHub pauses scheduled runs after 60 days with no change to a public repository. Re-enable it in the Actions tab.
