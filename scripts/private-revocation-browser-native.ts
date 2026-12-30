/** Linux-only owned native-pipe lifecycle for Firefox and Playwright WebKit. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, readlink, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { firefox, webkit, type BrowserContext } from "playwright-core";
import { bounded, BrowserCleanupUnverified } from "./private-revocation-browser-process";
import { measureNativeWebKitVersion } from "./private-revocation-browser-version";

type Identity = { pid: number; parent: number; start: string; executable: string; args: string[];
  file: { dev: number; ino: number } };
type Record = { supervisorPid: number; browserPid: number; state: string;
  code?: number | null; signal?: NodeJS.Signals | null };

export async function processIdentity(pid: number): Promise<Identity> {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  const path = `/proc/${pid}`;
  const [status, executable, command, file] = await Promise.all([
    readFile(join(path, "stat"), "utf8"), readlink(join(path, "exe")),
    readFile(join(path, "cmdline"), "utf8"),
    stat(join(path, "exe")),
  ]);
  const fields = status.slice(status.lastIndexOf(")") + 2).trim().split(/\s+/);
  assert.notEqual(fields[0], "Z", "A zombie is not a live browser");
  return { pid, parent: Number(fields[1]), start: fields[19], executable,
    args: command.split("\0").filter(Boolean), file: { dev: file.dev, ino: file.ino } };
}

export function verifyNativeOwnership(
  engine: "firefox" | "webkit", profile: string, runnerPid: number,
  record: Record, supervisor: Identity, browser: Identity, nativeDirectory: string,
) {
  assert.equal(record.state, "running");
  assert.equal(supervisor.pid, record.supervisorPid);
  assert.equal(supervisor.parent, runnerPid, "Supervisor must be our direct child");
  assert.equal(browser.pid, record.browserPid);
  assert.equal(browser.parent, supervisor.pid, "Native browser must be the supervisor's exact child");
  // pw_run.sh must exec MiniBrowser, not leave a surviving browser below a shell.
  assert.ok(engine === "firefox" ? /^(firefox|firefox-bin)$/.test(basename(browser.executable))
    : basename(browser.executable) === "MiniBrowser", "Must own the native browser, not a launcher shell");
  assert.ok(browser.executable.startsWith(`${nativeDirectory}/`), "Native binary must belong to this engine installation");
  if (engine === "firefox") {
    assert.equal(browser.args.filter(arg => arg === "-profile").length, 1);
    assert.equal(browser.args[browser.args.indexOf("-profile") + 1], profile);
    assert.ok(browser.args.includes("-juggler-pipe"));
  } else {
    assert.deepEqual(browser.args.filter(arg => arg.startsWith("--user-data-dir")), [`--user-data-dir=${profile}`]);
    assert.ok(browser.args.includes("--inspector-pipe"));
  }
}

export async function launchNativeRevocationProfile(
  engine: "firefox" | "webkit", executablePath: string, profile: string,
) {
  assert.equal(process.platform, "linux", "Native ownership verification requires Linux /proc");
  assert.equal((await stat(profile)).mode & 0o777, 0o700);
  // Keep lifecycle metadata outside the browser profile. Each launch gets fresh
  // owner-only metadata; a stale record can never identify a reopened process.
  const control = await mkdtemp(join(dirname(profile), "process-"));
  assert.equal((await stat(control)).mode & 0o777, 0o700);
  const metadata = join(control, "lifecycle.json"), launcher = join(control, "launch.cjs");
  const helper = fileURLToPath(new URL("./private-revocation-browser-supervisor.cjs", import.meta.url));
  await writeFile(launcher, `#!${process.execPath}\nrequire(${JSON.stringify(helper)}).supervise(` +
    `${JSON.stringify({ executablePath: resolve(executablePath), metadata })}, process.argv.slice(2));\n`, { mode: 0o700 });
  let context: BrowserContext | undefined, identity: Identity | undefined, supervisor: Identity | undefined;
  let stopped = false;
  async function record(): Promise<Record> { return JSON.parse(await readFile(metadata, "utf8")); }
  async function absent(pid: number) {
    assert.throws(() => process.kill(pid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH",
      "Owned PID must be absent before profile reuse");
  }
  async function exit() {
    const outcome = await bounded((async () => {
      for (;;) {
        const value = await record();
        if (value.state === "exited") return value;
        await delay(20);
      }
    })());
    assert.equal(outcome.browserPid, identity!.pid);
    assert.equal(outcome.supervisorPid, supervisor!.pid);
    await bounded((async () => {
      for (;;) {
        try { process.kill(supervisor!.pid, 0); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
          throw error;
        }
        await delay(20);
      }
    })());
    await absent(identity!.pid); await absent(supervisor!.pid);
    if (context!.browser()!.isConnected()) {
      await bounded(new Promise<void>(resolve => context!.browser()!.once("disconnected", () => resolve())));
    }
    assert.equal(context!.browser()!.isConnected(), false);
    assert.equal(context!.pages().length, 0);
    return { code: outcome.code, signal: outcome.signal };
  }
  async function killOwned() {
    const current = await processIdentity(identity!.pid);
    assert.deepEqual(current, identity, "Never signal a reused or changed PID");
    assert.deepEqual(await processIdentity(supervisor!.pid), supervisor);
    process.kill(identity!.pid, "SIGKILL");
  }
  async function dispose() {
    if (identity && supervisor && context) {
      const value = await record();
      if (value.state === "running") await killOwned();
      await exit();
    } else {
      // Playwright must finish its failed-launch cleanup before this returns.
      const value = await record().catch(() => undefined);
      if (value?.browserPid) await absent(value.browserPid);
      if (value?.supervisorPid) await absent(value.supervisorPid);
    }
    await rm(control, { recursive: true, force: true });
  }
  try {
    context = await ({ firefox, webkit })[engine].launchPersistentContext(profile, {
      executablePath: launcher, headless: true, timeout: 15_000,
      serviceWorkers: "block", acceptDownloads: false,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    const value = await record();
    supervisor = await processIdentity(value.supervisorPid);
    identity = await processIdentity(value.browserPid);
    verifyNativeOwnership(engine, profile, process.pid, value, supervisor, identity,
      dirname(await realpath(executablePath)));
    const browser = context.browser()!;
    const measuredVersion = engine === "webkit"
      ? await measureNativeWebKitVersion(identity.executable, identity) : browser.version();
    assert.deepEqual(await processIdentity(identity.pid), identity,
      "Native process identity must survive version measurement");
    context.setDefaultTimeout(10_000); context.setDefaultNavigationTimeout(10_000);
    return {
      browser, context, measuredVersion, pid: identity.pid, dispose,
      async terminateForTest() {
        assert.equal(stopped, false, "Browser already stopped");
        await killOwned();
        assert.deepEqual(await exit(), { code: null, signal: "SIGKILL" },
          "Crash requires actual native-child SIGKILL, not disconnect or reload");
        stopped = true;
      },
      async stop() {
        assert.equal(stopped, false, "Browser already stopped");
        await bounded(context!.close());
        assert.deepEqual(await exit(), { code: 0, signal: null }, "Clean restart requires a zero exit");
        stopped = true;
      },
    };
  } catch (error) {
    if (context) await bounded(context.close()).catch(() => {});
    try { await dispose(); } catch { throw new BrowserCleanupUnverified(); }
    if (error instanceof BrowserCleanupUnverified) throw error;
    throw new Error("Synthetic native browser process bootstrap refused");
  }
}
