import { z } from "zod";
import { portableCanonical } from "./wls-portable-proof";

export const ANNUAL_RATE_SCHEDULE = "annual_bp_v1";
// Separate domain: never reinterpret the earlier private monetary profiles or
// the V1 reconciliation format as consent to public disclosure.
export const ADAPTER_FINANCE_DOMAIN = "NEXUS_PUBLIC_ADAPTER_FINANCE/2";
export const ADAPTER_DISCLOSURE = "This new action permanently publishes wallet addresses, assets, exact amounts, financial effects and blinded source commitments in Explorer. Addresses can be correlated with identities. No names, user IDs, wave addresses, package/file metadata or private notes are published. This is internal accounting, not external Bitcoin or USD settlement. Authentication is service-asserted, not an independent wallet signature or independently verified history.";
const amount = z.string().max(30).regex(/^(0|[1-9]\d*)$/);
const positive = amount.refine(v => v !== "0");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const address = z.string().regex(/^NXT-[A-Z0-9-]{4,80}$/);
const days = z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90), z.literal(180), z.literal(365)]);
const state = z.object({
  amountSats: positive, lockDays: days, maturesAt: z.string().datetime(),
  rewardUnits: amount, status: z.enum(["active", "claimed"]),
}).strict();
const base = z.object({
  version: z.literal(2), domain: z.literal(ADAPTER_FINANCE_DOMAIN), receiptId: z.string().uuid(),
  recordedAt: z.string().datetime(), from: address, to: z.null(),
  amountUnits: positive, asset: z.enum(["NXT", "SATS"]), feeUnits: z.literal("0"),
  sourceCommitment: digest,
  authorisation: z.object({ kind: z.literal("authenticated_wallet_owner"), requestDigest: digest }).strict(),
  effects: z.array(z.object({
    address, asset: z.enum(["NXT", "SATS", "WNUSD"]),
    account: z.enum(["available", "principal_escrow", "reward_escrow", "treasury", "bundle_collateral"]),
    deltaUnits: z.string().max(31).regex(/^(0|-?[1-9]\d*)$/),
  }).strict()).max(8),
});
export const adapterRecordSchema = z.discriminatedUnion("operation", [
  base.extend({
    operation: z.literal("bundle"),
    terms: z.object({
      internalSatsPerNxt: z.literal("1000"), externalSettlement: z.literal(false),
      btcUsdUnits8: positive, satsEquivalent: amount, issuanceUnits8: positive,
      collateralRatioPercent: z.literal("150"), rounding: z.literal("nonnegative-half-up"),
      satsCustody: z.literal("0"), runeCustody: z.literal("0"),
    }).strict(),
  }).strict(),
  base.extend({
    operation: z.enum(["stake", "extend", "staking_claim", "unstake"]),
    terms: z.object({
      internalSatsPerNxt: z.literal("1000"), externalSettlement: z.literal(false),
      before: state.nullable(), after: state, fundingAddress: address,
      principalDelta: z.string().max(31).regex(/^(0|-?[1-9]\d*)$/),
      fundingUnits: amount, rewardUnits: amount, penaltyUnits: amount,
      maximumPenaltyUnits: amount.nullable(), parentCommitment: digest.nullable(),
      // Present on receipts posted under the founder-approved annual schedule
      // (29 Nov 2026). Absent on earlier receipts, which keep their original terms.
      rateSchedule: z.literal(ANNUAL_RATE_SCHEDULE).optional(),
    }).strict(),
  }).strict(),
]);
export type AdapterRecord = z.infer<typeof adapterRecordSchema>;
export const adapterEvidenceSchema = z.object({
  version: z.literal(2), kind: z.literal("internal_finance"), record: adapterRecordSchema,
  nonce: digest,
  block: z.object({
    version: z.literal(1), blockNumber: z.number().int().nonnegative(), receiptId: z.string().uuid(),
    commitment: digest, previousHash: digest, hash: digest,
  }).strict(),
}).strict();
export type AdapterEvidence = z.infer<typeof adapterEvidenceSchema>;
export async function adapterRequestDigest(request: unknown) {
  return Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(portableCanonical(request)),
  )), b => b.toString(16).padStart(2, "0")).join("");
}
export async function checkAdapterOutcome(evidence: unknown, request: unknown, sourceCommitment: string) {
  const checked = await verifyAdapterEvidence(evidence);
  const requestDigest = await adapterRequestDigest(request);
  if (checked.record.authorisation.requestDigest !== requestDigest || checked.record.sourceCommitment !== sourceCommitment) {
    throw new Error("Public receipt does not match the exact saved request and private source commitment");
  }
  return checked;
}
const rates: Record<number, bigint> = { 7: 5n, 14: 12n, 30: 28n, 90: 90n, 180: 200n, 365: 420n };
const legacyReward = (sats: bigint, days: number) => sats * rates[days] * 1000n;
/** Annual basis points; reward = (sats/1000 NXT)·1e8·bp/10000·days/365, rounded down. */
export const ANNUAL_RATE_BP: Record<number, bigint> = { 7: 300n, 14: 350n, 30: 400n, 90: 500n, 180: 650n, 365: 800n };
export const annualReward = (sats: bigint, days: number) => sats * ANNUAL_RATE_BP[days] * BigInt(days) * 10n / 365n;
const round = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);

