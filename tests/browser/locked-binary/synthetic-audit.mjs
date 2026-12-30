/** Synthetic local lifecycle only: no app, dependencies, accounts or network. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const reportPath = "generated-artifacts/wls-locked-binary/browser.json";
assert.deepEqual(Object.keys(process.env).sort(), ["HOME", "LANG", "TMPDIR"]);
assert.deepEqual(JSON.parse(readFileSync(reportPath, "utf8")), { status: "RUNNING" });
writeFileSync("ready.json", JSON.stringify({ pid: process.pid, status: "RUNNING" }));
switch (process.argv[2]) {
  case "pass":
    writeFileSync(reportPath, readFileSync("previous-pass.json"));
    break;
  case "no-report":
    // Exit successfully without replacing the parent's RUNNING sentinel.
    break;
  case "malformed-json":
    writeFileSync(reportPath, '{"status":"PASS",');
    break;
  case "incomplete-evidence":
    // Exit successfully with valid JSON but none of the required browser evidence.
    writeFileSync(reportPath, JSON.stringify({ status: "PASS", results: [] }));
    break;
  case "hang":
    // No graceful exit: only the gate's real native watchdog can end this.
    setInterval(() => {}, 60_000);
    break;
  case "sigterm":
    process.kill(process.pid, "SIGTERM");
    break;
  case "sigkill":
    process.kill(process.pid, "SIGKILL");
    break;
  default:
    throw Error("Unknown synthetic audit mode");
}
