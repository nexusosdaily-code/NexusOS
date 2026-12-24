import type { WlsFileOperation } from "@shared/wls-file-execution";

// Offline reference only. There is no signer, provider, network, or HTTP adapter.
export const WLS_RELAY_LIMITS = Object.freeze({
  pilotMs: 60 * 60_000,
  acceptedWindowMs: 10 * 60_000,
  credentialMs: 2 * 60_000,
  activePerUser: 1,
  activeGlobal: 4,
  attemptsGlobal: 32,
  egressBytesPerAttempt: 1024 * 1024,
});

/** Minimal server-owned snapshot; never populate this from a client request. */
export type WlsFileRelayRequest = {
  operationId: string;
  senderId: string;
  recipientId: string;
  senderActive: boolean;
  recipientActive: boolean;
  state: WlsFileOperation["state"];
  acceptedAt: number | null;
};

export type WlsFileRelayPilot = {
  startsAt: number;
  endsAt: number;
  allowedUserIds: readonly string[];
  budgetMicros: bigint;
  fixedCostMicros: bigint;
  attemptCostMicros: bigint;
  egressMicrosPerGB: bigint;
};
type Attempt = {
  senderId: string;
  recipientId: string;
  acceptedAt: number;
  expiresAt: number;
  plannedFor: Set<string>;
  egressBytes: number;
};
/** Trusted offline ledger state, not an input to any file endpoint. */
export type WlsFileRelayCheckpoint = {
  lastTime: number;
  stopped: boolean;
  attempts: [string, Omit<Attempt, "plannedFor"> & { plannedFor: string[] }][];
};
type DenialReason = "pilot_unavailable" | "ineligible" | "expired" | "user_capacity"
  | "global_capacity" | "attempt_limit" | "budget" | "no_grant" | "egress_limit" | "invalid_usage";
type Decision<T extends object = Record<never, never>> = ({ ok: true } & T) | { ok: false; reason: DenialReason };
type CredentialPlan = {
  scope: "offline-wls-file-relay";
  operationId: string;
  participantId: string;
  expiresAt: number;
};
const deny = (reason: DenialReason): { ok: false; reason: DenialReason } => ({ ok: false, reason });

export class OfflineWlsFileRelayPolicy {
  private readonly startsAt: number;
  private readonly endsAt: number;
  private readonly allowed: Set<string>;
  private readonly budgetMicros: bigint;
  private readonly fixedCostMicros: bigint;
  private readonly attemptReserveMicros: bigint;
  private lastTime: number;
  private stopped = false;
  private readonly attempts = new Map<string, Attempt>();

  constructor(pilot: WlsFileRelayPilot, checkpoint?: WlsFileRelayCheckpoint) {
    if (!Number.isSafeInteger(pilot.startsAt) || pilot.startsAt < 0 || !Number.isSafeInteger(pilot.endsAt)
        || pilot.endsAt <= pilot.startsAt || pilot.endsAt - pilot.startsAt > WLS_RELAY_LIMITS.pilotMs
        || typeof pilot.budgetMicros !== "bigint" || pilot.budgetMicros <= 0n
        || typeof pilot.fixedCostMicros !== "bigint" || pilot.fixedCostMicros < 0n || pilot.fixedCostMicros > pilot.budgetMicros
        || typeof pilot.attemptCostMicros !== "bigint" || pilot.attemptCostMicros < 0n
        || typeof pilot.egressMicrosPerGB !== "bigint" || pilot.egressMicrosPerGB <= 0n) {
      throw new Error("Invalid offline WLS relay pilot limits");
    }
    this.startsAt = pilot.startsAt;
    this.lastTime = checkpoint?.lastTime ?? pilot.startsAt;
    this.endsAt = pilot.endsAt;
    this.allowed = new Set(pilot.allowedUserIds);
    this.budgetMicros = pilot.budgetMicros;
    this.fixedCostMicros = pilot.fixedCostMicros;
    // Decimal GB; round up and reserve both participants' maximum combined
    // egress plus any per-attempt charges. Never count free-tier credits.
    const bytesTimesPrice = BigInt(WLS_RELAY_LIMITS.egressBytesPerAttempt) * pilot.egressMicrosPerGB;
    this.attemptReserveMicros = pilot.attemptCostMicros + (bytesTimesPrice + 999_999_999n) / 1_000_000_000n;
    if (checkpoint) {
      this.stopped = checkpoint.stopped;
      for (const [id, attempt] of checkpoint.attempts) {
        this.attempts.set(id, { ...attempt, plannedFor: new Set(attempt.plannedFor) });
      }
    }
  }

