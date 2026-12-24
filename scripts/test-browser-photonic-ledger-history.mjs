// Native Chromium, Firefox and WebKit run of the separate WLS Verifier history
// checker against the committed disposable vectors. The checker is bundled alone
// (no NexusOS code) and served from loopback; every other request is refused.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright-core";

const fixture = JSON.parse(readFileSync("tests/fixtures/photonic-ledger-history-vectors.json", "utf8"));
const bundle = (await build({
  entryPoints: ["artifacts/wls-verifier/src/history-check.ts"], bundle: true, write: false,
  format: "iife", globalName: "HistoryCheck", target: "es2020", platform: "browser",
})).outputFiles[0].text;
assert.doesNotMatch(bundle, /nexusos\/src|photonic-ledger-store|lambda-state/, "Checker bundle must not contain NexusOS code");

const page = `<!doctype html><meta charset="utf-8"><script src="/checker.js"></script>`;
const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/") { res.writeHead(200, { "content-type": "text/html", "content-security-policy": "default-src 'none'; script-src 'self'" }); return res.end(page); }
  if (req.method === "GET" && req.url === "/checker.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(bundle); }
  res.writeHead(404); res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

const envFor = keys => Object.fromEntries(keys.filter(k => process.env[k]).map(k => [k, process.env[k]]));
const narrow = envFor(["PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH", "LANG", "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS"]);
let downloaded;
function launch(name) {
  if (name !== "chromium" && !downloaded) {
    downloaded = { ...narrow };
    if (existsSync("/nix/store")) {
      const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"], {
        env: envFor(["PATH", "HOME", "NIX_PATH", "NIX_CONFIG", "SSL_CERT_FILE", "NIX_SSL_CERT_FILE"]), encoding: "utf8", timeout: 30_000,
      }));
      Object.assign(downloaded, { LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1", EGL_PLATFORM: "surfaceless",
        __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers, GIO_EXTRA_MODULES: host.tlsModules });
      process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
    }
  }
  return { chromium, firefox, webkit }[name].launch({ headless: true, timeout: 30_000,
    env: name === "chromium" ? narrow : downloaded,
    ...(name === "chromium" ? { executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium", args: ["--no-sandbox"] } : {}),
  });
}

const report = [];
try {
  for (const name of ["chromium", "firefox", "webkit"]) {
    const browser = await launch(name);
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const blocked = [];
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin === origin && route.request().method() === "GET" && (url.pathname === "/" || url.pathname === "/checker.js")) return route.continue();
        blocked.push(url.href); return route.abort();
      });
      const tab = await context.newPage();
      await tab.goto(origin + "/");
      const results = await tab.evaluate(async data => {
        const out = { vectors: [], pairs: [] };
        for (const v of data.vectors) out.vectors.push({ id: v.id, result: await HistoryCheck.checkHistory(v.history, v.checkpoint) });
        const ids = new Map(data.vectors.map(v => [v.id, v]));
        for (const p of data.pairs) {
          const a = await HistoryCheck.checkHistory(ids.get(p.first).history);
          const b = await HistoryCheck.checkHistory(ids.get(p.second).history);
          out.pairs.push({ id: p.id, ok: a.ok && b.ok, relation: a.ok && b.ok ? HistoryCheck.compareHistories(a, b) : null });
        }
        return out;
      }, fixture);
      for (const [i, v] of fixture.vectors.entries()) {
        const r = results.vectors[i].result;
        assert.equal(r.ok, v.expect === "pass", `${name} ${v.id}: ${r.reason ?? "passed"}`);
        if (v.reason) assert.ok(r.reason.includes(v.reason), `${name} ${v.id}: ${r.reason}`);
      }
      for (const [i, p] of fixture.pairs.entries()) {
        const r = results.pairs[i];
        assert.ok(r.ok, `${name} pair ${p.id} must be consistent`);
        assert.equal(r.relation.relation, p.relation);
        if (p.divergesAt !== undefined) assert.equal(r.relation.divergesAt, p.divergesAt);
      }
      assert.deepEqual(blocked, [], `${name} made unexpected requests`);
      report.push(`${name} ${browser.version()}: ${fixture.vectors.length} vectors and ${fixture.pairs.length} pairs as expected`);
      await context.close();
    } finally { await browser.close(); }
  }
} finally { server.close(); }
console.log(report.join("\n"));
