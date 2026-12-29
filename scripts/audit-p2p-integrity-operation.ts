/**
 * Real worker assets and local DTLS channels. No app, accounts or external ICE.
 * --mixed --max: independent Chromium→Firefox and Firefox→Chromium at 256 MiB.
 * --engine=<name>: retained same-engine cases and negative controls only.
 * No selection flag: require both mixed directions AND every same-engine suite.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, writeFile, open } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { build } from "vite";
import { chromium, firefox, webkit } from "playwright-core";
import { auditMixedP2P } from "./p2p-integrity-mixed-browser";

const max = process.argv.includes("--max");
const mixedOnly = process.argv.includes("--mixed");
const requestedEngine = process.argv.slice(2).filter(arg => arg.startsWith("--engine="));
assert.ok(!(mixedOnly && requestedEngine.length) && requestedEngine.length <= 1 && process.argv.slice(2).every(arg =>
  arg === "--max" || arg === "--mixed" || /^--engine=(chromium|firefox|webkit)$/.test(arg)));
const selected = mixedOnly ? [] : requestedEngine.length ? [requestedEngine[0].slice(9)] : ["chromium", "firefox", "webkit"];
await mkdir("generated-artifacts/p2p-integrity", { recursive: true });
const attempt = await mkdtemp(resolve("generated-artifacts/p2p-integrity/attempt-"));
const reportPath = resolve(attempt, "report.json");
await writeFile(reportPath, JSON.stringify({ status: "RUNNING" }));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let server: ReturnType<typeof createServer> | undefined;
const results: Record<string, any>[] = [];
const mixedResults: Record<string, any>[] = [];
let mixedFailure: unknown;
let currentEngine = "", currentCase = "";
async function cleanup() {
  const closingBrowser = browser, closingServer = server; browser = undefined; server = undefined;
  const jobs: Promise<unknown>[] = [];
  if (closingBrowser) jobs.push(closingBrowser.close());
  if (closingServer) jobs.push(new Promise<void>((resolve, reject) => {
    closingServer.closeAllConnections();
    closingServer.close(error => error ? reject(error) : resolve());
  }));
  const failed = (await Promise.allSettled(jobs)).filter((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failed.length) throw new AggregateError(failed.map(result => result.reason), "Native audit cleanup failed");
}
try {
  const out = resolve(attempt, "site");
  // Use a real selected file for the maximum case, as the application does.
  // A synthetic source Blob plus a received Blob in one browser can exhaust
  // that browser's Blob backing store before the independent download read.
  let maximumSource: string | undefined;
  if (max || !requestedEngine.length) {
    maximumSource = resolve(attempt, "synthetic-256MiB.bin");
    const file = await open(maximumSource, "wx");
    try {
      const part = Buffer.alloc(65536, 0x5a);
      const size = max ? 268435456 : 8388609;
      for (let written = 0; written < size; written += part.length) await file.writeFile(part.subarray(0, Math.min(part.length, size - written)));
    } finally { await file.close(); }
  }
  await build({ configFile: false, publicDir: false, logLevel: "warn",
    resolve: { alias: { "@shared": resolve("shared"), "@": resolve("client/src") } },
    build: { outDir: out, minify: false, target: "es2022",
      rollupOptions: { input: resolve("scripts/fixtures/p2p-integrity-operation-browser.ts"),
        output: { entryFileNames: "page.js" } } } });
  const assets = new Map<string, Buffer>();
  function collect(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else assets.set("/" + relative(out, full).split("\\").join("/"), readFileSync(full));
    }
  }
  collect(out);
  const workerPaths = [...assets.keys()].filter(path => /p2p-integrity\.worker-.*\.js$/.test(path));
  assert.equal(workerPaths.length, 1, "Vite must emit the actual worker-aware asset");
  const httpRequests: string[] = [];
  server = createServer((req, res) => {
    httpRequests.push(req.url!);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'none'");
    if (req.method !== "GET") { res.writeHead(403).end(); return; }
    if (req.url === "/") { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><input id="native-source" type="file"><script type="module" src="/page.js"></script>'); return; }
    const data = assets.get(req.url!);
    if (!data) { res.writeHead(404).end(); return; }
    res.setHeader("Content-Type", "text/javascript"); res.end(data);
  });
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const env = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]!]));
  let downloadedEnv = env;
  if (existsSync("/nix/store")) {
    const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"],
      { encoding: "utf8", timeout: 30_000 }));
    for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers,
      ...host.gstreamerPlugins.split(":"), host.gstreamerScanner]) assert.ok(existsSync(path), `Missing native prerequisite: ${path}`);
    downloadedEnv = { ...env, LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
      EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers,
      GST_PLUGIN_SYSTEM_PATH_1_0: host.gstreamerPlugins, GST_PLUGIN_SCANNER: host.gstreamerScanner,
      GST_REGISTRY_1_0: resolve(attempt, "gst-registry.bin") };
    process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  }
  function digest(size: number) {
    const hash = createHash("sha256"), part = Buffer.alloc(65536, 0x5a);
    for (let offset = 0; offset < size; offset += part.length) hash.update(part.subarray(0, Math.min(part.length, size - offset)));
    return hash.digest("hex");
  }
  function root(size: number) {
    const part = Buffer.alloc(65536, 0x5a);
    let level = Array.from({ length: Math.max(1, Math.ceil(size / part.length)) }, (_, index) =>
      createHash("sha256").update(Buffer.from([0]))
        .update(part.subarray(0, Math.min(part.length, size - index * part.length))).digest());
    while (level.length > 1) {
      const next: Buffer[] = [];
      for (let i = 0; i < level.length; i += 2) next.push(createHash("sha256").update(Buffer.from([1]))
        .update(level[i]).update(level[i + 1] ?? level[i]).digest());
      level = next;
    }
    return level[0].toString("hex");
  }
  if (!requestedEngine.length) {
    currentEngine = "chromium↔firefox"; currentCase = "independent browser processes";
    const size = max ? 268435456 : 8388609;
    try {
      await auditMixedP2P({ origin, assets: new Set(assets.keys()), workerPath: workerPaths[0],
        source: maximumSource!, size, digest: digest(size), env, downloadedEnv, results: mixedResults });
    } catch (error) {
      mixedFailure = error; // Never skip the existing negative controls after a mixed failure.
    }
  }
  for (const engine of selected.map(name => ({ chromium, firefox, webkit })[name as "chromium" | "firefox" | "webkit"])) {
    currentEngine = engine.name(); currentCase = "native RTC baseline";
    console.log(`Native P2P integrity: ${engine.name()}`);
    browser = await engine.launch({ env: engine === chromium ? env : downloadedEnv,
      ...(engine === chromium ? { executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage(), active = new Set<unknown>(), urls: string[] = [], errors: string[] = [], unexpected: string[] = [];
    page.setDefaultTimeout(200_000);
    page.on("worker", worker => { active.add(worker); urls.push(worker.url()); worker.on("close", () => active.delete(worker)); });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.text().startsWith("p2p-native-diagnostic")) console.log(message.text()); });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || !(url.pathname === "/" || assets.has(url.pathname))) {
        unexpected.push(url.href); return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin);
    await page.waitForFunction("typeof window.p2pIntegrityProbe === 'function'");
    assert.equal((await page.evaluate<{ passed: boolean }>("window.p2pNativeBaseline()")).passed, true);
    const cases: any[] = [];
    for (const [size, mode] of [
      [0, "new"], [1, "new"], [65537, "new"], [1048576, "new"], [8388608, "new"],
      [8388609, "new"], [65537, "legacy-sender"], [65537, "legacy-receiver"],
      ...(max ? [[268435456, "new"]] : []),
    ] as [number, string][]) {
      currentCase = `${size} ${mode}`;
      if (size === 268435456) await page.locator("#native-source").setInputFiles(maximumSource!);
      const result = await page.evaluate<Record<string, any>>(`window.p2pIntegrityProbe(${size},${JSON.stringify(mode)})`);
      assert.equal(result.size, size); assert.equal(result.digest, digest(size));
      assert.equal(result.reads, Math.ceil(size / 65536), "Exactly one bounded source-reading pass");
      const merkle = mode === "new" && size <= 8388608;
      assert.equal(result.sentMode, merkle ? "SHA-256 + Merkle" : "SHA-256");
      if (merkle) { assert.equal(result.merkle.root, root(size)); assert.ok(result.proofs >= 1); }
      else assert.equal(result.merkle, null);
      cases.push({ size, mode, ...result });
      console.log(`${engine.name()}: ${size} ${mode} passed`);
    }
    currentCase = "corrupt root, cancellation and independent recovery";
    const corrupt = await page.evaluate<Record<string, any>>("window.p2pIntegrityProbe(65537,'corrupt-root')");
    assert.equal(corrupt.rejected, true);
    assert.equal(corrupt.corrupted, true);
    const cancelled = await page.evaluate<Record<string, any>>("window.p2pIntegrityProbe(8388608,'cancel')");
    assert.equal(cancelled.cancelled, true);
    assert.ok(cancelled.reads >= 1, "Cancellation must reach an actual input chunk");
    const recovery = await page.evaluate<Record<string, any>>("window.p2pIntegrityProbe(1,'new')");
    assert.equal(recovery.digest, digest(1));
    const independent = await page.evaluate<Record<string, any>[]>("Promise.all([window.p2pIntegrityProbe(8388608,'cancel'), window.p2pIntegrityProbe(1048576,'new')])");
    assert.equal(independent[0].cancelled, true); assert.ok(independent[0].reads >= 1);
    assert.equal(independent[1].digest, digest(1048576)); assert.equal(independent[1].merkle.root, root(1048576));
    assert.equal(independent[1].reads, 16);
    for (let tries = 0; active.size && tries < 100; tries++) await page.waitForTimeout(50);
    assert.equal(active.size, 0, "Workers must close before context shutdown");
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
    assert.ok(urls.length >= cases.length + 5);
    assert.ok(urls.every(url => new URL(url, origin).pathname === workerPaths[0]));
    assert.ok(httpRequests.some(url => url === workerPaths[0]), "Actual emitted worker must be requested");
    results.push({ engine: engine.name(), version: browser.version(), cases, corrupt, cancelled, recovery, independent,
      workers: urls.length, remainingWorkers: active.size });
    await context.close(); await browser.close(); browser = undefined;
  }
  assert.deepEqual(results.map(result => result.engine), selected);
  if (mixedFailure) throw mixedFailure;
  await cleanup();
  await writeFile(reportPath, JSON.stringify({ status: "PASS", max, requestedEngines: selected, mixedResults, results }, null, 2));
  console.log(`PASS: ${[...selected, ...mixedResults.map(result => result.direction)].join(", ")} native P2P integrity. Report: ${reportPath}`);
} catch (error) {
  let failure = error;
  try { await cleanup(); } catch (cleanupError) { failure = new AggregateError([error, cleanupError], "Audit and cleanup failed"); }
  try { await writeFile(reportPath, JSON.stringify({ status: "FAIL", max, requestedEngines: selected,
    currentEngine, currentCase, mixedResults, results, error: String(failure) }, null, 2)); }
  catch (reportError) { throw new AggregateError([failure, reportError], "Audit failed and FAIL evidence could not be stored"); }
  throw failure;
}
