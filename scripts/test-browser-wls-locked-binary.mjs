/** Release gate: no app startup, secrets, accounts or reachable database. */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { verifyLockedBinaryReport } from "./verify-wls-locked-binary-report.mjs";

const reportPath = "generated-artifacts/wls-locked-binary/browser.json";
mkdirSync("generated-artifacts/wls-locked-binary", { recursive: true });
const save = report => writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
// Overwrite stale success even if the child cannot start or is killed.
save({ status: "RUNNING" });
try {
  const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME",
    // Required by the pinned host evaluator, not passed to browser children.
    "NIX_CONFIG", "NIX_PATH", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const child = spawnSync(process.execPath,
    ["--import", "tsx", "scripts/audit-wls-locked-binary-browser.ts"],
    { env, stdio: "inherit", timeout: 180_000, killSignal: "SIGKILL" });
  if (child.error) throw child.error;
  if (child.status !== 0 || child.signal) {
    throw Error(`Locked binary browser audit failed: exit=${child.status} signal=${child.signal}`);
  }
  verifyLockedBinaryReport(JSON.parse(readFileSync(reportPath, "utf8")));
  console.log("PASS: locked binary package gate completed Chromium, Firefox and WebKit");
} catch (error) {
  save({ status: "FAIL", error: String(error) });
  throw error;
}
