/** OFFLINE SYNTHETIC ONLY. Frames are passed by test code, never over a network. */
import { createPublicKey, type KeyObject } from "node:crypto";
import { publicKeyPin } from "./private-client-trust";
import { createSyntheticRevocationReceiver, REVOCATION_LIMITS } from "./private-revocation-notices";
import type { openSyntheticPersistentDevices } from "./private-device-persistence";
import { exact, hex, time, policy, samePolicy, refused, openFrame, sealFrame, json, hash,
  signAcceptance, type DeliveryPolicy } from "./private-revocation-delivery-protocol";

/** Recipient receipt key is a distinct, independently pinned fixture key. */
export function createSyntheticDeliveryRecipient(
  input: DeliveryPolicy, devices: Pick<ReturnType<typeof openSyntheticPersistentDevices>, "revoke">,
  receiptKey: KeyObject,
) {
  const local = policy(input);
  if (receiptKey.type !== "private" || receiptKey.asymmetricKeyType !== "ed25519" ||
      publicKeyPin(createPublicKey(receiptKey)) !== local.receiptPin) return refused();
  const { receiptPin: _receiptPin, ...revocationPolicy } = local;
  const receiver = createSyntheticRevocationReceiver(revocationPolicy, devices);
  type Pending = { deliveryId: string; attemptId: string; challenge: ReturnType<typeof receiver.issueChallenge> };
  const pending = new Map<string, Pending>();
  // Bounded by the underlying receiver's lifetime issued-challenge cap.
  const seenRequests = new Set<string>();
  let closed = false, busy = false, lastTime = 0;
  function current(now: number) {
    if (closed || busy) return refused();
    time(now);
    if (now < lastTime) return refused();
    lastTime = now;
    for (const [id, p] of pending) if (now >= p.challenge.expiresAt) pending.delete(id);
  }
  return Object.freeze({
    challenge(frame: Uint8Array, linkKey: Uint8Array, now: number): Uint8Array {
      current(now);
      const request = exact(openFrame(linkKey, "to-recipient", frame),
        ["kind", "deliveryId", "attemptId", "policy", "issuedAt", "expiresAt"]);
      hex(request.deliveryId); hex(request.attemptId);
      time(request.issuedAt); time(request.expiresAt);
      if (request.kind !== "request" || !samePolicy(policy(request.policy), local) ||
          request.issuedAt > now || now >= request.expiresAt ||
          request.expiresAt <= request.issuedAt ||
          request.expiresAt - request.issuedAt > REVOCATION_LIMITS.ttlMs) return refused();
      // Duplicate requests reuse one challenge; reconnect retries use a NEW attempt.
      let match = [...pending.values()].find(p =>
        p.deliveryId === request.deliveryId && p.attemptId === request.attemptId);
      if (!match) {
        const requestId = `${request.deliveryId}:${request.attemptId}`;
        if (seenRequests.has(requestId)) return refused();
        const challenge = receiver.issueChallenge(now);
        match = { deliveryId: request.deliveryId, attemptId: request.attemptId, challenge };
        pending.set(challenge.nonce, match);
        seenRequests.add(requestId);
      }
      return sealFrame(linkKey, "to-authority", { kind: "challenge", ...match });
    },
    receive(frame: Uint8Array, linkKey: Uint8Array, now: number): Uint8Array {
      current(now);
      const packet = exact(openFrame(linkKey, "to-recipient", frame),
        ["kind", "deliveryId", "attemptId", "noticeHex"]);
      hex(packet.deliveryId); hex(packet.attemptId);
      if (packet.kind !== "notice" || typeof packet.noticeHex !== "string" ||
          packet.noticeHex.length > REVOCATION_LIMITS.bytes * 2 ||
          !/^(?:[a-f0-9]{2})+$/.test(packet.noticeHex)) return refused();
      const notice = Buffer.from(packet.noticeHex, "hex");
      const parsed = exact(json(notice, REVOCATION_LIMITS.bytes), ["challenge", "publicKeyDerHex", "signature"]);
      if (!parsed.challenge || typeof parsed.challenge !== "object" || !("nonce" in parsed.challenge)) return refused();
      const nonce = parsed.challenge.nonce;
      hex(nonce);
      const expected = pending.get(nonce);
      if (!expected || expected.deliveryId !== packet.deliveryId || expected.attemptId !== packet.attemptId) {
        return refused();
      }
      busy = true;
      try {
        // No receipt is signed before the persistence-boundary acceptance returns.
        const result = receiver.accept(notice, now);
        pending.delete(nonce);
        const receipt = signAcceptance({
          schema: 1, action: "revoked", deliveryId: expected.deliveryId, attemptId: expected.attemptId,
          noticeDigest: hash(notice), policy: local, acceptedAt: now,
          invalidatedSessions: result.invalidatedSessions, cleanupFailures: result.cleanupFailures,
          cleanupScope: "this-acceptance-only",
        }, receiptKey);
        return sealFrame(linkKey, "to-authority", { kind: "receipt", receipt });
      } finally { busy = false; }
    },
    close() {
      if (busy) return refused();
      closed = true; pending.clear(); receiver.close();
    },
  });
}
