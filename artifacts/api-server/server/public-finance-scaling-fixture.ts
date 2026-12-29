// Synthetic data only. Used by the disposable PostgreSQL scaling test; no app startup.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { monetaryDigest as hash, includeBundleReceipt } from "./monetary-verification";
import { reward } from "./verified-sats-staking";
import { includeAdapterPublicReceipt } from "./adapter-public-finance";
import { bundleValuation, formatUnits8 } from "./bundle-valuation";
import { ADAPTER_FINANCE_DOMAIN } from "@shared/adapter-finance";

const PREFIX = "NEXUS_MONETARY_V1:";

/** Current monetary tip, so fixture blocks can interleave with real postings. */
async function chainTip(pool: Pool) {
  const tip = (await pool.query("SELECT block_number,content FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1")).rows[0];
  return tip ? { next: tip.block_number + 1, previousHash: JSON.parse(tip.content.slice(PREFIX.length)).hash as string }
    : { next: 0, previousHash: "0".repeat(64) };
}

async function walletOf(pool: Pool, userId: string) {
  const rows = (await pool.query("SELECT id,address FROM wallets WHERE user_id=$1", [userId])).rows;
  if (rows.length !== 1) throw new Error("Fixture wallet missing");
  return rows[0] as { id: string; address: string };
}

/**
 * One owner's staking lineage, appended one receipt at a time so receipts of
 * several owners and adapters can share a page. The first `legacyPrivate`
 * receipts are pre-disclosure history: private posting and block only, with
 * no public adapter receipt.
 */
