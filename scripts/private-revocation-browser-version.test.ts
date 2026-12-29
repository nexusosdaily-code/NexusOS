/** Refusal controls only; actual upgrade evidence is recorded separately. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async importOriginal => ({
  ...await importOriginal<typeof import("node:child_process")>(), spawn,
}));
import { measureNativeWebKitVersion, parseNativeWebKitVersion } from "./private-revocation-browser-version";
import { BrowserCleanupUnverified } from "./private-revocation-browser-process";

afterEach(() => { vi.restoreAllMocks(); spawn.mockReset(); });

describe("native WebKit version measurement", () => {
  it("accepts only native WPE version output, never driver, manifest or UA labels", () => {
    expect(parseNativeWebKitVersion("WPE WebKit 2.53.3 (unknown)\n")).toBe("2.53.3");
    for (const output of ["27.2", "Version/27.2 Safari/605.1.15",
      "WPE WebKit 2.53.3 (unknown)\nuntrusted extra", "WPE WebKit unknown (unknown)", ""]) {
      expect(() => parseNativeWebKitVersion(output)).toThrow();
    }
  });

  function child(pid: number | undefined = 123456) {
    return Object.assign(new EventEmitter(), {
      pid, exitCode: null, signalCode: null, kill: vi.fn(),
      stdout: Object.assign(new EventEmitter(), { readableEnded: true, destroy: vi.fn() }),
      stderr: Object.assign(new EventEmitter(), { readableEnded: true, destroy: vi.fn() }),
    });
  }
  function probe(error: Error | null, output = "WPE WebKit 2.53.3 (unknown)\n", pid?: number) {
    const process = child(pid);
    spawn.mockImplementation(() => {
      queueMicrotask(() => {
        process.stdout.emit("data", Buffer.from(output));
        if (error) process.emit("error", error);
        process.emit("close", error ? 23 : 0, null);
      });
      return process;
    });
    return process;
  }
  function exited() {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("absent"), { code: "ESRCH" });
    });
  }

  it("uses the verified native binary, no shell/profile, and requires absent PID", async () => {
    probe(null); exited();
    expect(await measureNativeWebKitVersion("/synthetic/minibrowser-wpe/bin/MiniBrowser")).toBe("2.53.3");
    const [path, args, options] = spawn.mock.calls[0];
    expect(path).toBe("/synthetic/minibrowser-wpe/bin/MiniBrowser");
    expect(args).toEqual(["--version"]);
    expect(options.stdio).toEqual(["ignore", "pipe", "pipe"]);
    expect(options.shell).toBeUndefined();
    expect(options.env.LD_LIBRARY_PATH).toMatch(
      /^\/synthetic\/minibrowser-wpe\/lib:\/synthetic\/minibrowser-wpe\/sys\/lib/);
    expect(process.kill).toHaveBeenCalledWith(123456, 0);
  });

  it("refuses a failed/timeout probe even when it printed a plausible version", async () => {
    probe(new Error("failed")); exited();
    await expect(measureNativeWebKitVersion("/synthetic/MiniBrowser")).rejects.toThrow(
      "requires clean exit");
  });

  it("refuses a probe with no owned child PID", async () => {
    const process = probe(null);
    Object.assign(process, { pid: undefined });
    await expect(measureNativeWebKitVersion("/synthetic/MiniBrowser")).rejects.toThrow(
      "must own a child PID");
  });

  it("preserves cleanup uncertainty when the version child remains alive", async () => {
    probe(null);
    vi.spyOn(process, "kill").mockReturnValue(true);
    await expect(measureNativeWebKitVersion("/synthetic/MiniBrowser")).rejects.toBeInstanceOf(
      BrowserCleanupUnverified);
  });

  it("preserves cleanup uncertainty when absence cannot be verified", async () => {
    probe(null);
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("refused"), { code: "EPERM" });
    });
    await expect(measureNativeWebKitVersion("/synthetic/MiniBrowser")).rejects.toBeInstanceOf(
      BrowserCleanupUnverified);
  });

  it("bounds missing pipe closure independently of the execution deadline", async () => {
    vi.useFakeTimers();
    const process = child();
    spawn.mockReturnValue(process);
    try {
      const result = expect(measureNativeWebKitVersion("/synthetic/MiniBrowser"))
        .rejects.toBeInstanceOf(BrowserCleanupUnverified);
      await vi.advanceTimersByTimeAsync(6_000);
      await result;
      expect(process.kill).toHaveBeenCalledWith("SIGKILL");
      expect(process.stdout.destroy).toHaveBeenCalledOnce();
      expect(process.stderr.destroy).toHaveBeenCalledOnce();
      // A delayed close must not turn the deadline refusal into success.
      process.emit("close", 0, null);
    } finally { vi.useRealTimers(); }
  });
});
