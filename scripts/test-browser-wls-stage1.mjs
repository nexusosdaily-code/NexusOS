// Local synthetic reference conformance only. No account, issuer key, API or device claim.
import assert from "node:assert/strict";
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, symlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "playwright-core";
import { createServer } from "vite";
import { checkManifest, sha256 } from "./wls-stage1-manifest.mjs";

export const engineNames = ["chromium", "firefox", "webkit"];
const scope = "Synthetic shared-reference engine agreement only; not physical Android/iPad compatibility or independently authored implementation evidence.";
const environment = keys => Object.fromEntries(keys.filter(key => process.env[key])
  .map(key => [key, process.env[key]]));

export function requestAllowed(url, method, origin) {
  const parsed = new URL(url);
  // Only this synthetic page and its reviewed shared source imports are needed.
  return parsed.origin === origin && method === "GET" &&
    (parsed.pathname === "/__stage1" || /^\/shared\/[a-z0-9-]+\.ts$/.test(parsed.pathname));
}

export function assertResults(results, pins) {
  assert.equal(results.positive.length, pins.positive.length, "Positive vector inventory");
  assert.equal(results.negative.length, pins.negative.length, "Negative vector inventory");
  for (const [index, v] of pins.positive.entries()) {
    const result = results.positive[index];
    assert.equal(result.id, v.id, "Positive vector order");
    assert.equal(result.program, v.program, `${v.id}: exact program bytes`);
    assert.deepEqual(result.actual, { cycles: v.cycles, result: v.result }, v.id);
    assert.deepEqual(result.replayed, result.actual, `${v.id}: portable replay`);
    // Compare serialized strings before crossing the browser-to-Node object boundary.
    assert.equal(result.resultBytes, JSON.stringify(v.result), `${v.id}: exact result bytes`);
    assert.equal(result.replayBytes, result.resultBytes, `${v.id}: exact replay bytes`);
    assert.equal(result.sourceDigest, v.sourceDigest, `${v.id}: source SHA-256`);
    assert.equal(result.programDigest, v.programDigest, `${v.id}: program SHA-256`);
    assert.equal(result.resultDigest, v.resultDigest, `${v.id}: result SHA-256`);
    assert.equal(result.replayDigest, v.resultDigest, `${v.id}: replay SHA-256`);
  }
  for (const [index, v] of pins.negative.entries())
    assert.deepEqual(results.negative[index], { id: v.id, error: v.error, phase: v.phase });
}

// Keep launch/setup failures separate from any failure after a real browser launches.
// Always attempt every engine, even when an earlier engine is absent or disagrees.
export async function runMatrix({ launch, check, pins }) {
  const results = [];
  for (const engine of engineNames) {
    let browser;
    try {
      browser = await launch(engine);
    } catch (error) {
      results.push({ engine, status: "unavailable", reason: error.message.slice(0, 3000) });
      continue;
    }
    let result;
    try {
      await check(browser);
      result = { engine, status: "passed", version: browser.version(),
        positive: pins.positive.length, negative: pins.negative.length };
    } catch (error) {
      result = { engine, status: "failed", reason: error.message.slice(0, 3000) };
    } finally {
      try { await browser.close(); }
      catch (error) { result = { engine, status: "failed", reason: `Browser cleanup: ${error.message}` }; }
    }
    results.push(result);
  }
  return { status: results.every(result => result.status === "passed") ? "passed" : "failed", scope, results };
}

function nativeLauncher() {
  const env = environment(["PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH",
    "LANG", "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS"]);
  let downloadedEnv;
  return async name => {
    if (name !== "chromium" && !downloadedEnv) {
      const candidateEnv = { ...env };
      if (existsSync("/nix/store")) {
        const host = JSON.parse(execFileSync("nix-instantiate",
          ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"], {
            env: environment(["PATH", "HOME", "NIX_PATH", "NIX_CONFIG", "SSL_CERT_FILE", "NIX_SSL_CERT_FILE"]),
            encoding: "utf8", timeout: 30_000,
          }));
        for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers, host.tlsModules])
          assert.ok(existsSync(path), `Unrealised browser host dependency: ${path}`);
        Object.assign(candidateEnv, { LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
          EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor,
          LIBGL_DRIVERS_PATH: host.drivers, GIO_EXTRA_MODULES: host.tlsModules });
        // Nix is not recognised by Playwright's ldconfig-based heuristic.
        // A native page run and every pinned assertion are still required.
        process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
      }
      downloadedEnv = candidateEnv;
    }
    return { chromium, firefox, webkit }[name].launch({
      headless: true, timeout: 30_000, env: name === "chromium" ? env : downloadedEnv,
      ...(name === "chromium" ? {
        executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium",
        args: ["--no-sandbox"],
      } : {}),
    });
  };
}

