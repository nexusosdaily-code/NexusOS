/**
 * OFFLINE SYNTHETIC ONLY. Encrypted local outbox; no network, automatic workers,
 * participant keys, file access, database, wallet or production imports.
 */
import type { KeyObject } from "node:crypto";
import type { SyntheticStateStore, DeviceStateAnchor } from "./private-device-persistence";
import { makeSyntheticRevocationNotice, REVOCATION_LIMITS,
  type RevocationChallenge } from "./private-revocation-notices";
import {
  DELIVERY_LIMITS as L, exact, identifier, hex, time, policy, samePolicy, refused,
  nonce, hash, bytes, seal, unseal, openFrame, sealFrame, verifyAcceptance,
  type DeliveryPolicy, type SignedAcceptance,
} from "./private-revocation-delivery-protocol";

type Attempt = { id: string; startedAt: number; noticeDigest: string | null; challengeExpiresAt: number | null };
type Row = {
  id: string; policy: DeliveryPolicy; createdAt: number; expiresAt: number;
  attempts: number; sentCount: number; nextAttemptAt: number; active: Attempt | null;
  receipt: SignedAcceptance | null;
};
const sameAnchor = (a: DeviceStateAnchor | null, b: DeviceStateAnchor | null) =>
  a === null || b === null ? a === b : a.revision === b.revision && a.digest === b.digest;
function anchor(value: unknown): DeviceStateAnchor {
  const a = exact(value, ["revision", "digest"]);
  time(a.revision); hex(a.digest);
  if (a.revision < 1 || a.revision > L.revisions) return refused();
  return Object.freeze({ revision: a.revision, digest: a.digest });
}
function receiptFor(row: Row, value: unknown) {
  const receipt = verifyAcceptance(value, row.policy), body = receipt.body;
  if (!row.active?.noticeDigest || body.deliveryId !== row.id || body.attemptId !== row.active.id ||
      body.noticeDigest !== row.active.noticeDigest || body.acceptedAt < row.active.startedAt ||
      body.acceptedAt >= row.active.challengeExpiresAt! || body.acceptedAt >= row.expiresAt) return refused();
  return receipt;
}
function rowSnapshot(value: unknown, subjectId: string): Row {
  const r = exact(value, ["id", "policy", "createdAt", "expiresAt", "attempts", "sentCount",
    "nextAttemptAt", "active", "receipt"]);
  hex(r.id); time(r.createdAt); time(r.expiresAt); time(r.nextAttemptAt); time(r.attempts); time(r.sentCount);
  const p = policy(r.policy);
  if (p.subjectId !== subjectId || r.expiresAt - r.createdAt !== L.retentionMs ||
      r.attempts > L.attempts || r.sentCount > r.attempts || r.nextAttemptAt < r.createdAt) return refused();
  let active: Attempt | null = null;
  if (r.active !== null) {
    const a = exact(r.active, ["id", "startedAt", "noticeDigest", "challengeExpiresAt"]);
    hex(a.id); time(a.startedAt);
    if (a.startedAt < r.createdAt || a.startedAt >= r.expiresAt || !r.attempts) return refused();
    if (a.noticeDigest !== null) {
      hex(a.noticeDigest); time(a.challengeExpiresAt);
      if (!r.sentCount || a.challengeExpiresAt <= a.startedAt) return refused();
    } else if (a.challengeExpiresAt !== null) return refused();
    active = { id: a.id, startedAt: a.startedAt, noticeDigest: a.noticeDigest,
      challengeExpiresAt: a.challengeExpiresAt as number | null };
  } else if (r.attempts || r.sentCount) return refused();
  const row: Row = {
    id: r.id, policy: p, createdAt: r.createdAt, expiresAt: r.expiresAt, attempts: r.attempts,
    sentCount: r.sentCount, nextAttemptAt: r.nextAttemptAt, active, receipt: null,
  };
  if (r.receipt !== null) row.receipt = receiptFor(row, r.receipt);
  return row;
}

