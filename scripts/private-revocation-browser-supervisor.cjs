/**
 * Private persistent-browser launcher. Inherits Playwright's native control
 * pipes unchanged; writes only process IDs and exit status, never fixture data.
 * The generated owner-only launcher calls this with fixed disposable paths.
 */
const { spawn } = require("node:child_process");
const { writeFileSync, renameSync } = require("node:fs");

exports.supervise = function ({ executablePath, metadata }, args) {
  const child = spawn(executablePath, args, {
    stdio: ["ignore", 1, 2, 3, 4],
  });
  function record(outcome) {
    const temporary = `${metadata}.pending`;
    writeFileSync(temporary, JSON.stringify({
      supervisorPid: process.pid, browserPid: child.pid, ...outcome,
    }), { mode: 0o600 });
    renameSync(temporary, metadata);
  }
  child.once("spawn", () => record({ state: "running" }));
  child.once("error", () => {
    record({ state: "launch-error" });
    process.exitCode = 1;
  });
  child.once("exit", (code, signal) => {
    record({ state: "exited", code, signal });
    // The native child outcome is recorded separately, not inferred from the
    // supervisor's exit or an automation disconnect.
  });
};
