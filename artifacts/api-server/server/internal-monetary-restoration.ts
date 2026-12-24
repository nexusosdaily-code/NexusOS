import { z } from "zod";

// Pure proposal validation only. This module cannot post, sign, debit, burn,
// redeem, approve or release anything. The posting adapter must independently
// re-read and lock the evidence before using an approved proposal.
const units = z.string().max(30).regex(/^(0|[1-9]\d*)$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const source = z.object({
  kind: z.enum(["registration_grant", "internal_conversion", "internal_transfer", "historical_restore"]),
  reference: z.string().min(1).max(160),
  digest,
}).strict();

export const historicalRestorationProposalSchema = z.object({
  version: z.literal(1),
  kind: z.literal("historical_internal_reconciliation"),
  stakeId: z.number().int().positive(),
  snapshotHash: digest,
  principalSats: units,
  rewardNxtUnits8: units,
  priorStatus: z.enum(["active", "claimed"]),
  principalReturnRecorded: z.boolean(),
  sourceEvidence: z.array(source).min(1).max(100),
  restrictions: z.object({
    accountActive: z.boolean(),
    outgoingHeld: z.boolean(),
  }).strict(),
  linkedWnusd: z.array(z.object({
    positionId: z.string().uuid(),
    issuanceEvidenceHash: digest,
    // These are exact WNUSD units, not a USD price or nominal sats valuation.
    outstandingUnits8: units,
    proposedRepaymentUnits8: units,
    availableUnits8: units,
    otherClaimsUnresolved: z.boolean(),
    resolution: z.enum(["retain_encumbrance", "repay_for_release"]),
  }).strict()).max(100),
}).strict();

export type HistoricalRestorationProposal = z.infer<typeof historicalRestorationProposalSchema>;

const positiveUnits = units.refine(value => BigInt(value) > 0n, "Amount must be positive");
export const originalRatioRedemptionSchema = z.object({
  version: z.literal(1),
  mode: z.literal("original_position_ratio"),
  positionId: z.string().uuid(),
  snapshotHash: digest,
  originalCollateralSats: positiveUnits,
  originalIssuanceUnits8: positiveUnits,
  previouslyReturnedUnits8: units,
  previouslyReleasedSats: units,
  returnUnits8: positiveUnits,
}).strict();

/**
 * Exact quotation, NOT an approval or posting capability.
 *
 * Released collateral is floor(C * totalReturned / originalIssuance). Using
 * the cumulative total preserves the original ratio across partial returns,
 * rather than rounding each fragment independently. The final return releases
 * the remainder exactly. Account, ownership, claim provenance, actual balance,
 * encumbrance and staking-lock checks belong in the transactional adapter.
 */
export function quoteOriginalRatioRedemption(input: unknown) {
  const p = originalRatioRedemptionSchema.parse(input);
  const collateral = BigInt(p.originalCollateralSats);
  const issued = BigInt(p.originalIssuanceUnits8);
  const priorReturned = BigInt(p.previouslyReturnedUnits8);
  const priorReleased = BigInt(p.previouslyReleasedSats);
  const returned = BigInt(p.returnUnits8);
  if (priorReturned > issued || priorReleased > collateral) {
    throw new Error("Historical return exceeds original position");
  }
  if (priorReleased !== collateral * priorReturned / issued) {
    throw new Error("Prior collateral release does not match the original ratio");
  }
  const totalReturned = priorReturned + returned;
  if (totalReturned > issued) throw new Error("Return exceeds outstanding WNUSD");
  const totalReleased = collateral * totalReturned / issued;
  const release = totalReleased - priorReleased;
  if (release === 0n) throw new Error("Return is too small to release one internal sat; combine units");
  return {
    version: 1 as const,
    mode: "original_position_ratio" as const,
    positionId: p.positionId,
    snapshotHash: p.snapshotHash,
    returnUnits8: returned.toString(),
    releaseInternalSats: release.toString(),
    totalReturnedUnits8: totalReturned.toString(),
    totalReleasedSats: totalReleased.toString(),
    remainingUnits8: (issued - totalReturned).toString(),
    remainingCollateralSats: (collateral - totalReleased).toString(),
    rounding: "cumulative_floor_final_remainder" as const,
    externalSettlement: false as const,
    executionAuthorised: false as const,
  };
}

/** A proposal can be reviewable without being authorised or executable. */
export function assessHistoricalRestoration(input: unknown) {
  const plan = historicalRestorationProposalSchema.parse(input);
  const reasons: string[] = [];
  if (plan.priorStatus !== "active" || plan.principalReturnRecorded) {
    reasons.push("Principal already claimed or return recorded; duplicate release prohibited");
  }
  if (!plan.restrictions.accountActive || plan.restrictions.outgoingHeld) {
    reasons.push("Account-specific restriction must remain effective");
  }
  const seen = new Set<string>();
  for (const position of plan.linkedWnusd) {
    if (seen.has(position.positionId)) reasons.push("Duplicate linked WNUSD position");
    seen.add(position.positionId);
    const outstanding = BigInt(position.outstandingUnits8);
    const repayment = BigInt(position.proposedRepaymentUnits8);
    if (position.otherClaimsUnresolved) reasons.push("Linked WNUSD has unresolved claims");
    if (position.resolution === "retain_encumbrance") {
      // Even an apparent zero needs explicit resolution of the position:
      // a cached balance alone cannot cancel a historical claim.
      reasons.push("Linked WNUSD encumbrance retained; principal release unavailable");
      if (repayment !== 0n) reasons.push("Retained encumbrance cannot include a repayment");
    } else {
      if (repayment !== outstanding) reasons.push("WNUSD repayment must exactly resolve the outstanding claim");
      if (repayment > BigInt(position.availableUnits8)) reasons.push("Insufficient available WNUSD for proposed repayment");
    }
  }
  return {
    version: 1 as const,
    stakeId: plan.stakeId,
    snapshotHash: plan.snapshotHash,
    conversion: { internalSatsPerNxt: "1000", externalSettlement: false as const },
    status: reasons.length ? "unresolved" as const : "review_required" as const,
    reasons: [...new Set(reasons)],
    // A structurally complete draft is never a financial execution capability.
    executionAuthorised: false as const,
    founderApprovalRequired: true as const,
    originalHistoricalReceiptRecreated: false as const,
  };
}
