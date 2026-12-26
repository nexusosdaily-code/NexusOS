import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { publicKeyPin, makePeerProof } from "./private-client-trust";
import {
  openSyntheticPersistentDevices, type SyntheticStateStore, type DeviceStateAnchor,
} from "./private-device-persistence";
import { makeSyntheticRevocationNotice, type RevocationPolicy } from "./private-revocation-notices";
import {
  createSyntheticDeliveryRecipient, createSyntheticRevocationDeliveryQueue, DELIVERY_LIMITS,
} from "./private-revocation-delivery-local";

// Disposable, local fixture material only. No application/server imports or I/O.
const device = generateKeyPairSync("ed25519"), authority = generateKeyPairSync("ed25519");
const recipient = generateKeyPairSync("ed25519"), outsider = generateKeyPairSync("ed25519");
const replacement = generateKeyPairSync("ed25519");
const now = 1_800_000_000_000, devicePin = publicKeyPin(device.publicKey);
const recipientPin = publicKeyPin(recipient.publicKey);
const policy: RevocationPolicy = Object.freeze({
  subjectId: "fixture-subject", recipientId: "fixture-recipient",
  targetDevicePin: devicePin, authorityPin: publicKeyPin(authority.publicKey),
});
const request = {
  purpose: "private-call", role: "offer", peerId: policy.subjectId,
  verifierId: policy.recipientId, sessionId: "fixture-session",
} as const;
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
function fixture() {
  const state = { checkpoint: null as Uint8Array | null, anchor: null as DeviceStateAnchor | null };
  const store: SyntheticStateStore = {
    readCheckpoint: () => state.checkpoint?.slice() ?? null,
    readAnchor: () => state.anchor && { ...state.anchor },
    writeCheckpoint: bytes => { state.checkpoint = bytes.slice(); },
    advanceAnchor: (expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(state.anchor)) throw new Error("PRIVATE_ANCHOR_ERROR");
      state.anchor = { ...next };
    },
  };
  const localKey = randomBytes(32);
  const devices = openSyntheticPersistentDevices(store, localKey, policy.recipientId, "initialize");
  devices.confirmIndependentComparison(policy.subjectId, devicePin, null);
  const endpoint = createSyntheticDeliveryRecipient(policy, devices, recipient.privateKey);
  const queue = createSyntheticRevocationDeliveryQueue();
  const id = queue.enqueue(policy, recipientPin, now);
  return { state, store, localKey, devices, endpoint, queue, id };
}
type Fixture = ReturnType<typeof fixture>;
function active(f: Fixture, stop: () => void = vi.fn()) {
  const session = f.devices.openSession(request, stop);
  session.verify(makePeerProof(session.context, sdp, now + 60_000, device.privateKey), sdp, now);
  return session;
}
function prepare(f: Fixture, at = now) {
  const challenge = f.endpoint.reconnect(at);
  return { challenge, bytes: f.queue.prepare(f.id, challenge, authority.privateKey, at) };
}
function deliver(f: Fixture, at = now) {
  const { bytes } = prepare(f, at);
  f.queue.transmitted(f.id, at);
  return f.endpoint.receive(bytes, at);
}
function restored(f: Fixture) {
  return openSyntheticPersistentDevices(f.store, f.localKey, policy.recipientId, "restore");
}
function edited(bytes: Uint8Array, edit: (packet: any) => void, key = recipient.privateKey) {
  const packet = JSON.parse(Buffer.from(bytes).toString("utf8"));
  edit(packet);
  packet.publicKeyDerHex = (key === outsider.privateKey ? outsider.publicKey : recipient.publicKey)
    .export({ type: "spki", format: "der" }).toString("hex");
  packet.signature = sign(null, Buffer.from(JSON.stringify([
    "wnsp-offline-revocation-receipt-v1", packet.receipt,
  ])), key).toString("hex");
  return new Uint8Array(Buffer.from(JSON.stringify(packet)));
}

