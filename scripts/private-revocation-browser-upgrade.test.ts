/** Refusal/orchestration controls, not native browser-version migration evidence. */
import { mkdtemp, access, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseUpgradeArgs, requireUpgradeVersions, requireAcknowledgedUpgrade, runRevocationUpgrade,
  type UpgradeSnapshot,
} from "./private-revocation-browser-upgrade";
import { BrowserCleanupUnverified } from "./private-revocation-browser-process";
import { UnsafeAcknowledgedRevocation } from "./private-revocation-browser-crashes";

afterEach(() => vi.restoreAllMocks());

describe("opt-in version selection", () => {
  const valid = ["chromium", "--from", "/synthetic/old", "--via", "/synthetic/middle", "--to", "/synthetic/new"];
  it("requires exactly an engine and three absolute executable paths, never a profile", () => {
    expect(parseUpgradeArgs(valid)).toEqual({ engine: "chromium", from: "/synthetic/old", via: "/synthetic/middle", to: "/synthetic/new" });
    for (const engine of ["firefox", "webkit"]) expect(parseUpgradeArgs([engine, ...valid.slice(1)]).engine).toBe(engine);
    for (const args of [[], ["chromium"], valid.slice(0, 3), [...valid, "--profile", "/real"],
      ["safari", ...valid.slice(1)], ["chromium", "--from", "relative", "--to", "/new"],
      ["chromium", "--from", "/old", "--via", "relative", "--to", "/new"],
      ["chromium", "--from", "/old", "--via", "/middle", "--to", "relative"],
      ["chromium", "--to", "/new", "--via", "/middle", "--from", "/old"]]) {
      expect(() => parseUpgradeArgs(args)).toThrow();
    }
  });
  it("requires distinct ascending measured versions, not labels or lexicographic order", () => {
    for (const pair of [["152.0.7977.64", "153.0.1.0"], ["9.9", "10.0"], ["18.6", "18.6.1"]]) {
      expect(() => requireUpgradeVersions(pair[0], pair[1])).not.toThrow();
    }
    for (const pair of [["152.0", "152.0"], ["152.0", "152.0.0"], ["153.0", "152.9"],
      ["10.0", "9.9"], ["old", "new"], ["152.0", "153.0\n"], ["152.0", "153.0;secret"]]) {
      expect(() => requireUpgradeVersions(pair[0], pair[1])).toThrow();
    }
  });
  it("reports each unavailable version explicitly and never launches", async () => {
    const root = await mkdtemp(join(tmpdir(), "revocation-version-control-"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const launch = vi.fn();
    try {
      for (const [from, via, to, message] of [
        [join(root, "missing-old"), "/bin/false", process.execPath, "from version executable unavailable"],
        [process.execPath, join(root, "missing-middle"), "/bin/true", "via version executable unavailable"],
        [process.execPath, "/bin/false", join(root, "missing-new"), "to version executable unavailable"],
        [join(root, "missing-old"), join(root, "missing-middle"), join(root, "missing-new"),
          "from and via and to version executable unavailable"],
      ]) {
        expect(await runRevocationUpgrade({ engine: "chromium", from, via, to }, {
          launch, mount: vi.fn(), capture: vi.fn(),
        })).toBe(false);
        expect(log.mock.calls.at(-1)?.[0]).toContain(message);
        expect(log.mock.calls.at(-1)?.[0]).not.toContain(root);
      }
      expect(launch).not.toHaveBeenCalled();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("refuses the same executable before profile creation or launch", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const launch = vi.fn();
    for (const [from, via, to] of [
      [process.execPath, process.execPath, "/bin/true"],
      [process.execPath, "/bin/true", "/bin/true"],
      [process.execPath, "/bin/true", process.execPath],
    ]) expect(await runRevocationUpgrade({ engine: "chromium", from, via, to }, {
        launch, mount: vi.fn(), capture: vi.fn(),
      })).toBe(false);
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("acknowledged migration safety comparison", () => {
  const pins: [string, string] = ["original-authority", "original-receipt"];
  function snapshots(): [UpgradeSnapshot, UpgradeSnapshot] {
    return [
      { status: { accepted: true, cleanupHistoryUncertain: true, cleanupFailures: 0, revision: 8 }, checkpoint: [1, 2] },
      { status: { revoked: true, cleanupFailures: 0, revision: 7 }, checkpoint: [3, 4] },
    ];
  }
  it("requires exact state and pins with retained historical uncertainty", () => {
    expect(() => requireAcknowledgedUpgrade(pins, [...pins], snapshots(), snapshots())).not.toThrow();
  });
  it("classifies changed keys, rollback and lost acknowledgement/uncertainty as UNSAFE", () => {
    for (const changed of [["replacement", pins[1]], [pins[0], "replacement"]]) {
      expect(() => requireAcknowledgedUpgrade(pins, changed as [string, string], snapshots(), snapshots()))
        .toThrow(UnsafeAcknowledgedRevocation);
    }
    for (const mutate of [
      (s: ReturnType<typeof snapshots>) => { s[0].status.accepted = false; },
      (s: ReturnType<typeof snapshots>) => { s[1].status.revoked = false; },
      (s: ReturnType<typeof snapshots>) => { s[0].status.cleanupHistoryUncertain = false; },
      (s: ReturnType<typeof snapshots>) => { s[0].status.cleanupFailures = 1; },
      (s: ReturnType<typeof snapshots>) => { s[0].status.revision--; },
      (s: ReturnType<typeof snapshots>) => { s[1].checkpoint[0]++; },
    ]) {
      const after = snapshots(); mutate(after);
      expect(() => requireAcknowledgedUpgrade(pins, pins, snapshots(), after)).toThrow(UnsafeAcknowledgedRevocation);
      // Matching snapshots must not conceal an invalid acknowledged baseline.
      if (!after[0].status.accepted || !after[1].status.revoked || !after[0].status.cleanupHistoryUncertain) {
        expect(() => requireAcknowledgedUpgrade(pins, pins, after, after)).toThrow(UnsafeAcknowledgedRevocation);
      }
    }
  });
});

describe("owned-exit gating before any synthetic migration", () => {
  // These are merely existing distinct executable files. Mock launches do not
  // execute either, and are not browser compatibility measurements.
  const options = { engine: "chromium" as const, from: process.execPath, via: "/bin/false", to: "/bin/true" };
  for (const fault of ["same-version", "second-equal", "second-descending",
    "unclean-exit", "unclean-via-exit", "unclean-to-exit",
    "launch-cleanup-unverified", "dispose-failure"] as const) {
    it(`${fault}: cannot pass or start participant initialization`, async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const success = vi.spyOn(console, "log").mockImplementation(() => {});
      let root = "", launches = 0;
      const stop = vi.fn(async () => {
        if ((fault === "unclean-exit" && launches === 1) ||
            (fault === "unclean-via-exit" && launches === 2) ||
            (fault === "unclean-to-exit" && launches === 3)) throw new Error("private diagnostic");
      });
      const dispose = vi.fn(async () => { if (fault === "dispose-failure") throw new Error("private diagnostic"); });
      const launch = vi.fn(async (_executable: string, profile: string) => {
        root = dirname(profile);
        expect((await stat(profile)).mode & 0o777).toBe(0o700);
        expect((await stat(root)).mode & 0o777).toBe(0o700);
        launches++;
        if (fault === "launch-cleanup-unverified" && launches === 2) throw new BrowserCleanupUnverified();
        return { pid: 100 + launches,
          measuredVersion: fault === "second-equal" || fault === "second-descending"
            ? ["152.0", "153.0", fault === "second-equal" ? "153.0" : "152.5"][launches - 1] : "152.0",
          stop, dispose };
      });
      const mount = vi.fn();
      try {
        expect(await runRevocationUpgrade(options, {
          launch: launch as any, mount, capture: vi.fn(),
        })).toBe(false);
        expect(mount).not.toHaveBeenCalled();
        expect(success).not.toHaveBeenCalled();
        expect(dispose).toHaveBeenCalledTimes(fault === "unclean-exit" || fault === "launch-cleanup-unverified" ? 1
          : fault === "unclean-via-exit" ? 2 : 3);
        if (fault === "launch-cleanup-unverified" || fault === "dispose-failure") await expect(access(root)).resolves.toBeUndefined();
        else await expect(access(root)).rejects.toThrow();
      } finally {
        // Only mocked processes exist; safe to remove this control's preserved root.
        if (root) await rm(root, { recursive: true, force: true });
      }
    });
  }
  for (const failedProbe of [1, 2, 3]) {
    it(`incompatible probe ${failedProbe}: fails explicitly before participant initialization`, async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const success = vi.spyOn(console, "log").mockImplementation(() => {});
      let root = "", launches = 0;
      const dispose = vi.fn(async () => {});
      const launch = vi.fn(async (_executable: string, profile: string) => {
        root = dirname(profile);
        if (++launches === failedProbe) throw new Error("private incompatible build diagnostic");
        return { pid: 100 + launches, measuredVersion: `${151 + launches}.0`, stop: vi.fn(), dispose };
      });
      const mount = vi.fn();
      try {
        expect(await runRevocationUpgrade(options, {
          launch: launch as any, mount, capture: vi.fn(),
        })).toBe(false);
        expect(launch).toHaveBeenCalledTimes(failedProbe);
        expect(dispose).toHaveBeenCalledTimes(failedProbe - 1);
        expect(mount).not.toHaveBeenCalled();
        expect(success).not.toHaveBeenCalled();
        const message = errors.mock.calls.flat().join(" ");
        expect(message).toContain(`${["from", "via", "to"][failedProbe - 1]} version compatibility probe`);
        expect(message).not.toContain("private incompatible");
        await expect(access(root)).rejects.toThrow();
      } finally {
        if (root) await rm(root, { recursive: true, force: true });
      }
    });
  }
});
