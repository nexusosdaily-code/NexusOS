/** Test-only substitution: retain native spawnSync and the gate's report writer. */
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";

const mode = readFileSync("mode.txt", "utf8");
const nativeSpawnSync = childProcess.spawnSync;
childProcess.spawnSync = (executable, args, options) => {
  // Record entry before any assertion so a stale report cannot hide an audit
  // launch attempt in the initial-report-write denial control.
  writeFileSync("audit-launch-attempt.json", JSON.stringify({ attempted: true }));
  assert.equal(executable, process.execPath);
  assert.deepEqual(args, ["--import", "tsx", "scripts/audit-wls-locked-binary-browser.ts"]);
  assert.equal(options.timeout, 180_000, "Production watchdog must remain configured");
  assert.equal(options.killSignal, "SIGKILL");
  assert.equal(options.stdio, "inherit");
  assert.deepEqual(options.env, { HOME: process.cwd(), TMPDIR: process.cwd(), LANG: "C" });
  const state = JSON.parse(readFileSync("generated-artifacts/wls-locked-binary/browser.json", "utf8"));
  assert.deepEqual(state, { status: "RUNNING" }, "Old PASS must be erased before launch");
  writeFileSync("spawn-state.json", JSON.stringify(state));
  const missingExecutable = resolve("nonexistent-audit-executable");
  const blockedExecutable = resolve("non-executable-audit");
  if (mode === "spawn-error") assert.equal(existsSync(missingExecutable), false);
  if (mode === "permission-error") {
    const file = statSync(blockedExecutable);
    assert.equal(file.isFile(), true);
    assert.equal(file.mode & 0o777, 0o600);
  }
  // Only substitute the audit entrypoint (or an absent/non-executable file) and
  // shorten the native deadline. ENOENT/EACCES must come from native spawn.
  // Never synthesize a child result, catch an error, or write browser.json here.
  const target = mode === "spawn-error" ? missingExecutable
    : mode === "permission-error" ? blockedExecutable : executable;
  const result = nativeSpawnSync(target,
    ["synthetic-audit.mjs", mode], {
    ...options, timeout: 1_000,
  });
  writeFileSync("child-result.json", JSON.stringify({
    status: result.status, signal: result.signal, error: result.error?.code ?? null,
  }));
  return result;
};
syncBuiltinESMExports();