describe("offline reconnect/retry revocation delivery candidate", () => {
  it("does not count offline, queued, prepared or transmitted notices as remote acceptance", () => {
    const f = fixture(), session = active(f);
    expect(f.queue.status(f.id, now)).toMatchObject({ phase: "queued", durableRemoteAcceptance: false });
    expect(() => f.endpoint.receive(new Uint8Array([1]), now)).toThrow("delivery refused");
    const { bytes } = prepare(f);
    expect(f.queue.status(f.id, now)).toMatchObject({ phase: "prepared", durableRemoteAcceptance: false });
    f.queue.transmitted(f.id, now);
    expect(f.queue.status(f.id, now)).toMatchObject({ phase: "transmitted-unconfirmed", durableRemoteAcceptance: false });
    expect(session.assertPrivateUseAllowed(now)).toBe(true);
    const receipt = f.endpoint.receive(bytes, now);
    expect(() => session.assertPrivateUseAllowed(now)).toThrow();
    expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(false);
    f.queue.acceptReceipt(f.id, receipt, now);
    expect(f.queue.status(f.id, now)).toMatchObject({
      phase: "durably-accepted", durableRemoteAcceptance: true, evidenceExpired: false,
      outcome: { invalidatedSessions: 1, cleanupFailures: 0, cleanupStatus: "reported" },
    });
  });

  it("reconnects with a fresh challenge and rejects stale out-of-order and duplicated notices", () => {
    const f = fixture(), session = active(f), first = prepare(f);
    f.endpoint.disconnect(); f.queue.disconnect(f.id, now);
    expect(() => f.endpoint.receive(first.bytes, now)).toThrow();
    const second = prepare(f, now + DELIVERY_LIMITS.retryMs);
    expect(second.challenge.nonce).not.toBe(first.challenge.nonce);
    expect(() => f.endpoint.receive(first.bytes, now + DELIVERY_LIMITS.retryMs)).toThrow();
    expect(session.assertPrivateUseAllowed(now)).toBe(true);
    // Invalid frames close this delivery connection, never establishing acceptance.
    const third = prepare(f, now + 2 * DELIVERY_LIMITS.retryMs);
    const receipt = f.endpoint.receive(third.bytes, now + 2 * DELIVERY_LIMITS.retryMs);
    const saved = { ...f.state.anchor! };
    expect(f.endpoint.receive(third.bytes.slice(), now + 2 * DELIVERY_LIMITS.retryMs)).toEqual(receipt);
    expect(f.state.anchor).toEqual(saved);
    f.queue.acceptReceipt(f.id, receipt, now + 2 * DELIVERY_LIMITS.retryMs);
    f.queue.acceptReceipt(f.id, receipt.slice(), now + 2 * DELIVERY_LIMITS.retryMs);
    expect(f.queue.status(f.id, now + 2 * DELIVERY_LIMITS.retryMs).durableRemoteAcceptance).toBe(true);
  });

  it("recovers a lost receipt after durable acceptance and restart without a second journal mutation", () => {
    const f = fixture(), stop = vi.fn();
    active(f, stop);
    deliver(f); // Drop this receipt, modelling failure after durable acceptance.
    const acceptedAnchor = { ...f.state.anchor! };
    f.queue.disconnect(f.id, now); f.endpoint.disconnect();
    const devices = restored(f);
    expect(() => devices.openSession(request, vi.fn())).toThrow();
    const restarted = createSyntheticDeliveryRecipient(policy, devices, recipient.privateKey);
    const at = now + DELIVERY_LIMITS.retryMs, challenge = restarted.reconnect(at);
    const bytes = f.queue.prepare(f.id, challenge, authority.privateKey, at);
    f.queue.transmitted(f.id, at);
    const receipt = restarted.receive(bytes, at);
    expect(f.state.anchor).toEqual(acceptedAnchor);
    expect(stop).toHaveBeenCalledOnce();
    f.queue.acceptReceipt(f.id, receipt, at);
    expect(f.queue.status(f.id, at)).toMatchObject({
      durableRemoteAcceptance: true,
      outcome: { invalidatedSessions: null, cleanupFailures: null, cleanupStatus: "unknown-prior-acceptance" },
    });
  });

  it("preserves known cleanup failures across connection loss rather than replacing them with zero", () => {
    const f = fixture();
    active(f, () => { throw new Error("PRIVATE_CALLBACK_ERROR"); });
    deliver(f); // Lost receipt.
    f.endpoint.disconnect(); f.queue.disconnect(f.id, now);
    const at = now + DELIVERY_LIMITS.retryMs, receipt = deliver(f, at);
    f.queue.acceptReceipt(f.id, receipt, at);
    expect(f.queue.status(f.id, at).outcome).toEqual({
      invalidatedSessions: 1, cleanupFailures: 1, cleanupStatus: "reported",
    });
    expect(() => restored(f).openSession(request, vi.fn())).toThrow();
    expect(JSON.stringify(f.queue.status(f.id, at))).not.toContain("PRIVATE_CALLBACK_ERROR");
  });

  it("accepts a delayed receipt while disconnected but rejects receipts for superseded attempts", () => {
    const f = fixture(), receipt1 = deliver(f);
    f.queue.disconnect(f.id, now);
    f.queue.acceptReceipt(f.id, receipt1, now);
    expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(true);
    const g = fixture(), oldReceipt = deliver(g), at = now + DELIVERY_LIMITS.retryMs;
    const currentReceipt = deliver(g, at);
    expect(() => g.queue.acceptReceipt(g.id, oldReceipt, at)).toThrow();
    expect(g.queue.status(g.id, at).durableRemoteAcceptance).toBe(false);
    g.queue.acceptReceipt(g.id, currentReceipt, at);
  });

  it("is safe when the sender queue is lost: fresh local intent must obtain a new receipt", () => {
    const f = fixture(), old = deliver(f), anchor = { ...f.state.anchor! };
    const queue = createSyntheticRevocationDeliveryQueue(), at = now + DELIVERY_LIMITS.retryMs;
    const id = queue.enqueue(policy, recipientPin, at);
    expect(() => queue.acceptReceipt(id, old, at)).toThrow();
    const bytes = queue.prepare(id, f.endpoint.reconnect(at), authority.privateKey, at);
    queue.acceptReceipt(id, f.endpoint.receive(bytes, at), at);
    expect(queue.status(id, at).durableRemoteAcceptance).toBe(true);
    expect(f.state.anchor).toEqual(anchor);
  });

  it.each(["anchor", "checkpoint", "checkpoint-readback"])("never acknowledges a %s persistence failure", failure => {
    const f = fixture(), stop = vi.fn(), session = active(f, stop), { bytes } = prepare(f);
    f.queue.transmitted(f.id, now);
    const original = f.store.readCheckpoint;
    if (failure === "anchor") f.store.advanceAnchor = () => { throw new Error("PRIVATE_ANCHOR_ERROR"); };
    if (failure === "checkpoint") f.store.writeCheckpoint = () => { throw new Error("PRIVATE_WRITE_ERROR"); };
    if (failure === "checkpoint-readback") {
      let reads = 0;
      f.store.readCheckpoint = () => ++reads > 1 ? new Uint8Array([1]) : original();
    }
    expect(() => f.endpoint.receive(bytes, now)).toThrow("delivery refused");
    expect(f.endpoint.status()).toMatchObject({ connected: false, lastFailure: "notice-or-persistence-refused" });
    expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(false);
    expect(() => session.assertPrivateUseAllowed(now)).toThrow();
    expect(stop).toHaveBeenCalledOnce();
    f.store.readCheckpoint = original;
    if (failure === "anchor") {
      // Reservation failed before durable writes: restore can retain old ACTIVE state.
      expect(restored(f).readRevocationEvidence(policy.subjectId, devicePin)).toBeNull();
    } else if (failure === "checkpoint") {
      expect(() => restored(f)).toThrow(); // Anchor/checkpoint mismatch.
    } else {
      expect(restored(f).readRevocationEvidence(policy.subjectId, devicePin)).not.toBeNull();
    }
  });

  it("reports a failure after durable acceptance without fabricating a receipt; reconnect verifies the tombstone", () => {
    const f = fixture(), { bytes } = prepare(f);
    const read = f.store.readCheckpoint;
    let reads = 0;
    // Prior evidence read, commit readback, then post-acceptance evidence read.
    f.store.readCheckpoint = () => {
      if (++reads === 3) throw new Error("PRIVATE_READBACK_ERROR");
      return read();
    };
    expect(() => f.endpoint.receive(bytes, now)).toThrow("delivery refused");
    expect(f.endpoint.status()).toMatchObject({
      connected: false, lastFailure: "post-acceptance-evidence-or-receipt-failed",
    });
    expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(false);
    const anchor = { ...f.state.anchor! };
    f.store.readCheckpoint = read;
    const endpoint = createSyntheticDeliveryRecipient(policy, restored(f), recipient.privateKey);
    const at = now + DELIVERY_LIMITS.retryMs;
    const retry = f.queue.prepare(f.id, endpoint.reconnect(at), authority.privateKey, at);
    f.queue.acceptReceipt(f.id, endpoint.receive(retry, at), at);
    expect(f.queue.status(f.id, at).durableRemoteAcceptance).toBe(true);
    expect(f.state.anchor).toEqual(anchor);
  });

  it("does not trust historical evidence when checkpoint or independent anchor readback changes", () => {
    for (const kind of ["checkpoint", "anchor"]) {
      const f = fixture();
      deliver(f);
      const at = now + DELIVERY_LIMITS.retryMs;
      const { bytes } = prepare(f, at);
      if (kind === "checkpoint") f.state.checkpoint = new Uint8Array([1]);
      else f.state.anchor = { ...f.state.anchor!, digest: "00".repeat(32) };
      expect(() => f.endpoint.receive(bytes, at)).toThrow();
      expect(f.queue.status(f.id, at).durableRemoteAcceptance).toBe(false);
      expect(() => f.devices.readRevocationEvidence(policy.subjectId, devicePin)).toThrow();
    }
  });

  it.each(["subjectId", "recipientId", "targetDevicePin", "authorityPin"])(
    "rejects another %s challenge even when signed authority would be valid", field => {
      const f = fixture(), challenge = f.endpoint.reconnect(now);
      const changed = { ...challenge, [field]: field.endsWith("Pin") ? publicKeyPin(outsider.publicKey) : "other-fixture" };
      expect(() => f.queue.prepare(f.id, changed, authority.privateKey, now)).toThrow();
      expect(f.queue.status(f.id, now).attempts).toBe(0);
      expect(f.queue.prepare(f.id, challenge, authority.privateKey, now)).toBeInstanceOf(Uint8Array);
    },
  );

  it("requires independently distinct authority and recipient receipt pins, not the target device's key", () => {
    const f = fixture(), challenge = f.endpoint.reconnect(now);
    for (const key of [device.privateKey, outsider.privateKey, authority.publicKey]) {
      expect(() => f.queue.prepare(f.id, challenge, key, now)).toThrow();
    }
    for (const key of [device.privateKey, authority.privateKey, recipient.publicKey]) {
      expect(() => createSyntheticDeliveryRecipient(policy, f.devices, key)).toThrow();
    }
    for (const pin of [devicePin, policy.authorityPin]) {
      expect(() => f.queue.enqueue(policy, pin, now)).toThrow();
    }
    expect(() => createSyntheticDeliveryRecipient({ ...policy, authorityPin: devicePin }, f.devices, recipient.privateKey)).toThrow();
    expect(f.queue.status(f.id, now).attempts).toBe(0);
  });

  it.each(["subjectId", "recipientId", "targetDevicePin", "authorityPin", "noticeDigest", "recipientKeyPin",
    "action", "schema", "acceptedAt", "revision", "checkpointDigest", "outcome"])(
    "authenticates and strictly binds receipt %s", field => {
      const f = fixture(), receipt = deliver(f);
      const changed = edited(receipt, packet => {
        if (["subjectId", "recipientId"].includes(field)) packet.receipt.policy[field] = "other-fixture";
        else if (["targetDevicePin", "authorityPin"].includes(field)) packet.receipt.policy[field] = publicKeyPin(outsider.publicKey);
        else if (["noticeDigest", "recipientKeyPin"].includes(field)) packet.receipt[field] = publicKeyPin(outsider.publicKey);
        else if (field === "action") packet.receipt.action = "enrol-device";
        else if (field === "schema") packet.receipt.schema = 2;
        else if (field === "acceptedAt") packet.receipt.acceptedAt = now + 1;
        else if (field === "revision") packet.receipt.revision = 258;
        else if (field === "checkpointDigest") packet.receipt.checkpointDigest = "not-a-pin";
        else packet.receipt.outcome.cleanupFailures = -1;
      });
      expect(() => f.queue.acceptReceipt(f.id, changed, now)).toThrow();
      expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(false);
      f.queue.acceptReceipt(f.id, receipt, now);
    },
  );

  it("refuses forged, wrong-key, cross-domain and cross-job receipts without consuming a valid one", () => {
    const f = fixture(), receipt = deliver(f);
    const wrongKey = edited(receipt, p => { p.receipt.recipientKeyPin = publicKeyPin(outsider.publicKey); }, outsider.privateKey);
    const packet = JSON.parse(Buffer.from(receipt).toString());
    packet.signature = sign(null, Buffer.from(JSON.stringify(packet.receipt)), recipient.privateKey).toString("hex");
    const crossDomain = new Uint8Array(Buffer.from(JSON.stringify(packet)));
    packet.signature = "00".repeat(64);
    const forged = new Uint8Array(Buffer.from(JSON.stringify(packet)));
    const second = f.queue.enqueue({ ...policy, recipientId: "other-recipient" }, recipientPin, now);
    expect(() => f.queue.acceptReceipt(second, receipt, now)).toThrow();
    for (const bytes of [wrongKey, crossDomain, forged]) {
      expect(() => f.queue.acceptReceipt(f.id, bytes, now)).toThrow();
    }
    f.queue.acceptReceipt(f.id, receipt, now);
    expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(true);
  });

  it.each(["empty", "oversize", "malformed", "whitespace", "duplicate", "extra", "key", "signature"])(
    "bounds and rejects %s receipt wire bytes", kind => {
      const f = fixture(), valid = deliver(f);
      let bytes = valid.slice();
      const text = Buffer.from(valid).toString();
      if (kind === "empty") bytes = new Uint8Array();
      if (kind === "oversize") bytes = new Uint8Array(DELIVERY_LIMITS.receiptBytes + 1);
      if (kind === "malformed") bytes = new Uint8Array(Buffer.from("not-json"));
      if (kind === "whitespace") bytes = new Uint8Array(Buffer.from(` ${text}`));
      if (kind === "duplicate") bytes = new Uint8Array(Buffer.from(text.replace('"schema":1', '"schema":1,"schema":1')));
      if (kind === "extra") bytes = edited(valid, p => { p.enrol = true; });
      if (kind === "key") bytes = edited(valid, p => { p.receipt.recipientKeyPin = devicePin; });
      if (kind === "signature") {
        const p = JSON.parse(text); p.signature = "00".repeat(63);
        bytes = new Uint8Array(Buffer.from(JSON.stringify(p)));
      }
      expect(() => f.queue.acceptReceipt(f.id, bytes, now)).toThrow();
      f.queue.acceptReceipt(f.id, valid, now);
    },
  );

  it("cannot use an old notice to revoke a locally verified replacement, or resurrect a revoked pin", () => {
    const f = fixture(), { bytes } = prepare(f), newPin = publicKeyPin(replacement.publicKey);
    f.devices.confirmIndependentComparison(policy.subjectId, newPin, devicePin);
    const session = f.devices.openSession(request, vi.fn());
    session.verify(makePeerProof(session.context, sdp, now + 60_000, replacement.privateKey), sdp, now);
    expect(() => f.endpoint.receive(bytes, now)).toThrow();
    expect(session.assertPrivateUseAllowed(now)).toBe(true);
    expect(f.queue.status(f.id, now).durableRemoteAcceptance).toBe(false);
    // Historical evidence may attest only the OLD tombstone, without mutating a replacement.
    const g = fixture();
    deliver(g);
    g.devices.confirmIndependentComparison(policy.subjectId, newPin, devicePin);
    const saved = { ...g.state.anchor! }, at = now + DELIVERY_LIMITS.retryMs;
    const receipt = deliver(g, at);
    g.queue.acceptReceipt(g.id, receipt, at);
    expect(g.state.anchor).toEqual(saved);
    const other = g.devices.openSession(request, vi.fn());
    other.verify(makePeerProof(other.context, sdp, at + 60_000, replacement.privateKey), sdp, at);
    expect(other.assertPrivateUseAllowed(at)).toBe(true);
    expect(() => g.devices.confirmIndependentComparison(policy.subjectId, devicePin, newPin)).toThrow();
  });

  it("bounds retry rate and attempts; exhaustion is never durable acceptance", () => {
    const f = fixture(), first = prepare(f);
    expect(() => f.queue.prepare(f.id, first.challenge, authority.privateKey, now)).toThrow();
    expect(() => f.queue.prepare(f.id, first.challenge, authority.privateKey, now + DELIVERY_LIMITS.retryMs)).toThrow();
    for (let attempt = 1; attempt < DELIVERY_LIMITS.attempts; attempt++) {
      prepare(f, now + attempt * DELIVERY_LIMITS.retryMs);
    }
    expect(() => prepare(f, now + DELIVERY_LIMITS.attempts * DELIVERY_LIMITS.retryMs)).toThrow();
    expect(f.queue.status(f.id, now + DELIVERY_LIMITS.attempts * DELIVERY_LIMITS.retryMs)).toMatchObject({
      attempts: DELIVERY_LIMITS.attempts, phase: "exhausted-unconfirmed", durableRemoteAcceptance: false,
    });
  });

  it("bounds queue capacity without evicting unconfirmed intent and supports explicit terminal removal", () => {
    const f = fixture();
    expect(f.queue.enqueue({ ...policy }, recipientPin, now)).toBe(f.id);
    for (let index = 1; index < DELIVERY_LIMITS.entries; index++) {
      f.queue.enqueue({ ...policy, recipientId: `fixture-${index}` }, recipientPin, now);
    }
    expect(() => f.queue.enqueue({ ...policy, recipientId: "overflow" }, recipientPin, now)).toThrow();
    expect(() => f.queue.forget(f.id, now)).toThrow();
    const at = now + DELIVERY_LIMITS.retentionMs;
    expect(f.queue.status(f.id, at)).toMatchObject({
      phase: "expired-unconfirmed", evidenceExpired: true, durableRemoteAcceptance: false,
    });
    f.queue.forget(f.id, at);
    expect(() => f.queue.status(f.id, at)).toThrow();
    expect(f.queue.enqueue(policy, recipientPin, at)).not.toBe(f.id);
  });

  it("expires exactly at the retention boundary and refuses even valid late receipts", () => {
    const f = fixture(), receipt = deliver(f), expiry = now + DELIVERY_LIMITS.retentionMs;
    expect(f.queue.status(f.id, expiry - 1).phase).toBe("transmitted-unconfirmed");
    expect(() => f.queue.acceptReceipt(f.id, receipt, expiry)).toThrow();
    expect(f.queue.status(f.id, expiry)).toMatchObject({
      phase: "expired-unconfirmed", outcome: null, evidenceExpired: true, durableRemoteAcceptance: false,
    });
    const g = fixture(), accepted = deliver(g);
    g.queue.acceptReceipt(g.id, accepted, now);
    expect(g.queue.status(g.id, expiry)).toMatchObject({
      phase: "durably-accepted", outcome: null, evidenceExpired: true, durableRemoteAcceptance: true,
    }); // Historical result only; retained proof and cleanup details have expired.
  });

  it("rejects expired challenges, clock rollback, invalid times and time overflow", () => {
    const f = fixture(), c = f.endpoint.reconnect(now);
    expect(() => f.queue.prepare(f.id, c, authority.privateKey, c.expiresAt)).toThrow();
    const g = fixture();
    for (const bad of [now - 1, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => g.queue.status(g.id, bad)).toThrow();
    }
    expect(() => g.queue.enqueue(policy, recipientPin, Number.MAX_SAFE_INTEGER)).toThrow();
    expect(() => g.endpoint.reconnect(-1)).toThrow();
    const h = fixture(), stale = h.endpoint.reconnect(now);
    const wire = makeSyntheticRevocationNotice(stale, authority.privateKey);
    expect(() => h.endpoint.receive(wire, stale.expiresAt)).toThrow();
  });

  it("bounds recipient reconnect lifetime without changing trust or retaining old challenges", () => {
    const f = fixture();
    const first = f.endpoint.reconnect(now);
    for (let index = 1; index < DELIVERY_LIMITS.connections; index++) f.endpoint.reconnect(now);
    expect(() => f.endpoint.reconnect(now)).toThrow();
    expect(() => f.endpoint.receive(makeSyntheticRevocationNotice(first, authority.privateKey), now)).toThrow();
    expect(f.devices.readRevocationEvidence(policy.subjectId, devicePin)).toBeNull();
  });

  it("rejects reentrant reconnect/receive/disconnect during cleanup and still durably revokes", () => {
    const f = fixture(), { bytes } = prepare(f);
    active(f, () => {
      expect(() => f.endpoint.reconnect(now)).toThrow();
      expect(() => f.endpoint.disconnect()).toThrow();
      expect(() => f.endpoint.receive(bytes, now)).toThrow();
    });
    f.queue.acceptReceipt(f.id, f.endpoint.receive(bytes, now), now);
    expect(f.queue.status(f.id, now).outcome?.cleanupFailures).toBe(0);
  });

  it("snapshots policies, returns copied receipts, and keeps status free of identifying metadata", () => {
    const f = fixture(), mutable = { ...policy };
    const queue = createSyntheticRevocationDeliveryQueue(), id = queue.enqueue(mutable, recipientPin, now);
    mutable.targetDevicePin = publicKeyPin(outsider.publicKey);
    const challenge = f.endpoint.reconnect(now);
    const bytes = queue.prepare(id, challenge, authority.privateKey, now);
    const receipt = f.endpoint.receive(bytes, now), expected = receipt.slice();
    receipt.fill(0);
    const duplicate = f.endpoint.receive(bytes, now);
    expect(duplicate).toEqual(expected);
    queue.acceptReceipt(id, duplicate, now);
    const status = JSON.stringify(queue.status(id, now));
    for (const secret of [policy.subjectId, policy.recipientId, devicePin, policy.authorityPin, recipientPin, challenge.nonce]) {
      expect(status).not.toContain(secret);
    }
    expect(Object.isFrozen(queue.status(id, now).outcome)).toBe(true);
    // Signatures are NOT encryption: only local fixture buffers may carry this.
    expect(Buffer.from(bytes).toString()).toContain(policy.subjectId);
    expect(Buffer.from(expected).toString()).toContain(policy.recipientId);
  });
});
