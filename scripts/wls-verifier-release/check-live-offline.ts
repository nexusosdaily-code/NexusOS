// Fresh-profile offline check against a real hosted verifier origin.
// Usage: node_modules/.bin/tsx scripts/wls-verifier-release/check-live-offline.ts https://wls-verify.live [chromium|webkit]
// Prepares offline using the host's actual headers, disconnects, reloads, and verifies a bundled synthetic proof.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openVerifierBrowser, type VerifierEngine } from "../wls-verifier-browser-engine";

const [origin, engineArg = "chromium"] = process.argv.slice(2);
if (!origin || !/^(https:\/\/[^/]+|http:\/\/127\.0\.0\.1:\d+)\/?$/.test(origin) || !["chromium", "webkit"].includes(engineArg))
  throw new Error("Usage: tsx scripts/wls-verifier-release/check-live-offline.ts <https-origin> [chromium|webkit]");
const url = new URL("/", origin).href;
const engine = engineArg as VerifierEngine;
const browser = await openVerifierBrowser(engine);
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  const status = (item: string, value: string) =>
    page.getByTestId(`status-${item}`).getByText(value, { exact: true }).waitFor({ timeout: 30_000 });
  await page.goto(url);
  await page.getByTestId("button-offline").click();
  await status("offline", "ready offline");
  assert.deepEqual(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations())
    .map(r => ({ scope: r.scope, script: r.active?.scriptURL }))), [{ scope: url, script: new URL("offline-sw.js", url).href }]);
  await context.setOffline(true);
  await page.reload();
  await status("offline", "ready offline");
  await page.getByTestId("input-proof").setInputFiles({ name: "sample.wlsproof", mimeType: "application/json",
    buffer: readFileSync("artifacts/wls-verifier/src/samples/file.wlsproof") });
  await page.getByTestId("button-verify").click();
  await status("authenticity", "verified");
  await status("integrity", "verified");
  console.log(`${engine}: fresh profile prepared offline at ${url}, reloaded offline and verified a bundled synthetic proof.`);
  if (errors.length) console.log("Console errors:", errors);
} finally {
  await browser.close();
}
