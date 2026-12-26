import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, chmodSync, closeSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { verifyLockedBinaryReport } from "./verify-wls-locked-binary-report.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const outerDeadline = 8_000;

function passingReport() {
  const streamingVectors = [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048577].map(size => ({
    size, digest: createHash("sha256").update(Uint8Array.from({ length: size }, (_, i) => i % 251)).digest("hex"),
    hashedBytes: size, declaredBytes: size, chunks: Math.ceil(size / 65536), peakOwnedBytes: Math.min(size, 65536),
  }));
  const abc = createHash("sha256").update("abc").digest("hex");
  const vectors = [0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 1048448].map(size => {
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i++) bytes[i] = i % 251;
    return { size, digest: createHash("sha256").update(bytes).digest("hex") };
  });
  return { status: "PASS", results: ["chromium", "firefox", "webkit"].map(engine => ({
    engine, status: "PASS", profile: "WLS-BINARY/1", verified: true, rejections: 6, vectors,
    streaming: { status: "PASS", profile: "WLS-BINARY-STREAM/1", verified: true, rejections: 10,
      cancellations: 3, recoverySha256: abc, snapshotSha256: abc, vectors: structuredClone(streamingVectors) },
  })) };
}

function assertGone(pid: number) {
  assert.throws(() => process.kill(pid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH",
    `Synthetic process ${pid} survived the gate`);
}

for (const mode of ["pass", "no-report", "malformed-json", "incomplete-evidence", "hang", "sigterm", "sigkill", "spawn-error", "permission-error", "report-permission-error"]) {
  it(mode === "report-permission-error"
    ? "fails before audit launch when the initial RUNNING write cannot replace a stale PASS"
    : `replaces a previous valid PASS after the audit attempt ${mode}`, () => {
    const artifacts = resolve(root, "generated-artifacts/wls-locked-binary");
    mkdirSync(artifacts, { recursive: true });
    const work = mkdtempSync(resolve(artifacts, "lifecycle-"));
    const reportDirectory = resolve(work, "generated-artifacts/wls-locked-binary");
    const reportPath = resolve(reportDirectory, "browser.json");
    let parentPid: number | undefined;
    let auditPid: number | undefined;
    try {
      mkdirSync(resolve(work, "scripts"));
      // Copy the production parent/verifier byte-for-byte; no application files,
      // node_modules symlink, tsx loader, browser or real audit are available.
      for (const name of ["test-browser-wls-locked-binary.mjs", "verify-wls-locked-binary-report.mjs"]) {
        copyFileSync(resolve(root, "scripts", name), resolve(work, "scripts", name));
      }
      for (const name of ["gate-preload.mjs", "synthetic-audit.mjs"]) {
        copyFileSync(resolve(root, "tests/browser/locked-binary", name), resolve(work, name));
      }
      writeFileSync(resolve(work, "mode.txt"), mode);
      if (mode === "permission-error") {
        const blockedExecutable = resolve(work, "non-executable-audit");
        writeFileSync(blockedExecutable, "#!/bin/sh\nexit 0\n");
        chmodSync(blockedExecutable, 0o600);
        expect(statSync(blockedExecutable).isFile()).toBe(true);
        expect(statSync(blockedExecutable).mode & 0o777).toBe(0o600);
      }
      const previous = passingReport();
      verifyLockedBinaryReport(previous); // Seed a genuinely acceptable earlier pass.
      const seed = JSON.stringify(previous);
      writeFileSync(resolve(work, "previous-pass.json"), seed);
      mkdirSync(reportDirectory, { recursive: true });
      writeFileSync(reportPath, seed);
      if (mode === "report-permission-error") {
        // Refuse a privileged/bypassing test account, rather than silently
        // accepting chmod bits that do not actually restrict the gate's user.
        expect(typeof process.geteuid).toBe("function");
        expect(process.geteuid!(), "Run this control as an unprivileged user").not.toBe(0);
        expect(statSync(reportPath).uid).toBe(process.geteuid!());
        chmodSync(reportPath, 0o400);
        chmodSync(reportDirectory, 0o500);
        expect(statSync(reportPath).mode & 0o777).toBe(0o400);
        expect(statSync(reportDirectory).mode & 0o777).toBe(0o500);
        for (const path of [reportPath, reportDirectory]) {
          assert.throws(() => accessSync(path, constants.W_OK),
            (error: NodeJS.ErrnoException) => error.code === "EACCES",
            "Effective permissions must deny writes, not just show restricted mode bits");
        }
        assert.throws(() => {
          // Non-truncating native open: if permissions are bypassed, close the
          // descriptor and fail without damaging the seeded evidence.
          closeSync(openSync(reportPath, "r+"));
        }, (error: NodeJS.ErrnoException) => error.code === "EACCES" && error.syscall === "open",
        "The current test user must receive a native filesystem denial");
      }
      const started = performance.now();
      const child = spawnSync(process.execPath, [
        "--import", resolve(work, "gate-preload.mjs"), "scripts/test-browser-wls-locked-binary.mjs",
      ], {
        cwd: work,
        // Construct from scratch: not even NODE_OPTIONS or a real HOME is inherited.
        env: { HOME: work, TMPDIR: work, LANG: "C" },
        encoding: "utf8", maxBuffer: 64 * 1024,
        detached: true, timeout: outerDeadline, killSignal: "SIGKILL",
      });
      parentPid = child.pid;
      const elapsed = performance.now() - started;
      const output = `${child.stdout ?? ""}${child.stderr ?? ""}`;
      // The independent emergency deadline is a failure, never watchdog evidence.
      assert.ifError(child.error);
      expect(child.signal, output).toBeNull();
      expect(elapsed, output).toBeLessThan(outerDeadline);
      if (mode === "report-permission-error") {
        expect(child.status, output).toBeTypeOf("number");
        expect(child.status, output).not.toBe(0);
        expect(output).toMatch(/EACCES: permission denied, open ['"]generated-artifacts\/wls-locked-binary\/browser\.json['"]/);
        expect(output).not.toContain("PASS: locked binary package gate");
        for (const marker of ["audit-launch-attempt.json", "spawn-state.json", "ready.json", "child-result.json"]) {
          expect(existsSync(resolve(work, marker)), `Audit must not launch: ${marker}`).toBe(false);
        }
        assertGone(parentPid!);
        // An unwritable destination cannot be updated to RUNNING or FAIL.
        // This is still valid *old* evidence, never a successful current gate.
        expect(readFileSync(reportPath, "utf8")).toBe(seed);
        verifyLockedBinaryReport(JSON.parse(readFileSync(reportPath, "utf8")));
        return;
      }
      expect(JSON.parse(readFileSync(resolve(work, "audit-launch-attempt.json"), "utf8")))
        .toEqual({ attempted: true });
      expect(JSON.parse(readFileSync(resolve(work, "spawn-state.json"), "utf8")))
        .toEqual({ status: "RUNNING" }); // Old PASS was erased before the native attempt.
      if (mode === "spawn-error" || mode === "permission-error") {
        if (mode === "spawn-error") {
          expect(existsSync(resolve(work, "nonexistent-audit-executable"))).toBe(false);
        } else {
          expect(statSync(resolve(work, "non-executable-audit")).mode & 0o111).toBe(0);
        }
        expect(existsSync(resolve(work, "ready.json"))).toBe(false); // No audit child entered.
      } else {
        const ready = JSON.parse(readFileSync(resolve(work, "ready.json"), "utf8"));
        auditPid = ready.pid;
        expect(ready.status).toBe("RUNNING");
        assertGone(auditPid!);
      }
      assertGone(parentPid!);
      const result = JSON.parse(readFileSync(resolve(work, "child-result.json"), "utf8"));
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      if (mode === "pass") {
        expect(child.status, output).toBe(0);
        expect(result).toEqual({ status: 0, signal: null, error: null });
        verifyLockedBinaryReport(report);
        expect(output).toContain("PASS: locked binary package gate");
      } else {
        expect(child.status, output).toBeTypeOf("number");
        expect(child.status, output).not.toBe(0);
        if (mode === "no-report" || mode === "malformed-json" || mode === "incomplete-evidence") {
          // The real child succeeded; only the parent's report read/validation
          // can reject these incomplete outputs and replace them with FAIL.
          expect(result).toEqual({ status: 0, signal: null, error: null });
          if (mode === "incomplete-evidence") {
            // Parseable PASS with no browser results must reach the real
            // verifier, not fail JSON parsing or the child-exit checks.
            expect(report.error).toMatch(/AssertionError/);
            for (const engine of ["chromium", "firefox", "webkit"]) {
              expect(report.error).toContain(engine);
            }
          } else {
            expect(report.error).toMatch(mode === "no-report"
              ? /Locked binary audit did not complete/ : /SyntaxError/);
          }
        } else {
          expect(result).toEqual({
            status: null,
            signal: mode === "spawn-error" || mode === "permission-error"
              ? null : mode === "sigterm" ? "SIGTERM" : "SIGKILL",
            error: mode === "spawn-error" ? "ENOENT" : mode === "permission-error"
              ? "EACCES" : mode === "hang" ? "ETIMEDOUT" : null,
          });
          expect(report.error).toMatch(mode === "spawn-error" ? /ENOENT/
            : mode === "permission-error" ? /EACCES/ : mode === "hang"
              ? /ETIMEDOUT/ : new RegExp(`exit=null signal=${mode.toUpperCase()}`));
        }
        expect(report.status).toBe("FAIL");
        expect(report.results).toBeUndefined();
        expect(output).not.toContain("PASS: locked binary package gate");
        expect(() => verifyLockedBinaryReport(report)).toThrow();
        expect(readFileSync(reportPath, "utf8")).not.toBe(seed);
      }
    } finally {
      // Clean up only after verdict assertions. Emergency cleanup cannot turn a
      // failed deadline or surviving process into a passing lifecycle result.
      try {
        if (parentPid) {
          try { process.kill(-parentPid, "SIGKILL"); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
          }
        }
        const readyPath = resolve(work, "ready.json");
        try {
          auditPid ??= JSON.parse(readFileSync(readyPath, "utf8")).pid;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        if (auditPid) {
          try { process.kill(auditPid, "SIGKILL"); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
          }
        }
      } finally {
        // Restore permissions even when a verdict assertion or native probe
        // fails; restricted fixture directories must not leak into later runs.
        if (existsSync(reportDirectory)) chmodSync(reportDirectory, 0o700);
        if (existsSync(reportPath)) chmodSync(reportPath, 0o600);
        rmSync(work, { recursive: true, force: true });
      }
    }
  }, 15_000);
}
