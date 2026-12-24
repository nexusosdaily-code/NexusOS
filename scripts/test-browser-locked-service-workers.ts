import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chromium, firefox, webkit } from "playwright-core";
import { runNativeServiceWorkerControl, type NativeControl } from "../tests/browser/locked-packages/native-service-worker-control";

const engines = { chromium, firefox, webkit };
const requested = process.argv.slice(2);
if (!requested.length) requested.push("chromium");
for (const name of requested) assert.ok(Object.hasOwn(engines, name), `Unknown browser: ${name}`);
let failed = false;
for (const name of requested) {
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let controlsPassed = false;
  let version = "";
  const successLines: string[] = [];
  try {
    browser = await engines[name as keyof typeof engines].launch({
      ...(name === "chromium" ? {
        ...(existsSync("/repl/tools/bin/chromium") ? { executablePath: "/repl/tools/bin/chromium" } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      } : {}),
    }).catch(cause => {
      throw new Error(`Requested ${name} unavailable; install its Playwright browser and host libraries. Not a pass.`, { cause });
    });
    version = browser.version();
    // Gate every blocking claim on actual native execution and a message reply.
    await runNativeServiceWorkerControl(browser, "positive");
    successLines.push(`PASS ${name} ${version} native positive: worker executed, replied and unregistered`);
    let controlFailed = false;
    for (const control of ["sensitivity", "context-only", "csp-only", "sentinel-http", "sentinel-websocket"] as NativeControl[]) {
      try {
        const evidence = await runNativeServiceWorkerControl(browser, control);
        if (control.startsWith("sentinel-")) {
          assert.ok(evidence && "sentinelSupported" in evidence);
          successLines.push(evidence.sentinelSupported
            ? `PASS ${name} ${version} native ${control}: one independent arrival bypassed page routing; zero-arrival verdict rejected`
            : `UNSUPPORTED ${name} ${version} native ${control}: WebSocket absent in native service worker; no upgrade-accounting pass claimed`);
        } else {
          successLines.push(`PASS ${name} ${version} native ${control}: ${evidence?.outcome ?? "allowed registration rejected by blocked verdict"}; zero independent sentinel arrivals`);
        }
      } catch (error) {
        controlFailed = true;
        console.error(`FAIL ${name} native ${control}. Not a pass.`, error);
      }
    }
    controlsPassed = !controlFailed;
  } catch (error) {
    failed = true;
    console.error(`FAIL ${name} native service-worker prerequisite/positive control. Not a pass.`, error);
  } finally {
    try { await browser?.close(); }
    catch (error) {
      failed = true;
      controlsPassed = false;
      successLines.length = 0;
      console.error(`FAIL ${name} browser cleanup`, error);
    }
  }
  for (const line of successLines) console.log(line);
  if (!controlsPassed) { failed = true; continue; }
  // Run the real entrypoint, with its real policy and package fixture. No copied
  // guard, stand-in engine, app workflow, .env file or participant profile.
  try {
    const result = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, [
        "node_modules/tsx/dist/cli.mjs", "scripts/test-browser-locked-packages.ts", name,
      ], { stdio: "inherit", timeout: 90_000 });
      child.once("error", reject);
      child.once("close", resolve);
    });
    assert.equal(result, 0, "Real package runner must exit successfully");
    console.log(`PASS ${name} ${version} native service-worker: positive execution, registration and sentinel sensitivity controls, context-only block, CSP-only block and fresh combined real-runner policy (WebSocket support reported separately)`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${name} real package-runner service-worker policy. Not a pass.`, error);
  }
}
if (failed) process.exitCode = 1;
