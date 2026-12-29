/**
 * Small native launcher check: no app, server, proof build or account access.
 * Only named non-secret host settings are read. Never inherit the app environment.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = Object.fromEntries([
  "HOME", "PATH", "TMPDIR", "XDG_CACHE_HOME", "LANG",
  // Evaluator-only configuration; the launcher must not forward it to browsers.
  "NIX_CONFIG", "NIX_PATH",
].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const scratch = mkdtempSync(join(tmpdir(), "verifier-launcher-"));
try {
  for (const mode of ["native", "missing", "rejected"]) {
    const child = spawnSync(process.execPath, [
      "--import", "tsx", "scripts/test-wls-verifier-browser-environment-smoke.ts", mode,
    ], {
      env: {
        ...host,
        LANG: "en_US.UTF-8",
        // Preserve the installed cache for native coverage. Failure controls
        // use a disposable cache, never rename or damage installed executables.
        ...(mode === "native" ? {} : { PLAYWRIGHT_BROWSERS_PATH: join(scratch, mode) }),
      },
      stdio: "inherit",
      timeout: 90_000,
      killSignal: "SIGKILL",
    });
    if (child.error) throw child.error;
    assert.equal(child.signal, null, `${mode}: runner was killed`);
    assert.equal(child.status, 0, `${mode}: native launcher smoke failed`);
  }
  console.log("PASS: Chromium and WebKit native environments; missing/rejected launch controls");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
