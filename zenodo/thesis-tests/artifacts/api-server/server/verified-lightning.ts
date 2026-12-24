import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { bech32 } from "bech32";
import { z } from "zod";
import { assertUserOutgoingAllowed } from "./founder-wallet-lock";
import { verifiedPosting } from "./monetary-policy";
import { invoicePaymentHash } from "./withdrawal-reconciliation";
import { appendMonetaryReceipt, monetaryDigest, monetaryInclusionMatches } from "./monetary-verification";
import type { VerifiedLightningProvider } from "./verified-lightning-provider";
import { assertNewExternalSpendingApproved } from "./external-spending-gate";
import { reserveBitcoinFunding, checkBitcoinHold, settleBitcoinFunding } from "./external-funding";
import { lightningPublicRecord } from "@shared/wls-chain-receipt";

const INTENT = "verified_lightning_intent_v1", INCLUDED = "verified_lightning_receipt_v1";
const integer = z.string().regex(/^(0|[1-9]\d{0,15})$/);
export const verifiedLightningRequest = z.object({
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
  bolt11: z.string().min(20).max(20000),
  feeReserveSats: integer.refine(s => BigInt(s) <= 10000n),
}).strict();
type Input = z.infer<typeof verifiedLightningRequest>;

export function lightningInvoiceUnits(invoice: string) {
  const paymentHash = invoicePaymentHash(invoice);
  const { prefix } = bech32.decode(invoice.toLowerCase(), 20000);
  const m = /^lnbc(\d+)([munp]?)$/.exec(prefix);
  if (!m) throw new Error("An exact-amount mainnet BOLT11 invoice is required");
  const value = BigInt(m[1]), multiplier: Record<string, bigint> = { "": 1000000000000n, m: 1000000000n, u: 1000000n, n: 1000n, p: 1n };
  // Work in tenths of millisats, then require whole sats, without floating point.
  const units = value * multiplier[m[2]];
  if (units % 10000n !== 0n) throw new Error("Invoice must specify whole satoshis");
  const amountSats = units / 10000n;
  if (amountSats < 1n || amountSats > 250000n) throw new Error("Invoice must be between 1 and 250,000 sats");
  return { paymentHash, amountSats: String(amountSats) };
}

async function transaction<T>(pool: Pick<Pool, "connect">, work: (c: PoolClient) => Promise<T>) {
  return verifiedPosting(async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL lock_timeout='5s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (error) { await c.query("ROLLBACK").catch(() => {}); throw error; }
    finally { c.release(); }
  });
}
async function intent(c: PoolClient, owner: string, id: string, lock = false) {
  const row = (await c.query(`SELECT * FROM audit_logs WHERE id=$1 AND user_id=$2 AND action=$3${lock ? " FOR UPDATE" : ""}`,
    [id, owner, INTENT])).rows[0];
  if (!row) throw Object.assign(new Error("Owned Lightning intent not found"), { status: 404, code: "OWNED_LIGHTNING_INTENT_NOT_FOUND" });
  return row;
}
async function save(c: PoolClient, row: any, details: any) {
  await c.query("UPDATE audit_logs SET details=$2::jsonb WHERE id=$1", [row.id, JSON.stringify(details)]);
}
function receipt(row: any) {
  const d = row.details;
  return { version: 1, receiptId: d.receiptId, operation: "lightning_payment", asset: "BTC",
    network: "bitcoin-mainnet", amountUnits: d.amountSats, feeUnits: d.proof.feeSats, decimals: 0,
    settlement: "provider_settled", authorisation: d.authorisation, transactionId: d.transactionId,
    ...(d.fundingProfile === "prospective_bitcoin_entitlement" ? {
      funding: { profile: d.fundingProfile, reservationReceiptId: d.fundingReceiptId },
    } : {}),
    providerProof: d.proof, createdAt: d.settledAt };
}

