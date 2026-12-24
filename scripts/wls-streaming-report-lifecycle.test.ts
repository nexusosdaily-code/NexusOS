import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, chmod, readlink } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertBrowserBenchmark, assertEngineInventory } from "./wls-streaming-browser-evidence";

// No app/server imports, production connections, browser mocks or engine skips.
// All children have an allowlisted host environment and disposable report paths.
const root = resolve(import.meta.dirname, "..");
const fixture = resolve(root, "scripts/fixtures/wls-streaming-report-attempt.mjs");
type Stage = {
  stage: string; pid?: number; origin?: string; attemptId?: string;
  error?: string; completedEngines?: string[]; text?: string;
};
type Entry = { pid: number; parent: number; group: number; state: string };
type Options = {
  directory: string; args?: string[]; entryPoint?: string; deadlineMs?: number;
  pause?: string; stopNative?: boolean; missingFirefox?: boolean;
  storageFault?: { phase: "initial" | "final"; kind: "directory" | "unwritable" | "partial" };
};
let workspace: string;
let priorPass: any;

async function processTable(): Promise<Entry[]> {
  const entries = await readdir("/proc");
  const table = await Promise.all(entries.filter(name => /^\d+$/.test(name)).map(async name => {
    try {
      const stat = await readFile(`/proc/${name}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return { pid: Number(name), parent: Number(fields[1]), group: Number(fields[2]), state: fields[0] };
    } catch (error) {
      if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
      throw error;
    }
  }));
  return table.filter((entry): entry is Entry => entry !== null);
}

function descendants(table: Entry[], pid: number) {
  const ids = new Set([pid]);
  let size: number;
  do {
    size = ids.size;
    for (const entry of table) if (ids.has(entry.parent)) ids.add(entry.pid);
  } while (size !== ids.size);
  return table.filter(entry => ids.has(entry.pid) && entry.state !== "Z");
}

function killGroup(pid: number) {
  try { process.kill(-pid, "SIGKILL"); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

function attempt(options: Options) {
  const env = Object.fromEntries([
    "HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG",
    // Only host-library evaluation needs Nix settings, never native browsers.
    "NIX_PATH", "NIX_CONFIG", "NIX_SSL_CERT_FILE", "SSL_CERT_FILE",
  ].filter(key => process.env[key]).map(key => [key, process.env[key]!]));
  const child = spawn(resolve(root, "node_modules/.bin/node"), ["--import", "tsx", fixture, JSON.stringify(options)], {
    cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...env, HASH_AUDIT_PRIVATE_SENTINEL: "synthetic-not-a-secret",
      ...(options.missingFirefox ? { PLAYWRIGHT_BROWSERS_PATH: resolve(options.directory, "empty-browser-cache") } : {}) },
  });
  let output = "", emergencyExpired = false;
  const stages: Stage[] = [];
  const owned = new Set<number>();
  child.stdout.on("data", data => { output += data; });
  child.stderr.on("data", data => { output += data; });
  child.on("message", (message: Stage) => {
    stages.push(message);
    if (message.pid) owned.add(message.pid);
  });
  const closed = once(child, "close").then(([code, signal]) => ({ code, signal }));
  const cleanup = async () => {
    // Emergency cleanup is never evidence of a passing native deadline.
    const table = await processTable();
    for (const pid of owned) {
      for (const entry of descendants(table, pid)) {
        try { process.kill(entry.pid, "SIGKILL"); } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        }
      }
      killGroup(pid);
    }
    killGroup(child.pid!);
    await closed;
  };
  const emergency = setTimeout(() => {
    emergencyExpired = true;
    void cleanup();
  }, 85_000);
  return {
    child, closed, stages,
    get output() { return output; },
    async stage(name: string) {
      const seen = stages.find(item => item.stage === name);
      if (seen) return seen;
      let listener: (message: Stage) => void;
      let timer: ReturnType<typeof setTimeout>;
      try {
        // Race readiness against exit, with no orphan polling timers.
        return await Promise.race([
          new Promise<Stage>((resolve, reject) => {
            listener = message => { if (message.stage === name) resolve(message); };
            child.on("message", listener);
            timer = setTimeout(() => reject(new Error(`No ${name} stage:\n${output}`)), 12_000);
          }),
          closed.then(() => { throw new Error(`Exited before ${name}:\n${output}`); }),
        ]);
      } finally { child.off("message", listener!); clearTimeout(timer!); }
    },
    async exit(code: number) {
      const exit = await closed;
      expect(emergencyExpired, output).toBe(false);
      expect(exit, output).toEqual({ code, signal: null });
    },
    async finish(code: number) {
      await this.exit(code);
      return JSON.parse(await readFile(resolve(options.directory, "result.json"), "utf8"));
    },
    async dispose() { clearTimeout(emergency); await cleanup(); },
  };
}

async function seeded(name: string) {
  const directory = resolve(workspace, name);
  await mkdir(directory);
  await writeFile(resolve(directory, "result.json"), JSON.stringify(priorPass));
  return directory;
}

async function readReport(directory: string) {
  return JSON.parse(await readFile(resolve(directory, "result.json"), "utf8"));
}

async function requireReleased(observed: Entry[], origin: string) {
  const until = Date.now() + 3_000;
  let remaining: Entry[];
  do {
    const table = await processTable();
    remaining = table.filter(entry => entry.state !== "Z" &&
      observed.some(old => old.pid === entry.pid || old.pid === entry.group));
    if (remaining.length) await new Promise(resolve => setTimeout(resolve, 25));
  } while (remaining.length && Date.now() < until);
  expect(remaining!, "Native children survived; emergency cleanup has not run").toEqual([]);
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(Number(new URL(origin).port), "127.0.0.1", resolve);
    });
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

function requireRealPass(report: any) {
  expect(report.status).toBe("PASS");
  expect(report.fullMatrix).toBe(false);
  expect(report.requestedEngines).toEqual(["chromium"]);
  assertEngineInventory(report.results, ["chromium"]);
  const result = report.results[0];
  expect(result.version).toMatch(/^\d+\./);
  const expected = createHash("sha256").update(
    Uint8Array.from({ length: 4 * 1024 * 1024 }, (_, i) => i % 251)).digest("hex");
  assertBrowserBenchmark(result, 4 * 1024 * 1024, 3, expected);
  expect(result.policy.violations).toEqual(expect.arrayContaining(["connect-src", "worker-src"]));
}

async function requireNoAttemptPass(directory: string, attemptId: string) {
  try {
    const text = await readFile(resolve(directory, "result.json"), "utf8");
    let report: any;
    try { report = JSON.parse(text); } catch (error) {
      // A partially written document cannot be consumed as valid audit evidence.
      if (!(error instanceof SyntaxError)) throw error;
      expect(text.length).toBeGreaterThan(0);
      return;
    }
    expect(report.status === "PASS" && report.attemptId === attemptId).toBe(false);
  } catch (error) {
    // A directory destination is also unusable as a successful report.
    if ((error as NodeJS.ErrnoException).code !== "EISDIR") throw error;
  }
}

async function requireStorageRecovery(directory: string, failedAttemptId: string) {
  // Repair only this disposable destination; leave its old report in place so
  // the retry must invalidate it rather than starting from a fresh directory.
  await chmod(directory, 0o700);
  await rm(resolve(directory, `attempt-${failedAttemptId}.json.tmp`), { recursive: true, force: true });
  const run = attempt({ directory, pause: "validate" });
  try {
    await run.stage("validate");
    const running = await readReport(directory);
    expect(running).toEqual({ status: "RUNNING", attemptId: expect.any(String) });
    expect(running.attemptId).not.toBe(failedAttemptId);
    expect(running.attemptId).not.toBe(priorPass.attemptId);
    run.child.send({ resume: "validate" });
    const ready = await run.stage("page");
    const observed = descendants(await processTable(), ready.pid!);
    expect(observed.length).toBeGreaterThan(1);
    const nativeEnv = await readFile(`/proc/${ready.pid}/environ`, "utf8");
    expect(nativeEnv).not.toContain("HASH_AUDIT_PRIVATE_SENTINEL");
    expect(nativeEnv).not.toMatch(/(?:DATABASE_URL|SESSION_SECRET|Blink_API|COINOS_TOKEN)=/);
    const report = await run.finish(0);
    requireRealPass(report);
    expect(report.attemptId).toBe(running.attemptId);
    expect(Object.keys(report).sort()).toEqual(
      ["status", "attemptId", "requestedEngines", "fullMatrix", "results"].sort());
    expect(run.output).toContain("chromium: PASS");
    await requireReleased(observed, ready.origin!);
  } finally { await run.dispose(); }
}

describe.sequential("native streaming audit report lifecycle", () => {
  beforeAll(async () => {
    await mkdir(resolve(root, "generated-artifacts"), { recursive: true });
    workspace = await mkdtemp(resolve(root, "generated-artifacts/hash-report-lifecycle-"));
    const directory = resolve(workspace, "baseline");
    const run = attempt({ directory });
    try {
      priorPass = await run.finish(0);
      requireRealPass(priorPass);
    } finally { await run.dispose(); }
  }, 90_000);
  afterAll(async () => { if (workspace) await rm(workspace, { recursive: true, force: true }); });

  it.each(["directory", "unwritable", "partial"] as const)(
    "fails before setup on initial %s storage failure, then recovers at the same destination", async kind => {
      const directory = await seeded(`storage-initial-${kind}`);
      const run = attempt({ directory, storageFault: { phase: "initial", kind } });
      let failedAttemptId: string;
      try {
        await run.exit(1);
        const writes = run.stages.filter(item => item.stage.startsWith("report:"));
        expect(writes).toEqual([{ stage: "report:RUNNING", attemptId: expect.any(String) }]);
        expect(writes[0].attemptId).not.toBe(priorPass.attemptId);
        failedAttemptId = writes[0].attemptId!;
        await requireNoAttemptPass(directory, writes[0].attemptId!);
        expect(run.stages.some(item => ["validate", "bundle", "launch", "launched", "page"].includes(item.stage))).toBe(false);
        expect(run.output).not.toContain(": PASS");
        expect(run.output).toContain(kind === "directory" ? "EISDIR" :
          kind === "unwritable" ? "EACCES" : "ENOSPC");
        // Atomic persistence leaves old evidence intact, never credited to the
        // failed attempt, even after a partially written temporary document.
        expect(await readReport(directory)).toEqual(priorPass);
        if (kind === "partial") {
          expect(run.stages.find(item => item.stage === "partial-write")?.text).toMatch(/"status": "RUNNING"/);
        }
      } finally { await run.dispose(); await chmod(directory, 0o700); }
      await requireStorageRecovery(directory, failedAttemptId!);
    }, 90_000);

  it.each(["directory", "unwritable", "partial"] as const)(
    "fails closed on final %s storage failure, then recovers at the same destination", async kind => {
      const directory = await seeded(`storage-final-${kind}`);
      const run = attempt({ directory, storageFault: { phase: "final", kind } });
      let failedAttemptId: string;
      try {
        const ready = await run.stage("page");
        const observed = descendants(await processTable(), ready.pid!);
        expect(observed.length).toBeGreaterThan(1);
        const nativeEnv = await readFile(`/proc/${ready.pid}/environ`, "utf8");
        expect(nativeEnv).not.toContain("HASH_AUDIT_PRIVATE_SENTINEL");
        expect(nativeEnv).not.toMatch(/(?:DATABASE_URL|SESSION_SECRET|Blink_API|COINOS_TOKEN)=/);
        expect((await fetch(ready.origin!)).status).toBe(200);
        const running = await readReport(directory);
        expect(running).toEqual({ status: "RUNNING", attemptId: expect.any(String) });
        expect(running.attemptId).not.toBe(priorPass.attemptId);
        failedAttemptId = running.attemptId;
        run.child.send("continue-storage");
        await run.stage("storage-armed");
        await run.exit(1);
        // Both successful-result persistence and the subsequent FAIL write must
        // encounter the fault; an engine log alone is not a persisted audit PASS.
        expect(run.stages.filter(item => item.stage.startsWith("report:"))).toEqual(
          ["RUNNING", "PASS", "FAIL"].map(status => ({
            stage: `report:${status}`, attemptId: running.attemptId,
          })));
        expect(run.output).toContain("chromium: PASS");
        expect(run.output).toContain(kind === "directory" ? "EISDIR" :
          kind === "unwritable" ? "EACCES" : "ENOSPC");
        await requireNoAttemptPass(directory, running.attemptId);
        expect(await readReport(directory)).toEqual(running);
        if (kind === "partial") {
          expect(run.stages.filter(item => item.stage === "partial-write").map(item => item.text)).toEqual([
            expect.stringMatching(/"status": "PASS"/), expect.stringMatching(/"status": "FAIL"/),
          ]);
        }
        await requireReleased(observed, ready.origin!);
      } finally {
        await run.dispose();
        await chmod(directory, 0o700);
      }
      await requireStorageRecovery(directory, failedAttemptId!);
    }, 90_000);

  it.each(["unwritable", "partial"] as const)(
    "keeps a native benchmark rejection failed when FAIL persistence is %s", async kind => {
      const directory = await seeded(`benchmark-and-storage-${kind}`);
      const entryPoint = resolve(directory, "pending.js");
      await writeFile(entryPoint, "window.benchmarkResult = new Promise(() => {});");
      const run = attempt({
        directory, entryPoint, deadlineMs: 6_000, storageFault: { phase: "final", kind },
      });
      try {
        const ready = await run.stage("page");
        const observed = descendants(await processTable(), ready.pid!);
        expect(observed.length).toBeGreaterThan(1);
        expect(observed.some(entry => entry.pid === ready.pid)).toBe(true);
        const nativeEnv = await readFile(`/proc/${ready.pid}/environ`, "utf8");
        expect(nativeEnv).not.toContain("HASH_AUDIT_PRIVATE_SENTINEL");
        expect(nativeEnv).not.toMatch(/(?:DATABASE_URL|SESSION_SECRET|Blink_API|COINOS_TOKEN)=/);
        expect((await fetch(ready.origin!)).status).toBe(200);
        const running = await readReport(directory);
        expect(running).toEqual({ status: "RUNNING", attemptId: expect.any(String) });
        expect(running.attemptId).not.toBe(priorPass.attemptId);
        run.child.send("continue-storage");
        await run.stage("storage-armed");
        await run.exit(1);
        // The actual benchmark deadline rejected first, independently of the
        // storage failure. Neither an engine PASS nor a PASS write was reached.
        expect(run.stages.filter(item => item.stage === "benchmark-rejected")).toEqual([{
          stage: "benchmark-rejected", completedEngines: [],
          error: "Error: chromium: benchmark deadline exceeded",
        }]);
        expect(run.stages.filter(item => item.stage.startsWith("report:"))).toEqual(
          ["RUNNING", "FAIL"].map(status => ({
            stage: `report:${status}`, attemptId: running.attemptId,
          })));
        expect(run.output).not.toContain(": PASS");
        expect(run.output).toContain(kind === "unwritable" ? "EACCES" : "ENOSPC");
        if (kind === "partial") {
          expect(run.stages.filter(item => item.stage === "partial-write")).toEqual([{
            stage: "partial-write", text: expect.stringMatching(/"status": "FAIL"/),
          }]);
        }
        await requireNoAttemptPass(directory, running.attemptId);
        expect(await readReport(directory)).toEqual(running);
        const privateReport = JSON.parse(await readFile(
          resolve(directory, `attempt-${running.attemptId}.json`), "utf8"));
        expect(privateReport).toEqual(running);
        await requireReleased(observed, ready.origin!);
      } finally { await run.dispose(); await chmod(directory, 0o700); }
    }, 20_000);

  it.each(["validate", "bundle", "launch"])("invalidates old PASS before %s, even when SIGKILL prevents final reporting", async pause => {
    const directory = await seeded(`interrupted-${pause}`);
    const run = attempt({ directory, pause });
    try {
      await run.stage(pause);
      const running = await readReport(directory);
      expect(running).toEqual({ status: "RUNNING", attemptId: expect.any(String) });
      expect(running.attemptId).not.toBe(priorPass.attemptId);
      killGroup(run.child.pid!);
      expect(await run.closed).toEqual({ code: null, signal: "SIGKILL" });
      expect(await readReport(directory)).toEqual(running);
      expect(run.output).not.toContain(": PASS");
    } finally { await run.dispose(); }
  }, 15_000);

  it.each(["validation", "bundling"])("writes new FAIL rather than old PASS on %s failure", async failure => {
    const directory = await seeded(`failed-${failure}`);
    const run = attempt({
      directory,
      ...(failure === "validation" ? { args: ["unknown-engine"] } :
        { entryPoint: resolve(directory, "missing-entry.ts") }),
    });
    try {
      const report = await run.finish(1);
      expect(report.status).toBe("FAIL");
      expect(report.attemptId).not.toBe(priorPass.attemptId);
      expect(report.completedEngines).toEqual([]);
      expect(report.error).toContain(failure === "validation" ? "Invalid engine selection" : "Could not resolve");
      expect(run.stages.some(item => item.stage === "launch")).toBe(false);
    } finally { await run.dispose(); }
  }, 15_000);

  it.each(["RUNNING", "FAIL"])("an older real PASS cannot replace a newer process's %s evidence", async status => {
    const directory = await seeded(`competing-${status}`);
    const older = attempt({ directory, pause: "bundle" });
    let newer: ReturnType<typeof attempt> | undefined;
    try {
      await older.stage("bundle");
      const oldRunning = await readReport(directory);
      expect(oldRunning.status).toBe("RUNNING");
      const oldTarget = await readlink(resolve(directory, "result.json"));
      newer = attempt({ directory, pause: "validate", args: ["unknown-engine"] });
      await newer.stage("validate");
      const newRunning = await readReport(directory);
      expect(newRunning).toEqual({ status: "RUNNING", attemptId: expect.any(String) });
      expect(newRunning.attemptId).not.toBe(oldRunning.attemptId);
      const newTarget = await readlink(resolve(directory, "result.json"));
      expect(newTarget).not.toBe(oldTarget);
      expect(older.child.pid).not.toBe(newer.child.pid);
      if (status === "FAIL") {
        newer.child.send({ resume: "validate" });
        const failed = await newer.finish(1);
        expect(failed).toMatchObject({ status: "FAIL", attemptId: newRunning.attemptId,
          completedEngines: [], error: expect.stringContaining("Invalid engine selection") });
      }
      const authoritative = await readFile(resolve(directory, "result.json"), "utf8");
      expect(JSON.parse(authoritative).status).toBe(status);
      older.child.send({ resume: "bundle" });
      const ready = await older.stage("page");
      const observed = descendants(await processTable(), ready.pid!);
      expect(observed.length).toBeGreaterThan(1);
      await older.finish(0);
      expect(older.output).toContain("chromium: PASS");
      // The slower attempt really passed, but only its private report changed.
      const oldPass = JSON.parse(await readFile(resolve(directory, oldTarget), "utf8"));
      requireRealPass(oldPass);
      expect(oldPass.attemptId).toBe(oldRunning.attemptId);
      expect(await readlink(resolve(directory, "result.json"))).toBe(newTarget);
      expect(await readFile(resolve(directory, "result.json"), "utf8")).toBe(authoritative);
      await requireReleased(observed, ready.origin!);
      if (status === "RUNNING") {
        newer.child.send({ resume: "validate" });
        expect(await newer.finish(1)).toMatchObject({ status: "FAIL", attemptId: newRunning.attemptId });
      }
      expect(newer.stages.some(item => item.stage === "launch")).toBe(false);
    } finally {
      await Promise.all([older.dispose(), newer?.dispose()]);
    }
  }, 90_000);

  it("never skips unavailable Firefox or promotes an earlier Chromium PASS to matrix success", async () => {
    const directory = await seeded("unavailable-firefox");
    const run = attempt({ directory, args: ["chromium", "firefox", "webkit"], missingFirefox: true });
    try {
      const report = await run.finish(1);
      expect(report).toMatchObject({ status: "FAIL", requestedEngines: ["chromium", "firefox", "webkit"],
        completedEngines: ["chromium"] });
      expect(report.attemptId).not.toBe(priorPass.attemptId);
      expect(report.error).toMatch(/Executable doesn't exist.*empty-browser-cache/s);
      expect(run.output).toContain("chromium: PASS");
      expect(run.output).toContain("Starting native firefox");
      expect(run.output).not.toMatch(/firefox: PASS|Starting native webkit|skip/i);
    } finally { await run.dispose(); }
  }, 90_000);

  it.each(["no-result", "pending-result", "stopped-native"])("fails closed and releases actual native children for %s", async hang => {
    const directory = await seeded(hang);
    const entryPoint = resolve(directory, "hang.js");
    await writeFile(entryPoint, hang === "no-result" ? "document.title = 'No result';" :
      "window.benchmarkResult = new Promise(() => {});");
    const run = attempt({ directory, entryPoint, deadlineMs: 6_000, stopNative: hang === "stopped-native" });
    let observed: Entry[] = [];
    try {
      const ready = await run.stage(hang === "stopped-native" ? "stopped" : "page");
      observed = descendants(await processTable(), ready.pid!);
      expect(observed.length).toBeGreaterThan(1);
      expect(observed.some(entry => entry.pid === ready.pid)).toBe(true);
      const nativeEnv = await readFile(`/proc/${ready.pid}/environ`, "utf8");
      expect(nativeEnv).not.toContain("HASH_AUDIT_PRIVATE_SENTINEL");
      expect(nativeEnv).not.toMatch(/(?:DATABASE_URL|SESSION_SECRET|Blink_API|COINOS_TOKEN)=/);
      const response = await fetch(ready.origin!);
      expect(response.headers.get("Content-Security-Policy")).toBe(
        "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      expect((await readReport(directory)).status).toBe("RUNNING");
      const report = await run.finish(1);
      expect(report.status).toBe("FAIL");
      expect(report.attemptId).not.toBe(priorPass.attemptId);
      expect(report.completedEngines).toEqual([]);
      expect(report.error).toContain("deadline exceeded");
      expect(run.output).not.toContain(": PASS");
      await requireReleased(observed, ready.origin!);
    } finally { await run.dispose(); }
  }, 20_000);

  it("keeps an abruptly killed, loaded native attempt invalid, then recovers with a complete real-engine audit", async () => {
    const directory = resolve(workspace, "stopped-native");
    const failed = await readReport(directory);
    expect(failed.status).toBe("FAIL");
    // Reuse this failed destination, first with the original real PASS seeded.
    // Kill after native page load while a result is pending, not just in setup.
    await writeFile(resolve(directory, "result.json"), JSON.stringify(priorPass));
    const interrupted = attempt({ directory, entryPoint: resolve(directory, "hang.js") });
    let running: any;
    try {
      const ready = await interrupted.stage("page");
      const observed = descendants(await processTable(), ready.pid!);
      expect(observed.length).toBeGreaterThan(1);
      running = await readReport(directory);
      expect(running).toEqual({ status: "RUNNING", attemptId: expect.any(String) });
      expect(running.attemptId).not.toBe(priorPass.attemptId);
      killGroup(interrupted.child.pid!);
      expect(await interrupted.closed).toEqual({ code: null, signal: "SIGKILL" });
      expect(await readReport(directory)).toEqual(running);
      await requireReleased(observed, ready.origin!);
    } finally { await interrupted.dispose(); }
    const run = attempt({ directory });
    try {
      const report = await run.finish(0);
      requireRealPass(report);
      expect(report.attemptId).not.toBe(failed.attemptId);
      expect(report.attemptId).not.toBe(running.attemptId);
      expect(report).not.toHaveProperty("error");
      expect(report).not.toHaveProperty("completedEngines");
    } finally { await run.dispose(); }
  }, 90_000);
});