/** Checkpoint and independently retained anchor have the same trusted CAS contract as device history. */
export function openSyntheticRevocationOutbox(
  store: SyntheticStateStore, encryptionKey: Uint8Array, subjectId: string, mode: "initialize" | "restore",
) {
  identifier(subjectId);
  if (!(encryptionKey instanceof Uint8Array) || encryptionKey.length !== 32 ||
      !["initialize", "restore"].includes(mode)) return refused();
  const key = Buffer.from(encryptionKey);
  let retained: DeviceStateAnchor | null = null, rows: Row[] = [], clock = 0, closed = false, busy = false;
  const domain = (revision: number) => JSON.stringify(["wnsp-offline-revocation-outbox-v1", subjectId, revision]);
  function lock() { closed = true; key.fill(0); }
  function current(now: number) {
    if (closed || busy) return refused();
    time(now);
    if (now < clock) return refused();
    try { if (!sameAnchor(anchor(store.readAnchor()), retained)) return refused(); }
    catch { lock(); return refused(); }
    clock = now;
  }
  function save(next: Row[]) {
    if (closed || busy) return refused();
    busy = true;
    try {
      const revision = (retained?.revision ?? 0) + 1;
      if (revision > L.revisions) return refused();
      const checkpoint = seal(key, domain(revision), { clock, rows: next }, L.stateBytes);
      const nextAnchor = Object.freeze({ revision, digest: hash(checkpoint) });
      if (!sameAnchor(store.readAnchor(), retained)) return refused();
      // Reserve first: a torn checkpoint cannot silently restore an older queue.
      store.advanceAnchor(retained, nextAnchor);
      if (!sameAnchor(anchor(store.readAnchor()), nextAnchor)) return refused();
      store.writeCheckpoint(checkpoint);
      const stored = store.readCheckpoint();
      if (!stored || hash(bytes(stored, L.stateBytes)) !== nextAnchor.digest ||
          !sameAnchor(anchor(store.readAnchor()), nextAnchor)) return refused();
      retained = nextAnchor; rows = next;
    } catch { lock(); return refused(); }
    finally { busy = false; }
  }
  try {
    const checkpoint = store.readCheckpoint(), savedAnchor = store.readAnchor();
    if (mode === "initialize") {
      if (checkpoint !== null || savedAnchor !== null) return refused();
      save([]);
    } else {
      if (checkpoint === null || savedAnchor === null) return refused();
      retained = anchor(savedAnchor);
      if (hash(bytes(checkpoint, L.stateBytes)) !== retained.digest) return refused();
      const decoded = exact(unseal(key, domain(retained.revision), checkpoint, L.stateBytes), ["clock", "rows"]);
      time(decoded.clock);
      if (!Array.isArray(decoded.rows) || decoded.rows.length > L.rows) return refused();
      rows = decoded.rows.map(value => rowSnapshot(value, subjectId));
      if (new Set(rows.map(r => r.id)).size !== rows.length ||
          new Set(rows.map(r => JSON.stringify(r.policy))).size !== rows.length ||
          rows.some(r => r.createdAt > (decoded.clock as number) ||
            (r.active && r.active.startedAt > (decoded.clock as number)) ||
            (r.receipt && r.receipt.body.acceptedAt > (decoded.clock as number)))) return refused();
      clock = decoded.clock;
    }
  } catch { lock(); return refused(); }
  function get(id: string): Row {
    hex(id);
    const row = rows.find(r => r.id === id);
    if (!row) return refused();
    return row;
  }
  function pending(row: Row, now: number) {
    if (row.receipt || now >= row.expiresAt) return refused();
  }
  function replace(row: Row) { save(rows.map(r => r.id === row.id ? row : r)); }
  return Object.freeze({
    enqueue(input: DeliveryPolicy, now: number): string {
      current(now);
      const p = policy(input);
      if (p.subjectId !== subjectId || !Number.isSafeInteger(now + L.retentionMs)) return refused();
      const existing = rows.find(r => samePolicy(r.policy, p));
      if (existing) {
        if (now >= existing.expiresAt) return refused();
        return existing.id;
      }
      if (rows.length >= L.rows) return refused();
      const id = nonce();
      if (rows.some(r => r.id === id)) return refused();
      save([...rows, { id, policy: p, createdAt: now, expiresAt: now + L.retentionMs,
        attempts: 0, sentCount: 0, nextAttemptAt: now, active: null, receipt: null }]);
      return id;
    },
    beginAttempt(id: string, linkKey: Uint8Array, now: number): Uint8Array {
      current(now);
      const row = get(id); pending(row, now);
      if (now < row.nextAttemptAt || row.attempts >= L.attempts) return refused();
      const attempts = row.attempts + 1, attemptId = nonce();
      if (attemptId === row.active?.id) return refused();
      const nextAttemptAt = now + Math.min(L.baseRetryMs * 2 ** (attempts - 1), L.maxRetryMs);
      if (!Number.isSafeInteger(nextAttemptAt)) return refused();
      // Generate a valid frame first, but return it only AFTER durable queue commit.
      const frame = sealFrame(linkKey, "to-recipient", {
        kind: "request", deliveryId: id, attemptId, policy: row.policy,
        issuedAt: now, expiresAt: Math.min(row.expiresAt, now + REVOCATION_LIMITS.ttlMs),
      });
      replace({ ...row, attempts, nextAttemptAt,
        active: { id: attemptId, startedAt: now, noticeDigest: null, challengeExpiresAt: null } });
      return frame;
    },
    prepareNotice(id: string, frame: Uint8Array, linkKey: Uint8Array, authorityKey: KeyObject, now: number) {
      current(now);
      const row = get(id); pending(row, now);
      const packet = exact(openFrame(linkKey, "to-authority", frame),
        ["kind", "deliveryId", "attemptId", "challenge"]);
      if (packet.kind !== "challenge" || packet.deliveryId !== id || !row.active ||
          packet.attemptId !== row.active.id || row.active.noticeDigest) return refused();
      // The notice helper performs strict schema validation before signing.
      const challenge = packet.challenge as RevocationChallenge;
      const { receiptPin: _receiptPin, ...revocationPolicy } = row.policy;
      if (!challenge || Object.entries(revocationPolicy).some(([k, v]) =>
        challenge[k as keyof RevocationChallenge] !== v)) return refused();
      time(challenge.issuedAt); time(challenge.expiresAt);
      if (challenge.issuedAt < row.active.startedAt || challenge.issuedAt > now ||
          now >= challenge.expiresAt || challenge.expiresAt > row.expiresAt) return refused();
      const notice = makeSyntheticRevocationNotice(challenge, authorityKey);
      const output = sealFrame(linkKey, "to-recipient", {
        kind: "notice", deliveryId: id, attemptId: row.active.id,
        noticeHex: Buffer.from(notice).toString("hex"),
      });
      replace({ ...row, sentCount: row.sentCount + 1, active: { ...row.active,
        noticeDigest: hash(notice), challengeExpiresAt: challenge.expiresAt } });
      return output;
    },
    acceptReceipt(id: string, frame: Uint8Array, linkKey: Uint8Array, now: number) {
      current(now);
      const row = get(id); pending(row, now);
      const packet = exact(openFrame(linkKey, "to-authority", frame), ["kind", "receipt"]);
      if (packet.kind !== "receipt") return refused();
      const receipt = receiptFor(row, packet.receipt);
      if (receipt.body.acceptedAt > now) return refused();
      replace({ ...row, receipt });
      return Object.freeze({ accepted: true, cleanupFailures: receipt.body.cleanupFailures,
        cleanupHistoryUncertain: row.sentCount > 1 });
    },
    inspect(id: string, now: number) {
      current(now);
      const row = get(id);
      const state = now >= row.expiresAt ? "retention-ended" : row.receipt ? "accepted"
        : row.attempts >= L.attempts ? "unconfirmed-retry-limit"
        : row.active?.noticeDigest ? "awaiting-receipt" : row.active ? "awaiting-challenge" : "queued";
      return Object.freeze({
        state, attempts: row.attempts, preparedNotices: row.sentCount, nextAttemptAt: row.nextAttemptAt,
        cleanupFailures: row.receipt?.body.cleanupFailures ?? null,
        cleanupScope: "this-acceptance-only" as const,
        cleanupHistoryUncertain: row.sentCount > 1,
      });
    },
    expire(now: number) {
      current(now);
      const expired = rows.filter(r => now >= r.expiresAt);
      const accepted = expired.filter(r => r.receipt !== null).length;
      if (expired.length) save(rows.filter(r => now < r.expiresAt));
      return Object.freeze({ removed: expired.length, accepted, unconfirmed: expired.length - accepted });
    },
    close() {
      if (busy) return refused();
      lock(); rows = [];
    },
  });
}
