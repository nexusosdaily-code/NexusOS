/** Owned-process, disposable-profile lifecycle. Never opens real profiles. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser } from "playwright-core";

export class BrowserCleanupUnverified extends Error {
  constructor() { super("Owned browser exit unverified; preserve disposable profiles"); }
}

export async function bounded<T>(promise: Promise<T>, ms = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Synthetic browser deadline exceeded")), ms);
    })]);
  } finally { clearTimeout(timer); }
}

export async function launchRevocationProfile(executablePath: string, profile: string,
  engine: "chromium" | "firefox" | "webkit" = "chromium") {
  assert.equal((await stat(profile)).mode & 0o777, 0o700);
  if (engine !== "chromium") {
    const { launchNativeRevocationProfile } = await import("./private-revocation-browser-native");
    return launchNativeRevocationProfile(engine, executablePath, profile);
  }
  // This is only rendezvous metadata, not IndexedDB/key material. Remove stale
  // metadata before relaunch so an old endpoint cannot masquerade as a restart.
  await rm(join(profile, "DevToolsActivePort"), { force: true });
  const child = spawn(executablePath, [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage",
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
    `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update",
    "--disable-sync", "--disable-default-apps", "--disable-extensions",
    "--disable-client-side-phishing-detection", "--metrics-recording-only",
    "--password-store=basic", "--enable-automation", "--noerrdialogs",
    "--disable-features=MediaRouter,OptimizationHints,Translate,AutofillServerCommunication",
    "about:blank",
  ], { stdio: "ignore" });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", () => reject(new Error("Synthetic browser launch refused")));
  });
  void exited.catch(() => {}); // No unhandled spawn error while polling metadata.
  let browser: Browser | undefined, stopped = false;
  function assertExited() {
    assert.ok(child.pid);
    assert.throws(() => process.kill(child.pid!, 0),
      (error: NodeJS.ErrnoException) => error.code === "ESRCH",
      "Owned browser PID must no longer exist before profile reuse");
  }
  async function dispose() {
    if (!stopped && child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    await bounded(exited);
    assertExited();
    if (browser?.isConnected()) await bounded(browser.close());
  }
  try {
    const endpoint = await bounded((async () => {
      while (child.pid && child.exitCode === null && child.signalCode === null) {
        let metadata = "";
        try { metadata = await readFile(join(profile, "DevToolsActivePort"), "utf8"); } catch {}
        const lines = metadata.trim().split("\n"), port = Number(lines[0]);
        if (metadata.length <= 256 && lines.length === 2 && Number.isInteger(port) && port > 0 &&
            port < 65536 && /^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(lines[1])) {
          return `ws://127.0.0.1:${port}${lines[1]}`;
        }
        await delay(40);
      }
      throw new Error("Synthetic browser exited before bootstrap");
    })());
    browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 });
    const session = await browser.newBrowserCDPSession();
    const info = await session.send("SystemInfo.getProcessInfo");
    assert.equal(info.processInfo.find(process => process.type === "browser")?.id, child.pid,
      "Automation must attach to the exact owned browser child");
    await session.detach();
    assert.equal(browser.contexts().length, 1);
    const context = browser.contexts()[0];
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(10_000);
    return {
      browser, context, measuredVersion: browser.version(), pid: child.pid!, dispose,
      async terminateForTest() {
        assert.equal(stopped, false, "Browser already stopped");
        assert.equal(child.exitCode, null);
        assert.equal(child.signalCode, null);
        assert.equal(child.kill("SIGKILL"), true, "Only terminate the directly owned child");
        const outcome = await bounded(exited);
        assert.deepEqual(outcome, { code: null, signal: "SIGKILL" },
          "Crash test requires actual signal termination, never clean shutdown");
        assertExited();
        if (browser!.isConnected()) {
          await bounded(new Promise<void>(resolve => browser!.once("disconnected", () => resolve())));
        }
        assert.equal(browser!.isConnected(), false);
        stopped = true;
      },
      async stop() {
        assert.equal(stopped, false, "Browser already stopped");
        const disconnected = browser!.isConnected()
          ? new Promise<void>(resolve => browser!.once("disconnected", () => resolve())) : Promise.resolve();
        if (child.exitCode === null && child.signalCode === null) {
          const closeSession = await browser!.newBrowserCDPSession();
          // Some engines acknowledge close only by disconnecting. Actual clean
          // OS-process exit AND automation disconnect remain mandatory below.
          await bounded(closeSession.send("Browser.close")).catch(() => {});
        }
        const [outcome] = await bounded(Promise.all([exited, disconnected]));
        assert.deepEqual(outcome, { code: 0, signal: null }, "Restart requires clean exit, never forced kill");
        assertExited();
        assert.equal(browser!.isConnected(), false);
        assert.equal(context.pages().length, 0);
        stopped = true;
      },
    };
  } catch {
    try { await dispose(); } catch { throw new BrowserCleanupUnverified(); }
    throw new Error("Synthetic browser process bootstrap refused");
  }
}
