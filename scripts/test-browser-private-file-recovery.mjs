import { existsSync } from "node:fs";
import { once } from "node:events";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright-core";
import { checkRecoveryBrowser, checkRecoveryGuards } from "./private-file-recovery-browser-harness.mjs";

const engines = { chromium, firefox, webkit };
const args = process.argv.slice(2);
const allowMissing = args.includes("--allow-missing");
const names = args.filter(arg => arg !== "--allow-missing");
if (!names.length) names.push(...Object.keys(engines));
if (names.some(name => !Object.hasOwn(engines, name)) || new Set(names).size !== names.length) {
  console.error("Use chromium, firefox, webkit and optionally --allow-missing");
  process.exit(1);
}
// No Vite config, application entry, environment secrets or storage imports.
const built = await build({
  entryPoints: ["scripts/fixtures/private-file-recovery.ts"],
  bundle: true, write: false, platform: "browser", format: "iife",
  globalName: "RecoveryCandidate", target: "es2022", logLevel: "silent",
});
const bundle = built.outputFiles[0].text;
let failures = 0, passes = 0;
for (const name of names) {
  const executablePath = name === "chromium" && existsSync("/repl/tools/bin/chromium")
    ? "/repl/tools/bin/chromium" : engines[name].executablePath();
  if (!existsSync(executablePath)) {
    console.log(`${name}: SKIP (browser executable unavailable)`);
    if (!allowMissing) failures++;
    continue;
  }
  let browser, server;
  let previousProcess;
  // BrowserServer exposes the actual child process. Await its exit, not merely
  // a page/context close or automation-channel disconnect. No persistent profile,
  // storageState, tracing, HAR, screenshot or secret serialization is used.
  const closeBrowser = async () => {
    if (!server) return;
    const child = server.process();
    const exited = child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve() : new Promise(resolve => child.once("exit", resolve));
    // WebKit can report child exit before the remote connection delivers its
    // disconnect event. Await both independently, without assuming event order.
    const disconnected = browser?.isConnected()
      ? once(browser, "disconnected", { signal: AbortSignal.timeout(30_000) })
      : Promise.resolve();
    await Promise.all([server.close(), exited, disconnected]);
    if (child.exitCode === null && child.signalCode === null) throw new Error("Browser process survived");
    if (browser?.isConnected()) throw new Error("Browser connection survived");
    previousProcess = child;
    server = undefined;
  };
  const launchBrowser = async () => {
    if (server || (previousProcess && previousProcess.exitCode === null &&
        previousProcess.signalCode === null)) throw new Error("Creator process still alive");
    server = await engines[name].launchServer({
      headless: true, executablePath, timeout: 30_000,
      ...(name === "chromium" ? { args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}),
    });
    if (previousProcess && server.process().pid === previousProcess.pid) {
      throw new Error("Distinct browser process required");
    }
    browser = await engines[name].connect(server.wsEndpoint(), { timeout: 30_000 });
    return browser;
  };
  let stage = "launch";
  try {
    await launchBrowser();
    stage = "isolation negative control";
    await checkRecoveryGuards(browser, bundle);
    stage = "separate-context recovery";
    const result = await checkRecoveryBrowser(browser, bundle);
    stage = "full-process restart recovery";
    const restarted = await checkRecoveryBrowser(browser, bundle, async () => {
      await closeBrowser();
      return launchBrowser();
    });
    stage = "fresh-process shutdown";
    const version = browser.version();
    await closeBrowser();
    passes++;
    console.log(`${name} ${version}: PASS (separate-context and full-process restart recovery; ` +
      `creator process exited before fresh launch; exact fixed content; ` +
      `${result.rejectionCases}/${restarted.rejectionCases} rejections; quiet recovery; ` +
      `no identity/service-state restoration; isolation negative controls passed; synthetic memory-only hand-off, ` +
      `not secure backup export/import or physical-device custody evidence)`);
  } catch {
    // Never print automation errors: evaluation arguments can contain secrets.
    console.error(`${name}: FAIL (${stage}; details suppressed to avoid material disclosure)`);
    failures++;
  } finally {
    try { await closeBrowser(); }
    catch {
      console.error(`${name}: FAIL (browser cleanup; details suppressed to avoid material disclosure)`);
      failures++;
    }
  }
}
if (!passes) { console.error("No native browser recovery was verified"); failures++; }
if (failures) process.exitCode = 1;
