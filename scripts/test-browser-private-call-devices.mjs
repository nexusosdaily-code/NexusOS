import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { chromium } from "playwright-core";

const serve = process.argv.includes("--serve");
const result = await build({
  configFile: false,
  root: path.resolve("tests/browser/private-call-devices"),
  plugins: [react(), tailwind()],
  css: { postcss: { plugins: [] } },
  resolve: { alias: { "@": path.resolve("client/src") } },
  build: { write: false, minify: false },
  logLevel: "warn",
});
const assets = new Map(result.output.map(asset => [
  `/${asset.fileName}`, asset.type === "asset" ? asset.source : asset.code,
]));
const forbidden = [];
const server = createServer((req, res) => {
  const pathname = new URL(req.url, "http://fixture.invalid").pathname;
  const key = pathname === "/" ? "/index.html" : pathname;
  if (key === "/favicon.ico") { res.writeHead(204).end(); return; }
  if (!assets.has(key)) { forbidden.push(req.url); res.writeHead(403).end(); return; }
  res.setHeader("Content-Type", key.endsWith(".html") ? "text/html" :
    key.endsWith(".css") ? "text/css" : "application/javascript");
  res.end(assets.get(key));
});
server.on("upgrade", (req, socket) => { forbidden.push(req.url); socket.destroy(); });
await new Promise(resolve => server.listen(serve ? 5175 : 0, "0.0.0.0", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
if (serve) {
  console.log(`Local-only device fixture: ${origin}`);
} else {
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium",
      headless: true, args: ["--no-sandbox"],
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const blocked = [];
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && (assets.has(url.pathname) || url.pathname === "/")) return route.continue();
      blocked.push(url.href); await route.abort("blockedbyclient");
    });
    await context.routeWebSocket("**/*", ws => { blocked.push(ws.url()); ws.close(); });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const state = () => page.evaluate(() => ({
      calls: window.deviceFixture.state.calls,
      messages: window.deviceFixture.state.messages,
      enumerated: window.deviceFixture.state.enumerateCount,
      ended: window.deviceFixture.state.streams.every(s => s.getTracks().every(t => t.readyState === "ended")),
    }));
    async function mount() {
      await page.goto(origin);
      await page.waitForFunction(() => !!window.deviceFixture);
      // Let React install the message handler; an invitation is not a capture gesture.
      await page.waitForTimeout(100);
      await page.evaluate(() => window.deviceFixture.invite());
      await page.getByRole("button", { name: "Join with camera and microphone", exact: true }).waitFor();
    }
    const choose = () => page.getByRole("button", { name: /Choose camera and microphone/ }).click();
    const allow = () => page.getByRole("button", { name: "Allow device access to list devices" }).click();

    await mount();
    assert.deepEqual(await state(), { calls: [], messages: [], enumerated: 0, ended: true });
    await choose();
    await page.getByRole("option", { name: "USB camera" }).waitFor({ state: "attached" });
    assert.equal((await state()).calls.length, 0);
    await page.getByLabel("Camera", { exact: true }).selectOption("usb-camera");
    await page.getByLabel("Microphone", { exact: true }).selectOption("usb-headset");
    await page.evaluate(() => window.deviceFixture.remove("videoinput"));
    await page.getByText(/selected camera was removed/).waitFor();
    assert.equal(await page.getByLabel("Camera", { exact: true }).inputValue(), "");
    assert.equal((await state()).calls.length, 0);
    assert.equal((await state()).messages.length, 0);
    const layout = await page.evaluate(() => ({
      width: window.innerWidth, scroll: document.documentElement.scrollWidth,
      inputs: [...document.querySelectorAll("select")].map(el => el.getBoundingClientRect().height),
    }));
    assert.equal(layout.width, 390);
    assert.ok(layout.scroll <= 390);
    assert.ok(layout.inputs.every(height => height >= 44));

    await mount(); await choose();
    await page.evaluate(() => { window.deviceFixture.state.denied = true; });
    await allow(); await page.getByText(/Device access was denied/).waitFor();
    assert.equal((await state()).calls.length, 1);
    assert.equal((await state()).messages.length, 0);
    await page.evaluate(() => { window.deviceFixture.state.denied = false; });
    await allow(); await page.getByText(/Device access checked/).waitFor();
    assert.equal((await state()).ended, true);
    assert.equal((await state()).messages.length, 0);
    await page.getByLabel("Camera", { exact: true }).selectOption("usb-camera");
    await page.getByLabel("Microphone", { exact: true }).selectOption("usb-headset");
    await page.getByRole("button", { name: "Join with camera and microphone", exact: true }).click();
    await page.getByRole("button", { name: "Leave private call", exact: true }).waitFor();
    assert.deepEqual((await state()).calls.at(-1), {
      video: { deviceId: { exact: "usb-camera" } }, audio: { deviceId: { exact: "usb-headset" } },
    });
    await page.getByRole("button", { name: "Leave private call", exact: true }).click();
    assert.equal((await state()).ended, true);

    await mount(); await choose();
    await page.evaluate(() => { window.deviceFixture.state.held = true; });
    await allow();
    await page.waitForFunction(() => window.deviceFixture.state.streams.length === 1);
    await page.getByRole("button", { name: /Decline call/ }).click();
    await page.evaluate(() => window.deviceFixture.state.release());
    await page.waitForFunction(() => window.deviceFixture.state.streams[0].getTracks().every(t => t.readyState === "ended"));
    assert.equal((await state()).enumerated, 1);
    assert.equal((await state()).messages.some(m => JSON.parse(m).type === "private-call-join"), false);
    assert.deepEqual(errors, []);
    assert.deepEqual(blocked, []);
    assert.deepEqual(forbidden, []);
    console.log("PASS: local Chromium device picker, removal, denied permission, retry, exact selection, late cleanup and mobile layout; zero forbidden network attempts.");
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
