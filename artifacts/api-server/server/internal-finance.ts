import { randomUUID, createHash } from "node:crypto";
import type { Express, RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import {
  FINANCE_DOMAIN, FINANCE_NOTICE, TREASURY_SWAP_PROFILE, PUBLIC_RESERVE_ADDRESS, PUBLIC_RESERVE_USER_ID, PUBLIC_RESERVE_USERNAME, treasurySwapQuote, paidReadSplit, decimalUnits, unitsDecimal, financeCanonical,
  financeQuoteInput, financePostInput, financeReviewInput, financeRecordSchema, financeIntentSchema,
  type FinanceIntent, type ServiceFeeKind, type PaidReadKind, type FinanceRecord, type FinanceState, type FinanceEvidence,
} from "@shared/internal-finance";
import { quoteOriginalRatioRedemption } from "./internal-monetary-restoration";
import { appendMonetaryReceipt, monetaryInclusionMatches, reviewMonetarySegment, readMonetarySegment, withMonetaryReadSnapshot } from "./monetary-verification";
import { monetaryReceiptOwnerBoundary, verifiedPosting, outsideVerifiedPosting } from "./monetary-policy";
import { walletScope, type WalletScope } from "./wallet-transaction-context";
import * as schema from "@shared/schema";
import { assertUserOutgoingAllowed } from "./founder-wallet-lock";
import { adapterPublicEvidence, PUBLIC_ADAPTER_ACTION } from "./adapter-public-finance";
import { financePortableIssuer, type PortableIssuer } from "./wls-portable-issuer";
import { portableCanonical } from "@shared/wls-portable-proof";
import { FINANCE_LINK_SCHEMA, type FinanceBlockLink } from "@shared/wls-finance-link";

// Founder-approved conversion limits (29 Nov 2026). No account is exempt.
export const SWAP_LIMITS = {
  maxPerSwapSats: 500_000n, userDailySats: 1_000_000n, globalDailyNxtToSats: 8_000_000n,
  velocityWindowMs: 600_000, velocityMax: 5,
  // Purchases (sats -> NXT), in NXT base units. Allocations, gifts and rewards are not purchases.
  purchase30dUnits: 1_000_000n * 100_000_000n, purchaseLifetimeUnits: 10_000_000n * 100_000_000n,
} as const;
// Founder decision 29 Nov 2026: only these owners' rewards are waived.
export const REWARD_WAIVER_OWNERS = new Set(["nexus", "uncjuddy"]);

const POSTED = "internal_finance_posted_v1", INCLUDED = "monetary_internal_receipt_v3";
const hash = (value: unknown) => createHash("sha256").update(financeCanonical(
  JSON.parse(JSON.stringify(value)),
)).digest("hex");
function fail(message: string, status = 409): never { throw Object.assign(new Error(message), { status }); }
const dec = (v: string) => decimalUnits(v);
const fixed = (v: bigint) => unitsDecimal(v);
type Effect = FinanceRecord["effects"][number];
type Snapshot = Awaited<ReturnType<typeof snapshot>>;
type Plan = {
  intent: FinanceIntent; at: string; snapshotHash: string; extrasHash: string;
  effects: Effect[]; asset: FinanceRecord["asset"]; amountUnits: string;
  recipientId?: string; positionId?: string; stakeId?: number;
  fundingUserId?: string; reviewId?: string;
  counterparty?: string; feeUnits?: string; feeAsset?: "NXT" | "SATS"; rewardWaived?: true;
  protocolIssuance?: FinanceRecord["terms"]["protocolIssuance"];
  reviewCommitment?: string;
  wnEventId?: string;
  issuanceUnits8?: string; collateralSats?: string; releaseSats?: string;
  originalCollateralSats?: string; originalIssuanceUnits8?: string;
  previouslyReturnedUnits8?: string; previouslyReleasedSats?: string;
  btcUsdAtMint?: string; colRatioPct?: string;
};
async function audit(c: PoolClient, user: string, action: string, resourceId: string, details: unknown, id = randomUUID()) {
  await c.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
    VALUES($1,$2,$3,'internal_finance',$4,$5::jsonb,'success')`,
  [id, user, action, resourceId, JSON.stringify(details)]);
  return id;
}
async function snapshot(c: PoolClient, userId: string) {
  const account = (await c.query(`SELECT id,is_active,withdrawals_blocked,role,username FROM users WHERE id=$1`, [userId])).rows[0];
  const wallet = (await c.query(`SELECT id,address,balance::text,locked_balance::text,updated_at::text FROM wallets WHERE user_id=$1`, [userId])).rows;
  const ln = (await c.query(`SELECT id,sats_balance::text,updated_at::text FROM lightning_wallets WHERE user_id=$1`, [userId])).rows;
  if (!account || wallet.length !== 1 || ln.length > 1) fail("Exactly one existing NXT wallet is required; ambiguous wallets need reconciliation", 423);
  const stakes = (await c.query(`SELECT id,amount_sats::text,lock_days,nxt_yield::text,status,
    staked_at::text,matures_at::text,claimed_at::text FROM sats_stakes WHERE user_id=$1 ORDER BY id LIMIT 1001`, [userId])).rows;
  const positions = (await c.query(`SELECT id,stake_id,collateral_sats::text,wnusd_minted::text,status,
    btc_usd_at_mint::text,col_ratio_pct::text,updated_at::text FROM wnusd_positions WHERE user_id=$1 ORDER BY id LIMIT 1001`, [userId])).rows;
  const events = (await c.query(`SELECT id,position_id,type,wnusd_delta::text,sats_delta::text FROM wnusd_transactions
    WHERE user_id=$1 ORDER BY id LIMIT 5001`, [userId])).rows;
  const nxtHistory = (await c.query(`SELECT id,from_wallet_id,to_wallet_id,amount::text,fee::text,type,status,metadata,confirmed_at::text
    FROM transactions WHERE from_wallet_id=$1 OR to_wallet_id=$1 ORDER BY id LIMIT 5001`, [wallet[0].id])).rows;
  const satsHistory = (await c.query(`SELECT id,type,amount_sats::text,status,memo,completed_at::text
    FROM lightning_transactions WHERE user_id=$1 ORDER BY id LIMIT 5001`, [userId])).rows;
  const sourceAudits = (await c.query(`SELECT id,action,resource_id,details,status FROM audit_logs WHERE user_id=$1
    AND action IN ('sats_stake','sats_unstake','sats_stake_extend','genesis_stakes_restored','sats_staking_posted',
      'internal_finance_posted_v1') ORDER BY id LIMIT 5001`, [userId])).rows;
  if (stakes.length > 1000 || positions.length > 1000 || [events, nxtHistory, satsHistory, sourceAudits].some(x => x.length > 5000)) fail("Account history requires an extended reconciliation review", 423);
  const value = { account, wallet: wallet[0], ln: ln[0] ?? { id: null, sats_balance: "0", updated_at: null },
    stakes, positions, events, nxtHistory, satsHistory, sourceAudits };
  if (Buffer.byteLength(JSON.stringify(value)) > 1_048_576) fail("Account evidence requires an extended reconciliation review", 423);
  return { ...value, hash: hash(value) };
}
async function waiverFor(c: PoolClient, stakeId: number) {
  return (await c.query(`SELECT id,details FROM audit_logs WHERE action='staking_reward_waiver_v1'
    AND resource_id=$1 AND status='success' LIMIT 1`, [String(stakeId)])).rows[0];
}
/** The public reserve is a dedicated, sign-in-disabled account (is_active=false)
 * owned by no person. Only its fixed identity, address and role are accepted. */
async function treasury(c: PoolClient) {
  const rows = (await c.query(`SELECT w.user_id,w.address,w.balance::text,w.locked_balance::text,u.is_active,u.username,u.role,
    u.withdrawals_blocked,l.sats_balance::text FROM wallets w JOIN users u ON u.id=w.user_id
    LEFT JOIN lightning_wallets l ON l.user_id=w.user_id WHERE w.address=$1`, [PUBLIC_RESERVE_ADDRESS])).rows;
  const r = rows[0];
  if (rows.length !== 1 || r.user_id !== PUBLIC_RESERVE_USER_ID || r.username !== PUBLIC_RESERVE_USERNAME ||
      r.role !== "system" || r.is_active !== false)
    fail("The public reserve wallet is unavailable; no conversion is possible", 423);
  return r;
}
/** Idempotently creates the empty public reserve account. Moves no value:
 * balances start at zero and are funded only by publicly recorded transfers. */
export async function ensurePublicReserve(pool: Pool) {
  await verifiedPosting(async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(`INSERT INTO users(id,username,password_hash,role,is_active)
        VALUES($1,$2,'!sign-in-disabled','system',false) ON CONFLICT(id) DO NOTHING`, [PUBLIC_RESERVE_USER_ID, PUBLIC_RESERVE_USERNAME]);
      await c.query(`INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,$2,0) ON CONFLICT DO NOTHING`,
        [PUBLIC_RESERVE_USER_ID, PUBLIC_RESERVE_ADDRESS]);
      await c.query(`INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,0) ON CONFLICT(user_id) DO NOTHING`, [PUBLIC_RESERVE_USER_ID]);
      await treasury(c);
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  });
}
/** Runs under the serialized internal-finance lock, so counts cannot race. */
async function assertSwapLimits(c: PoolClient, userId: string, direction: string, sats: bigint, purchaseUnits: bigint) {
  const L = SWAP_LIMITS;
  if (sats > L.maxPerSwapSats) fail(`Single conversion limit is ${L.maxPerSwapSats} sats; split into smaller amounts`, 423);
  // Gross sats of each earlier conversion: legacy rows and current posted plans.
  const history = async (where: string, params: unknown[]) => (await c.query(`
    SELECT created_at, CASE WHEN type='swap_to_nxt' THEN 'sats_to_nxt' ELSE 'nxt_to_sats' END AS direction,
      ABS(amount_sats)::numeric AS sats FROM lightning_transactions
      WHERE type IN ('swap_to_nxt','swap_to_sats') AND ${where.replace(/OWNER/g, "user_id")}
    UNION ALL
    SELECT created_at, details->'plan'->'intent'->>'direction',
      CASE WHEN details->'plan'->'intent'->>'direction'='nxt_to_sats'
        THEN (details->'plan'->'intent'->>'amountUnits')::numeric/100000
        ELSE (details->'plan'->'intent'->>'amountUnits')::numeric END
      FROM audit_logs WHERE action=$${params.length + 1} AND status='success'
      AND details->'plan'->'intent'->>'operation'='swap' AND ${where.replace(/OWNER/g, "user_id")}`,
  [...params, POSTED])).rows as { created_at: string; direction: string; sats: string }[];
  const mine = await history("OWNER=$1", [userId]);
  const now = Date.now(), within = (r: { created_at: string }, ms: number) => now - Date.parse(r.created_at) < ms;
  const sum = (rs: { sats: string }[]) => rs.reduce((n, r) => n + BigInt(String(r.sats).split(".")[0]), 0n);
  if (mine.filter(r => within(r, L.velocityWindowMs)).length >= L.velocityMax) fail(`At most ${L.velocityMax} conversions per 10 minutes; please wait`, 423);
  const day = sum(mine.filter(r => within(r, 86_400_000)));
  if (day + sats > L.userDailySats) fail(`Daily conversion limit is ${L.userDailySats} sats; ${day > L.userDailySats ? 0n : L.userDailySats - day} sats remain today`, 423);
  if (direction === "nxt_to_sats") {
    const global = sum((await history("created_at > now() - interval '24 hours' AND $1::boolean", [true])).filter(r => r.direction === "nxt_to_sats"));
    if (global + sats > L.globalDailyNxtToSats) fail("The shared daily limit for conversions to sats is reached; try again after the 24-hour window", 423);
  } else {
    const bought = mine.filter(r => r.direction === "sats_to_nxt");
    const units = (rs: typeof bought) => sum(rs) * 100_000n;
    if (units(bought.filter(r => within(r, 30 * 86_400_000))) + purchaseUnits > L.purchase30dUnits) fail("NXT purchase limit is 1,000,000 NXT per 30 days", 423);
    if (units(bought) + purchaseUnits > L.purchaseLifetimeUnits) fail("Lifetime NXT purchase limit is 10,000,000 NXT", 423);
  }
}
async function reviewFor(c: PoolClient, owner: string, stakeId: number) {
  return (await c.query(`SELECT id,details FROM audit_logs WHERE user_id=$1 AND action='internal_finance_review_v1'
    AND resource_id=$2 AND status='success' ORDER BY created_at DESC,id DESC LIMIT 1`, [owner, String(stakeId)])).rows[0];
}
async function newMint(c: PoolClient, userId: string, positionId: string) {
  const rows = (await c.query(`SELECT details FROM audit_logs WHERE user_id=$1 AND action=$2
    AND details->'plan'->>'positionId'=$3 AND details->'plan'->'intent'->>'operation'='mint' AND status='success' LIMIT 2`,
  [userId, POSTED, positionId])).rows;
  if (rows.length !== 1) return null;
  const d = rows[0].details, plan = d.plan as Plan;
  const raw = (await c.query(`SELECT details FROM audit_logs WHERE id=$1 AND user_id=$2
    AND action=$3 AND status='success'`, [d.receiptId, userId, INCLUDED])).rows[0]?.details?.receipt;
  const parsed = financeRecordSchema.safeParse(raw), receipt = parsed.success ? parsed.data : null;
  if (!receipt || receipt.terms?.collateralSats !== plan.collateralSats ||
      receipt.terms?.issuanceUnits8 !== plan.issuanceUnits8 ||
      hash(receipt.effects) !== hash(plan.effects) ||
      !await monetaryInclusionMatches(drizzle(c), d.receiptId, userId, INCLUDED, receipt)) {
    fail("Original WNUSD issuance inclusion does not match its recorded ratio", 423);
  }
  return plan;
}
async function reviewedPosition(c: PoolClient, userId: string, s: Snapshot, positionId: string) {
  const p = s.positions.find(p => p.id === positionId);
  if (!p || p.status !== "active") fail("Choose an active owned WNUSD position");
  const native = await newMint(c, userId, p.id);
  if (native) return { p, native };
  const review = p.stake_id ? await reviewFor(c, userId, p.stake_id) : null;
  if (!review || review.details.snapshotHash !== s.hash || Date.parse(review.details.expiresAt) <= Date.now()) fail("Historical WNUSD needs an exact current founder reconciliation review", 423);
  return { p, native: null };
}
async function assertOwner(c: PoolClient, userId: string, s: Snapshot) {
  if (!s.account.is_active || dec(s.wallet.locked_balance) !== 0n) fail("Account or NXT wallet is restricted", 423);
  await assertUserOutgoingAllowed(userId, c);
}
async function prepare(c: PoolClient, userId: string, intent: FinanceIntent, at: string): Promise<{ s: Snapshot; plan: Plan }> {
  const s = await snapshot(c, userId);
  await assertOwner(c, userId, s);
  const effects: Effect[] = [];
  const add = (address: string, asset: Effect["asset"], delta: bigint) => {
    if (delta !== 0n) effects.push({ address, asset, deltaUnits: delta.toString() });
  };
  let extras: unknown = null;
  const plan: Plan = { intent, at, snapshotHash: s.hash, extrasHash: "", effects, asset: "SATS", amountUnits: "1" };
  if (intent.operation === "transfer") {
    const target = (await c.query(`SELECT w.user_id,w.address,w.balance::text,w.updated_at::text,
      l.id AS lightning_id,l.sats_balance::text,l.updated_at::text AS ln_updated,u.is_active
      FROM wallets w JOIN users u ON u.id=w.user_id LEFT JOIN lightning_wallets l ON l.user_id=u.id WHERE w.address=$1`, [intent.recipient])).rows;
    // The public reserve cannot sign in but may receive publicly recorded funding.
    const reserve = target[0]?.user_id === PUBLIC_RESERVE_USER_ID && intent.recipient === PUBLIC_RESERVE_ADDRESS;
    if (target.length !== 1 || !(target[0].is_active || reserve) || target[0].user_id === userId) fail("Choose a different active recipient wallet", 400);
    extras = target[0]; plan.recipientId = target[0].user_id;
    plan.asset = intent.asset; plan.amountUnits = intent.amountUnits;
    add(s.wallet.address, intent.asset, -BigInt(intent.amountUnits));
    add(intent.recipient, intent.asset, BigInt(intent.amountUnits));
  } else if (intent.operation === "swap") {
    const n = BigInt(intent.amountUnits);
    plan.amountUnits = intent.amountUnits;
    let q: ReturnType<typeof treasurySwapQuote>;
    try { q = treasurySwapQuote(intent.direction, n); } catch (e: any) { fail(e.message, 400); }
    const t = await treasury(c);
    if (t.user_id === userId) fail("The public reserve cannot convert with itself", 423);
    if (t.withdrawals_blocked || dec(t.locked_balance) !== 0n) fail("The public reserve is restricted; no conversion is possible now", 423);
    await assertUserOutgoingAllowed(t.user_id, c);
    await assertSwapLimits(c, userId, intent.direction, intent.direction === "nxt_to_sats" ? n / 100_000n : n, intent.direction === "sats_to_nxt" ? q.gross : 0n);
    const paid = intent.direction === "nxt_to_sats" ? "NXT" as const : "SATS" as const;
    const received = paid === "NXT" ? "SATS" as const : "NXT" as const;
    const available = received === "NXT" ? dec(t.balance) : BigInt(t.sats_balance ?? "0");
    if (available < q.net) fail(received === "SATS"
      ? "The reserve cannot cover this conversion to sats right now; no balance changed"
      : "The public reserve cannot cover this NXT purchase right now; no balance changed", 423);
    plan.asset = paid; plan.counterparty = t.address; plan.feeUnits = q.fee.toString(); plan.feeAsset = q.feeAsset;
    add(s.wallet.address, paid, -n); add(t.address, paid, n);
    add(s.wallet.address, received, q.net); add(t.address, received, -q.net);
    extras = { treasury: t.address, treasuryUser: t.user_id };
  } else if (intent.operation === "claim") {
    const stake = s.stakes.find(x => x.id === intent.stakeId);
    if (!stake || stake.status !== "active") fail("Stake is missing or already claimed; do not submit a duplicate claim", 423);
    const earlierReturn = (await c.query(`SELECT id FROM audit_logs WHERE user_id=$1 AND status='success' AND
      ((action='sats_unstake' AND details->>'stakeId'=$2) OR
       (action=$3 AND details->'plan'->'intent'->>'operation'='claim' AND details->'plan'->>'stakeId'=$2)) LIMIT 1`,
    [userId, String(stake.id), POSTED])).rows;
    if (earlierReturn.length) fail("An earlier principal return exists for this stake; reconciliation must not pay it twice", 423);
    if (!Number.isFinite(Date.parse(stake.matures_at)) || Date.parse(stake.matures_at) > Date.now()) fail("The staking lock period has not ended", 423);
    const review = await reviewFor(c, userId, stake.id);
    if (!review || review.details.snapshotHash !== s.hash) fail("This historical stake needs a current founder reconciliation review", 423);
    if (Date.parse(review.details.expiresAt) <= Date.parse(at)) fail("Historical reconciliation approval expired", 423);
    plan.reviewId = review.id; plan.reviewCommitment = hash({ id: review.id, details: review.details });
    plan.stakeId = stake.id; plan.amountUnits = stake.amount_sats;
    const linked = s.positions.filter(p => p.stake_id === stake.id);
    if (linked.some(p => p.status !== "active" && p.status !== "redeemed")) fail("Linked WNUSD contains an unresolved status", 423);
    const active = linked.filter(p => p.status === "active");
    if (active.length > 1) fail("Multiple active WNUSD positions require an extended review", 423);
    if (active.length && !intent.retireLinkedWnusd) fail("Choose whether to return linked WNUSD; principal remains encumbered while it is retained", 423);
    if (active.length) {
      const p = active[0];
      const events = s.events.filter(e => e.position_id === p.id);
      if (events.length !== 1 || !["auto_mint", "mint"].includes(events[0].type) ||
          dec(events[0].wnusd_delta) !== dec(p.wnusd_minted) || BigInt(events[0].sats_delta) !== BigInt(p.collateral_sats) ||
          BigInt(p.collateral_sats) !== BigInt(stake.amount_sats)) fail("Linked WNUSD issuance does not exactly reconcile to this stake", 423);
      plan.positionId = p.id; plan.issuanceUnits8 = dec(p.wnusd_minted).toString();
      plan.collateralSats = p.collateral_sats; plan.btcUsdAtMint = p.btc_usd_at_mint; plan.colRatioPct = p.col_ratio_pct;
      add(s.wallet.address, "WNUSD", -dec(p.wnusd_minted));
    }
    const waived = review.details.rewardSource === "waived";
    if (waived) {
      const w = await waiverFor(c, stake.id);
      if (!w || w.details.reviewId !== review.id) fail("The recorded reward waiver does not match this review", 423);
      plan.rewardWaived = true;
    }
    const reward = waived ? 0n : dec(stake.nxt_yield ?? "0");
    if (reward > 0n) {
      if (review.details.rewardSource === "protocol_issuance") {
        // Founder decision 29 Nov 2026: rewards are paid from the treasury,
        // never newly created. Older issuance reviews cannot be executed.
        fail("New NXT reward creation is retired; a treasury-funded review is required", 423);
      }
      const funding = (await c.query(`SELECT w.id,w.user_id,w.address,w.balance::text,w.locked_balance::text,
        w.updated_at::text,u.is_active,u.role,u.username FROM wallets w JOIN users u ON u.id=w.user_id
        WHERE w.address=$1`, [review.details.rewardFundingAddress])).rows[0];
      if (!funding || funding.role !== "admin" || funding.username?.toLowerCase() !== "nexus" ||
          !funding.is_active || funding.user_id === userId || dec(funding.locked_balance) !== 0n || dec(funding.balance) < reward) {
        fail("Reviewed NXT reward funding must be available from the approving founder, separately from the claimant", 423);
      }
      await assertUserOutgoingAllowed(funding.user_id, c);
      extras = funding; plan.fundingUserId = funding.user_id;
      add(funding.address, "NXT", -reward); add(s.wallet.address, "NXT", reward);
    }
    add(s.wallet.address, "SATS", BigInt(stake.amount_sats));
  } else if (intent.operation === "mint") {
    const { p, native } = await reviewedPosition(c, userId, s, intent.ratioPositionId);
    const originalC = BigInt(native?.collateralSats ?? p.collateral_sats);
    const originalI = BigInt(native?.issuanceUnits8 ?? dec(p.wnusd_minted).toString());
    const collateral = BigInt(intent.amountSats);
    if (originalC <= 0n || originalI <= 0n) fail("The reference position has no usable original issuance ratio");
    const issuance = collateral * originalI / originalC;
    if (issuance === 0n) fail("Mint amount is below one supported WNUSD unit", 400);
    plan.amountUnits = collateral.toString(); plan.collateralSats = collateral.toString(); plan.issuanceUnits8 = issuance.toString();
    plan.originalCollateralSats = originalC.toString(); plan.originalIssuanceUnits8 = originalI.toString();
    plan.btcUsdAtMint = p.btc_usd_at_mint; plan.colRatioPct = p.col_ratio_pct;
    add(s.wallet.address, "SATS", -collateral); add(s.wallet.address, "WNUSD", issuance);
  } else if (intent.operation === "redeem") {
    const { p, native } = await reviewedPosition(c, userId, s, intent.positionId);
    if (p.stake_id !== null || !native?.collateralSats || !native.issuanceUnits8) {
      fail("Historical or stake-linked WNUSD must use its reviewed staking claim; no early collateral release is permitted", 423);
    }
    const mint = s.events.filter(e => e.position_id === p.id && e.type === "internal_mint_v1");
    const returns = s.events.filter(e => e.position_id === p.id && e.type === "internal_redeem_v1");
    if (mint.length !== 1 || s.events.filter(e => e.position_id === p.id).length !== returns.length + 1 ||
        dec(mint[0].wnusd_delta).toString() !== native.issuanceUnits8 ||
        BigInt(mint[0].sats_delta).toString() !== native.collateralSats) fail("WNUSD position lineage is incomplete", 423);
    // Return rows are negative WNUSD / negative collateral; do not accept a
    // positive or zero pseudo-redemption in the historical ledger.
    if (returns.some(e => !e.wnusd_delta.startsWith("-") || BigInt(e.sats_delta) >= 0n)) fail("Invalid prior redemption signs");
    const returned = returns.reduce((n, e) => n + dec(e.wnusd_delta.slice(1)), 0n);
    const released = returns.reduce((n, e) => n - BigInt(e.sats_delta), 0n);
    const q = quoteOriginalRatioRedemption({
      version: 1, mode: "original_position_ratio", positionId: p.id, snapshotHash: s.hash,
      originalCollateralSats: native.collateralSats, originalIssuanceUnits8: native.issuanceUnits8,
      previouslyReturnedUnits8: returned.toString(), previouslyReleasedSats: released.toString(), returnUnits8: intent.returnUnits8,
    });
    if (dec(p.wnusd_minted) !== BigInt(q.remainingUnits8) + BigInt(intent.returnUnits8) ||
        BigInt(p.collateral_sats) !== BigInt(q.remainingCollateralSats) + BigInt(q.releaseInternalSats)) fail("Position totals disagree with original-ratio lineage");
    plan.asset = "WNUSD"; plan.amountUnits = intent.returnUnits8; plan.positionId = p.id;
    plan.releaseSats = q.releaseInternalSats; plan.issuanceUnits8 = q.remainingUnits8; plan.collateralSats = q.remainingCollateralSats;
    plan.originalCollateralSats = native.collateralSats; plan.originalIssuanceUnits8 = native.issuanceUnits8;
    plan.previouslyReturnedUnits8 = returned.toString(); plan.previouslyReleasedSats = released.toString();
    plan.btcUsdAtMint = p.btc_usd_at_mint; plan.colRatioPct = p.col_ratio_pct;
    add(s.wallet.address, "WNUSD", -BigInt(intent.returnUnits8)); add(s.wallet.address, "SATS", BigInt(q.releaseInternalSats));
  } else if (intent.operation === "fee") {
    // Service fee: payer -> public reserve, in internal sats. Never burned.
    const t = await treasury(c);
    if (t.user_id === userId) fail("The public reserve cannot pay a service fee", 423);
    plan.asset = "SATS"; plan.amountUnits = intent.amountUnits; plan.feeUnits = intent.amountUnits;
    add(s.wallet.address, "SATS", -BigInt(intent.amountUnits)); add(t.address, "SATS", BigInt(intent.amountUnits));
    extras = { reserve: t.address };
  } else if (intent.operation === "purchase") {
    // Paid read: payer -> seller (creator) 90% and public reserve 10%, internal sats.
    const t = await treasury(c);
    if (t.user_id === userId) fail("The public reserve cannot pay for a read", 423);
    const seller = (await c.query(`SELECT w.user_id,w.address,u.is_active FROM wallets w JOIN users u ON u.id=w.user_id
      WHERE w.address=$1`, [intent.seller])).rows;
    if (seller.length !== 1 || !seller[0].is_active || seller[0].user_id === userId || seller[0].user_id === t.user_id)
      fail("The document creator has no single active wallet that can be paid; nothing was charged", 423);
    let split: ReturnType<typeof paidReadSplit>;
    try { split = paidReadSplit(BigInt(intent.amountUnits)); } catch (e: any) { fail(e.message, 400); }
    plan.asset = "SATS"; plan.amountUnits = intent.amountUnits; plan.feeUnits = split.reserve.toString(); plan.recipientId = seller[0].user_id;
    add(s.wallet.address, "SATS", -BigInt(intent.amountUnits)); add(intent.seller, "SATS", split.seller); add(t.address, "SATS", split.reserve);
    extras = { seller: seller[0], reserve: t.address };
  } else {
    fail("New staking uses the existing individually reviewed staking workflow; this reconciliation adapter cannot create unapproved rewards", 423);
  }
  const selfNxt = effects.filter(e => e.address === s.wallet.address && e.asset === "NXT").reduce((n, e) => n + BigInt(e.deltaUnits), 0n);
  const selfSats = effects.filter(e => e.address === s.wallet.address && e.asset === "SATS").reduce((n, e) => n + BigInt(e.deltaUnits), 0n);
  if (dec(s.wallet.balance) + selfNxt < 0n || BigInt(s.ln.sats_balance) + selfSats < 0n) fail("Insufficient available internal balance", 423);
  for (const e of effects) {
    const v = BigInt(e.deltaUnits);
    if (v > 9_223_372_036_854_775_807n || v < -9_223_372_036_854_775_807n) fail("Operation exceeds supported exact-unit limits", 400);
  }
  plan.extrasHash = hash(extras);
  return { s, plan };
}

export function createInternalFinance(pool: Pick<Pool, "connect">) {
  async function transaction<T>(work: (c: PoolClient) => Promise<T>, write = false) {
    const c = await pool.connect();
    try {
      await c.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await c.query("SET LOCAL statement_timeout='10s'");
      await c.query("SET LOCAL lock_timeout='5s'");
      if (write) {
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended('internal-finance-v1',0))");
        // Also excludes older writers that do not know the new advisory lock.
        await c.query(`LOCK TABLE users,wallets,lightning_wallets,sats_stakes,wnusd_positions,
          wnusd_transactions,lightning_transactions,transactions,audit_logs IN SHARE ROW EXCLUSIVE MODE`);
      }
      const result = await work(c);
      await c.query("COMMIT"); return result;
    } catch (error) { await c.query("ROLLBACK"); throw error; }
    finally { c.release(); }
  }
  async function state(userId: string): Promise<FinanceState> {
    return transaction(async c => {
      const own = await snapshot(c, userId), founder = own.account.role === "admin" && own.account.username?.toLowerCase() === "nexus";
      const rows = founder ? (await c.query(`SELECT id,user_id FROM sats_stakes WHERE status='active' OR user_id=$1 ORDER BY id LIMIT 201`, [userId])).rows
        : own.stakes.map(s => ({ id: s.id, user_id: userId }));
      if (rows.length > 200) fail("Founder review requires a bounded account selection", 423);
      const cache = new Map<string, Snapshot>([[userId, own]]);
      const stakes: FinanceState["stakes"] = [];
      for (const row of rows) {
        let s = cache.get(row.user_id); if (!s) { s = await snapshot(c, row.user_id); cache.set(row.user_id, s); }
        const stake = s.stakes.find(x => x.id === row.id)!;
        const review = await reviewFor(c, row.user_id, stake.id);
        const reviewed = !!review && review.details.snapshotHash === s.hash && Date.parse(review.details.expiresAt) > Date.now();
        const matured = Date.parse(stake.matures_at) <= Date.now();
        const linked = s.positions.filter(p => p.stake_id === stake.id && p.status === "active");
        stakes.push({ id: stake.id, address: s.wallet.address, amountSats: stake.amount_sats, nxtYield: stake.nxt_yield ?? "0",
          status: stake.status, maturesAt: new Date(stake.matures_at).toISOString(), matured, snapshotHash: s.hash, reviewed,
          linkedWnusd: linked.reduce((n, p) => n + dec(p.wnusd_minted), 0n).toString(),
          reason: stake.status !== "active" ? "Already claimed" : !matured ? "Staking lock has not ended" : !reviewed ? "Founder reconciliation review required" : null });
      }
      const positions: FinanceState["positions"] = [];
      for (const p of own.positions) {
        const native = await newMint(c, userId, p.id), review = p.stake_id ? await reviewFor(c, userId, p.stake_id) : null;
        const issuance = own.events.filter(e => e.position_id === p.id &&
          ["auto_mint", "mint", "bundle_mint"].includes(e.type) && !e.wnusd_delta.startsWith("-"));
        positions.push({ id: p.id, stakeId: p.stake_id, collateralSats: p.collateral_sats,
          issuanceUnits8: native?.issuanceUnits8 ?? (issuance.length === 1 ? dec(issuance[0].wnusd_delta).toString() : dec(p.wnusd_minted).toString()),
          outstandingUnits8: dec(p.wnusd_minted).toString(), status: p.status,
          reviewed: !!native || !!review && review.details.snapshotHash === own.hash });
      }
      return { version: 1, notice: FINANCE_NOTICE, walletAddress: own.wallet.address,
        nxtUnits8: dec(own.wallet.balance).toString(), internalSats: own.ln.sats_balance, isFounder: founder, stakes, positions };
    });
  }
  async function review(actor: string, input: unknown) {
    const body = financeReviewInput.parse(input);
    return transaction(async c => {
      const founder = await snapshot(c, actor);
      if (founder.account.role !== "admin" || founder.account.username?.toLowerCase() !== "nexus") fail("Founder authorisation required", 403);
      if (body.rewardSource === "protocol_issuance") fail("New NXT reward creation is retired; choose treasury funding or a recorded waiver", 423);
      await assertOwner(c, actor, founder);
      if (body.rewardSource === "funded_wallet" && body.rewardFundingAddress !== founder.wallet.address)
        fail("Only your own founder NXT wallet can authorise reward funding", 403);
      const stake = (await c.query("SELECT user_id,status FROM sats_stakes WHERE id=$1", [body.stakeId])).rows[0];
      if (!stake || stake.status !== "active") fail("Only an existing unclaimed historical stake can be reviewed", 423);
      const s = await snapshot(c, stake.user_id);
      if (s.hash !== body.snapshotHash) fail("Account changed since inspection; refresh and review again");
      const reviewedStake = s.stakes.find(x => x.id === body.stakeId)!;
      const details = { ...body, approvedRewardUnits: dec(reviewedStake.nxt_yield ?? "0").toString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(), reviewer: actor };
      const reviewId = await audit(c, stake.user_id, "internal_finance_review_v1", String(body.stakeId), details);
      if (body.rewardSource === "waived") {
        if (!REWARD_WAIVER_OWNERS.has(String(s.account.username ?? "").toLowerCase())) fail("Only the founder-approved waived stakes can be reviewed this way", 403);
        if (await waiverFor(c, body.stakeId)) fail("This stake's reward waiver is already recorded", 409);
        const units = dec(reviewedStake.nxt_yield ?? "0");
        const waiverId = randomUUID();
        // One timestamped treasury entry. The waived reward is never created:
        // zero NXT moves and total supply is unchanged.
        await verifiedPosting(async () => {
          await c.query(`INSERT INTO orbital_treasury(id,source_record_id,source_label,source_wavelength_nm,source_frequency_hz,
            source_psi_channel,source_band,ordinal_nxt_units,operation_type,deposited_by,memo)
            VALUES($1,$2,'staking_reward_waiver',550,0,'AUDIT','AUDIT',0,'STAKING_REWARD_WAIVER','founder',$3)`,
          [waiverId, String(body.stakeId), `Waived ${fixed(units)} NXT reward for stake ${body.stakeId}; never created, supply unchanged`]);
        });
        await audit(c, stake.user_id, "staking_reward_waiver_v1", String(body.stakeId), { reviewId, waiverId, waivedUnits: units.toString(), reviewer: actor });
        return { reviewId, waiverId, notice: "Reward waiver recorded in the treasury journal. No NXT was created or moved. The owner can claim principal only." };
      }
      return { reviewId, notice: "Exact historical review recorded. No balance changed. The owner must separately authorise a current quoted operation." };
    }, true);
  }
  async function quote(userId: string, input: unknown) {
    const body = financeQuoteInput.parse(input);
    if (body.intent.operation === "fee" || body.intent.operation === "purchase") fail("Service fees and paid reads are charged only together with the action they pay for", 400);
    return transaction(async c => {
      const at = new Date().toISOString(), { plan } = await prepare(c, userId, body.intent, at);
      const quoteId = randomUUID(), expiresAt = new Date(Date.now() + 300_000).toISOString();
      await audit(c, userId, "internal_finance_quote_v1", quoteId, { plan, expiresAt }, quoteId);
      return { quoteId, expiresAt, intent: body.intent, effects: plan.effects, notice: FINANCE_NOTICE,
        ...(plan.protocolIssuance ? { protocolIssuance: plan.protocolIssuance } : {}) };
    }, true);
  }
  async function post(userId: string, input: unknown) {
    const body = financePostInput.parse(input);
    return verifiedPosting(() => transaction(async c => {
      const prior = (await c.query(`SELECT details FROM audit_logs WHERE user_id=$1 AND action=$2 AND resource_id=$3 AND status='success'`,
        [userId, POSTED, body.requestId])).rows;
      if (prior.length > 1) fail("Duplicate posting evidence; reconciliation required", 423);
      if (prior.length === 1) {
        if (prior[0].details.quoteId !== body.quoteId) fail("Retry identity belongs to a different quote");
        // Recover immutable evidence, never execute the movement again.
        return outcome(c, prior[0].details.receiptId);
      }
      const refused = (await c.query(`SELECT details FROM audit_logs WHERE user_id=$1
        AND action='internal_finance_declined_v1' AND resource_id=$2 AND status='success' LIMIT 2`, [userId, body.requestId])).rows;
      if (refused.length > 1) fail("Conflicting request tombstones require reconciliation", 423);
      if (refused.length) {
        if (refused[0].details.quoteId !== body.quoteId) fail("Retry identity belongs to a different quote");
        return refused[0].details;
      }
      // A terminal refusal is persisted under the same serialized lock as
      // posting. A delayed copy of this request can NEVER execute afterwards.
      const decline = async (reason: string) => {
        const result = { outcome: "not_posted" as const, requestId: body.requestId, quoteId: body.quoteId, reason };
        await audit(c, userId, "internal_finance_declined_v1", body.requestId, result);
        return result;
      };
      const q = (await c.query(`SELECT details FROM audit_logs WHERE id=$1 AND user_id=$2 AND action='internal_finance_quote_v1' AND status='success'`,
        [body.quoteId, userId])).rows[0]?.details;
      if (!q || !Number.isFinite(Date.parse(q.expiresAt)) || Date.parse(q.expiresAt) <= Date.now()) return decline("Quote missing or expired; obtain a new preview");
      const consumed = (await c.query(`SELECT id FROM audit_logs WHERE action=$1 AND details->>'quoteId'=$2 AND status='success'`, [POSTED, body.quoteId])).rows;
      if (consumed.length) return decline("This quote already posted under another request. Inspect its existing public record before starting another operation.");
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try { prepared = await prepare(c, userId, q.plan.intent, q.plan.at); }
      catch (error: any) {
        if ([400, 403, 409, 423].includes(error.status)) return decline(error.message);
        throw error;
      }
      const { s, plan } = prepared;
      if (hash(plan) !== hash(q.plan)) return decline("Financial state or evidence changed; obtain a new preview");
      // Wall-clock maturity/approval may not be tested only at old quote time.
      if (plan.intent.operation === "claim" && Date.parse((await reviewFor(c, userId, plan.intent.stakeId))?.details.expiresAt ?? "") <= Date.now()) return decline("Review expired");
      await applyEffects(c, plan);
      if (plan.intent.operation === "claim") {
        const changed = await c.query("UPDATE sats_stakes SET status='claimed',claimed_at=now() WHERE id=$1 AND user_id=$2 AND status='active' RETURNING id", [plan.stakeId, userId]);
        if (changed.rowCount !== 1) fail("Stake already claimed");
        if (plan.positionId) {
          await c.query(`UPDATE wnusd_positions SET status='redeemed',collateral_sats=0,
            wnusd_minted=0,updated_at=now() WHERE id=$1 AND user_id=$2 AND status='active'`, [plan.positionId, userId]);
          plan.wnEventId = await wnEvent(c, userId, plan, "internal_stake_retire_v1", -BigInt(plan.collateralSats!), -BigInt(plan.issuanceUnits8!));
        }
      } else if (plan.intent.operation === "mint") {
        plan.positionId = randomUUID();
        await c.query(`INSERT INTO wnusd_positions(id,user_id,collateral_sats,nxt_fee_sent,wnusd_minted,status,col_ratio_pct,btc_usd_at_mint)
          VALUES($1,$2,$3::bigint,0,$4::numeric,'active',$5,$6)`,
        [plan.positionId, userId, plan.collateralSats, fixed(BigInt(plan.issuanceUnits8!)), plan.colRatioPct, plan.btcUsdAtMint]);
        plan.wnEventId = await wnEvent(c, userId, plan, "internal_mint_v1", BigInt(plan.collateralSats!), BigInt(plan.issuanceUnits8!));
      } else if (plan.intent.operation === "redeem") {
        await c.query(`UPDATE wnusd_positions SET collateral_sats=$1::bigint,wnusd_minted=$2::numeric,
          status=$3,updated_at=now() WHERE id=$4 AND user_id=$5`,
        [plan.collateralSats, fixed(BigInt(plan.issuanceUnits8!)), plan.issuanceUnits8 === "0" ? "redeemed" : "active", plan.positionId, userId]);
        plan.wnEventId = await wnEvent(c, userId, plan, "internal_redeem_v1", -BigInt(plan.releaseSats!), -BigInt(plan.intent.returnUnits8));
      }
      await writeLedgers(c, plan, userId, body.requestId);
      const receiptId = await publishReceipt(c, s, plan, userId, body.requestId, body.quoteId);
      return outcome(c, receiptId);
    }, true));
  }
  async function applyEffects(c: PoolClient, plan: Plan) {
    for (const e of plan.effects) {
      if (e.asset === "WNUSD") continue;
      const delta = BigInt(e.deltaUnits);
      if (e.asset === "SATS" && delta > 0n) {
        // Zero-only wallet initialization is atomic with the accepted
        // credit. It is not a grant, external deposit or historical repair.
        await c.query(`INSERT INTO lightning_wallets(user_id,sats_balance)
          SELECT user_id,0 FROM wallets WHERE address=$1 ON CONFLICT(user_id) DO NOTHING`, [e.address]);
      }
      const result = e.asset === "NXT"
        ? await c.query(`UPDATE wallets SET balance=balance+$1::numeric,updated_at=now()
            WHERE address=$2 AND balance+$1::numeric>=0 RETURNING id`, [fixed(delta), e.address])
        : await c.query(`UPDATE lightning_wallets l SET sats_balance=l.sats_balance+$1::bigint,updated_at=now()
            FROM wallets w WHERE w.user_id=l.user_id AND w.address=$2 AND l.sats_balance+$1::bigint>=0 RETURNING l.id`, [delta.toString(), e.address]);
      if (result.rowCount !== 1) fail("Balance changed; posting aborted");
    }
  }
  async function writeLedgers(c: PoolClient, plan: Plan, userId: string, requestId: string) {
    // Existing transaction history remains available without calling an
    // external provider or treating internal conversions as deposits.
    for (const e of plan.effects.filter(e => e.asset === "SATS")) {
      await c.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,status,memo,completed_at)
        SELECT user_id,$1,$2::bigint,'completed',$3,now() FROM wallets WHERE address=$4`,
      [`internal_${plan.intent.operation}_v1`, e.deltaUnits, `Internal financial request ${userId}/${requestId}`, e.address]);
    }
    for (const e of plan.effects.filter(e => e.asset === "NXT")) {
      const id = randomUUID(), debit = BigInt(e.deltaUnits) < 0n;
      await c.query(`INSERT INTO transactions(id,from_wallet_id,to_wallet_id,amount,fee,type,status,confirmed_at,metadata)
        SELECT $1,CASE WHEN $2 THEN id ELSE NULL END,CASE WHEN $2 THEN NULL ELSE id END,
          $3::numeric,0,$4,'confirmed',now(),$5::jsonb FROM wallets WHERE address=$6`,
      [id, debit, fixed(debit ? -BigInt(e.deltaUnits) : BigInt(e.deltaUnits)), `internal_${plan.intent.operation}_v1`, JSON.stringify({ requestId: requestId, monetaryOwner: userId }), e.address]);
    }
  }
  async function publishReceipt(c: PoolClient, s: Snapshot, plan: Plan, userId: string, requestId: string, quoteId: string) {
    const receiptId = randomUUID();
    const record = financeRecordSchema.parse({
      version: 1, domain: FINANCE_DOMAIN, receiptId, operation: plan.intent.operation,
      recordedAt: new Date().toISOString(), from: s.wallet.address,
      to: plan.intent.operation === "transfer" ? plan.intent.recipient : plan.intent.operation === "fee" ? PUBLIC_RESERVE_ADDRESS
        : plan.intent.operation === "purchase" ? plan.intent.seller : null,
      amountUnits: plan.amountUnits, asset: plan.asset, feeUnits: plan.feeUnits ?? "0", effects: plan.effects,
      authorisation: { kind: "authenticated_wallet_owner", requestDigest: hash({ requestId: requestId, quoteId: quoteId, intent: plan.intent }) },
      terms: { internalSatsPerNxt: "1000", externalSettlement: false,
        ...(plan.reviewCommitment ? { historicalReconciliation: true, historicalReviewCommitment: plan.reviewCommitment } : {}),
        ...(plan.protocolIssuance ? { protocolIssuance: plan.protocolIssuance } : {}),
        ...(plan.counterparty ? { swapProfile: TREASURY_SWAP_PROFILE, counterparty: plan.counterparty, feeAsset: plan.feeAsset, feeBasisPoints: "50" } : {}),
        ...(plan.rewardWaived ? { rewardWaived: true } : {}),
        ...(plan.intent.operation === "fee" ? { serviceFee: { service: plan.intent.service, reference: plan.intent.reference } } : {}),
        ...(plan.intent.operation === "purchase" ? { paidRead: paidReadTerms(plan.intent) } : {}),
        ...(plan.collateralSats ? { collateralSats: plan.collateralSats } : {}),
        ...(plan.issuanceUnits8 ? { issuanceUnits8: plan.issuanceUnits8 } : {}),
        ...(plan.originalCollateralSats ? { originalCollateralSats: plan.originalCollateralSats } : {}),
        ...(plan.originalIssuanceUnits8 ? { originalIssuanceUnits8: plan.originalIssuanceUnits8 } : {}),
        ...(plan.previouslyReturnedUnits8 ? { previouslyReturnedUnits8: plan.previouslyReturnedUnits8 } : {}),
        ...(plan.previouslyReleasedSats ? { previouslyReleasedSats: plan.previouslyReleasedSats } : {}),
        ...(plan.intent.operation === "redeem" ? { returnedUnits8: plan.intent.returnUnits8, releasedSats: plan.releaseSats } : {}) },
    });
    await appendMonetaryReceipt(drizzle(c), receiptId, userId, record, INCLUDED);
    await audit(c, userId, POSTED, requestId, { quoteId: quoteId, receiptId, plan });
    return receiptId;
  }
  async function readChain(c: PoolClient, reader: { execute: (query: any) => Promise<any> } = drizzle(c)) {
    try { return await readMonetarySegment(reader); }
    catch (error) {
      // Preserve the public API's explicit bounded-history refusal and status.
      if (error instanceof Error && error.message === "Monetary segment requires paginated verifier upgrade") {
        fail("Chain requires extended verification", 423);
      }
      throw error;
    }
  }
  async function outcome(c: PoolClient, receiptId: string, checkedChain?: ReturnType<typeof reviewMonetarySegment>) {
    const saved = (await c.query(`SELECT user_id,details FROM audit_logs WHERE id=$1 AND action=$2 AND status='success'`, [receiptId, INCLUDED])).rows[0];
    const r = saved?.details;
    if (!r) fail("Committed receipt evidence is unavailable; do not submit another payment", 423);
    const posting = (await c.query(`SELECT resource_id,details FROM audit_logs WHERE action=$1 AND user_id=$2
      AND details->>'receiptId'=$3 AND status='success' LIMIT 2`, [POSTED, saved.user_id, receiptId])).rows;
    if (posting.length !== 1) fail("Exact financial authorisation evidence is unavailable", 423);
    const d = posting[0].details, p: Plan = d.plan;
    const parsed = financeRecordSchema.safeParse(r.receipt);
    if (!parsed.success) fail("Committed financial receipt requires reconciliation", 423);
    const record = parsed.data;
    if (hash(record.effects) !== hash(p.effects) || record.operation !== p.intent.operation ||
        record.asset !== p.asset || record.amountUnits !== p.amountUnits ||
        record.terms.collateralSats !== p.collateralSats || record.terms.issuanceUnits8 !== p.issuanceUnits8 ||
        record.terms.originalCollateralSats !== p.originalCollateralSats ||
        record.terms.originalIssuanceUnits8 !== p.originalIssuanceUnits8 ||
        record.terms.previouslyReturnedUnits8 !== p.previouslyReturnedUnits8 ||
        record.terms.previouslyReleasedSats !== p.previouslyReleasedSats ||
        record.terms.historicalReviewCommitment !== p.reviewCommitment ||
        hash(record.terms.protocolIssuance ?? null) !== hash(p.protocolIssuance ?? null) ||
        hash(record.terms.serviceFee ?? null) !== hash(p.intent.operation === "fee" ? { service: p.intent.service, reference: p.intent.reference } : null) ||
        hash(record.terms.paidRead ?? null) !== hash(p.intent.operation === "purchase" ? paidReadTerms(p.intent) : null) ||
        record.feeUnits !== (p.feeUnits ?? "0") ||
        record.authorisation.requestDigest !== hash({ requestId: posting[0].resource_id, quoteId: d.quoteId, intent: p.intent })) {
      fail("Financial authorisation or recorded effects changed", 423);
    }
    const sats = (await c.query(`SELECT w.address,t.amount_sats::text,t.type,t.status FROM lightning_transactions t
      JOIN wallets w ON w.user_id=t.user_id WHERE t.memo=$1 ORDER BY w.address`, [`Internal financial request ${saved.user_id}/${posting[0].resource_id}`])).rows;
    const expectedSats = p.effects.filter(e => e.asset === "SATS").map(e => ({
      address: e.address, amount_sats: e.deltaUnits, type: `internal_${p.intent.operation}_v1`, status: "completed",
    })).sort((a, b) => a.address.localeCompare(b.address));
    if (hash(sats) !== hash(expectedSats)) fail("Authoritative internal sats ledger does not match the receipt", 423);
    const nxt = (await c.query(`SELECT f.address AS from_address,tow.address AS to_address,t.amount::text,t.fee::text,t.type,t.status
      FROM transactions t LEFT JOIN wallets f ON f.id=t.from_wallet_id LEFT JOIN wallets tow ON tow.id=t.to_wallet_id
      WHERE t.metadata->>'requestId'=$1 AND t.metadata->>'monetaryOwner'=$2 ORDER BY t.id`, [posting[0].resource_id, saved.user_id])).rows;
    const expectedNxt = p.effects.filter(e => e.asset === "NXT").map(e => ({
      from_address: BigInt(e.deltaUnits) < 0n ? e.address : null, to_address: BigInt(e.deltaUnits) > 0n ? e.address : null,
      amount: fixed(BigInt(e.deltaUnits) < 0n ? -BigInt(e.deltaUnits) : BigInt(e.deltaUnits)),
      fee: "0", type: `internal_${p.intent.operation}_v1`, status: "confirmed",
    }));
    // Database numeric scales differ between legacy and current definitions;
    // compare exact units instead of formatting-dependent decimal strings.
    const normalize = (rows: any[]) => rows.map(x => ({ ...x, amount: dec(x.amount).toString(), fee: dec(x.fee).toString() }))
      .sort((a, b) => financeCanonical(a).localeCompare(financeCanonical(b)));
    if (hash(normalize(nxt)) !== hash(normalize(expectedNxt))) fail("Authoritative NXT ledger does not match the receipt", 423);
    if (p.wnEventId) {
      const event = (await c.query(`SELECT user_id,position_id,type,sats_delta::text,wnusd_delta::text
        FROM wnusd_transactions WHERE id=$1`, [p.wnEventId])).rows[0];
      const wn = p.effects.find(e => e.asset === "WNUSD");
      const collateral = p.intent.operation === "mint" ? BigInt(p.collateralSats!) :
        p.intent.operation === "redeem" ? -BigInt(p.releaseSats!) : -BigInt(p.collateralSats!);
      if (!event || !wn || event.user_id !== saved.user_id || event.position_id !== p.positionId ||
          event.type !== (p.intent.operation === "claim" ? "internal_stake_retire_v1" : `internal_${p.intent.operation}_v1`) ||
          event.sats_delta !== collateral.toString() ||
          (event.wnusd_delta.startsWith("-") ? -dec(event.wnusd_delta.slice(1)) : dec(event.wnusd_delta)) !== BigInt(wn.deltaUnits)) {
        fail("Authoritative WNUSD ledger does not match the receipt", 423);
      }
    }
    const included = (checkedChain ?? await readChain(c)).get(receiptId);
    if (!included || included.body.commitment !== hash({ nonce: r.nonce, receipt: record }) ||
        included.body.commitment !== r.commitment || included.body.blockNumber !== r.blockNumber) fail("Financial inclusion needs reconciliation", 423);
    const evidence: FinanceEvidence = { version: 1, kind: "internal_finance", record, nonce: r.nonce, block: included.body };
    return { outcome: "posted" as const, requestId: posting[0].resource_id, quoteId: d.quoteId,
      receiptId, blockNumber: r.blockNumber, evidence, notice: FINANCE_NOTICE };
  }
  async function publicRecords(before?: number) {
    return transaction(async c => {
      if (before !== undefined && (!Number.isSafeInteger(before) || before < 0 || before > 2_147_483_647)) fail("Invalid financial history cursor", 400);
      const rows = (await c.query(`SELECT id,action FROM audit_logs WHERE action IN ($1,$3) AND status='success'
        AND ($2::integer IS NULL OR (details->>'blockNumber')::integer<$2::integer)
        ORDER BY (details->>'blockNumber')::integer DESC LIMIT 50`, [INCLUDED, before ?? null, PUBLIC_ADAPTER_ACTION])).rows;
      const records: FinanceEvidence[] = [];
      await withMonetaryReadSnapshot(drizzle(c), async reader => {
        const chain = await readChain(c, reader);
        for (const row of rows) records.push(row.action === PUBLIC_ADAPTER_ACTION
          ? await adapterPublicEvidence(reader, row.id, chain) : (await outcome(c, row.id, chain)).evidence);
      });
      return { records, nextCursor: records.length === 50 ? records.at(-1)!.block.blockNumber : null,
        notice: `${FINANCE_NOTICE} Local checks establish supplied-record integrity, not independent issuer authentication or consensus.` };
    });
  }
  async function evidenceFor(c: PoolClient, receiptId: string): Promise<FinanceEvidence> {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(receiptId)) fail("Invalid financial receipt", 400);
    const row = (await c.query(`SELECT action FROM audit_logs WHERE id=$1 AND action IN ($2,$3) AND status='success'`,
      [receiptId, INCLUDED, PUBLIC_ADAPTER_ACTION])).rows[0];
    if (!row) fail("No matching financial receipt", 404);
    return withMonetaryReadSnapshot(drizzle(c), async reader => {
      const chain = await readChain(c, reader);
      return row.action === PUBLIC_ADAPTER_ACTION
        ? await adapterPublicEvidence(reader, receiptId, chain) : (await outcome(c, receiptId, chain)).evidence;
    });
  }
  /** One public address-only record, exactly as listed in Explorer's Financial records. */
  async function publicRecord(receiptId: string) {
    return transaction(async c => ({ record: await evidenceFor(c, receiptId), observedAt: new Date().toISOString() }));
  }
  /** Re-derives a participant's receipt from the authoritative ledgers before any signed export. */
  async function participantEvidence(userId: string, receiptId: string): Promise<FinanceEvidence> {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(receiptId)) fail("Invalid financial receipt", 400);
    return transaction(async c => {
      const evidence = await evidenceFor(c, receiptId);
      const mine = new Set((await c.query(`SELECT address FROM wallets WHERE user_id=$1`, [userId])).rows.map(r => r.address));
      const r = evidence.record as { from: string; to: string | null };
      if (!mine.has(r.from) && !(r.to && mine.has(r.to))) fail("Only a participant can export this receipt's signed proof", 403);
      return evidence;
    });
  }
  /**
   * Charges a service fee (payer -> public reserve, internal sats) atomically with
   * the action it pays for. `expectedSats` is the exact quote the client accepted;
   * a different current fee refuses with the new quote and changes nothing.
   * `action` runs on the same database transaction (storage helpers included)
   * but OUTSIDE the posting capability, so it cannot write any monetary table.
   * A retry with the same requestId never charges or runs the action twice.
   */
  async function chargeServiceFee<T>(userId: string, input: {
    service: ServiceFeeKind; amountSats: bigint; expectedSats: unknown; requestId: string; reference: string;
  }, action: () => Promise<T>): Promise<ChargeOutcome<T>> {
    const quoted = input.amountSats.toString();
    return chargeWithAction(userId, {
      intent: { operation: "fee", service: input.service, amountUnits: quoted, reference: input.reference },
      prefix: "fee", expectedSats: input.expectedSats, requestId: input.requestId,
      refusal: { message: `The fee for this action is exactly ${quoted} sats. Confirm that amount to continue; nothing was charged.`,
        quote: { service: input.service, amountSats: quoted, payTo: PUBLIC_RESERVE_ADDRESS } },
    }, action);
  }
  /**
   * Charges a paid read (reader -> seller 90%, public reserve 10%, internal sats)
   * atomically with `action`, with the same exact-quote, replay and isolation
   * guarantees as a service fee. A replay returns the existing receipt only.
   */
  async function chargePaidRead<T>(userId: string, input: {
    service: PaidReadKind; amountSats: bigint; seller: string; expectedSats: unknown; requestId: string; reference: string;
  }, action: () => Promise<T>): Promise<ChargeOutcome<T>> {
    const quoted = input.amountSats.toString();
    const split = paidReadSplit(input.amountSats);
    return chargeWithAction(userId, {
      intent: { operation: "purchase", service: input.service, amountUnits: quoted, seller: input.seller, reference: input.reference },
      prefix: "read", expectedSats: input.expectedSats, requestId: input.requestId,
      refusal: { message: `This read costs exactly ${quoted} sats. Confirm that amount to continue; nothing was charged.`,
        quote: { service: input.service, amountSats: quoted, payTo: input.seller, sellerSats: split.seller.toString(), reserveSats: split.reserve.toString() } },
    }, action);
  }
  async function chargeWithAction<T>(userId: string, input: {
    intent: FinanceIntent & { operation: "fee" | "purchase" }; prefix: string; expectedSats: unknown; requestId: string;
    refusal: { message: string; quote: Record<string, string> };
  }, action: () => Promise<T>): Promise<ChargeOutcome<T>> {
    if (typeof input.requestId !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(input.requestId)) {
      fail("A stable request ID (Idempotency-Key, 16–128 letters, digits, _ or -) is required for a paid action", 400);
    }
    const quoted = input.intent.amountUnits;
    const intent = financeIntentSchema.parse(input.intent);
    const requestId = `${input.prefix}:${input.intent.service}:${input.requestId}`;
    const effects: WalletScope["afterCommit"] = [];
    const done = await verifiedPosting(() => transaction(async c => {
      const prior = (await c.query(`SELECT details FROM audit_logs WHERE user_id=$1 AND action=$2 AND resource_id=$3 AND status='success'`,
        [userId, POSTED, requestId])).rows;
      if (prior.length > 1) fail("Duplicate posting evidence; reconciliation required", 423);
      if (prior.length === 1) return { replayed: true as const, fee: serviceFeeOutcome(await outcome(c, prior[0].details.receiptId)) };
      // Recover an existing posting first; only new spending must match the current fee.
      if (String(input.expectedSats ?? "") !== quoted) {
        throw Object.assign(new Error(input.refusal.message), { status: 409, quote: input.refusal.quote });
      }
      const at = new Date().toISOString();
      const { s, plan } = await prepare(c, userId, intent, at);
      await applyEffects(c, plan);
      await writeLedgers(c, plan, userId, requestId);
      const receiptId = await publishReceipt(c, s, plan, userId, requestId, SERVICE_FEE_QUOTE);
      const scope: WalletScope = { db: drizzle(c, { schema }), active: true, afterCommit: effects };
      let result: T;
      try { result = await outsideVerifiedPosting(() => walletScope.run(scope, action)); }
      finally { scope.active = false; }
      return { replayed: false as const, result, fee: serviceFeeOutcome(await outcome(c, receiptId)) };
    }, true));
    if (!done.replayed) for (const effect of effects) void Promise.resolve().then(effect).catch(e => console.error("[Service fee after commit]", e?.message));
    return done;
  }
  return { state, quote, post, review, publicRecords, publicRecord, participantEvidence, chargeServiceFee, chargePaidRead };
}
type ChargeOutcome<T> = { replayed: false; result: T; fee: ServiceFeeOutcome } | { replayed: true; fee: ServiceFeeOutcome };
function paidReadTerms(intent: { service: PaidReadKind; reference: string }) {
  return { service: intent.service, reference: intent.reference, sellerBasisPoints: "9000" as const, reserve: PUBLIC_RESERVE_ADDRESS };
}
const SERVICE_FEE_QUOTE = "service-fee-exact-v1";
export type ServiceFeeOutcome = { receiptId: string; blockNumber: number; amountSats: string; payTo: string;
  explorerUrl: string; evidence: FinanceEvidence };
