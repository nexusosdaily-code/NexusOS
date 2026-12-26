import { readFileSync } from "node:fs";

const hostedEngines = ["chromium", "firefox", "webkit"];
const text = value => String(value).replace(/[<>&|`\\\r\n[\]!*_()#]/g, " ").slice(0, 2000);
const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const validEvidence = evidence => {
  const keys = ["apis", "cases", "executions", "retained", "maximum", "empty", "malformed", "recovery"];
  return evidence && keys.every(key => Number.isSafeInteger(evidence[key]) && evidence[key] >= 0) &&
    evidence.apis > 0 && evidence.apis <= 106 && evidence.cases > 0 &&
    evidence.executions === evidence.cases * 2 &&
    evidence.cases >= evidence.apis &&
    ["retained", "maximum", "empty", "malformed", "recovery"]
      .reduce((sum, key) => sum + evidence[key], 0) === evidence.cases;
};
// The hosted command requires the entire exact-0.40.0 fixture surface.
const completeCounts = { apis: 106, cases: 2008, executions: 4016,
  retained: 254, maximum: 106, empty: 106, malformed: 1436, recovery: 106 };

export function summarizeDependencyWorkers(file, expectedHead) {
  const lines = [
    "## Hosted dependency-worker safeguards",
    "",
    "Fixture-only native workers; not production-worker or physical-device evidence. Missing or unfinished evidence is **NOT VERIFIED**, never passed.",
    "",
  ];
  const expected = sha(expectedHead) ? expectedHead : null;
  lines.push(`Expected checked-out head: ${expected ? `\`${expected}\`` : "**NOT VERIFIED**"}`);
  let report;
  try {
    report = JSON.parse(readFileSync(file, "utf8"));
    if (report.schema !== 1 || !sha(report.checkedHead) ||
        !Array.isArray(report.requested) || !Array.isArray(report.engines)) {
      throw new Error("Invalid dependency-worker report schema");
    }
  } catch (error) {
    lines.push(`Report unavailable/invalid: **NOT VERIFIED** (${text(error.message)}).`);
    lines.push("Requested hosted engines: chromium, firefox, webkit. All results and teardown: **NOT VERIFIED**.");
    return { lines, incomplete: true };
  }
  const requestedCorrect = JSON.stringify(report.requested) === JSON.stringify(hostedEngines);
  let incomplete = !expected || report.checkedHead !== expected || !requestedCorrect ||
    report.exitCode !== 0 || report.failure !== undefined ||
    report.hostTeardown !== "complete" || report.engines.length !== 3;
  lines.push(`Checked head: \`${report.checkedHead}\``);
  lines.push(`Requested engines (in order): ${report.requested.map(text).join(", ")}`);
  lines.push(`Hosted matrix: ${requestedCorrect ? "chromium, firefox, webkit" : "**INVALID / NOT VERIFIED**"}`);
  lines.push("", "| Engine | Result | Executed API evidence | Browser teardown |",
    "| --- | --- | --- | --- |");
  for (const engine of hostedEngines) {
    const matches = report.engines.filter(result => result?.engine === engine);
    const result = matches.length === 1 ? matches[0] : null;
    const evidence = result?.apiEvidence;
    const valid = validEvidence(evidence);
    const passed = result?.status === "passed" && valid &&
      Object.entries(completeCounts).every(([key, count]) => evidence[key] === count) &&
      result.apiChecksComplete === true && result.browserTeardown === "complete";
    if (!passed) incomplete = true;
    const status = passed ? "PASSED" : result?.status === "failed" ? "FAILED" :
      result?.status === "not-reached" ? "NOT REACHED / NOT VERIFIED" : "INCOMPLETE / NOT VERIFIED";
    const counts = valid
      ? `${evidence.apis}/106 APIs; ${evidence.cases} cases; ${evidence.executions} ordinary + source-locked executions; retained=${evidence.retained}, maximum=${evidence.maximum}, empty=${evidence.empty}, malformed=${evidence.malformed}, recovery=${evidence.recovery}; API checks ${result.apiChecksComplete === true ? "complete" : "unfinished"}`
      : "NOT VERIFIED (no valid executed counts)";
    lines.push(`| ${engine} | ${status} | ${counts} | ${result?.browserTeardown === "complete" ? "complete" : "NOT VERIFIED"} |`);
  }
  lines.push("", `Fixture-host teardown: **${report.hostTeardown === "complete" ? "complete" : "NOT VERIFIED"}**`);
  lines.push(`Process exit: ${Number.isInteger(report.exitCode) ? report.exitCode : "NOT VERIFIED (unfinished)"}`);
  if (report.failure) lines.push(`Failure: ${text(report.failure)}`);
  lines.push(`Hosted dependency-worker result: **${incomplete ? "FAILED / NOT VERIFIED" : "PASSED"}**`);
  return { lines, incomplete };
}
