import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sourceFiles, sha256 } from "./wls-stage1-manifest.mjs";

// Lifecycle controls only: no native browser evidence, services or accounts.
// Execute the unmodified CLI with real fingerprint checks in disposable roots.
const root = resolve(import.meta.dirname, "..");
const pinsPaths = ["shared/wls-stage1-conformance.json", "client/public/wls-stage1-conformance.json"];
const reportPath = "generated-artifacts/wls-stage1/browser-results.json";
let workspace: string;
let originalPins: string[];

beforeAll(async () => {
  await mkdir(resolve(root, "generated-artifacts"), { recursive: true });
  workspace = await mkdtemp(resolve(root, "generated-artifacts/stage1-report-tests-"));
  originalPins = await Promise.all(pinsPaths.map(path => readFile(resolve(root, path), "utf8")));
});
afterAll(async () => {
  try {
    expect(await Promise.all(pinsPaths.map(path => readFile(resolve(root, path), "utf8")))).toEqual(originalPins);
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true });
  }
});

async function fixture() {
  const directory = await mkdtemp(resolve(workspace, "attempt-"));
  for (const file of [...sourceFiles, "scripts/wls-stage1-manifest.mjs", ...pinsPaths]) {
    await mkdir(dirname(resolve(directory, file)), { recursive: true });
    await copyFile(resolve(root, file), resolve(directory, file));
  }
  await mkdir(dirname(resolve(directory, reportPath)), { recursive: true });
  await writeFile(resolve(directory, reportPath), JSON.stringify({
    status: "passed", runId: "stale-prior-pass", results: [{ engine: "stale", status: "passed" }],
    manifestDigest: "stale-digest",
  }));
  // The host's native launcher may inspect Nix before our fake launch. Supply
  // only disposable existing directories, never host installs or downloads.
  await mkdir(resolve(directory, "bin"));
  const nix = resolve(directory, "bin/nix-instantiate");
  await writeFile(nix, `#!${process.execPath}\nconsole.log(JSON.stringify({
    libraryPath: process.cwd(), eglVendor: process.cwd(), drivers: process.cwd(), tlsModules: process.cwd()
  }));\n`);
  await chmod(nix, 0o700);
  return directory;
}

