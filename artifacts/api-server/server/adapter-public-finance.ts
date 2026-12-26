import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  ADAPTER_FINANCE_DOMAIN, adapterRecordSchema, verifyAdapterEvidence,
  type AdapterRecord, type AdapterEvidence,
} from "@shared/adapter-finance";
import { appendMonetaryReceipt, monetaryDigest, ownedMonetaryReceipts, reviewMonetarySegment, readMonetarySegment } from "./monetary-verification";
import { bundleValuation, decimalUnits8, formatUnits8 } from "./bundle-valuation";

type Tx = { execute: (query: any) => Promise<any> };
export const PUBLIC_ADAPTER_ACTION = "monetary_public_adapter_v2";
const rows = async (tx: Tx, q: any) => (await tx.execute(q)).rows as any[];

/** Only private, authoritatively reconstructed adapter receipts may be projected.
 * Never serialize source objects or spread them into a public record. */
async function projection(tx: Tx, sourceId: string, receiptId: string, checkedStakingSource?: unknown): Promise<AdapterRecord> {
  const saved = await rows(tx, sql`SELECT user_id,action,details FROM audit_logs WHERE id=${sourceId}
    AND action IN ('monetary_receipt_v1','monetary_staking_receipt_v2') AND status='success'`);
  if (saved.length !== 1) throw new Error("Exact private adapter receipt missing");
  const { user_id: owner, action, details: d } = saved[0];
  if (checkedStakingSource !== undefined) {
    // Only the private ancestor checker supplies this, after source and private
    // inclusion verification. Avoid recursively verifying the same ancestry.
    if (action !== "monetary_staking_receipt_v2" || monetaryDigest(checkedStakingSource) !== monetaryDigest(d.receipt.source)) throw new Error("Checked staking source mismatch");
  } else {
    const checked = await ownedMonetaryReceipts(tx, owner, sourceId);
    if (checked.length !== 1 || checked[0].inclusion !== "verified") throw new Error("Authoritative adapter evidence requires reconciliation");
  }
  const wallet = await rows(tx, sql`SELECT address FROM wallets WHERE user_id=${owner}`);
  if (wallet.length !== 1) throw new Error("Ambiguous financial address");
  const from = wallet[0].address, effects: AdapterRecord["effects"] = [];
  const add = (address: string, asset: "NXT" | "SATS" | "WNUSD", account: AdapterRecord["effects"][number]["account"], n: bigint) => {
    if (n !== 0n) effects.push({ address, asset, account, deltaUnits: String(n) });
  };
  const common = {
    version: 2, domain: ADAPTER_FINANCE_DOMAIN, receiptId, from, to: null, feeUnits: "0",
    sourceCommitment: d.commitment, effects,
  };
  if (action === "monetary_receipt_v1") {
    const r = d.receipt, s = r.source;
    const posted = await rows(tx, sql`SELECT details FROM audit_logs WHERE user_id=${owner}
      AND action='spectral_bundle_nxt_posted' AND details->>'receiptId'=${sourceId} AND status='success'`);
    if (posted.length !== 1 || posted[0].details.confirmPublic !== true) throw new Error("No prospective bundle disclosure");
    const n = BigInt(s.amountUnits), issuance = BigInt(s.issuance.amountUnits);
    const quote = bundleValuation(n, formatUnits8(BigInt(posted[0].details.valuationQuote.btcUsdUnits8)));
    if (String(quote.satsEquivalent) !== String(s.terms.totalSatsEquivalent) ||
        decimalUnits8(quote.issuance) !== issuance || decimalUnits8(s.terms.colRatioPct) !== 15_000_000_000n ||
        decimalUnits8(quote.btcUsd) !== decimalUnits8(s.terms.btcUsdAtMint) ||
        decimalUnits8(quote.usd) !== decimalUnits8(s.terms.totalUsdValue)) throw new Error("Authoritative bundle valuation mismatch");
    add(from, "NXT", "available", -n); add(from, "NXT", "bundle_collateral", n);
    add(from, "WNUSD", "available", issuance);
    return adapterRecordSchema.parse({ ...common,
      authorisation: { kind: "authenticated_wallet_owner", requestDigest: monetaryDigest({requestId:r.requestId,nxtUnits:s.amountUnits}) },
      operation: "bundle", recordedAt: r.createdAt,
      amountUnits: s.amountUnits, asset: "NXT", terms: {
        internalSatsPerNxt: "1000", externalSettlement: false,
        btcUsdUnits8: posted[0].details.valuationQuote.btcUsdUnits8,
        satsEquivalent: String(s.terms.totalSatsEquivalent), issuanceUnits8: String(issuance),
        collateralRatioPercent: "150", rounding: "nonnegative-half-up", satsCustody: "0", runeCustody: "0",
      } });
  }
  const s = d.receipt.source;
  if (s.confirmPublic !== true) throw new Error("No prospective staking disclosure");
  // Older approvals were funded by the reviewer; newer ones may name the public reserve.
  const fundingUser = s.authorisation.plan?.rewardFundingUserId ?? s.authorisation.reviewerId;
  const funding = await rows(tx, sql`SELECT address FROM wallets WHERE user_id=${fundingUser}`);
  if (funding.length !== 1) throw new Error("Ambiguous funding address");
  let parentCommitment: string | null = null;
  if (s.parentId) {
    const parent = await rows(tx, sql`SELECT details->>'commitment' AS commitment FROM audit_logs
      WHERE id=${s.parentId} AND user_id=${owner} AND action='monetary_staking_receipt_v2' AND status='success'`);
    if (parent.length !== 1) throw new Error("Staking ancestor missing");
    parentCommitment = parent[0].commitment;
  }
  const p = BigInt(s.principalDelta), f = BigInt(s.fundingUnits), r = BigInt(s.rewardUnits), penalty = BigInt(s.penaltyUnits);
  add(from, "SATS", "available", p); add(from, "SATS", "principal_escrow", -p);
  add(funding[0].address, "NXT", "available", -f); add(from, "NXT", "available", r);
  add(from, "NXT", "reward_escrow", f - r - penalty); add(from, "NXT", "treasury", penalty);
  const state = (v: any) => v ? {
    amountSats: v.amountSats, lockDays: v.lockDays, maturesAt: v.maturesAt, rewardUnits: v.rewardUnits, status: v.status,
  } : null;
  return adapterRecordSchema.parse({ ...common,
    authorisation: {kind:"authenticated_wallet_owner",requestDigest:monetaryDigest({
      requestId:s.requestId,approvalId:s.approvalId,intent:s.intent,maximumPenaltyUnits:s.maximumPenaltyUnits??null,
    })},
    operation: s.intent.operation === "claim" ? "staking_claim" : s.intent.operation,
    recordedAt: s.at, amountUnits: s.after.amountSats, asset: "SATS", terms: {
      internalSatsPerNxt: "1000", externalSettlement: false,
      before: state(s.before.stake), after: state(s.after), fundingAddress: funding[0].address,
      principalDelta: s.principalDelta, fundingUnits: s.fundingUnits, rewardUnits: s.rewardUnits, penaltyUnits: s.penaltyUnits,
      maximumPenaltyUnits: s.maximumPenaltyUnits ?? null, parentCommitment,
      ...(s.rateSchedule ? { rateSchedule: s.rateSchedule } : {}),
    } });
}