export async function verifyAdapterEvidence(input: unknown) {
  const envelope = adapterEvidenceSchema.parse(input), r = envelope.record;
  const hash = async (v: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(portableCanonical(v)),
  )), b => b.toString(16).padStart(2, "0")).join("");
  const { hash: actual, ...unsigned } = envelope.block;
  if (r.receiptId !== envelope.block.receiptId ||
      await hash({ nonce: envelope.nonce, receipt: r }) !== envelope.block.commitment ||
      await hash(unsigned) !== actual) throw new Error("Financial record commitment or block linkage does not match");
  const expected: AdapterRecord["effects"] = [];
  const add = (address: string, asset: "NXT" | "SATS" | "WNUSD", account: AdapterRecord["effects"][number]["account"], n: bigint) => {
    if (n !== 0n) expected.push({ address, asset, account, deltaUnits: String(n) });
  };
  if (r.operation === "bundle") {
    const t = r.terms, n = BigInt(r.amountUnits), sats = round(n * 1000n, 100_000_000n);
    const issuance = round(sats * BigInt(t.btcUsdUnits8) * 2n, 300_000_000n);
    if (r.asset !== "NXT" || n > 999_999_999_999n * 100_000_000n ||
        sats > BigInt(Number.MAX_SAFE_INTEGER) || sats.toString() !== t.satsEquivalent || issuance.toString() !== t.issuanceUnits8 ||
        issuance < 100n) throw new Error("Bundle valuation or WNUSD issuance arithmetic does not match");
    add(r.from, "NXT", "available", -n); add(r.from, "NXT", "bundle_collateral", n);
    add(r.from, "WNUSD", "available", issuance);
  } else {
    const t = r.terms, b = t.before, a = t.after, time = Date.parse(r.recordedAt);
    let principal = 0n, funding = 0n, reward = 0n, penalty = 0n;
    if (t.fundingAddress === r.from || r.asset !== "SATS" || r.amountUnits !== a.amountSats) throw new Error("Invalid staking owner or asset");
    if (r.operation === "stake") {
      if (b || t.parentCommitment !== null || a.status !== "active" ||
          BigInt(a.amountSats) < 1000n || BigInt(a.amountSats) > 10_000_000_000n) throw new Error("Invalid new stake");
      principal = -BigInt(a.amountSats);
    } else {
      if (!b || !t.parentCommitment || b.status !== "active" || a.amountSats !== b.amountSats) throw new Error("Invalid staking ancestry");
      const duration = b.lockDays * 86400000, remaining = Math.max(0, Date.parse(b.maturesAt) - time);
      // The earlier state was funded under whichever schedule applied when it was posted.
      const fullRewards = [legacyReward(BigInt(b.amountSats), b.lockDays), annualReward(BigInt(b.amountSats), b.lockDays)].map(String);
      if (remaining > duration || BigInt(b.amountSats) < 1000n || BigInt(b.amountSats) > 10_000_000_000n ||
          b.rewardUnits !== "0" && !fullRewards.includes(b.rewardUnits)) throw new Error("Invalid original funded reward or staking time");
      if (r.operation !== "unstake" && remaining > 0) throw new Error("Stake has not matured");
      const reserved = BigInt(b.rewardUnits);
      penalty = r.operation === "unstake" ? round(reserved * BigInt(Math.min(remaining, duration)), BigInt(duration)) : 0n;
      reward = reserved - penalty;
      if (r.operation === "staking_claim" && reward === 0n) throw new Error("No funded reward to claim");
      if (r.operation === "unstake") principal = BigInt(b.amountSats);
      if (r.operation !== "extend" && (a.lockDays !== b.lockDays || a.maturesAt !== b.maturesAt ||
          a.rewardUnits !== "0" || a.status !== (r.operation === "unstake" ? "claimed" : "active"))) throw new Error("Invalid staking final state");
    }
    if (r.operation === "stake" || r.operation === "extend") {
      funding = t.rateSchedule === ANNUAL_RATE_SCHEDULE ? annualReward(BigInt(a.amountSats), a.lockDays)
        : legacyReward(BigInt(a.amountSats), a.lockDays);
      if (a.rewardUnits !== String(funding) || a.status !== "active" ||
          Date.parse(a.maturesAt) !== time + a.lockDays * 86400000) throw new Error("Invalid funded reward or maturity");
    }
    if (r.operation === "unstake" ? t.maximumPenaltyUnits === null || penalty > BigInt(t.maximumPenaltyUnits) :
        t.maximumPenaltyUnits !== null) throw new Error("Penalty consent does not match");
    if (t.principalDelta !== String(principal) || t.fundingUnits !== String(funding) ||
        t.rewardUnits !== String(reward) || t.penaltyUnits !== String(penalty)) throw new Error("Staking arithmetic does not match");
    add(r.from, "SATS", "available", principal); add(r.from, "SATS", "principal_escrow", -principal);
    add(t.fundingAddress, "NXT", "available", -funding); add(r.from, "NXT", "available", reward);
    add(r.from, "NXT", "reward_escrow", funding - reward - penalty);
    // The treasury is a system ledger, not a fabricated participant address.
    // The owner address links the penalty; account explicitly identifies custody.
    add(r.from, "NXT", "treasury", penalty);
  }
  if (portableCanonical(r.effects) !== portableCanonical(expected)) throw new Error("Financial effects do not match the recorded terms");
  return {
    record: r, block: envelope.block, integrity: "commitment_and_record_checked" as const,
    authorisation: "service_assertion_not_independent_signature" as const, authoritativeHistoryConfirmed: false as const,
    notice: "Checks exact operation arithmetic and supplied commitments only. Source and parent commitments are opaque: backing, funding history, authentication, completeness and consensus are not independently established. Authentication is service-asserted, not an independent wallet signature. No external settlement is proved.",
  };
}
