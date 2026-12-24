import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { publicKeyPin, makePeerProof } from "./private-client-trust";
import { openSyntheticPersistentDevices, type SyntheticStateStore,
  type DeviceStateAnchor } from "./private-device-persistence";
import { openSyntheticRevocationOutbox } from "./private-revocation-outbox";
import { createSyntheticDeliveryRecipient } from "./private-revocation-delivery";
import { DELIVERY_LIMITS as L, openFrame, sealFrame, seal, unseal, hash, verifyAcceptance,
  signAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";

const device = generateKeyPairSync("ed25519"), authority = generateKeyPairSync("ed25519");
const receiptKey = generateKeyPairSync("ed25519"), outsider = generateKeyPairSync("ed25519");
const replacement = generateKeyPairSync("ed25519");
const now = 1_800_000_000_000;
const policy: DeliveryPolicy = Object.freeze({
  subjectId: "fixture-sender", recipientId: "fixture-recipient",
  targetDevicePin: publicKeyPin(device.publicKey), authorityPin: publicKeyPin(authority.publicKey),
  receiptPin: publicKeyPin(receiptKey.publicKey),
});
const request = {
  purpose: "private-call", role: "offer", peerId: policy.subjectId,
  verifierId: policy.recipientId, sessionId: "fixture-session",
} as const;
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
function memory() {
  const state = { checkpoint: null as Uint8Array | null, anchor: null as DeviceStateAnchor | null };
  const store: SyntheticStateStore = {
    readCheckpoint: () => state.checkpoint?.slice() ?? null,
    readAnchor: () => state.anchor && { ...state.anchor },
    writeCheckpoint: bytes => { state.checkpoint = bytes.slice(); },
    advanceAnchor: (old, next) => {
      if (JSON.stringify(old) !== JSON.stringify(state.anchor)) throw new Error("PRIVATE_CAS_ERROR");
      state.anchor = { ...next };
    },
  };
  return { state, store };
}
function fixture() {
  const out = memory(), local = memory();
  const outKey = randomBytes(32), localKey = randomBytes(32), linkKey = randomBytes(32);
  const box = openSyntheticRevocationOutbox(out.store, outKey, policy.subjectId, "initialize");
  const devices = openSyntheticPersistentDevices(local.store, localKey, policy.recipientId, "initialize");
  devices.confirmIndependentComparison(policy.subjectId, policy.targetDevicePin, null);
  const recipient = createSyntheticDeliveryRecipient(policy, devices, receiptKey.privateKey);
  const id = box.enqueue(policy, now);
  return { out, local, outKey, localKey, linkKey, box, devices, recipient, id };
}
type Fixture = ReturnType<typeof fixture>;
function verified(f: Fixture, cleanup: () => void = vi.fn()) {
  const session = f.devices.openSession(request, cleanup);
  session.verify(makePeerProof(session.context, sdp, now + 60_000, device.privateKey), sdp, now);
  return session;
}
function prepare(f: Fixture, at = now) {
  const requestFrame = f.box.beginAttempt(f.id, f.linkKey, at);
  const challenge = f.recipient.challenge(requestFrame, f.linkKey, at);
  const notice = f.box.prepareNotice(f.id, challenge, f.linkKey, authority.privateKey, at);
  return { requestFrame, challenge, notice };
}
const restoreBox = (f: Fixture) =>
  openSyntheticRevocationOutbox(f.out.store, f.outKey, policy.subjectId, "restore");
function editFrame(frame: Uint8Array, key: Uint8Array, edit: (payload: any) => void) {
  const payload = openFrame(key, "to-authority", frame) as any;
  edit(payload);
  return sealFrame(key, "to-authority", payload);
}

describe("offline encrypted revocation delivery and receipts", () => {
  it("does not confuse queued, challenged or prepared notices with durable remote acceptance", () => {
    const f = fixture(), active = verified(f);
    expect(f.box.inspect(f.id, now).state).toBe("queued");
    const requestFrame = f.box.beginAttempt(f.id, f.linkKey, now);
    expect(f.box.inspect(f.id, now).state).toBe("awaiting-challenge");
    const challenge = f.recipient.challenge(requestFrame, f.linkKey, now);
    const notice = f.box.prepareNotice(f.id, challenge, f.linkKey, authority.privateKey, now);
    expect(f.box.inspect(f.id, now)).toMatchObject({ state: "awaiting-receipt", cleanupFailures: null });
    expect(active.assertPrivateUseAllowed(now)).toBe(true);
    const receipt = f.recipient.receive(notice, f.linkKey, now);
    expect(() => active.assertPrivateUseAllowed(now)).toThrow();
    expect(f.box.inspect(f.id, now).state).toBe("awaiting-receipt");
    expect(f.box.acceptReceipt(f.id, receipt, f.linkKey, now)).toEqual({
      accepted: true, cleanupFailures: 0, cleanupHistoryUncertain: false,
    });
    expect(restoreBox(f).inspect(f.id, now).state).toBe("accepted");
    const restoredPeer = openSyntheticPersistentDevices(f.local.store, f.localKey, policy.recipientId, "restore");
    expect(() => restoredPeer.openSession(request, vi.fn())).toThrow();
  });

  it("retains disconnected intents across queue restart and requests a fresh challenge on reconnect", () => {
    const f = fixture(), first = prepare(f);
    const old = openFrame(f.linkKey, "to-authority", first.challenge) as any;
    f.box.close();
    const box = restoreBox(f);
    expect(box.inspect(f.id, now).state).toBe("awaiting-receipt");
    const nextRequest = box.beginAttempt(f.id, f.linkKey, now + L.baseRetryMs);
    const nextChallenge = f.recipient.challenge(nextRequest, f.linkKey, now + L.baseRetryMs);
    const fresh = openFrame(f.linkKey, "to-authority", nextChallenge) as any;
    expect(fresh.attemptId).not.toBe(old.attemptId);
    expect(fresh.challenge.nonce).not.toBe(old.challenge.nonce);
    const nextNotice = box.prepareNotice(f.id, nextChallenge, f.linkKey, authority.privateKey, now + L.baseRetryMs);
    const receipt = f.recipient.receive(nextNotice, f.linkKey, now + L.baseRetryMs);
    expect(box.acceptReceipt(f.id, receipt, f.linkKey, now + L.baseRetryMs).accepted).toBe(true);
  });

  it("recovers after recipient restart and lost receipt without hiding unknown earlier cleanup", () => {
    const f = fixture();
    verified(f, () => { throw new Error("PRIVATE_CLEANUP_FAILURE"); });
    const first = prepare(f);
    f.recipient.receive(first.notice, f.linkKey, now); // Durable acceptance, receipt deliberately lost.
    f.recipient.close(); f.devices.close(); f.box.close();
    const devices = openSyntheticPersistentDevices(f.local.store, f.localKey, policy.recipientId, "restore");
    const recipient = createSyntheticDeliveryRecipient(policy, devices, receiptKey.privateKey);
    const box = restoreBox(f), at = now + L.baseRetryMs;
    const requestFrame = box.beginAttempt(f.id, f.linkKey, at);
    const challenge = recipient.challenge(requestFrame, f.linkKey, at);
    const notice = box.prepareNotice(f.id, challenge, f.linkKey, authority.privateKey, at);
    const receipt = recipient.receive(notice, f.linkKey, at);
    expect(box.acceptReceipt(f.id, receipt, f.linkKey, at)).toEqual({
      accepted: true, cleanupFailures: 0, cleanupHistoryUncertain: true,
    });
    expect(box.inspect(f.id, at)).toMatchObject({
      state: "accepted", preparedNotices: 2, cleanupScope: "this-acceptance-only",
      cleanupHistoryUncertain: true,
    });
    expect(() => devices.openSession(request, vi.fn())).toThrow();
  });

  it("preserves a reported cleanup failure in the authenticated receipt and encrypted outbox", () => {
    const f = fixture();
    verified(f, () => { throw new Error("PRIVATE_CLEANUP_FAILURE"); });
    const { notice } = prepare(f), receipt = f.recipient.receive(notice, f.linkKey, now);
    expect(f.box.acceptReceipt(f.id, receipt, f.linkKey, now)).toMatchObject({ accepted: true, cleanupFailures: 1 });
    expect(restoreBox(f).inspect(f.id, now).cleanupFailures).toBe(1);
  });

  it("rejects duplicate notices and receipts without making a second recipient commit", () => {
    const f = fixture(), { notice, requestFrame } = prepare(f);
    const receipt = f.recipient.receive(notice, f.linkKey, now), retained = { ...f.local.state.anchor! };
    expect(() => f.recipient.receive(notice, f.linkKey, now)).toThrow();
    expect(() => f.recipient.challenge(requestFrame, f.linkKey, now)).toThrow();
    expect(f.local.state.anchor).toEqual(retained);
    f.box.acceptReceipt(f.id, receipt, f.linkKey, now);
    const saved = { ...f.out.state.anchor! };
    expect(() => f.box.acceptReceipt(f.id, receipt, f.linkKey, now)).toThrow();
    expect(f.out.state.anchor).toEqual(saved);
  });

  it("deduplicates repeated challenge requests without consuming all pending slots", () => {
    const f = fixture(), requestFrame = f.box.beginAttempt(f.id, f.linkKey, now);
    const first = openFrame(f.linkKey, "to-authority", f.recipient.challenge(requestFrame, f.linkKey, now));
    for (let index = 0; index < 20; index++) {
      expect(openFrame(f.linkKey, "to-authority", f.recipient.challenge(requestFrame, f.linkKey, now))).toEqual(first);
    }
  });

  it("rejects old challenges and receipts after a newer attempt supersedes them", () => {
    const f = fixture(), first = prepare(f);
    const oldReceipt = f.recipient.receive(first.notice, f.linkKey, now), at = now + L.baseRetryMs;
    f.box.beginAttempt(f.id, f.linkKey, at);
    expect(() => f.box.prepareNotice(f.id, first.challenge, f.linkKey, authority.privateKey, at)).toThrow();
    expect(() => f.box.acceptReceipt(f.id, oldReceipt, f.linkKey, at)).toThrow();
    expect(f.box.inspect(f.id, at).state).toBe("awaiting-challenge");
  });

  it.each(["subjectId", "recipientId", "targetDevicePin", "authorityPin", "receiptPin"])(
    "rejects a challenge request with a substituted %s", field => {
      const f = fixture(), requestFrame = f.box.beginAttempt(f.id, f.linkKey, now);
      const payload = openFrame(f.linkKey, "to-recipient", requestFrame) as any;
      payload.policy[field] = field.endsWith("Id") ? "another-fixture" : publicKeyPin(outsider.publicKey);
      const substituted = sealFrame(f.linkKey, "to-recipient", payload);
      expect(() => f.recipient.challenge(substituted, f.linkKey, now)).toThrow();
      expect(verified(f).assertPrivateUseAllowed(now)).toBe(true);
    },
  );

  it.each(["deliveryId", "attemptId", "noticeDigest", "acceptedAt", "cleanupFailures", "action", "signature", "key"])(
    "rejects substituted receipt %s without marking acceptance", field => {
      const f = fixture(), { notice } = prepare(f);
      const receipt = f.recipient.receive(notice, f.linkKey, now);
      const altered = editFrame(receipt, f.linkKey, p => {
        if (field === "signature") p.receipt.signature = "00".repeat(64);
        else if (field === "key") p.receipt.publicKeyDerHex =
          outsider.publicKey.export({ type: "spki", format: "der" }).toString("hex");
        else p.receipt.body[field] = ["acceptedAt", "cleanupFailures"].includes(field) ? now + 1
          : field === "action" ? "enrol" : "00".repeat(32);
      });
      expect(() => f.box.acceptReceipt(f.id, altered, f.linkKey, now)).toThrow();
      expect(f.box.inspect(f.id, now).state).toBe("awaiting-receipt");
      expect(f.box.acceptReceipt(f.id, receipt, f.linkKey, now).accepted).toBe(true);
    },
  );

  it("rejects receipts from another signing domain even through an authenticated link", () => {
    const f = fixture(), { notice } = prepare(f);
    const receipt = f.recipient.receive(notice, f.linkKey, now);
    const altered = editFrame(receipt, f.linkKey, p => {
      p.receipt.signature = sign(null, Buffer.from(JSON.stringify(p.receipt.body)), receiptKey.privateKey).toString("hex");
    });
    expect(() => f.box.acceptReceipt(f.id, altered, f.linkKey, now)).toThrow();
  });

  it("checks the receipt's exact attempt binding and time even when its signature is valid", () => {
    const f = fixture(), { notice } = prepare(f), original = f.recipient.receive(notice, f.linkKey, now);
    for (const field of ["deliveryId", "attemptId", "noticeDigest", "acceptedAt"]) {
      const altered = editFrame(original, f.linkKey, p => {
        p.receipt.body[field] = field === "acceptedAt" ? now + 300_000 : "00".repeat(32);
        p.receipt = signAcceptance(p.receipt.body, receiptKey.privateKey);
      });
      expect(() => f.box.acceptReceipt(f.id, altered, f.linkKey, now)).toThrow();
    }
  });

  it("refuses wrong receipt key custody, shared role pins and wrong authority keys", () => {
    const f = fixture();
    expect(() => createSyntheticDeliveryRecipient(policy, f.devices, outsider.privateKey)).toThrow();
    expect(() => createSyntheticDeliveryRecipient(policy, f.devices, receiptKey.publicKey)).toThrow();
    expect(() => f.box.enqueue({ ...policy, receiptPin: policy.authorityPin }, now)).toThrow();
    const requestFrame = f.box.beginAttempt(f.id, f.linkKey, now);
    const challenge = f.recipient.challenge(requestFrame, f.linkKey, now);
    expect(() => f.box.prepareNotice(f.id, challenge, f.linkKey, outsider.privateKey, now)).toThrow();
    expect(f.box.inspect(f.id, now).state).toBe("awaiting-challenge");
  });

  it("does not emit an acceptance receipt if recipient persistence or anchor reservation fails", () => {
    for (const failAnchor of [false, true]) {
      const f = fixture(), { notice } = prepare(f);
      if (failAnchor) f.local.store.advanceAnchor = () => { throw new Error("PRIVATE_ANCHOR"); };
      else f.local.store.writeCheckpoint = () => { throw new Error("PRIVATE_CHECKPOINT"); };
      expect(() => f.recipient.receive(notice, f.linkKey, now)).toThrow();
      expect(f.box.inspect(f.id, now).state).toBe("awaiting-receipt");
      expect(() => f.devices.openSession(request, vi.fn())).toThrow();
      if (!failAnchor) {
        expect(() => openSyntheticPersistentDevices(f.local.store, f.localKey, policy.recipientId, "restore")).toThrow();
      }
    }
  });

  it("does not acknowledge receipt acceptance when sender persistence fails", () => {
    const f = fixture(), { notice } = prepare(f), receipt = f.recipient.receive(notice, f.linkKey, now);
    f.out.store.writeCheckpoint = () => { throw new Error("PRIVATE_OUTBOX_ERROR"); };
    expect(() => f.box.acceptReceipt(f.id, receipt, f.linkKey, now)).toThrow("delivery refused");
    expect(() => f.box.inspect(f.id, now)).toThrow();
    expect(() => restoreBox(f)).toThrow();
    expect(() => f.devices.openSession(request, vi.fn())).toThrow();
  });

  it("retains unconfirmed state after a sender anchor reservation failure, rather than claiming success", () => {
    const f = fixture(), { notice } = prepare(f), receipt = f.recipient.receive(notice, f.linkKey, now);
    f.out.store.advanceAnchor = () => { throw new Error("PRIVATE_RESERVATION"); };
    expect(() => f.box.acceptReceipt(f.id, receipt, f.linkKey, now)).toThrow();
    expect(restoreBox(f).inspect(f.id, now).state).toBe("awaiting-receipt");
  });

  it("refuses reentrant queue operations during storage callbacks", () => {
    const f = fixture(), write = f.out.store.writeCheckpoint;
    f.out.store.writeCheckpoint = bytes => {
      expect(() => f.box.inspect(f.id, now)).toThrow();
      expect(() => f.box.close()).toThrow();
      write(bytes);
    };
    expect(f.box.beginAttempt(f.id, f.linkKey, now)).toBeInstanceOf(Uint8Array);
  });

  it("does not allow recipient cleanup to recursively issue challenges or close the delivery endpoint", () => {
    const f = fixture(), requestFrame = f.box.beginAttempt(f.id, f.linkKey, now);
    verified(f, () => {
      expect(() => f.recipient.challenge(requestFrame, f.linkKey, now)).toThrow();
      expect(() => f.recipient.close()).toThrow();
    });
    const challenge = f.recipient.challenge(requestFrame, f.linkKey, now);
    const notice = f.box.prepareNotice(f.id, challenge, f.linkKey, authority.privateKey, now);
    const receipt = f.recipient.receive(notice, f.linkKey, now);
    expect(f.box.acceptReceipt(f.id, receipt, f.linkKey, now).cleanupFailures).toBe(0);
  });

  it("never revokes a replacement device using an older queued target pin", () => {
    const f = fixture(), { notice } = prepare(f);
    const newPin = publicKeyPin(replacement.publicKey);
    f.devices.confirmIndependentComparison(policy.subjectId, newPin, policy.targetDevicePin);
    expect(() => f.recipient.receive(notice, f.linkKey, now)).toThrow();
    const active = f.devices.openSession(request, vi.fn());
    active.verify(makePeerProof(active.context, sdp, now + 60_000, replacement.privateKey), sdp, now);
    expect(active.assertPrivateUseAllowed(now)).toBe(true);
  });

  it("bounds exponential retries, refuses early retries, and never turns exhaustion into success", () => {
    const f = fixture();
    let at = now;
    for (let index = 0; index < L.attempts; index++) {
      f.box.beginAttempt(f.id, f.linkKey, at); // Simulated disconnected recipient.
      const next = f.box.inspect(f.id, at).nextAttemptAt;
      expect(next - at).toBe(Math.min(L.baseRetryMs * 2 ** index, L.maxRetryMs));
      expect(() => f.box.beginAttempt(f.id, f.linkKey, next - 1)).toThrow();
      at = next;
    }
    expect(f.box.inspect(f.id, at).state).toBe("unconfirmed-retry-limit");
    expect(() => f.box.beginAttempt(f.id, f.linkKey, at)).toThrow();
    expect(verified(f).assertPrivateUseAllowed(now)).toBe(true);
  });

  it("still accepts a valid last-attempt receipt after the retry limit is reached", () => {
    const f = fixture();
    let at = now;
    for (let index = 0; index < L.attempts - 1; index++) {
      f.box.beginAttempt(f.id, f.linkKey, at);
      at = f.box.inspect(f.id, at).nextAttemptAt;
    }
    const { notice } = prepare(f, at), receipt = f.recipient.receive(notice, f.linkKey, at);
    expect(f.box.acceptReceipt(f.id, receipt, f.linkKey, at).accepted).toBe(true);
  });

  it("retains bounded metadata, expires explicitly and reports unconfirmed expiry separately", () => {
    const f = fixture(), at = now + L.retentionMs;
    expect(f.box.enqueue({ ...policy }, now)).toBe(f.id);
    expect(f.box.inspect(f.id, at).state).toBe("retention-ended");
    expect(() => f.box.beginAttempt(f.id, f.linkKey, at)).toThrow();
    expect(f.box.expire(at)).toEqual({ removed: 1, accepted: 0, unconfirmed: 1 });
    expect(() => f.box.inspect(f.id, at)).toThrow();
    expect(() => restoreBox(f).inspect(f.id, at)).toThrow();
    expect(verified(f).assertPrivateUseAllowed(now)).toBe(true);
  });

  it("expires accepted evidence as accepted retention expiry, not unconfirmed delivery", () => {
    const f = fixture(), { notice } = prepare(f), receipt = f.recipient.receive(notice, f.linkKey, now);
    f.box.acceptReceipt(f.id, receipt, f.linkKey, now);
    expect(f.box.expire(now + L.retentionMs)).toEqual({ removed: 1, accepted: 1, unconfirmed: 0 });
  });

  it("refuses queue overflow without evicting a live intent", () => {
    const f = fixture();
    for (let index = 1; index < L.rows; index++) {
      f.box.enqueue({ ...policy, recipientId: `fixture-recipient-${index}` }, now);
    }
    expect(() => f.box.enqueue({ ...policy, recipientId: "overflow-recipient" }, now)).toThrow();
    expect(f.box.inspect(f.id, now).state).toBe("queued");
    expect(restoreBox(f).inspect(f.id, now).state).toBe("queued");
  });

  it("encrypts link and stored metadata without claiming timing/size or fixture-process secrecy", () => {
    const f = fixture(), { requestFrame, challenge, notice } = prepare(f);
    const receipt = f.recipient.receive(notice, f.linkKey, now);
    f.box.acceptReceipt(f.id, receipt, f.linkKey, now);
    for (const visible of [f.out.state.checkpoint!, requestFrame, challenge, notice, receipt]) {
      const text = Buffer.from(visible).toString();
      for (const secret of [policy.subjectId, policy.recipientId, policy.targetDevicePin, policy.authorityPin,
        policy.receiptPin, f.id, f.outKey.toString("hex"), f.linkKey.toString("hex"), "cleanupFailures"]) {
        expect(text).not.toContain(secret);
      }
    }
    expect(Object.keys(JSON.parse(Buffer.from(notice).toString())).sort())
      .toEqual(["ciphertext", "iv", "schema", "tag"]);
  });

  it.each(["wrong-key", "tamper", "extra", "oversized", "reflection"])(
    "rejects %s transport frames", kind => {
      const f = fixture(), frame = f.box.beginAttempt(f.id, f.linkKey, now);
      let input = frame, key = f.linkKey;
      if (kind === "wrong-key") key = randomBytes(32);
      if (kind === "tamper" || kind === "extra") {
        const packet = JSON.parse(Buffer.from(frame).toString());
        if (kind === "extra") packet.private = "PRIVATE_FIELD";
        else packet.tag = "00".repeat(16);
        input = new Uint8Array(Buffer.from(JSON.stringify(packet)));
      }
      if (kind === "oversized") input = new Uint8Array(L.frameBytes + 1);
      if (kind === "reflection") input = f.recipient.challenge(frame, key, now);
      expect(() => f.recipient.challenge(input, key, now)).toThrow("delivery refused");
      expect(verified(f).assertPrivateUseAllowed(now)).toBe(true);
    },
  );

  it("rejects expired challenges and invalid or backwards local times", () => {
    const f = fixture(), requestFrame = f.box.beginAttempt(f.id, f.linkKey, now);
    const challenge = f.recipient.challenge(requestFrame, f.linkKey, now);
    expect(() => f.recipient.challenge(requestFrame, f.linkKey, now + 300_000)).toThrow();
    expect(() => f.box.prepareNotice(f.id, challenge, f.linkKey, authority.privateKey, now + 300_000)).toThrow();
    for (const value of [now - 1, -1, NaN, Infinity, 1.5]) {
      expect(() => f.recipient.challenge(requestFrame, f.linkKey, value)).toThrow();
      expect(() => f.box.inspect(f.id, value)).toThrow();
    }
  });

  it("restores no signing or link keys and refuses wrong local key, subject and missing state", () => {
    const f = fixture();
    expect(() => openSyntheticRevocationOutbox(f.out.store, randomBytes(32), policy.subjectId, "restore")).toThrow();
    expect(() => openSyntheticRevocationOutbox(f.out.store, f.outKey, "other-sender", "restore")).toThrow();
    expect(() => openSyntheticRevocationOutbox(memory().store, f.outKey, policy.subjectId, "restore")).toThrow();
    expect(() => openSyntheticRevocationOutbox(f.out.store, f.outKey, policy.subjectId, "initialize")).toThrow();
    f.box.close();
    expect(f.outKey.some(b => b !== 0)).toBe(true);
    expect(() => f.box.inspect(f.id, now)).toThrow();
    expect(restoreBox(f).inspect(f.id, now).state).toBe("queued");
  });

  it("rejects rollback against the retained anchor and locks stale concurrently restored senders", () => {
    const f = fixture(), previous = f.out.state.checkpoint!.slice(), concurrent = restoreBox(f);
    f.box.beginAttempt(f.id, f.linkKey, now);
    expect(() => concurrent.inspect(f.id, now)).toThrow();
    f.out.state.checkpoint = previous;
    expect(() => restoreBox(f)).toThrow();
  });

  it("documents that rolling back both queue ciphertext and independent anchor defeats this model", () => {
    const f = fixture(), checkpoint = f.out.state.checkpoint!.slice(), anchor = { ...f.out.state.anchor! };
    prepare(f);
    f.out.state.checkpoint = checkpoint; f.out.state.anchor = anchor;
    expect(restoreBox(f).inspect(f.id, now).state).toBe("queued");
  });

  it("rejects malformed decrypted state even when the disposable key and recomputed anchor are available", () => {
    for (const field of ["extra", "rows", "clock"]) {
      const f = fixture(), revision = f.out.state.anchor!.revision;
      const value: any = { rows: [], clock: now };
      if (field === "extra") value.extra = "PRIVATE_FIELD";
      if (field === "rows") value.rows = Array(L.rows + 1).fill({});
      if (field === "clock") value.clock = -1;
      const packet = seal(f.outKey, JSON.stringify(["wnsp-offline-revocation-outbox-v1", policy.subjectId, revision]),
        value, L.stateBytes);
      f.out.state.checkpoint = packet; f.out.state.anchor = { revision, digest: hash(packet) };
      expect(() => restoreBox(f)).toThrow();
    }
  });

  it("verifies stored signed receipts independently after reloading encrypted state", () => {
    const f = fixture(), { notice } = prepare(f), frame = f.recipient.receive(notice, f.linkKey, now);
    const payload = openFrame(f.linkKey, "to-authority", frame) as any;
    expect(verifyAcceptance(payload.receipt, policy).body.noticeDigest).toHaveLength(64);
    f.box.acceptReceipt(f.id, frame, f.linkKey, now);
    expect(restoreBox(f).inspect(f.id, now).state).toBe("accepted");
  });

  it("bounds lifetime queue revisions without acknowledging or resetting exhausted state", () => {
    const f = fixture(), originalRevision = f.out.state.anchor!.revision;
    const domain = (revision: number) =>
      JSON.stringify(["wnsp-offline-revocation-outbox-v1", policy.subjectId, revision]);
    const value = unseal(f.outKey, domain(originalRevision), f.out.state.checkpoint!, L.stateBytes);
    const checkpoint = seal(f.outKey, domain(L.revisions), value, L.stateBytes);
    f.out.state.checkpoint = checkpoint;
    f.out.state.anchor = { revision: L.revisions, digest: hash(checkpoint) };
    const exhausted = restoreBox(f);
    expect(exhausted.inspect(f.id, now).state).toBe("queued");
    expect(() => exhausted.beginAttempt(f.id, f.linkKey, now)).toThrow();
    expect(f.out.state.checkpoint).toEqual(checkpoint);
    expect(restoreBox(f).inspect(f.id, now).state).toBe("queued");
  });

  it("preserves encrypted pending intent and retry state across two actual child processes", () => {
    const f = fixture(), directory = mkdtempSync(join(tmpdir(), "synthetic-revocation-outbox-"));
    f.box.close();
    try {
      writeFileSync(join(directory, "checkpoint.bin"), f.out.state.checkpoint!, { mode: 0o600 });
      writeFileSync(join(directory, "anchor.json"), JSON.stringify(f.out.state.anchor), { mode: 0o600 });
      for (const phase of ["begin", "verify"]) {
        const child = spawnSync(process.execPath, ["--import", "tsx",
          join(process.cwd(), "scripts/fixtures/private-revocation-outbox-child.ts"), directory, phase], {
          input: JSON.stringify({ keyHex: f.outKey.toString("hex"), linkHex: f.linkKey.toString("hex"), id: f.id }),
          encoding: "utf8", env: { PATH: process.env.PATH ?? "" }, timeout: 15_000, maxBuffer: 2048,
        });
        expect(child.status).toBe(0);
        expect(child.stdout).toBe("PASS\n");
        expect(child.stderr).toBe("");
      }
      const visible = readFileSync(join(directory, "checkpoint.bin"), "utf8");
      expect(visible).not.toContain(f.id);
      expect(visible).not.toContain(policy.recipientId);
      expect(visible).not.toContain(f.outKey.toString("hex"));
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
