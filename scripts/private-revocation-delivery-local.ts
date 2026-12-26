/**
 * OFFLINE SYNTHETIC LOCAL-ARRAY CANDIDATE ONLY. No application imports, I/O or transport.
 * Separate from private-revocation-delivery.ts's encrypted-frame/outbox model:
 * their policies, receipts and queue lifetimes are intentionally not interchangeable.
 * All keys are caller-supplied disposable fixtures. No authority provisioning,
 * enrolment, recovery, replacement or participant-key custody is implemented.
 */
import { createHash, createPublicKey, randomBytes, sign, verify, type KeyObject } from "node:crypto";
import { publicKeyPin } from "./private-client-trust";
import { DEVICE_STATE_LIMITS, type openSyntheticPersistentDevices } from "./private-device-persistence";
import { DEVICE_LIFECYCLE_LIMITS } from "./private-device-lifecycle";
import {
  createSyntheticRevocationReceiver, makeSyntheticRevocationNotice,
  snapshotSyntheticRevocationPolicy, snapshotSyntheticRevocationChallenge,
  REVOCATION_LIMITS, type RevocationPolicy, type RevocationChallenge,
} from "./private-revocation-notices";

export const DELIVERY_LIMITS = Object.freeze({
  entries: 16, retentionMs: 86_400_000, attempts: 8, retryMs: 1_000,
  receiptBytes: 4096, connections: 256,
});
type Devices = Pick<ReturnType<typeof openSyntheticPersistentDevices>, "revoke" | "readRevocationEvidence">;
type Outcome = Readonly<{
  invalidatedSessions: number | null; cleanupFailures: number | null;
  cleanupStatus: "reported" | "unknown-prior-acceptance";
}>;
type Receipt = Readonly<{
  schema: 1; action: "durably-revoked"; policy: RevocationPolicy;
  noticeDigest: string; recipientKeyPin: string; acceptedAt: number;
  revision: number; checkpointDigest: string; outcome: Outcome;
}>;
const refuse = (): never => { throw new Error("Synthetic revocation delivery refused"); };
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function time(now: number) {
  if (!Number.isSafeInteger(now) || now < 0) refuse();
}
function pin(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) refuse();
}
function exact(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return refuse();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== fields.length ||
      fields.some(field => !Object.prototype.hasOwnProperty.call(record, field))) return refuse();
  return record;
}
const samePolicy = (a: RevocationPolicy, b: RevocationPolicy) => JSON.stringify(a) === JSON.stringify(b);
function receiptKey(key: KeyObject, policy: RevocationPolicy) {
  if (key.type !== "private" || key.asymmetricKeyType !== "ed25519") return refuse();
  const publicKey = createPublicKey(key), keyPin = publicKeyPin(publicKey);
  // Receipt signing proves acceptance at this recipient, never revocation authority.
  if (keyPin === policy.authorityPin || keyPin === policy.targetDevicePin) return refuse();
  return { publicKey, keyPin };
}
function receiptBytes(receipt: Receipt) {
  return Buffer.from(JSON.stringify(["wnsp-offline-revocation-receipt-v1", receipt]));
}
function signedReceipt(receipt: Receipt, key: KeyObject): Uint8Array {
  return new Uint8Array(Buffer.from(JSON.stringify({
    receipt,
    publicKeyDerHex: createPublicKey(key).export({ type: "spki", format: "der" }).toString("hex"),
    signature: sign(null, receiptBytes(receipt), key).toString("hex"),
  })));
}
function parseReceipt(bytes: Uint8Array): Receipt {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > DELIVERY_LIMITS.receiptBytes) return refuse();
  const packet = exact(JSON.parse(Buffer.from(bytes).toString("utf8")), ["receipt", "publicKeyDerHex", "signature"]);
  const raw = exact(packet.receipt, [
    "schema", "action", "policy", "noticeDigest", "recipientKeyPin", "acceptedAt",
    "revision", "checkpointDigest", "outcome",
  ]);
  const policy = snapshotSyntheticRevocationPolicy(raw.policy as RevocationPolicy);
  pin(raw.noticeDigest); pin(raw.recipientKeyPin); pin(raw.checkpointDigest);
  time(raw.acceptedAt as number);
  if (raw.schema !== 1 || raw.action !== "durably-revoked" ||
      !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
      (raw.revision as number) > DEVICE_STATE_LIMITS.events + 1) return refuse();
  const outcome = exact(raw.outcome, ["invalidatedSessions", "cleanupFailures", "cleanupStatus"]);
  if (outcome.cleanupStatus === "reported") {
    for (const field of ["invalidatedSessions", "cleanupFailures"]) {
      if (!Number.isSafeInteger(outcome[field]) || (outcome[field] as number) < 0 ||
          (outcome[field] as number) > DEVICE_LIFECYCLE_LIMITS.sessions) return refuse();
    }
    if ((outcome.cleanupFailures as number) > (outcome.invalidatedSessions as number)) return refuse();
  } else if (outcome.cleanupStatus !== "unknown-prior-acceptance" ||
      outcome.invalidatedSessions !== null || outcome.cleanupFailures !== null) return refuse();
  const receipt: Receipt = Object.freeze({
    schema: 1, action: "durably-revoked", policy, noticeDigest: raw.noticeDigest,
    recipientKeyPin: raw.recipientKeyPin, acceptedAt: raw.acceptedAt as number,
    revision: raw.revision as number, checkpointDigest: raw.checkpointDigest,
    outcome: Object.freeze({ ...outcome }) as Outcome,
  });
  if (typeof packet.publicKeyDerHex !== "string" || !/^[a-f0-9]{88}$/.test(packet.publicKeyDerHex) ||
      typeof packet.signature !== "string" || !/^[a-f0-9]{128}$/.test(packet.signature) ||
      !Buffer.from(bytes).equals(Buffer.from(JSON.stringify({
        receipt, publicKeyDerHex: packet.publicKeyDerHex, signature: packet.signature,
      })))) return refuse();
  const key = createPublicKey({ key: Buffer.from(packet.publicKeyDerHex, "hex"), type: "spki", format: "der" });
  if (key.asymmetricKeyType !== "ed25519" || publicKeyPin(key) !== receipt.recipientKeyPin ||
      !verify(null, receiptBytes(receipt), key, Buffer.from(packet.signature, "hex"))) return refuse();
  return receipt;
}

