/**
 * Cold loads of the real production client with synthetic, anonymous public
 * API responses. Never starts the application or contacts providers/databases.
 * Run after npm run build. --serve keeps the fixture on port 5000 for inspection.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { browserContentSecurityPolicy } from "../server/browser-policy";

const root = path.resolve("dist/public");
const builtHtml = await readFile(path.join(root, "index.html"), "utf8");
// Controlled comparison of the previous redundant hint, without changing the
// built application or restoring broad UI vendors. Never used by --serve.
const legacyStylePreload = process.argv.includes("--legacy-style-preload");
assert.ok(!legacyStylePreload || !process.argv.includes("--serve"));
const cssHref = builtHtml.match(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+index-[^"]+\.css)"/)?.[1];
assert.ok(cssHref, "Expected the built entry stylesheet");
const html = Buffer.from(legacyStylePreload
  ? builtHtml.replace("</head>", `<link rel="preload" as="style" href="${cssHref}"></head>`)
  : builtHtml);
const compressed = new Map<string, Buffer>();
const apiPaths = new Set<string>();
const mime: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon",
};
const server = createServer(async (req, res) => {
  if (req.method !== "GET") { res.writeHead(403).end(); return; }
  try {
    const url = new URL(req.url!, "http://fixture");
    res.setHeader("Content-Security-Policy", browserContentSecurityPolicy(true));
    res.setHeader("Cache-Control", "no-store");
    if (url.pathname.startsWith("/api/")) {
      apiPaths.add(url.pathname);
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/api/auth/me") { res.writeHead(401).end('{"error":"Synthetic anonymous session"}'); return; }
      if (url.pathname === "/api/mirror/public-stats") {
        res.end(JSON.stringify({ total: 12, bands: { USER: { count: 12, pct: 100 } },
          avgNm: 520, dominantBand: "USER", dominantNm: 520, uniqueChannels: 2,
          recordingSince: "2026-10-28T00:00:00Z" })); return;
      }
      if (url.pathname === "/api/mirror/transmissions") { res.end('{"records":[]}'); return; }
      res.writeHead(501).end('{"error":"No real API is available in this fixture"}'); return;
    }
    const file = path.resolve(root, url.pathname === "/" ? "./index.html" : "." + decodeURIComponent(url.pathname));
    assert.ok(file.startsWith(root + path.sep));
    const extension = path.extname(file);
    const body = extension ? await readFile(file) : html;
    res.setHeader("Content-Type", mime[extension] ?? (extension ? "application/octet-stream" : "text/html"));
    if (req.headers["accept-encoding"]?.includes("gzip")) {
      if (!compressed.has(file)) compressed.set(file, gzipSync(body));
      res.setHeader("Content-Encoding", "gzip");
      res.end(compressed.get(file));
    } else res.end(body);
  } catch { res.writeHead(404).end(); }
});
const serve = process.argv.includes("--serve");
await new Promise<void>(resolve => server.listen(serve ? 5000 : 0, "0.0.0.0", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
process.once("SIGTERM", () => server.close(() => process.exit(0)));

if (serve) {
  console.log(`Synthetic public production-client fixture on ${origin}/spectral-mirror`);
} else {
  const browser = await chromium.launch({ executablePath: "/repl/tools/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const results = [];
  try {
    for (const mobile of [false, true]) for (let sample = 0; sample < 3; sample++) {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        serviceWorkers: "block",
      });
      const errors: string[] = [];
      const mutations: string[] = [];
      await context.route("**/*", route => {
        const request = route.request();
        if (request.method() !== "GET") { mutations.push(request.method()); return route.abort(); }
        if (new URL(request.url()).origin !== origin) return route.abort();
        return route.continue();
      });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => {
        const w = window as typeof window & { measuredLongTasks: number[] };
        w.measuredLongTasks = [];
        new PerformanceObserver(list => {
          for (const task of list.getEntries()) w.measuredLongTasks.push(task.duration);
        }).observe({ type: "longtask", buffered: true });
      });
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: mobile ? 4 : 1 });
      if (mobile) await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 100, downloadThroughput: 200000, uploadThroughput: 93750,
      });
      await page.goto(origin + "/spectral-mirror", { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Spectral Mirror", exact: true }).waitFor({ timeout: 60000 });
      await page.getByText("Records archived", { exact: true }).waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const measurement = await page.evaluate(() => {
        const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
        return resources.filter(item => new URL(item.name).pathname.endsWith(".css"))
          .map(item => ({ path: new URL(item.name).pathname,
            transferredBytes: item.transferSize, decodedBytes: item.decodedBodySize }));
      });
      if (!legacyStylePreload) {
        assert.equal(measurement.filter(item => /\/index-[^/]+\.css$/.test(item.path)).length, 1,
          "The entry stylesheet must download once, not again through a mismatched preload");
      }
      const loadedPaths = await page.evaluate(() => performance.getEntriesByType("resource")
        .map(item => new URL(item.name).pathname));
      assert.ok(!loadedPaths.some(item => /vendor-radix-react-(select|menu|slider|navigation-menu|accordion)-/.test(item)),
        "Unrelated large Radix controls must stay out of the public mirror load");
      results.push({ profile: mobile ? "synthetic 4x main-thread / 1.6-Mbit/s / 100-ms latency" : "local unthrottled",
        cssResources: measurement,
        sample, ...await page.evaluate(() => {
          const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
          const tasks = (window as typeof window & { measuredLongTasks: number[] }).measuredLongTasks;
          const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime;
          return {
            readyObservedMs: performance.now(), firstContentfulPaintMs: fcp ?? null,
            transferredResourceBytes: resources.reduce((sum, item) => sum + item.transferSize, 0),
            decodedJSBytes: resources.filter(item => new URL(item.name).pathname.endsWith(".js"))
              .reduce((sum, item) => sum + item.decodedBodySize, 0),
            resourceCount: resources.length, totalLongTaskMs: tasks.reduce((a, b) => a + b, 0),
            longestTaskMs: Math.max(0, ...tasks),
          };
        }) });
      assert.deepEqual(errors, []);
      assert.deepEqual(mutations, []);
      await context.close();
    }
    assert.deepEqual([...apiPaths].sort(),
      ["/api/auth/me", "/api/mirror/public-stats", "/api/mirror/transmissions"].sort());
    console.log(JSON.stringify({
      scope: "real built public client; synthetic anonymous APIs; cold browser cache; gzip; off-origin assets blocked",
      legacyStylePreload,
      limitations: "not physical phones, production server/API/CDN latency or LCP; compare timings cautiously under shared-host contention",
      results,
    }, null, 2));
  } finally {
    await browser.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}
