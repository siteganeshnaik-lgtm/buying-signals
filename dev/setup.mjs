// Writes dev/.dev.vars, the secrets of the local app. Nothing here is used by the live app.
import { createHash, pbkdf2Sync } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

export const PASSWORD = "local-test-password";
export const INGEST_KEY = "local-ingest-key";

const file = new URL(".dev.vars", import.meta.url);
if (!existsSync(file)) {
  // The same steps as team_hash() in publish.py and proof() in web/app.js.
  const proof = pbkdf2Sync(PASSWORD, "buying-signals/v2", 600_000, 32, "sha256").toString("hex");
  const hash = createHash("sha256").update(proof).digest("hex");
  writeFileSync(file, `TEAM_HASH=${hash}\nINGEST_KEY=${INGEST_KEY}\n`);
}
console.log(`\nOpen http://localhost:8787 and sign in with: ${PASSWORD}`);
console.log("Run `npm run seed` in a second terminal to fill the app with made-up companies.\n");
