/**
 * Opt-in native failure regression. Not part of the ordinary application suite.
 * Each child must preserve the original assertion and exit naturally. Explicit
 * worker termination must pass cleanup; substituting page/context teardown must
 * be rejected regardless of whether teardown supplies native worker-close events.
 * A release failure must not prevent explicit release of the remaining worker.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

const selected = process.argv[2] ?? "chromium";
assert(["chromium", "webkit", "all"].includes(selected), "Use chromium, webkit, or all");
assert.equal(process.platform, "linux", "Independent owned-process evidence requires Linux /proc");
const host = Object.fromEntries([
  "HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG", "NIX_CONFIG", "NIX_PATH",
].filter(key => process.env[key]).map(key => [key, process.env[key]]));

function processes() {
  return readdirSync("/proc").filter(name => /^\d+$/.test(name)).flatMap(name => {
    try {
      const raw = readFileSync(`/proc/${name}/stat`, "utf8");
      const fields = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
      return [{pid:Number(name), ppid:Number(fields[1]), state:fields[0], start:fields[19]}];
    } catch {return [];} // A process may naturally exit during enumeration.
  });
}
function descendants(root, snapshot) {
  const ids = new Set([root]);
  let count;
  do {
    count = ids.size;
    for (const record of snapshot) if (ids.has(record.ppid)) ids.add(record.pid);
  } while (ids.size !== count);
  return snapshot.filter(record => record.pid !== root && ids.has(record.pid));
}
async function portClosed(port) {
  await new Promise((resolve, reject) => {
    const socket = connect({host:"127.0.0.1", port});
    socket.setTimeout(1000);
    socket.once("connect", () => {socket.destroy(); reject(new Error("Loopback fixture listener leaked"));});
    socket.once("timeout", () => {socket.destroy(); reject(new Error("Listener check timed out"));});
    socket.once("error", error => error.code === "ECONNREFUSED" ? resolve() : reject(error));
  });
}

const controls = (selected === "all" ? ["chromium", "webkit"] : [selected])
  .flatMap(engine => [
    {engine, teardown:null, releaseFailure:false},
    {engine, teardown:null, releaseFailure:true},
    ...["page", "context"].map(teardown => ({engine, teardown, releaseFailure:false})),
  ]);
for (const {engine, teardown, releaseFailure} of controls) {
  const started = Date.now();
  const child = spawn(process.execPath, [
    "--import", "tsx", "scripts/check-wls-verifier-verification-browser.ts", engine,
    teardown ? `--late-close-cleanup-${teardown}-teardown`
      : releaseFailure ? "--late-close-release-failure" : "--late-close-cleanup-failure",
  ], {env:{...host, NODE_ENV:"production"}, detached:true, stdio:["ignore", "pipe", "pipe"]});
  let result;
  let launchError;
  child.once("error", error => {launchError = error;});
  child.once("exit", (code, signal) => {result = {code, signal};});
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => {stdout += chunk;});
  child.stderr.on("data", chunk => {stderr += chunk;});
  const owned = new Map();
  const remember = () => {
    for (const record of descendants(child.pid, processes())) owned.set(`${record.pid}:${record.start}`, record);
  };
  const remaining = () => processes().filter(record =>
    owned.has(`${record.pid}:${record.start}`) && !["Z", "X"].includes(record.state));
  try {
    while (!result && !launchError && Date.now() - started < 120_000) {
      remember();
      assert(stdout.length + stderr.length < 1_000_000, "Failure control output exceeded its bound");
      await delay(25);
    }
    if (launchError) throw launchError;
    assert(result, "Failure control exceeded its independent 120-second bound");
    assert.equal(result.signal, null, "A forced kill is not successful cleanup");
    assert.equal(result.code, 1, `Expected original assertion exit, got ${JSON.stringify(result)}\n${stderr}`);
    const reports = stdout.split("\n").filter(line => line.startsWith("{")).map(line => JSON.parse(line));
    const cleanup = reports.find(report => report.scope === "disposable late-progress assertion-failure cleanup");
    const rejected = reports.filter(report => report.scope === "failure cleanup teardown substitution rejected");
    if (teardown) {
      assert.equal(cleanup, undefined, "Teardown must never produce positive pre-teardown cleanup evidence");
      assert.equal(rejected.length, 1, `Require one explicit cleanup rejection\n${stdout}\n${stderr}`);
      const fault = rejected[0];
      assert.equal(fault.engine, engine);
      assert.equal(fault.teardown, teardown);
      assert.equal(fault.teardownSubstituted, true);
      assert.deepEqual(fault.beforeCleanup, {created:2, closed:0});
      assert.deepEqual(fault.releasedAttempts, [], "No explicit native termination may be released");
      assert.equal(fault.afterTeardown.created, 2);
      assert.equal(fault.closedByAttempt.length, 2);
      assert(fault.closedByAttempt.every(closed => typeof closed === "boolean"));
      assert.equal(fault.afterTeardown.closed, fault.closedByAttempt.filter(Boolean).length);
      // Native close notification timing at page/context teardown is engine
      // dependent. Even all-close evidence must not override the open checks.
      assert([0, 1, 2].includes(fault.afterTeardown.closed));
      assert.equal(fault.pageOpen, false);
      assert.equal(fault.contextOpen, teardown === "page");
      assert.equal(fault.originalAssertionPreserved, true);
      assert.equal(fault.code, "ERR_ASSERTION");
      assert.match(fault.message, new RegExp(`Failure cleanup requires an open ${teardown}`));
      assert.match(stderr, /Late-progress failure cleanup failed: worker release\/close/);
    } else {
      assert.deepEqual(rejected, []);
      assert(cleanup, `Missing native pre-teardown cleanup evidence\n${stdout}\n${stderr}`);
      assert.equal(cleanup.engine, engine);
      assert.equal(cleanup.releaseFailure, releaseFailure);
      assert.deepEqual(cleanup.beforeCleanup, {created:2, closed:0});
      assert.deepEqual(cleanup.releasedAttempts, [1, 2]);
      // Page-side evidence proves release 2 actually ran, not just a host-side
      // counter or the later context teardown closing both native workers.
      assert.deepEqual(cleanup.pageReleaseAttempts, [1, 2]);
      const nativeClosed = releaseFailure ? 1 : 2;
      assert.deepEqual(cleanup.afterExplicitTermination, {created:2, closed:nativeClosed});
      assert.deepEqual(cleanup.closedByAttempt, releaseFailure ? [false, true] : [true, true]);
      if (releaseFailure) {
        assert.deepEqual(cleanup.cleanupFailures.map(({stage, attempt}) => ({stage, attempt})), [
          {stage:"worker release/close", attempt:1}, {stage:"native close barrier", attempt:null},
        ]);
        assert.match(cleanup.cleanupFailures[0].message, /Intentional first worker release failure/);
        assert.match(cleanup.cleanupFailures[1].message, /Native worker close required before context teardown/);
        assert.match(stderr, /Late-progress failure cleanup failed: worker release\/close \(worker 1\)/);
        assert.match(stderr, /Late-progress failure cleanup failed: native close barrier/);
      } else {
        assert.deepEqual(cleanup.cleanupFailures, []);
        assert(!stderr.includes("Late-progress failure cleanup failed:"), stderr);
      }
      assert.equal(cleanup.pageOpen, true);
      assert.equal(cleanup.contextOpen, true);
      assert.equal(cleanup.originalAssertionPreserved, true);
    }
    const original = reports.find(report => report.scope === "failure cleanup original error");
    assert(original?.sameObject);
    assert.equal(original.code, "ERR_ASSERTION");
    assert.equal(original.message, new assert.AssertionError({
      message:"Intentional retained-worker fixture assertion", actual:0, expected:2, operator:"strictEqual",
    }).message);
    assert.match(stderr, /AssertionError \[ERR_ASSERTION\]: Intentional retained-worker fixture assertion/);
    assert(!reports.some(report => report.scope === "ordinary unchanged application"),
      "This isolated control must not enter the ordinary application suite");
    assert(owned.size > 0, "Must observe actual child processes while the control runs");
    const deadline = Date.now() + 5000;
    while (remaining().length && Date.now() < deadline) await delay(25);
    assert.deepEqual(remaining(), [], "Observed owned processes must exit without emergency cleanup");
    const server = reports.find(report => report.scope === "failure cleanup loopback server");
    assert(server);
    const url = new URL(server.origin);
    assert.equal(url.hostname, "127.0.0.1");
    await portClosed(Number(url.port));
    console.log(JSON.stringify({engine, scope:"isolated failure-cleanup regression", outcome:"passed",
      control:teardown ? `${teardown}-teardown substitution`
        : releaseFailure ? "first release failure" : "explicit termination",
      cleanupOutcome:teardown ? "rejected" : "accepted",
      childExit:result, originalAssertionPreserved:true, releasedAttempts:cleanup?.releasedAttempts ?? [],
      nativeClosedBeforeTeardown:teardown ? 0 : releaseFailure ? 1 : 2, positivePreTeardownReport:!teardown,
      nativeClosesAtRejection:teardown ? rejected[0].afterTeardown.closed : null,
      pageOpenAtNativeClose:!teardown, contextOpenAtNativeClose:teardown !== "context",
      releaseFailure,
      pageReleaseAttempts:cleanup?.pageReleaseAttempts ?? [], cleanupFailures:cleanup?.cleanupFailures ?? [],
      observedOwnedProcesses:owned.size, remainingOwnedProcesses:0, loopbackListenerClosed:true,
      elapsedMs:Date.now() - started, applicationOutcome:"not assessed"}));
  } finally {
    // Safety only: any path reaching this with live descendants has already
    // failed the regression. Never count emergency intervention as evidence.
    if (!result || remaining().length) {
      try {process.kill(-child.pid, "SIGKILL");} catch {}
      for (const record of remaining()) {
        try {process.kill(record.pid, "SIGKILL");} catch {}
      }
    }
  }
}