export async function stakingLineage(pool: Pool, owner: string, founder: string,
  options: { stakeId?: number; legacyPrivate?: number; privateNote?: string } = {}) {
  const stakeId = options.stakeId ?? 100, legacyPrivate = options.legacyPrivate ?? 0;
  const privateNote = options.privateNote ?? "DO-NOT-DISCLOSE";
  const ownerWallet = await walletOf(pool, owner), funderWallet = await walletOf(pool, founder);
  let parent: any = null, parentId: string | null = null, parentCommitment: string | null = null, i = 0;
  const privateIds: string[] = [], publicIds: string[] = [], commitments: string[] = [];
  const block = async (id: string, receipt: any, action: string, resourceId = id) => {
    const tip = await chainTip(pool);
    const nonce = "a".repeat(64), commitment = hash({ nonce, receipt });
    const unsigned = { version: 1, blockNumber: tip.next, receiptId: id, commitment, previousHash: tip.previousHash };
    const body = { ...unsigned, hash: hash(unsigned) };
    await pool.query(`INSERT INTO blockchain_blocks(id,block_number,content,tx_count,transactions,nxt_reward)
      VALUES($1,$2,$3,1,$4,0)`, [randomUUID(), body.blockNumber, PREFIX + JSON.stringify(body), JSON.stringify([id])]);
    await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
      VALUES($1,$2,$3,'sats_staking',$4,$5,'success')`, [id, owner, action, resourceId,
      JSON.stringify({ nonce, receipt, commitment, blockNumber: body.blockNumber })]);
    return commitment;
  };
  async function append() {
    const id = randomUUID(), approvalId = randomUUID(), requestId = randomUUID(), disclosed = i >= legacyPrivate;
    const at = new Date(Date.UTC(2020, 0, 1) + i * 8 * 86400000).toISOString();
    const intent = i ? { operation: "extend", stakeId, lockDays: 7 } : { operation: "stake", amountSats: 1000, lockDays: 7 };
    const fundingUnits = String(reward("1000", 7)), rewardUnits = parent?.rewardUnits ?? "0";
    const before = { stake: parent, parentId, privateSyntheticNote: privateNote };
    const after = { stakeId, amountSats: "1000", lockDays: 7,
      maturesAt: new Date(Date.parse(at) + 7 * 86400000).toISOString(), rewardUnits: fundingUnits, status: "active" };
    const plan = { version: 2, userId: owner, intent, snapshotHash: hash(before),
      expiresAt: "2040-01-01T00:00:00.000Z", rewardFundingUserId: founder,
      evidence: { backingReviewed: true, rewardFundingReviewed: true, backingReference: "synthetic backing only",
        rewardFundingReference: "synthetic funding only", noHistoricalRepair: true, noLinkedIssuance: true } };
    await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
      VALUES($1,$2,'sats_staking_approved','sats_staking',$3,$4,'success')`, [approvalId, founder, owner, JSON.stringify(plan)]);
    const principalDelta = i ? "0" : "-1000";
    const ln = (await pool.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,status)
      VALUES($1,$2,$3,'completed') RETURNING id`, [owner, `verified_${intent.operation}`, principalDelta])).rows[0].id;
    const entries: any[] = [];
    for (const [amount, from, to, type] of [
      [fundingUnits, funderWallet.id, null, "staking_reward_reserve"],
      ...(i ? [[rewardUnits, null, ownerWallet.id, "staking_reward_release"]] : []),
    ] as any[]) {
      const txid = randomUUID();
      const fixed = `${BigInt(amount) / 100000000n}.${(BigInt(amount) % 100000000n).toString().padStart(8, "0")}`;
      await pool.query(`INSERT INTO transactions(id,from_wallet_id,to_wallet_id,amount,fee,type,status,metadata)
        VALUES($1,$2,$3,$4,0,$5,'confirmed',$6)`, [txid, from, to, fixed, type, JSON.stringify({ stakingReceiptId: id })]);
      entries.push([txid, amount, from, to, type]);
    }
    const source = { userId: owner, receiptId: id, approvalId, requestId, at, intent, before, after,
      parentId, authorisation: { id: approvalId, reviewerId: founder, plan }, principalDelta,
      fundingUnits, rewardUnits, penaltyUnits: "0", lightningId: ln, nxtEntries: entries, confirmPublic: disclosed, rateSchedule: "annual_bp_v1" };
    await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource_id,details,status)
      VALUES($1,$2,'sats_staking_posted',$3,$4,'success')`, [randomUUID(), owner, String(stakeId), JSON.stringify(source)]);
    const commitment = await block(id, { version: 2, adapter: "sats_staking_v2", receiptId: id, userId: owner, source }, "monetary_staking_receipt_v2");
    let publicId: string | null = null;
    if (disclosed) {
      publicId = randomUUID();
      const effects: any[] = [], me = ownerWallet.address, funder = funderWallet.address;
      const add = (address: string, asset: string, account: string, n: bigint) => {
        if (n) effects.push({ address, asset, account, deltaUnits: String(n) });
      };
      add(me, "SATS", "available", BigInt(principalDelta));
      add(me, "SATS", "principal_escrow", -BigInt(principalDelta));
      add(funder, "NXT", "available", -BigInt(fundingUnits));
      add(me, "NXT", "available", BigInt(rewardUnits));
      add(me, "NXT", "reward_escrow", BigInt(fundingUnits) - BigInt(rewardUnits));
      const state = (v: any) => v ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "stakeId")) : null;
      await block(publicId, { version: 2, domain: ADAPTER_FINANCE_DOMAIN, receiptId: publicId,
        from: me, to: null, feeUnits: "0", sourceCommitment: commitment, effects,
        authorisation: { kind: "authenticated_wallet_owner", requestDigest: hash({ requestId, approvalId, intent, maximumPenaltyUnits: null }) },
        operation: intent.operation, recordedAt: at, amountUnits: "1000", asset: "SATS",
        terms: { internalSatsPerNxt: "1000", externalSettlement: false, before: state(parent), after: state(after),
          fundingAddress: funder, principalDelta, fundingUnits, rewardUnits, penaltyUnits: "0",
          maximumPenaltyUnits: null, parentCommitment, rateSchedule: "annual_bp_v1" } }, "monetary_public_adapter_v2", id);
      publicIds.push(publicId);
    }
    privateIds.push(id); commitments.push(commitment);
    parent = after; parentId = id; parentCommitment = commitment; i++;
    return { privateId: id, publicId, commitment, approvalId, requestId };
  }
  return { append, privateIds, publicIds, commitments };
}

export async function seedStakingHistory(pool: Pool, owner: string, founder: string, count = 75) {
  const lineage = await stakingLineage(pool, owner, founder);
  for (let i = 0; i < count; i++) await lineage.append();
  const tip = await chainTip(pool);
  return { privateIds: lineage.privateIds, publicIds: lineage.publicIds, nextBlock: tip.next, previousHash: tip.previousHash };
}

