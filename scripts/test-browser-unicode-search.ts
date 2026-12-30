/**
 * Production-bundled synthetic fixture, real production CSP, no app startup.
 * Run: node_modules/.bin/tsx scripts/test-browser-unicode-search.ts
 * --baseline measures the synchronous catalogue only; --serve keeps fixture up.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";
import { browserContentSecurityPolicy } from "../server/browser-policy";

const root = process.cwd();
const outDir = path.join(root, "generated-artifacts/unicode-search");
await build({
  configFile: false, root: path.join(root, "tests/browser/unicode-search"),
  plugins: [tailwindcss()],
  css: { postcss: { plugins: [] } },
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@shared": path.join(root, "shared"), "@": path.join(root, "client/src") } },
  build: { outDir, emptyOutDir: true },
});
const policy = browserContentSecurityPolicy(true);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url!, "http://fixture");
    if (url.pathname === "/favicon.ico") { res.writeHead(204).end(); return; }
    const file = path.resolve(outDir, `.${url.pathname === "/" ? "/index.html" : url.pathname}`);
    assert.ok(file.startsWith(outDir + path.sep));
    res.setHeader("Content-Security-Policy", policy);
    res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" :
      file.endsWith(".css") ? "text/css" : "text/html");
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
const port = process.argv.includes("--serve") ? 5000 : 5173;
await new Promise<void>(resolve => server.listen(port, "0.0.0.0", resolve));
if (process.argv.includes("--serve")) {
  console.log(`Synthetic Unicode fixture listening on ${port}`);
} else {
  const browser = await chromium.launch({
    ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    const forbidden: string[] = [], errors: string[] = [];
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://127.0.0.1:5173" || url.pathname.startsWith("/api")) {
        forbidden.push(url.href);
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("http://127.0.0.1:5173");
    await page.getByRole("button", { name: "Search names", exact: true }).waitFor();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const measurements = [];
    for (const rate of process.argv.includes("--checks-only") ? [] : [1, 4]) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      const result = await page.evaluate(async () => {
        const names = (window as any).fixtureNames;
        const samples: number[] = [], gaps: number[] = [];
        for (let i = 0; i < 39; i++) {
          const start = performance.now();
          // A queued main-thread task cannot run until synchronous search yields.
          const tick = new Promise<number>(resolve => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
              channel.port1.close(); channel.port2.close();
              resolve(performance.now() - start);
            };
            channel.port2.postMessage(null);
          });
          const cpuStart = performance.now();
          const page = names.searchUnicodeNames("CUNEIFORM", (i % 2) * 64);
          const cpu = performance.now() - cpuStart;
          if (page.total < 64 || page.points.length !== 64) throw Error("Invalid baseline");
          const gap = await tick;
          if (i >= 8) { samples.push(cpu); gaps.push(gap); }
        }
        const summarize = (values: number[]) => {
          values.sort((a, b) => a - b);
          return { median: +values[15].toFixed(3), p95: +values[29].toFixed(3) };
        };
        return { synchronousMs: summarize(samples), queuedTaskDelayMs: summarize(gaps) };
      });
      measurements.push({ cpuThrottle: rate, ...result });
      if (!process.argv.includes("--baseline")) {
        for (const mode of ["cold", "cached"] as const) {
          const before = await cdp.send("Performance.getMetrics");
          const workerResult = await page.evaluate(async mode => {
            const w = window as any;
            let client = w.fixtureCreateSearchClient();
            const dispatch: number[] = [], roundtrip: number[] = [], gaps: number[] = [];
            try {
              for (let i = 0; i < 39; i++) {
                if (mode === "cold") { client.dispose(); client = w.fixtureCreateSearchClient(); }
                const start = performance.now();
                const tick = new Promise<number>(resolve => {
                  const channel = new MessageChannel();
                  channel.port1.onmessage = () => {
                    channel.port1.close(); channel.port2.close();
                    resolve(performance.now() - start);
                  };
                  channel.port2.postMessage(null);
                });
                const dispatchStart = performance.now();
                const pending = client.search("CUNEIFORM", (i % 2) * 64);
                const dispatchMs = performance.now() - dispatchStart;
                const [page, gap] = await Promise.all([pending, tick]);
                const elapsed = performance.now() - start;
                if (page.total < 64 || page.points.length !== 64) throw Error("Invalid worker page");
                if (i >= 8) { dispatch.push(dispatchMs); roundtrip.push(elapsed); gaps.push(gap); }
              }
              const summarize = (values: number[]) => {
                values.sort((a, b) => a - b);
                return { median: +values[15].toFixed(3), p95: +values[29].toFixed(3) };
              };
              return { dispatchMs: summarize(dispatch), roundtripMs: summarize(roundtrip), queuedTaskDelayMs: summarize(gaps) };
            } finally { client.dispose(); }
          }, mode);
          const after = await cdp.send("Performance.getMetrics");
          const taskDuration = (metrics: typeof before) => metrics.metrics.find(metric => metric.name === "TaskDuration")!.value;
          measurements.push({
            cpuThrottle: rate, mode, ...workerResult,
            // Includes runner/task/response overhead and eight warmups; not just dispatch.
            mainThreadTaskMsPerOperation: +((taskDuration(after) - taskDuration(before)) * 1000 / 39).toFixed(3),
          });
        }
      }
    }
    console.log(JSON.stringify({ browser: await browser.version(), measurements }, null, 2));
    if (!process.argv.includes("--baseline")) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      const input = page.getByLabel("Search official character names or aliases");
      const searchButton = page.getByRole("button", { name: "Search names", exact: true });
      const results = page.getByTestId("unicode-name-results");
      const waitResult = () => page.getByText("Searching official names…", { exact: true }).waitFor({ state: "hidden" });
      const submit = async (query: string) => {
        await input.fill(query);
        await searchButton.click();
        await waitResult();
        assert.equal(await page.getByRole("alert").count(), 0);
      };
      await input.fill("CJK");
      assert.equal(await results.count(), 0, "Typing must not submit a search");
      await submit("CJK UNIFIED IDEOGRAPH");
      assert.equal(await results.getByRole("button").count(), 64);
      assert.match(await results.getByRole("button").first().innerText(), /U\+3400/);
      await page.getByRole("button", { name: "Next name results" }).click();
      await waitResult();
      assert.match(await results.getByRole("button").first().innerText(), /U\+3440/);
      await page.getByRole("button", { name: "Previous name results" }).click();
      await waitResult();
      assert.match(await results.getByRole("button").first().innerText(), /U\+3400/);
      for (const query of ["line feed", "EGYPTIAN HIEROGLYPH A001", "hangul syllable hih",
        "PRESENTATION FORM FOR VERTICAL RIGHT WHITE LENTICULAR BRACKET", "𓀀", "e\u0301", "not a name", " "]) {
        await submit(query);
        const expected = await page.evaluate(query => (window as any).fixtureNames.searchUnicodeNames(query), query);
        assert.equal(await results.getByRole("button").count(), expected.points.length);
        const labels = await results.getByRole("button").allTextContents();
        expected.points.forEach((point: number, i: number) =>
          assert.ok(labels[i].includes(`U+${point.toString(16).toUpperCase().padStart(4, "0")}`)));
        if (query.trim()) {
          assert.ok((await page.locator('p[role="status"]').innerText()).includes(expected.total.toLocaleString("en-US")));
        }
        assert.equal(await page.getByRole("button", { name: "Previous name results" }).isDisabled(), true);
      }
      await submit("EGYPTIAN HIEROGLYPH A001");
      await results.getByRole("button").click();
      assert.equal(await page.locator("#selected").innerText(), "U+13000");
      // Same ordinary DOM event path, in one task: cancel before worker replies.
      await input.fill("CUNEIFORM");
      await page.evaluate(() => (window as any).fixtureSubmitAndCancel());
      await page.waitForTimeout(100);
      assert.equal(await results.count(), 0, "Cancelled results must not reappear");
      await submit("SNOWMAN");
      assert.equal(await page.getByRole("alert").count(), 0);
      assert.equal(await page.evaluate(() => (window as any).fixtureEvalBlocked), true, "Production CSP must still block dynamic code");
      assert.equal(await page.evaluate(() => (window as any).fixtureWorkerEvalBlocked), true, "Worker CSP must still block dynamic code");
      assert.ok(await page.evaluate(() => performance.getEntriesByType("resource")
        .some(entry => entry.name.includes("unicode-name-search.worker") && !entry.name.startsWith("blob:"))),
      "Worker must load as a bundled same-origin file under production CSP");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390), "Narrow viewport must not overflow");
      assert.equal(await searchButton.evaluate(button => getComputedStyle(button).minHeight), "40px",
        "Fixture must include the component's real Tailwind utilities");
      // A genuine worker load failure must be explicit, never a main-thread scan.
      await page.reload();
      await input.waitFor();
      await context.route("**/*unicode-name-search.worker*.js", route => route.abort());
      await input.fill("SNOWMAN");
      await searchButton.click();
      await page.getByRole("alert").waitFor();
      assert.equal(await results.getByRole("button").count(), 0);
      await context.unroute("**/*unicode-name-search.worker*.js");
      await page.getByRole("button", { name: "Retry name search" }).click();
      await waitResult();
      assert.ok(await results.getByRole("button").count() > 0);
      if (!process.argv.includes("--checks-only")) {
        const summarize = (values: number[]) => {
          values.sort((a, b) => a - b);
          return { median: +values[15].toFixed(3), p95: +values[29].toFixed(3) };
        };
        // Whole UI path, including native click, React result inspection/render
        // and Playwright overhead. Separate from the computation-only samples.
        const uiMeasurements = [];
        for (const rate of [1, 4]) {
          await cdp.send("Emulation.setCPUThrottlingRate", { rate });
          await submit("CUNEIFORM");
          const elapsed: number[] = [], tasks: number[] = [];
          for (let i = 0; i < 39; i++) {
            const before = await cdp.send("Performance.getMetrics");
            const start = performance.now();
            await page.getByRole("button", { name: i % 2 ? "Previous name results" : "Next name results" }).click();
            await waitResult();
            const duration = performance.now() - start;
            const after = await cdp.send("Performance.getMetrics");
            const taskDuration = (metrics: typeof before) => metrics.metrics.find(metric => metric.name === "TaskDuration")!.value;
            if (i >= 8) {
              elapsed.push(duration);
              tasks.push((taskDuration(after) - taskDuration(before)) * 1000);
            }
          }
          uiMeasurements.push({ cpuThrottle: rate, cachedPageUIElapsedMs: summarize(elapsed), mainThreadTaskMs: summarize(tasks) });
        }
        console.log(JSON.stringify({ uiMeasurements }, null, 2));
      }
      console.log("Browser search, paging, Unicode and production CSP checks passed; no physical-device claim.");
    }
    assert.deepEqual(forbidden, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
}
