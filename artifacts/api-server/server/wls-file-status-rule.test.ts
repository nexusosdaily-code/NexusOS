import { describe, expect, it } from "vitest";
import {
  FILE_STATUS_RULE_IMPLEMENTATION, FILE_STATUS_RULE_SOURCE, fileActivity, fileStatusFacts,
  legacyFileActivity, legacySenderRequestStatus, runWlsFileActivity, runWlsSenderStatus, senderRequestStatus,
  type FileStatusLocal, type FileStatusOperation,
} from "@shared/wls-file-status-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { wlsFileActivity, wlsSenderRequestStatus } from "../../nexusos/src/lib/wls-file-activity";

const STATES = ["requested", "accepted", "verified", "acknowledged", "receipted", "included", "cancelled", "unexpected-state"] as const;
const STAMPS = [null, "", "2026-12-02T01:00:00.000Z"];
const STATUSES = ["transferring", "connecting", "Verifying file", "Direct connection failed", "", "Transferring"];
const FLAGS = [undefined, false, true];
const MAX_CYCLES = 120;

function* operations(): Generator<FileStatusOperation> {
  for (const state of STATES) for (const acceptedAt of STAMPS) for (const verifiedAt of STAMPS) for (const acknowledgedAt of STAMPS)
    yield { state: state as FileStatusOperation["state"], acceptedAt, verifiedAt, acknowledgedAt };
}
function* locals(): Generator<FileStatusLocal | undefined> {
  yield undefined;
  for (const status of STATUSES) for (const failed of FLAGS) for (const verified of FLAGS) for (const verifying of FLAGS) for (const reconnecting of FLAGS) {
    const local: FileStatusLocal = { status };
    if (failed !== undefined) local.failed = failed;
    if (verified !== undefined) local.verified = verified;
    if (verifying !== undefined) local.verifying = verifying;
    if (reconnecting !== undefined) local.reconnecting = reconnecting;
    yield local;
  }
}

describe("Stage 3 migration 3 — WLS Files delivery status messages", () => {
  it("routes to the WLS implementation", () => {
    expect(FILE_STATUS_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rule exactly for every combination of request and local state", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    const locs = [...locals()];
    for (const op of operations()) for (const local of locs) {
      const facts = fileStatusFacts(op, local)!;
      const a = runWlsFileActivity(facts), s = runWlsSenderStatus(facts);
      maxCycles = Math.max(maxCycles, a.cycles, s.cycles);
      const { cycles: _a, ...activity } = a, { cycles: _s, ...sender } = s;
      if (JSON.stringify(activity) !== JSON.stringify(legacyFileActivity(op, local)) ||
          JSON.stringify(sender) !== JSON.stringify(legacySenderRequestStatus(op, local))) mismatches++;
      cases++;
    }
    expect(cases).toBe(8 * 27 * (1 + 6 * 81));
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("serves the WLS Files helpers through the WLS rule", () => {
    const op = { state: "accepted", acceptedAt: "x", verifiedAt: null, acknowledgedAt: null } as never;
    const local = { progress: 40, status: "transferring", reconnecting: true };
    expect(wlsFileActivity(op, local)).toEqual({ state: "working", label: "Reconnecting · Keep both tabs open" });
    expect(wlsSenderRequestStatus(op, { progress: 40, status: "transferring" })).toEqual({
      label: "Transferring · Not yet verified", detail: "Keep WLS Files open on both devices. Acceptance does not confirm delivery.",
    });
  });

  it("passes only status facts into the program", () => {
    const op = { state: "accepted", acceptedAt: "t", verifiedAt: null, acknowledgedAt: null, id: "op-1", recipient: "wnsp://Ψ(1,2,H)/x",
      digest: "abc", name: "private.pdf", senderId: "s", recipientId: "r", receiptId: "rc" } as never;
    const facts = fileStatusFacts(op, { status: "transferring", digest: "d", url: "blob:x" } as never)!;
    expect(Object.keys(facts).sort()).toEqual(["acceptedAt", "acknowledgedAt", "failed", "reconnecting", "state", "status", "verified", "verifiedAt", "verifying"]);
    expect(JSON.stringify(facts)).not.toMatch(/private\.pdf|wnsp:|abc|blob:|op-1|"rc"/);
  });

  it("keeps out-of-shape input on the previous rule", () => {
    const op = { state: "accepted", acceptedAt: null, verifiedAt: null, acknowledgedAt: null } as FileStatusOperation;
    const long = { status: "x".repeat(5000), failed: true };
    expect(fileStatusFacts(op, long)).toBeNull();
    expect(fileActivity(op, long)).toEqual(legacyFileActivity(op, long));
    const odd = { status: 7 as never, failed: true };
    expect(fileStatusFacts(op, odd)).toBeNull();
    expect(senderRequestStatus(op, odd)).toEqual(legacySenderRequestStatus(op, odd));
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(FILE_STATUS_RULE_SOURCE.replace('label: "Receipt saved"', 'label: "Receipt stored"'));
    const facts = fileStatusFacts({ state: "receipted", acceptedAt: null, verifiedAt: null, acknowledgedAt: null })!;
    const vm = new WlsCoreExecution(edited, { invocation: { name: "activity", args: [facts] } }).run();
    expect(vm.result).toEqual({ state: "success", label: "Receipt stored" });
    expect(runWlsFileActivity(facts).label).toBe("Receipt saved");
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore(FILE_STATUS_RULE_SOURCE);
    expect(program.code.some(i => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(FILE_STATUS_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const facts = fileStatusFacts({ state: "requested", acceptedAt: null, verifiedAt: null, acknowledgedAt: null })!;
    const vm = new WlsCoreExecution(program, { invocation: { name: "sender", args: [facts] }, capabilities: {} }).run();
    expect(vm.error).toBeNull();
    expect(vm.output.every(line => /^Field defined: \w+\(\w*\) — body awaits invocation$/.test(line))).toBe(true);
    expect(vm.ledger).toEqual([]);
    expect(vm.channels.size).toBe(0);
  });
});
