import { chromium, firefox, webkit } from "playwright-core";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

// Exercise actual public app pages and the native emitted Worker URL, not a copied UI.
const base = process.env.WNSP_MODULE_BROWSER_URL || (process.env.REPLIT_DEV_DOMAIN && `https://${process.env.REPLIT_DEV_DOMAIN}`);
if (!base) throw new Error("Set WNSP_MODULE_BROWSER_URL to the running development app");
const protocol = await readFile(new URL("../wnsp_protocol_v7.py", import.meta.url), "utf8");
const requested = (process.env.WNSP_MODULE_BROWSERS || "chromium,firefox,webkit").split(",");
const results = [];
const browserEnvironment = Object.fromEntries(["PATH", "HOME", "TMPDIR", "XDG_CACHE_HOME", "PLAYWRIGHT_BROWSERS_PATH",
  "FONTCONFIG_FILE", "FONTCONFIG_PATH", "XDG_DATA_DIRS"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
let host;
if (existsSync("/nix/store")) {
  const hostEnvironment = Object.fromEntries(["PATH", "HOME", "NIX_PATH", "NIX_CONFIG", "SSL_CERT_FILE", "NIX_SSL_CERT_FILE"]
    .filter(k => process.env[k]).map(k => [k, process.env[k]]));
  host = JSON.parse(execFileSync("nix-instantiate", ["--eval", "--strict", "--json", "scripts/browser-host-libraries.nix"],
    { env: hostEnvironment, encoding: "utf8", timeout: 30_000 }));
  for (const path of [...host.libraryPath.split(":"), host.eglVendor, host.drivers, host.tlsModules]) {
    if (!existsSync(path)) throw new Error(`Unrealised browser host dependency: ${path}`);
  }
  // Test-only Nix heuristic exception, after checking the realised pinned closure.
  // Native launch, page execution and all assertions below remain mandatory.
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
}
await mkdir("generated-artifacts/wls-protocol", { recursive: true });
for (const name of requested) {
  const type = { chromium, firefox, webkit }[name];
  if (!type) throw new Error(`Unknown browser: ${name}`);
  let browser;
  try {
    const env = { ...browserEnvironment };
    if (name !== "chromium" && host) Object.assign(env, { LD_LIBRARY_PATH: host.libraryPath, LIBGL_ALWAYS_SOFTWARE: "1",
      EGL_PLATFORM: "surfaceless", __EGL_VENDOR_LIBRARY_FILENAMES: host.eglVendor, LIBGL_DRIVERS_PATH: host.drivers,
      GIO_EXTRA_MODULES: host.tlsModules });
    if (name === "firefox") env.MOZ_DISABLE_CONTENT_SANDBOX = "1";
    browser = await type.launch({ headless: true, env, ...(name === "chromium" ? { executablePath: "/repl/tools/bin/chromium", args: ["--no-sandbox"] } : {}) });
  } catch (error) {
    results.push({ browser: name, state: "blocked", reason: error.message.slice(0, 2200) }); continue;
  }
  // Development-proxy TLS trust is not the subject of this computation test.
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const errors = [], mutations = [], workers = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("worker", worker => workers.push(worker.url()));
  await context.route("**/*", route => {
    const request = route.request();
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      mutations.push({ url: request.url(), method: request.method() });
      return route.abort();
    }
    return route.continue();
  });
  try {
    await page.goto(`${base}/wavelength-lang`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Transpiler", exact: true }).click();
    await page.getByTestId("textarea-source").fill(protocol);
    await page.getByTestId("button-transpile").click();
    await page.getByTestId("transpiler-output").filter({ hasText: "WLS-PY/2" }).waitFor();
    await page.getByTestId("button-transpiler-to-compiler").click();
    await page.getByTestId("button-compile").click();
    await page.getByTestId("button-open-in-vm").click();
    await page.getByTestId("select-vm-module-entry").waitFor();
    assert.equal(await page.getByTestId("module-execution-result").count(), 0, "handoff must not execute");
    assert.equal(await page.getByTestId("button-vm-step").isDisabled(), true);
    await page.getByTestId("select-vm-module-entry").selectOption("compute_wnsp_density");
    await page.getByTestId("button-vm-run").click();
    await page.getByTestId("module-execution-result").filter({ hasText: "102400" }).waitFor();
    assert.match(await page.getByTestId("module-execution-result").innerText(), /3\.611719740270779e-19/);
    await page.getByTestId("select-vm-module-entry").selectOption("compute_spectral_vector");
    assert.equal(await page.getByTestId("module-execution-result").count(), 0, "entry edit must clear old results");
    await page.getByTestId("textarea-vm-module-arguments").fill('["Hello α∫λ 123!"]');
    await page.getByTestId("button-vm-run").click();
    await page.getByTestId("module-execution-result").filter({ hasText: '"total_chars": 14' }).waitFor();
    await page.getByTestId("select-vm-module-entry").selectOption("WNSPProtocolStack.transmit");
    await page.getByTestId("textarea-vm-module-arguments").fill('["abc","sender","receiver"]');
    await page.getByTestId("button-vm-run").click();
    await page.getByRole("alert").filter({ hasText: "Clock permission" }).waitFor();
    await page.getByTestId("input-vm-module-clock").fill("1700000000.125");
    await page.getByTestId("button-vm-run").click();
    await page.getByTestId("module-execution-result").filter({ hasText: "ba7816bf8f01cfea" }).waitFor();
    const evidence = await page.getByTestId("module-execution-result").innerText();
    assert.match(evidence, /1700000000125/);
    await page.getByText("Dependency execution evidence", { exact: true }).click();
    assert.match(await page.getByTestId("module-execution-result").innerText(), /@wls\/binary-hashing/);
    assert.match(await page.getByTestId("module-execution-result").innerText(), /4707ac2dd4042c9a/);
    await page.screenshot({ path: `generated-artifacts/wls-protocol/${name}-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 402, height: 874 });
    assert.ok(await page.getByTestId("select-vm-module-entry").isVisible());
    await page.screenshot({ path: `generated-artifacts/wls-protocol/${name}-mobile.png`, fullPage: true });
    // Same-origin BroadcastChannel handoff to a real separate tab.
    await page.goto(`${base}/wavelength-lang`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Transpiler", exact: true }).click();
    await page.getByTestId("textarea-source").fill('"""Module with documentation"""\ndef edited():\n    return 7.5 * 2');
    await page.getByTestId("button-transpile").click();
    await page.getByTestId("button-transpiler-to-compiler").click();
    await page.getByTestId("button-compile").click();
    const newPagePromise = context.waitForEvent("page");
    await page.getByTestId("button-open-vm-new-tab").click();
    const tab = await newPagePromise;
    await tab.getByTestId("select-vm-module-entry").waitFor();
    assert.equal(await tab.getByTestId("module-execution-result").count(), 0);
    await tab.getByTestId("select-vm-module-entry").selectOption("edited");
    await tab.getByTestId("button-vm-run").click();
    await tab.getByTestId("module-execution-result").filter({ hasText: "15" }).waitFor();
    await tab.close();
    assert.ok(workers.some(url => /wls-python-module/.test(url)), "native module worker was not created");
    assert.deepEqual(errors, []);
    assert.deepEqual(mutations, [], "browser computation must not upload or mutate server state");
    results.push({ browser: name, state: "passed", nativeWorkers: workers.length,
      flows: ["complete source", "density", "spectral vector", "clock denial", "message/hash", "same-tab", "separate-tab", "mobile-width"] });
  } catch (error) {
    await page.screenshot({ path: `generated-artifacts/wls-protocol/${name}-failure.png` }).catch(() => {});
    results.push({ browser: name, state: "failed", reason: error.stack, alerts: await page.getByRole("alert").allTextContents(), workers,
      pageErrors: errors, mutations });
  } finally { await context.close(); await browser.close(); }
}
await writeFile("generated-artifacts/wls-protocol/browser-results.json", JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
if (results.some(r => r.state !== "passed")) process.exitCode = 1; // Blocked is not passed.
