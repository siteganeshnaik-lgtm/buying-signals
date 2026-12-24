# Buying signals

Finds companies in South India that are hiring, opening offices, raising money, appointing HR leaders or marking milestones. It scores them and shows them in a password-protected web app. GitHub runs it every hour and hosts it, at no cost.

## Put it online
1. In **Settings > Secrets and variables > Actions**, add a secret named `SITE_PASSWORD`. Use a long random password of at least 14 characters.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**. On GitHub's free plan the repository must be public for this.
3. In **Actions > Update signals**, press **Run workflow**. The run shows the web address.

## What others can see
In a public repository, anyone can read the code and `config.toml`, so keep private plans out of that file. The signals are encrypted with your password before they are published. Anyone can download the encrypted file and try passwords, which is why it must be long.

## Change what it tracks
Edit `config.toml`: the searches, the places, the words that describe a good match, and the company job boards.

## Good to know
- Contacted and Skipped marks are saved only in the browser you use.
- Company names are read from headlines and can be wrong. Check before you contact anyone.
- GitHub pauses scheduled runs after 60 days with no change to a public repository. Re-enable it in the Actions tab.
