/** Offline capacity/retention model; no application, filesystem or network I/O. */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { publicKeyPin } from "./private-client-trust";
import { createSyntheticDeliveryRecipient } from "./private-revocation-delivery";
import { openSyntheticRevocationOutbox } from "./private-revocation-outbox";
import type { SyntheticStateStore, DeviceStateAnchor } from "./private-device-persistence";
import { REVOCATION_LIMITS as R } from "./private-revocation-notices";
import { DELIVERY_LIMITS as L, openFrame, sealFrame, unseal, type DeliveryPolicy } from "./private-revocation-delivery-protocol";
import { commands, checkSequence, invariant as ok, type Command } from "./fixtures/private-revocation-sequence";

const target = generateKeyPairSync("ed25519"), authority = generateKeyPairSync("ed25519");
const signer = generateKeyPairSync("ed25519");
const policy: DeliveryPolicy = {
  subjectId: "bounds-subject", recipientId: "bounds-recipient", targetDevicePin: publicKeyPin(target.publicKey),
  authorityPin: publicKeyPin(authority.publicKey), receiptPin: publicKeyPin(signer.publicKey),
};
const start = 1_800_000_000_000;
const cmd = (op: string, pick = 0): Command => ({ op, pick });
function call<T>(fn: () => T): { success: true; value: T } | { success: false } {
  try { return { success: true, value: fn() }; } catch { return { success: false }; }
}
function recipientBounds(trace: readonly Command[], coverage?: Set<string>) {
  const key = randomBytes(32);
  const devices = { revoke: () => { throw new Error("capacity model must never revoke"); } };
  let endpoint = createSyntheticDeliveryRecipient(policy, devices, signer.privateKey);
  let at = start, issued = 0;
  const requests: Array<{ frame: Uint8Array; expires: number; id: number }> = [];
  const pending = new Map<number, { expires: number; payload: unknown }>();
  const seen = new Set<number>();
  try {
    for (const { op, pick } of trace) {
      if (op === "advance") at += R.ttlMs + pick % 2;
      if (op === "restore") {
        endpoint.close();
        endpoint = createSyntheticDeliveryRecipient(policy, devices, signer.privateKey);
        issued = 0; pending.clear(); seen.clear();
      }
      for (const [id, value] of pending) if (at >= value.expires) pending.delete(id);
      if (op === "new") {
        const id = requests.length;
        requests.push({ id, expires: at + R.ttlMs,
          frame: sealFrame(key, "to-recipient", { kind: "request", policy,
            deliveryId: "ab".repeat(32), attemptId: id.toString(16).padStart(64, "0"),
            issuedAt: at, expiresAt: at + R.ttlMs }) });
      }
      if ((op !== "new" && op !== "replay") || !requests.length) continue;
      const request = requests[op === "new" ? requests.length - 1 : pick % requests.length];
      const existing = pending.get(request.id);
      const allowed = at < request.expires && (!!existing ||
        (!seen.has(request.id) && pending.size < R.pending && issued < R.issued));
      const result = call(() => endpoint.challenge(request.frame, key, at));
      ok("recipient pending and lifetime caps", result.success === allowed);
      if (result.success) {
        ok("bounded challenge frame", result.value.length <= L.frameBytes);
        const payload = openFrame(key, "to-authority", result.value);
        if (existing) {
          ok("request deduplication keeps exact challenge", JSON.stringify(payload) === JSON.stringify(existing.payload));
          coverage?.add("deduplicated");
        } else {
          issued++; seen.add(request.id); pending.set(request.id, { expires: at + R.ttlMs, payload });
          coverage?.add("issued");
        }
      } else if (at < request.expires) {
        coverage?.add(issued === R.issued ? "lifetime-refused" : "pending-refused");
      } else coverage?.add("expired-refused");
    }
  } finally { endpoint.close(); }
}