/** A recipient-local fixture, with a separately independently pinned receipt key.
 * Disconnect invalidates every old challenge/cache. Reconnect never restores trust.
 */
export function createSyntheticDeliveryRecipient(input: RevocationPolicy, devices: Devices, key: KeyObject) {
  const policy = snapshotSyntheticRevocationPolicy(input);
  const { keyPin } = receiptKey(key, policy);
  const readEvidence = devices.readRevocationEvidence.bind(devices), revoke = devices.revoke.bind(devices);
  let processor: ReturnType<typeof createSyntheticRevocationReceiver> | undefined;
  let cached: { digest: string; bytes: Uint8Array } | undefined;
  let outcome: Outcome | undefined, connections = 0, lastTime = 0, busy = false;
  let lastFailure: "notice-or-persistence-refused" | "post-acceptance-evidence-or-receipt-failed" | null = null;
  function clock(now: number) {
    time(now);
    if (busy || now < lastTime) return refuse();
    lastTime = now;
  }
  function disconnect() {
    if (busy) return refuse();
    processor?.close(); processor = undefined; cached = undefined;
  }
  return Object.freeze({
    recipientKeyPin: keyPin,
    reconnect(now: number): RevocationChallenge {
      clock(now); disconnect();
      if (connections >= DELIVERY_LIMITS.connections) return refuse();
      connections++; lastFailure = null;
      processor = createSyntheticRevocationReceiver(policy, {
        revoke(peer, target) {
          const prior = readEvidence(peer, target);
          if (prior) {
            outcome ??= Object.freeze({
              invalidatedSessions: null, cleanupFailures: null, cleanupStatus: "unknown-prior-acceptance",
            });
            // Internal adapter only: the signed receipt uses unknown, never these zeroes.
            return { invalidatedSessions: 0, cleanupFailures: 0 };
          }
          const result = revoke(peer, target);
          outcome = Object.freeze({ ...result, cleanupStatus: "reported" });
          return result;
        },
      });
      return processor.issueChallenge(now);
    },
    disconnect,
    receive(bytes: Uint8Array, now: number): Uint8Array {
      clock(now);
      if (!processor || !(bytes instanceof Uint8Array) || bytes.length < 1 ||
          bytes.length > REVOCATION_LIMITS.bytes) return refuse();
      const digest = hash(bytes);
      if (cached?.digest === digest) return cached.bytes.slice();
      busy = true;
      let accepted = false;
      try {
        processor.accept(bytes, now);
        accepted = true;
        const evidence = readEvidence(policy.subjectId, policy.targetDevicePin);
        if (!evidence || !outcome) return refuse();
        const receipt = signedReceipt({
          schema: 1, action: "durably-revoked", policy, noticeDigest: digest,
          recipientKeyPin: keyPin, acceptedAt: now, revision: evidence.revision,
          checkpointDigest: evidence.digest, outcome,
        }, key);
        cached = { digest, bytes: receipt.slice() };
        return receipt;
      } catch {
        // Persistence/anchor/readback or receipt generation failure is explicit.
        // Do not return success; a fresh reconnect is needed to establish evidence.
        processor.close(); processor = undefined; cached = undefined;
        lastFailure = accepted ? "post-acceptance-evidence-or-receipt-failed" : "notice-or-persistence-refused";
        return refuse();
      } finally { busy = false; }
    },
    status() {
      return Object.freeze({ connected: processor !== undefined, lastFailure, outcome: outcome ?? null });
    },
  });
}

