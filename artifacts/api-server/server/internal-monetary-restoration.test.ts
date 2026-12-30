import { describe, expect, it } from "vitest";
import { assessHistoricalRestoration, quoteOriginalRatioRedemption } from "./internal-monetary-restoration";

const hash = "a".repeat(64);
const proposal = () => ({
  version: 1, kind: "historical_internal_reconciliation", stakeId: 23,
  snapshotHash: hash, principalSats: "100000000", rewardNxtUnits8: "500000000000",
  priorStatus: "active", principalReturnRecorded: false,
  sourceEvidence: [{ kind: "registration_grant", reference: "reviewed-allocation", digest: hash }],
  restrictions: { accountActive: true, outgoingHeld: false },
  linkedWnusd: [] as any[],
});
const position = () => ({
  positionId: "00000000-0000-4000-8000-000000000001", issuanceEvidenceHash: hash,
  outstandingUnits8: "100000000", proposedRepaymentUnits8: "100000000",
  availableUnits8: "100000000", otherClaimsUnresolved: false,
  resolution: "repay_for_release",
});

describe("historical internal monetary reconciliation proposals", () => {
  it("recognises internal grant evidence without demanding an external deposit", () => {
    expect(assessHistoricalRestoration(proposal())).toMatchObject({
      status: "review_required", executionAuthorised: false,
      conversion: { internalSatsPerNxt: "1000", externalSettlement: false },
      founderApprovalRequired: true, originalHistoricalReceiptRecreated: false,
    });
  });
  it.each(["claimed", "return_recorded"])("does not propose duplicate principal release: %s", mode => {
    const p = proposal();
    if (mode === "claimed") p.priorStatus = "claimed";
    else p.principalReturnRecorded = true;
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
  });
  it("preserves account holds", () => {
    const p = proposal(); p.restrictions.outgoingHeld = true;
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
  });
  it("requires exact available WNUSD repayment before a draft becomes reviewable", () => {
    const p = proposal(); p.linkedWnusd = [position()];
    expect(assessHistoricalRestoration(p).status).toBe("review_required");
    p.linkedWnusd[0].availableUnits8 = "99999999";
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
  });
  it("does not silently cancel retained or disputed WNUSD claims", () => {
    const p = proposal(); p.linkedWnusd = [{
      ...position(), resolution: "retain_encumbrance",
      proposedRepaymentUnits8: "0", outstandingUnits8: "0",
    }];
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
    p.linkedWnusd = [{ ...position(), otherClaimsUnresolved: true }];
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
  });
  it("rejects duplicated positions and mismatched repayment", () => {
    const p = proposal(); p.linkedWnusd = [position(), position()];
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
    p.linkedWnusd = [{ ...position(), proposedRepaymentUnits8: "1" }];
    expect(assessHistoricalRestoration(p).status).toBe("unresolved");
  });
  it.each(["1.5", "-1", "1e8", "01"])("rejects noncanonical exact units %s", amount => {
    expect(() => assessHistoricalRestoration({ ...proposal(), principalSats: amount })).toThrow();
  });
  it("rejects extra authority flags rather than allowing a draft to approve itself", () => {
    expect(() => assessHistoricalRestoration({ ...proposal(), approved: true })).toThrow();
  });
});

const redemption = () => ({
  version: 1, mode: "original_position_ratio",
  positionId: "00000000-0000-4000-8000-000000000001",
  snapshotHash: hash, originalCollateralSats: "100",
  originalIssuanceUnits8: "3", previouslyReturnedUnits8: "0",
  previouslyReleasedSats: "0", returnUnits8: "1",
});

describe("original-position WNUSD redemption arithmetic", () => {
  it("preserves the original ratio and releases the final rounding remainder", () => {
    const first = quoteOriginalRatioRedemption(redemption());
    expect(first.releaseInternalSats).toBe("33");
    const second = quoteOriginalRatioRedemption({
      ...redemption(), previouslyReturnedUnits8: first.totalReturnedUnits8,
      previouslyReleasedSats: first.totalReleasedSats,
    });
    expect(second.releaseInternalSats).toBe("33");
    const final = quoteOriginalRatioRedemption({
      ...redemption(), previouslyReturnedUnits8: second.totalReturnedUnits8,
      previouslyReleasedSats: second.totalReleasedSats,
    });
    expect(final).toMatchObject({
      releaseInternalSats: "34", remainingUnits8: "0",
      remainingCollateralSats: "0", executionAuthorised: false,
      externalSettlement: false,
    });
  });
  it("has the same total effect for one complete return as for partial returns", () => {
    expect(quoteOriginalRatioRedemption({
      ...redemption(), returnUnits8: "3",
    })).toMatchObject({ releaseInternalSats: "100", remainingUnits8: "0" });
  });
  it("retains exact digits above JavaScript's safe-integer range", () => {
    expect(quoteOriginalRatioRedemption({
      ...redemption(), originalCollateralSats: "9007199254740993",
      originalIssuanceUnits8: "100000000", returnUnits8: "100000000",
    }).releaseInternalSats).toBe("9007199254740993");
  });
  it("rejects inconsistent prior releases and excessive repayment", () => {
    expect(() => quoteOriginalRatioRedemption({
      ...redemption(), previouslyReturnedUnits8: "1", previouslyReleasedSats: "34",
    })).toThrow("Prior collateral release");
    expect(() => quoteOriginalRatioRedemption({
      ...redemption(), returnUnits8: "4",
    })).toThrow("exceeds outstanding");
  });
  it("rejects zero amounts and sub-sat releases rather than silently taking WNUSD", () => {
    expect(() => quoteOriginalRatioRedemption({
      ...redemption(), returnUnits8: "0",
    })).toThrow();
    expect(() => quoteOriginalRatioRedemption({
      ...redemption(), originalCollateralSats: "1", originalIssuanceUnits8: "100",
    })).toThrow("too small");
  });
  it("cannot accept an injected current price or authority flag", () => {
    expect(() => quoteOriginalRatioRedemption({
      ...redemption(), btcUsd: "100000",
    })).toThrow();
    expect(() => quoteOriginalRatioRedemption({
      ...redemption(), executionAuthorised: true,
    })).toThrow();
  });
  it("conserves small complete positions across every supported partial split", () => {
    // Independent integer/remainder reference: repeated addition, not the
    // quotation's multiplication/division expression.
    for (let collateral = 1; collateral <= 15; collateral++) {
      for (let issued = 1; issued <= collateral; issued++) {
        let quotient = 0, remainder = 0;
        let previousReturned = "0", previousReleased = "0";
        for (let part = 1; part <= issued; part++) {
          remainder += collateral;
          while (remainder >= issued) { quotient++; remainder -= issued; }
          const result = quoteOriginalRatioRedemption({
            ...redemption(), originalCollateralSats: String(collateral),
            originalIssuanceUnits8: String(issued), returnUnits8: "1",
            previouslyReturnedUnits8: previousReturned,
            previouslyReleasedSats: previousReleased,
          });
          expect(result.totalReleasedSats).toBe(String(quotient));
          previousReturned = result.totalReturnedUnits8;
          previousReleased = result.totalReleasedSats;
        }
        expect(previousReleased).toBe(String(collateral));
      }
    }
  });
});
