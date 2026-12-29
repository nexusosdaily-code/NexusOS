/**
 * Disposable Linux WebKit startup control, not physical Safari coverage.
 * No app/account access, downloads, cache erasure, or launcher policy changes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { superviseProbe } from "./development-soak-process";

const mode = process.argv[2];
const modes = ["cold-before", "missing", "cold-after"];

if (!mode) {
  assert.equal(process.platform, "linux", "Owned native process supervision requires Linux");
  // Resolve before changing XDG_CACHE_HOME. Playwright resolves its installed
  // browser registry at import time; an empty cache must not hide the engine.
  const { webkit } = await import("playwright-core");
  const installed = dirname(dirname(webkit.executablePath()));
  const scratch = mkdtempSync(join(tmpdir(), "verifier-cold-cache-"));
  try {
    const settings = join(scratch, "host.json");
    writeFileSync(settings, JSON.stringify({
      installed,
      evaluator: Object.fromEntries([
        "NIX_PATH", "NIX_CONFIG", "NIX_SSL_CERT_FILE", "SSL_CERT_FILE", "SSL_CERT_DIR",
      ].flatMap(key => process.env[key] ? [[key, process.env[key]!]] : [])),
    }), { mode: 0o600 });
    for (const control of modes) {
      const cache = join(scratch, control);
      mkdirSync(cache, { mode: 0o700 });
      let rejected = false;
      try {
        await superviseProbe(import.meta.filename, [control, cache, settings], 65_000);
      } catch (error) {
        if (control !== "missing") throw error;
        rejected = true;
      }
      if (control === "missing") {
        assert.ok(rejected, "Unavailable engine must exit nonzero, never skip");
        assert.equal(readFileSync(join(cache, "unavailable-confirmed"), "utf8"), "missing executable");
        console.log("PASS: unavailable engine exited nonzero without a fallback");
      } else {
        assert.equal(readFileSync(join(cache, "completed"), "utf8"), "page executed; browser closed");
      }
    }
    console.log("PASS: two fresh XDG caches executed native WebKit pages and completed bounded teardown");
    console.log("Scope: installed desktop Linux WebKit only; not physical Safari, participant data, or full proof/trust coverage");
  } finally {
    // Only the mkdtemp-owned tree is removed, never the installed browser/cache.
    rmSync(scratch, { recursive: true, force: true });
  }
} else {
  assert.ok(modes.includes(mode), "Unknown cold-cache control");
  const [, , , cache, settingsFile] = process.argv;
  const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.deepEqual(readdirSync(cache), [], "Control must start with an empty cache");
  Object.assign(process.env, settings.evaluator, {
    XDG_CACHE_HOME: cache,
    PLAYWRIGHT_BROWSERS_PATH: mode === "missing" ? join(cache, "absent-engines") : settings.installed,
  });
  // Import only after pinning the registry and disposable cache in this process.
  const { webkit } = await import("playwright-core");
  const { openVerifierBrowser } = await import("./wls-verifier-browser-engine");
  assert.ok(webkit.executablePath().startsWith(process.env.PLAYWRIGHT_BROWSERS_PATH! + "/"));
  assert.deepEqual(readdirSync(cache), [], "Imports must not populate the cold cache");
  if (mode === "missing") {
    try {
      await openVerifierBrowser("webkit");
      throw new Error("Unavailable engine unexpectedly launched");
    } catch (error) {
      assert.match(String(error), /Executable doesn't exist/);
      writeFileSync(join(cache, "unavailable-confirmed"), "missing executable");
      throw error; // The real child must fail; its parent verifies the failure.
    }
  } else {
    const browser = await openVerifierBrowser("webkit");
    try {
      const context = await browser.newContext();
      context.setDefaultTimeout(8_000);
      context.setDefaultNavigationTimeout(8_000);
      const origin = "https://cold-cache.invalid";
      const blocked: string[] = [];
      // Use the release policy unchanged; no bypassCSP, sandbox flags or
      // dynamic-code exceptions. The external script must run as a page task.
      const csp = readFileSync("scripts/wls-verifier-release/Caddyfile", "utf8")
        .match(/header @document Content-Security-Policy "([^"]+)"/)?.[1];
      assert.ok(csp, "Verifier release CSP is required");
      await context.route("**/*", route => {
        const url = route.request().url();
        if (url === origin + "/") return route.fulfill({
          contentType: "text/html",
          headers: { "Content-Security-Policy": csp },
          body: '<!doctype html><title>Cold cache</title><output id="result"></output>' +
            '<script>document.title="inline-script-ran"</script><script src="/control.js"></script>',
        });
        if (url === origin + "/control.js") return route.fulfill({
          contentType: "application/javascript",
          body: 'setTimeout(() => { document.querySelector("#result").textContent = String(6 * 7); }, 0);',
        });
        blocked.push(url);
        return route.abort();
      });
      await context.routeWebSocket("**/*", socket => { blocked.push(socket.url()); socket.close(); });
      const page = await context.newPage();
      await page.goto(origin + "/");
      await page.locator("#result").filter({ hasText: /^42$/ }).waitFor();
      assert.equal(await page.title(), "Cold cache", "CSP must block the inline script");
      assert.deepEqual(blocked, [], "No external requests are allowed");
      console.log(`PASS: ${mode}: empty cache, installed engine, native asynchronous page script, release CSP`);
    } finally {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          browser.close(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("WebKit close exceeded 8 seconds")), 8_000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    writeFileSync(join(cache, "completed"), "page executed; browser closed");
  }
}