function serviceFeeOutcome(o: { receiptId: string; blockNumber: number; evidence: FinanceEvidence }): ServiceFeeOutcome {
  const r = o.evidence.record as FinanceRecord;
  return { receiptId: o.receiptId, blockNumber: o.blockNumber, amountSats: r.amountUnits, payTo: r.to ?? PUBLIC_RESERVE_ADDRESS,
    explorerUrl: "/nexus-explorer?view=finance", evidence: o.evidence };
}
/** SHA-256 commitment binding a fee record to its paid action without publishing the action's fields. */
export function serviceFeeReference(action: unknown) { return hash(action); }
/** Expresses a current NXT-denominated fee in internal sats (1 NXT = 1,000 sats), rounded up to a whole sat. */
export function nxtFeeToSats(feeNxt: string): bigint {
  const units = decimalUnits(feeNxt);
  if (units <= 0n) fail("Invalid fee", 400);
  return (units + 99_999n) / 100_000n;
}
async function wnEvent(c: PoolClient, owner: string, p: Plan, type: string, sats: bigint, wnusd: bigint) {
  const id = randomUUID();
  await c.query(`INSERT INTO wnusd_transactions(id,user_id,position_id,type,sats_delta,wnusd_delta,nxt_fee,col_ratio_pct,btc_usd_at_time)
    VALUES($1,$2,$3,$4,$5::bigint,$6::numeric,0,$7,$8)`,
  [id, owner, p.positionId, type, sats.toString(), fixed(wnusd), p.colRatioPct, p.btcUsdAtMint]);
  return id;
}
export function registerInternalFinance(app: Express, getPool: () => Promise<Pool>, authenticate: RequestHandler,
    pilot: () => PortableIssuer | undefined = financePortableIssuer) {
  void getPool().then(ensurePublicReserve).catch(error =>
    console.error("[internal-finance] Public reserve account could not be prepared; conversions stay unavailable:", error?.message ?? error));
  const handler = (method: "state" | "quote" | "post" | "review" | "publicRecords"): RequestHandler => async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const service = createInternalFinance(await getPool());
      const result = method === "publicRecords" ? await service.publicRecords(req.query.before === undefined ? undefined : Number(req.query.before)) : method === "state" ? await service.state(req.user!.id)
        : await service[method](req.user!.id, req.body);
      res.json(result);
    } catch (error: any) {
      const status = error?.name === "ZodError" ? 400 : [400, 403, 404, 409, 423].includes(error?.status) ? error.status : 503;
      res.status(status).json({ error: status === 503 ? "Financial evidence is unavailable; no new outcome can be asserted. Recover any pending request before retrying." :
        status === 400 && error?.name === "ZodError" ? "Invalid exact financial request" : error.message });
    }
  };
  app.get("/api/internal-finance/public", handler("publicRecords"));
  // Spectral Mirror records this public observation when the browser is back online.
  app.get("/api/internal-finance/public/:receiptId", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try { res.json(await createInternalFinance(await getPool()).publicRecord(String(req.params.receiptId))); }
    catch (error: any) {
      const status = [400, 404].includes(error?.status) ? error.status : 503;
      res.status(status).json({ error: status === 503 ? "Explorer financial records are unavailable; nothing was recorded." : error.message });
    }
  });
  // Same evidence workflow as WLS builds: a signed .wlsproof plus a block-link file for the verifier.
  const exportWindows = new Map<string, { until: number; count: number }>();
  for (const kind of ["portable-proof", "block-link"] as const) {
    app.get(`/api/internal-finance/receipts/:receiptId/${kind}`, authenticate, monetaryReceiptOwnerBoundary, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      const now = Date.now(), actor = req.user!.id;
      if (exportWindows.size >= 4096) for (const [k, w] of exportWindows) if (w.until <= now) exportWindows.delete(k);
      let window = exportWindows.get(actor);
      if (!window || window.until <= now) exportWindows.set(actor, window = { until: now + 60_000, count: 0 });
      if (++window.count > 30) { res.status(429).json({ error: "Export limit reached. Retry after one minute." }); return; }
      const issuer = pilot();
      if (!issuer) { res.status(404).json({ error: "Signed financial proof export is not configured in this environment" }); return; }
      try {
        const evidence = await createInternalFinance(await getPool()).participantEvidence(actor, String(req.params.receiptId));
        if (kind === "block-link") {
          const link: FinanceBlockLink = { schema: FINANCE_LINK_SCHEMA, opening: evidence.nonce, block: evidence.block };
          res.json({ link: portableCanonical(link) }); return;
        }
        const record = JSON.parse(JSON.stringify(evidence.record));
        res.json({ proof: issuer.seal({ version: 1, kind: "finance", keyId: issuer.keyId, issuedAt: new Date().toISOString(),
          claim: { receiptId: evidence.record.receiptId, recordVersion: evidence.version,
            recordDigest: createHash("sha256").update(portableCanonical(record)).digest("hex") },
          payload: { record } }) });
      } catch (error: any) {
        const status = [400, 403, 404, 409, 423].includes(error?.status) ? error.status : 503;
        res.status(status).json({ error: status === 503 ? "Financial evidence is unavailable; nothing was signed." : error.message });
      }
    });
  }
  // Recipient browsing within financial transfers: a tapped wave channel address
  // resolves to that account's wallet address. Nothing is resolved in bulk.
  const resolveWindows = new Map<string, { until: number; count: number }>();
  app.get("/api/internal-finance/recipient-wallet", authenticate, monetaryReceiptOwnerBoundary, async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const now = Date.now(), actor = req.user!.id;
    if (resolveWindows.size >= 4096) for (const [k, w] of resolveWindows) if (w.until <= now) resolveWindows.delete(k);
    let window = resolveWindows.get(actor);
    if (!window || window.until <= now) resolveWindows.set(actor, window = { until: now + 60_000, count: 0 });
    if (++window.count > 30) { res.status(429).json({ error: "Too many recipient selections. Retry after one minute." }); return; }
    try {
      const { resolveWaveRecipientWallet } = await import("./wave-recipient-directory");
      const found = await resolveWaveRecipientWallet(await getPool(), actor, req.query.wave);
      if (!found) { res.status(404).json({ error: "This wave channel address is not a listed recipient with one wallet." }); return; }
      res.json(found);
    } catch {
      res.status(503).json({ error: "Recipient lookup is unavailable. Enter the wallet address instead or retry." });
    }
  });
  app.get("/api/internal-finance/state", authenticate, monetaryReceiptOwnerBoundary, handler("state"));
  for (const name of ["quote", "post", "review"] as const) {
    app.post(`/api/internal-finance/${name}`, authenticate, monetaryReceiptOwnerBoundary, (req, res, next) => {
      try {
        const origin = new URL(req.get("Origin") ?? "");
        const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
        if (origin.origin !== req.get("Origin") || origin.host !== req.get("host") ||
            origin.protocol !== "https:" && !(loopback && origin.protocol === "http:")) throw new Error();
      } catch { res.status(403).json({ error: "Use the same-origin financial interface" }); return; }
      if (!req.is("application/json")) { res.status(415).json({ error: "Use a JSON financial request" }); return; }
      next();
    }, handler(name));
  }
}
