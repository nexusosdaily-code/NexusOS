import { z } from "zod";
import { portableCanonical } from "./wls-portable-proof";
import { verifyAdapterEvidence, type AdapterEvidence } from "./adapter-finance";

export const FINANCE_DOMAIN = "NEXUS_INTERNAL_FINANCE/1";
export const FINANCE_NOTICE = "Internal ecosystem accounting. 1 NXT = 1,000 internal sats. Conversions move NXT and sats to and from the public reserve wallet (NXT-PUBLIC-RESERVE) with a 0.5% fee retained by the reserve. Service fees are paid in internal sats to the public reserve. No external Bitcoin or US-dollar settlement is asserted. New financial operations are publicly recorded by wallet address.";
/** Services whose fee is posted as a public payer -> public reserve record in sats.
 * Each kind is charged atomically with the action it pays for; it is never quoted
 * or posted on its own through the general financial interface. */
export const SERVICE_FEE_KINDS = ["api_key", "file_upload", "document_create"] as const;
export type ServiceFeeKind = typeof SERVICE_FEE_KINDS[number];
/** Paid content reads: reader -> creator, with a fixed share to the public reserve.
 * Founder-approved split (29 Nov 2026): 90% creator, 10% public reserve. Each read
 * is charged atomically with the access it grants; never quoted on its own. */
export const PAID_READ_KINDS = ["document_read"] as const;
export type PaidReadKind = typeof PAID_READ_KINDS[number];
export const PAID_READ_SELLER_BASIS_POINTS = 9000n;
/** Exact split. The creator share rounds down, so it never exceeds 90%; the
 * remainder (at least 1 sat) goes to the public reserve. Nothing is burned. */
export function paidReadSplit(amountUnits: bigint) {
  if (amountUnits <= 0n) throw new Error("Enter a positive exact-unit amount");
  const seller = amountUnits * PAID_READ_SELLER_BASIS_POINTS / 10_000n;
  if (seller <= 0n) throw new Error("Amount is too small to pay the creator");
  return { seller, reserve: amountUnits - seller };
}
/** Versioned conversion profile: the public reserve is the counterparty for both assets. */
export const TREASURY_SWAP_PROFILE = "treasury_reserve_v1";
export const SWAP_FEE_BASIS_POINTS = 50n;
/** The public reserve: a dedicated account that belongs to the project's users,
 * not to any person. It cannot sign in; it only moves through verified swaps,
 * treasury-funded rewards and publicly recorded transfers into it. */
export const PUBLIC_RESERVE_USER_ID = "00000000-0000-4000-8000-0000005e5e7e";
export const PUBLIC_RESERVE_USERNAME = "orbital-public-reserve";
export const PUBLIC_RESERVE_ADDRESS = "NXT-PUBLIC-RESERVE";
/** Exact quote for a treasury-reserve conversion. The fee (rounded up) is retained
 * by the reserve in the output asset; total NXT and total sats are conserved. */
