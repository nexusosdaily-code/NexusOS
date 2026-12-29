import { describe, expect, it } from "vitest";
import { OfflineWlsFileRelayPolicy, WLS_RELAY_LIMITS, type WlsFileRelayRequest } from "./wls-file-relay-policy";

const start = 1_000_000;
const end = start + WLS_RELAY_LIMITS.pilotMs;
const ttl = WLS_RELAY_LIMITS.credentialMs;
const limit = WLS_RELAY_LIMITS.egressBytesPerAttempt;
const defaults = {
  startsAt: start, endsAt: end,
  allowedUserIds: Array.from({ length: 10 }, (_, i) => `person-${i}`),
  budgetMicros: 1_000_000n, fixedCostMicros: 100n, attemptCostMicros: 7n, egressMicrosPerGB: 50_000n,
};
const request = (id = "operation", sender = 0, recipient = 1, acceptedAt = start): WlsFileRelayRequest => ({
  operationId: id, senderId: `person-${sender}`, recipientId: `person-${recipient}`,
  state: "accepted", acceptedAt, senderActive: true, recipientActive: true,
});
const deny = (reason: string) => ({ ok: false, reason });

describe("offline WLS relay credential policy", () => {
  it("rejects nonparticipants, both kinds of inactive accounts, and unapproved pairs", () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    expect(policy.planCredential("person-2", request(), start)).toEqual(deny("ineligible"));
    expect(policy.planCredential("person-0", null, start)).toEqual(deny("ineligible"));
    expect(policy.planCredential("person-0", { ...request(), senderActive: false }, start)).toEqual(deny("ineligible"));
    expect(policy.planCredential("person-0", { ...request(), recipientActive: false }, start)).toEqual(deny("ineligible"));
    expect(policy.planCredential("person-0", request("outside", 0, 10), start)).toEqual(deny("ineligible"));
    expect(policy.planCredential("person-0", request("self", 0, 0), start)).toEqual(deny("ineligible"));
    expect(policy.planCredential("person-0", request(), start).ok).toBe(true);
  });

  it("requires current acceptance, rejects invalid timestamps, and rechecks on egress", () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    const accepted = request();
    for (const state of ["requested", "verified", "acknowledged", "receipted", "included", "cancelled"] as const) {
      expect(policy.planCredential("person-0", { ...accepted, state }, start)).toEqual(deny("ineligible"));
    }
    for (const acceptedAt of [null, NaN, start - 1, start + 1]) {
      expect(policy.planCredential("person-0", { ...accepted, acceptedAt }, start)).toEqual(deny("ineligible"));
    }
    expect(policy.planCredential("person-0", accepted, start).ok).toBe(true);
    expect(policy.admitEgress("person-0", { ...accepted, state: "verified" }, start, 1)).toEqual(deny("ineligible"));
    expect(policy.admitEgress("person-0", { ...accepted, senderActive: false }, start, 1)).toEqual(deny("ineligible"));
    expect(policy.admitEgress("person-0", { ...accepted, recipientActive: false }, start, 1)).toEqual(deny("ineligible"));
    expect(policy.admitEgress("person-0", { ...accepted, recipientId: "person-3" }, start, 1)).toEqual(deny("no_grant"));
    expect(policy.planCredential("person-0", { ...accepted, acceptedAt: start + 1 }, start + 1)).toEqual(deny("ineligible"));
  });

  it("scopes plans to each participant and operation, with one nonrenewable expiry", () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    const first = policy.planCredential("person-0", request(), start);
    const credential = { scope: "offline-wls-file-relay", operationId: "operation", participantId: "person-0", expiresAt: start + ttl };
    expect(first).toEqual({ ok: true, credential });
    expect(policy.admitEgress("person-0", request("different"), start, 1)).toEqual(deny("no_grant"));
    expect(policy.planCredential("person-0", request(), start + ttl - 1)).toEqual(first);
    expect(policy.admitEgress("person-1", request(), start + ttl - 1, 1)).toEqual(deny("no_grant"));
    expect(policy.planCredential("person-1", request(), start + ttl - 1))
      .toEqual({ ok: true, credential: { ...credential, participantId: "person-1" } });
    expect(policy.admitEgress("person-1", request(), start + ttl - 1, 1)).toEqual({ ok: true });
    expect(policy.admitEgress("person-1", request(), start + ttl, 1)).toEqual(deny("expired"));
    expect(policy.planCredential("person-0", request(), start + ttl)).toEqual(deny("expired"));
    expect(policy.planCredential("person-0", request(), start + ttl - 1)).toEqual(deny("pilot_unavailable"));
  });

  it("enforces the acceptance and pilot deadlines even for late first claims", () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    const cutoff = start + WLS_RELAY_LIMITS.acceptedWindowMs;
    expect(policy.planCredential("person-0", request(), cutoff - 1)).toMatchObject({ credential: { expiresAt: cutoff } });
    expect(policy.planCredential("person-2", request("old", 2, 3), cutoff)).toEqual(deny("expired"));
    const late = request("late", 2, 3, end - 1);
    expect(policy.planCredential("person-2", late, end - 1)).toMatchObject({ credential: { expiresAt: end } });
    expect(policy.admitEgress("person-2", late, end, 1)).toEqual(deny("pilot_unavailable"));
  });
});

