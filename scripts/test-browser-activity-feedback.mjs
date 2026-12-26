import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium } from "playwright-core";

// Only the in-memory fixture assets are served. Browser requests are supplied
// synthetic responses; this process never starts the app or a payment provider.
const root = resolve("tests/browser/activity-feedback");
const result = await build({
  configFile: false, envFile: false, root, plugins: [react(), tailwind()],
  css: { postcss: { plugins: [] } },
  resolve: { alias: [
    { find: /^(?:@\/hooks\/|\.\.?\/)use-auth$/, replacement: resolve(root, "auth.ts") },
    { find: "@", replacement: resolve("client/src") },
    { find: "@shared", replacement: resolve("shared") },
  ] },
  build: { write: false, minify: false }, logLevel: "warn",
});
const assets = new Map(result.output.map(asset => ["/" + asset.fileName, asset.type === "asset" ? asset.source : asset.code]));
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://fixture.invalid").pathname;
  const key = path === "/" ? "/index.html" : path;
  if (req.method !== "GET" || !assets.has(key)) { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", key.endsWith(".html") ? "text/html" : key.endsWith(".css") ? "text/css" : "application/javascript");
  res.end(assets.get(key));
});
server.on("upgrade", (_req, socket) => socket.destroy());
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LD_LIBRARY_PATH", "XDG_CACHE_HOME"]
  .filter(key => process.env[key]).map(key => [key, process.env[key]]));