async function checkBrowser(browser, origin, pins) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const blocked = [], errors = [];
  try {
    await context.route("**/*", route => {
      const request = route.request();
      if (!requestAllowed(request.url(), request.method(), origin)) {
        blocked.push(`${request.method()} ${request.url()}`);
        return route.abort();
      }
      return route.continue();
    });
    // WebSocket traffic is not covered by ordinary request routing.
    await context.routeWebSocket("**/*", socket => {
      blocked.push(`WebSocket ${socket.url()}`);
      socket.close();
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/__stage1");
    let timer;
    const results = await Promise.race([
      page.evaluate(async pins => {
        const { prepareBuild } = await import("/shared/wls-build-launch.ts");
        const { executePortableBuild } = await import("/shared/wls-portable-replay.ts");
        const { portableDigest } = await import("/shared/wls-portable-proof.ts");
        const positive = [];
        for (const v of pins.positive) {
          const prepared = prepareBuild(v.profile, v.source);
          const actual = prepared.run(), replayed = executePortableBuild(v.program, v.profile);
          const resultBytes = JSON.stringify(actual.result), replayBytes = JSON.stringify(replayed.result);
          positive.push({ id: v.id, program: prepared.program, actual, replayed, resultBytes, replayBytes,
            sourceDigest: await portableDigest(v.source),
            programDigest: await portableDigest(prepared.program),
            resultDigest: await portableDigest(resultBytes), replayDigest: await portableDigest(replayBytes) });
        }
        const negative = [];
        for (const v of pins.negative) {
          let phase = "prepare";
          try {
            const prepared = prepareBuild(v.profile, v.source);
            if (v.program && prepared.program !== v.program) throw new Error("Pinned rejection program bytes differ");
            phase = "run";
            prepared.run();
            negative.push({ id: v.id, error: null, phase });
          } catch (error) { negative.push({ id: v.id, error: error.message, phase }); }
        }
        return { positive, negative };
      }, pins),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Native conformance deadline exceeded")), 60_000);
      }),
    ]).finally(() => clearTimeout(timer));
    assertResults(results, pins);
    assert.deepEqual(blocked, [], "No external/API/unexpected requests");
    assert.deepEqual(errors, [], "No unhandled browser errors");
  } finally { await context.close(); }
}

async function main() {
  const report = { status: "running", runId: randomUUID(), startedAt: new Date().toISOString(),
    scope, phase: "preflight", results: [] };
  const directory = "generated-artifacts/wls-stage1";
  const destination = `${directory}/browser-results.json`;
  const runDirectory = `${directory}/runs/${report.runId}`;
  const temporary = `${runDirectory}/browser-results.tmp`;
  const save = () => {
    // Only this invocation writes here, even after a newer run is admitted.
    // Atomic replacement keeps readers from seeing partial JSON.
    writeFileSync(temporary, JSON.stringify(report, null, 2) + "\n");
    renameSync(temporary, `${runDirectory}/browser-results.json`);
  };
  mkdirSync(runDirectory, { recursive: true });
  save();
  // Admission is the atomic pointer replacement, not a check-then-write or a
  // timestamp comparison. Last admitted wins; completion order cannot change
  // ownership. Publish RUNNING before preflight, so a killed owner leaves
  // explicitly incomplete evidence. No persistent lock needs stale recovery:
  // a subsequent invocation replaces even an interrupted owner's pointer.
  const admission = `${directory}/browser-results-${report.runId}.tmp`;
  symlinkSync(`runs/${report.runId}/browser-results.json`, admission);
  renameSync(admission, destination);
  try {
    // Never regenerate fingerprints or expectations as part of a test run.
    checkManifest();
    const pinBytes = readFileSync("shared/wls-stage1-conformance.json", "utf8");
    const pins = JSON.parse(pinBytes);
    report.phase = "server-start";
    save();
    const server = await createServer({ configFile: false, root: process.cwd(),
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: "127.0.0.1", port: 0, hmr: false, ws: false }, appType: "custom" });
    let matrix;
    try {
      server.middlewares.use("/__stage1", (_req, res) => {
        res.setHeader("Content-Type", "text/html");
        res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'none'; object-src 'none'");
        res.end("<!doctype html><title>Local WLS conformance</title><p>Synthetic reference checks</p>");
      });
      await server.listen();
      report.phase = "engine-checks";
      save();
      const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
      matrix = await runMatrix({ pins, launch: nativeLauncher(),
        check: browser => checkBrowser(browser, origin, pins) });
      report.results = matrix.results;
      report.phase = "postflight";
      save();
      // Detect concurrent source edits as well as pre-run drift.
      checkManifest();
      assert.equal(readFileSync("shared/wls-stage1-conformance.json", "utf8"), pinBytes, "Pins changed during run");
      report.manifestDigest = sha256(pinBytes);
      report.phase = "server-close";
      save();
    } finally {
      // Do not mark a run passed until cleanup has also succeeded.
      await server.close();
    }
    report.status = matrix.status;
    report.phase = "complete";
    report.finishedAt = new Date().toISOString();
    save();
    for (const result of report.results)
      console.log(`${result.status.toUpperCase()} native ${result.engine}: ${result.reason ||
        `${result.positive} pinned programs/results/digests/cycles and ${result.negative} phase-specific rejections; no API/external requests.`}`);
    console.log(scope);
    if (report.status !== "passed") process.exitCode = 1;
  } catch (error) {
    report.status = "failed";
    report.reason = error.message.slice(0, 3000);
    report.finishedAt = new Date().toISOString();
    save();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