/** Must run inside the adapter's original financial transaction. Any failure,
 * including the readback/arithmetic check, aborts balances and both receipts. */
export async function includeAdapterPublicReceipt(tx: Tx, owner: string, sourceId: string) {
  const receiptId = randomUUID(), record = await projection(tx, sourceId, receiptId);
  const included = await appendMonetaryReceipt(tx, receiptId, owner, record, PUBLIC_ADAPTER_ACTION);
  // resource_id is private source linkage; it is never exported.
  await tx.execute(sql`UPDATE audit_logs SET resource_id=${sourceId} WHERE id=${receiptId} AND action=${PUBLIC_ADAPTER_ACTION}`);
  const evidence = await adapterPublicEvidence(tx, receiptId);
  if (included.commitment !== evidence.block.commitment) throw new Error("Public receipt readback mismatch");
  return evidence;
}

export async function adapterPublicEvidence(tx: Tx, id: string, chain?: ReturnType<typeof reviewMonetarySegment>, checkedStakingSource?: unknown): Promise<AdapterEvidence> {
  const saved = await rows(tx, sql`SELECT resource_id,details FROM audit_logs WHERE id=${id}
    AND action=${PUBLIC_ADAPTER_ACTION} AND status='success'`);
  if (saved.length !== 1) throw new Error("Mandatory public adapter evidence unavailable");
  const d = saved[0].details, record = await projection(tx, saved[0].resource_id, id, checkedStakingSource);
  if (monetaryDigest(record) !== monetaryDigest(d.receipt)) throw new Error("Public projection differs from authoritative source");
  if (!chain) {
    chain = await readMonetarySegment(tx);
  }
  const included = chain.get(id);
  if (!included || included.body.commitment !== d.commitment || included.body.blockNumber !== d.blockNumber) throw new Error("Public inclusion mismatch");
  const evidence: AdapterEvidence = { version: 2, kind: "internal_finance", record, nonce: d.nonce, block: included.body };
  await verifyAdapterEvidence(evidence);
  return evidence;
}

export async function assertPublicStakingAncestor(tx: Tx, owner: string, sourceId: string, source: any, chain: ReturnType<typeof reviewMonetarySegment>) {
  if (source.confirmPublic !== true) return; // Old private history stays private.
  const saved = await rows(tx, sql`SELECT id FROM audit_logs WHERE user_id=${owner}
    AND action=${PUBLIC_ADAPTER_ACTION} AND resource_id=${sourceId} AND status='success'`);
  if (saved.length !== 1) throw new Error("Public staking ancestor requires reconciliation");
  await adapterPublicEvidence(tx, saved[0].id, chain, source);
}

/** A legacy retry remains private. A disclosed retry may never silently lose
 * its mandatory public evidence even if its original response was lost. */
export async function recoverAdapterPublicReceipt(tx: Tx, owner: string, sourceId: string, disclosed: boolean) {
  if (!disclosed) return undefined; // Legacy recovery never searches or upgrades disclosure.
  const saved = await rows(tx, sql`SELECT id FROM audit_logs WHERE user_id=${owner}
    AND action=${PUBLIC_ADAPTER_ACTION} AND resource_id=${sourceId} AND status='success'`);
  if (saved.length !== 1) throw new Error("Mandatory public receipt needs reconciliation");
  return adapterPublicEvidence(tx, saved[0].id);
}
