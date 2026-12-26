/**
 * OFFLINE SYNTHETIC PROTOTYPE ONLY. No application imports or real enrolment.
 * A local comparison call simulates human verification through an independently
 * authenticated channel. An operator-controlled client cannot establish that trust.
 */
import { randomBytes } from "node:crypto";
import { createPeerGate, type PeerProof, type SessionContext } from "./private-client-trust";

export const DEVICE_LIFECYCLE_LIMITS = Object.freeze({ peers: 16, pins: 64, sessions: 32 });
type Peer = { pin: string; generation: number; active: boolean };
type Session = { peerId: string; invalidate: () => (() => void) | undefined };
type SessionRequest = Omit<SessionContext, "nonce">;
const fail = (message: string): never => { throw new Error(message); };
function identifier(value: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) {
    fail("Invalid synthetic participant identifier");
  }
}
function pin(value: string) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("Invalid synthetic device pin");
}
function time(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) fail("Invalid local verification time");
}

/** Volatile verifier-side state: restart means untrusted, never directory/backup recovery. */
export function createSyntheticDeviceRegistry() {
  const peers = new Map<string, Peer>();
  const usedPins = new Set<string>();
  const sessions = new Set<Session>();
  let changing = false;

  function assertCurrent(peerId: string, expectedPin: string, generation: number) {
    const current = peers.get(peerId);
    if (!current?.active || current.pin !== expectedPin || current.generation !== generation) {
      fail("Device is untrusted, replaced or revoked");
    }
  }
  function invalidate(peerId: string) {
    // Invalidate ALL sessions before invoking ANY untrusted cleanup callback.
    const cleanup: (() => void)[] = [];
    for (const session of sessions) {
      if (session.peerId !== peerId) continue;
      const stop = session.invalidate();
      sessions.delete(session);
      if (stop) cleanup.push(stop);
    }
    let cleanupFailures = 0;
    for (const stop of cleanup) {
      try { stop(); } catch { cleanupFailures++; }
    }
    return Object.freeze({ invalidatedSessions: cleanup.length, cleanupFailures });
  }
  function change<T>(action: () => T): T {
    if (changing) return fail("Reentrant device changes refused");
    changing = true;
    try { return action(); } finally { changing = false; }
  }

  return Object.freeze({
    /**
     * Explicit LOCAL synthetic confirmation, NOT a server-discovered identity.
     * Prior pin must match even after revocation. Old pins are never resurrected.
     * Real human comparison/consent and secure persistent state are not implemented.
     */
    confirmIndependentComparison(peerId: string, newPin: string, expectedPreviousPin: string | null) {
      return change(() => {
        identifier(peerId); pin(newPin);
        const old = peers.get(peerId);
        if ((old?.pin ?? null) !== expectedPreviousPin) fail("Previous device pin mismatch");
        if (usedPins.has(newPin)) fail("Previously used device pin refused");
        if ((!old && peers.size >= DEVICE_LIFECYCLE_LIMITS.peers) ||
            usedPins.size >= DEVICE_LIFECYCLE_LIMITS.pins) fail("Device registry limit exceeded");
        usedPins.add(newPin);
        peers.set(peerId, { pin: newPin, active: true, generation: (old?.generation ?? 0) + 1 });
        return invalidate(peerId);
      });
    },
    revoke(peerId: string, expectedPin: string) {
      return change(() => {
        identifier(peerId); pin(expectedPin);
        const old = peers.get(peerId);
        if (!old || old.pin !== expectedPin) return fail("Device revocation pin mismatch");
        if (!old.active) return Object.freeze({ invalidatedSessions: 0, cleanupFailures: 0 });
        peers.set(peerId, { ...old, active: false, generation: old.generation + 1 });
        return invalidate(peerId);
      });
    },
    openSession(request: SessionRequest, stopPrivateUse: () => void) {
      if (changing) fail("Reentrant session creation refused");
      identifier(request.peerId); identifier(request.verifierId); identifier(request.sessionId);
      if (typeof stopPrivateUse !== "function") fail("Private-use cleanup required");
      const current = peers.get(request.peerId);
      if (!current?.active) return fail("Device has not been independently verified");
      if (sessions.size >= DEVICE_LIFECYCLE_LIMITS.sessions) fail("Private session limit exceeded");
      // Local challenge, never chosen by signaling or restored from a file backup.
      const context = Object.freeze({
        purpose: request.purpose, role: request.role, peerId: request.peerId,
        verifierId: request.verifierId, sessionId: request.sessionId,
        nonce: randomBytes(32).toString("hex"),
      });
      const peerPin = current.pin, generation = current.generation;
      const verifyPeer = createPeerGate(context, peerPin);
      let closed = false, verified = false, expiry = 0, lastTime = 0;
      const session: Session = {
        peerId: context.peerId,
        invalidate: () => {
          if (closed) return undefined;
          closed = true; verified = false;
          return stopPrivateUse;
        },
      };
      sessions.add(session);
      const requireCurrent = () => {
        if (closed) fail("Private session closed");
        assertCurrent(context.peerId, peerPin, generation);
      };
      const close = () => {
        const stop = session.invalidate();
        sessions.delete(session);
        let cleanupFailures = 0;
        try { stop?.(); } catch { cleanupFailures++; }
        return Object.freeze({ cleanupFailures });
      };
      return Object.freeze({
        context,
        verify(proof: PeerProof, description: string, now: number): true {
          requireCurrent();
          time(now);
          if (now < lastTime) fail("Local clock moved backwards");
          verifyPeer(proof, description, now);
          expiry = proof.binding.expiresAt;
          lastTime = now;
          verified = true;
          return true;
        },
        assertPrivateUseAllowed(now: number): true {
          requireCurrent();
          time(now);
          if (!verified) fail("Private use requires a fresh verified peer proof");
          if (now < lastTime) fail("Local clock moved backwards");
          if (now >= expiry) {
            const result = close();
            fail(result.cleanupFailures ? "Private peer proof expired; cleanup failed" : "Private peer proof expired");
          }
          lastTime = now;
          return true;
        },
        close,
      });
    },
  });
}