  checkpoint(): WlsFileRelayCheckpoint {
    return {
      lastTime: this.lastTime,
      stopped: this.stopped,
      attempts: Array.from(this.attempts, ([id, attempt]) => [id, { ...attempt, plannedFor: [...attempt.plannedFor] }]),
    };
  }

  /** Latch closed on operator stop or loss of trustworthy metering/price bounds. */
  stop() { this.stopped = true; }

  private eligible(actor: string, request: WlsFileRelayRequest | null, now: number):
    Decision<{ request: WlsFileRelayRequest; acceptedAt: number; deadline: number }> {
    if (this.stopped || !Number.isSafeInteger(now) || now < this.lastTime) return deny("pilot_unavailable");
    this.lastTime = now;
    if (now >= this.endsAt) return deny("pilot_unavailable");
    if (!request || (actor !== request.senderId && actor !== request.recipientId)
        || request.senderId === request.recipientId
        || request.senderActive !== true || request.recipientActive !== true
        || !this.allowed.has(request.senderId) || !this.allowed.has(request.recipientId)
        || request.state !== "accepted") return deny("ineligible");
    const acceptedAt = request.acceptedAt;
    if (acceptedAt === null || !Number.isSafeInteger(acceptedAt) || acceptedAt < this.startsAt || acceptedAt > now) {
      return deny("ineligible");
    }
    const deadline = acceptedAt + Math.min(this.endsAt - acceptedAt, WLS_RELAY_LIMITS.acceptedWindowMs);
    return now < deadline ? { ok: true, request, acceptedAt, deadline } : deny("expired");
  }

  private matches(attempt: Attempt, request: WlsFileRelayRequest, acceptedAt: number) {
    return attempt.senderId === request.senderId && attempt.recipientId === request.recipientId
      && attempt.acceptedAt === acceptedAt;
  }

  planCredential(actor: string, request: WlsFileRelayRequest | null, now: number): Decision<{ credential: CredentialPlan }> {
    const gate = this.eligible(actor, request, now);
    if (!gate.ok) return gate;
    const { operationId, senderId, recipientId } = gate.request;
    let attempt = this.attempts.get(operationId);
    if (attempt) {
      if (!this.matches(attempt, gate.request, gate.acceptedAt)) return deny("ineligible");
      if (now >= attempt.expiresAt) return deny("expired");
    } else {
      const active = [...this.attempts.values()].filter(a => now < a.expiresAt);
      const counts = (id: string) => active.filter(a => a.senderId === id || a.recipientId === id).length;
      if (counts(senderId) >= WLS_RELAY_LIMITS.activePerUser || counts(recipientId) >= WLS_RELAY_LIMITS.activePerUser) {
        return deny("user_capacity");
      }
      if (active.length >= WLS_RELAY_LIMITS.activeGlobal) return deny("global_capacity");
      if (this.attempts.size >= WLS_RELAY_LIMITS.attemptsGlobal) return deny("attempt_limit");
      // Count lifetime attempts, not just active ones: expiry never refunds a reservation.
      if (this.fixedCostMicros + BigInt(this.attempts.size + 1) * this.attemptReserveMicros > this.budgetMicros) return deny("budget");
      // Both participant slots and one budget reservation are held before either
      // plan is returned. A retry cannot extend expiry or reserve again.
      attempt = { senderId, recipientId, acceptedAt: gate.acceptedAt,
        expiresAt: now + Math.min(gate.deadline - now, WLS_RELAY_LIMITS.credentialMs),
        plannedFor: new Set(), egressBytes: 0 };
      this.attempts.set(operationId, attempt);
    }
    attempt.plannedFor.add(actor);
    return { ok: true, credential: {
      scope: "offline-wls-file-relay", operationId, participantId: actor, expiresAt: attempt.expiresAt,
    } };
  }

  /** Offline model of checking/counting billable egress BEFORE forwarding bytes. */
  admitEgress(actor: string, request: WlsFileRelayRequest | null, now: number, bytes: number): Decision {
    const gate = this.eligible(actor, request, now);
    if (!gate.ok) return gate;
    const attempt = this.attempts.get(gate.request.operationId);
    if (!attempt || !this.matches(attempt, gate.request, gate.acceptedAt) || !attempt.plannedFor.has(actor)) return deny("no_grant");
    if (now >= attempt.expiresAt) return deny("expired");
    if (!Number.isSafeInteger(bytes) || bytes <= 0) return deny("invalid_usage");
    if (bytes > WLS_RELAY_LIMITS.egressBytesPerAttempt - attempt.egressBytes) return deny("egress_limit");
    attempt.egressBytes += bytes;
    return { ok: true };
  }
}
