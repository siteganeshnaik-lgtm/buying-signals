#!/usr/bin/env python3
"""Connect this repository to the app's server on Cloudflare (worker/store/ingest.js).

python3 publish.py secrets   writes build/secrets.json, which wrangler uploads with the server
python3 publish.py send      sends build/payload.json, made by signals.py, to the server
"""

import hashlib
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

APP = os.environ.get("APP_URL", "https://buying-signals.ninaigift.workers.dev")
SECRETS, PAYLOAD = Path("build/secrets.json"), Path("build/payload.json")


def team_hash(password):
    """What the server compares a sign-in with. The browser does the same slow step in proof() in web/app.js."""
    proof = hashlib.pbkdf2_hmac("sha256", password.encode(), b"buying-signals/v2", 600_000).hex()
    return hashlib.sha256(proof.encode()).hexdigest()


def post(body, key):
    req = urllib.request.Request(
        APP + "/api/ingest",
        body,
        {"Content-Type": "application/json", "Authorization": "Bearer " + key, "User-Agent": "buying-signals/0.1"},
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def send(body, key, waits=(5, 10, 20, 40, 60)):
    """The new server and its key can take a little while to be live everywhere, so try a few times."""
    for wait in (*waits, None):
        try:
            return post(body, key)
        except (OSError, ValueError) as e:
            problem = f"error {e.code}" if isinstance(e, urllib.error.HTTPError) else type(e).__name__
            if wait is None:
                sys.exit(f"The app's server did not accept the update: {problem}")
            time.sleep(wait)


def main():
    if sys.argv[1:] == ["secrets"]:
        password = os.environ.get("SITE_PASSWORD", "")
        if len(password) < 14:
            sys.exit("SITE_PASSWORD must be set and at least 14 characters.")
        SECRETS.parent.mkdir(exist_ok=True)
        # The key for sending updates is new each time, so there is nothing to store or leak.
        SECRETS.write_text(json.dumps({"TEAM_HASH": team_hash(password), "INGEST_KEY": secrets.token_hex(32)}))
    elif sys.argv[1:] == ["send"]:
        key = json.loads(SECRETS.read_text())["INGEST_KEY"]
        answer = send(PAYLOAD.read_bytes(), key)
        print(
            "App updated:", answer.get("skipped") or f"{answer.get('companies')} companies, {answer.get('added')} new"
        )
        if "looked_up" in answer:
            print(
                f"Websites: {answer['looked_up']} companies looked up, {answer['sites_read']} sites read, {answer['with_contact']} with an email or phone, {answer['with_person']} with a named person"
            )
        if os.environ.get("GITHUB_EVENT_NAME") != "schedule":
            try:
                answer = post(b'{"check_ai": true}', key)
                print("AI helper works:", answer.get("letters"), "letters written by", answer.get("model"))
            except (OSError, ValueError) as e:
                print(f"::warning::The AI helper did not answer: {getattr(e, 'code', type(e).__name__)}")
        if os.environ.get("RESET_ADMIN") == "true":
            send(b'{"reset_admin": true}', key)
            print("The admin password was removed. Choose a new one in the app under Settings.")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
