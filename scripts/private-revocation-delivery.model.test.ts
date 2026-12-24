/** OFFLINE ONLY: disposable keys, in-memory stores, no application/network imports. */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { publicKeyPin, makePeerProof } from "./private-client-trust";
import { openSyntheticPersistentDevices, DEVICE_STATE_LIMITS,
  type SyntheticStateStore, type DeviceStateAnchor } from "./private-device-persistence";
import { openSyntheticRevocationOutbox } from "./private-revocation-outbox";
import { createSyntheticDeliveryRecipient } from "./private-revocation-delivery";
import { REVOCATION_LIMITS as R } from "./private-revocation-notices";
import { DELIVERY_LIMITS as L, openFrame, sealFrame, unseal, hash, verifyAcceptance,
  type DeliveryPolicy, type SignedAcceptance } from "./private-revocation-delivery-protocol";
import { checkSequence, commands, invariant as ok, minimalFailure, ModelViolation,
  type Command } from "./fixtures/private-revocation-sequence";

// Random cryptographic bytes are opaque to the model. The operation schedule,
// selection, time and failure decisions are seeded and replayable independently
// of those bytes. These keys have no relationship to participant/application keys.
const device = generateKeyPairSync("ed25519"), authority = generateKeyPairSync("ed25519");
const receiptKey = generateKeyPairSync("ed25519"), replacement = generateKeyPairSync("ed25519");
const policy: DeliveryPolicy = {
  subjectId: "model-sender", recipientId: "model-recipient",
  targetDevicePin: publicKeyPin(device.publicKey), authorityPin: publicKeyPin(authority.publicKey),
  receiptPin: publicKeyPin(receiptKey.publicKey),
};
const request = { purpose: "private-call", role: "offer", peerId: policy.subjectId,
  verifierId: policy.recipientId, sessionId: "model-session" } as const;
