/** Native, local-only fixture. No application startup, account, database or secrets. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright-core";
import { assertBinaryVectorInventory } from "./wls-binary-evidence";

const streaming = process.argv.includes("--stream");
const maximumSizeRun = process.argv.includes("--max-stream");
assert.ok(!maximumSizeRun || streaming, "--max-stream requires --stream");
const engines = process.argv.slice(2).filter(arg => arg !== "--stream" && arg !== "--max-stream");
const selected = engines.length ? engines : ["chromium", "firefox", "webkit"];
assert.ok(selected.length <= 3 && new Set(selected).size === selected.length &&
  selected.every(name => ["chromium", "firefox", "webkit"].includes(name)), "Invalid engine selection");
const output = maximumSizeRun ? "generated-artifacts/wls-binary-stream-max" :
  streaming ? "generated-artifacts/wls-binary-stream" : "generated-artifacts/wls-binary";
await mkdir(output, { recursive: true });
await writeFile(`${output}/browser.json`, JSON.stringify({ status: "RUNNING", selected, maximumSizeRun }));
const bundle = (await build({
  entryPoints: [streaming ? "scripts/fixtures/wls-binary-stream-browser.ts" : "scripts/fixtures/wls-binary-browser.ts"],
  bundle: true, write: false, format: "esm", platform: "browser",
  define: { WLS_BINARY_STREAM_MAX_TEST: JSON.stringify(maximumSizeRun) },
})).outputFiles[0].text;
const requests: string[] = [];
const server = createServer((req, res) => {
  requests.push(`${req.method} ${req.url}`);
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'");
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") { res.writeHead(403).end(); return; }
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><body>Isolated WLS binary runtime checks<script type="module" src="/page.js"></script></body></html>');
  } else if (req.url === "/page.js") {
    res.setHeader("Content-Type", "text/javascript"); res.end(bundle);
  } else res.writeHead(404).end();
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const env = Object.fromEntries(["HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]!]));
  let downloadedEnv = env;
  if (existsSync("/nix/store")) {
    const host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json",
      "scripts/browser-host-libraries.nix"], { encoding: "utf8", timeout: 30_000 }));
    for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers]) assert.ok(existsSync(path), path);
    downloadedEnv = { ...env, LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
      EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers };
    process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  }
  const results = [];
  for (const name of selected) {
    console.log(`Starting native ${name} WLS binary checks`);
    const engine = ({ chromium, firefox, webkit })[name as "chromium" | "firefox" | "webkit"];
    browser = await engine.launch({ env: name === "chromium" ? env : downloadedEnv,
      ...(name === "chromium" ? { executablePath: "/repl/tools/bin/chromium",
        args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const unexpected: string[] = [], errors: string[] = [];
    await context.route("**/*", route => {
      if (!["/", "/page.js"].some(path => route.request().url() === origin + path)) {
        unexpected.push(route.request().url()); return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => "binaryResult" in window);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      page.evaluate(() => (window as any).binaryResult),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`${name}: binary fixture deadline exceeded`)),
          maximumSizeRun ? 180_000 : 30_000);
      }),
    ]).finally(() => clearTimeout(deadline));
    assert.equal(result.status, "PASS", JSON.stringify(result));
    assert.equal(result.profile, streaming ? "WLS-BINARY-STREAM/1" : "WLS-BINARY/2");
    if (!streaming) {
      assert.equal(result.legacyProfile, "WLS-BINARY/1");
      assert.equal(result.legacyDigest, createHash("sha256").update("abc").digest("hex"));
    }
    // Preserve the ordinary inventory validator; the slow lane separately
    // requires the exact extended inventory including its final maximum vector.
    assertBinaryVectorInventory(maximumSizeRun ? result.vectors.slice(0, -1) : result.vectors, streaming);
    assert.equal(result.cancelled, true, "Cancellation evidence is required");
    assert.equal(result.preCancelled, true, "Pre-cancellation evidence is required");
    assert.equal(result.vectors.length, streaming ? (maximumSizeRun ? 14 : 13) : 12);
    if (streaming) {
      assert.equal(result.maximumSizeRun, maximumSizeRun);
      assert.ok(Array.isArray(result.maximumMultiInputRuns), "Multi-input evidence inventory required");
      assert.equal(result.maximumMultiInputRuns.length, maximumSizeRun ? 2 : 0);
      for (const [returned, run] of result.maximumMultiInputRuns.entries()) {
        const sizes = [96 * 1024 * 1024 + 1, 160 * 1024 * 1024 - 1];
        const total = 256 * 1024 * 1024;
        assert.deepEqual(run.sizes, sizes);
        assert.equal(run.returned, returned);
        const digests = sizes.map((size, input) => {
          const hash = createHash("sha256"); // Incremental Node/OpenSSL, not the browser host implementation.
          for (let offset = 0; offset < size; offset += 65536) {
            const chunk = Buffer.alloc(Math.min(65536, size - offset));
            for (let i = 0; i < chunk.length; i++) chunk[i] = (offset + i + input * 37) % 251;
            hash.update(chunk);
          }
          return hash.digest("hex");
        });
        assert.notEqual(digests[0], digests[1]);
        assert.equal(run.value, digests[returned], `Independent multi-input digest ${returned}`);
        assert.equal(run.declaredBytes, total);
        assert.equal(run.hashedBytes, total);
        assert.equal(run.chunks, 4097);
        assert.equal(run.peakOwnedBytes, 65536);
        assert.equal(run.ownedBytes, 0);
        assert.equal(run.activeHash, false);
        assert.equal(run.state, "completed");
        assert.deepEqual(run.trace, [
          { op: "SHA256_STREAM", line: 2 }, { op: "SHA256_STREAM", line: 3 }, { op: "RETURN", line: 4 },
        ]);
        assert.deepEqual(run.boundaries, sizes.map((_, input) => ({
          input: input ? "b" : "a", state: "open", activeHash: false, ownedBytes: 0, peakOwnedBytes: 65536,
          hashedBytes: sizes.slice(0, input + 1).reduce((sum, size) => sum + size, 0),
          chunks: sizes.slice(0, input + 1).reduce((sum, size) => sum + Math.ceil(size / 65536), 0),
        })));
      }
      assert.deepEqual(result.vectors.map((vector: { size: number }) => vector.size),
        [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577, 2097169, 8388673,
          ...(maximumSizeRun ? [256 * 1024 * 1024] : [])]);
      assert.deepEqual(result.isolation.map(({ phase, survivorFirst }: any) => [phase, survivorFirst]),
        [["pending", false], ["pending", true], ["idle", false], ["idle", true]]);
      for (const entry of result.isolation) {
        assert.equal(entry.result.value, createHash("sha256")
          .update("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq").digest("hex"));
        assert.equal(entry.recovery.value, createHash("sha256").update("abc").digest("hex"));
        assert.deepEqual(entry.victim, { state: "failed", hashedBytes: 1,
          chunks: entry.phase === "pending" ? 2 : 1, ownedBytes: 0, peakOwnedBytes: 1, activeHash: false });
        assert.deepEqual(entry.survivor, { state: "completed", hashedBytes: 56, chunks: 3,
          ownedBytes: 0, peakOwnedBytes: 26, activeHash: false });
        assert.deepEqual(entry.recovered, { state: "completed", hashedBytes: 3, chunks: 2,
          ownedBytes: 0, peakOwnedBytes: 2, activeHash: false });
        assert.equal(entry.result.hashedBytes, 56); assert.equal(entry.result.declaredBytes, 56);
        assert.equal(entry.recovery.hashedBytes, 3); assert.equal(entry.recovery.declaredBytes, 3);
      }
    }
    for (const { size, digest, peakOwnedBytes, hashedBytes, declaredBytes, chunks, ownedBytes, activeHash, state } of result.vectors) {
      if (streaming) {
        // Independent native OpenSSL implementation, itself fed bounded chunks.
        const expected = createHash("sha256");
        for (let offset = 0; offset < size; offset += 65536) {
          const bytes = Buffer.alloc(Math.min(65536, size - offset));
          for (let i = 0; i < bytes.length; i++) bytes[i] = (offset + i) % 251;
          expected.update(bytes);
        }
        assert.equal(digest, expected.digest("hex"));
        assert.equal(peakOwnedBytes, Math.min(size, 65536));
        assert.equal(hashedBytes, size);
        assert.equal(declaredBytes, size);
        assert.equal(chunks, Math.ceil(size / 65536));
        assert.equal(ownedBytes, 0);
        assert.equal(activeHash, false);
        assert.equal(state, "completed");
      } else {
        const backing = Buffer.from(Array.from({ length: size + 7 }, (_, i) => i % 256));
        assert.equal(digest, createHash("sha256").update(backing.subarray(3, size + 3)).digest("hex"));
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    assert.equal(page.workers().length, 0);
    assert.equal(context.serviceWorkers().length, 0);
    results.push({ engine: name, ...result });
    await context.close();
    await browser.close(); browser = undefined;
    console.log(`${name}: compiled WLS byte vectors, bounds, cancellation, recovery and isolation passed`);
  }
  assert.deepEqual(results.map(result => result.engine), selected);
  assert.ok(requests.every(req => req === "GET /" || req === "GET /page.js"));
  await writeFile(`${output}/browser.json`, JSON.stringify({ status: "PASS", maximumSizeRun, requestedEngines: selected, results }, null, 2));
} catch (error) {
  await writeFile(`${output}/browser.json`, JSON.stringify({ status: "FAIL", maximumSizeRun, requestedEngines: selected, error: String(error) }));
  throw error;
} finally {
  await browser?.close();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
