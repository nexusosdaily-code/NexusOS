import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

// Read-only check against the running DEVELOPMENT server (founder-approved,
// 11 Dec 2026): sign in with the development-only founder password, open
// Wallet history, download one workflow row's signed .wlsproof and block link
// with the real shortcut, then match them in the development WLS Verifier.
// Only GET requests are allowed after sign-in; nothing is sent or approved.
const base = process.env.WALLET_PROOF_BASE ?? "http://localhost:80";
const password = process.env.DEV_FOUNDER_PASSWORD;
if (!password) throw new Error("DEV_FOUNDER_PASSWORD is required (development only).");
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error("Development server on loopback only.");

const out = "generated-artifacts/wallet-history-proof";
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(["PATH","HOME","TMPDIR","LD_LIBRARY_PATH","DISPLAY","XDG_CACHE_HOME"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]]));
const browser = await chromium.launch({ headless: true, env,
  ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const writes = [], errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const login = await context.request.post(`${base}/api/auth/login`, {
    headers: { "Content-Type": "application/json" },
    data: { username: "Nexus", password } });
  assert.equal(login.status(), 200, `Development sign-in failed with ${login.status()}`);
  // Read-only from here: any non-GET request is recorded and blocked.
  await context.route("**/*", route => {
    const r = route.request();
    if (!["GET", "HEAD", "OPTIONS"].includes(r.method())) { writes.push(`${r.method()} ${new URL(r.url()).pathname}`); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(`${base}/wallet`);
  const history = page.getByRole("button", { name: /History/ }).first();
  if (await history.count()) await history.click();
  const shortcut = page.getByTestId("workflow-proof-shortcut").first();
  await shortcut.waitFor();
  const row = page.locator('[data-testid^="tx-row-"]').filter({ has: page.getByTestId("workflow-proof-shortcut") }).first();
  const rowId = await row.getAttribute("data-testid");
  assert.equal(await row.getByTestId("badge-historical-pre-workflow").count(), 0, "Workflow row must not show the historical badge");
  await row.getByTestId("link-workflow-explorer").waitFor();

  const proofButton = row.locator('[data-testid^="button-finance-wlsproof-"]');
  const receiptId = (await proofButton.getAttribute("data-testid")).replace("button-finance-wlsproof-", "");
  const [proofDl] = await Promise.all([page.waitForEvent("download"), proofButton.click()]);
  const proofPath = `${out}/${proofDl.suggestedFilename()}`; await proofDl.saveAs(proofPath);
  const [linkDl] = await Promise.all([page.waitForEvent("download"),
    row.locator('[data-testid^="button-finance-block-link-"]').click()]);
  const linkPath = `${out}/${linkDl.suggestedFilename()}`; await linkDl.saveAs(linkPath);
  assert.match(proofDl.suggestedFilename(), /^wls-finance-[0-9a-f-]{8}\.wlsproof$/);
  const proof = JSON.parse(readFileSync(proofPath, "utf8"));
  assert.equal(proof.kind, "finance"); assert.equal(proof.claim.receiptId, receiptId);
  assert.equal(typeof proof.signature, "string");
  const link = JSON.parse(readFileSync(linkPath, "utf8"));
  assert.equal(link.block.receiptId, receiptId);

  // Pre-workflow row: only its Historical record badge, no Explorer link or downloads.
  const historical = page.locator('[data-testid^="tx-row-"]').filter({ has: page.getByTestId("badge-historical-pre-workflow") }).first();
  await historical.waitFor();
  await historical.getByText("Historical record (pre-workflow)", { exact: true }).waitFor();
  for (const id of ["workflow-proof-shortcut", "link-workflow-explorer"])
    assert.equal(await historical.getByTestId(id).count(), 0, `Pre-workflow row must not show ${id}`);
  assert.equal(await historical.locator('[data-testid^="button-finance-"]').count(), 0);
  await row.screenshot({ path: `${out}/workflow-row.png` });
  await historical.screenshot({ path: `${out}/historical-row.png` });

  // Verify the downloaded pair in the development WLS Verifier.
  const verifier = await context.newPage();
  verifier.setDefaultTimeout(30_000);
  verifier.on("pageerror", e => errors.push(`verifier: ${e.message}`));
  await verifier.goto(`${base}/wls-verifier/`);
  await verifier.getByTestId("input-proof").setInputFiles(proofPath);
  await verifier.getByTestId("button-verify").click();
  await verifier.getByTestId("status-authenticity").getByText("verified", { exact: true }).waitFor();
  assert.equal(await verifier.getByTestId("finance-receipt-id").textContent(), receiptId);
  await verifier.getByTestId("input-finance-block-link").setInputFiles(linkPath);
  await verifier.getByTestId("button-check-finance-block-link").click();
  const match = verifier.getByTestId("result-finance-block-link");
  await match.getByText(`Explorer block #${link.block.blockNumber}`).waitFor();
  assert.ok((await match.textContent()).includes(link.block.hash));
  await verifier.getByTestId("section-finance-block-link").screenshot({ path: `${out}/verifier-match.png` });

  assert.deepEqual(writes, [], "No write requests after sign-in");
  assert.deepEqual(errors, []);
  console.log(`PASS: ${rowId} downloaded a signed .wlsproof + block link for receipt ${receiptId.slice(0, 8)}…; ` +
    `WLS Verifier: authenticity verified, block #${link.block.blockNumber} matched. Pre-workflow row shows only its Historical record badge.`);
  await context.close();
} finally {
  await browser.close();
}