describe("offline WLS relay usage and spending", () => {
  it("holds both participant slots, then reaches the global limit for disjoint pairs", async () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    expect(policy.planCredential("person-0", request(), start).ok).toBe(true);
    expect(policy.planCredential("person-2", request("changed-roles", 2, 0), start)).toEqual(deny("user_capacity"));
    expect(policy.planCredential("person-3", request("unclaimed-peer", 1, 3), start)).toEqual(deny("user_capacity"));
    const claims = await Promise.all([2, 4, 6, 8].map(async i => {
      await Promise.resolve();
      return policy.planCredential(`person-${i}`, request(`op-${i}`, i, i + 1), start);
    }));
    expect(claims.map(claim => claim.ok)).toEqual([true, true, true, false]);
    expect(claims[3]).toEqual(deny("global_capacity"));
    expect(policy.planCredential("person-8", request("op-8", 8, 9), start + ttl - 1)).toEqual(deny("global_capacity"));
    expect(policy.planCredential("person-8", request("op-8", 8, 9), start + ttl).ok).toBe(true);
    expect(policy.planCredential("person-0", request("new", 0, 1), start + ttl).ok).toBe(true);
  });

  it("checks aggregate metered egress from both participants before admitting bytes", () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    const accepted = request();
    for (const actor of ["person-0", "person-1"]) expect(policy.planCredential(actor, accepted, start).ok).toBe(true);
    for (const bytes of [0, -1, Infinity, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(policy.admitEgress("person-0", accepted, start, bytes)).toEqual(deny("invalid_usage"));
    }
    expect(policy.admitEgress("person-0", accepted, start, limit / 2)).toEqual({ ok: true });
    expect(policy.admitEgress("person-1", accepted, start, limit / 2 + 1)).toEqual(deny("egress_limit"));
    expect(policy.admitEgress("person-1", accepted, start, limit / 2)).toEqual({ ok: true });
    expect(policy.admitEgress("person-0", accepted, start, 1)).toEqual(deny("egress_limit"));
  });

  it("reserves fixed costs and rounded worst-case cost exactly once; expiry does not refund it", () => {
    // 1 MiB at 50,000 microdollars per decimal GB rounds up to 53; plus 7 per attempt.
    for (const budgetMicros of [100n, 159n]) {
      const policy = new OfflineWlsFileRelayPolicy({ ...defaults, budgetMicros });
      expect(policy.planCredential("person-0", request(), start)).toEqual(deny("budget"));
    }
    const policy = new OfflineWlsFileRelayPolicy({ ...defaults, budgetMicros: 160n });
    expect(policy.planCredential("person-0", request(), start).ok).toBe(true);
    expect(policy.planCredential("person-1", request(), start).ok).toBe(true);
    expect(policy.planCredential("person-0", request(), start + 1).ok).toBe(true);
    expect(policy.planCredential("person-2", request("next", 2, 3), start + ttl)).toEqual(deny("budget"));
  });

  it("stops at the lifetime attempt cap even with spare money and no active attempts", () => {
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    for (let i = 0; i < WLS_RELAY_LIMITS.attemptsGlobal; i++) {
      const now = start + Math.floor(i / 4) * ttl;
      const sender = (i % 4) * 2;
      expect(policy.planCredential(`person-${sender}`, request(`op-${i}`, sender, sender + 1, now), now).ok).toBe(true);
    }
    const now = start + 8 * ttl;
    expect(policy.planCredential("person-0", request("overflow", 0, 1, now), now)).toEqual(deny("attempt_limit"));
  });

  it("fails closed on invalid terms and can stop new and existing grants", () => {
    for (const invalid of [
      { egressMicrosPerGB: 0n }, { fixedCostMicros: -1n }, { fixedCostMicros: defaults.budgetMicros + 1n },
      { budgetMicros: 0n }, { attemptCostMicros: -1n }, { endsAt: end + 1 },
    ]) expect(() => new OfflineWlsFileRelayPolicy({ ...defaults, ...invalid })).toThrow("Invalid offline WLS relay pilot limits");
    const policy = new OfflineWlsFileRelayPolicy(defaults);
    expect(policy.planCredential("person-0", request(), start - 1)).toEqual(deny("pilot_unavailable"));
    expect(policy.planCredential("person-0", request(), start).ok).toBe(true);
    policy.stop();
    expect(policy.planCredential("person-1", request(), start)).toEqual(deny("pilot_unavailable"));
    expect(policy.planCredential("person-2", request("new", 2, 3), start)).toEqual(deny("pilot_unavailable"));
    expect(policy.admitEgress("person-0", request(), start, 1)).toEqual(deny("pilot_unavailable"));
  });
});
