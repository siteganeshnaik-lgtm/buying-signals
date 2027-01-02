// Opens every page of the real app in Chrome, on a computer and a phone size, and uses the main buttons.
// It starts a local copy by itself. Run it with: npm run test:browser
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { PASSWORD } from "../dev/setup.mjs";

const PORT = 8799,
  APP = `http://localhost:${PORT}`,
  folder = mkdtempSync(join(tmpdir(), "buying-signals-"));
const server = spawn(
  process.execPath,
  ["node_modules/wrangler/bin/wrangler.js", "dev", "--config", "dev/wrangler.jsonc"].concat([
    "--port",
    String(PORT),
    "--inspector-port",
    "0",
    "--persist-to",
    folder,
  ]),
  { env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"] },
);
let log = "";
for (const s of [server.stdout, server.stderr]) s.on("data", (d) => (log += d));

async function started() {
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) break;
    if (
      await fetch(APP).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error("The local app did not start.\n" + log);
}

async function visit(browser, name, viewport) {
  const problems = [];
  let at = "signing in";
  const context = await browser.newContext({ viewport, acceptDownloads: true }),
    page = await context.newPage();
  await context.route(
    (u) => !u.href.startsWith(APP),
    (r) => r.abort(),
  );
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (e) => problems.push(`${at}: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  const fits = async () => {
    const over = await page.evaluate("document.documentElement.scrollWidth - innerWidth");
    if (over > 1) problems.push(`${at}: the page is ${over} px wider than the screen`);
  };

  await page.goto(APP);
  await page.fill("#pw", PASSWORD);
  await page.click("#login button");
  for (const tab of ["tabToday", "tabSignals", "tabEvents", "tabReport", "tabSettings"]) {
    at = tab;
    await page.click("#" + tab);
    await fits();
  }

  // Every filter that the page shows, with its first few choices.
  for (const [tab, box] of [
    ["tabSignals", "#signals"],
    ["tabEvents", "#events"],
  ]) {
    await page.click("#" + tab);
    const more = page.locator(`${box} .filters .more`);
    if (await more.isVisible()) await more.click();
    for (const select of await page.locator(`${box} .filters select:visible`).all()) {
      const was = await select.inputValue();
      for (const value of (await select.locator("option").evaluateAll((all) => all.map((o) => o.value))).slice(0, 5)) {
        at = `${box}, ${await select.getAttribute("aria-label")}: ${value}`;
        await select.selectOption(value);
      }
      await select.selectOption(was);
      await fits();
    }
  }

  at = "a stage on a lead";
  await page.click("#tabSignals");
  await page.locator("#list select").first().selectOption("Contacted");
  await page.getByText("Saved. Follow up on").waitFor();

  at = "sending a lead to GiftFlow, twice";
  const handed = [];
  await context.route("**/api/handover", (r) => {
    handed.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true, at: Date.now(), said: "Lead 7 saved" } });
  });
  for (const press of ["Send to GiftFlow", "Send to GiftFlow again"]) {
    // A stand-in for a connected GiftFlow. Nothing leaves this computer.
    await page.evaluate("data.giftflow ||= {}; draw()");
    const lead = page.locator("#list > *").first();
    // On the card, without opening "More".
    await lead.getByRole("button", { name: press, exact: true }).click();
    await lead.getByLabel("Contact name, if known").fill("Ravi");
    await lead.locator(".crm").getByLabel("Phone").fill("9876543210");
    await fits();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${handed.length}.png` });
    await lead.getByRole("button", { name: "Send now" }).click();
    await lead.getByText("It answered: Lead 7 saved").waitFor();
    await page.evaluate("draw()");
    assert.ok(await lead.getByText("It answered: Lead 7 saved").isVisible(), "the answer was lost");
    await fits();
  }
  assert.deepEqual(
    handed.map((x) => x.again),
    [false, true],
  );

  at = "a company register";
  await page.evaluate("importForm()");
  const day = new Date(Date.now() + 30 * 864e5).toISOString().slice(4, 10),
    born = new Date().getFullYear() - 25 + (day < new Date().toISOString().slice(4, 10) ? 1 : 0) + day;
  await page.setInputFiles("#addBox input[type=file]", {
    name: "karnataka.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `CIN,Company Name,Date of Registration,Status,State,Paidup Capital\nU1,Silver ${name} Mills,${born},Active,Karnataka,90000000\n`,
    ),
  });
  await page.getByText("1 active company in South India").waitFor();
  await page.getByRole("button", { name: "Import this list" }).click();
  await page.getByText("1 added to Leads now").waitFor();
  await fits();

  at = "a person met at an event";
  await page.click("#tabEvents");
  const event = () => page.locator("#evList .ev").first();
  await event().locator("summary").first().click();
  await event().getByLabel("Name").fill("First Person");
  await event().getByRole("button", { name: "Add person" }).click();
  await event().getByLabel("Name").fill("Second Person");
  await page.evaluate("document.activeElement.blur(); drawEvents()");
  assert.equal(await event().getByLabel("Name").inputValue(), "Second Person", "a name being typed was lost");

  at = "the report";
  await page.click("#tabReport");
  await page.getByRole("button", { name: "Events and team" }).click();
  await page.locator("#rpOut .stats").waitFor();
  await page.locator("#rpMenu summary").click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#rpLeads")]);
  assert.equal(file.suggestedFilename(), "companies-report.csv");
  await fits();

  at = "the settings";
  await page.click("#tabSettings");
  await page.locator("#setOut input[type=password]").first().waitFor();
  for (const box of await page.locator("#setOut input[type=password]").all()) await box.fill("local-admin-password");
  await page.locator("#setOut button.main").click();
  await page.locator("#setTabs button").first().waitFor();
  for (const tab of await page.locator("#setTabs button").all()) {
    at = "settings, " + (await tab.textContent());
    await tab.click();
    if (process.env.SHOTS && at.endsWith("Selling"))
      await page
        .locator("#setOut section", { has: page.getByRole("heading", { name: "Lead sources" }) })
        .screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    await fits();
  }
  await context.close();
  assert.deepEqual(problems, [], name);
  console.log(`ok - ${name}`);
}

try {
  await started();
  process.env.APP_URL = APP;
  await import("../dev/seed.mjs");
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    channel: process.env.CHROME_PATH ? undefined : "chrome",
  });
  await visit(browser, "computer", { width: 1280, height: 850 });
  await visit(browser, "phone", { width: 390, height: 844 });
  await browser.close();
} finally {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
