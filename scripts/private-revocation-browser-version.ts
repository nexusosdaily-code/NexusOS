/** WebKit's Playwright version is driver-constant, not a native measurement. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, open, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BrowserCleanupUnverified } from "./private-revocation-browser-process";

export function parseNativeWebKitVersion(output: string) {
  const match = /^WPE WebKit (\d+\.\d+\.\d+) \([^\r\n]*\)\s*$/.exec(output);
  assert.ok(match, "Unrecognised native WPE WebKit version");
  return match[1];
}

export type NativeExecutableIdentity = { dev: number; ino: number };

/**
 * Browser evidence requires the identity captured during native ownership
 * verification. Omitting owner is for isolated process/refusal controls only.
 * --version takes no profile. A descendant can retain the output pipes after
 * the owned child exits. Do not use execFile: its timeout/overflow handling
 * destroys the read ends, concealing whether inherited writers actually closed.
 */
export async function measureNativeWebKitVersion(nativeExecutable: string,
  owner?: { pid: number; file: NativeExecutableIdentity }) {
  // Pin the already-owned executable, not a pathname that can be replaced
  // between verification and exec. Keep the descriptor open through child close.
  const pinned = owner ? await open(`/proc/${owner.pid}/exe`, "r") : undefined;
  async function unchanged() {
    if (!owner || !pinned) return;
    const same = (file: NativeExecutableIdentity) =>
      file.dev === owner.file.dev && file.ino === owner.file.ino;
    assert.ok(same(await pinned.stat()) && same(await stat(nativeExecutable)),
      "Native WebKit executable identity changed");
    await access(nativeExecutable, constants.X_OK);
  }
  try {
  await unchanged();
  const libraryRoot = join(dirname(nativeExecutable), "..");
  let pid: number | undefined, output = "", failed = false, cleanupUnverified = false;
  await new Promise<void>(resolve => {
    let settled = false;
    const child = spawn(pinned ? `/proc/${process.pid}/fd/${pinned.fd}` : nativeExecutable, ["--version"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, LD_LIBRARY_PATH:
        [join(libraryRoot, "lib"), join(libraryRoot, "sys/lib"), process.env.LD_LIBRARY_PATH]
          .filter(Boolean).join(":") },
    });
    pid = child.pid;
    function killOwned() {
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      } catch { cleanupUnverified = true; }
    }
    const execution = setTimeout(() => { failed = true; killOwned(); }, 5_000);
    // Allow one second after the execution timeout for close/pipe drainage.
    // Never equate destroying our read ends with verifying descendant cleanup.
    const deadline = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupUnverified = true;
      clearTimeout(execution);
      killOwned();
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolve();
    }, 6_000);
    for (const [stream, capture] of [[child.stdout!, true], [child.stderr!, false]] as const) {
      let bytes = 0;
      stream.on("data", (chunk: Buffer) => {
        if (settled || failed) return;
        bytes += chunk.length;
        if (bytes > 4096) {
          failed = true;
          killOwned(); // Keep draining; only genuine EOF verifies pipe closure.
        } else if (capture) output += chunk.toString("utf8");
      });
      stream.on("error", () => { failed = true; cleanupUnverified = true; killOwned(); });
    }
    child.once("error", () => { failed = true; });
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(execution);
      clearTimeout(deadline);
      failed ||= code !== 0 || signal !== null;
      cleanupUnverified ||= !child.stdout!.readableEnded || !child.stderr!.readableEnded;
      resolve();
    });
  });
  assert.ok(pid, "Native WebKit version probe must own a child PID");
  if (cleanupUnverified) throw new BrowserCleanupUnverified();
  if (pid) {
    try { process.kill(pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw new BrowserCleanupUnverified();
      pid = undefined;
    }
    if (pid) throw new BrowserCleanupUnverified();
  }
  assert.equal(failed, false, "Native WebKit version probe requires clean exit");
  await unchanged();
  return parseNativeWebKitVersion(output);
  } finally {
    await pinned?.close();
  }
}
