/**
 * Real process-only controls, NOT browser migration evidence.
 * Playwright's connection is replaced for native/upgrade propagation controls;
 * uncertainty controls additionally refuse only a selected PID absence verdict.
 * spawn, deadlines, signals, /proc ownership and supervisor records remain
 * real. Genuine PID absence is required before teardown. No actual profiles or
 * participant material.
 * Linux and a C compiler (`cc`) are required; compiler failure is not a pass.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { access, copyFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const observed = vi.hoisted(() => ({
  probes: [] as { child: ChildProcess; exit: Promise<unknown[] | null>; close: Promise<unknown[]>;
    errors: NodeJS.ErrnoException[]; spawned: boolean; output: string }[],
  beforeProbe: vi.fn(),
  beforeRemove: vi.fn(),
  launch: vi.fn(),
}));
vi.mock("playwright-core", () => ({
  chromium: {}, firefox: {}, webkit: { launchPersistentContext: observed.launch },
}));
vi.mock("node:child_process", async importOriginal => {
  const original = await importOriginal<typeof import("node:child_process")>();
  return {
    ...original,
    // Observation only: preserve real process creation, pipes and signals.
    spawn: (...args: Parameters<typeof original.spawn>) => {
      const versionProbe = args[1]?.length === 1 && args[1][0] === "--version";
      if (versionProbe) observed.beforeProbe(String(args[0]).startsWith("/proc/")
        ? readlinkSync(args[0] as string) : args[0]);
      const child = original.spawn(...args);
      if (versionProbe) {
      // events.once("exit"/"close") rejects on "error". Failed spawns have no
      // exit event; observe their error and close explicitly, without creating
      // rejected observation promises or synthesising a successful exit.
      const errors: NodeJS.ErrnoException[] = [];
      const exit = new Promise<unknown[] | null>(resolve => {
        child.once("exit", (...args) => resolve(args));
        child.once("error", error => { errors.push(error); resolve(null); });
      });
      const close = new Promise<unknown[]>(resolve => child.once("close", (...args) => resolve(args)));
      const probe = { child, exit, close, errors, spawned: false, output: "" };
      child.stdout?.on("data", chunk => { probe.output += chunk; });
      child.once("spawn", () => { probe.spawned = true; });
      observed.probes.push(probe);
      }
      return child;
    },
  };
});
vi.mock("node:fs/promises", async importOriginal => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return { ...original, rm: async (...args: Parameters<typeof original.rm>) => {
    observed.beforeRemove(args[0]);
    return original.rm(...args);
  } };
});

import { measureNativeWebKitVersion } from "./private-revocation-browser-version";
import { bounded, BrowserCleanupUnverified, launchRevocationProfile } from "./private-revocation-browser-process";
import { runRevocationUpgrade } from "./private-revocation-browser-upgrade";

const realKill = process.kill.bind(process);

describe.skipIf(process.platform !== "linux")("native WebKit version: real process controls (not migration evidence)", () => {
  let root: string, executable: string, replacement: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "revocation-version-process-control-"));
    executable = join(root, "MiniBrowser");
    execFileSync("cc", [
      fileURLToPath(new URL("./fixtures/private-revocation-version-process.c", import.meta.url)),
      "-o", executable,
    ], { stdio: "pipe" });
    replacement = join(root, "other-MiniBrowser");
    execFileSync("cc", [
      fileURLToPath(new URL("./fixtures/private-revocation-version-process.c", import.meta.url)),
      '-DCONTROL_VERSION="9.99.9"', "-o", replacement,
    ], { stdio: "pipe" });
    await writeFile(`${replacement}.mode`, "clean", { mode: 0o600 });
    expect(execFileSync(replacement, ["--version"], { encoding: "utf8" }))
      .toBe("WPE WebKit 9.99.9 (unknown)\n");
    await rm(`${replacement}.pid`);
  });
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });
  afterEach(async () => {
    vi.restoreAllMocks();
    observed.launch.mockReset();
    observed.beforeProbe.mockReset();
    observed.beforeRemove.mockReset();
    // Attempt every PID even if one cleanup fails; never leave a helper behind
    // merely because the assertion which reads its PID was not reached.
    await cleanupFixturePids();
    const closed = await Promise.allSettled(observed.probes.map(({ close }) => bounded(close, 2_000)));
    observed.probes.length = 0;
    for (const result of closed) expect(result.status).toBe("fulfilled");
  });

  async function mode(value: string) {
    await writeFile(`${executable}.mode`, value, { mode: 0o600 });
    await rm(`${executable}.pid`, { force: true });
    await rm(`${executable}.helper.pid`, { force: true });
  }
  function absent(pid: number) {
    assert.throws(() => process.kill(pid, 0),
      (error: NodeJS.ErrnoException) => error.code === "ESRCH");
  }
  async function helperPid() {
    const pid = Number(await readFile(`${executable}.helper.pid`, "utf8"));
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    return pid;
  }
  async function cleanupFixturePids(extra: number[] = []) {
    let helper: number | undefined;
    try { helper = await helperPid(); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // Failed spawns have no PID; preserve that distinction rather than inventing
    // a process to signal or an exit to verify.
    const pids = new Set([...extra,
      ...observed.probes.flatMap(({ child }) => child.pid === undefined ? [] : [child.pid]),
      ...(helper ? [helper] : [])]);
    const results = await Promise.allSettled([...pids].map(async pid => {
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      try { process.kill(pid, "SIGKILL"); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
      await bounded((async () => {
        for (;;) {
          try { process.kill(pid, 0); } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
            throw error;
          }
          await delay(10);
        }
      })(), 2_000);
      absent(pid);
    }));
    for (const result of results) expect(result.status).toBe("fulfilled");
  }
  async function outcome() {
    expect(observed.probes).toHaveLength(1);
    const probe = observed.probes[0];
    const pid = Number(await readFile(`${executable}.pid`, "utf8"));
    expect(pid).toBe(probe.child.pid);
    const exit = await bounded(probe.exit), close = await bounded(probe.close);
    expect(close).toEqual(exit);
    absent(pid);
    return exit;
  }

  type Unavailable = "removed" | "non-executable";
  async function disposableExecutable() {
    const directory = await mkdtemp(join(root, "unavailable-"));
    const path = join(directory, "MiniBrowser");
    await copyFile(executable, path);
    await writeFile(`${path}.mode`, "clean", { mode: 0o600 });
    return path;
  }
  function makeUnavailable(path: string, fault: Unavailable) {
    if (fault === "removed") rmSync(path);
    else chmodSync(path, 0o600);
  }
  async function failedSpawn(path: string, fault: Unavailable, pinned = false) {
    const probe = observed.probes.at(-1)!;
    if (pinned) {
      expect(probe.child.spawnargs[0]).toMatch(/^\/proc\/\d+\/fd\/\d+$/);
      expect(probe.child.spawnargs.slice(1)).toEqual(["--version"]);
    } else expect(probe.child.spawnargs).toEqual([path, "--version"]);
    expect(await bounded(probe.exit, 2_000)).toBeNull();
    expect(await bounded(probe.close, 2_000)).toEqual([fault === "removed" ? -2 : -13, null]);
    expect(probe.errors).toHaveLength(1);
    expect(probe.errors[0].code).toBe(fault === "removed" ? "ENOENT" : "EACCES");
    expect(probe.spawned).toBe(false);
    expect(probe.child.pid).toBeUndefined(); // No owned PID, hence no child left to orphan.
    await expect(access(`${path}.pid`)).rejects.toMatchObject({ code: "ENOENT" });
  }
  async function pinnedProbe(path: string) {
    const probe = observed.probes.at(-1)!;
    expect(probe.child.spawnargs[0]).toMatch(/^\/proc\/\d+\/fd\/\d+$/);
    expect(probe.child.spawnargs.slice(1)).toEqual(["--version"]);
    expect(probe.spawned).toBe(true);
    expect(probe.errors).toEqual([]);
    expect(await bounded(probe.exit)).toEqual([0, null]);
    expect(await bounded(probe.close)).toEqual([0, null]);
    expect(probe.output).toBe("WPE WebKit 2.53.3 (unknown)\n");
    expect(Number(await readFile(`${path}.pid`, "utf8"))).toBe(probe.child.pid);
    absent(probe.child.pid!);
  }

  // Connection adapter only: the launcher, supervisor, ownership checks and
  // native processes remain real. The stand-in never opens a browser profile.
  function nativeConnection() {
    const supervisors: ChildProcess[] = [], exits: Promise<unknown[]>[] = [];
    const nativePids: number[] = [], profiles: string[] = [], metadataPaths: string[] = [];
    let removalChecks = 0;
    function processesAbsent() {
      // Independent observation, not another injected production absence verdict.
      const pids = [...nativePids, ...supervisors.map(child => child.pid!),
        ...observed.probes.flatMap(probe => probe.child.pid ? [probe.child.pid] : [])];
      for (const pid of pids) {
        assert.throws(() => realKill(pid, 0),
          (error: NodeJS.ErrnoException) => error.code === "ESRCH");
      }
    }
    observed.beforeRemove.mockImplementation((path: string) => {
      if (metadataPaths.some(metadata => dirname(metadata) === path) ||
        profiles.some(profile => profile === path || dirname(profile) === path)) {
        processesAbsent();
        removalChecks++;
      }
    });
    observed.launch.mockImplementation(async (path, options) => {
      profiles.push(path);
      const child = spawn(options.executablePath, [
        `--user-data-dir=${path}`, "--inspector-pipe",
      ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
      supervisors.push(child);
      const exited = once(child, "exit");
      exits.push(exited);
      const metadata = join(dirname(options.executablePath), "lifecycle.json");
      metadataPaths.push(metadata);
      const running = await bounded((async () => {
        for (;;) {
          const record = await readFile(metadata, "utf8").then(JSON.parse).catch(() => null);
          if (record?.state === "running") return record;
          await delay(10);
        }
      })());
      nativePids.push(running.browserPid);
      let connected = true;
      return {
        browser: () => ({ isConnected: () => connected }), pages: () => [],
        setDefaultTimeout() {}, setDefaultNavigationTimeout() {},
        async close() {
          if (connected) {
            process.kill(running.browserPid, "SIGTERM");
            await bounded(exited);
            connected = false;
          }
        },
      };
    });
    return {
      profiles, nativePids, supervisors,
      get removalChecks() { return removalChecks; },
      async verifyExit(preservedProfile?: string) {
        expect(nativePids.length).toBeGreaterThan(0);
        for (const exit of exits) expect(await bounded(exit)).toEqual([0, null]);
        processesAbsent();
        for (const [index, metadata] of metadataPaths.entries()) {
          if (profiles[index] === preservedProfile) {
            expect((await stat(dirname(metadata))).mode & 0o777).toBe(0o700);
            expect(JSON.parse(await readFile(metadata, "utf8"))).toEqual({
              supervisorPid: supervisors[index].pid, browserPid: nativePids[index],
              state: "exited", code: 0, signal: null,
            });
          } else {
            await expect(access(dirname(metadata))).rejects.toMatchObject({ code: "ENOENT" });
          }
        }
      },
      async emergencyCleanup() {
        await cleanupFixturePids([...nativePids, ...supervisors.map(child => child.pid!)]);
        await Promise.all(exits.map(exit => bounded(exit)));
        // Even if an assertion above failed, never delete a fixture root until
        // genuine (restored) PID checks prove every owned process is gone.
        for (const pid of [...nativePids, ...supervisors.map(child => child.pid!)]) absent(pid);
      },
    };
  }

  function unavailableWithCleanupRefusal(
    target: string, fault: Unavailable, connection: ReturnType<typeof nativeConnection>,
    owner: "native" | "supervisor",
  ) {
    let cleanupPid: number | undefined;
    const refused = vi.fn();
    const realKill = process.kill.bind(process);
    const kill = vi.spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
      if (signal === 0 && pid === cleanupPid) {
        refused(pid);
        throw Object.assign(new Error("synthetic cleanup absence refusal"), { code: "EPERM" });
      }
      return realKill(pid, signal);
    }) as typeof process.kill);
    observed.beforeProbe.mockImplementation((binary: string) => {
      if (binary !== target) return;
      // Ownership was established from real /proc identities. Fail only this
      // launch's cleanup verdict, never a version probe or another session.
      cleanupPid = owner === "native" ? connection.nativePids.at(-1) : connection.supervisors.at(-1)?.pid;
      expect(cleanupPid).toBeGreaterThan(1);
      makeUnavailable(binary, fault);
    });
    return { kill, refused };
  }

  for (const fault of ["removed", "non-executable"] as const) {
    it(`${fault}: actual spawn failure promptly refuses a version without an owned child`, async () => {
      const path = await disposableExecutable();
      makeUnavailable(path, fault);
      if (fault === "non-executable") expect((await stat(path)).mode & 0o777).toBe(0o600);
      const kill = vi.spyOn(process, "kill");
      await expect(bounded(measureNativeWebKitVersion(path), 2_000)).rejects.toThrow("must own a child PID");
      expect(observed.probes).toHaveLength(1);
      await failedSpawn(path, fault);
      expect(kill).not.toHaveBeenCalled(); // Never signal an absent/undefined PID.
      expect(observed.launch).not.toHaveBeenCalled();
    });

    it(`${fault}: a native probe race refuses bootstrap and cleans up every owned process`, async () => {
      const path = await disposableExecutable();
      const profileRoot = await mkdtemp(join(root, "native-profile-"));
      const profile = await mkdtemp(join(profileRoot, "profile-"));
      const connection = nativeConnection();
      // Runs after /proc ownership verification, immediately before real spawn.
      observed.beforeProbe.mockImplementation((binary: string) => {
        expect(binary).toBe(path);
        makeUnavailable(binary, fault);
      });
      try {
        await expect(bounded(launchRevocationProfile(path, profile, "webkit"), 4_000))
          .rejects.toThrow("Synthetic native browser process bootstrap refused");
        expect(observed.beforeProbe).toHaveBeenCalledTimes(1);
        if (fault === "non-executable") await failedSpawn(path, fault, true);
        else await pinnedProbe(path);
        await connection.verifyExit();
        // Native launch owns lifecycle metadata, not its caller's profile.
        expect(await readdir(profileRoot)).toEqual([profile.slice(profileRoot.length + 1)]);
        expect(await readdir(profile)).toEqual([]);
      } finally {
        await connection.emergencyCleanup();
        await rm(profileRoot, { recursive: true, force: true });
      }
    }, 8_000);

    for (const owner of ["native", "supervisor"] as const) {
      it(`${fault}: unavailable version plus unverified ${owner} cleanup propagates BrowserCleanupUnverified at native launch`, async () => {
        const path = await disposableExecutable();
        const profileRoot = await mkdtemp(join(root, "unverified-native-"));
        const profile = await mkdtemp(join(profileRoot, "profile-"));
        const connection = nativeConnection();
        const { kill, refused } = unavailableWithCleanupRefusal(path, fault, connection, owner);
        try {
          await expect(bounded(launchRevocationProfile(path, profile, "webkit"), 4_000))
            .rejects.toBeInstanceOf(BrowserCleanupUnverified);
          expect(observed.probes).toHaveLength(1);
          if (fault === "non-executable") await failedSpawn(path, fault, true);
          else await pinnedProbe(path); // Real execution of the pinned image, not a mocked result.
          expect(refused).toHaveBeenCalledTimes(1);
          expect(refused).toHaveBeenCalledWith(owner === "native"
            ? connection.nativePids[0] : connection.supervisors[0].pid);
          expect(observed.launch).toHaveBeenCalledTimes(1);
          expect(await readdir(profile)).toEqual([]);
          kill.mockRestore();
          await connection.verifyExit(profile);
          expect(await readdir(profileRoot)).toEqual(expect.arrayContaining([
            profile.slice(profileRoot.length + 1), expect.stringMatching(/^process-/),
          ]));
          expect(await readdir(profileRoot)).toHaveLength(2);
        } finally {
          kill.mockRestore();
          await connection.emergencyCleanup();
          await rm(profileRoot, { recursive: true, force: true });
        }
      }, 8_000);

      for (const role of ["from", "via", "to"] as const) {
        it(`${fault}: ${role} version failure with unverified ${owner} cleanup retains the upgrade root without participant setup`, async () => {
          const from = await disposableExecutable(), via = await disposableExecutable(), to = await disposableExecutable();
          const connection = nativeConnection();
          const target = { from, via, to }[role];
          const { kill, refused } = unavailableWithCleanupRefusal(target, fault, connection, owner);
          const cleanupErrors: unknown[] = [];
          const launch = vi.fn(async (...args: Parameters<typeof launchRevocationProfile>) => {
            try { return await launchRevocationProfile(...args); }
            catch (error) { cleanupErrors.push(error); throw error; }
          });
          const mount = vi.fn(), capture = vi.fn();
          const errors = vi.spyOn(console, "error").mockImplementation(() => {});
          const logs = vi.spyOn(console, "log").mockImplementation(() => {});
          try {
            expect(await bounded(runRevocationUpgrade({ engine: "webkit", from, via, to },
              { launch, mount, capture }), 6_000)).toBe(false);
            expect(cleanupErrors).toHaveLength(1);
            expect(cleanupErrors[0]).toBeInstanceOf(BrowserCleanupUnverified);
            const count = ["from", "via", "to"].indexOf(role) + 1;
            expect(launch).toHaveBeenCalledTimes(count);
            expect(observed.launch).toHaveBeenCalledTimes(count);
            expect(observed.probes).toHaveLength(count);
            if (fault === "non-executable") await failedSpawn(target, fault, true);
            else await pinnedProbe(target);
            expect(refused).toHaveBeenCalledTimes(1);
            expect(refused).toHaveBeenCalledWith(owner === "native"
              ? connection.nativePids.at(-1) : connection.supervisors.at(-1)!.pid);
            expect(new Set(connection.profiles).size).toBe(count); // No profile reopened.
            expect(launch.mock.calls.map(([binary]) => binary)).toEqual([from, via, to].slice(0, count));
            expect(mount).not.toHaveBeenCalled(); // No fixture load/initialize can occur.
            expect(capture).not.toHaveBeenCalled();
            expect(logs).not.toHaveBeenCalled();
            expect(errors.mock.calls).toEqual([
              [`webkit upgrade: FAIL (${role} version compatibility probe; incompatible or failed version check; details suppressed)`],
              ["webkit upgrade: FAIL (owned-process exit unverified; disposable root preserved; do not archive profiles)"],
            ]);
            const preservedProfile = connection.profiles.at(-1)!;
            const upgradeRoot = dirname(preservedProfile);
            expect((await stat(upgradeRoot)).mode & 0o777).toBe(0o700);
            for (const [index, profile] of connection.profiles.entries()) {
              expect(dirname(profile)).toBe(upgradeRoot);
              expect(profile.slice(upgradeRoot.length + 1)).toMatch(
                [/^from-probe-/, /^via-probe-/, /^to-probe-/][index]);
              expect((await stat(profile)).mode & 0o777).toBe(0o700);
              expect(await readdir(profile)).toEqual([]);
            }
            // Only compatibility profiles and the failed launch's retained
            // lifecycle metadata; no sender/recipient profiles were created.
            const entries = await readdir(upgradeRoot);
            expect(entries.filter(entry => entry.startsWith("process-"))).toHaveLength(1);
            expect(entries).toHaveLength(count + 1);
            kill.mockRestore();
            await connection.verifyExit(preservedProfile);
            for (const probe of observed.probes.slice(0, count - 1)) {
              expect(await bounded(probe.exit)).toEqual([0, null]);
              expect(await bounded(probe.close)).toEqual([0, null]);
              absent(probe.child.pid!);
            }
          } finally {
            kill.mockRestore();
            await connection.emergencyCleanup();
            // Preserve until real exit and absence have been independently proved.
            for (const profile of connection.profiles) await rm(dirname(profile), { recursive: true, force: true });
          }
        }, 10_000);
      }
    }

    for (const role of ["from", "via", "to"] as const) {
      it(`${fault}: ${role} probe race makes upgrade fail, removes safe roots and never reopens a profile`, async () => {
        const from = await disposableExecutable(), via = await disposableExecutable(), to = await disposableExecutable();
        const connection = nativeConnection();
        const target = { from, via, to }[role];
        const probeCount = ["from", "via", "to"].indexOf(role) + 1;
        observed.beforeProbe.mockImplementation((binary: string) => {
          if (binary === target) makeUnavailable(binary, fault);
        });
        const launch = vi.fn(launchRevocationProfile), mount = vi.fn(), capture = vi.fn();
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        const logs = vi.spyOn(console, "log").mockImplementation(() => {});
        try {
          expect(await bounded(runRevocationUpgrade({ engine: "webkit", from, via, to },
            { launch, mount, capture }), 6_000)).toBe(false);
          expect(launch).toHaveBeenCalledTimes(probeCount);
          expect(observed.launch).toHaveBeenCalledTimes(launch.mock.calls.length);
          expect(observed.probes).toHaveLength(launch.mock.calls.length);
          if (fault === "non-executable") await failedSpawn(target, fault, true);
          else await pinnedProbe(target);
          await connection.verifyExit();
          expect(new Set(connection.profiles).size).toBe(connection.profiles.length);
          for (const profile of connection.profiles) {
            await expect(access(profile)).rejects.toMatchObject({ code: "ENOENT" });
            await expect(access(dirname(profile))).rejects.toMatchObject({ code: "ENOENT" });
          }
          for (const probe of observed.probes.slice(0, probeCount - 1)) {
            expect(await bounded(probe.exit)).toEqual([0, null]);
            absent(probe.child.pid!);
          }
          expect(mount).not.toHaveBeenCalled();
          expect(capture).not.toHaveBeenCalled();
          expect(logs).not.toHaveBeenCalled();
          expect(errors.mock.calls).toEqual([[
            `webkit upgrade: FAIL (${role} version compatibility probe; incompatible or failed version check; details suppressed)`,
          ]]);
        } finally {
          await connection.emergencyCleanup();
          for (const profile of connection.profiles) await rm(dirname(profile), { recursive: true, force: true });
        }
      }, 10_000);
    }
  }

  // Unlike unavailable-file controls, these replacements remain executable and
  // print a valid but different version. They must never supply migration data.
  for (const replacementKind of ["rename", "symlink"] as const) {
    function replace(path: string) {
      if (replacementKind === "rename") {
        // Each control gets a fresh inode; never modify a running executable.
        execFileSync("cp", [replacement, `${path}.next`]);
        renameSync(`${path}.next`, path);
      } else {
        renameSync(path, `${path}.owned`);
        symlinkSync(replacement, path);
      }
    }

    it(`${replacementKind}: rejects a different executable after native ownership, with all PIDs gone before cleanup`, async () => {
      const path = await disposableExecutable();
      const profileRoot = await mkdtemp(join(root, "replacement-profile-"));
      const profile = await mkdtemp(join(profileRoot, "profile-"));
      const connection = nativeConnection();
      const original = await stat(path);
      observed.beforeProbe.mockImplementation((binary: string) => {
        expect(binary).toBe(path);
        replace(path);
      });
      try {
        await expect(launchRevocationProfile(path, profile, "webkit"))
          .rejects.toThrow("Synthetic native browser process bootstrap refused");
        expect(observed.beforeProbe).toHaveBeenCalledTimes(1);
        expect((await stat(path)).ino).not.toBe(original.ino);
        await pinnedProbe(path);
        // The replacement must not execute, even though it could emit 9.99.9.
        await expect(access(`${replacement}.pid`)).rejects.toMatchObject({ code: "ENOENT" });
        await connection.verifyExit();
        expect(connection.removalChecks).toBe(1); // lifecycle control only
        expect(await readdir(profileRoot)).toEqual([profile.slice(profileRoot.length + 1)]);
      } finally {
        await connection.emergencyCleanup();
        await rm(profileRoot, { recursive: true, force: true });
      }
      expect(connection.removalChecks).toBe(2);
    }, 8_000);

    for (const role of ["from", "via", "to"] as const) {
      it(`${replacementKind}: replaced ${role} program cannot report a version or reopen upgrade profiles`, async () => {
        const from = await disposableExecutable(), via = await disposableExecutable(), to = await disposableExecutable();
        const target = { from, via, to }[role];
        const probeCount = ["from", "via", "to"].indexOf(role) + 1;
        const connection = nativeConnection();
        observed.beforeProbe.mockImplementation((binary: string) => {
          if (binary === target) replace(binary);
        });
        const launch = vi.fn(launchRevocationProfile), mount = vi.fn(), capture = vi.fn();
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        const logs = vi.spyOn(console, "log").mockImplementation(() => {});
        try {
          expect(await runRevocationUpgrade({ engine: "webkit", from, via, to },
            { launch, mount, capture })).toBe(false);
          expect(launch).toHaveBeenCalledTimes(probeCount);
          expect(observed.probes).toHaveLength(launch.mock.calls.length);
          await pinnedProbe(target);
          await connection.verifyExit();
          expect(connection.removalChecks).toBe(launch.mock.calls.length + 1);
          expect(new Set(connection.profiles).size).toBe(connection.profiles.length);
          for (const profile of connection.profiles) {
            await expect(access(dirname(profile))).rejects.toMatchObject({ code: "ENOENT" });
          }
          expect(mount).not.toHaveBeenCalled();
          expect(capture).not.toHaveBeenCalled();
          expect(logs).not.toHaveBeenCalled();
          expect(errors.mock.calls).toEqual([[
            `webkit upgrade: FAIL (${role} version compatibility probe; incompatible or failed version check; details suppressed)`,
          ]]);
        } finally {
          await connection.emergencyCleanup();
          for (const profile of connection.profiles) await rm(dirname(profile), { recursive: true, force: true });
        }
      }, 10_000);
    }
  }

  it("accepts an unchanged owned executable and returns its measured version", async () => {
    const path = await disposableExecutable();
    const profileRoot = await mkdtemp(join(root, "owned-positive-"));
    const profile = await mkdtemp(join(profileRoot, "profile-"));
    const connection = nativeConnection();
    try {
      const session = await launchRevocationProfile(path, profile, "webkit");
      expect(session.measuredVersion).toBe("2.53.3");
      await pinnedProbe(path);
      await session.stop();
      await session.dispose();
      await connection.verifyExit();
    } finally {
      await connection.emergencyCleanup();
      await rm(profileRoot, { recursive: true, force: true });
    }
  });

  it("measures a clean, profileless positive process control", async () => {
    await mode("clean");
    expect(await measureNativeWebKitVersion(executable)).toBe("2.53.3");
    expect(await outcome()).toEqual([0, null]);
    expect(observed.probes[0].child.spawnargs).toEqual([executable, "--version"]);
  });
  for (const fault of ["stalled", "failed", "malformed", "stdout", "stderr"]) {
    it(`${fault}: refuses plausible version text and proves actual child exit and PID absence`, async () => {
      await mode(fault);
      const start = performance.now();
      await expect(measureNativeWebKitVersion(executable)).rejects.toThrow(
        fault === "malformed" ? "Unrecognised native WPE WebKit version" : "requires clean exit");
      const exit = await outcome();
      expect(exit).toEqual(fault === "failed" ? [23, null] :
        fault === "malformed" ? [0, null] : [null, "SIGKILL"]);
      if (fault === "stalled") {
        expect(performance.now() - start).toBeGreaterThanOrEqual(4900);
        expect(performance.now() - start).toBeLessThan(10_000);
      }
    }, 12_000);
  }

  for (const fault of ["helper-stdout", "helper-stderr", "helper-both", "helper-killed", "helper-overflow"]) {
    it(`${fault}: bounds refusal despite inherited pipes and independently verifies every fixture PID`, async () => {
      await mode(fault);
      const start = performance.now();
      await expect(measureNativeWebKitVersion(executable)).rejects.toBeInstanceOf(BrowserCleanupUnverified);
      expect(performance.now() - start).toBeGreaterThanOrEqual(5_900);
      expect(performance.now() - start).toBeLessThan(10_000);
      const helper = await helperPid();
      expect(process.kill(helper, 0)).toBe(true);
      expect(await outcome()).toEqual(
        fault === "helper-killed" || fault === "helper-overflow" ? [null, "SIGKILL"] : [0, null]);
      expect(observed.probes[0].child.stdout!.destroyed).toBe(true);
      expect(observed.probes[0].child.stderr!.destroyed).toBe(true);
      // This is fixture cleanup, not a production claim about descendant exit.
      await cleanupFixturePids();
      absent(helper);
    }, 12_000);
  }

  for (const uncertainty of ["still-present", "EPERM", "helper-both", "helper-killed"] as const) {
    it(`${uncertainty}: native launcher propagates cleanup uncertainty; upgrade preserves the root and never reuses it`, async () => {
      const inheritedPipes = uncertainty.startsWith("helper-");
      await mode(inheritedPipes ? uncertainty : "clean");
      const connection = nativeConnection();
      let cleanupError: unknown;
      const realKill = process.kill.bind(process);
      vi.spyOn(process, "kill").mockImplementation(((pid: number, signal?: NodeJS.Signals | number) => {
        // Only the probe's absence verdict is uncertain. Its execution and
        // exit remain real; all native/supervisor cleanup checks remain real.
        if (!inheritedPipes && signal === 0 && observed.probes.some(probe => probe.child.pid === pid)) {
          if (uncertainty === "still-present") return true;
          throw Object.assign(new Error("synthetic absence refusal"), { code: "EPERM" });
        }
        return realKill(pid, signal);
      }) as typeof process.kill);
      const launch = vi.fn(async (binary: string, path: string, engine: "webkit") => {
        try { return await launchRevocationProfile(binary, path, engine); }
        catch (error) { cleanupError = error; throw error; }
      });
      const mount = vi.fn(), capture = vi.fn();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const logs = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const start = performance.now();
        expect(await runRevocationUpgrade({
          engine: "webkit", from: executable, via: "/bin/true", to: process.execPath,
        }, { launch: launch as typeof launchRevocationProfile, mount, capture })).toBe(false);
        expect(cleanupError).toBeInstanceOf(BrowserCleanupUnverified);
        expect(launch).toHaveBeenCalledTimes(1);
        expect(observed.launch).toHaveBeenCalledTimes(1);
        expect(mount).not.toHaveBeenCalled();
        expect(capture).not.toHaveBeenCalled();
        expect(logs).not.toHaveBeenCalled();
        expect(errors.mock.calls.flat().join(" ")).toContain("disposable root preserved");
        if (inheritedPipes) {
          expect(performance.now() - start).toBeLessThan(12_000);
          expect(process.kill(await helperPid(), 0)).toBe(true);
        }
        const profile = connection.profiles[0];
        await expect(access(profile)).resolves.toBeUndefined();
        await expect(access(dirname(profile))).resolves.toBeUndefined();
        await connection.verifyExit();
        const expectedExit = uncertainty === "helper-killed" ? [null, "SIGKILL"] : [0, null];
        expect(await bounded(observed.probes[0].exit)).toEqual(expectedExit);
        // Independently prove absence after removing only the injected verdict.
        vi.mocked(process.kill).mockRestore();
        expect(await outcome()).toEqual(expectedExit);
      } finally {
        vi.mocked(process.kill).mockRestore?.();
        await connection.emergencyCleanup();
        await cleanupFixturePids();
        // All stand-in processes are now gone; only then remove preserved roots.
        for (const profile of connection.profiles) await rm(dirname(profile), { recursive: true, force: true });
      }
    }, 20_000);
  }
});
