/** Isolated native-browser package execution. No app startup, account or provider credentials. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright-core";
import { verifyLockedStreamingEvidence } from "./verify-wls-locked-binary-report.mjs";

const output = "generated-artifacts/wls-locked-binary";
await mkdir(output, { recursive: true });
await writeFile(`${output}/browser.json`, JSON.stringify({ status: "RUNNING" }));
const requests: string[] = [];
const server = createServer((req, res) => {
  requests.push(`${req.method} ${req.url}`);
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") { res.writeHead(403).end(); return; }
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><body>Locked binary package audit<script type="module" src="/page.js"></script></body></html>');
  } else if (req.url === "/page.js") {
    res.setHeader("Content-Type", "text/javascript"); res.end(bundle);
  } else res.writeHead(404).end();
});
let bundle = "";
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  bundle = (await build({ entryPoints: ["scripts/fixtures/wls-locked-binary-browser.ts"],
    bundle: true, write: false, format: "esm", platform: "browser" })).outputFiles[0].text;
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const env = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]!]));
  let downloadedEnv = env;
  if (existsSync("/nix/store")) {
    // Host setup needs Nix configuration, but never application credentials.
    // Browser children below deliberately receive the narrower environment.
    const hostEnv = { ...env, ...Object.fromEntries(["NIX_CONFIG", "NIX_PATH"]
      .filter(key => process.env[key]).map(key => [key, process.env[key]!])) };
    const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json",
      "scripts/browser-host-libraries.nix"], { env: hostEnv, encoding: "utf8", timeout: 30_000 }));
    for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers]) assert.ok(existsSync(path), path);
    downloadedEnv = { ...env, LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
      EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers };
    process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  }
  const results = [];
  for (const name of ["chromium", "firefox", "webkit"] as const) {
    console.log(`Starting ${name} locked binary package audit`);
    browser = await ({ chromium, firefox, webkit })[name].launch({
      env: name === "chromium" ? env : downloadedEnv,
      ...(name === "chromium" ? {
        ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}),
    });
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
    await page.waitForFunction(() => "lockedBinaryResult" in window);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      page.evaluate(() => (window as any).lockedBinaryResult),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(Error(`${name}: locked binary fixture timed out`)), 30000);
      }),
    ]).finally(() => clearTimeout(deadline));
    assert.equal(result.status, "PASS", JSON.stringify(result));
    assert.equal(result.profile, "WLS-BINARY/1");
    assert.equal(result.verified, true);
    assert.equal(result.rejections, 6);
    verifyLockedStreamingEvidence(result.streaming);
    assert.deepEqual(result.vectors.map((v: { size: number }) => v.size),
      [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048448]);
    for (const { size, digest } of result.vectors) {
      const bytes = Buffer.alloc(size);
      for (let i = 0; i < size; i++) bytes[i] = i % 251;
      assert.equal(digest, createHash("sha256").update(bytes).digest("hex"));
    }
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
    assert.equal(page.workers().length, 0); assert.equal(context.serviceWorkers().length, 0);
    results.push({ engine: name, ...result });
    await context.close(); await browser.close(); browser = undefined;
    console.log(`${name}: locked execution, pinned integrity and rejection checks passed`);
  }
  assert.deepEqual(results.map(result => result.engine), ["chromium", "firefox", "webkit"]);
  assert.ok(requests.every(request => request === "GET /" || request === "GET /page.js"));
  // Cleanup must succeed before publishing PASS; a failed close is a failed audit.
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await writeFile(`${output}/browser.json`, JSON.stringify({ status: "PASS", results }, null, 2));
} catch (error) {
  await writeFile(`${output}/browser.json`, JSON.stringify({ status: "FAIL", error: String(error) }));
  throw error;
} finally {
  await browser?.close();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