const sdp = `v=0\r\na=fingerprint:sha-256 ${Array(32).fill("AB").join(":")}\r\n`;
const start = 1_800_000_000_000;
type Fault = "none" | "anchor" | "write" | "readback";
function memory() {
  let checkpoint: Uint8Array | null = null, anchor: DeviceStateAnchor | null = null;
  let fault: Fault = "none", wrote = false;
  const store: SyntheticStateStore = {
    readAnchor: () => anchor && { ...anchor },
    readCheckpoint: () => {
      if (fault === "readback" && wrote) throw new Error("fixture readback");
      return checkpoint?.slice() ?? null;
    },
    advanceAnchor: (old, next) => {
      if (fault === "anchor") throw new Error("fixture anchor");
      if (JSON.stringify(old) !== JSON.stringify(anchor)) throw new Error("fixture CAS");
      anchor = { ...next };
    },
    writeCheckpoint: bytes => {
      if (fault === "write") throw new Error("fixture write");
      checkpoint = bytes.slice(); wrote = true;
    },
  };
  return {
    store, arm(value: Fault) { fault = value; wrote = false; },
    clear() { fault = "none"; },
    snapshot: () => ({ checkpoint, anchor }),
  };
}
/** Catch only the SUT call; model assertions must never be treated as refusals. */
function call<T>(fn: () => T): { success: true; value: T } | { success: false } {
  try { return { success: true, value: fn() }; } catch { return { success: false }; }
}
function must<T>(rule: string, result: ReturnType<typeof call<T>>): T {
  ok(rule, result.success);
  return result.value;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Attempt = { id: string; at: number; digest: string | null; expires: number | null };
type Packet = { frame: Uint8Array; attempt: string; expires: number; generation: number;
  consumed: boolean; digest?: string };
type ReceiptPacket = { frame: Uint8Array; signed: SignedAcceptance };
const operations = [
  "begin", "challenge", "prepare", "notice", "receipt", "drop", "disconnect", "reconnect",
  "sender-loss", "sender-restore", "recipient-restore", "advance", "retry-clock", "expiry",
  "expire", "enqueue", "replace", "revive", "bad-receipt",
  "sender-anchor", "sender-write", "sender-readback",
  "recipient-anchor", "recipient-write", "recipient-readback",
] as const;

function runDelivery(trace: readonly Command[], coverage?: Set<string>) {
  const out = memory(), local = memory();
  const outKey = randomBytes(32), localKey = randomBytes(32), link = randomBytes(32);
  let box = openSyntheticRevocationOutbox(out.store, outKey, policy.subjectId, "initialize");
  let devices = openSyntheticPersistentDevices(local.store, localKey, policy.recipientId, "initialize");
  devices.confirmIndependentComparison(policy.subjectId, policy.targetDevicePin, null);
  let endpoint = createSyntheticDeliveryRecipient(policy, devices, receiptKey.privateKey);
  let at = start, connected = true, senderOnline = true, senderLocked = false;
  let recipientLocked = false, outTorn = false, localTorn = false, generation = 0;
  let trust: "original" | "revoked" | "replacement" = "original";
  let id: string | null = box.enqueue(policy, at), created = at;
  let attempts = 0, sent = 0, nextAt = at, active: Attempt | null = null;
  let accepted: SignedAcceptance | null = null, senderFault: Fault = "none", recipientFault: Fault = "none";
  const requests: Packet[] = [], challenges: Packet[] = [], notices: Packet[] = [], receipts: ReceiptPacket[] = [];
  const pending = new Map<string, Packet>();
  let issued = 0, receiverClosed = false;
  // One deliberately failing live cleanup. Restores create no live sessions.
  let liveCleanup = true;
  const session = devices.openSession(request, () => { throw new Error("fixture cleanup"); });
  session.verify(makePeerProof(session.context, sdp, at + 60_000, device.privateKey), sdp, at);
  const select = <T>(items: T[], pick: number) => items.length ? items[pick % items.length] : undefined;
  function writable() { return senderOnline && !senderLocked; }
  function eligible() { return id !== null && accepted === null && at < created + L.retentionMs; }
  function sweep() {
    for (const [key, packet] of pending) if (at >= packet.expires) pending.delete(key);
  }
  function check() {
    const saved = out.snapshot();
    ok("bounded encrypted outbox bytes", saved.checkpoint && saved.checkpoint.length <= L.stateBytes);
    ok("bounded device bytes", local.snapshot().checkpoint!.length <= DEVICE_STATE_LIMITS.bytes);
    if (!outTorn) {
      const decoded = unseal(outKey,
        JSON.stringify(["wnsp-offline-revocation-outbox-v1", policy.subjectId, saved.anchor!.revision]),
        saved.checkpoint!, L.stateBytes) as { rows: Array<{
          id: string; active: Attempt | null; receipt: SignedAcceptance | null; attempts: number; sentCount: number;
        }> };
      ok("bounded retained rows", decoded.rows.length === (id === null ? 0 : 1));
      if (id !== null) {
        const row = decoded.rows[0];
        ok("exact retained attempt", row.id === id && row.active?.id === active?.id);
        ok("bounded retries and notice retention", row.attempts === attempts && attempts <= L.attempts &&
          row.sentCount === sent && sent <= attempts);
        // The reference ledger is populated only by delivered, independently
        // verified receipts bound to the model's exact retained attempt.
        ok("no durableRemoteAcceptance without exact valid receipt", equal(row.receipt, accepted));
        if (row.receipt) {
          const verified = verifyAcceptance(row.receipt, policy);
          ok("receipt survives independent verification", equal(verified, accepted));
          ok("receipt digest binds retained notice", verified.body.attemptId === active?.id &&
            verified.body.noticeDigest === active.digest);
        }
      }
    }
    if (writable() && id !== null) {
      const status = must("inspect remains available", call(() => box.inspect(id!, at)));
      const state = at >= created + L.retentionMs ? "retention-ended" : accepted ? "accepted" :
        attempts >= L.attempts ? "unconfirmed-retry-limit" : active?.digest ? "awaiting-receipt" :
          active ? "awaiting-challenge" : "queued";
      ok("status matches reference model", status.state === state);
      ok("no fabricated cleanup success after restart", status.cleanupFailures === (accepted?.body.cleanupFailures ?? null) &&
        status.cleanupScope === "this-acceptance-only" && status.cleanupHistoryUncertain === (sent > 1));
    }
    if (!recipientLocked) {
      const probe = call(() => devices.openSession(request, () => {}));
      ok("revoked device cannot revive; replacement stays trusted", probe.success === (trust !== "revoked"));
      if (probe.success) {
        const key = trust === "replacement" ? replacement.privateKey : device.privateKey;
        const verified = call(() => probe.value.verify(
          makePeerProof(probe.value.context, sdp, at + 60_000, key), sdp, at));
        ok("exact independently compared device remains usable", verified.success);
        ok("private use gate agrees", call(() => probe.value.assertPrivateUseAllowed(at)).success);
        probe.value.close();
      }
    }
  }
  try {
    for (const command of trace) {
      const { op, pick } = command;
      coverage?.add(op);
      sweep();
      if (op.startsWith("sender-") && ["anchor", "write", "readback"].includes(op.slice(7))) {
        senderFault = op.slice(7) as Fault;
      } else if (op.startsWith("recipient-") && ["anchor", "write", "readback"].includes(op.slice(10))) {
        recipientFault = op.slice(10) as Fault;
      } else switch (op) {
        case "disconnect": connected = false; break;
        case "reconnect": connected = true; break;
        case "advance": at += [0, 1, 999, 1000, R.ttlMs - 1, R.ttlMs, R.ttlMs + 1][pick % 7]; break;
        case "retry-clock": at = Math.max(at, nextAt); break;
        case "expiry": at = Math.max(at, created + L.retentionMs + (pick % 2)); break;
        case "sender-loss": box.close(); senderOnline = false; break;
        case "sender-restore": {
          box.close();
          const restored = call(() => openSyntheticRevocationOutbox(out.store, outKey, policy.subjectId, "restore"));
          ok("torn sender cannot restore", restored.success === !outTorn);
          if (restored.success) { box = restored.value; senderOnline = true; senderLocked = false; }
          else senderOnline = false;
          break;
        }
        case "recipient-restore": {
          endpoint.close(); devices.close(); liveCleanup = false;
          receiverClosed = true;
          const restored = call(() => openSyntheticPersistentDevices(local.store, localKey, policy.recipientId, "restore"));
          ok("torn recipient cannot restore", restored.success === !localTorn);
          if (restored.success) {
            devices = restored.value; recipientLocked = false;
            endpoint = createSyntheticDeliveryRecipient(policy, devices, receiptKey.privateKey);
            generation++; pending.clear(); issued = 0; receiverClosed = false;
          } else recipientLocked = true;
          break;
        }
        case "begin": {
          const allowed = writable() && eligible() && attempts < L.attempts && at >= nextAt;
          const result = call(() => box.beginAttempt(id ?? "00".repeat(32), link, at));
          ok("begin eligibility", result.success === allowed);
          if (result.success) {
            const packet = openFrame(link, "to-recipient", result.value) as {
              attemptId: string; expiresAt: number;
            };
            attempts++; active = { id: packet.attemptId, at, digest: null, expires: null };
            nextAt = at + Math.min(L.baseRetryMs * 2 ** (attempts - 1), L.maxRetryMs);
            requests.push({ frame: result.value, attempt: active.id, expires: packet.expiresAt,
              generation, consumed: false });
            coverage?.add("began");
          }
          break;
        }
        case "challenge": {
          const packet = select(requests, pick);
          if (!connected || !packet) break;
          const key = packet.attempt;
          const existing = pending.get(key);
          const seen = challenges.some(p => p.attempt === key && p.generation === generation);
          const allowed = !receiverClosed && at < packet.expires &&
            (!!existing || (!seen && pending.size < R.pending && issued < R.issued));
          const result = call(() => endpoint.challenge(packet.frame, link, at));
          ok("challenge replay and capacity", result.success === allowed);
          if (result.success) {
            if (!existing) {
              const value = { ...packet, frame: result.value, expires: at + R.ttlMs, generation };
              pending.set(key, value); challenges.push(value); issued++;
            }
            coverage?.add("challenged");
          }
          break;
        }
        case "prepare": {
          const packet = select(challenges, pick);
          if (!connected || !packet) break;
          const allowed = writable() && eligible() && active?.id === packet.attempt && !active.digest &&
            at < packet.expires;
          const result = call(() => box.prepareNotice(id!, packet.frame, link, authority.privateKey, at));
          ok("prepared notice binds retained attempt", result.success === !!allowed);
          if (result.success) {
            const value = openFrame(link, "to-recipient", result.value) as { noticeHex: string };
            const digest = hash(Buffer.from(value.noticeHex, "hex"));
            active!.digest = digest; active!.expires = packet.expires; sent++;
            notices.push({ ...packet, frame: result.value, digest });
            coverage?.add("prepared");
          }
          break;
        }
        case "notice": {
          const packet = select(notices, pick);
          if (!connected || !packet) break;
          const known = pending.get(packet.attempt);
          const allowed = !receiverClosed && !!known && !known.consumed && packet.generation === generation &&
            at < packet.expires && !recipientLocked && trust !== "replacement";
          const fault = recipientFault; local.arm(fault);
          const result = call(() => endpoint.receive(packet.frame, link, at)); local.clear();
          ok("notice cannot revoke replacement or bypass persistence", result.success === (allowed && fault === "none"));
          if (known && !receiverClosed && packet.generation === generation && at < packet.expires) {
            pending.delete(packet.attempt);
            if (!allowed || fault !== "none") receiverClosed = true;
          }
          if (allowed) {
            const invalidated = liveCleanup ? 1 : 0;
            liveCleanup = false;
            if (fault !== "none") { recipientLocked = true; localTorn = fault === "write"; }
            if (fault === "none" || fault === "readback") trust = "revoked";
            if (result.success) {
              const payload = openFrame(link, "to-authority", result.value) as { receipt: SignedAcceptance };
              const signed = verifyAcceptance(payload.receipt, policy);
              ok("receipt reports only actual current cleanup", signed.body.invalidatedSessions === invalidated &&
                signed.body.cleanupFailures === invalidated && signed.body.cleanupScope === "this-acceptance-only");
              ok("receipt identifies delivered notice", signed.body.attemptId === packet.attempt &&
                signed.body.noticeDigest === packet.digest && signed.body.acceptedAt === at);
              receipts.push({ frame: result.value, signed }); coverage?.add("received");
            } else coverage?.add(`recipient-failed-${fault}`);
          }
          recipientFault = "none"; break;
        }
        case "receipt":
        case "bad-receipt": {
          const packet = select(receipts, pick);
          if (!connected || !packet) break;
          const valid = op === "receipt" && active?.id === packet.signed.body.attemptId &&
            active.digest === packet.signed.body.noticeDigest;
          const allowed = writable() && eligible() && valid;
          const fault = senderFault; out.arm(fault);
          const frame = op === "bad-receipt" ? sealFrame(link, "to-authority", {
            kind: "receipt", receipt: { ...packet.signed, signature: "00".repeat(64) },
          }) : packet.frame;
          const result = call(() => box.acceptReceipt(id!, frame, link, at)); out.clear();
          ok("only exact authenticated receipt can acknowledge acceptance", result.success === (allowed && fault === "none"));
          if (allowed) {
            if (fault === "none" || fault === "readback") accepted = packet.signed;
            if (fault !== "none") { senderLocked = true; outTorn = fault === "write"; }
            coverage?.add(fault === "none" ? "accepted" : `sender-failed-${fault}`);
          }
          senderFault = "none"; break;
        }
        case "drop": if (receipts.length) receipts.splice(pick % receipts.length, 1); break;
        case "replace": {
          if (recipientLocked || trust === "replacement") break;
          const result = call(() => devices.confirmIndependentComparison(policy.subjectId,
            publicKeyPin(replacement.publicKey), policy.targetDevicePin));
          must("local independent replacement", result);
          trust = "replacement"; liveCleanup = false; coverage?.add("replaced"); break;
        }
        case "revive":
          if (!recipientLocked) {
            ok("old device pin cannot be locally revived", !call(() =>
              devices.confirmIndependentComparison(policy.subjectId, policy.targetDevicePin,
                trust === "replacement" ? publicKeyPin(replacement.publicKey) : policy.targetDevicePin)).success);
          }
          break;
        case "expire": {
          if (!writable()) break;
          const expired = id !== null && at >= created + L.retentionMs;
          const result = must("expiry available", call(() => box.expire(at)));
          ok("expiry counts only receipt-evidenced acceptance", equal(result, {
            removed: expired ? 1 : 0, accepted: expired && accepted ? 1 : 0,
            unconfirmed: expired && !accepted ? 1 : 0,
          }));
          if (expired) { id = null; active = null; accepted = null; coverage?.add("expired"); }
          break;
        }
        case "enqueue":
          if (writable() && id === null) {
            id = must("new intent after retention", call(() => box.enqueue(policy, at)));
            created = at; attempts = 0; sent = 0; nextAt = at; active = null; accepted = null;
          }
          break;
      }
      check();
    }
  } finally { out.clear(); local.clear(); box.close(); endpoint.close(); devices.close(); }
}

const cmd = (op: string, pick = 0): Command => ({ op, pick });
const handshake = ["begin", "challenge", "prepare", "notice"].map(op => cmd(op));
/** Keep many epochs productive, rather than allowing a random early terminal
 * state to turn most of a long history into rejected/no-op commands. */
function reconnectHistory(seed: number): Command[] {
  const choices = commands(seed, 20, ["drop", "receipt"]);
  const trace: Command[] = [];
  let receiptCount = 0;
  for (let epoch = 0; epoch < 20; epoch++) {
    const first = epoch * 2, second = first + 1;
    trace.push(cmd("enqueue"), cmd("begin"), cmd("disconnect"), cmd("challenge", first),
      cmd("reconnect"), cmd("challenge", first), cmd("challenge", first),
      cmd("prepare", first), cmd("notice", first));
    receiptCount++;
    const drop = choices[epoch].op === "drop";
    if (drop) { trace.push(cmd("drop", receiptCount - 1)); receiptCount--; }
    trace.push(cmd("sender-loss"), cmd("recipient-restore"), cmd("sender-restore"),
      cmd("retry-clock"), cmd("begin"), cmd("challenge", second), cmd("prepare", first),
      cmd("prepare", second));
    // A correctly signed receipt from the superseded attempt is still unsafe.
    if (!drop) trace.push(cmd("receipt", receiptCount - 1));
    trace.push(cmd("notice", first), cmd("disconnect"), cmd("notice", second),
      cmd("reconnect"), cmd("notice", second));
    receiptCount++;
    trace.push(cmd("sender-loss"), cmd("receipt", receiptCount - 1), cmd("sender-restore"));
    if (epoch % 3 === 0) {
      trace.push(cmd("sender-anchor"), cmd("receipt", receiptCount - 1), cmd("sender-restore"));
    }
    trace.push(cmd("bad-receipt", receiptCount - 1), cmd("receipt", receiptCount - 1),
      cmd("recipient-restore"), cmd("revive"), cmd("expiry"), cmd("expire"),
      cmd("sender-restore"), cmd("expire"));
  }
  // Old queued target, locally verified replacement, then both-side restart.
  trace.push(cmd("enqueue"), cmd("begin"), cmd("challenge", 40), cmd("prepare", 40),
    cmd("replace"), cmd("notice", 40), cmd("recipient-restore"), cmd("sender-loss"),
    cmd("sender-restore"), cmd("notice", 40), cmd("revive"), cmd("expiry"), cmd("expire"));
  return trace;
}
describe("seeded offline revocation delivery reference model", () => {
  it.each([1, 7, 42, 908, 0x12345678, 0xdeadbeef, 20261030, 0xffffffff])(
    "checks long reconnect/reorder histories (seed %i)", seed => {
      const coverage = new Set<string>();
      // Force a meaningful prefix, then explore arbitrary histories. Fault
      // arming is scoped to receipt commits, never unknown generated nonces.
      const prefix = [...handshake, cmd("drop"), cmd("sender-loss"), cmd("recipient-restore"),
        cmd("sender-restore"), cmd("retry-clock"), cmd("begin"), cmd("challenge", 1),
        cmd("prepare", 1), cmd("notice", 1), cmd("receipt"), cmd("recipient-restore"),
        cmd("replace"), cmd("revive"), cmd("expiry"), cmd("expire"), cmd("enqueue")];
      const random = commands(seed, 700, operations.filter(op => !op.startsWith("sender-") ||
        op === "sender-loss" || op === "sender-restore"));
      checkSequence(seed, [...prefix, ...random], trace => runDelivery(trace));
      checkSequence(seed, reconnectHistory(seed), trace => runDelivery(trace, coverage));
      for (const outcome of ["began", "challenged", "prepared", "received", "accepted", "replaced", "expired"]) {
        expect(coverage.has(outcome), outcome).toBe(true);
      }
    },
  );

  it.each(["anchor", "write", "readback"] as const)(
    "explores restart after %s faults at both persistence boundaries", fault => {
      for (const side of ["sender", "recipient"]) {
        const seed = 908 + fault.length + side.length;
        const prefix = side === "sender"
          ? [...handshake, cmd(`${side}-${fault}`), cmd("receipt"), cmd("sender-loss"), cmd("sender-restore")]
          : [...handshake.slice(0, -1), cmd(`${side}-${fault}`), cmd("notice"), cmd("recipient-restore")];
        const trace = [...prefix, ...commands(seed, 400, operations.filter(op =>
          !op.endsWith("anchor") && !op.endsWith("write") && !op.endsWith("readback")))];
        const coverage = new Set<string>();
        checkSequence(seed, trace, replay => runDelivery(replay, coverage));
        expect(coverage.has(`${side}-failed-${fault}`)).toBe(true);
      }
    },
  );

  it("shrinks to a replayable 1-minimal command trace without exposing fixture material", () => {
    const trace = [cmd("disconnect"), cmd("begin"), cmd("advance", 99), cmd("receipt"), cmd("reconnect")];
    const syntheticBug = (input: readonly Command[]) => {
      if (input.some(c => c.op === "begin") && input.some(c => c.op === "receipt")) {
        throw new ModelViolation("synthetic exact-attempt regression");
      }
    };
    const minimal = minimalFailure(trace, "synthetic exact-attempt regression", syntheticBug);
    expect(minimal).toEqual([cmd("begin"), cmd("receipt")]);
    for (let index = 0; index < minimal.length; index++) {
      expect(() => syntheticBug(minimal.filter((_, i) => i !== index))).not.toThrow();
    }
    expect(() => checkSequence(908, trace, syntheticBug)).toThrow(
      'seed=908; replay=[{"op":"begin","pick":0},{"op":"receipt","pick":0}]');
  });
});
