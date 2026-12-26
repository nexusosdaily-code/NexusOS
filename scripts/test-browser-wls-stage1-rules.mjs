// Native supplement, separate from the immutable retained 1.2 baseline.
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, symlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chromium, firefox, webkit } from "playwright-core";
import { createServer } from "vite";
import { pathToFileURL } from "node:url";
import { checkManifest, sha256 } from "./wls-stage1-manifest.mjs";
import { coreRules, coreRejections, pythonRules, pythonRejections, strictImportRules } from "./wls-stage1-rule-specimens.mjs";
import { boundaryRules } from "./wls-stage1-boundary-specimens.mjs";

export const ruleSourceFiles = [
  "scripts/wls-stage1-rule-specimens.mjs", "scripts/test-wls-stage1-rules.ts",
  "scripts/wls-stage1-rules.test.ts", "scripts/test-browser-wls-stage1-rules.mjs",
  "docs/wls-stage1-grammar.md",
  "scripts/wls-stage1-exact-rule-specimens.mjs",
  "scripts/wls-stage1-boundary-specimens.mjs", "scripts/test-wls-stage1-boundaries.ts",
  "scripts/wls-stage1-boundaries.test.ts",
  "scripts/wls-stage1-coverage.test.ts", "docs/wls-stage1-coverage.md",
  "scripts/test-wls-stage1-acceptance.mjs", "scripts/wls-stage1-acceptance.test.ts",
  "scripts/wls-stage1-proof-boundaries.test.ts",
];
export const expectedRuleIds = () => ["WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-PY/1"].flatMap(profile => {
  const python = profile === "WLS-PY/1";
  const rows = [...(python ? pythonRules : coreRules), ...(python ? pythonRejections : coreRejections)]
    .map(([id]) => `${profile}:${id}`);
  if (!python) {
    const limit = profile === "WLS-CORE-LAUNCH/2" ? 131072 : 65536;
    rows.push(...[limit - 1, limit, limit + 1].map(size => `${profile}:source:${size}`), `${profile}:multibyte-budget`,
      ...strictImportRules(profile).map(r => `${profile}:strict:${r.id}`),
      ...["", "WLS-CORE-STRICT-IMPORT/0", "WLS-CORE-STRICT-IMPORT/2"].map(c => `${profile}:strict:unknown-contract:${c}`),
      `${profile}:explicit-word-lowering`);
  }
  return rows;
});
const envFor = keys => Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]]));
function launcher() {
  const narrow = envFor(["PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH",
    "LANG", "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS"]);
  let downloaded;
  return async name => {
    if (name !== "chromium" && !downloaded) {
      downloaded = { ...narrow };
      if (existsSync("/nix/store")) {
        const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"], {
          env: envFor(["PATH", "HOME", "NIX_PATH", "NIX_CONFIG", "SSL_CERT_FILE", "NIX_SSL_CERT_FILE"]),
          encoding: "utf8", timeout: 30_000,
        }));
        for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers, host.tlsModules])
          assert.ok(existsSync(path), `Unrealised host library: ${path}`);
        Object.assign(downloaded, { LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
          EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor,
          LIBGL_DRIVERS_PATH: host.drivers, GIO_EXTRA_MODULES: host.tlsModules });
        // A real page run is still required; Nix is not in ldconfig's cache.
        process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
      }
    }
    return { chromium, firefox, webkit }[name].launch({ headless: true, timeout: 30_000,
      env: name === "chromium" ? narrow : downloaded,
      ...(name === "chromium" ? { executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium", args: ["--no-sandbox"] } : {}),
    });
  };
}
export function ruleRequestAllowed(url, method, origin) {
  const parsed = new URL(url);
  return parsed.origin === origin && method === "GET" && (
    parsed.pathname === "/__stage1_rules" ||
    /^\/shared\/[a-z0-9-]+\.ts$/.test(parsed.pathname) ||
    ["/scripts/test-wls-stage1-rules.ts", "/scripts/wls-stage1-rule-specimens.mjs",
      "/scripts/wls-stage1-exact-rule-specimens.mjs", "/scripts/wls-stage1-boundary-specimens.mjs",
      "/scripts/test-wls-stage1-boundaries.ts"].includes(parsed.pathname));
}
async function checkBrowser(browser, origin) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const blocked = [], errors = [], failed = [], pending = new Set();
  try {
    await context.route("**/*", route => {
      if (ruleRequestAllowed(route.request().url(), route.request().method(), origin)) return route.continue();
      blocked.push(route.request().url()); return route.abort();
    });
    await context.routeWebSocket("**/*", socket => { blocked.push(socket.url()); socket.close(); });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => pending.add(request.url()));
    page.on("requestfinished", request => pending.delete(request.url()));
    page.on("requestfailed", request => { pending.delete(request.url()); failed.push(`${request.url()}: ${request.failure()?.errorText}`); });
    await page.goto(`${origin}/__stage1_rules`);
    let timer;
    const results = await Promise.race([
      page.evaluate(async () => {
        const { runStage1RuleChecks } = await import("/scripts/test-wls-stage1-rules.ts");
        const { runStage1BoundaryChecks } = await import("/scripts/test-wls-stage1-boundaries.ts");
        return {passed:[...runStage1RuleChecks().passed,...runStage1BoundaryChecks().passed]};
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error(
        `Native rule deadline exceeded; pending=${JSON.stringify([...pending])}; failed=${JSON.stringify(failed)}; errors=${JSON.stringify(errors)}; blocked=${JSON.stringify(blocked)}`,
      )), 60_000); }),
    ]).finally(() => clearTimeout(timer));
    assert.deepEqual(results.passed, [...expectedRuleIds(),...boundaryRules().map(r=>r.id)], "Every expected rule must pass, once and in order");
    assert.deepEqual(blocked, [], "No API, external or unexpected request");
    assert.deepEqual(errors, [], "No unhandled page error");
    return results;
  } finally { await context.close(); }
}
async function main() {
  const directory = "generated-artifacts/wls-stage1";
  const runId = randomUUID(), runDirectory = `${directory}/rule-runs/${runId}`;
  mkdirSync(runDirectory, { recursive: true });
  const report = { schema: "WLS_STAGE1_RULE_EVIDENCE/1", runId, status: "running",
    scope: "Supplementary grammar with independently specified exact bytes/cycles, output/rejection, resource and malformed-import boundaries. Shared reference implementation; not by itself full Stage 1 acceptance, independent implementation, physical-device or offline network-isolation certification.",
    startedAt: new Date().toISOString(), results: [] };
  const save = () => {
    writeFileSync(`${runDirectory}/report.tmp`, JSON.stringify(report, null, 2) + "\n");
    renameSync(`${runDirectory}/report.tmp`, `${runDirectory}/report.json`);
  };
  save();
  const admission = `${directory}/rules-${runId}.tmp`;
  symlinkSync(`rule-runs/${runId}/report.json`, admission);
  renameSync(admission, `${directory}/rule-results.json`);
  let server;
  try {
    checkManifest();
    report.baselineDigest = sha256(readFileSync("shared/wls-stage1-conformance.json", "utf8"));
    report.sources = Object.fromEntries(ruleSourceFiles.map(p => [p, sha256(readFileSync(p, "utf8"))]));
    save();
    server = await createServer({ configFile: false, root: process.cwd(), appType: "custom",
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: "127.0.0.1", port: 0, hmr: false, ws: false } });
    server.middlewares.use("/__stage1_rules", (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; worker-src 'none'; object-src 'none'");
      res.end("<!doctype html><title>Stage 1 rule checks</title><p>Synthetic grammar and admission checks</p>");
    });
    await server.listen();
    // Finish the synthetic fixture's cold module transforms before admitting
    // browser requests. This is setup, not execution or expected-answer capture.
    // Chromium's intercepted parallel module fetches can otherwise stall while
    // Vite is still discovering this new fixture's dependency graph.
    for (const path of ["scripts/test-wls-stage1-rules.ts", "scripts/wls-stage1-rule-specimens.mjs",
      "scripts/wls-stage1-exact-rule-specimens.mjs", "scripts/test-wls-stage1-boundaries.ts",
      "scripts/wls-stage1-boundary-specimens.mjs",
      ...Object.keys(JSON.parse(readFileSync("shared/wls-stage1-conformance.json", "utf8")).sources)
        .filter(p => p.startsWith("shared/") && p.endsWith(".ts"))]) {
      await server.transformRequest(`/${path}`);
    }
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    const launch = launcher();
    for (const name of ["chromium", "firefox", "webkit"]) {
      let browser, result;
      try { browser = await launch(name); }
      catch (error) { report.results.push({ engine: name, status: "unavailable", reason: error.message.slice(0, 3000) }); save(); continue; }
      try {
        const checked = await checkBrowser(browser, origin);
        result = { engine: name, version: browser.version(), status: "passed", checks: checked.passed.length, ruleIds: checked.passed };
      } catch (error) { result = { engine: name, status: "failed", reason: error.message.slice(0, 3000) }; }
      finally {
        try { await browser.close(); }
        catch (error) { result = { engine: name, status: "failed", reason: `Cleanup: ${error.message}` }; }
      }
      report.results.push(result); save();
    }
    checkManifest();
    assert.equal(sha256(readFileSync("shared/wls-stage1-conformance.json", "utf8")), report.baselineDigest, "Baseline changed");
    for (const [path, digest] of Object.entries(report.sources)) assert.equal(sha256(readFileSync(path, "utf8")), digest, `${path} drift`);
    await server.close(); server = undefined;
    report.status = report.results.length === 3 && report.results.every(r => r.status === "passed") ? "passed" : "failed";
  } catch (error) { report.status = "failed"; report.reason = error.message.slice(0, 3000); }
  finally {
    if (server) {
      try { await server.close(); } catch (error) { report.status = "failed"; report.reason = `Server cleanup: ${error.message}`; }
    }
    report.finishedAt = new Date().toISOString(); save();
  }
  console.log(JSON.stringify({status:report.status,results:report.results.map(({ruleIds,...r})=>r),reason:report.reason}, null, 2));
  if (report.status !== "passed") process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
