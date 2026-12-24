/**
 * OFFLINE SYNTHETIC PROTOTYPE ONLY. No transport, application imports or real keys.
 * Policy pins require independent participant comparison. The revocation-only
 * authority is distinct from the device being revoked; it cannot enrol devices.
 */
import { createPublicKey, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import { publicKeyPin } from "./private-client-trust";
import type { openSyntheticPersistentDevices } from "./private-device-persistence";

export const REVOCATION_LIMITS = Object.freeze({ bytes: 4096, pending: 16, issued: 256, ttlMs: 300_000 });
export type RevocationPolicy = Readonly<{
  subjectId: string; recipientId: string; targetDevicePin: string; authorityPin: string;
}>;
export type RevocationChallenge = Readonly<RevocationPolicy & {
  schema: 1; action: "revoke-device"; nonce: string; issuedAt: number; expiresAt: number;
}>;
type PersistentDevices = Pick<ReturnType<typeof openSyntheticPersistentDevices>, "revoke">;
const refuse = (): never => { throw new Error("Synthetic revocation notice refused"); };
function exact(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return refuse();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== fields.length ||
      fields.some(field => !Object.prototype.hasOwnProperty.call(record, field))) return refuse();
  return record;
}
function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) refuse();
}
function pin(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) refuse();
}
function time(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) refuse();
}
export function snapshotSyntheticRevocationPolicy(value: RevocationPolicy): RevocationPolicy {
  // Snapshot once; subsequent policy mutation must not change an issued challenge.
  const policy = { ...exact(value, ["subjectId", "recipientId", "targetDevicePin", "authorityPin"]) };
  identifier(policy.subjectId); identifier(policy.recipientId);
  pin(policy.targetDevicePin); pin(policy.authorityPin);
  if (policy.subjectId === policy.recipientId || policy.targetDevicePin === policy.authorityPin) return refuse();
  return Object.freeze({
    subjectId: policy.subjectId, recipientId: policy.recipientId,
    targetDevicePin: policy.targetDevicePin, authorityPin: policy.authorityPin,
  });
}
export function snapshotSyntheticRevocationChallenge(value: unknown): RevocationChallenge {
  const raw = { ...exact(value, [
    "schema", "action", "subjectId", "recipientId", "targetDevicePin", "authorityPin",
    "nonce", "issuedAt", "expiresAt",
  ]) };
  const policy = snapshotSyntheticRevocationPolicy({
    subjectId: raw.subjectId, recipientId: raw.recipientId,
    targetDevicePin: raw.targetDevicePin, authorityPin: raw.authorityPin,
  } as RevocationPolicy);
  pin(raw.nonce); time(raw.issuedAt); time(raw.expiresAt);
  if (raw.schema !== 1 || raw.action !== "revoke-device" ||
      raw.expiresAt - raw.issuedAt !== REVOCATION_LIMITS.ttlMs) return refuse();
  return Object.freeze({
    schema: 1, action: "revoke-device", ...policy,
    nonce: raw.nonce, issuedAt: raw.issuedAt, expiresAt: raw.expiresAt,
  });
}
function signedBytes(challenge: RevocationChallenge): Buffer {
  return Buffer.from(JSON.stringify([
    "wnsp-offline-revocation-notice-v1", challenge.schema, challenge.action,
    challenge.subjectId, challenge.recipientId, challenge.targetDevicePin, challenge.authorityPin,
    challenge.nonce, challenge.issuedAt, challenge.expiresAt,
  ]));
}

/** Signs only a receiver-provided revocation challenge, never a new device pin. */
export function makeSyntheticRevocationNotice(input: RevocationChallenge, privateKey: KeyObject): Uint8Array {
  try {
    const challenge = snapshotSyntheticRevocationChallenge(input);
    if (privateKey.type !== "private" || privateKey.asymmetricKeyType !== "ed25519") return refuse();
    const publicKey = createPublicKey(privateKey);
    if (publicKeyPin(publicKey) !== challenge.authorityPin) return refuse();
    return new Uint8Array(Buffer.from(JSON.stringify({
      challenge,
      publicKeyDerHex: publicKey.export({ type: "spki", format: "der" }).toString("hex"),
      signature: sign(null, signedBytes(challenge), privateKey).toString("hex"),
    })));
  } catch { return refuse(); }
}

