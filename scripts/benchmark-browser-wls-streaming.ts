/** Local synthetic native engines only. Never starts/imports the application. */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, firefox, webkit, type BrowserServer } from "playwright-core";
import { assertBrowserBenchmark, assertEngineInventory } from "./wls-streaming-browser-evidence";

/** Narrow local runner seam: fixtures may choose disposable output/input and observe stages.
 * No application imports, environment-controlled fault switches, or synthetic PASS reports.
 */
export async function runBrowserStreamingBenchmark({
  directory = "generated-artifacts/wls-streaming-browser-benchmark",
  args = process.argv.slice(2),
  entryPoint = "scripts/fixtures/wls-streaming-benchmark-browser.ts",
  deadlineMs = 120_000,
  onStage = (_stage: string, _detail: { pid?: number; origin?: string } = {}) => {},
}: {
  directory?: string;
  args?: string[];
  entryPoint?: string;
  deadlineMs?: number;
  onStage?: (stage: string, detail?: { pid?: number; origin?: string }) => void | Promise<void>;
} = {}) {
  await mkdir(directory, { recursive: true });
  // Latest admitted attempt owns result.json. Publish its RUNNING report before
  // validation/setup via an atomic pointer replacement, not a read/check/write.
  // Older attempts can finish only their own report, even across processes.
  // Retain attempt reports beside the pointer for diagnosis; all are local output.
  const attemptId = randomUUID();
  const attemptFile = `attempt-${attemptId}.json`;
  const report = async (value: object) => {
    const temporary = `${directory}/${attemptFile}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ ...value, attemptId }, null, 2) + "\n");
      await rename(temporary, `${directory}/${attemptFile}`);
    } finally { await rm(temporary, { force: true }); }
  };
  await report({ status: "RUNNING" });
  const pointer = `${directory}/.result-${attemptId}.tmp`;
  try {
    await symlink(attemptFile, pointer);
    await rename(pointer, `${directory}/result.json`);
  } finally { await rm(pointer, { force: true }); }
  let server: ReturnType<typeof createServer> | undefined;
  const results: any[] = [];
  let selected: string[] = [];
  try {
    await onStage("validate");
    assert.ok(Number.isSafeInteger(deadlineMs) && deadlineMs > 0, "Invalid engine deadline");
    const maximum = args.includes("--max");
    const preview = args.includes("--preview");
    selected = args.filter(arg => arg !== "--max" && arg !== "--preview");
    if (!selected.length) selected = ["chromium", "firefox", "webkit"];
    assert.ok(selected.length <= 3 && new Set(selected).size === selected.length &&
      selected.every(name => ["chromium", "firefox", "webkit"].includes(name)), "Invalid engine selection");
    const bytes = (maximum ? 8 : 4) * 1024 * 1024, rounds = maximum ? 5 : 3;
    const oracle = (length: number) => createHash("sha256")
      .update(Uint8Array.from({ length }, (_, i) => i % 251)).digest("hex");
    const expected = oracle(bytes);
    await onStage("bundle");
    const bundle = (await build({
      entryPoints: [entryPoint],
      bundle: true, write: false, format: "esm", platform: "browser",
      define: { BENCHMARK_ORACLES: JSON.stringify({ bytes, rounds, expected, warm: oracle(65536), probe: oracle(1048576) }) },
    })).outputFiles[0].text;
    const requests: string[] = [];
    server = createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`);
      res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      res.setHeader("Cache-Control", "no-store");
      if (req.method !== "GET") { res.writeHead(403).end(); return; }
      if (req.url === "/") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end('<!doctype html><html><head><title>Isolated streaming hash benchmark</title></head><body><h1>Isolated synthetic hash benchmark</h1><p>No application credentials, files or wallets. Timer-driven button checks are not physical input.</p><button>Responsiveness probe</button><pre><output>Running native safety checks and measurements…</output></pre><script type="module" src="/page.js"></script></body></html>');
      } else if (req.url === "/page.js") {
        res.setHeader("Content-Type", "text/javascript"); res.end(bundle);
      } else res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server!.listen(preview ? 5001 : 0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const env = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"]
      .filter(key => process.env[key]).map(key => [key, process.env[key]!]));
    let downloadedEnv = env;
    if (selected.some(name => name !== "chromium") && existsSync("/nix/store")) {
      const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json",
        "scripts/browser-host-libraries.nix"], { encoding: "utf8", timeout: 30_000 }));
      for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers]) assert.ok(existsSync(path), path);
      downloadedEnv = { ...env, LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
        EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers };
      process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
    }
    for (const name of selected) {
      console.log(`Starting native ${name} scheduling-inclusive benchmark`);
      const engine = ({ chromium, firefox, webkit })[name as "chromium" | "firefox" | "webkit"];
      await onStage("launch");
      const started = Date.now();
      // Launch has its own native timeout; the remaining budget covers ALL page
      // setup/evaluation, not just the final result promise.
      const native: BrowserServer = await engine.launchServer({ host: "127.0.0.1", timeout: deadlineMs,
        env: name === "chromium" ? env : downloadedEnv,
        ...(name === "chromium" ? { ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
          args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          (async () => {
            await onStage("launched", { pid: native.process().pid, origin });
            const browser = await engine.connect(native.wsEndpoint(), { timeout: deadlineMs });
            const version = browser.version();
            const context = await browser.newContext({ serviceWorkers: "block" });
            const unexpected: string[] = [], errors: string[] = [];
            await context.route("**/*", route => {
              if (![origin + "/", origin + "/page.js"].includes(route.request().url())) {
                unexpected.push(route.request().url()); return route.abort();
              }
              return route.continue();
            });
            const page = await context.newPage();
            page.on("pageerror", error => errors.push(error.message));
            await page.goto(origin);
            await onStage("page", { pid: native.process().pid, origin });
            await page.waitForFunction(() => "benchmarkResult" in window);
            const evidence = await page.evaluate(() => (window as any).benchmarkResult);
            assertBrowserBenchmark(evidence, bytes, rounds, expected);
            assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
            assert.equal(page.workers().length, 0); assert.equal(context.serviceWorkers().length, 0);
            results.push({ engine: name, version, ...evidence });
            await context.close();
          })(),
          new Promise<never>((_, reject) => {
            deadline = setTimeout(() => reject(new Error(`${name}: benchmark deadline exceeded`)),
              Math.max(1, deadlineMs - (Date.now() - started)));
          }),
        ]);
      } finally {
        clearTimeout(deadline);
        // A stopped/unresponsive native process must not hang teardown forever.
        let closing: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([native.close(), new Promise<never>((_, reject) => {
            closing = setTimeout(() => reject(new Error(`${name}: native close deadline exceeded`)), 1_000);
          })]);
        } finally {
          clearTimeout(closing);
          await native.kill();
        }
      }
      console.log(`${name}: PASS (digest, scheduling, cancellation, disposal and native negative controls)`);
    }
    assertEngineInventory(results, selected);
    assert.ok(requests.every(request => request === "GET /" || request === "GET /page.js"));
    await report({
      status: "PASS", requestedEngines: selected, fullMatrix: selected.length === 3, results,
    });
    if (preview) {
      console.log("Isolated fixture available for inspection on port 5001 for 60 seconds; extra visits are not benchmark evidence.");
      await new Promise(resolve => setTimeout(resolve, 60_000));
    }
  } catch (error) {
    await report({
      status: "FAIL", requestedEngines: selected, completedEngines: results.map(result => result.engine), error: String(error),
    });
    throw error;
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) =>
      server!.close(error => error ? reject(error) : resolve()));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBrowserStreamingBenchmark();
}