/**
 * A prospectively disclosed NXT bundle, written through the production bundle
 * receipt and public adapter inclusion paths inside one transaction. Requires
 * the caller's schema to include spectral_bundles. No balance is debited.
 */
export async function seedBundleReceipt(pool: Pool, owner: string, nxtUnits: bigint, btcUsd = "66000") {
  const wallet = await walletOf(pool, owner), quote = bundleValuation(nxtUnits, btcUsd);
  const bundleId = randomUUID(), positionId = randomUUID(), receiptId = randomUUID();
  const requestId = randomUUID(), auditId = randomUUID(), amount = formatUnits8(nxtUnits);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO spectral_bundles(id,user_id,nxt_locked,runes_locked,sats_locked,total_sats_eq,
      total_usd_value,wnusd_minted,col_ratio_pct,btc_usd_at_mint,status) VALUES($1,$2,$3,0,0,$4,$5,$6,'150.00',$7,'active')`,
      [bundleId, owner, amount, quote.satsEquivalent, quote.usd, quote.issuance, quote.btcUsd]);
    await client.query(`INSERT INTO wnusd_positions(id,user_id,collateral_sats,nxt_fee_sent,wnusd_minted,status,col_ratio_pct,btc_usd_at_mint)
      VALUES($1,$2,0,0,$3,'active','150.00',$4)`, [positionId, owner, quote.issuance, quote.btcUsd]);
    await client.query(`INSERT INTO wnusd_transactions(id,user_id,position_id,type,sats_delta,wnusd_delta,nxt_fee,col_ratio_pct,btc_usd_at_time)
      VALUES($1,$2,$3,'bundle_mint',0,$4,0,'150.00',$5)`, [randomUUID(), owner, positionId, quote.issuance, quote.btcUsd]);
    await client.query(`INSERT INTO transactions(id,from_wallet_id,to_wallet_id,amount,fee,type,status,metadata)
      VALUES($1,$2,NULL,$3,0,'spectral_bundle_collateral','confirmed',$4)`, [receiptId, wallet.id, amount,
      JSON.stringify({ bundleId, positionId, asset: "NXT", custody: "internal_wallet_debit", satsDebited: "0", runesDebited: "0" })]);
    const response: any = { ok: true, requestId, bundle: { id: bundleId }, positionId, receiptId };
    const details = { requestId, payload: { nxtUnits: String(nxtUnits) }, response, confirmPublic: true, positionId, receiptId,
      valuationQuote: { btcUsdUnits8: quote.priceUnits, rounding: quote.rounding } };
    await client.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
      VALUES($1,$2,'spectral_bundle_nxt_posted','spectral_bundle',$3,$4,'success')`, [auditId, owner, bundleId, JSON.stringify(details)]);
    const tx = drizzle(client);
    response.verification = await includeBundleReceipt(tx, { receiptId, userId: owner, requestId, amountUnits: String(nxtUnits) });
    await client.query("UPDATE audit_logs SET details=$2 WHERE id=$1", [auditId, JSON.stringify(details)]);
    const evidence = await includeAdapterPublicReceipt(tx, owner, receiptId);
    await client.query("COMMIT");
    return { privateId: receiptId, publicId: evidence.record.receiptId, bundleId, positionId, requestId, auditId };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function padMonetarySegment(pool: Pool, target: number) {
  const tip = await chainTip(pool);
  let previousHash = tip.previousHash;
  const values: any[] = [];
  for (let n = tip.next; n < target; n++) {
    const id = randomUUID(), unsigned = { version: 1, blockNumber: n, receiptId: id, commitment: "b".repeat(64), previousHash };
    const body = { ...unsigned, hash: hash(unsigned) };
    previousHash = body.hash;
    values.push({ id, n, content: PREFIX + JSON.stringify(body), transactions: [id] });
  }
  await pool.query(`INSERT INTO blockchain_blocks(id,block_number,content,tx_count,transactions,nxt_reward)
    SELECT id,n,content,1,transactions,0 FROM jsonb_to_recordset($1::jsonb)
    AS x(id text,n integer,content text,transactions jsonb)`, [JSON.stringify(values)]);
}