async function checkedSource(c: PoolClient, row: any, owner: string, settled: boolean) {
  const d = row.details, a = d.authorisation;
  const parsed = lightningInvoiceUnits(d.payload.invoice);
  if (row.user_id !== owner || row.resource !== "withdrawal" || row.resource_id !== String(d.transactionId) ||
      a.owner !== owner || a.invoice !== d.payload.invoice || a.paymentHash !== parsed.paymentHash ||
      d.paymentHash !== parsed.paymentHash || a.amountSats !== parsed.amountSats || d.amountSats !== parsed.amountSats ||
      a.feeReserveSats !== d.payload.feeReserveSats || !integer.safeParse(a.feeReserveSats).success ||
      a.reservedSats !== String(BigInt(d.amountSats) + BigInt(a.feeReserveSats)) ||
      a.account !== d.account || a.provider !== "blink" || d.provider !== "blink" ||
      a.network !== "bitcoin-mainnet" || d.network !== "bitcoin-mainnet") throw new Error("Authorised intent mismatch");
  const t = (await c.query("SELECT * FROM lightning_transactions WHERE id=$1", [d.transactionId])).rows[0];
  const w = (await c.query("SELECT id FROM lightning_wallets WHERE user_id=$1", [owner])).rows[0];
  if (!t || t.user_id !== owner || t.type !== "withdrawal" || t.status !== (settled ? "completed" : "processing") ||
      String(t.amount_sats) !== d.amountSats || t.payment_hash !== d.paymentHash ||
      t.payment_request !== d.payload.invoice || t.btc_address || w?.id !== a.walletId) throw new Error("Withdrawal source mismatch");
  if (settled) {
    const p = d.proof;
    if (!p || p.provider !== "blink" || p.account !== d.account || p.network !== "bitcoin-mainnet" ||
        p.direction !== "SEND" || p.paymentHash !== d.paymentHash || p.preimageHash !== d.paymentHash ||
        p.amountSats !== d.amountSats || p.outcome !== "paid" || !p.reference ||
        !integer.safeParse(p.feeSats).success || BigInt(p.feeSats) > BigInt(a.feeReserveSats)) {
      throw new Error("Stored provider settlement mismatch");
    }
  }
  if (d.fundingProfile === "prospective_bitcoin_entitlement") {
    await checkBitcoinHold(c, owner, row.id, d, settled);
  } else if (d.fundingProfile !== undefined || d.fundingReceiptId !== undefined) {
    throw new Error("Unknown funding profile requires review");
  } else if ((await c.query("SELECT 1 FROM external_payment_holds WHERE intent_id=$1", [row.id])).rowCount) {
    throw new Error("Existing funding hold cannot be reclassified as legacy");
  }
}

/** No queue/timer hook: only this new durable intent can submit once. Legacy
 * obligations are neither adopted, repaired, resent nor automatically refunded. */
