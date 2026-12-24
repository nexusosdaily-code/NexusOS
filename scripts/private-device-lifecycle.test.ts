import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createSyntheticDeviceRegistry, DEVICE_LIFECYCLE_LIMITS } from "./private-device-lifecycle";
import { makePeerProof, publicKeyPin } from "./private-client-trust";
import { createSyntheticRecovery, recoverSyntheticFile } from "./fixtures/private-file-recovery";

const now = 1_800_000_000_000;
const oldDevice = generateKeyPairSync("ed25519"), replacement = generateKeyPairSync("ed25519");
const oldPin = publicKeyPin(oldDevice.publicKey), newPin = publicKeyPin(replacement.publicKey);
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
const request = { purpose: "private-call", role: "offer", peerId: "synthetic-peer",
  verifierId: "synthetic-local", sessionId: "synthetic-session" } as const;
const registry = () => {
  const result = createSyntheticDeviceRegistry();
  result.confirmIndependentComparison(request.peerId, oldPin, null);
  return result;
};
const proof = (context: Parameters<typeof makePeerProof>[0], device = oldDevice, expiry = now + 60_000) =>
  makePeerProof(context, sdp, expiry, device.privateKey);

describe("offline synthetic device replacement and revocation", () => {
  it("starts with no trusted peers, including after a registry restart", () => {
    expect(() => createSyntheticDeviceRegistry().openSession(request, vi.fn())).toThrow("independently verified");
    registry();
    expect(() => createSyntheticDeviceRegistry().openSession(request, vi.fn())).toThrow("independently verified");
  });
  it("requires a valid proof before private use, and refuses proof reuse", () => {
    const gate = registry().openSession(request, vi.fn());
    expect(Object.isFrozen(gate.context)).toBe(true);
    expect(() => gate.assertPrivateUseAllowed(now)).toThrow("fresh verified");
    const signed = proof(gate.context);
    expect(gate.verify(signed, sdp, now)).toBe(true);
    expect(gate.assertPrivateUseAllowed(now)).toBe(true);
    expect(() => gate.verify(signed, sdp, now)).toThrow("consumed");
  });
  it("rejects directory/operator key substitution without changing the trusted device", () => {
    const devices = registry(), gate = devices.openSession(request, vi.fn());
    expect(() => gate.verify(proof(gate.context, replacement), sdp, now)).toThrow("substitution");
    expect(gate.verify(proof(gate.context), sdp, now)).toBe(true);
  });
  it("invalidates pending and verified sessions before cleanup; a thrown cleanup cannot restore access", () => {
    const devices = registry();
    const pending = devices.openSession(request, vi.fn());
    let second: ReturnType<typeof devices.openSession>;
    const stop = vi.fn(() => {
      expect(() => second.assertPrivateUseAllowed(now)).toThrow("closed");
      throw new Error("Synthetic track cleanup failure");
    });
    const first = devices.openSession(request, stop);
    second = devices.openSession(request, vi.fn());
    first.verify(proof(first.context), sdp, now);
    second.verify(proof(second.context), sdp, now);
    const pendingProof = proof(pending.context);
    expect(devices.revoke(request.peerId, oldPin)).toEqual({ invalidatedSessions: 3, cleanupFailures: 1 });
    expect(() => pending.verify(pendingProof, sdp, now)).toThrow("closed");
    for (const gate of [first, second]) expect(() => gate.assertPrivateUseAllowed(now)).toThrow("closed");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(devices.revoke(request.peerId, oldPin)).toEqual({ invalidatedSessions: 0, cleanupFailures: 0 });
    expect(() => devices.openSession(request, vi.fn())).toThrow("independently verified");
  });
  it("requires explicit replacement comparison and a fresh proof; old pins never regain trust", () => {
    const devices = registry(), oldGate = devices.openSession(request, vi.fn());
    const oldProof = proof(oldGate.context);
    expect(() => devices.confirmIndependentComparison(request.peerId, newPin, null)).toThrow("Previous");
    devices.confirmIndependentComparison(request.peerId, newPin, oldPin);
    expect(() => oldGate.verify(oldProof, sdp, now)).toThrow("closed");
    const next = devices.openSession(request, vi.fn());
    expect(() => next.assertPrivateUseAllowed(now)).toThrow("fresh verified");
    expect(() => next.verify(proof(next.context), sdp, now)).toThrow("substitution");
    expect(() => next.verify(oldProof, sdp, now)).toThrow();
    expect(next.verify(proof(next.context, replacement), sdp, now)).toBe(true);
    expect(next.assertPrivateUseAllowed(now)).toBe(true);
    expect(() => devices.confirmIndependentComparison(request.peerId, oldPin, newPin)).toThrow("Previously used");
  });
  it("allows reverified new device after revocation, without resurrecting old sessions", () => {
    const devices = registry(), gate = devices.openSession(request, vi.fn());
    devices.revoke(request.peerId, oldPin);
    devices.confirmIndependentComparison(request.peerId, newPin, oldPin);
    const next = devices.openSession(request, vi.fn());
    expect(next.verify(proof(next.context, replacement), sdp, now)).toBe(true);
    expect(() => gate.assertPrivateUseAllowed(now)).toThrow("closed");
    expect(() => devices.revoke(request.peerId, oldPin)).toThrow("pin mismatch");
    expect(next.assertPrivateUseAllowed(now)).toBe(true);
  });
  it("cannot use recovered file material as a signing identity or peer enrolment", async () => {
    const file = await createSyntheticRecovery(oldPin);
    const content = await recoverSyntheticFile(file.backup, file.file, file.recoverySecret, file.binding);
    expect(content.content).toContain("SYNTHETIC");
    const fresh = createSyntheticDeviceRegistry();
    expect(() => fresh.openSession(request, vi.fn())).toThrow("independently verified");
    const devices = registry();
    devices.revoke(request.peerId, oldPin);
    expect(() => devices.openSession(request, vi.fn())).toThrow("independently verified");
  });
  it("keeps other participants and sessions active when one device is revoked", () => {
    const devices = registry();
    devices.confirmIndependentComparison("other-peer", newPin, null);
    const gate = devices.openSession({ ...request, peerId: "other-peer" }, vi.fn());
    gate.verify(proof(gate.context, replacement), sdp, now);
    devices.revoke(request.peerId, oldPin);
    expect(gate.assertPrivateUseAllowed(now)).toBe(true);
  });
  it("rejects cross-session, cross-purpose, role and challenge replay", () => {
    const devices = registry();
    const original = devices.openSession(request, vi.fn()), signed = proof(original.context);
    for (const changed of [
      request, { ...request, sessionId: "other-session" },
      { ...request, purpose: "file" as const }, { ...request, role: "answer" as const },
    ]) {
      const next = devices.openSession(changed, vi.fn());
      expect(next.context.nonce).not.toBe(original.context.nonce);
      expect(() => next.verify(signed, sdp, now)).toThrow("Wrong peer");
    }
  });
  it("expires authorization at the exact boundary and rejects invalid or backwards time", () => {
    const stop = vi.fn(), gate = registry().openSession(request, stop);
    gate.verify(proof(gate.context), sdp, now);
    expect(gate.assertPrivateUseAllowed(now + 59_999)).toBe(true);
    expect(() => gate.assertPrivateUseAllowed(now + 60_000)).toThrow("expired");
    expect(() => gate.assertPrivateUseAllowed(now + 1)).toThrow("closed");
    expect(stop).toHaveBeenCalledTimes(1);
    const other = registry().openSession(request, vi.fn());
    other.verify(proof(other.context), sdp, now);
    expect(() => other.assertPrivateUseAllowed(now - 1)).toThrow("backwards");
    for (const invalid of [NaN, Infinity, -1, 0.5]) {
      expect(() => other.assertPrivateUseAllowed(invalid)).toThrow("time");
    }
  });
  it("keeps expiry denial final even if cleanup fails and releases the session slot", () => {
    const devices = registry(), gate = devices.openSession(request, () => { throw new Error("Synthetic cleanup"); });
    gate.verify(proof(gate.context), sdp, now);
    expect(() => gate.assertPrivateUseAllowed(now + 60_000)).toThrow("expired; cleanup failed");
    expect(() => gate.assertPrivateUseAllowed(now)).toThrow("closed");
    expect(() => devices.openSession(request, vi.fn())).not.toThrow();
  });
  it("closes once, frees session capacity, and never authorizes a closed session", () => {
    const devices = registry(), stop = vi.fn();
    const gates = Array.from({ length: DEVICE_LIFECYCLE_LIMITS.sessions }, () => devices.openSession(request, stop));
    expect(() => devices.openSession(request, stop)).toThrow("limit");
    expect(gates[0].close()).toEqual({ cleanupFailures: 0 });
    gates[0].close();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(() => gates[0].verify(proof(gates[0].context), sdp, now)).toThrow("closed");
    expect(() => devices.openSession(request, vi.fn())).not.toThrow();
  });
  it("rejects reentrant trust changes from cleanup without undoing revocation", () => {
    const devices = registry();
    devices.openSession(request, () => devices.confirmIndependentComparison(request.peerId, newPin, oldPin));
    expect(devices.revoke(request.peerId, oldPin).cleanupFailures).toBe(1);
    expect(() => devices.openSession(request, vi.fn())).toThrow("independently verified");
  });
  it("does not open replacement sessions reentrantly during trust-change cleanup", () => {
    const devices = registry();
    devices.openSession(request, () => devices.openSession(request, vi.fn()));
    expect(devices.confirmIndependentComparison(request.peerId, newPin, oldPin))
      .toEqual({ invalidatedSessions: 1, cleanupFailures: 1 });
    const next = devices.openSession(request, vi.fn());
    expect(next.verify(proof(next.context, replacement), sdp, now)).toBe(true);
  });
  it("retains used pins, prevents alias enrolment and bounds peer/history allocation", () => {
    const devices = registry();
    expect(() => devices.confirmIndependentComparison("another", oldPin, null)).toThrow("Previously");
    for (let i = 1; i < DEVICE_LIFECYCLE_LIMITS.peers; i++) {
      devices.confirmIndependentComparison(`peer-${i}`, i.toString(16).padStart(64, "0"), null);
    }
    expect(() => devices.confirmIndependentComparison("overflow", newPin, null)).toThrow("limit");
    let previous = oldPin;
    for (let i = DEVICE_LIFECYCLE_LIMITS.peers; i < DEVICE_LIFECYCLE_LIMITS.pins; i++) {
      const next = i.toString(16).padStart(64, "0");
      devices.confirmIndependentComparison(request.peerId, next, previous);
      previous = next;
    }
    expect(() => devices.confirmIndependentComparison(request.peerId, newPin, previous)).toThrow("limit");
    expect(() => devices.confirmIndependentComparison(request.peerId, oldPin, previous)).toThrow("Previously");
  });
  it("snapshots context and rejects malformed local confirmations", () => {
    const devices = registry(), input = { ...request };
    const gate = devices.openSession(input, vi.fn());
    Object.assign(input, { peerId: "swapped" });
    expect(gate.verify(proof(gate.context), sdp, now)).toBe(true);
    for (const invalid of ["", "a".repeat(129), "../server"]) {
      expect(() => devices.confirmIndependentComparison(invalid, newPin, null)).toThrow("identifier");
    }
    for (const invalid of ["admin", "", "A".repeat(64)]) {
      expect(() => devices.confirmIndependentComparison("new-peer", invalid, null)).toThrow("pin");
    }
    expect(() => devices.revoke(request.peerId, newPin)).toThrow("mismatch");
    expect(gate.assertPrivateUseAllowed(now)).toBe(true);
  });
});