const report = async (directory: string) => JSON.parse(await readFile(resolve(directory, reportPath), "utf8"));
async function events(directory: string) {
  try { return (await readFile(resolve(directory, "fixture-events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
function attempt(directory: string, mode = "success") {
  const child = spawn(process.execPath, [
    "--import", resolve(root, "scripts/fixtures/wls-stage1-report-preload.mjs"),
    "scripts/test-browser-wls-stage1.mjs",
  ], {
    cwd: directory, stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { PATH: resolve(directory, "bin"), HOME: directory, STAGE1_FIXTURE_MODE: mode },
  });
  let output = "", expired = false;
  child.stdout.on("data", bytes => { output += bytes; });
  child.stderr.on("data", bytes => { output += bytes; });
  const closed = once(child, "close").then(([code, signal]) => ({ code, signal }));
  const messages: unknown[] = [];
  child.on("message", message => messages.push(message));
  const watchdog = setTimeout(() => { expired = true; child.kill("SIGKILL"); }, 15_000);
  return {
    child, closed,
    async paused() {
      if (messages.includes("paused")) return;
      let listener: (message: unknown) => void;
      try {
        await Promise.race([
          new Promise<void>(resolve => {
            listener = message => { if (message === "paused") resolve(); };
            child.on("message", listener);
          }),
          closed.then(() => { throw new Error(`Exited before pause: ${output}`); }),
        ]);
      } finally { child.off("message", listener!); }
    },
    async finish(code: number) {
      expect(await closed, output).toEqual({ code, signal: null });
      expect(expired, output).toBe(false);
      return report(directory);
    },
    async dispose() {
      clearTimeout(watchdog);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await closed;
      expect(await Promise.all(pinsPaths.map(path => readFile(resolve(directory, path), "utf8")))).toEqual(originalPins);
    },
  };
}
async function retry(directory: string, previousId: string) {
  const run = attempt(directory);
  try {
    const current = await run.finish(0);
    expect(current).toMatchObject({
      status: "passed", phase: "complete", runId: expect.any(String),
      startedAt: expect.any(String), finishedAt: expect.any(String), manifestDigest: sha256(originalPins[0]),
    });
    expect(current.runId).not.toBe(previousId);
    expect(current.runId).not.toBe("stale-prior-pass");
    expect(current.results.map((r: any) => [r.engine, r.status])).toEqual([
      ["chromium", "passed"], ["firefox", "passed"], ["webkit", "passed"],
    ]);
    expect(current.reason).toBeUndefined();
    return current;
  } finally { await run.dispose(); }
}

describe("Stage 1 CLI report lifecycle (synthetic subprocess controls)", () => {
  it.each([
    ["hold-success", "success", 0, 0],
    ["hold-close-failure", "success", 1, 0],
    ["hold-success", "mixed", 0, 1],
    ["hold-close-failure", "create-failure", 1, 1],
  ] as const)("keeps newer %s / %s evidence when the older run finishes last", async (
    olderMode, newerMode, olderExit, newerExit,
  ) => {
    const directory = await fixture(), older = attempt(directory, olderMode);
    let newer: ReturnType<typeof attempt> | undefined;
    try {
      await older.paused();
      const initial = await report(directory);
      const olderLink = await readlink(resolve(directory, reportPath));
      newer = attempt(directory, newerMode);
      const latest = await newer.finish(newerExit);
      expect(latest.runId).not.toBe(initial.runId);
      const latestBytes = await readFile(resolve(directory, reportPath), "utf8");
      const latestLink = await readlink(resolve(directory, reportPath));
      expect(latestLink).not.toBe(olderLink);
      expect(latest).toMatchObject({ phase: newerMode === "create-failure" ? "server-start" : "complete",
        status: newerExit ? "failed" : "passed" });
      older.child.send("resume");
      await older.finish(olderExit);
      expect(await readFile(resolve(directory, reportPath), "utf8")).toBe(latestBytes);
      expect(await readlink(resolve(directory, reportPath))).toBe(latestLink);
      // Prove the old process really reached its final write (including its
      // catch path), rather than merely stopping it before the dangerous save.
      const oldFinal = JSON.parse(await readFile(resolve(directory, dirname(reportPath), olderLink), "utf8"));
      expect(oldFinal).toMatchObject({ runId: initial.runId,
        status: olderExit ? "failed" : "passed", finishedAt: expect.any(String),
        phase: olderExit ? "server-close" : "complete" });
      expect(oldFinal.results.map((r: any) => r.status)).toEqual(["passed", "passed", "passed"]);
    } finally {
      await Promise.all([older.dispose(), newer?.dispose()]);
    }
  });

  it.each([true, false])("recovers interrupted latest ownership with older completion before retry: %s", async finishBeforeRetry => {
    const directory = await fixture(), older = attempt(directory, "hold-success");
    let newer: ReturnType<typeof attempt> | undefined;
    try {
      await older.paused();
      const oldId = (await report(directory)).runId;
      newer = attempt(directory, "interrupt-engine");
      await newer.paused();
      const interrupted = await report(directory);
      expect(interrupted).toMatchObject({ status: "running", phase: "engine-checks" });
      expect(interrupted.runId).not.toBe(oldId);
      newer.child.kill("SIGKILL");
      expect(await newer.closed).toEqual({ code: null, signal: "SIGKILL" });
      expect(await report(directory)).toEqual(interrupted);
      if (finishBeforeRetry) {
        older.child.send("resume");
        await older.finish(0);
        expect(await report(directory)).toEqual(interrupted);
      }
      const recovered = await retry(directory, interrupted.runId);
      expect(recovered.runId).not.toBe(oldId);
      const recoveredBytes = await readFile(resolve(directory, reportPath), "utf8");
      if (!finishBeforeRetry) {
        older.child.send("resume");
        await older.finish(0);
      }
      expect(await readFile(resolve(directory, reportPath), "utf8")).toBe(recoveredBytes);
    } finally {
      await Promise.all([older.dispose(), newer?.dispose()]);
    }
  });

  it("invalidates a prior pass before real source-fingerprint preflight, then retries", async () => {
    const directory = await fixture();
    const source = "shared/wls-core-runtime.ts";
    await writeFile(resolve(directory, source), "// synthetic preflight drift");
    const run = attempt(directory);
    let failed;
    try {
      failed = await run.finish(1);
      expect(failed).toMatchObject({ status: "failed", phase: "preflight",
        results: [], reason: expect.stringContaining("Stage 1 source/vector drift") });
      expect(failed.runId).not.toBe("stale-prior-pass");
      expect(failed.manifestDigest).toBeUndefined();
      expect(await events(directory)).toEqual([]);
    } finally { await run.dispose(); }
    await copyFile(resolve(root, source), resolve(directory, source));
    await retry(directory, failed.runId);
  });

  it.each(["create-failure", "listen-failure"])("replaces old evidence on %s and permits a later retry", async mode => {
    const directory = await fixture(), run = attempt(directory, mode);
    let failed;
    try {
      failed = await run.finish(1);
      expect(failed).toMatchObject({ status: "failed", phase: "server-start", results: [],
        reason: expect.stringContaining(mode === "create-failure" ? "create failure" : "listen failure") });
      expect(failed.runId).not.toBe("stale-prior-pass");
      expect(failed.manifestDigest).toBeUndefined();
      expect(await events(directory)).toEqual(mode === "create-failure" ?
        ["create-server"] : ["create-server", "listen", "server-close"]);
    } finally { await run.dispose(); }
    await retry(directory, failed.runId);
  });

  it.each([
    ["interrupt-start", "server-start", "SIGTERM"],
    ["interrupt-engine", "engine-checks", "SIGKILL"],
  ] as const)("leaves explicit incomplete evidence after %s, then replaces it on retry", async (mode, phase, signal) => {
    const directory = await fixture(), run = attempt(directory, mode);
    let running;
    try {
      await run.paused();
      running = await report(directory);
      expect(running).toMatchObject({ status: "running", phase, results: [], startedAt: expect.any(String) });
      expect(running.runId).not.toBe("stale-prior-pass");
      expect(running.manifestDigest).toBeUndefined();
      expect(running.finishedAt).toBeUndefined();
      run.child.kill(signal);
      expect(await run.closed).toEqual({ code: null, signal });
      expect(await report(directory)).toEqual(running);
    } finally { await run.dispose(); }
    await retry(directory, running.runId);
  });

  it("persists passed, unavailable and failed engine states separately with a nonzero exit", async () => {
    const directory = await fixture(), run = attempt(directory, "mixed");
    let failed;
    try {
      failed = await run.finish(1);
      expect(failed.status).toBe("failed");
      expect(failed.results.map((r: any) => [r.engine, r.status])).toEqual([
        ["chromium", "passed"], ["firefox", "unavailable"], ["webkit", "failed"],
      ]);
      expect(failed.results[1].reason).toContain("synthetic missing engine");
      expect(failed.results[2].reason).toContain("synthetic page mismatch");
    } finally { await run.dispose(); }
    await retry(directory, failed.runId);
  });

  it.each(["postflight-drift", "close-failure"])("does not publish a pass after %s", async mode => {
    const directory = await fixture(), run = attempt(directory, mode);
    let failed;
    try {
      failed = await run.finish(1);
      expect(failed).toMatchObject({ status: "failed",
        phase: mode === "postflight-drift" ? "postflight" : "server-close",
        reason: expect.stringContaining(mode === "postflight-drift" ? "source/vector drift" : "server close failure") });
      expect(failed.results.map((r: any) => r.status)).toEqual(["passed", "passed", "passed"]);
      expect((await events(directory)).at(-1)).toBe("server-close");
    } finally { await run.dispose(); }
    if (mode === "postflight-drift")
      await copyFile(resolve(root, "shared/wls-core-runtime.ts"), resolve(directory, "shared/wls-core-runtime.ts"));
    await retry(directory, failed.runId);
  });
});