export function verifiedLightningService(pool: Pick<Pool, "connect">, provider: VerifiedLightningProvider) {
  async function prepare(owner: string, raw: Input) {
    const input = verifiedLightningRequest.parse(raw);
    const invoice = input.bolt11.toLowerCase(), parsed = lightningInvoiceUnits(input.bolt11);
    const digest = monetaryDigest({ owner, requestId: input.requestId, operation: "lightning_payment" });
    const id = `${digest.slice(0,8)}-${digest.slice(8,12)}-${digest.slice(12,16)}-${digest.slice(16,20)}-${digest.slice(20,32)}`;
    // Avoid all provider I/O for a replay, including after a lost COMMIT ACK.
    const existing = await transaction(pool, async c => {
      const row = (await c.query("SELECT * FROM audit_logs WHERE id=$1 AND user_id=$2 AND action=$3", [id, owner, INTENT])).rows[0];
      if (row) await checkedSource(c, row, owner, row.details.state === "settled");
      return row;
    });
    const payload = { invoice, feeReserveSats: input.feeReserveSats };
    if (existing) {
      if (monetaryDigest(existing.details.payload) !== monetaryDigest(payload)) throw new Error("Retry identity already used for different fields");
      return id;
    }
    // Existing exact requests recover above. No live configuration can create a
    // new obligation until the founder separately approves the exact release.
    assertNewExternalSpendingApproved();
    const account = await provider.account(); // Authenticated lookup, no DB locks.
    return transaction(pool, async c => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`legacy-wallet:${owner}`]);
      await c.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await assertUserOutgoingAllowed(owner, c);
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`verified-lightning:${parsed.paymentHash}`]);
      const prior = (await c.query("SELECT details FROM audit_logs WHERE id=$1 AND user_id=$2 AND action=$3", [id, owner, INTENT])).rows[0];
      if (prior) {
        if (monetaryDigest(prior.details.payload) !== monetaryDigest(payload)) throw new Error("Retry identity already used for different fields");
        return id;
      }
      // Guard both new intents and historical single/batched invoices. An old
      // ambiguous payment must not be bypassed by submitting it as a new intent.
      const duplicate = (await c.query(`SELECT 1 FROM lightning_transactions
        WHERE type='withdrawal' AND (lower(payment_hash)=$1 OR lower(payment_request)=$2)
        UNION ALL SELECT 1 FROM lightning_payment_queue WHERE lower(invoice)=$2 LIMIT 1`,
      [parsed.paymentHash, invoice])).rows;
      if (duplicate.length) throw new Error("Invoice already reserved or attempted; inspect its original record");
      const historical = (await c.query(`SELECT payment_request AS invoice FROM lightning_transactions
        WHERE type='withdrawal' AND lower(payment_request) LIKE 'ln%'
        UNION ALL SELECT invoice FROM lightning_payment_queue LIMIT 10001`)).rows;
      if (historical.length > 10000) throw new Error("Payment identity history needs paginated review");
      for (const row of historical) {
        if (invoicePaymentHash(row.invoice) === parsed.paymentHash) throw new Error("Payment hash already attempted");
      }
      const user = (await c.query("SELECT username,is_active FROM users WHERE id=$1", [owner])).rows[0];
      if (!user || user.is_active === false) throw new Error("Active account required");
      const daily = (await c.query(`SELECT COALESCE(sum(amount_sats),0)::text AS used FROM lightning_transactions
        WHERE user_id=$1 AND type='withdrawal' AND created_at >= now()-interval '24 hours'
        AND status NOT IN ('failed','refunded')`, [owner])).rows[0];
      if (!["nexus", "leps"].includes(user.username?.toLowerCase()) && BigInt(daily.used) + BigInt(parsed.amountSats) > 500000n) {
        throw new Error("Rolling 24-hour withdrawal limit is 500,000 sats");
      }
      const reserved = BigInt(parsed.amountSats) + BigInt(input.feeReserveSats);
      const wallet = (await c.query("SELECT id FROM lightning_wallets WHERE user_id=$1", [owner])).rows[0];
      if (!wallet) throw new Error("Existing Lightning wallet required");
      const tx = (await c.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,payment_hash,payment_request,status,memo)
        VALUES($1,'withdrawal',$2,$3,$4,'processing','Verified Lightning: reserved; provider settlement not yet established') RETURNING id`,
      [owner, parsed.amountSats, parsed.paymentHash, invoice])).rows[0];
      const details = { version: 1, payload, ...parsed, provider: "blink", account,
        network: "bitcoin-mainnet", transactionId: tx.id, receiptId: randomUUID(), state: "pending",
        authorisation: { owner, requestId: input.requestId, invoice, ...parsed, feeReserveSats: input.feeReserveSats,
          reservedSats: String(reserved), walletId: wallet.id, provider: "blink", account, network: "bitcoin-mainnet" },
        fundingProfile: "prospective_bitcoin_entitlement",
        createdAt: new Date().toISOString() };
      const fundingReceiptId = await reserveBitcoinFunding(c, owner, id, account, String(reserved), details.authorisation);
      await c.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
        VALUES($1,$2,$3,'withdrawal',$4,$5::jsonb,'success')`, [id, owner, INTENT, String(tx.id), JSON.stringify({ ...details, fundingReceiptId })]);
      return id;
    });
  }
  async function submit(owner: string, id: string) {
    const claim = await transaction(pool, async c => {
      // Same ordering as preparation/restriction changes. Lock the account
      // before rechecking authority, using this connection, not a pooled read.
      const accountOwner = (await c.query("SELECT id,is_active FROM users WHERE id=$1 FOR UPDATE", [owner])).rows[0];
      const row = await intent(c, owner, id, true), d = row.details;
      if (d.state !== "pending") return undefined;
      if (!accountOwner || accountOwner.is_active !== true) {
        throw Object.assign(new Error("Active account required"), { status: 403, code: "ACTIVE_ACCOUNT_REQUIRED" });
      }
      await checkedSource(c, row, owner, false);
      await assertUserOutgoingAllowed(owner, c);
      d.state = "reconciliation_required"; d.submissionClaimedAt = new Date().toISOString();
      await save(c, row, d);
      return d;
    });
    if (claim) {
      // A crash even BEFORE this call is deliberately ambiguous. A retry can
      // read evidence, never reacquire the send claim or release the hold.
      try { await provider.submit(claim.account, claim.payload.invoice); } catch { /* read-only reconciliation below */ }
    }
    return reconcile(owner, id);
  }
  async function reconcile(owner: string, id: string) {
    const row = await transaction(pool, async c => {
      // Read intent state and source together under settlement's short lock.
      // Another reconciler must not complete the withdrawal between those reads.
      // Provider I/O remains outside every transaction.
      const current = await intent(c, owner, id, true);
      if (current.details.state !== "settled" && current.details.state !== "pending") {
        await checkedSource(c, current, owner, false);
      }
      return current;
    }), d = row.details;
    if (d.state === "settled") { await include(owner, id).catch(() => {}); return; }
    if (d.state === "pending") return;
    let proof: any;
    try {
      proof = await provider.reader.outgoingLightning(d.account, d.paymentHash, "blink");
      const preimage = z.string().regex(/^[a-f0-9]{64}$/).parse(proof.preimage);
      if (proof.provider !== "blink" || proof.account !== d.account || proof.network !== "bitcoin-mainnet" ||
          proof.direction !== "SEND" || proof.paymentHash !== d.paymentHash ||
          proof.invoice?.toLowerCase() !== d.payload.invoice || proof.amountSats !== d.amountSats ||
          proof.outcome !== "paid" || typeof proof.reference !== "string" || !proof.reference ||
          createHash("sha256").update(Buffer.from(preimage, "hex")).digest("hex") !== d.paymentHash ||
          !integer.safeParse(proof.feeSats).success || BigInt(proof.feeSats) > BigInt(d.payload.feeReserveSats)) {
        throw new Error("Exact provider settlement evidence mismatch");
      }
    } catch { return; } // No refund or new send, including definitive rejections.
    const checked = { provider: "blink", account: d.account, network: "bitcoin-mainnet", direction: "SEND",
      reference: proof.reference, paymentHash: d.paymentHash, amountSats: d.amountSats, feeSats: proof.feeSats,
      outcome: "paid", preimageHash: d.paymentHash };
    await transaction(pool, async c => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`legacy-wallet:${owner}`]);
      const current = await intent(c, owner, id, true);
      if (current.details.state === "settled") return;
      await checkedSource(c, current, owner, false);
      if (monetaryDigest(current.details.authorisation) !== monetaryDigest(d.authorisation)) throw new Error("Intent changed");
      const tx = (await c.query("SELECT * FROM lightning_transactions WHERE id=$1 FOR UPDATE", [d.transactionId])).rows[0];
      if (!tx || tx.user_id !== owner || tx.status !== "processing" || String(tx.amount_sats) !== d.amountSats ||
          tx.payment_hash !== d.paymentHash || tx.payment_request !== d.payload.invoice) throw new Error("Withdrawal reservation mismatch");
      const unused = BigInt(d.payload.feeReserveSats) - BigInt(checked.feeSats);
      if (d.fundingProfile === "prospective_bitcoin_entitlement") {
        await settleBitcoinFunding(c, owner, id, current.details, checked.feeSats);
      } else {
        // Exact pre-cutover obligation only: keep its original mixed-ledger
        // reservation and release semantics. Never manufacture new funding.
        const credited = await c.query(`UPDATE lightning_wallets SET sats_balance=sats_balance+$2,
          total_withdrawn=total_withdrawn-$2,updated_at=now() WHERE user_id=$1 RETURNING id`, [owner, String(unused)]);
        if (credited.rowCount !== 1) throw new Error("Reserved wallet missing");
      }
      await c.query("UPDATE lightning_transactions SET status='completed',completed_at=now() WHERE id=$1", [d.transactionId]);
      await save(c, current, { ...current.details, state: "settled", proof: checked, settledAt: new Date().toISOString() });
    });
    await include(owner, id).catch(() => {}); // Inclusion failure cannot undo settlement.
  }
  async function include(owner: string, id: string) {
    return transaction(pool, async c => {
      const row = await intent(c, owner, id, true);
      if (row.details.state !== "settled") return;
      await checkedSource(c, row, owner, true);
      const db = drizzle(c), expected = receipt(row);
      const existing = (await c.query("SELECT id FROM audit_logs WHERE id=$1", [row.details.receiptId])).rows;
      if (existing.length) {
        if (!await monetaryInclusionMatches(db, row.details.receiptId, owner, INCLUDED, expected)) throw new Error("Inclusion readback failed");
        return;
      }
      await appendMonetaryReceipt(db, row.details.receiptId, owner, expected, INCLUDED);
      if (!await monetaryInclusionMatches(db, row.details.receiptId, owner, INCLUDED, expected)) throw new Error("Inclusion readback failed");
    });
  }
  async function list(owner: string) {
    return transaction(pool, c => readOwnedLightningPayments(c, owner));
  }
  return { prepare, submit, reconcile, include, list };
}