export function treasurySwapQuote(direction: "nxt_to_sats" | "sats_to_nxt", amountUnits: bigint) {
  if (amountUnits <= 0n) throw new Error("Enter a positive exact-unit amount");
  if (direction === "nxt_to_sats" && amountUnits % 100_000n) throw new Error("NXT conversion must produce a whole internal sat");
  const gross = direction === "nxt_to_sats" ? amountUnits / 100_000n : amountUnits * 100_000n;
  const fee = (gross * SWAP_FEE_BASIS_POINTS + 9_999n) / 10_000n;
  const net = gross - fee;
  if (net <= 0n) throw new Error("Amount is too small to convert after the 0.5% reserve fee");
  return { gross, fee, net, feeAsset: direction === "nxt_to_sats" ? "SATS" as const : "NXT" as const };
}
export const exactUnits = z.string().max(30).regex(/^(0|[1-9]\d*)$/);
export const positiveUnits = exactUnits.refine(v => v !== "0", "Enter a positive exact-unit amount");
const id = z.string().uuid();
export const financeIntentSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("transfer"), asset: z.enum(["NXT", "SATS"]), recipient: z.string().regex(/^NXT-[A-Z0-9-]{4,80}$/), amountUnits: positiveUnits }).strict(),
  z.object({ operation: z.literal("swap"), direction: z.enum(["nxt_to_sats", "sats_to_nxt"]), amountUnits: positiveUnits }).strict(),
  z.object({ operation: z.literal("stake"), amountSats: positiveUnits, lockDays: z.union([z.literal(7), z.literal(14), z.literal(30), z.literal(90), z.literal(180), z.literal(365)]) }).strict(),
  z.object({ operation: z.literal("claim"), stakeId: z.number().int().positive(), retireLinkedWnusd: z.boolean() }).strict(),
  z.object({ operation: z.literal("mint"), amountSats: positiveUnits, ratioPositionId: id }).strict(),
  z.object({ operation: z.literal("redeem"), positionId: id, returnUnits8: positiveUnits }).strict(),
  // Service fee in internal sats. `reference` is a SHA-256 commitment to the paid action,
  // so the public record binds the action without publishing its private fields.
  z.object({ operation: z.literal("fee"), service: z.enum(SERVICE_FEE_KINDS), amountUnits: positiveUnits,
    reference: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  // Paid read in internal sats: payer -> seller (creator) and public reserve, split exactly.
  z.object({ operation: z.literal("purchase"), service: z.enum(PAID_READ_KINDS), amountUnits: positiveUnits,
    seller: z.string().regex(/^NXT-[A-Z0-9-]{4,80}$/), reference: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);
export type FinanceIntent = z.infer<typeof financeIntentSchema>;
export type FinanceState = {
  version: 1; notice: string; walletAddress: string; nxtUnits8: string; internalSats: string;
  isFounder: boolean;
  stakes: { id: number; address: string; amountSats: string; nxtYield: string; status: string;
    maturesAt: string; matured: boolean; snapshotHash: string; reviewed: boolean;
    linkedWnusd: string; reason: string | null }[];
  positions: { id: string; stakeId: number | null; collateralSats: string; issuanceUnits8: string;
    outstandingUnits8: string; status: string; reviewed: boolean }[];
};
export type FinanceQuote = {
  quoteId: string; expiresAt: string; intent: FinanceIntent;
  effects: { address: string; asset: "NXT" | "SATS" | "WNUSD"; deltaUnits: string }[];
  notice: string;
  protocolIssuance?: FinanceRecord["terms"]["protocolIssuance"];
};
const address = z.string().regex(/^NXT-[A-Z0-9-]{4,80}$/);
const asset = z.enum(["NXT", "SATS", "WNUSD"]);
const signedUnits = z.string().max(31).regex(/^(0|-?[1-9]\d*)$/);
export const NXT_ISSUANCE_CAP_UNITS = "2100000000000000000";
const protocolIssuanceSchema = z.object({
  profile: z.literal("positive_wallet_balances_and_locks_v1"),
  rewardUnits: positiveUnits, circulationBeforeUnits: exactUnits,
  circulationAfterUnits: positiveUnits, capUnits: z.literal(NXT_ISSUANCE_CAP_UNITS),
}).strict();
export const financeRecordSchema = z.object({
  version: z.literal(1), domain: z.literal(FINANCE_DOMAIN), receiptId: id,
  operation: z.enum(["transfer", "swap", "stake", "claim", "mint", "redeem", "reconcile", "fee", "purchase"]),
  recordedAt: z.string().datetime(),
  from: address, to: address.nullable(),
  amountUnits: positiveUnits, asset, feeUnits: exactUnits,
  effects: z.array(z.object({ address, asset, deltaUnits: signedUnits }).strict()).max(12),
  authorisation: z.object({
    kind: z.literal("authenticated_wallet_owner"),
    requestDigest: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
  terms: z.object({
    internalSatsPerNxt: z.literal("1000"),
    externalSettlement: z.literal(false),
    collateralSats: exactUnits.optional(),
    issuanceUnits8: exactUnits.optional(),
    returnedUnits8: exactUnits.optional(),
    releasedSats: exactUnits.optional(),
    originalCollateralSats: exactUnits.optional(),
    originalIssuanceUnits8: exactUnits.optional(),
    previouslyReturnedUnits8: exactUnits.optional(),
    previouslyReleasedSats: exactUnits.optional(),
    historicalReconciliation: z.literal(true).optional(),
    historicalReviewCommitment: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    protocolIssuance: protocolIssuanceSchema.optional(),
    swapProfile: z.literal(TREASURY_SWAP_PROFILE).optional(),
    counterparty: address.optional(),
    feeAsset: z.enum(["NXT", "SATS"]).optional(),
    feeBasisPoints: z.literal("50").optional(),
    rewardWaived: z.literal(true).optional(),
    serviceFee: z.object({ service: z.enum(SERVICE_FEE_KINDS), reference: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
    paidRead: z.object({ service: z.enum(PAID_READ_KINDS), reference: z.string().regex(/^[a-f0-9]{64}$/),
      sellerBasisPoints: z.literal("9000"), reserve: z.literal(PUBLIC_RESERVE_ADDRESS) }).strict().optional(),
  }).strict(),
}).strict().superRefine((r, ctx) => {
  const swap = r.terms.swapProfile !== undefined;
  const fee = r.operation === "fee", purchase = r.operation === "purchase";
  if (swap !== (r.terms.counterparty !== undefined) || swap !== (r.terms.feeAsset !== undefined) ||
      swap !== (r.terms.feeBasisPoints !== undefined) || (!swap && !fee && !purchase && r.feeUnits !== "0") ||
      (swap && r.operation !== "swap") || (r.terms.rewardWaived && r.operation !== "claim"))
    ctx.addIssue({ code: "custom", message: "Fee and conversion terms belong only to a versioned treasury conversion" });
  if (fee !== (r.terms.serviceFee !== undefined) ||
      (fee && (r.asset !== "SATS" || r.feeUnits !== r.amountUnits || r.to !== PUBLIC_RESERVE_ADDRESS)))
    ctx.addIssue({ code: "custom", message: "Service fee terms belong only to a sats fee paid to the public reserve" });
  if (purchase !== (r.terms.paidRead !== undefined) ||
      (purchase && (r.asset !== "SATS" || !r.to || r.to === PUBLIC_RESERVE_ADDRESS || r.to === r.from)))
    ctx.addIssue({ code: "custom", message: "Paid-read terms belong only to a sats payment to a creator with a public reserve share" });
});
export type FinanceRecord = z.infer<typeof financeRecordSchema>;
export const financeQuoteInput = z.object({ intent: financeIntentSchema, confirmPublic: z.literal(true) }).strict();
export const financePostInput = z.object({ quoteId: id, requestId: id, confirmPublic: z.literal(true) }).strict();
export const financeReviewInput = z.object({
  stakeId: z.number().int().positive(), snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  evidence: z.string().trim().min(20).max(2000), rewardFundingAddress: address.optional(),
  // protocol_issuance is retained only so older review records still parse;
  // new reviews refuse it because reward creation is retired.
  rewardSource: z.enum(["funded_wallet", "protocol_issuance", "waived"]).default("funded_wallet"),
  confirmInternalIssuance: z.literal(true), confirmPublic: z.literal(true),
}).strict().superRefine((v, ctx) => {
  if (v.rewardSource === "funded_wallet" && !v.rewardFundingAddress ||
      v.rewardSource === "protocol_issuance" && v.rewardFundingAddress !== undefined)
    ctx.addIssue({ code: "custom", message: "Choose exactly one reward source", path: ["rewardFundingAddress"] });
});
export const financeCanonical = portableCanonical;
export function decimalUnits(value: string): bigint {
  if (!/^(0|[1-9]\d{0,21})(\.\d{1,8})?$/.test(value)) throw new Error("Invalid exact decimal amount");
  const [whole, part = ""] = value.split(".");
  return BigInt(whole) * 100_000_000n + BigInt(part.padEnd(8, "0"));
}
export function unitsDecimal(units: bigint): string {
  const negative = units < 0n;
  const n = negative ? -units : units;
  return `${negative ? "-" : ""}${n / 100_000_000n}.${(n % 100_000_000n).toString().padStart(8, "0")}`;
}
export type FinanceEvidence = {
  version: 1; kind: "internal_finance"; record: FinanceRecord; nonce: string;
  block: { version: 1; blockNumber: number; receiptId: string; commitment: string; previousHash: string; hash: string };
} | AdapterEvidence;
export async function verifyFinanceEvidence(input: unknown) {
  if (input && typeof input === "object" && "version" in input && input.version === 2) return verifyAdapterEvidence(input);
  const envelope = z.object({
    version: z.literal(1), kind: z.literal("internal_finance"), record: financeRecordSchema,
    nonce: z.string().regex(/^[a-f0-9]{64}$/),
    block: z.object({
      version: z.literal(1), blockNumber: z.number().int().nonnegative(), receiptId: id,
      commitment: z.string().regex(/^[a-f0-9]{64}$/), previousHash: z.string().regex(/^[a-f0-9]{64}$/),
      hash: z.string().regex(/^[a-f0-9]{64}$/),
    }).strict(),
  }).strict().parse(input);
  const hash = async (v: unknown) => Array.from(new Uint8Array(await globalThis.crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(financeCanonical(v)),
  )), b => b.toString(16).padStart(2, "0")).join("");
  const { hash: actual, ...unsigned } = envelope.block;
  if (envelope.record.receiptId !== envelope.block.receiptId ||
      await hash({ nonce: envelope.nonce, receipt: envelope.record }) !== envelope.block.commitment ||
      await hash(unsigned) !== actual) throw new Error("Financial record commitment or block linkage does not match");
  const record = envelope.record;
  if (record.operation !== "transfer" && record.operation !== "fee" && record.operation !== "purchase" && record.to !== null) throw new Error("Unexpected recipient for a non-transfer operation");
  if (record.operation === "fee") {
    if (record.to !== PUBLIC_RESERVE_ADDRESS || record.from === PUBLIC_RESERVE_ADDRESS || record.asset !== "SATS" ||
        !record.terms.serviceFee || record.feeUnits !== record.amountUnits || record.effects.length !== 2 ||
        record.effects[0].address !== record.from || record.effects[1].address !== record.to ||
        record.effects.some(e => e.asset !== "SATS") ||
        record.effects[0].deltaUnits !== `-${record.amountUnits}` ||
        record.effects[1].deltaUnits !== record.amountUnits) throw new Error("Service fee arithmetic does not match");
  }
  if (record.operation === "purchase") {
    let split: ReturnType<typeof paidReadSplit>;
    try { split = paidReadSplit(BigInt(record.amountUnits)); } catch { throw new Error("Paid-read amount is invalid"); }
    const e = record.effects;
    if (!record.terms.paidRead || record.asset !== "SATS" || !record.to || record.from === PUBLIC_RESERVE_ADDRESS ||
        record.feeUnits !== split.reserve.toString() || e.length !== 3 || e.some(x => x.asset !== "SATS") ||
        e[0].address !== record.from || e[0].deltaUnits !== `-${record.amountUnits}` ||
        e[1].address !== record.to || e[1].deltaUnits !== split.seller.toString() ||
        e[2].address !== PUBLIC_RESERVE_ADDRESS || e[2].deltaUnits !== split.reserve.toString())
      throw new Error("Paid-read split arithmetic does not match");
  }
  if (record.operation === "transfer") {
    if (record.asset === "WNUSD" || !record.to || record.to === record.from || record.effects.length !== 2 ||
        record.effects[0].address !== record.from || record.effects[1].address !== record.to ||
        record.effects.some(e => e.asset !== record.asset) ||
        record.effects[0].deltaUnits !== `-${record.amountUnits}` ||
        record.effects[1].deltaUnits !== record.amountUnits) throw new Error("Transfer arithmetic does not match");
  }
  const equalEffects = (expected: FinanceRecord["effects"]) => {
    const sorted = (effects: FinanceRecord["effects"]) => [...effects].sort((a, b) =>
      financeCanonical(a).localeCompare(financeCanonical(b)));
    if (financeCanonical(sorted(record.effects)) !== financeCanonical(sorted(expected))) throw new Error("Financial effects do not match the recorded terms");
  };
  if (record.operation === "swap" && record.terms.swapProfile === TREASURY_SWAP_PROFILE) {
    const t = record.terms, cp = t.counterparty!;
    const direction = record.asset === "NXT" ? "nxt_to_sats" as const : "sats_to_nxt" as const;
    let q: ReturnType<typeof treasurySwapQuote>;
    try { q = treasurySwapQuote(direction, BigInt(record.amountUnits)); }
    catch { throw new Error("Treasury conversion amount is invalid"); }
    if (cp !== PUBLIC_RESERVE_ADDRESS || cp === record.from || record.asset === "WNUSD" || t.feeAsset !== q.feeAsset || record.feeUnits !== q.fee.toString())
      throw new Error("Treasury conversion fee or counterparty does not match");
    const paid = record.asset, received = paid === "NXT" ? "SATS" : "NXT";
    equalEffects([
      { address: record.from, asset: paid, deltaUnits: `-${record.amountUnits}` },
      { address: cp, asset: paid, deltaUnits: record.amountUnits },
      { address: record.from, asset: received, deltaUnits: q.net.toString() },
      { address: cp, asset: received, deltaUnits: `-${q.net}` },
    ]);
  } else if (record.operation === "swap") {
    if (record.effects.length !== 2 || record.effects.some(e => e.address !== record.from)) throw new Error("Invalid swap effects");
    const nxt = record.effects.find(e => e.asset === "NXT"), sats = record.effects.find(e => e.asset === "SATS");
    if (!nxt || !sats || BigInt(nxt.deltaUnits) * 1000n + BigInt(sats.deltaUnits) * 100_000_000n !== 0n ||
        BigInt(nxt.deltaUnits) === 0n ||
        record.asset !== "NXT" && record.asset !== "SATS" ||
        (record.asset === "NXT" ? nxt.deltaUnits : sats.deltaUnits) !== `-${record.amountUnits}`) {
      throw new Error("Swap does not preserve 1 NXT = 1,000 internal sats");
    }
  }
  if (record.operation === "mint") {
    const c = record.terms.collateralSats, i = record.terms.issuanceUnits8;
    if (!c || !i || BigInt(c) <= 0n || BigInt(i) <= 0n || record.asset !== "SATS" || record.amountUnits !== c) throw new Error("Invalid WNUSD issuance terms");
    if (!record.terms.originalCollateralSats || !record.terms.originalIssuanceUnits8 ||
        BigInt(record.terms.originalCollateralSats) <= 0n ||
        BigInt(i) !== BigInt(c) * BigInt(record.terms.originalIssuanceUnits8) / BigInt(record.terms.originalCollateralSats)) {
      throw new Error("WNUSD mint does not preserve the reviewed reference ratio");
    }
    equalEffects([{ address: record.from, asset: "SATS", deltaUnits: `-${c}` }, { address: record.from, asset: "WNUSD", deltaUnits: i }]);
  }
  if (record.operation === "redeem") {
    const t = record.terms;
    if ([t.originalCollateralSats, t.originalIssuanceUnits8, t.previouslyReturnedUnits8,
      t.previouslyReleasedSats, t.returnedUnits8, t.releasedSats, t.collateralSats, t.issuanceUnits8].some(v => v === undefined)) throw new Error("Incomplete WNUSD redemption terms");
    const c = BigInt(t.originalCollateralSats!), i = BigInt(t.originalIssuanceUnits8!),
      beforeI = BigInt(t.previouslyReturnedUnits8!), beforeC = BigInt(t.previouslyReleasedSats!),
      returned = BigInt(t.returnedUnits8!), released = BigInt(t.releasedSats!);
    if (i <= 0n || c <= 0n || returned <= 0n || released <= 0n || beforeI + returned > i ||
        beforeC !== c * beforeI / i || beforeC + released !== c * (beforeI + returned) / i ||
        BigInt(t.collateralSats!) !== c - beforeC - released || BigInt(t.issuanceUnits8!) !== i - beforeI - returned ||
        record.asset !== "WNUSD" || record.amountUnits !== returned.toString()) throw new Error("WNUSD redemption does not preserve its original ratio");
    equalEffects([{ address: record.from, asset: "WNUSD", deltaUnits: `-${returned}` }, { address: record.from, asset: "SATS", deltaUnits: released.toString() }]);
  }
  if (record.operation === "claim") {
    const sats = record.effects.filter(e => e.asset === "SATS");
    const wn = record.effects.filter(e => e.asset === "WNUSD");
    const nxt = record.effects.filter(e => e.asset === "NXT");
    const issuance = record.terms.protocolIssuance;
    const validReward = record.terms.rewardWaived ? nxt.length === 0 && !issuance : issuance
      ? nxt.length === 1 && nxt[0].address === record.from && nxt[0].deltaUnits === issuance.rewardUnits &&
        BigInt(issuance.circulationBeforeUnits) + BigInt(issuance.rewardUnits) === BigInt(issuance.circulationAfterUnits) &&
        BigInt(issuance.circulationAfterUnits) <= BigInt(NXT_ISSUANCE_CAP_UNITS)
      : nxt.length === 0 || nxt.length === 2 &&
        nxt.reduce((n, e) => n + BigInt(e.deltaUnits), 0n) === 0n &&
        nxt.some(e => e.address === record.from && BigInt(e.deltaUnits) > 0n) &&
        nxt.some(e => e.address !== record.from && BigInt(e.deltaUnits) < 0n);
    if (!record.terms.historicalReconciliation || !record.terms.historicalReviewCommitment ||
        record.asset !== "SATS" || sats.length !== 1 || sats[0].address !== record.from ||
        sats[0].deltaUnits !== record.amountUnits || wn.length > 1 ||
        wn.length === 1 && (wn[0].address !== record.from ||
          wn[0].deltaUnits !== `-${record.terms.issuanceUnits8}` ||
          record.terms.collateralSats !== record.amountUnits) ||
        !validReward) {
      throw new Error("Principal, linked WNUSD or funded NXT reward effects do not match");
    }
  }
  if (record.operation !== "claim" && record.terms.protocolIssuance)
    throw new Error("Protocol reward issuance is only supported for reviewed claims");
  if (record.operation === "stake" || record.operation === "reconcile") throw new Error("This financial operation has no supported local arithmetic profile");
  return {
    record, block: envelope.block, integrity: "commitment_and_record_checked" as const,
    authorisation: "service_assertion_not_independent_signature" as const,
    authoritativeHistoryConfirmed: false as const,
    notice: "Checks the supplied financial record, commitment and bounded arithmetic locally. The service asserts authenticated authorisation; this is not an independent wallet signature, checkpoint, consensus or external settlement.",
  };
}
