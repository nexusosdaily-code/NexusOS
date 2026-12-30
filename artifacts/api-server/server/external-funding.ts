import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { externalReceipt, fundingRequest, type ExternalReceipt, EXTERNAL_FUNDING_NOTICE } from "@shared/external-funding";
import { verifiedPosting } from "./monetary-policy";
import { appendMonetaryReceipt, monetaryDigest, monetaryInclusionMatches } from "./monetary-verification";
import { assertUserOutgoingAllowed } from "./founder-wallet-lock";

export const EXTERNAL_RECEIPT_ACTION = "external_entitlement_receipt_v1";
const ACTION = EXTERNAL_RECEIPT_ACTION;
const proofSchema = z.object({
  provider: z.literal("blink"), account: z.string().min(1), asset: z.literal("BTC"),
  network: z.literal("bitcoin-mainnet"), direction: z.literal("RECEIVE"),
  outcome: z.literal("settled"), paymentHash: z.string().regex(/^[a-f0-9]{64}$/),
  amountSats: fundingRequest.shape.amountSats, reference: z.string().min(1).max(200),
  ownerBinding: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
/** A future trusted adapter must independently read the exact incoming provider
 * record AND the immutable ownership binding recorded when its invoice was
 * issued. Neither browser claims nor aggregate wallet balances implement this.
 * Deliberately not wired to a live adapter, route, timer or legacy deposit. */
export interface BitcoinFundingReader {
  account(): Promise<string>;
  incoming(account: string, paymentHash: string): Promise<unknown>;
}
export const fundingOwnerBinding = (owner: string, address: string, account: string, request: z.infer<typeof fundingRequest>) =>
  monetaryDigest({ domain: "prospective-bitcoin-funding-v1", owner, address, account, ...request });

async function tx<T>(pool: Pick<Pool, "connect">, work: (c: PoolClient) => Promise<T>) {
  return verifiedPosting(async () => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); await c.query("SET LOCAL lock_timeout='5s'"); const result = await work(c); await c.query("COMMIT"); return result; }
    catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  });
}
async function addressOf(c: PoolClient, owner: string) {
  const rows = (await c.query("SELECT address FROM wallets WHERE user_id=$1", [owner])).rows;
  if (rows.length !== 1 || !externalReceipt.shape.address.safeParse(rows[0].address).success) throw new Error("Exact owned public wallet address required");
  return rows[0].address as string;
}
async function publish(c: PoolClient, owner: string, record: ExternalReceipt) {
  externalReceipt.parse(record);
  await appendMonetaryReceipt(drizzle(c), record.receiptId, owner, record, ACTION);
  if (!await monetaryInclusionMatches(drizzle(c), record.receiptId, owner, ACTION, record)) throw new Error("External receipt readback failed");
}
function publicRecord(id: string, operation: ExternalReceipt["operation"], address: string, amount: string, prior: string | null = null, fee = "0"): ExternalReceipt {
  return externalReceipt.parse({ version: 1, profile: "prospective_bitcoin_entitlement", receiptId: id, operation,
    address, asset: "BTC", network: "bitcoin-mainnet", amountSats: amount, feeSats: fee, priorReceiptId: prior });
}

export function bitcoinFundingService(pool: Pick<Pool, "connect">, reader: BitcoinFundingReader) {
  async function admit(owner: string, raw: z.infer<typeof fundingRequest>) {
    const request = fundingRequest.parse(raw);
    // Exact owner-bound replay is read-only even if a hold was imposed later.
    const prior = await tx(pool, async c => (await c.query(
      "SELECT * FROM external_funding_sources WHERE owner=$1 AND request_id=$2", [owner, request.requestId])).rows[0]);
    if (prior) {
      if (prior.payment_hash !== request.paymentHash || String(prior.amount_sats) !== request.amountSats) throw new Error("Funding retry fields changed");
      await tx(pool, c => checkFundingSource(c, prior));
      return prior.receipt_id as string;
    }
    const account = await reader.account();
    const address = await tx(pool, c => addressOf(c, owner));
    const evidence = proofSchema.parse(await reader.incoming(account, request.paymentHash));
    if (evidence.account !== account || evidence.paymentHash !== request.paymentHash ||
        evidence.amountSats !== request.amountSats ||
        evidence.ownerBinding !== fundingOwnerBinding(owner, address, account, request)) throw new Error("Independent customer funding evidence mismatch");
    return tx(pool, async c => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`legacy-wallet:${owner}`]);
      const user = (await c.query("SELECT is_active FROM users WHERE id=$1 FOR UPDATE", [owner])).rows[0];
      if (!user?.is_active || await addressOf(c, owner) !== address) throw new Error("Funding owner changed or inactive");
      await assertUserOutgoingAllowed(owner, c);
      const repeated = (await c.query("SELECT * FROM external_funding_sources WHERE owner=$1 AND request_id=$2", [owner, request.requestId])).rows[0];
      if (repeated) {
        if (monetaryDigest(repeated.evidence) !== monetaryDigest(evidence)) throw new Error("Funding retry evidence changed");
        await checkFundingSource(c, repeated); return repeated.receipt_id as string;
      }
      // Also refuse an old incoming credit. This must never reclassify history
      // or add entitlement on top of a previously credited provider payment.
      const old = await c.query("SELECT 1 FROM lightning_transactions WHERE type='deposit' AND lower(payment_hash)=$1 LIMIT 1", [request.paymentHash]);
      if (old.rowCount) throw new Error("Historical deposit requires separate review; not prospectively admissible");
      const id = randomUUID(), receiptId = randomUUID();
      await c.query(`INSERT INTO external_funding_sources
        (id,owner,address,request_id,provider,account,network,payment_hash,reference,amount_sats,remaining_sats,evidence,receipt_id)
        VALUES($1,$2,$3,$4,'blink',$5,'bitcoin-mainnet',$6,$7,$8,$8,$9::jsonb,$10)`,
      [id, owner, address, request.requestId, account, request.paymentHash, evidence.reference, request.amountSats, JSON.stringify(evidence), receiptId]);
      await publish(c, owner, publicRecord(receiptId, "funding_verified", address, request.amountSats));
      return receiptId;
    });
  }
  return { admit };
}

