import { describe, it, expect } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { financeCanonical, financeQuoteInput, verifyFinanceEvidence, FINANCE_DOMAIN, type FinanceEvidence } from "@shared/internal-finance";
const digest = (v: unknown) => createHash("sha256").update(financeCanonical(v)).digest("hex");
function seal(e: FinanceEvidence) {
  e.block.commitment = digest({ nonce: e.nonce, receipt: e.record });
  const { hash: _, ...unsigned } = e.block;
  e.block.hash = digest(unsigned);
  return e;
}
function transfer(): FinanceEvidence {
  const receiptId = randomUUID();
  return seal({
    version: 1, kind: "internal_finance", nonce: "a".repeat(64),
    record: { version: 1, domain: FINANCE_DOMAIN, receiptId, operation: "transfer",
      recordedAt: "2026-11-27T00:00:00.000Z", from: "NXT-OWNER", to: "NXT-RECIPIENT",
      amountUnits: "9007199254740993", asset: "NXT", feeUnits: "0",
      effects: [{ address: "NXT-OWNER", asset: "NXT", deltaUnits: "-9007199254740993" },
        { address: "NXT-RECIPIENT", asset: "NXT", deltaUnits: "9007199254740993" }],
      authorisation: { kind: "authenticated_wallet_owner", requestDigest: "b".repeat(64) },
      terms: { internalSatsPerNxt: "1000", externalSettlement: false } },
    block: { version: 1, blockNumber: 2, receiptId, commitment: "", previousHash: "c".repeat(64), hash: "" },
  });
}
describe("offline public financial evidence", () => {
  function issuedClaim() {
    const e = transfer();
    e.record.operation = "claim"; e.record.asset = "SATS"; e.record.amountUnits = "800";
    e.record.to = null;
    e.record.effects = [{ address: e.record.from, asset: "SATS", deltaUnits: "800" },
      { address: e.record.from, asset: "NXT", deltaUnits: "200000000" }];
    e.record.terms = { ...e.record.terms, historicalReconciliation: true, historicalReviewCommitment: "d".repeat(64),
      protocolIssuance: { profile: "positive_wallet_balances_and_locks_v1", rewardUnits: "200000000",
        circulationBeforeUnits: "1000000000", circulationAfterUnits: "1200000000", capUnits: "2100000000000000000" } };
    return seal(e);
  }
  it("checks explicitly declared protocol issuance without calling it a supply audit or independent authentication", async () => {
    const result = await verifyFinanceEvidence(issuedClaim());
    expect(result.record.terms.protocolIssuance?.rewardUnits).toBe("200000000");
    expect(result.authoritativeHistoryConfirmed).toBe(false);
  });
  it("rejects rehashed reward, before/after, ceiling and source substitutions", async () => {
    const reward = issuedClaim(); reward.record.terms.protocolIssuance!.rewardUnits = "300000000";
    await expect(verifyFinanceEvidence(seal(reward))).rejects.toThrow();
    const before = issuedClaim(); before.record.terms.protocolIssuance!.circulationBeforeUnits = "900000000";
    await expect(verifyFinanceEvidence(seal(before))).rejects.toThrow();
    const over = issuedClaim(); over.record.terms.protocolIssuance!.circulationBeforeUnits = "2100000000000000000";
    over.record.terms.protocolIssuance!.circulationAfterUnits = "2100000000200000000";
    await expect(verifyFinanceEvidence(seal(over))).rejects.toThrow();
    const absent = issuedClaim(); delete absent.record.terms.protocolIssuance;
    await expect(verifyFinanceEvidence(seal(absent))).rejects.toThrow();
    const wrongOperation = transfer(); wrongOperation.record.terms.protocolIssuance = issuedClaim().record.terms.protocolIssuance;
    await expect(verifyFinanceEvidence(seal(wrongOperation))).rejects.toThrow();
  });
  it.each(["foo", "", "-1", "0", "01", "1e8", "9".repeat(31)])("rejects malformed or unsupported units without throwing outside validation: %s", amountUnits => {
    expect(financeQuoteInput.safeParse({ intent: { operation: "swap", direction: "sats_to_nxt", amountUnits }, confirmPublic: true }).success).toBe(false);
  });
  it("checks exact amounts beyond JS safe integer range without claiming signatures or authoritative history", async () => {
    const checked = await verifyFinanceEvidence(transfer());
    expect(checked.integrity).toBe("commitment_and_record_checked");
    expect(checked.authorisation).toBe("service_assertion_not_independent_signature");
    expect(checked.authoritativeHistoryConfirmed).toBe(false);
  });
  it.each(["nonce", "record", "block"] as const)("rejects an altered %s without a matching commitment", async key => {
    const e = transfer();
    if (key === "nonce") e.nonce = "d".repeat(64);
    else if (key === "record") e.record.amountUnits = "1";
    else e.block.previousHash = "d".repeat(64);
    await expect(verifyFinanceEvidence(e)).rejects.toThrow("does not match");
  });
  it("rejects synthetic identity leaks even if the container is rehashed", async () => {
    const e = transfer();
    (e.record as any).username = "PRIVATE-SYNTHETIC";
    await expect(verifyFinanceEvidence(seal(e))).rejects.toThrow();
  });
  it("rejects arithmetic substitutions even when all supplied hashes are internally consistent", async () => {
    const e = transfer(); e.record.effects[1].deltaUnits = "1";
    await expect(verifyFinanceEvidence(seal(e))).rejects.toThrow("arithmetic");
  });
  it("checks the founding swap rate and binds the displayed amount", async () => {
    const e = transfer(); Object.assign(e.record, {
      operation: "swap", to: null, asset: "NXT", amountUnits: "100000000",
      effects: [{ address: "NXT-OWNER", asset: "NXT", deltaUnits: "-100000000" },
        { address: "NXT-OWNER", asset: "SATS", deltaUnits: "1000" }],
    });
    await verifyFinanceEvidence(seal(e));
    e.record.amountUnits = "1";
    await expect(verifyFinanceEvidence(seal(e))).rejects.toThrow("1 NXT");
  });
  it("checks the original-ratio cumulative remainder on a final WNUSD redemption", async () => {
    const e = transfer(); Object.assign(e.record, {
      operation: "redeem", to: null, asset: "WNUSD", amountUnits: "1",
      effects: [{ address: "NXT-OWNER", asset: "WNUSD", deltaUnits: "-1" },
        { address: "NXT-OWNER", asset: "SATS", deltaUnits: "34" }],
      terms: { internalSatsPerNxt: "1000", externalSettlement: false,
        originalCollateralSats: "100", originalIssuanceUnits8: "3",
        previouslyReturnedUnits8: "2", previouslyReleasedSats: "66",
        returnedUnits8: "1", releasedSats: "34", collateralSats: "0", issuanceUnits8: "0" },
    });
    await verifyFinanceEvidence(seal(e));
    e.record.terms.releasedSats = "33"; e.record.effects[1].deltaUnits = "33"; e.record.terms.collateralSats = "1";
    await expect(verifyFinanceEvidence(seal(e))).rejects.toThrow("original ratio");
  });
  it("rejects an unsupported future financial operation rather than issuing a misleading pass", async () => {
    const e = transfer(); e.record.operation = "reconcile"; e.record.to = null;
    await expect(verifyFinanceEvidence(seal(e))).rejects.toThrow("no supported");
  });
});
