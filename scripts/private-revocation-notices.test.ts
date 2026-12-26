import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { makePeerProof, publicKeyPin } from "./private-client-trust";
import {
  openSyntheticPersistentDevices, type SyntheticStateStore, type DeviceStateAnchor,
} from "./private-device-persistence";
import {
  createSyntheticRevocationReceiver, makeSyntheticRevocationNotice, REVOCATION_LIMITS,
  type RevocationPolicy, type RevocationChallenge,
} from "./private-revocation-notices";

const device = generateKeyPairSync("ed25519"), authority = generateKeyPairSync("ed25519");
const outsider = generateKeyPairSync("ed25519"), replacement = generateKeyPairSync("ed25519");
const now = 1_800_000_000_000, pin = publicKeyPin(device.publicKey);
const policy: RevocationPolicy = Object.freeze({
  subjectId: "synthetic-sender", recipientId: "synthetic-receiver",
  targetDevicePin: pin, authorityPin: publicKeyPin(authority.publicKey),
});
const request = {
  purpose: "private-call", role: "offer", peerId: policy.subjectId,
  verifierId: policy.recipientId, sessionId: "synthetic-session",
} as const;
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
function fixture() {
  const state = { checkpoint: null as Uint8Array | null, anchor: null as DeviceStateAnchor | null };
  const store: SyntheticStateStore = {
    readCheckpoint: () => state.checkpoint?.slice() ?? null,
    readAnchor: () => state.anchor && { ...state.anchor },
    writeCheckpoint: bytes => { state.checkpoint = bytes.slice(); },
    advanceAnchor: (expected, next) => {
      if (JSON.stringify(expected) !== JSON.stringify(state.anchor)) throw new Error("PRIVATE_STORE_ERROR");
      state.anchor = { ...next };
    },
  };
  const localKey = randomBytes(32);
  const devices = openSyntheticPersistentDevices(store, localKey, policy.recipientId, "initialize");
  devices.confirmIndependentComparison(policy.subjectId, pin, null);
  const receiver = createSyntheticRevocationReceiver(policy, devices);
  return { state, store, localKey, devices, receiver };
}
function verified(devices: ReturnType<typeof fixture>["devices"], stop: () => void = vi.fn()) {
  const session = devices.openSession(request, stop);
  session.verify(makePeerProof(session.context, sdp, now + 60_000, device.privateKey), sdp, now);
  return session;
}
function notice(challenge: RevocationChallenge) {
  return makeSyntheticRevocationNotice(challenge, authority.privateKey);
}
function edited(bytes: Uint8Array, edit: (packet: any) => void) {
  const packet = JSON.parse(Buffer.from(bytes).toString());
  edit(packet);
  return new Uint8Array(Buffer.from(JSON.stringify(packet)));
}