/**
 * One receiver / peer / target-pin policy. The injected local persistence object
 * must belong to recipientId and retain its independently trusted rollback anchor.
 * Recreate this processor after a locally verified replacement/authority change;
 * an outstanding notice for an old pin cannot revoke that replacement.
 */
export function createSyntheticRevocationReceiver(input: RevocationPolicy, devices: PersistentDevices) {
  const policy = snapshotSyntheticRevocationPolicy(input);
  if (!devices || typeof devices.revoke !== "function") return refuse();
  // Capture the trusted adapter, not a later-mutated object property.
  const revoke = devices.revoke.bind(devices);
  const pending = new Map<string, RevocationChallenge>();
  const issuedNonces = new Set<string>();
  let lastTime = 0, closed = false, busy = false;
  function current(now: number) {
    if (closed || busy) return refuse();
    time(now);
    if (now < lastTime) return refuse();
    lastTime = now;
    for (const [nonce, challenge] of pending) {
      if (now >= challenge.expiresAt) pending.delete(nonce);
    }
  }
  return Object.freeze({
    issueChallenge(now: number): RevocationChallenge {
      current(now);
      if (pending.size >= REVOCATION_LIMITS.pending || issuedNonces.size >= REVOCATION_LIMITS.issued ||
          !Number.isSafeInteger(now + REVOCATION_LIMITS.ttlMs)) return refuse();
      let nonce = "";
      for (let attempt = 0; attempt < 4; attempt++) {
        const candidate = randomBytes(32).toString("hex");
        if (!issuedNonces.has(candidate)) { nonce = candidate; break; }
      }
      if (!nonce) return refuse();
      const challenge: RevocationChallenge = Object.freeze({
        schema: 1, action: "revoke-device", ...policy,
        nonce, issuedAt: now, expiresAt: now + REVOCATION_LIMITS.ttlMs,
      });
      pending.set(nonce, challenge); issuedNonces.add(nonce);
      return challenge;
    },
    accept(inputBytes: Uint8Array, now: number) {
      current(now);
      let challenge: RevocationChallenge;
      try {
        if (!(inputBytes instanceof Uint8Array) || inputBytes.length < 1 ||
            inputBytes.length > REVOCATION_LIMITS.bytes) return refuse();
        const bytes = Buffer.from(inputBytes);
        const packet = exact(JSON.parse(bytes.toString("utf8")), ["challenge", "publicKeyDerHex", "signature"]);
        challenge = snapshotSyntheticRevocationChallenge(packet.challenge);
        if (typeof packet.publicKeyDerHex !== "string" || !/^[a-f0-9]{88}$/.test(packet.publicKeyDerHex) ||
            typeof packet.signature !== "string" || !/^[a-f0-9]{128}$/.test(packet.signature)) return refuse();
        // Exact canonical wire bytes also reject duplicate keys, alternate encodings,
        // trailing data and extra fields before any trust-state mutation.
        if (!bytes.equals(Buffer.from(JSON.stringify({
          challenge, publicKeyDerHex: packet.publicKeyDerHex, signature: packet.signature,
        })))) return refuse();
        const expected = pending.get(challenge.nonce);
        if (!expected || !signedBytes(expected).equals(signedBytes(challenge)) ||
            now < challenge.issuedAt || now >= challenge.expiresAt) return refuse();
        const key = createPublicKey({
          key: Buffer.from(packet.publicKeyDerHex, "hex"), type: "spki", format: "der",
        });
        if (publicKeyPin(key) !== policy.authorityPin ||
            !verify(null, signedBytes(challenge), key, Buffer.from(packet.signature, "hex"))) return refuse();
      } catch { return refuse(); }
      // Consume before calling persistence or untrusted session cleanup. Invalid
      // signatures do not consume another participant's outstanding challenge.
      pending.delete(challenge.nonce);
      busy = true;
      try {
        // This returns only after local encrypted state AND trusted anchor readback.
        // The existing registry invalidates every session before cleanup callbacks.
        const result = revoke(policy.subjectId, policy.targetDevicePin);
        return Object.freeze({ accepted: true as const, ...result });
      } catch {
        // Never acknowledge a failed write; do not retry the consumed challenge.
        // Real persistence failures lock the underlying registry. A stale target
        // fails its pin check without revoking or closing a replacement device.
        closed = true; pending.clear();
        return refuse();
      } finally { busy = false; }
    },
    close() {
      if (busy) return refuse();
      closed = true; pending.clear();
    },
  });
}