/** Read-only reuse for the explorer's repeatable-read transaction. No provider calls. */
export async function readOwnedLightningPayments(c: PoolClient, owner: string, id?: string) {
      const rows = (await c.query(`SELECT * FROM audit_logs WHERE user_id=$1 AND action=$2
        ${id ? "AND (id::text=$3 OR details->>'receiptId'=$3)" : ""}
        ORDER BY created_at DESC,id DESC LIMIT 50`, id ? [owner, INTENT, id] : [owner, INTENT])).rows;
      return Promise.all(rows.map(async row => {
        const d = row.details;
        let state = d.state;
        let inclusion = "not_included";
        try { await checkedSource(c, row, owner, d.state === "settled"); }
        catch { state = "reconciliation_required"; }
        if (d.state === "settled") {
          inclusion = "reconciliation_required";
          try {
            if (state === "settled" && await monetaryInclusionMatches(drizzle(c), d.receiptId, owner, INCLUDED, receipt(row))) inclusion = "verified";
          } catch { /* fail closed */ }
        }
        return { intentId: row.id, transactionId: d.transactionId, receiptId: d.receiptId, amountSats: d.amountSats,
          feeReserveSats: d.payload.feeReserveSats, feeSats: state === "settled" ? d.proof.feeSats : null,
          state, inclusion, createdAt: d.createdAt, paymentHash: d.paymentHash };
      }));
}