describe("offline authenticated participant revocation notices", () => {
  it("authenticates, durably revokes, invalidates all sessions first, and returns no secrets", () => {
    const f = fixture(), stopped = vi.fn();
    const pending = f.devices.openSession(request, () => {
      expect(() => active.assertPrivateUseAllowed(now)).toThrow();
      stopped();
    });
    const active = verified(f.devices, stopped);
    const bytes = notice(f.receiver.issueChallenge(now));
    expect(f.receiver.accept(bytes, now)).toEqual({
      accepted: true, invalidatedSessions: 2, cleanupFailures: 0,
    });
    expect(stopped).toHaveBeenCalledTimes(2);
    expect(() => pending.assertPrivateUseAllowed(now)).toThrow("closed");
    expect(() => f.devices.openSession(request, vi.fn())).toThrow("independently");
    const restored = openSyntheticPersistentDevices(f.store, f.localKey, policy.recipientId, "restore");
    expect(() => restored.openSession(request, vi.fn())).toThrow("independently");
    expect(() => restored.confirmIndependentComparison(policy.subjectId, pin, pin)).toThrow("Previously");
    expect(Buffer.from(f.state.checkpoint!).toString()).not.toContain(policy.subjectId);
  });

  it("revokes only the specified participant and leaves a different peer's session usable", () => {
    const f = fixture(), otherPin = publicKeyPin(outsider.publicKey);
    f.devices.confirmIndependentComparison("another-peer", otherPin, null);
    const other = f.devices.openSession({ ...request, peerId: "another-peer" }, vi.fn());
    other.verify(makePeerProof(other.context, sdp, now + 60_000, outsider.privateKey), sdp, now);
    f.receiver.accept(notice(f.receiver.issueChallenge(now)), now);
    expect(other.assertPrivateUseAllowed(now)).toBe(true);
  });

  it("does not let a notice enrol, rotate or restore a device", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now);
    const bytes = edited(notice(challenge), packet => { packet.challenge.action = "enrol-device"; });
    expect(() => f.receiver.accept(bytes, now)).toThrow("notice refused");
    expect(verified(f.devices).assertPrivateUseAllowed(now)).toBe(true);
    f.receiver.accept(notice(challenge), now);
    expect(() => verified(f.devices)).toThrow("independently");
  });

  it("rejects replay without applying another persistent mutation", () => {
    const f = fixture(), bytes = notice(f.receiver.issueChallenge(now));
    f.receiver.accept(bytes, now);
    const retained = { ...f.state.anchor! };
    expect(() => f.receiver.accept(bytes, now)).toThrow("notice refused");
    expect(f.state.anchor).toEqual(retained);
  });

  it("rejects an old notice after receiver restart, even with another fresh challenge", () => {
    const f = fixture(), bytes = notice(f.receiver.issueChallenge(now));
    f.receiver.close();
    const devices = openSyntheticPersistentDevices(f.store, f.localKey, policy.recipientId, "restore");
    const fresh = createSyntheticRevocationReceiver(policy, devices);
    fresh.issueChallenge(now);
    expect(() => fresh.accept(bytes, now)).toThrow("notice refused");
    expect(verified(devices).assertPrivateUseAllowed(now)).toBe(true);
  });

  it.each(["subjectId", "recipientId", "targetDevicePin", "authorityPin", "nonce", "issuedAt", "expiresAt"])(
    "binds %s, including notices correctly signed with the pinned authority", field => {
      const f = fixture(), challenge = f.receiver.issueChallenge(now);
      const changed: any = { ...challenge };
      if (["targetDevicePin", "authorityPin", "nonce"].includes(field)) {
        changed[field] = publicKeyPin(outsider.publicKey);
      } else if (field === "issuedAt" || field === "expiresAt") {
        changed.issuedAt++; changed.expiresAt++;
      } else changed[field] = "other-participant";
      const bytes = field === "authorityPin"
        ? makeSyntheticRevocationNotice(changed, outsider.privateKey)
        : notice(changed);
      expect(() => f.receiver.accept(bytes, now + 1)).toThrow("notice refused");
      expect(verified(f.devices).assertPrivateUseAllowed(now)).toBe(true);
      expect(f.receiver.accept(notice(challenge), now + 1).accepted).toBe(true);
    },
  );

  it.each(["publicKeyDerHex", "signature"])("rejects substituted %s without consuming the challenge", field => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now);
    const forged = edited(notice(challenge), packet => {
      packet[field] = field === "signature" ? "00".repeat(64)
        : outsider.publicKey.export({ type: "spki", format: "der" }).toString("hex");
    });
    expect(() => f.receiver.accept(forged, now)).toThrow("notice refused");
    expect(f.receiver.accept(notice(challenge), now).accepted).toBe(true);
  });

  it("rejects signatures from a different protocol domain", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now);
    const forged = edited(notice(challenge), packet => {
      packet.signature = sign(null, Buffer.from(JSON.stringify(challenge)), authority.privateKey).toString("hex");
    });
    expect(() => f.receiver.accept(forged, now)).toThrow("notice refused");
  });

  it("refuses self-authorised revocation keys and wrong or non-Ed25519 signing keys", () => {
    const f = fixture();
    expect(() => createSyntheticRevocationReceiver({ ...policy, authorityPin: pin }, f.devices)).toThrow();
    const challenge = f.receiver.issueChallenge(now);
    expect(() => makeSyntheticRevocationNotice(challenge, device.privateKey)).toThrow("notice refused");
    expect(() => makeSyntheticRevocationNotice(challenge, authority.publicKey)).toThrow("notice refused");
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    expect(() => makeSyntheticRevocationNotice(challenge, ec.privateKey)).toThrow("notice refused");
  });

  it("snapshots local policy and returns immutable challenges", () => {
    const f = fixture(), mutable = { ...policy };
    const receiver = createSyntheticRevocationReceiver(mutable, f.devices);
    mutable.targetDevicePin = publicKeyPin(outsider.publicKey);
    const challenge = receiver.issueChallenge(now);
    expect(Object.isFrozen(challenge)).toBe(true);
    expect(challenge.targetDevicePin).toBe(pin);
    expect(receiver.accept(notice(challenge), now).accepted).toBe(true);
  });

  it("accepts just before expiry, but not at or after the exact expiry boundary", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now);
    expect(f.receiver.accept(notice(challenge), challenge.expiresAt - 1).accepted).toBe(true);
    for (const offset of [0, 1]) {
      const g = fixture(), c = g.receiver.issueChallenge(now);
      expect(() => g.receiver.accept(notice(c), c.expiresAt + offset)).toThrow("notice refused");
      expect(verified(g.devices).assertPrivateUseAllowed(now)).toBe(true);
    }
  });

  it("rejects backwards, fractional, negative and overflowing local clocks", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now);
    for (const value of [now - 1, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => f.receiver.accept(notice(challenge), value)).toThrow("notice refused");
    }
    expect(() => f.receiver.issueChallenge(Number.MAX_SAFE_INTEGER)).toThrow("notice refused");
  });

  it("bounds pending challenges without evicting valid ones, and reclaims expired slots", () => {
    const f = fixture();
    const challenges = Array.from({ length: REVOCATION_LIMITS.pending }, () => f.receiver.issueChallenge(now));
    expect(new Set(challenges.map(c => c.nonce)).size).toBe(REVOCATION_LIMITS.pending);
    expect(() => f.receiver.issueChallenge(now)).toThrow("notice refused");
    expect(f.receiver.accept(notice(challenges[0]), now).accepted).toBe(true);
    expect(f.receiver.issueChallenge(now).nonce).toHaveLength(64);
    expect(f.receiver.issueChallenge(now + REVOCATION_LIMITS.ttlMs).issuedAt)
      .toBe(now + REVOCATION_LIMITS.ttlMs);
  });

  it("bounds lifetime nonce memory and still accepts the final outstanding challenge", () => {
    const f = fixture();
    let last!: RevocationChallenge;
    for (let index = 0; index < REVOCATION_LIMITS.issued; index++) {
      last = f.receiver.issueChallenge(now + index * REVOCATION_LIMITS.ttlMs);
    }
    const finalTime = now + (REVOCATION_LIMITS.issued - 1) * REVOCATION_LIMITS.ttlMs;
    expect(() => f.receiver.issueChallenge(finalTime)).toThrow("notice refused");
    expect(f.receiver.accept(notice(last), finalTime).accepted).toBe(true);
  });

  it.each(["empty", "oversized", "malformed", "extra", "duplicate", "whitespace", "schema", "key", "signature"])(
    "rejects %s wire input without revoking or consuming a valid challenge", kind => {
      const f = fixture(), challenge = f.receiver.issueChallenge(now), valid = notice(challenge);
      let invalid = valid;
      if (kind === "empty") invalid = new Uint8Array();
      if (kind === "oversized") invalid = new Uint8Array(REVOCATION_LIMITS.bytes + 1);
      if (kind === "malformed") invalid = new Uint8Array(Buffer.from("not-json"));
      if (kind === "extra") invalid = edited(valid, p => { p.enrol = true; });
      if (kind === "duplicate") invalid = new Uint8Array(Buffer.from(
        Buffer.from(valid).toString().replace('"schema":1', '"schema":1,"schema":1'),
      ));
      if (kind === "whitespace") invalid = new Uint8Array(Buffer.concat([Buffer.from(" "), valid]));
      if (kind === "schema") invalid = edited(valid, p => { p.challenge.schema = 2; });
      if (kind === "key") invalid = edited(valid, p => { p.publicKeyDerHex = "00".repeat(44); });
      if (kind === "signature") invalid = edited(valid, p => { p.signature = "00".repeat(63); });
      expect(() => f.receiver.accept(invalid, now)).toThrow("notice refused");
      expect(verified(f.devices).assertPrivateUseAllowed(now)).toBe(true);
      expect(f.receiver.accept(valid, now).accepted).toBe(true);
    },
  );

  it("never acknowledges a persistence failure and the underlying registry stops private use", () => {
    const f = fixture(), stop = vi.fn(), session = verified(f.devices, stop);
    const challenge = f.receiver.issueChallenge(now), oldCheckpoint = f.state.checkpoint!.slice();
    f.store.writeCheckpoint = () => { throw new Error("PRIVATE_STORE_ERROR"); };
    expect(() => f.receiver.accept(notice(challenge), now)).toThrow("notice refused");
    expect(stop).toHaveBeenCalledOnce();
    expect(() => session.assertPrivateUseAllowed(now)).toThrow();
    expect(() => f.devices.openSession(request, vi.fn())).toThrow();
    expect(f.state.checkpoint).toEqual(oldCheckpoint);
    expect(() => openSyntheticPersistentDevices(f.store, f.localKey, policy.recipientId, "restore")).toThrow();
    expect(() => f.receiver.issueChallenge(now)).toThrow("notice refused");
  });

  it("does not claim durable revocation when anchor reservation fails before any write", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now);
    f.store.advanceAnchor = () => { throw new Error("PRIVATE_ANCHOR_ERROR"); };
    expect(() => f.receiver.accept(notice(challenge), now)).toThrow("notice refused");
    expect(() => f.devices.openSession(request, vi.fn())).toThrow();
    // No durable update was possible. This limitation must not be called a success.
    const restored = openSyntheticPersistentDevices(f.store, f.localKey, policy.recipientId, "restore");
    expect(verified(restored).assertPrivateUseAllowed(now)).toBe(true);
  });

  it("retains revocation even if cleanup throws, reporting only a failure count", () => {
    const f = fixture();
    verified(f.devices, () => { throw new Error("PRIVATE_CALLBACK_ERROR"); });
    expect(f.receiver.accept(notice(f.receiver.issueChallenge(now)), now)).toEqual({
      accepted: true, invalidatedSessions: 1, cleanupFailures: 1,
    });
    expect(() => f.devices.openSession(request, vi.fn())).toThrow();
  });

  it("refuses reentrant notice consumption, challenge creation and close from cleanup", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now), bytes = notice(challenge);
    verified(f.devices, () => {
      expect(() => f.receiver.accept(bytes, now)).toThrow("notice refused");
      expect(() => f.receiver.issueChallenge(now)).toThrow("notice refused");
      expect(() => f.receiver.close()).toThrow("notice refused");
    });
    expect(f.receiver.accept(bytes, now).accepted).toBe(true);
  });

  it("does not revoke a locally verified replacement when an old targeted notice arrives", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now), newPin = publicKeyPin(replacement.publicKey);
    f.devices.confirmIndependentComparison(policy.subjectId, newPin, pin);
    const session = f.devices.openSession(request, vi.fn());
    session.verify(makePeerProof(session.context, sdp, now + 60_000, replacement.privateKey), sdp, now);
    expect(() => f.receiver.accept(notice(challenge), now)).toThrow("notice refused");
    expect(session.assertPrivateUseAllowed(now)).toBe(true);
  });

  it("cannot revoke without actual delivery and never claims that signing is confidential transport", () => {
    const f = fixture(), challenge = f.receiver.issueChallenge(now), bytes = notice(challenge);
    expect(Buffer.from(bytes).toString()).toContain(policy.subjectId);
    expect(verified(f.devices).assertPrivateUseAllowed(now)).toBe(true);
    f.receiver.close();
    expect(() => f.receiver.accept(bytes, now)).toThrow("notice refused");
  });
});
