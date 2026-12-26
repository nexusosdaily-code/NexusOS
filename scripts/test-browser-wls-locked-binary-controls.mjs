/** Native negative controls, never mocks or edits to the working fixture. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
mkdirSync("generated-artifacts/wls-locked-binary", { recursive: true });
const directory = mkdtempSync(resolve("generated-artifacts/wls-locked-binary/controls-"));
const summaryPath = resolve("generated-artifacts/wls-locked-binary/controls.json");
const save = value => writeFileSync(summaryPath, JSON.stringify(value, null, 2) + "\n");
save({ status: "RUNNING" });
const results = [];
try {
  for (const mode of ["corrupt-lock", "missing-engines"]) {
    const work = resolve(directory, mode);
    mkdirSync(resolve(work, "scripts/fixtures"), { recursive: true });
    for (const file of ["package.json", "scripts/browser-host-libraries.nix",
      "scripts/audit-wls-locked-binary-browser.ts", "scripts/test-browser-wls-locked-binary.mjs",
      "scripts/verify-wls-locked-binary-report.mjs", "scripts/fixtures/wls-locked-binary-browser.ts",
      "scripts/fixtures/wls-locked-streaming-browser.ts"]) {
      copyFileSync(resolve(root, file), resolve(work, file));
    }
    for (const name of ["shared", "node_modules"]) symlinkSync(resolve(root, name), resolve(work, name), "dir");
    if (mode === "corrupt-lock") {
      const fixture = resolve(work, "scripts/fixtures/wls-locked-binary-browser.ts");
      const source = readFileSync(fixture, "utf8");
      const pin = 'sha256: "4707ac2dd4042c9a87c5c4f328d7b256168b545f1df855a102f9a91b32933088"';
      assert.equal(source.split(pin).length, 2, "Control must mutate the actual fixed program pin");
      writeFileSync(fixture, source.replace(pin, `sha256: "${"0".repeat(64)}"`));
    }
    const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME",
      "NIX_CONFIG", "NIX_PATH", "PLAYWRIGHT_BROWSERS_PATH"]
      .filter(key => process.env[key]).map(key => [key, process.env[key]]));
    if (mode === "missing-engines") {
      const empty = resolve(work, "empty-browser-cache");
      mkdirSync(empty);
      env.PLAYWRIGHT_BROWSERS_PATH = empty;
    }
    const reportPath = resolve(work, "generated-artifacts/wls-locked-binary/browser.json");
    mkdirSync(resolve(work, "generated-artifacts/wls-locked-binary"), { recursive: true });
    // A previous PASS must not survive either real failure.
    writeFileSync(reportPath, '{"status":"PASS","stale":true}');
    const child = spawnSync(process.execPath, ["scripts/test-browser-wls-locked-binary.mjs"],
      { cwd: work, env, encoding: "utf8", timeout: 210_000, killSignal: "SIGKILL" });
    const output = `${child.stdout ?? ""}${child.stderr ?? ""}`;
    assert.ifError(child.error);
    assert.equal(child.signal, null, output);
    assert.notEqual(child.status, 0, output);
    assert.match(output, mode === "corrupt-lock" ? /Pinned lock equality/ : /Executable doesn't exist/);
    assert.doesNotMatch(output, /PASS: locked binary package gate/);
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.equal(report.status, "FAIL");
    assert.equal(report.stale, undefined);
    results.push({ control: mode, exitCode: child.status, status: "PASS" });
    console.log(`${mode}: actual native gate failure confirmed`);
  }
  save({ status: "PASS", results });
} catch (error) {
  save({ status: "FAIL", results, error: String(error) });
  throw error;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
