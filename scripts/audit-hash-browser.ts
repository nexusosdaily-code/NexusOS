/** Three native engines, ephemeral loopback-only fixture. Never starts the application. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright-core";

const requested = process.argv.slice(2);
const selected = requested.length ? requested : ["chromium", "firefox", "webkit"];
assert.ok(selected.length <= 3 && new Set(selected).size === selected.length &&
  selected.every(name => ["chromium", "firefox", "webkit"].includes(name)), "Invalid browser selection");
const output = "generated-artifacts/hashing";
await mkdir(output, { recursive: true });
await writeFile(`${output}/browser.json`, JSON.stringify({ status: "RUNNING" }));
const bundle = async (entry: string) => (await build({
  entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "browser",
})).outputFiles[0].text;
const scripts = new Map([
  ["/page.js", await bundle("scripts/fixtures/hash-performance-browser.ts")],
  ["/hash-worker.js", await bundle("client/src/workers/p2p-hash.worker.ts")],
]);
const requests: string[] = [];
const server = createServer((req, res) => {
  requests.push(req.url!);
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'none'");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") { res.writeHead(403).end(); return; }
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><body><script type="module" src="/page.js"></script></body></html>'); return;
  }
  if (scripts.has(req.url!)) { res.setHeader("Content-Type", "text/javascript"); res.end(scripts.get(req.url!)); return; }
  res.writeHead(404).end();
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const env = Object.fromEntries(["HOME","PATH","TMPDIR","XDG_CACHE_HOME","LANG"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]!]));
  let downloadedEnv = env;
  if (existsSync("/nix/store")) {
    const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json",
      "scripts/browser-host-libraries.nix"], { encoding: "utf8", timeout: 30_000 }));
    for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers]) assert.ok(existsSync(path), path);
    downloadedEnv = { ...env, LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
      EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers };
    // Distro preflight does not understand Nix closures. All actual native
    // launches, workers and assertions remain mandatory; no skips/fallbacks.
    process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  }
  const engines = [];
  for (const engine of selected.map(name => ({chromium,firefox,webkit})[name as "chromium" | "firefox" | "webkit"])) {
  console.log(`Starting native ${engine.name()} hashing audit`);
  browser = await engine.launch({ env: engine === chromium ? env : downloadedEnv,
    ...(engine === chromium ? { executablePath: "/repl/tools/bin/chromium",
      args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
  const context = await browser.newContext({ serviceWorkers: "block" });
  const requestsBefore = requests.length;
  const unexpected: string[] = [], errors: string[] = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !["/", ...scripts.keys()].includes(url.pathname)) {
      unexpected.push(url.href); return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  const workerURLs: string[] = [];
  page.on("worker", worker => workerURLs.push(worker.url()));
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction("typeof window.hashProbe === 'function'");
  const results: unknown[] = [];
  for (const size of [0, 1024 * 1024, 4 * 1024 * 1024]) {
    const expected = createHash("sha256").update(Buffer.alloc(size, 0x5a)).digest("hex");
    for (let sample = 0; sample < 4; sample++) {
      for (const mode of sample % 2 ? ["worker", "blob-main", "blob-main-p2p", "main"] :
        ["main", "blob-main-p2p", "blob-main", "worker"]) {
        const result = await page.evaluate(({ mode, size }) =>
          (window as any).hashProbe(mode, size), { mode, size });
        assert.equal(result.digest, expected);
        if (sample) results.push({ mode, size, sample, ...result });
      }
    }
    console.log(`${engine.name()}: exact digests verified at ${size} bytes`);
  }
  // Wait for an actual native worker target before cancelling. A 1 ms timer can
  // terminate a worker before its target is observable, proving only dispatch.
  const nativeWorker = page.waitForEvent("worker", { timeout: 10_000 });
  const cancelled = page.evaluate(() => (window as any).cancelProbe());
  await nativeWorker;
  await page.evaluate(() => (window as any).cancelActiveHash());
  assert.equal(await cancelled, true);
  const recovery = await page.evaluate(() => (window as any).hashProbe("worker", 1));
  assert.equal(recovery.digest, createHash("sha256").update(Buffer.from([0x5a])).digest("hex"));
  assert.deepEqual(await page.evaluate(() => (window as any).workerProtocolProbe()),
    ["negative-size", "oversize", "chunk-before-start", "truncated", "transfer"]);
  const wlsBinary = await page.evaluate(() => (window as any).wlsBinaryProbe());
  for (const [index, bytes] of [Buffer.alloc(0), Buffer.from("abc"), Buffer.alloc(65537, 255)].entries()) {
    assert.equal(wlsBinary[index].digest, createHash("sha256").update(bytes).digest("hex"));
    assert.deepEqual(wlsBinary[index].trace, ["SHA256", "RETURN"]);
  }
  const merkle = await page.evaluate(() => (window as any).merkleProbe());
  await page.waitForFunction(() => true); // Yield a normal page task before checking native worker cleanup.
  for (let attempt = 0; attempt < 20 && page.workers().length; attempt++) await page.waitForTimeout(25);
  assert.equal(page.workers().length, 0, "Owned workers must terminate before context closes");
  assert.equal(workerURLs.length, 19);
  // Firefox reports a relative worker script URL; resolve it against the
  // fixture and also require the actual worker-script HTTP requests below.
  assert.ok(workerURLs.every(url => new URL(url, origin).href === `${origin}/hash-worker.js`),
    `${engine.name()} observed worker URLs: ${JSON.stringify(workerURLs)}`);
  assert.ok(requests.slice(requestsBefore).filter(url => url === "/hash-worker.js").length >= 18,
    "Every completed hash job must load the actual worker script");
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  const report = { status: "PASS", engine: engine.name(), results, merkle, wlsBinary,
    workerJobs: workerURLs.length, remainingWorkersBeforeContextClose: page.workers().length,
    limitations: "Synthetic desktop fixture, cold worker per job; first-task timer and max heartbeat gap, not whole UI rendering. Main CPU batch is not live chunk arrival. No phone, live transfer, privacy or network-throughput claim." };
  await writeFile(`${output}/${engine.name()}.json`, JSON.stringify(report, null, 2));
  engines.push(report);
  await context.close();
  await browser.close(); browser = undefined;
  console.log(`${engine.name()}: cancellation, transfer protocol and worker cleanup passed`);
  }
  assert.deepEqual(engines.map(result => result.engine), selected);
  await writeFile(`${output}/browser.json`, JSON.stringify({ status: "PASS", requestedEngines: selected, engines }, null, 2));
  console.log(JSON.stringify({ status: "PASS", engines: engines.map(({engine,workerJobs,remainingWorkersBeforeContextClose}) =>
    ({engine,workerJobs,remainingWorkersBeforeContextClose})) }, null, 2));
} catch (error) {
  await writeFile(`${output}/browser.json`, JSON.stringify({ status: "FAIL", error: String(error) }));
  throw error;
} finally {
  await browser?.close();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