async function checkFundingSource(c: PoolClient, s: any) {
  const p = proofSchema.parse(s.evidence);
  if (s.provider !== p.provider || s.account !== p.account || s.network !== p.network || s.payment_hash !== p.paymentHash ||
      s.reference !== p.reference || String(s.amount_sats) !== p.amountSats ||
      p.ownerBinding !== fundingOwnerBinding(s.owner, s.address, s.account, {
        requestId: s.request_id, paymentHash: s.payment_hash, amountSats: String(s.amount_sats),
      }) || !await monetaryInclusionMatches(drizzle(c), s.receipt_id, s.owner, ACTION,
        publicRecord(s.receipt_id, "funding_verified", s.address, String(s.amount_sats)))) throw new Error("Funding source or receipt mismatch");
}
type Allocation = { sourceId: string; amountSats: string };
/** Called ONLY in the payment intent's transaction, after the owner lock.
 * This ledger is the spending balance, not an extra copy of internal sats.
 * No entitlement follows internal transfers, swaps, staking or redemption. */
export async function reserveBitcoinFunding(c: PoolClient, owner: string, intentId: string, account: string, amount: string, authorisation: unknown) {
  const needed = BigInt(fundingRequest.shape.amountSats.parse(amount));
  const sources = (await c.query(`SELECT * FROM external_funding_sources WHERE owner=$1 AND account=$2
    AND remaining_sats>0 ORDER BY id FOR UPDATE`, [owner, account])).rows;
  let left = needed;
  const allocations: Allocation[] = [], address = await addressOf(c, owner);
  for (const source of sources) {
    if (left === 0n) break;
    await checkFundingSource(c, source);
    if (source.address !== address) throw new Error("Funding address changed; review required");
    const used = left < BigInt(source.remaining_sats) ? left : BigInt(source.remaining_sats);
    allocations.push({ sourceId: source.id, amountSats: String(used) });
    await c.query("UPDATE external_funding_sources SET remaining_sats=remaining_sats-$2 WHERE id=$1", [source.id, String(used)]);
    left -= used;
  }
  if (left !== 0n) throw new Error("Insufficient independently verified Bitcoin funding");
  const receiptId = randomUUID();
  await c.query(`INSERT INTO external_payment_holds(intent_id,owner,address,account,reserved_sats,allocations,authorisation_digest,receipt_id)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`, [intentId, owner, address, account, amount, JSON.stringify(allocations), monetaryDigest(authorisation), receiptId]);
  await publish(c, owner, publicRecord(receiptId, "payment_reserved", address, amount));
  return receiptId;
}

