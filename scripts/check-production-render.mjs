// Native smoke check of the emitted website, not the Vite development server.
// API responses are disposable guest fixtures; no accounts or production writes.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const root = path.resolve("dist/public");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
  if (!file.startsWith(`${root}/`)) { res.writeHead(403).end(); return; }
  try {
    const bytes = await readFile(file);
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] ?? "application/octet-stream" }).end(bytes);
  } catch {
    if (!path.extname(pathname) && !pathname.startsWith("/api/")) {
      res.writeHead(200, { "Content-Type": "text/html" }).end(await readFile(path.join(root, "index.html")));
    } else res.writeHead(404).end();
  }
});
let browser;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium",
    headless: true, args: ["--no-sandbox"],
  });
  for (const viewport of [{ width: 1365, height: 900 }, { width: 412, height: 915 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/api/auth/me")
          return route.fulfill({ status: 401, contentType: "application/json", body: '{"message":"Not authenticated"}' });
        if (url.pathname === "/api/telegram/videos")
          return route.fulfill({ status: 200, contentType: "application/json", body: '{"videos":[]}' });
        if (url.pathname === "/api/internal-finance/public")
          return route.fulfill({ status: 200, contentType: "application/json", body: '{"records":[],"nextCursor":null,"notice":"Synthetic address-public records"}' });
        if (url.pathname.startsWith("/api/"))
          return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
        return route.continue();
      });
      await page.goto(origin, { waitUntil: "networkidle" });
      await page.waitForFunction(() => {
        const root = document.getElementById("root");
        return root && root.children.length > 0 && root.innerText.trim().length > 100;
      }, null, { timeout: 15_000 });
      assert.deepEqual(errors, [], "Production JavaScript must initialize without uncaught errors");
      assert.equal(await page.getByText("Something went wrong", { exact: true }).count(), 0);
      console.log(`PASS: production guest page mounted without page errors at ${viewport.width}x${viewport.height}`);
      await page.goto(origin + "/nexus-explorer?view=finance", { waitUntil: "networkidle" });
      await page.getByTestId("public-finance-records").waitFor({ timeout: 15_000 });
      assert.equal(await page.getByText("Something went wrong", { exact: true }).count(), 0);
      assert.deepEqual(errors, [], "Generated financial hooks must share the emitted application's React dispatcher");
      console.log(`PASS: production public financial page mounted at ${viewport.width}x${viewport.height}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