function outboxBounds(trace: readonly Command[], coverage?: Set<string>) {
  let checkpoint: Uint8Array | null = null, anchor: DeviceStateAnchor | null = null;
  const key = randomBytes(32);
  const store: SyntheticStateStore = {
    readCheckpoint: () => checkpoint?.slice() ?? null,
    readAnchor: () => anchor && { ...anchor },
    writeCheckpoint: value => { checkpoint = value.slice(); },
    advanceAnchor: (old, next) => {
      if (JSON.stringify(old) !== JSON.stringify(anchor)) throw new Error("fixture CAS");
      anchor = { ...next };
    },
  };
  let box = openSyntheticRevocationOutbox(store, key, policy.subjectId, "initialize"), at = start;
  const rows = new Map<number, { id: string; expires: number }>();
  try {
    for (const { op, pick } of trace) {
      if (op === "advance") at += [1, L.retentionMs - 1, L.retentionMs, L.retentionMs + 1][pick % 4];
      if (op === "restore") {
        box.close();
        box = openSyntheticRevocationOutbox(store, key, policy.subjectId, "restore");
      }
      if (op === "enqueue") {
        const index = pick % (L.rows + 4), existing = rows.get(index);
        const allowed = existing ? at < existing.expires : rows.size < L.rows;
        const result = call(() => box.enqueue({ ...policy, recipientId: `bounds-recipient-${index}` }, at));
        ok("queue capacity never evicts live or expired evidence implicitly", result.success === allowed);
        if (result.success) {
          if (existing) ok("queue deduplicates exact policy", result.value === existing.id);
          else rows.set(index, { id: result.value, expires: at + L.retentionMs });
        } else coverage?.add(existing ? "expired-enqueue-refused" : "overflow-refused");
      }
      if (op === "expire") {
        const expired = [...rows].filter(([, row]) => at >= row.expires);
        const result = box.expire(at);
        ok("restart never fabricates cleanup-success or accepted expiry counts",
          result.removed === expired.length && result.unconfirmed === expired.length && result.accepted === 0);
        for (const [index, row] of expired) {
          rows.delete(index);
          ok("expired evidence is removed", !call(() => box.inspect(row.id, at)).success);
        }
        if (expired.length) coverage?.add("expired");
      }
      const savedAnchor: DeviceStateAnchor = store.readAnchor()!;
      const bytes: Uint8Array = store.readCheckpoint()!;
      ok("bounded outbox ciphertext", bytes.length <= L.stateBytes);
      const decoded = unseal(key,
        JSON.stringify(["wnsp-offline-revocation-outbox-v1", policy.subjectId, savedAnchor.revision]),
        bytes, L.stateBytes) as { rows: Array<{ id: string; receipt: unknown; active: unknown }> };
      ok("bounded retained queue with no phantom acceptance", decoded.rows.length === rows.size &&
        decoded.rows.length <= L.rows && decoded.rows.every(row =>
          [...rows.values()].some(expected => expected.id === row.id) && row.receipt === null && row.active === null));
      for (const row of rows.values()) {
        const result = box.inspect(row.id, at);
        ok("retention never claims acceptance or cleanup", result.state === (at >= row.expires ? "retention-ended" : "queued") &&
          result.cleanupFailures === null);
      }
    }
  } finally { box.close(); }
}

describe("seeded offline revocation capacity and retention models", () => {
  it.each([31, 908, 0xabcdef])("bounds recipient memory across expiry and restore (seed %i)", seed => {
    const coverage = new Set<string>();
    const trace: Command[] = [];
    // Fill pending capacity, replay without spending another slot, then drive
    // the lifetime cap even though expired pending slots have been reclaimed.
    for (let index = 0; index < R.pending + 1; index++) trace.push(cmd("new"), cmd("replay", 0));
    for (let index = 0; index < R.issued + 2; index++) trace.push(cmd("advance"), cmd("new"));
    trace.push(cmd("replay", 0), cmd("restore"), cmd("new"));
    trace.push(...commands(seed, 250, ["new", "replay", "advance", "restore"]));
    checkSequence(seed, trace, replay => recipientBounds(replay, coverage));
    for (const outcome of ["issued", "deduplicated", "pending-refused", "lifetime-refused", "expired-refused"]) {
      expect(coverage.has(outcome), outcome).toBe(true);
    }
  });
  it.each([31, 908, 0xabcdef])("bounds outbox rows across reconnect and retention (seed %i)", seed => {
    const coverage = new Set<string>();
    const trace = Array.from({ length: L.rows + 1 }, (_, index) => cmd("enqueue", index));
    trace.push(cmd("restore"), cmd("advance", 2), cmd("enqueue"), cmd("expire"), cmd("restore"));
    trace.push(...commands(seed, 350, ["enqueue", "enqueue", "restore", "advance", "expire"]));
    checkSequence(seed, trace, replay => outboxBounds(replay, coverage));
    for (const outcome of ["overflow-refused", "expired-enqueue-refused", "expired"]) {
      expect(coverage.has(outcome), outcome).toBe(true);
    }
  });
});