type Phase = "queued" | "prepared" | "transmitted-unconfirmed" | "disconnected-unconfirmed" |
  "durably-accepted" | "expired-unconfirmed" | "exhausted-unconfirmed";
type Entry = {
  policy?: RevocationPolicy; recipientKeyPin: string; expiresAt: number; attempts: number;
  phase: Phase; nextAttemptAt: number; attempt?: { digest: string; challenge: RevocationChallenge };
  receipt?: Receipt; verifiedReceiptDigest?: string;
};
const terminal = (entry: Entry) => ["durably-accepted", "expired-unconfirmed", "exhausted-unconfirmed"].includes(entry.phase);

/** Volatile bounded intent queue, NOT a durable outgoing queue or real transport.
 * No keys are retained. Only one bounded attempt digest is retained per entry.
 * Status contains no participant identifiers/pins, wire bytes or callback errors.
 */
export function createSyntheticRevocationDeliveryQueue() {
  const entries = new Map<string, Entry>();
  let lastTime = 0;
  function current(now: number) {
    time(now);
    if (now < lastTime) return refuse();
    lastTime = now;
    for (const entry of entries.values()) {
      if (now >= entry.expiresAt) {
        if (!terminal(entry)) entry.phase = "expired-unconfirmed";
        entry.attempt = undefined; entry.policy = undefined;
        entry.recipientKeyPin = ""; entry.receipt = undefined; entry.verifiedReceiptDigest = undefined;
      }
    }
  }
  function get(id: string) {
    const entry = entries.get(id);
    if (!entry) return refuse();
    return entry;
  }
  return Object.freeze({
    enqueue(input: RevocationPolicy, recipientKeyPin: string, now: number): string {
      current(now);
      const policy = snapshotSyntheticRevocationPolicy(input);
      pin(recipientKeyPin);
      if (recipientKeyPin === policy.authorityPin || recipientKeyPin === policy.targetDevicePin ||
          entries.size >= DELIVERY_LIMITS.entries ||
          !Number.isSafeInteger(now + DELIVERY_LIMITS.retentionMs)) return refuse();
      // Coalesce only identical local intent with the same independently pinned recipient.
      for (const [id, entry] of entries) {
        if (!terminal(entry) && entry.policy && samePolicy(entry.policy, policy) &&
            entry.recipientKeyPin === recipientKeyPin) return id;
      }
      const id = randomBytes(32).toString("hex");
      if (entries.has(id)) return refuse();
      entries.set(id, {
        policy, recipientKeyPin, expiresAt: now + DELIVERY_LIMITS.retentionMs,
        attempts: 0, phase: "queued", nextAttemptAt: now,
      });
      return id;
    },
    prepare(id: string, input: RevocationChallenge, authorityKey: KeyObject, now: number): Uint8Array {
      current(now);
      const entry = get(id), challenge = snapshotSyntheticRevocationChallenge(input);
      if (terminal(entry) || !entry.policy || now < entry.nextAttemptAt ||
          !samePolicy(entry.policy, challengePolicy(challenge)) ||
          now < challenge.issuedAt || now >= challenge.expiresAt ||
          entry.attempt?.challenge.nonce === challenge.nonce) return refuse();
      if (entry.attempts >= DELIVERY_LIMITS.attempts) {
        entry.phase = "exhausted-unconfirmed"; entry.attempt = undefined;
        return refuse();
      }
      const bytes = makeSyntheticRevocationNotice(challenge, authorityKey);
      entry.attempts++; entry.attempt = { digest: hash(bytes), challenge };
      entry.nextAttemptAt = now + DELIVERY_LIMITS.retryMs; entry.phase = "prepared";
      return bytes;
    },
    transmitted(id: string, now: number) {
      current(now);
      const entry = get(id);
      if (entry.phase !== "prepared") return refuse();
      entry.phase = "transmitted-unconfirmed";
    },
    disconnect(id: string, now: number) {
      current(now);
      const entry = get(id);
      if (terminal(entry)) return refuse();
      // Retain the last digest so an already accepted, delayed receipt can arrive.
      entry.phase = "disconnected-unconfirmed";
    },
    acceptReceipt(id: string, bytes: Uint8Array, now: number) {
      current(now);
      const entry = get(id);
      if (now >= entry.expiresAt || entry.phase === "expired-unconfirmed" ||
          entry.phase === "exhausted-unconfirmed") return refuse();
      try {
        const receipt = parseReceipt(bytes), attempt = entry.attempt;
        if (!attempt || !entry.policy || !samePolicy(receipt.policy, entry.policy) ||
            receipt.recipientKeyPin !== entry.recipientKeyPin || receipt.noticeDigest !== attempt.digest ||
            receipt.acceptedAt < attempt.challenge.issuedAt || receipt.acceptedAt >= attempt.challenge.expiresAt ||
            receipt.acceptedAt > now) return refuse();
        if (entry.phase === "durably-accepted" && entry.verifiedReceiptDigest !== hash(bytes)) return refuse();
        entry.phase = "durably-accepted"; entry.receipt = receipt; entry.verifiedReceiptDigest = hash(bytes);
      } catch { return refuse(); }
    },
    status(id: string, now: number) {
      current(now);
      const entry = get(id);
      return Object.freeze({
        phase: entry.phase, attempts: entry.attempts, expiresAt: entry.expiresAt,
        durableRemoteAcceptance: entry.phase === "durably-accepted",
        evidenceExpired: now >= entry.expiresAt,
        outcome: entry.receipt?.outcome ?? null,
      });
    },
    forget(id: string, now: number) {
      current(now);
      const entry = get(id);
      if (!terminal(entry)) return refuse();
      entries.delete(id);
    },
  });
}
function challengePolicy(challenge: RevocationChallenge) {
  return snapshotSyntheticRevocationPolicy({
    subjectId: challenge.subjectId, recipientId: challenge.recipientId,
    targetDevicePin: challenge.targetDevicePin, authorityPin: challenge.authorityPin,
  });
}
