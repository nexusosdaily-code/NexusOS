import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { chromium, firefox, webkit } from "playwright-core";
import { runExactConformance, benchmarkExactConformance } from "./wls-fin-exact-browser-fixtures";
import { invalidUnits, operandPositionBases, resultSlotPrograms } from "./wls-fin-exact-fixtures";

export const exactEngines = ["chromium", "firefox", "webkit"] as const;
type Engine = typeof exactEngines[number];
type IO = { violations: string[]; forbidden: string[]; arrivals: string[]; errors: string[] };
export function assertExactIO(io: IO) {
  for (const key of ["violations", "forbidden", "arrivals", "errors"] as const)
    assert.deepEqual(io[key], [], `Nonempty ${key}: arithmetic parity alone is not conformance`);
}
export function assertExactMatrix(requested: string[], completed: { engine: string; version: string; verdict: string }[]) {
  assert.deepEqual(requested, [...exactEngines], "Full conformance requires all three engines in order");
  assert.deepEqual(completed.map(result => result.engine), requested, "Missing or out-of-order engines");
  for (const result of completed) {
    assert.equal(result.verdict, "PASS");
    assert.ok(result.version.trim(), "Actual browser version required");
  }
}

// Test-only narrow environment. Neither application secrets nor provider/DB
// settings are inherited by native browser processes.
function browserEnvironment(engine: Engine, libs?: Record<string, string>) {
  const env: Record<string, string> = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH",
    "FONTCONFIG_FILE", "FONTCONFIG_PATH"]) if (process.env[key]) env[key] = process.env[key]!;
  if (engine !== "chromium" && libs) Object.assign(env, {
    LD_LIBRARY_PATH: libs.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1", EGL_PLATFORM: "surfaceless",
    __EGL_VENDOR_LIBRARY_FILENAMES: libs.eglVendor, LIBGL_DRIVERS_PATH: libs.drivers,
  });
  if (engine === "firefox") env.MOZ_DISABLE_CONTENT_SANDBOX = "1";
  return env;
}

// Aggregate RSS for the owned native browser root and its PPID descendants.
// It double-counts shared pages and misses between-sample peaks; not JS heap.
function sampleBrowserRSS(root: number) {
  const processes: { pid: number; parent: number; rss: number }[] = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const status = readFileSync(`/proc/${name}/status`, "utf8");
      processes.push({ pid: +name, parent: +(status.match(/^PPid:\s+(\d+)/m)?.[1] ?? -1),
        rss: +(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0) * 1024 });
    } catch { /* process exited during sample */ }
  }
  const owned = new Set([root]);
  let previous = -1;
  while (previous !== owned.size) {
    previous = owned.size;
    for (const process of processes) if (owned.has(process.parent)) owned.add(process.pid);
  }
  const selected = processes.filter(process => owned.has(process.pid));
  assert.ok(selected.some(process => process.pid === root), "Browser RSS root disappeared");
  const bytes = selected.reduce((sum, process) => sum + process.rss, 0);
  assert.ok(bytes > 0, "Native RSS evidence unavailable");
  return { bytes, processes: selected.length };
}

async function fixtureAssets() {
  const root = path.resolve("tests/browser/fin-exact");
  const approvedShared = new Set(["transaction-integration.ts", "wls-fin-exact.ts", "internal-finance.ts",
    "adapter-finance.ts", "wls-portable-proof.ts", "wls-build-contract.ts", "vm-security.ts"]);
  const modules: string[] = [];
  const bundle = await build({
    configFile: false, envFile: false, root, css: { postcss: { plugins: [] } }, logLevel: "warn",
    plugins: [{
      name: "capability-free-import-boundary",
      moduleParsed(info) {
        const id = info.id.replaceAll("\\", "/");
        // Exact trusted source allowlist, not merely "anything under shared".
        const relative = path.relative(process.cwd(), id);
        assert.ok(id === "\0vite/modulepreload-polyfill.js" || ["index.html", "main.ts", "parser-policy.ts"].some(file => id === path.join(root, file)) ||
          /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?zod\//.test(id) ||
          ["scripts/wls-fin-exact-browser-fixtures.ts", "scripts/wls-fin-exact-fixtures.ts"].includes(relative) ||
          (path.dirname(relative) === "shared" && approvedShared.has(path.basename(relative))),
        `Unapproved browser dependency: ${relative}`);
        modules.push(relative);
      },
    }],
    build: { write: false, minify: false, target: "es2022" },
  });
  assert.ok(!Array.isArray(bundle) && "output" in bundle);
  assert.ok(modules.includes("shared/transaction-integration.ts"), "Real integration boundary must be bundled");
  return { modules, assets: new Map(bundle.output.map(asset => [
    `/${asset.fileName}`, asset.type === "asset"
      ? (typeof asset.source === "string" ? asset.source : Buffer.from(asset.source)) : asset.code,
  ])) };
}

