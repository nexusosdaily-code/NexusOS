/** Mock orchestration only: no browser, native crypto or upgrade evidence. */
import assert from "node:assert/strict";
import { access, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./private-revocation-browser-harness", () => ({
  mountRevocationFixture: vi.fn(),
  call: (fixture: any, method: string, ...args: any[]) => fixture.rpc(method, args),
  denied: (fixture: any, method: string) => {
    fixture.refusals.push(method);
    assert.equal(fixture.refuses, true);
  },
  quiet: vi.fn(),
}));
vi.mock("./private-revocation-delivery-protocol", () => ({
  openFrame: (_link: unknown, _direction: string, bytes: Uint8Array) => ({ receipt: bytes }),
  verifyAcceptance: (receipt: Uint8Array) => ({ body: { cleanupFailures: receipt[0] } }),
}));

import { runRevocationUpgrade } from "./private-revocation-browser-upgrade";
import { BrowserCleanupUnverified } from "./private-revocation-browser-process";

afterEach(() => vi.restoreAllMocks());

for (const engine of ["chromium", "firefox", "webkit"] as const)
for (const boundary of [1, 2])
for (const fault of ["none", "replacement-pin", "restore-error", "lost-accepted",
  "lost-revoked", "lost-uncertainty", "changed-checkpoint", "replay-mutates",
  "replay-accepted", "unverified-restore-cleanup", "unclean-source-exit",
  "pages-not-closed", "version-changed", "reused-pid"] as const) {
  it(`mock ${engine} boundary ${boundary} ${fault}: gates both consecutive upgrades`, async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const events: string[] = [], roles = new Map<string, any>();
    let root = "", pid = 100;
    const sessions: any[] = [], fixtures: any[] = [];
    // Distinct existing files, never executed by these mocks.
    const options = { engine, from: process.execPath, via: "/bin/false", to: "/bin/true" };
    const versions = engine === "webkit" ? ["2.53.3", "2.54.0", "2.55.0"] : ["152.0", "153.0", "154.0"];
    const launch = vi.fn(async (executable: string, profile: string) => {
      root = dirname(profile);
      const version = [options.from, options.via, options.to].indexOf(executable);
      const restored = roles.has(profile), affected = restored && version === boundary;
      if (restored) {
        const data = roles.get(profile);
        expect(version).toBe(data.version + 1);
        // Before either sender is reopened all previous native participants
        // must have stopped. Once sender opens, only recipient remains old.
        expect([...roles.values()].filter(role => role.version < version).every(role => role.stopped)).toBe(true);
        events.push(`restore-launch:${version}`);
        if (affected && fault === "unverified-restore-cleanup") throw new BrowserCleanupUnverified();
      }
      const context = { profile, restored, version, affected };
      const session = {
        pid: affected && fault === "reused-pid" ? 100 : pid++, context,
        measuredVersion: affected && fault === "version-changed" ? "999.0" : versions[version],
        // WebKit's public Playwright API is driver-constant, not native.
        browser: { version: () => engine === "webkit" ? "27.2" : versions[version] },
        async stop() {
          if (roles.has(profile)) {
            if (version === boundary - 1 && fault === "unclean-source-exit") throw new Error("sensitive diagnostic");
            roles.get(profile).stopped = true;
          }
          events.push(`stop:${version}`);
        },
        dispose: vi.fn(async () => {}),
      };
      sessions.push(session);
      return session;
    });
    const mount = vi.fn(async (context: any, _bundle: string, role: string) => {
      let data = roles.get(context.profile);
      if (!data) {
        data = { role, accepted: false, revoked: false, prepared: 0, attempts: 0, failures: 0 };
        roles.set(context.profile, data);
      }
      data.stopped = false;
      data.version = context.version;
      const fixture = {
        data, context, refusals: [] as string[],
        refuses: fault !== "replay-accepted" || !context.affected,
        page: { isClosed: () => data.stopped && !(fault === "pages-not-closed" && context.version === boundary - 1) },
        async load(mode: string) {
          expect(mode).toBe(context.restored ? "restore" : "initialize");
          if (context.restored) {
            events.push(`restore-only:${context.version}:${role}`);
            if (context.affected && fault === "restore-error") throw new Error("sensitive key diagnostic");
          }
          return { keyPin: context.affected && fault === "replacement-pin" ? "replaced" : role };
        },
        rpc(method: string, args: any[]) {
          if (method === "configure") expect(context.restored).toBe(false);
          if (method === "request") { data.attempts++; return [data.attempts]; }
          if (method === "notice") { data.prepared++; return [data.prepared]; }
          if (method === "challenge") return [1];
          if (method === "receive") { data.revoked = true; data.failures = args[2] ? 1 : 0; return [data.failures]; }
          if (method === "accept") { data.accepted = true; return true; }
          if (method === "status") return { accepted: data.accepted };
          return true;
        },
      };
      fixtures.push(fixture);
      return fixture;
    });
    const capture = vi.fn(async (fixture: any) => {
      const affected = fixture.context.affected;
      return {
        status: {
          accepted: affected && fault === "lost-accepted" ? false : fixture.data.accepted,
          revoked: affected && fault === "lost-revoked" ? false : fixture.data.revoked,
          cleanupHistoryUncertain: !(affected && fault === "lost-uncertainty") && fixture.data.prepared > 1,
          cleanupFailures: fixture.data.failures, attempts: fixture.data.attempts,
        },
        checkpoint: [fixture.data.attempts, fixture.data.prepared, Number(fixture.data.revoked),
          Number(affected && (fault === "changed-checkpoint" ||
            (fault === "replay-mutates" && fixture.refusals.length > 0)))],
      };
    });
    try {
      const passed = await runRevocationUpgrade(options, { launch: launch as any, mount: mount as any, capture });
      expect(passed).toBe(fault === "none");
      expect(sessions.every(session => session.dispose.mock.calls.length === 1)).toBe(true);
      expect(errors.mock.calls.flat().join(" ")).not.toContain("sensitive");
      if (fault === "none") {
        expect(roles.size).toBe(2); // Same profiles across ALL three versions.
        expect(events.filter(event => event.startsWith("restore-only:"))).toEqual([
          "restore-only:1:sender", "restore-only:1:recipient",
          "restore-only:2:sender", "restore-only:2:recipient",
        ]);
        for (const version of [1, 2]) {
          expect(fixtures.find(f => f.context.version === version && f.data.role === "sender").refusals)
            .toEqual(["request", "accept", "accept", "notice", "notice"]);
          expect(fixtures.find(f => f.context.version === version && f.data.role === "recipient").refusals)
            .toEqual(["challenge", "challenge", "receive", "receive"]);
        }
        expect(logs.mock.calls[0][0]).toContain(`${versions.join(" -> ")}: PASS (9 distinct owned native processes`);
        expect(errors).not.toHaveBeenCalled();
      } else {
        expect(logs).not.toHaveBeenCalled();
        expect(errors.mock.calls.flat().join(" ")).toContain(
          fault === "unclean-source-exit" || fault === "pages-not-closed" ? "FAIL" : "UNSAFE");
        expect(errors.mock.calls.flat().join(" ")).toContain(`boundary ${boundary}`);
      }
      if (fault === "unclean-source-exit" || fault === "pages-not-closed") {
        expect(events).not.toContain(`restore-launch:${boundary}`);
      }
      // A failure at boundary one must never progress to boundary two.
      if (fault !== "none" && boundary === 1) expect(events).not.toContain("restore-launch:2");
      if (fault === "unverified-restore-cleanup") {
        expect(errors.mock.calls.flat().join(" ")).toContain("disposable root preserved");
        await expect(access(root)).resolves.toBeUndefined();
      } else await expect(access(root)).rejects.toThrow();
    } finally {
      // No processes were launched; remove only the mock control's own root.
      if (root) await rm(root, { recursive: true, force: true });
    }
  });
}
