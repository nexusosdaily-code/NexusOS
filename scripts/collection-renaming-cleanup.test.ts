import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("nested asset host and request probe cleanup (synthetic loopback only)", () => {
  for (const mode of ["host-aborts", "probe-aborts", "probe-timeouts", "allowlist"]) {
    it(`${mode}: settles owned requests and exits naturally within its bound`, async () => {
      const result = await new Promise<{
        code: number | null; signal: NodeJS.Signals | null;
        expired: boolean; stdout: string; stderr: string;
      }>((resolve, reject) => {
        const child = spawn(process.execPath, [
          fileURLToPath(new URL("./collection-renaming-cleanup-fixture.mjs", import.meta.url)),
          mode,
        ], { stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "", stderr = "", expired = false;
        child.stdout.on("data", data => { stdout += data; });
        child.stderr.on("data", data => { stderr += data; });
        // A forced kill is a test failure, never evidence of successful cleanup.
        // Abort runs have a bound shorter than the probe's 3s deadline, so a
        // forgotten deadline timer cannot pass by eventually expiring.
        const timer = setTimeout(() => {
          expired = true;
          child.kill("SIGKILL");
        }, mode === "probe-timeouts" ? 8_000 : 2_500);
        child.once("error", error => { clearTimeout(timer); reject(error); });
        child.once("close", (code, signal) => {
          clearTimeout(timer);
          resolve({ code, signal, expired, stdout, stderr });
        });
      });
      const diagnostics = JSON.stringify(result);
      expect(result.expired, diagnostics).toBe(false);
      expect(result.signal, diagnostics).toBe(null);
      expect(result.code, diagnostics).toBe(0);
      expect(result.stderr, diagnostics).toBe("");
      expect(result.stdout, diagnostics).toContain(
        `CLEANUP VERIFIED ${mode}: all requests settled, sockets and listeners closed`);
    }, 10_000);
  }
});
