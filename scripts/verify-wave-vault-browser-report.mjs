import assert from "node:assert/strict";

export function verifyWaveVaultBrowserReport(report) {
  assert.equal(report.success, true, "Wave Vault suite did not succeed");
  assert.equal(report.numFailedTests, 0, "Wave Vault has failed tests");
  assert.equal(report.numPendingTests, 0, "Skipped Wave Vault tests cannot satisfy release verification");
  assert.equal(report.numTodoTests, 0, "TODO tests cannot satisfy release verification");
  const assertions = report.testResults.flatMap(result => result.assertionResults);
  // GitHub's focused baseline has 23 tests; the workspace additionally carries
  // two separate unpublished fixtures. Neither may be silently exported here.
  assert.ok(assertions.length >= 23, "Incomplete Wave Vault security suite");
  assert.equal(assertions.length, report.numTotalTests, "Incomplete assertion evidence");
  assert.equal(report.numPassedTests, assertions.length, "Incomplete passing evidence");
  assert.ok(assertions.every(result => result.status === "passed"), "Every Wave Vault assertion must pass");
  const engines = ["chromium", "firefox", "webkit"];
  const requirePerEngine = (suffix, label) => {
    const matches = assertions.filter(result => result.fullName.includes(suffix));
    assert.equal(matches.length, 3, `Expected all three ${label} checks`);
    for (const engine of engines) {
      assert.equal(matches.filter(result => result.fullName.includes(`${engine}:`)).length,
        1, `Missing or duplicate ${engine} ${label} evidence`);
    }
  };
  requirePerEngine(": refreshes an already-open independent receiver after grant and restored-page revoke",
    "independent receiver lifecycle");
  // Real XMLHttpRequest bytes-sent events, same-origin cookies and mid-transfer cancellation.
  requirePerEngine(": reports rising native upload progress and cancels mid-transfer without storing a file",
    "native upload progress");
  return { verdict: "PASS", passed: assertions.length, skipped: 0,
    lifecycleEngines: engines, uploadProgressEngines: engines };
}