const gate = () => {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
};
const admit = gate(), invoice = gate(), download = gate();
const fileId = "00000000-0000-4000-8000-000000000001";
const sample = { name: "activity.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic activity check") };
const posts = [];
const faults = [];
const wlsOnly = process.argv.includes("--wls-only");
let wlsOperation;
let admitAttempts = 0;
let browser;
try {
  browser = await chromium.launch({ headless: true, env,
    ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== base) return route.abort();
    const path = url.pathname;
    if (!path.startsWith("/api/")) return route.continue();
    const respond = (json, status = 200) => route.fulfill({ json, status });
    if (req.method() === "POST") {
      posts.push(path);
      if (path === "/api/wls/files/admit") {
        if (++admitAttempts === 1) { await admit.promise; return respond({ error: "Synthetic request rejected" }, 409); }
        const { selection, source } = req.postDataJSON();
        wlsOperation = { ...selection, source, senderId: "synthetic-owner", recipientId: "synthetic-receiver",
          programHash: "a".repeat(64), profile: "WLS-CORE/1", cycles: 12, state: "requested",
          acceptedAt: null, verifiedAt: null, acknowledgedAt: null, receiptId: null, block: null };
        return respond(wlsOperation);
      }
      if (path === "/api/lightning/invoice") { await invoice.promise; return respond({ paymentRequest: "synthetic-invoice", txId: 1 }); }
      return respond({ error: "Unexpected mutation" }, 503);
    }
    if (req.method() !== "GET") {
      posts.push(`${req.method()} ${path}`); return respond({}, 503);
    }
    if (path === "/api/wls/files/operations") return respond(wlsOperation ? [wlsOperation] : []);
    if (path.startsWith("/api/wls/files/")) return respond([]);
    if (path === "/api/lightning/status") return respond({ configured: true, provider: "synthetic" });
    if (path === "/api/lightning/invoice/check") return respond({ paid: false });
    if (path === "/api/lightning/verified-payments") return respond({ payments: [] });
    if (path === "/api/wave-vault") return respond({ storageReady: true, address: "wnsp://synthetic", files: [{
      id: fileId, name: sample.name, size: sample.buffer.length, status: "ready", isOwner: false,
      folder: "", uri: "wnsp://synthetic/file", ownerWave: "wnsp://sender", createdAt: "2026-11-19T00:00:00Z",
    }] });
    if (path === `/api/wave-vault/${fileId}/content`) { await download.promise; return respond({ error: "Synthetic download failed" }, 503); }
    return respond({});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => faults.push(error.message));
  const readState = (selector, state) => page.locator(`${selector}[data-activity="${state}"]`).waitFor();
  const fits = async () => {
    const bounds = await page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      outside: [...document.querySelectorAll("main *, [data-activity-surface] *")]
        .filter(element => element.getBoundingClientRect().right > innerWidth + 1 || element.scrollWidth > element.clientWidth + 4)
        .slice(0, 10).map(element => [element.tagName, element.getAttribute("class"), element.clientWidth, element.scrollWidth]),
    }));
    assert.ok(bounds.scrollWidth <= bounds.width + 1, `Mobile controls must not overflow: ${JSON.stringify(bounds)}`);
  };
  if (!wlsOnly) {
    let replyToOffer;
    await page.routeWebSocket("**/ws/p2p-files", ws => {
      ws.send(JSON.stringify({ type: "ready", address: "wnsp://synthetic", muted: false }));
      ws.onMessage(raw => {
        const message = JSON.parse(String(raw));
        if (message.type !== "offer") throw new Error("Unexpected synthetic signaling message");
        replyToOffer = () => ws.send(JSON.stringify({
          type: "offer-result", requestId: message.requestId, reason: "Synthetic recipient unavailable",
        }));
      });
    });
    await page.goto(base);
    await page.getByText("Peer network connected").waitFor();
    await page.getByTestId("p2p-file-input").setInputFiles(sample);
    await page.getByTestId("p2p-recipient").fill("wnsp://synthetic-recipient");
    await page.getByTestId("p2p-send").click();
    await page.getByText("Waiting for offer response", { exact: true }).waitFor();
    await page.locator("#p2p-send-tab").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#p2p-receive-tab").getAttribute("aria-selected"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "p2p-receive-tab");
    assert.equal(await page.locator("#p2p-send-tab").getAttribute("data-activity"), "waiting");
    replyToOffer();
    await readState("#p2p-send-tab", "error");
    await page.getByRole("alert").getByText("Synthetic recipient unavailable").waitFor();
    await fits();
    console.log("Peer sharing: pending socket response, keyboard tab navigation and rejection passed.");
  }

  await page.goto(`${base}/?surface=wls`);
  await page.getByTestId("wls-compile").click();
  await page.getByTestId("wls-recipient").fill("wnsp://Ψ(42,77,H)/receiver");
  await page.locator('input[type="file"]').setInputFiles(sample);
  await page.getByTestId("wls-permission").check();
  await page.getByTestId("wls-run").click();
  await readState('[data-testid="wls-run"]', "working");
  const icon = page.getByTestId("wls-run").locator(".activity-feedback__icon--active");
  assert.notEqual(await icon.evaluate(el => getComputedStyle(el).animationName), "none");
  assert.notEqual(await page.getByTestId("wls-run").evaluate(el => getComputedStyle(el).boxShadow), "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await icon.evaluate(el => getComputedStyle(el).animationName), "none");
  assert.equal(await page.getByTestId("wls-run").getAttribute("aria-busy"), "true");
  await fits();
  admit.release();
  await page.getByTestId("wls-error").getByText("Synthetic request rejected").waitFor();
  await readState('[data-testid="wls-run"]', "error");
  const requestStatus = page.getByTestId("wls-request-status");
  await requestStatus.getByText("Request not confirmed").waitFor();
  await page.getByTestId("wls-refresh").click();
  await page.getByTestId("wls-run").click();
  const waiting = requestStatus.getByText("Request created · Waiting for acceptance");
  await waiting.waitFor();
  assert.equal(await waiting.evaluate(el => getComputedStyle(el).color), "rgb(32, 59, 48)");
  assert.equal(await requestStatus.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(237, 245, 235)");
  assert.equal(await page.getByTestId("wls-run").isDisabled(), true, "Confirmed request must not be submitted again");
  await requestStatus.getByRole("button", { name: "View this request in File operations" }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.id), `wls-operation-${wlsOperation.id}`);
  wlsOperation = { ...wlsOperation, state: "accepted", acceptedAt: "2026-11-21T04:49:00.000Z" };
  await requestStatus.getByText("This tab could not start the peer connection").waitFor();
  await page.getByTestId(`wls-operation-${wlsOperation.id}`).waitFor();
  wlsOperation = { ...wlsOperation, state: "cancelled" };
  await requestStatus.getByText("Cancelled before delivery was verified").waitFor();
  await fits();
  await page.locator('input[type="file"]').setInputFiles(sample);
  assert.equal(await page.getByTestId("wls-permission").isChecked(), false, "A new file selection needs fresh authorisation");
  console.log("WLS Files: busy state, visible request confirmation, isolated peer startup failure and cancellation passed.");

  if (!wlsOnly) {
    await page.goto(`${base}/?surface=vault`);
    await page.getByTestId("vault-tab-shared").press("Enter");
    const fetchFile = page.getByTestId(`vault-download-${fileId}`);
    await fetchFile.click();
    await readState('[data-testid="vault-tab-shared"]', "working");
    download.release();
    await page.getByRole("alert").getByText("Synthetic download failed").waitFor();
    await readState('[data-testid="vault-tab-shared"]', "error");
    await fits();
    console.log("Wave Vault: keyboard section switching, download in progress and failure passed.");

    await page.goto(`${base}/?surface=wallet`);
    await page.getByTestId("button-create-invoice").click();
    await readState('[data-testid="button-create-invoice"]', "working");
    await page.getByTestId("tab-receive").press("ArrowRight");
    assert.equal(await page.getByTestId("tab-transmit").getAttribute("aria-pressed"), "true");
    await readState('[data-testid="tab-receive"]', "working");
    invoice.release();
    await readState('[data-testid="tab-receive"]', "waiting");
    await page.getByTestId("tab-receive").getByText("Waiting for payment", { exact: true }).waitFor();
    await fits();
    console.log("Lightning wallet: pending invoice remains visible off-tab and does not claim payment.");
  }
  assert.deepEqual(posts, ["/api/wls/files/admit", "/api/wls/files/admit", ...(wlsOnly ? [] : ["/api/lightning/invoice"])]);
  assert.deepEqual(faults, []);
} finally {
  admit.release(); invoice.release(); download.release();
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