export const VERIFIED_LIGHTNING_RECEIPT_ACTION = INCLUDED;
/**
 * Address-only public projection of one included Lightning receipt, re-derived
 * from the authorised intent and its stored provider settlement. The committed
 * receipt holds private provider evidence, so only its block commitment is
 * published; the opening never leaves the server.
 */
export async function publicLightningReceipt(c: PoolClient, receiptId: string) {
  const saved = (await c.query(`SELECT user_id,details FROM audit_logs WHERE id=$1 AND action=$2 AND status='success'`,
    [receiptId, INCLUDED])).rows[0];
  if (!saved) return null;
  const owner = saved.user_id as string;
  const intents = (await c.query(`SELECT * FROM audit_logs WHERE user_id=$1 AND action=$2 AND details->>'receiptId'=$3 LIMIT 2`,
    [owner, INTENT, receiptId])).rows;
  if (intents.length !== 1 || intents[0].details.state !== "settled") throw new Error("Lightning receipt source needs reconciliation");
  const row = intents[0], d = row.details;
  await checkedSource(c, row, owner, true);
  if (!await monetaryInclusionMatches(drizzle(c), receiptId, owner, INCLUDED, receipt(row))) throw new Error("Lightning receipt inclusion needs reconciliation");
  const wallets = (await c.query("SELECT address FROM wallets WHERE user_id=$1", [owner])).rows;
  if (wallets.length !== 1) throw new Error("Exact owned public wallet address required");
  const record = lightningPublicRecord.parse({
    version: 1, profile: "verified_lightning_public_v1", receiptId, operation: "lightning_payment",
    address: wallets[0].address, asset: "BTC", network: "bitcoin-mainnet",
    amountSats: d.amountSats, feeSats: d.proof.feeSats, settlement: "provider_settled",
    fundingReservationReceiptId: d.fundingProfile === "prospective_bitcoin_entitlement" ? d.fundingReceiptId : null,
    privateCommitment: saved.details.commitment,
  });
  return { owner, record };
}