export async function runExactBrowsers(requested: string[] = [...exactEngines]) {
  const directory = path.resolve("generated-artifacts/browser-wls-fin-exact");
  mkdirSync(directory, { recursive: true });
  const save = (name: string, data: unknown) =>
    writeFileSync(path.join(directory, `${name}.json`), JSON.stringify(data, null, 2) + "\n");
  const completed: { engine: string; version: string; verdict: string }[] = [];
  const started = new Date().toISOString();
  save("summary", { verdict: "RUNNING", started, requested, completed });
  const arrivals: string[] = [];
  const server = createServer((req, res) => { arrivals.push(req.url ?? ""); res.writeHead(403).end(); });
  server.on("upgrade", (req, socket) => { arrivals.push(req.url ?? ""); socket.destroy(); });
  try {
    assert.deepEqual(requested, [...exactEngines], "Full conformance requires all three engines in order");
    const baseline = runExactConformance();
    const { assets, modules } = await fixtureAssets();
    // Only setup reads the host's pinned Nix configuration. It is NOT forwarded
    // to browser children. No application config, env file or workflow is loaded.
    const libs: Record<string, string> | undefined = existsSync("/nix/store")
      ? JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"],
        { encoding: "utf8", timeout: 30000 })) : undefined;
    if (libs) {
      for (const entry of libs.libraryPath.split(":")) assert.ok(existsSync(entry), `Missing host library ${entry}`);
      // Playwright's cache-based validation does not understand Nix. Real page
      // execution and every assertion below remain mandatory, never skipped.
      process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
    }
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    for (const engine of requested as Engine[]) {
      const browserType = { chromium, firefox, webkit }[engine];
      // launchServer exposes the owned PID for native process evidence. Its
      // loopback automation transport is harness I/O, never page/provider I/O.
      const launched = await browserType.launchServer({
        env: browserEnvironment(engine, libs), timeout: 30000,
        ...(engine === "chromium" ? {
          ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
        } : {}),
      });
      try {
        const browser = await browserType.connect(launched.wsEndpoint());
        const context = await browser.newContext({ serviceWorkers: "block" });
        const forbidden: string[] = [], errors: string[] = [];
        context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
        let probeRoute = false;
        await context.route("**/*", route => {
          const url = new URL(route.request().url()), key = url.pathname === "/" ? "/index.html" : url.pathname;
          if (url.origin !== origin || url.search || !assets.has(key) || route.request().method() !== "GET") {
            forbidden.push(url.href);
            return route.abort();
          }
          return route.fulfill({
            body: assets.get(key), contentType: key.endsWith(".html") ? "text/html" : "application/javascript",
            headers: { "Content-Security-Policy": `default-src 'none'; script-src 'self'; connect-src ${probeRoute ? "'self'" : "'none'"}; worker-src 'none'; base-uri 'none'; img-src data:` },
          });
        });
        await context.routeWebSocket("**/*", socket => { forbidden.push(socket.url()); socket.close(); });
        const page = await context.newPage();
        page.setDefaultTimeout(20000);
        await page.goto(origin);
        await page.locator("#run").click();
        await page.waitForFunction(() => document.querySelector("#status")?.textContent !== "ready");
        assert.equal(await page.locator("#status").textContent(), "complete");
        const report = await page.evaluate("globalThis.finExactReport");
        assert.deepEqual(report, baseline, `${engine}: handwritten corpus / Node parity`);
        const schemaRejections = (report as typeof baseline).rejections.filter(rejection => rejection.name.startsWith("schema ")).length;
        assert.equal(schemaRejections, invalidUnits.length *
          operandPositionBases.reduce((sum, [, , positions]) => sum + positions.length, 0),
        `${engine}: every operand position must be schema-rejected natively`);
        const resultSlotRejections = (report as typeof baseline).rejections.filter(rejection => rejection.name.startsWith("result-slot ")).length;
        assert.equal(resultSlotRejections, invalidUnits.length *
          resultSlotPrograms.reduce((sum, [, , answers]) => sum + answers.length, 0),
        `${engine}: every expected-result slot must be schema-rejected natively`);
        const instructionKeyRejections = (report as typeof baseline).rejections.filter(rejection => rejection.name.startsWith("instruction-key ")).length;
        assert.equal(instructionKeyRejections,
          resultSlotPrograms.reduce((sum, [, instructions]) => sum + instructions.length, 0),
        `${engine}: a stray key on every instruction index must be schema-rejected natively`);
        const instructionShapeRejections = (report as typeof baseline).rejections.filter(rejection => rejection.name.startsWith("instruction-shape ")).length;
        assert.equal(instructionShapeRejections,
          3 * resultSlotPrograms.reduce((sum, [, instructions]) => sum + instructions.length, 0),
        `${engine}: missing operand, unknown op, and invalid founding_convert direction on every instruction index must be schema-rejected natively`);
        const longDocumentRejections = (report as typeof baseline).rejections.filter(rejection => rejection.name.startsWith("long-program ")).length;
        assert.equal(longDocumentRejections, 4 * resultSlotPrograms.length,
          `${engine}: wrong profiles and extra top-level fields must be schema-rejected natively in long programs`);

        const pid = launched.process().pid;
        assert.ok(pid);
        const initial = sampleBrowserRSS(pid);
        let sampledMaximumBytes = initial.bytes, maximumProcessCount = initial.processes, samples = 1;
        const samplingErrors: string[] = [];
        const sampler = setInterval(() => {
          try {
            const sample = sampleBrowserRSS(pid);
            sampledMaximumBytes = Math.max(sampledMaximumBytes, sample.bytes);
            maximumProcessCount = Math.max(maximumProcessCount, sample.processes);
            samples++;
          } catch (error) { samplingErrors.push(String(error)); }
        }, 25);
        const start = performance.now();
        try {
          await page.locator("#benchmark").click();
          await page.waitForFunction(() => document.querySelector("#status")?.textContent === "measured" ||
            document.querySelector("#status")?.textContent?.startsWith("error:"));
          assert.equal(await page.locator("#status").textContent(), "measured");
        } finally { clearInterval(sampler); }
        const wallMs = performance.now() - start;
        const last = sampleBrowserRSS(pid);
        samples++; sampledMaximumBytes = Math.max(sampledMaximumBytes, last.bytes);
        maximumProcessCount = Math.max(maximumProcessCount, last.processes);
        assert.deepEqual(samplingErrors, []);
        const resources = await page.evaluate<ReturnType<typeof benchmarkExactConformance>>("globalThis.finExactResources");
        assert.equal(resources.comparisons, 100);
        assert.equal(resources.warmups, 20);
        assert.equal(resources.inputBytes, 262144);
        assert.equal(resources.expectedBytes, 305);
        assert.equal(resources.instructionsPerComparison, 12);
        assert.ok(Number.isFinite(resources.p95Ms) && resources.p95Ms >= 0);
        const quietIO: IO = { forbidden: [...forbidden], errors: [...errors], arrivals: [...arrivals],
          violations: await page.evaluate("globalThis.finExactViolations") };
        assertExactIO(quietIO);
        // Native, disposable fetch probes prove both denial layers are live.
        await page.locator("#probe").click();
        await page.waitForFunction(() => (globalThis as any).finExactProbe === "rejected" &&
          (globalThis as any).finExactViolations.length === 1);
        const cspIO: IO = { ...quietIO, violations: await page.evaluate("globalThis.finExactViolations") };
        assert.match(cspIO.violations[0], /connect-src:.*fin-exact-synthetic-probe/);
        assert.throws(() => assertExactIO(cspIO), /Nonempty violations/);
        assert.deepEqual(forbidden, []);
        probeRoute = true;
        await page.reload();
        await page.waitForFunction(() => document.querySelector("#status")?.textContent === "ready");
        await page.locator("#probe").click();
        await page.waitForFunction(() => (globalThis as any).finExactProbe === "rejected");
        assert.deepEqual(forbidden, [`${origin}/fin-exact-synthetic-probe`]);
        const routeIO: IO = { forbidden, errors, arrivals, violations: await page.evaluate("globalThis.finExactViolations") };
        assert.deepEqual(routeIO.violations, []);
        assert.deepEqual(routeIO.errors, []);
        assert.deepEqual(arrivals, []);
        assert.throws(() => assertExactIO(routeIO), /Nonempty forbidden/);
        await context.close();
        const result = { started, engine, version: browser.version(), verdict: "PASS", report,
          resourceEvidence: { ...resources, wallMs, initialRSSBytes: initial.bytes, sampledMaximumBytes,
            sampledGrowthBytes: Math.max(0, sampledMaximumBytes - initial.bytes), maximumProcessCount, samples,
            samplingIntervalMs: 25, method: "Linux /proc aggregate owned browser-tree RSS; shared pages double-counted, transient peaks may be missed; not JS heap or phone evidence" },
          isolation: { quietIO, nativeCspFetchDenied: true, routedFetchDenied: true, actualPageRequestsForwarded: arrivals.length },
          parserPolicy: "Real Zod supported jitless interpreter selected before schema imports; no eval/CSP relaxation",
          scope: "Synthetic capability-free arithmetic-profile conformance only; no financial execution, provider, database, phone acceptance or general proof responsiveness" };
        save(engine, result);
        completed.push({ engine, version: result.version, verdict: result.verdict });
        console.log(`PASS ${engine} ${result.version}: ${report.cases.length} handwritten vectors, ${report.rejections.length} rejections (${schemaRejections} per-position schema, ${resultSlotRejections} per-result-slot schema, ${instructionKeyRejections} per-instruction stray-key, ${instructionShapeRejections} per-instruction shape, ${longDocumentRejections} long-program document); p95 ${resources.p95Ms.toFixed(3)} ms; sampled RSS ${sampledMaximumBytes} bytes`);
      } finally { await launched.close(); }
    }
    assertExactMatrix(requested, completed);
    save("summary", { verdict: "PASS", started, finished: new Date().toISOString(), requested, completed, modules,
      financialExecutionEnabled: false, scope: "Native desktop arithmetic-profile conformance only" });
  } catch (error) {
    save("summary", { verdict: "FAIL", started, requested, completed, error: String(error), financialExecutionEnabled: false });
    throw error;
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await runExactBrowsers(process.argv.length > 2 ? process.argv.slice(2) : undefined);