export async function checkBitcoinHold(c: PoolClient, owner: string, id: string, d: any, settled: boolean) {
  const h = (await c.query("SELECT * FROM external_payment_holds WHERE intent_id=$1 AND owner=$2 FOR UPDATE", [id, owner])).rows[0];
  if (!h || h.account !== d.account || h.reserved_sats !== d.authorisation.reservedSats ||
      h.authorisation_digest !== monetaryDigest(d.authorisation) || h.receipt_id !== d.fundingReceiptId ||
      (settled ? h.consumed_sats !== String(BigInt(d.amountSats) + BigInt(d.proof.feeSats)) : h.consumed_sats !== null) ||
      !await monetaryInclusionMatches(drizzle(c), h.receipt_id, owner, ACTION,
        publicRecord(h.receipt_id, "payment_reserved", h.address, h.reserved_sats))) throw new Error("Bitcoin funding hold mismatch");
  const allocations = z.array(z.object({sourceId:z.string().uuid(),amountSats:fundingRequest.shape.amountSats}).strict()).min(1).parse(h.allocations);
  if (new Set(allocations.map(a => a.sourceId)).size !== allocations.length ||
      allocations.reduce((n, a) => n + BigInt(a.amountSats), 0n) !== BigInt(h.reserved_sats)) throw new Error("Funding allocations mismatch");
  for (const a of allocations) {
    const source = (await c.query("SELECT * FROM external_funding_sources WHERE id=$1 AND owner=$2", [a.sourceId, owner])).rows[0];
    if (!source || source.account !== h.account || source.address !== h.address || BigInt(a.amountSats) > BigInt(source.amount_sats)) throw new Error("Funding allocation owner mismatch");
    await checkFundingSource(c, source);
  }
  if (settled && !await monetaryInclusionMatches(drizzle(c), h.settlement_receipt_id, owner, ACTION,
    publicRecord(h.settlement_receipt_id, "payment_settled", h.address, d.amountSats, h.receipt_id, d.proof.feeSats))) throw new Error("Funding settlement receipt mismatch");
  return { h, allocations };
}

export async function settleBitcoinFunding(c: PoolClient, owner: string, id: string, d: any, fee: string) {
  const { h, allocations } = await checkBitcoinHold(c, owner, id, d, false);
  if (!/^(0|[1-9]\d{0,15})$/.test(fee) || d.amountSats !== d.authorisation.amountSats ||
      BigInt(fee) > BigInt(d.authorisation.feeReserveSats)) throw new Error("Exact authorised settlement amount and fee required");
  const consumed = BigInt(d.amountSats) + BigInt(fee);
  let unused = BigInt(h.reserved_sats) - consumed;
  if (unused < 0n) throw new Error("Provider fee exceeds reserved funding");
  // Return ONLY proven unused fee to its original lots; never to mixed sats.
  for (const a of [...allocations].reverse()) {
    const returned = unused < BigInt(a.amountSats) ? unused : BigInt(a.amountSats);
    if (returned > 0n) await c.query("UPDATE external_funding_sources SET remaining_sats=remaining_sats+$2 WHERE id=$1", [a.sourceId, String(returned)]);
    unused -= returned;
  }
  const receiptId = randomUUID();
  await c.query("UPDATE external_payment_holds SET consumed_sats=$2,settlement_receipt_id=$3 WHERE intent_id=$1", [id, String(consumed), receiptId]);
  await publish(c, owner, publicRecord(receiptId, "payment_settled", h.address, d.amountSats, h.receipt_id, fee));
}

/** Only allowlisted prospective projections. Private legacy receipts are not
 * selected or republished. Receipt openings contain no private provider proof. */
export async function publicBitcoinReceipts(pool: Pick<Pool, "connect">, before?: number) {
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 0 || before > 2147483647)) throw new Error("Invalid receipt cursor");
  return tx(pool, async c => {
    const rows = (await c.query(`SELECT user_id,details FROM audit_logs WHERE action=$1 AND status='success'
      AND ($2::integer IS NULL OR (details->>'blockNumber')::integer<$2)
      ORDER BY (details->>'blockNumber')::integer DESC LIMIT 50`, [ACTION, before ?? null])).rows;
    const records = [];
    for (const row of rows) {
      const record = await checkedPublicExternalRow(c, row);
      records.push({ record, nonce: row.details.nonce, commitment: row.details.commitment, blockNumber: row.details.blockNumber });
    }
    return { records, nextCursor: records.length === 50 ? records.at(-1)!.blockNumber : null, notice: EXTERNAL_FUNDING_NOTICE };
  });
}

/** Re-derives one public external receipt from its authoritative funding source or hold. */
export async function checkedPublicExternalRow(c: PoolClient, row: { user_id: string; details: any }) {
  const record = externalReceipt.parse(row.details.receipt);
  if (!await monetaryInclusionMatches(drizzle(c), record.receiptId, row.user_id, ACTION, record)) throw new Error("Public funding receipt needs reconciliation");
  if (record.operation === "funding_verified") {
    const s = (await c.query("SELECT * FROM external_funding_sources WHERE receipt_id=$1 AND owner=$2", [record.receiptId, row.user_id])).rows[0];
    if (!s) throw new Error("Public funding source missing");
    await checkFundingSource(c, s);
  } else {
    const h = (await c.query("SELECT * FROM external_payment_holds WHERE (receipt_id=$1 OR settlement_receipt_id=$1) AND owner=$2", [record.receiptId, row.user_id])).rows[0];
    const i = h && (await c.query("SELECT details FROM audit_logs WHERE id=$1 AND user_id=$2 AND action='verified_lightning_intent_v1'", [h.intent_id,row.user_id])).rows[0];
    if (!h || !i) throw new Error("Public payment source missing");
    await checkBitcoinHold(c, row.user_id, h.intent_id, i.details, i.details.state === "settled");
  }
  return record;
}
