/** Bounded, synthetic SIGKILL measurements, separate from the clean-stop cases. */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { launchRevocationProfile } from "./private-revocation-browser-process";
import { call, callBeforeTermination, denied, quiet, reachCrashBoundary, type RevocationFixture } from "./private-revocation-browser-harness";
import { openFrame, verifyAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";

type Participant = { process: Awaited<ReturnType<typeof launchRevocationProfile>>;
  fixture: RevocationFixture; pin: string };
type Snapshot = { status: any; checkpoint: number[] };
type StorageFailure = "quota-before-write" | "write-after-first-put";
export class UnsafeAcknowledgedRevocation extends Error {
  constructor() { super("UNSAFE: acknowledged revocation lost after owned browser termination"); }
}

/**
 * Deterministic injected DOMExceptions, NOT real quota/disk exhaustion evidence.
 * Uses only the same disposable, offline profiles and verified native SIGKILL
 * lifecycle as the crash cases. A refused call never returns a wire result.
 */
export async function checkRevocationStorageFailures(options: {
  profiles: [string, string];
  fault: StorageFailure;
  open: (profile: string, role: "sender" | "recipient", mode: "initialize" | "restore") => Promise<Participant>;
  capture: (fixture: RevocationFixture) => Promise<Snapshot>;
  policy: DeliveryPolicy;
  stage: (value: string) => void;
}) {
  const { profiles, fault, open, capture, stage } = options;
  let a = await open(profiles[0], "sender", "initialize");
  let b = await open(profiles[1], "recipient", "initialize");
  const pins = [a.pin, b.pin], link = randomBytes(32);
  const policy = { ...options.policy, authorityPin: a.pin, receiptPin: b.pin };
  let crashes = 0, now = 1_800_000_200_000;
  async function kill(p: Participant, immediate = false) {
    if (!immediate) await quiet(p.fixture);
    await p.process.terminateForTest(); crashes++;
    assert.equal(p.fixture.page.isClosed(), true);
    await assert.rejects(() => p.process.stop());
  }
  async function restore(index: 0 | 1, expected: Snapshot, acknowledged = false) {
    try {
      const p = await open(profiles[index], index === 0 ? "sender" : "recipient", "restore");
      assert.equal(p.pin, pins[index], "Recovery must retain the original signing identity");
      assert.deepEqual(await capture(p.fixture), expected,
        "Aborted writes must preserve the exact encrypted checkpoint and revision");
      const probe = await call(p.fixture, "storageProbe");
      assert.equal(probe.linkExportRefused, true);
      return p;
    } catch (error) {
      if (acknowledged) throw new UnsafeAcknowledgedRevocation();
      throw error;
    }
  }
  async function failWrite(p: Participant, method: "receive" | "accept", frame: number[]) {
    await call(p.fixture, "injectStorageFailureForTest", fault);
    // One final page round-trip, including refusal/issuance evidence and I/O.
    // No probes or sleeps between this response and native termination.
    const result = await p.fixture.page.evaluate(async ({ method, frame, now }) => {
      const participant = (window as any).participant;
      const before = participant.storageEvidenceForTest();
      let returned = false, refused = false;
      try { await participant[method](frame, now); returned = true; }
      catch (error) {
        refused = error instanceof Error && error.message === "Synthetic browser revocation refused";
      }
      let closed = false;
      try { participant.status(); } catch { closed = true; }
      return { before, after: participant.storageEvidenceForTest(), returned, refused, closed,
        io: (window as any).__revocationIO };
    }, { method, frame, now });
    await kill(p, true);
    assert.equal(result.returned, false, "A storage failure must never return a receipt or acknowledgement");
    assert.equal(result.refused && result.closed, true, "Storage failure must close the participant");
    assert.deepEqual(result.after, { ...result.before,
      injected: result.before.injected + 1, aborted: result.before.aborted + 1,
      queuedWrites: result.before.queuedWrites + (fault === "write-after-first-put" ? 1 : 0),
      errorName: fault === "quota-before-write" ? "QuotaExceededError" : "UnknownError" },
    "No new receipt may be signed/issued and no sender acknowledgement may be issued");
    assert.deepEqual(result.io, { requests: 0, sockets: 0 });
    assert.ok(Object.values(p.fixture.evidence).every(count => count === 0));
  }
  async function prepare() {
    const request = await call(a.fixture, "request", now);
    const challenge = await call(b.fixture, "challenge", request, now);
    return call(a.fixture, "notice", challenge, now);
  }
  async function issueAndCrash(notice: number[], cleanupFailure: boolean) {
    const before = await capture(b.fixture);
    const issued = await callBeforeTermination(b.fixture, "receive", notice, now, cleanupFailure);
    await kill(b, true);
    const packet = openFrame(link, "to-authority", Uint8Array.from(issued.value)) as any;
    const verified = verifyAcceptance(packet.receipt, policy);
    assert.equal(verified.body.cleanupFailures, cleanupFailure ? 1 : 0);
    try {
      b = await open(profiles[1], "recipient", "restore");
      assert.equal(b.pin, pins[1]);
      const snapshot = await capture(b.fixture);
      assert.deepEqual(snapshot.status, issued.status);
      assert.notDeepEqual(snapshot.checkpoint, before.checkpoint);
    } catch { throw new UnsafeAcknowledgedRevocation(); }
    return issued.value as number[];
  }
  await call(a.fixture, "configure", policy, Array.from(link));
  await call(b.fixture, "configure", policy, Array.from(link));

  stage(`injected storage ${fault}: initial recipient revocation refuses receipt`);
  let notice = await prepare();
  const initialA = await capture(a.fixture), initialB = await capture(b.fixture);
  const initialProtocol = await call(b.fixture, "protocolStateForTest");
  await failWrite(b, "receive", notice);
  b = await restore(1, initialB);
  assert.deepEqual(await call(b.fixture, "protocolStateForTest"), initialProtocol);
  assert.equal(initialB.status.revoked, false);
  assert.deepEqual(await capture(a.fixture), initialA);
  // The old notice and original AES/link/signing keys remain usable.
  await issueAndCrash(notice, true);

  stage(`injected storage ${fault}: earlier acknowledged revocation survives failed retry`);
  now += 1000;
  notice = await prepare();
  const retryA = await capture(a.fixture), retryB = await capture(b.fixture);
  const retryProtocol = await call(b.fixture, "protocolStateForTest");
  assert.equal(retryB.status.revoked, true);
  assert.equal(retryB.status.cleanupFailures, 1);
  await failWrite(b, "receive", notice);
  await kill(a);
  a = await restore(0, retryA); b = await restore(1, retryB, true);
  assert.deepEqual(await call(b.fixture, "protocolStateForTest"), retryProtocol);
  const receipt = await issueAndCrash(notice, false);

  stage(`injected storage ${fault}: sender acceptance refuses acknowledgement`);
  const awaitingA = await capture(a.fixture), acknowledgedB = await capture(b.fixture);
  const awaitingProtocol = await call(a.fixture, "protocolStateForTest");
  await failWrite(a, "accept", receipt);
  await kill(b);
  a = await restore(0, awaitingA); b = await restore(1, acknowledgedB, true);
  assert.deepEqual(await call(a.fixture, "protocolStateForTest"), awaitingProtocol);
  assert.equal(awaitingA.status.accepted, false);

  stage(`injected storage ${fault}: recovered sender acknowledgement survives immediate termination`);
  const accepted = await callBeforeTermination(a.fixture, "accept", receipt, now);
  await kill(a, true);
  assert.equal(accepted.value, true);
  assert.equal(accepted.status.accepted, true);
  assert.equal(accepted.status.cleanupHistoryUncertain, true);
  try {
    a = await open(profiles[0], "sender", "restore");
    assert.equal(a.pin, pins[0]);
    const restored = await capture(a.fixture);
    assert.deepEqual(restored.status, accepted.status);
    assert.notDeepEqual(restored.checkpoint, awaitingA.checkpoint);
  } catch { throw new UnsafeAcknowledgedRevocation(); }
  await denied(a.fixture, "accept", receipt, now);
  await denied(a.fixture, "request", now + 1000);
  await denied(b.fixture, "receive", notice, now);
  await quiet(a.fixture); await quiet(b.fixture);
  await Promise.all([a.process.stop(), b.process.stop()]);
  return { crashes };
}

export async function checkRevocationCrashes(options: {
  profiles: [string, string, string, string];
  expiryProfiles: [string, string];
  open: (profile: string, role: "sender" | "recipient", mode: "initialize" | "restore") => Promise<Participant>;
  capture: (fixture: RevocationFixture) => Promise<Snapshot>;
  policy: DeliveryPolicy;
  stage: (value: string) => void;
}) {
  const { profiles, open, capture, stage } = options;
  let a = await open(profiles[0], "sender", "initialize");
  let b = await open(profiles[1], "recipient", "initialize");
  const pins = [a.pin, b.pin], link = randomBytes(32), bytes = Array.from(link);
  const policy = { ...options.policy, authorityPin: a.pin, receiptPin: b.pin };
  const now = 1_800_000_100_000;
  let crashes = 0;
  async function kill(p: Participant, immediate = false) {
    if (!immediate) await quiet(p.fixture);
    await p.process.terminateForTest(); crashes++;
    assert.equal(p.fixture.page.isClosed(), true);
    // SIGKILL must never satisfy the clean-stop contract.
    await assert.rejects(() => p.process.stop());
  }
  async function restore(index: 0 | 1, alreadyAcknowledged = false) {
    try {
      const p = await open(profiles[index], index === 0 ? "sender" : "recipient", "restore");
      assert.equal(p.pin, pins[index], "Restore must use the original signing key");
      return p;
    } catch (error) {
      if (alreadyAcknowledged) throw new UnsafeAcknowledgedRevocation();
      throw error;
    }
  }
  async function acknowledged(p: Participant, expected: Snapshot) {
    try {
      assert.deepEqual(await capture(p.fixture), expected);
      const status = await call(p.fixture, "status");
      assert.equal(status.role === "sender" ? status.accepted : status.revoked, true);
    } catch { throw new UnsafeAcknowledgedRevocation(); }
  }
  async function acknowledgedStatus(p: Participant, expected: any, previousCheckpoint: number[]) {
    try {
      const restored = await capture(p.fixture);
      assert.deepEqual(restored.status, expected);
      assert.notDeepEqual(restored.checkpoint, previousCheckpoint);
      assert.equal(expected.role === "sender" ? expected.accepted : expected.revoked, true);
      return restored;
    } catch { throw new UnsafeAcknowledgedRevocation(); }
  }
  await call(a.fixture, "configure", policy, bytes);
  await call(b.fixture, "configure", policy, bytes);

  stage("crash: unacknowledged request before transaction");
  const configured = await capture(a.fixture);
  await reachCrashBoundary(a.fixture, "before-commit", "request", now);
  await kill(a); a = await restore(0);
  assert.deepEqual(await capture(a.fixture), configured);

  stage("crash: committed request whose output never returned");
  await reachCrashBoundary(a.fixture, "after-commit", "request", now);
  await kill(a); a = await restore(0);
  const pending = await capture(a.fixture);
  assert.equal(pending.status.attempts, 1);
  assert.equal(pending.status.revision, configured.status.revision + 1);
  assert.equal(pending.status.accepted, false);
  assert.notDeepEqual(pending.checkpoint, configured.checkpoint);
  await denied(a.fixture, "request", now); // Its committed retry interval still applies.
  let time = now + 1000;
  let request = await call(a.fixture, "request", time);
  const nonces = new Set<string>();
  const rememberNonce = (nonce: string) => {
    assert.match(nonce, /^[a-f0-9]{64}$/);
    assert.equal(nonces.has(nonce), false, "Every independently generated challenge must use a fresh nonce");
    nonces.add(nonce);
  };
  const previousRequest = request;
  const previousChallenge = await call(b.fixture, "challenge", request, time);
  rememberNonce((openFrame(link, "to-authority", Uint8Array.from(previousChallenge)) as any).challenge.nonce);
  time += 1000;
  request = await call(a.fixture, "request", time);
  const boundaries = ["before-commit", "transaction-open", "after-commit"] as const;
  const requestPacket = openFrame(link, "to-recipient", Uint8Array.from(request)) as any;
  const seenAttempt = `${requestPacket.deliveryId}:${requestPacket.attemptId}`;
  for (const boundary of boundaries) {
    stage(`crash: recipient challenge ${boundary} without returning`);
    const before = await capture(b.fixture);
    const prior = await call(b.fixture, "protocolStateForTest");
    await reachCrashBoundary(b.fixture, boundary, "challenge", request, time);
    const candidate = await call(b.fixture, "crashCandidateForTest");
    rememberNonce(candidate.pending.challenge.nonce);
    assert.deepEqual(candidate.seen, [...prior.seen, seenAttempt]);
    assert.equal(candidate.pending.deliveryId, requestPacket.deliveryId);
    assert.equal(candidate.pending.attemptId, requestPacket.attemptId);
    assert.equal(candidate.pending.noticeDigest, null);
    assert.equal(candidate.clock, time);
    assert.equal(candidate.pending.challenge.issuedAt, time);
    assert.equal(candidate.pending.challenge.expiresAt, time + 300_000);
    await kill(b); b = await restore(1);
    const restored = await capture(b.fixture);
    if (boundary === "after-commit") {
      assert.equal(restored.status.revision, before.status.revision + 1);
      assert.notDeepEqual(restored.checkpoint, before.checkpoint);
      assert.deepEqual(restored.status, { ...before.status, revision: before.status.revision + 1 });
      assert.deepEqual(await call(b.fixture, "protocolStateForTest"), candidate,
        "Committed nonce and consumed attempt must survive even without a returned challenge");
      await denied(b.fixture, "challenge", request, time);
    } else {
      assert.deepEqual(restored, before, "Uncommitted challenge must recover the exact last checkpoint");
      assert.deepEqual(await call(b.fixture, "protocolStateForTest"), prior);
    }
    await denied(b.fixture, "challenge", previousRequest, time);
    assert.equal(restored.status.revoked, false);
    assert.equal((await call(a.fixture, "status")).accepted, false);
  }
  const burnedRequest = request;
  time += 1000;
  request = await call(a.fixture, "request", time);
  let challenge = await call(b.fixture, "challenge", request, time);
  await denied(a.fixture, "notice", previousChallenge, time);
  const freshChallenge = openFrame(link, "to-authority", Uint8Array.from(challenge)) as any;
  rememberNonce(freshChallenge.challenge.nonce);
  const committedChallenge = await call(b.fixture, "protocolStateForTest");
  assert.equal(committedChallenge.seen.includes(seenAttempt), true,
    "A later challenge must not erase the interrupted attempt's replay history");
  await denied(b.fixture, "challenge", burnedRequest, time);

  let preparedDigest: string | undefined;
  for (const boundary of boundaries) {
    stage(`crash: sender notice ${boundary} without returning`);
    const before = await capture(a.fixture);
    const prior = await call(a.fixture, "protocolStateForTest");
    await reachCrashBoundary(a.fixture, boundary, "notice", challenge, time);
    const candidate = await call(a.fixture, "crashCandidateForTest");
    assert.match(candidate.pending.noticeDigest, /^[a-f0-9]{64}$/);
    // Ed25519 signs the same canonical notice deterministically across retries.
    if (preparedDigest) assert.equal(candidate.pending.noticeDigest, preparedDigest);
    preparedDigest = candidate.pending.noticeDigest;
    assert.deepEqual(candidate.pending.challenge, freshChallenge.challenge);
    assert.equal(candidate.pending.deliveryId, prior.pending.deliveryId);
    assert.equal(candidate.pending.attemptId, prior.pending.attemptId);
    assert.equal(candidate.clock, time);
    await kill(a); a = await restore(0);
    const restored = await capture(a.fixture);
    if (boundary === "after-commit") {
      assert.deepEqual(restored.status, { ...before.status,
        prepared: before.status.prepared + 1, revision: before.status.revision + 1 });
      assert.notDeepEqual(restored.checkpoint, before.checkpoint);
      assert.deepEqual(await call(a.fixture, "protocolStateForTest"), candidate,
        "Prepared digest and bound challenge must survive an unreturned notice");
      await denied(a.fixture, "notice", challenge, time);
    } else {
      assert.deepEqual(restored, before, "Uncommitted notice must recover the exact last checkpoint");
      assert.deepEqual(await call(a.fixture, "protocolStateForTest"), prior);
    }
    assert.equal(restored.status.accepted, false);
    assert.deepEqual(await call(b.fixture, "protocolStateForTest"), committedChallenge);
  }
  const lostChallenge = challenge, lostRequest = request;
  time += 1000;
  request = await call(a.fixture, "request", time);
  await denied(a.fixture, "notice", lostChallenge, time);
  await denied(b.fixture, "challenge", lostRequest, time);
  await denied(b.fixture, "challenge", burnedRequest, time);
  challenge = await call(b.fixture, "challenge", request, time);
  rememberNonce((openFrame(link, "to-authority", Uint8Array.from(challenge)) as any).challenge.nonce);
  let notice = await call(a.fixture, "notice", challenge, time);
  const noticePacket = openFrame(link, "to-recipient", Uint8Array.from(notice)) as any;
  const noticeState = await call(a.fixture, "protocolStateForTest");
  assert.equal(noticeState.pending.noticeDigest,
    createHash("sha256").update(Buffer.from(noticePacket.noticeHex, "hex")).digest("hex"),
    "The persisted digest must bind the actual canonical notice bytes");
  assert.notEqual(noticeState.pending.noticeDigest, preparedDigest);
  stage("crash: unacknowledged receive before transaction");
  const beforeReceive = await capture(b.fixture);
  await reachCrashBoundary(b.fixture, "before-commit", "receive", notice, time, true);
  await kill(b); b = await restore(1);
  assert.deepEqual(await capture(b.fixture), beforeReceive);
  assert.equal(beforeReceive.status.revoked, false);

  stage("crash: recipient transaction has queued writes but cannot commit");
  await reachCrashBoundary(b.fixture, "transaction-open", "receive", notice, time, true);
  await kill(b); b = await restore(1);
  assert.deepEqual(await capture(b.fixture), beforeReceive,
    "An interrupted active transaction must not be acknowledged or partially restored");

  stage("crash: recipient committed but no receipt signed or returned");
  await reachCrashBoundary(b.fixture, "after-commit", "receive", notice, time, true);
  await kill(b); b = await restore(1);
  const lost = await capture(b.fixture);
  assert.equal(lost.status.revision, beforeReceive.status.revision + 1);
  assert.equal(lost.status.revoked, true);
  assert.equal(lost.status.cleanupFailures, 1);
  assert.equal((await call(a.fixture, "status")).accepted, false);
  await denied(b.fixture, "receive", notice, time);
  await denied(b.fixture, "challenge", request, time);
  const stale = { request, challenge, notice };

  stage("crash: receipt signed locally but never issued to sender");
  time += 1000;
  request = await call(a.fixture, "request", time);
  challenge = await call(b.fixture, "challenge", request, time);
  notice = await call(a.fixture, "notice", challenge, time);
  const beforeSigning = await capture(b.fixture);
  await reachCrashBoundary(b.fixture, "receipt-signed", "receive", notice, time);
  await kill(b); b = await restore(1);
  const signedButLost = await capture(b.fixture);
  assert.equal(signedButLost.status.revision, beforeSigning.status.revision + 1);
  assert.equal(signedButLost.status.revoked, true);
  assert.equal(signedButLost.status.cleanupFailures, 0);
  assert.equal((await call(a.fixture, "status")).accepted, false);
  await denied(b.fixture, "receive", notice, time);

  stage("crash: already-issued verified signed receipt must retain revocation");
  time += 1000;
  request = await call(a.fixture, "request", time);
  challenge = await call(b.fixture, "challenge", request, time);
  notice = await call(a.fixture, "notice", challenge, time);
  const awaitingA = await capture(a.fixture), beforeIssuedB = await capture(b.fixture);
  const issued = await callBeforeTermination(b.fixture, "receive", notice, time);
  // No storage probes, sleeps, Browser.close or extra page round-trips before kill.
  await kill(b, true);
  const receipt = issued.value;
  const packet = openFrame(link, "to-authority", Uint8Array.from(receipt)) as any;
  const acceptance = verifyAcceptance(packet.receipt, policy);
  assert.equal(acceptance.body.cleanupFailures, 0);
  assert.equal(acceptance.body.invalidatedSessions, 0);
  assert.equal(awaitingA.status.cleanupHistoryUncertain, true);
  assert.equal(awaitingA.status.accepted, false);
  await kill(a);
  a = await restore(0); b = await restore(1, true);
  const issuedB = await acknowledgedStatus(b, issued.status, beforeIssuedB.checkpoint);
  await assert.rejects(
    () => acknowledgedStatus(b, { ...issued.status, revoked: false }, beforeIssuedB.checkpoint),
    UnsafeAcknowledgedRevocation, "Negative control must classify acknowledged-state mismatch as unsafe");
  assert.deepEqual(await capture(a.fixture), awaitingA);
  assert.equal(verifyAcceptance(packet.receipt, policy).body.action, "revoked");
  await denied(b.fixture, "receive", notice, time);
  await denied(b.fixture, "receive", stale.notice, time);
  await denied(b.fixture, "challenge", stale.request, time);
  await denied(a.fixture, "notice", stale.challenge, time);
  const forged = [...receipt]; forged[forged.length - 2] ^= 1;
  await denied(a.fixture, "accept", forged, time);

  stage("crash: sender acceptance interrupted before transaction is not acknowledged");
  await reachCrashBoundary(a.fixture, "before-commit", "accept", receipt, time);
  await kill(a); a = await restore(0);
  assert.deepEqual(await capture(a.fixture), awaitingA);
  stage("crash: normally returned sender acknowledgement must survive");
  const accepted = await callBeforeTermination(a.fixture, "accept", receipt, time);
  await kill(a, true);
  assert.equal(accepted.value, true);
  assert.equal(accepted.status.accepted, true);
  assert.equal(accepted.status.revision, awaitingA.status.revision + 1);
  assert.equal(accepted.status.cleanupHistoryUncertain, true);
  await kill(b);
  a = await restore(0, true); b = await restore(1, true);
  await acknowledgedStatus(a, accepted.status, awaitingA.checkpoint);
  await assert.rejects(
    () => acknowledgedStatus(a, { ...accepted.status, accepted: false }, awaitingA.checkpoint),
    UnsafeAcknowledgedRevocation, "Negative control must not accept loss of sender acknowledgement");
  await acknowledged(b, issuedB);
  await denied(a.fixture, "accept", receipt, time);
  await denied(a.fixture, "request", time + 1000);

  await quiet(a.fixture); await a.process.stop();
  await quiet(b.fixture); await b.process.stop();

  stage("crash: independent sender acceptance committed before method returned");
  a = await open(profiles[2], "sender", "initialize");
  b = await open(profiles[3], "recipient", "initialize");
  const independent = { ...policy, authorityPin: a.pin, receiptPin: b.pin };
  await call(a.fixture, "configure", independent, bytes);
  await call(b.fixture, "configure", independent, bytes);
  request = await call(a.fixture, "request", now);
  challenge = await call(b.fixture, "challenge", request, now);
  notice = await call(a.fixture, "notice", challenge, now);
  const independentReceipt = await call(b.fixture, "receive", notice, now);
  verifyAcceptance((openFrame(link, "to-authority", Uint8Array.from(independentReceipt)) as any).receipt, independent);
  const beforeAccept = await capture(a.fixture), recipientCommitted = await capture(b.fixture);
  await reachCrashBoundary(a.fixture, "after-commit", "accept", independentReceipt, now);
  await Promise.all([kill(a), kill(b)]);
  a = await open(profiles[2], "sender", "restore");
  try { b = await open(profiles[3], "recipient", "restore"); }
  catch { throw new UnsafeAcknowledgedRevocation(); }
  assert.equal(a.pin, independent.authorityPin);
  if (b.pin !== independent.receiptPin) throw new UnsafeAcknowledgedRevocation();
  await acknowledged(b, recipientCommitted);
  const interruptedAcceptance = await capture(a.fixture);
  assert.equal(interruptedAcceptance.status.accepted, true);
  assert.equal(interruptedAcceptance.status.revision, beforeAccept.status.revision + 1);
  await denied(a.fixture, "accept", independentReceipt, now);
  await denied(a.fixture, "request", now + 1000);
  await denied(b.fixture, "receive", notice, now);
  await quiet(a.fixture); await quiet(b.fixture);
  await Promise.all([a.process.stop(), b.process.stop()]);

  stage("crash: independent pending expiry profiles");
  a = await open(options.expiryProfiles[0], "sender", "initialize");
  b = await open(options.expiryProfiles[1], "recipient", "initialize");
  const expiryPolicy = { ...policy, authorityPin: a.pin, receiptPin: b.pin };
  await call(a.fixture, "configure", expiryPolicy, bytes);
  await call(b.fixture, "configure", expiryPolicy, bytes);
  async function expirySnapshot(p: Participant) {
    return { ...await capture(p.fixture), committed: await call(p.fixture, "committedStateForTest"),
      protocol: await call(p.fixture, "protocolStateForTest") };
  }
  async function restoreExpiry(index: 0 | 1, alreadyAcknowledged = false) {
    try {
      const p = await open(options.expiryProfiles[index], index === 0 ? "sender" : "recipient", "restore");
      assert.equal(p.pin, index === 0 ? expiryPolicy.authorityPin : expiryPolicy.receiptPin);
      return p;
    } catch (error) {
      if (alreadyAcknowledged) throw new UnsafeAcknowledgedRevocation();
      throw error;
    }
  }
  // Logical operation times model downtime without sleeps or changing the host clock.
  // First restore an unprepared sender attempt and recipient challenge; then
  // restore a prepared sender notice and its matching recipient challenge.
  time = now;
  let lastExpiredNotice: number[] | null = null;
  for (const prepared of [false, true]) {
    stage(`crash: expired ${prepared ? "prepared notice" : "pending challenge"} restore`);
    request = await call(a.fixture, "request", time);
    const expiredRequest = openFrame(link, "to-recipient", Uint8Array.from(request)) as any;
    challenge = await call(b.fixture, "challenge", request, time);
    const expiredChallenge = openFrame(link, "to-authority", Uint8Array.from(challenge)) as any;
    rememberNonce(expiredChallenge.challenge.nonce);
    const expiresAt = expiredChallenge.challenge.expiresAt;
    assert.equal(expiresAt, time + 300_000);
    const expiredNotice = prepared ? await call(a.fixture, "notice", challenge, time) : null;
    lastExpiredNotice = expiredNotice;
    const beforeA = await expirySnapshot(a), beforeB = await expirySnapshot(b);
    assert.equal(beforeA.status.accepted || beforeB.status.revoked, false);
    assert.equal(beforeA.committed.pending.noticeDigest !== null, prepared);
    assert.deepEqual(beforeB.committed.pending.challenge, expiredChallenge.challenge);
    assert.equal(beforeB.committed.seen.includes(
      `${expiredRequest.deliveryId}:${expiredRequest.attemptId}`), true);
    await Promise.all([kill(a), kill(b)]);
    a = await restoreExpiry(0);
    b = await restoreExpiry(1);
    assert.deepEqual(await expirySnapshot(a), beforeA);
    assert.deepEqual(await expirySnapshot(b), beforeB);
    for (const staleTime of [expiresAt, expiresAt + 1]) {
      stage(`crash: ${prepared ? "notice" : "challenge"} refused at expiry + ${staleTime - expiresAt}`);
      await denied(a.fixture, "notice", challenge, staleTime);
      await denied(b.fixture, "challenge", request, staleTime);
      if (expiredNotice) await denied(b.fixture, "receive", expiredNotice, staleTime);
      assert.deepEqual(await expirySnapshot(a), beforeA,
        "Expired input must not rewrite the sender's commit, clock or pending state");
      assert.deepEqual(await expirySnapshot(b), beforeB,
        "Expired input must not rewrite the recipient's commit, clock or replay history");
    }
    time = expiresAt + 1000;
  }

  stage("crash: expired pending state recovers only through a fresh attempt and challenge");
  const expired = { request, challenge };
  const priorA = await expirySnapshot(a), priorB = await expirySnapshot(b);
  request = await call(a.fixture, "request", time);
  const fresh = openFrame(link, "to-recipient", Uint8Array.from(request)) as any;
  const old = openFrame(link, "to-recipient", Uint8Array.from(expired.request)) as any;
  assert.equal(fresh.deliveryId, old.deliveryId);
  assert.notEqual(fresh.attemptId, old.attemptId);
  assert.equal(fresh.issuedAt, time);
  assert.equal(fresh.expiresAt, time + 300_000);
  await denied(a.fixture, "notice", expired.challenge, time);
  await denied(b.fixture, "challenge", expired.request, time);
  challenge = await call(b.fixture, "challenge", request, time);
  const renewed = openFrame(link, "to-authority", Uint8Array.from(challenge)) as any;
  rememberNonce(renewed.challenge.nonce);
  assert.equal(renewed.attemptId, fresh.attemptId);
  assert.equal(renewed.challenge.issuedAt, time);
  assert.equal(renewed.challenge.expiresAt, time + 300_000);
  const renewedB = await expirySnapshot(b);
  assert.deepEqual(renewedB.committed.seen, [...priorB.committed.seen,
    `${fresh.deliveryId}:${fresh.attemptId}`]);
  notice = await call(a.fixture, "notice", challenge, time);
  const renewedA = await expirySnapshot(a);
  assert.equal(renewedA.status.attempts, priorA.status.attempts + 1);
  assert.equal(renewedA.status.prepared, priorA.status.prepared + 1);
  assert.notEqual(renewedA.committed.pending.noticeDigest, priorA.committed.pending.noticeDigest);
  assert.ok(lastExpiredNotice);
  await denied(b.fixture, "receive", lastExpiredNotice, time);
  assert.deepEqual(await expirySnapshot(b), renewedB,
    "A stale notice must not consume the genuinely fresh pending challenge");
  const received = await callBeforeTermination(b.fixture, "receive", notice, time);
  await kill(b, true);
  const renewedReceipt = received.value;
  const verified = verifyAcceptance(
    (openFrame(link, "to-authority", Uint8Array.from(renewedReceipt)) as any).receipt, expiryPolicy);
  assert.equal(verified.body.attemptId, fresh.attemptId);
  assert.equal(verified.body.noticeDigest, renewedA.committed.pending.noticeDigest);
  assert.equal(verified.body.invalidatedSessions, 1);
  assert.equal(verified.body.cleanupFailures, 0);
  assert.equal(verified.body.acceptedAt, time);
  b = await restoreExpiry(1, true);
  await acknowledgedStatus(b, received.status, renewedB.checkpoint);
  const acceptedFresh = await callBeforeTermination(a.fixture, "accept", renewedReceipt, time);
  await kill(a, true);
  assert.equal(acceptedFresh.value, true);
  a = await restoreExpiry(0, true);
  await acknowledgedStatus(a, acceptedFresh.status, renewedA.checkpoint);
  await denied(a.fixture, "accept", renewedReceipt, time);
  await denied(b.fixture, "receive", notice, time);
  await quiet(a.fixture); await quiet(b.fixture);
  await Promise.all([a.process.stop(), b.process.stop()]);
  return { crashes };
}
