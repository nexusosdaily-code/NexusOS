import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { MonetaryReceiptView } from "@shared/monetary-verification";

const PREFIX = "NEXUS_MONETARY_V1:";
const ZERO = "0".repeat(64);
const receiptAction = "monetary_receipt_v1";
type Executor = { execute: (query: any) => Promise<any> };
type Segment = ReturnType<typeof reviewMonetarySegment>;
const readSnapshots = new WeakMap<Executor, { segment?: Promise<Segment> }>();

/** Scope raw read reuse to ONE caller-owned REPEATABLE READ, READ ONLY transaction.
 * Do not use for posting/recovery transactions: those must observe their own writes.
 * Only database rows and a freshly reviewed block segment are retained, never a
 * source-verification result. All arithmetic, authority and ancestry checks run
 * on every traversal. The executor expires before its transaction can end. */
export async function withMonetaryReadSnapshot<T>(tx: Executor, work: (reader: Executor) => Promise<T>): Promise<T> {
  const reads = new Map<string, Promise<any>>();
  const dialect = new PgDialect();
  let active = true;
  const reader: Executor = { async execute(query) {
    if (!active) throw new Error("Monetary read snapshot expired");
    const compiled = dialect.sqlToQuery(query);
    if (!/^\s*SELECT\b/i.test(compiled.sql) || /\bFOR\s+(UPDATE|SHARE|NO\s+KEY|KEY\s+SHARE)\b/i.test(compiled.sql)) {
      throw new Error("Monetary read snapshot only accepts unlocked reads");
    }
    const key = JSON.stringify([compiled.sql, compiled.params]);
    let pending = reads.get(key);
    if (!pending) {
      // Drizzle execute can return a lazy thenable; retain a real Promise so
      // awaiting a reused read cannot execute the SQL again.
      pending = Promise.resolve(tx.execute(query));
      reads.set(key, pending);
    }
    // Consumers cannot alter the authoritative rows seen by another traversal.
    const result = await pending;
    return { rows: structuredClone(result.rows) };
  } };
  readSnapshots.set(reader, {});
  try { return await work(reader); }
  finally { active = false; reads.clear(); readSnapshots.delete(reader); }
}
function canonical(value: any): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  throw new Error("Noncanonical monetary evidence");
}
export const monetaryDigest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
export function nxtUnits(amount: string): string {
  if (!/^\d+(\.\d{1,8})?$/.test(amount)) throw new Error("Exact NXT amount required");
  const [whole, fraction = ""] = amount.split(".");
  return (BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, "0"))).toString();
}

async function sourceReceipt(tx: Executor, id: string, userId: string) {
  const row = (await tx.execute(sql`SELECT t.id,t.amount::text,t.fee::text,t.type,t.status,
    t.from_wallet_id,t.to_wallet_id,t.metadata,w.user_id
    FROM transactions t JOIN wallets w ON w.id=t.from_wallet_id
    WHERE t.id=${id} AND w.user_id=${userId}`)).rows[0];
  if (!row || row.type !== "spectral_bundle_collateral" || row.status !== "confirmed" ||
      row.to_wallet_id !== null || row.metadata?.asset !== "NXT" ||
      row.metadata?.custody !== "internal_wallet_debit" || row.metadata?.satsDebited !== "0" ||
      row.metadata?.runesDebited !== "0") throw new Error("Authoritative NXT bundle receipt missing");
  const bundle = (await tx.execute(sql`SELECT b.id,b.user_id,b.nxt_locked::text,b.runes_locked::text,
    b.sats_locked::text,b.wnusd_minted::text,b.col_ratio_pct::text,b.btc_usd_at_mint::text,
    b.total_sats_eq::text,b.total_usd_value::text,
    p.id AS position_id,p.collateral_sats::text,p.nxt_fee_sent::text,p.wnusd_minted::text AS position_minted,
    p.col_ratio_pct::text AS position_ratio,p.btc_usd_at_mint::text AS position_price,
    p.user_id AS position_owner,
    t.id AS issuance_receipt_id,t.wnusd_delta::text,t.sats_delta::text,t.nxt_fee::text,t.user_id AS issuance_owner,
    t.col_ratio_pct::text AS issuance_ratio,t.btc_usd_at_time::text AS issuance_price
    FROM spectral_bundles b JOIN wnusd_positions p ON p.id=${row.metadata.positionId}
    JOIN wnusd_transactions t ON t.position_id=p.id AND t.type='bundle_mint'
    WHERE b.id=${row.metadata.bundleId}`)).rows;
  if (bundle.length !== 1) throw new Error("Linked bundle/issuance evidence missing");
  const b = bundle[0];
  if (b.user_id !== userId || b.position_owner !== userId || b.issuance_owner !== userId ||
      nxtUnits(b.nxt_locked) !== nxtUnits(row.amount) || b.runes_locked !== "0" || b.sats_locked !== "0" ||
      b.collateral_sats !== "0" || nxtUnits(b.nxt_fee_sent) !== "0" || nxtUnits(b.nxt_fee) !== "0" ||
      b.sats_delta !== "0" || nxtUnits(b.wnusd_minted) !== nxtUnits(b.position_minted) ||
      b.position_ratio!==b.col_ratio_pct || b.issuance_ratio!==b.col_ratio_pct ||
      b.position_price!==b.btc_usd_at_mint || b.issuance_price!==b.btc_usd_at_mint ||
      nxtUnits(b.wnusd_delta) !== nxtUnits(b.wnusd_minted)) throw new Error("Linked collateral/issuance evidence mismatch");
  return { id: row.id, userId: row.user_id, fromWalletId: row.from_wallet_id, type: row.type,
    amountUnits: nxtUnits(row.amount), feeUnits: nxtUnits(row.fee), metadata: row.metadata,
    issuance: { asset: "WNUSD", amountUnits: nxtUnits(b.wnusd_delta), decimals: 8,
      receiptId: b.issuance_receipt_id, positionId: b.position_id },
    terms: { colRatioPct: b.col_ratio_pct, btcUsdAtMint: b.btc_usd_at_mint,
      totalSatsEquivalent:b.total_sats_eq,totalUsdValue:b.total_usd_value,
      satsCustody: "0", runeCustody: "0", valuationOnly: true } };
}

type BlockCommitment = { version: 1; blockNumber:number; receiptId: string; commitment: string; previousHash: string; hash: string };
async function authorisationReceipt(tx:Executor,input:{userId:string;requestId:string;receiptId:string;amountUnits:string},source:any) {
  const audit=(await tx.execute(sql`SELECT id,status,details FROM audit_logs WHERE user_id=${input.userId}
    AND action='spectral_bundle_nxt_posted' AND details->>'requestId'=${input.requestId}
    AND resource_id=${source.metadata.bundleId}`)).rows;
  const d=audit[0]?.details;
  if(audit.length!==1 || audit[0].status!=="success" || d?.requestId!==input.requestId ||
    d.receiptId!==input.receiptId || d.payload?.nxtUnits!==input.amountUnits ||
    d.positionId!==source.metadata.positionId || d.response?.receiptId!==input.receiptId ||
    d.response?.positionId!==source.metadata.positionId || d.response?.bundle?.id!==source.metadata.bundleId) {
    throw new Error("Bundle authorisation receipt mismatch");
  }
  if(!/^\d+$/.test(d.valuationQuote?.btcUsdUnits8??"") ||
    d.valuationQuote?.rounding!=="nonnegative-half-up")throw new Error("Exact valuation quote missing");
  const {verification: _proof,...response}=d.response;
  return {id:audit[0].id,requestId:d.requestId,payload:d.payload,receiptId:d.receiptId,positionId:d.positionId,
    valuationQuote:d.valuationQuote,response};
}
export function reviewMonetarySegment(blocks: any[]): Map<string, { block: any; body: BlockCommitment }> {
  let previousHash = ZERO;
  let previousNumber = -1;
  const result = new Map<string, { block: any; body: BlockCommitment }>();
  for (const block of blocks) {
    if (!block.content.startsWith(PREFIX)) throw new Error("Wrong monetary block type");
    const body = JSON.parse(block.content.slice(PREFIX.length));
    const { hash, ...unsigned } = body;
    if (Object.keys(body).sort().join(",") !== "blockNumber,commitment,hash,previousHash,receiptId,version" ||
        body.version !== 1 || !/^[a-f0-9]{64}$/.test(body.commitment) ||
        !/^[a-f0-9-]{36}$/.test(body.receiptId) || body.previousHash !== previousHash ||
        monetaryDigest(unsigned) !== hash || body.blockNumber !== block.block_number || block.block_number <= previousNumber ||
        block.tx_count !== 1 || block.nxt_reward !== "0.00000000" ||
        JSON.stringify(block.transactions) !== JSON.stringify([body.receiptId]) || result.has(body.receiptId)) {
      throw new Error("Monetary block membership or linkage mismatch");
    }
    result.set(body.receiptId, { block, body });
    previousHash = hash;
    previousNumber = block.block_number;
  }
  return result;
}

async function segment(tx: Executor) {
  return readMonetarySegment(tx);
}

export async function readMonetarySegment(tx: Executor) {
  const snapshot = readSnapshots.get(tx);
  if (!snapshot) return loadMonetarySegment(tx);
  return snapshot.segment ??= loadMonetarySegment(tx);
}

async function loadMonetarySegment(tx: Executor) {
  // Only the scoped reader may reuse verification; ordinary write executors
  // always read again, including after appending a new block in the same tx.
  // Bounded, fail closed rather than declaring a truncated segment verified.
  const rows = (await tx.execute(sql`SELECT id,block_number,content,tx_count,transactions,nxt_reward::text
    FROM blockchain_blocks WHERE content LIKE ${`${PREFIX}%`} ORDER BY block_number LIMIT 10001`)).rows;
  if (rows.length > 10000) throw new Error("Monetary segment requires paginated verifier upgrade");
  return reviewMonetarySegment(rows);
}

/** Caller MUST use its existing debit transaction. This function never opens a
 * second connection or performs network I/O, changes a balance or pays a miner. */
export async function includeBundleReceipt(
  tx: Executor, input: { receiptId: string; userId: string; requestId: string; amountUnits: string },
): Promise<{ receiptId: string; blockNumber: number; commitment: string }> {
  const source = await sourceReceipt(tx, input.receiptId, input.userId);
  if (source.amountUnits !== input.amountUnits || BigInt(source.amountUnits) <= 0n || source.feeUnits !== "0") {
    throw new Error("Bundle debit evidence mismatch");
  }
  // Existing user/asset authority and outgoing restrictions are checked by the
  // caller under account locks. Bind their exact committed request and receipt.
  const authorisation=await authorisationReceipt(tx,input,source);
  const receipt = { version: 1, receiptId: input.receiptId, operation: "spectral_bundle_collateral",
    asset: "NXT", network: "nexusos-internal", decimals: 8, amountUnits: source.amountUnits,
    feeUnits: "0", source, requestId: input.requestId, settlement: "internal_posted",
    authorisation: { kind: "authenticated_account_and_locked_wallet", userId: input.userId, audit:authorisation },
    createdAt: new Date().toISOString() };
  return appendMonetaryReceipt(tx, input.receiptId, input.userId, receipt, receiptAction);
}

/** Only callers with independently checked authoritative source evidence may
 * append. Inclusion never changes a balance or invokes a payment provider. */
export async function appendMonetaryReceipt(
  tx: Executor, receiptId: string, userId: string, receipt: unknown, action: string,
): Promise<{ receiptId: string; blockNumber: number; commitment: string }> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('nexus-monetary-chain-v1',0))`);
  const prior = (await tx.execute(sql`SELECT id FROM audit_logs WHERE id=${receiptId}`)).rows;
  if (prior.length) throw new Error("Receipt already included");
  const chain = await segment(tx);
  const last = [...chain.values()].at(-1);
  const nonce = randomBytes(32).toString("hex");
  // Random blinding prevents public commitments being guessed from an amount,
  // account name or other low-entropy private financial fields.
  const commitment = monetaryDigest({ nonce, receipt });
  const latest = (await tx.execute(sql`SELECT block_number,psi_channel FROM blockchain_blocks
    ORDER BY block_number DESC LIMIT 1 FOR UPDATE`)).rows[0];
  const blockNumber = Number(latest?.block_number ?? -1) + 1;
  const unsigned = { version: 1, blockNumber, receiptId, commitment, previousHash: last?.body.hash ?? ZERO };
  const body = { ...unsigned, hash: monetaryDigest(unsigned) };
  // Spectral fields are explicitly non-physical bookkeeping labels. Integrity
  // comes from the commitment/hash, never the coordinate or zero energy fields.
  await tx.execute(sql`INSERT INTO blockchain_blocks(id,block_number,content,wavelength_nm,psi_channel,
    wdm,oam,polarisation,band,energy_joules,lambda_mass_kg,frequency_hz,previous_psi,nxt_reward,
      miner_address,tx_count,transactions)
    VALUES(${randomUUID()},${blockNumber},${PREFIX + canonical(body)},550,'NEXUS-MONETARY-V1',
      0,0,'H','AUDIT',0,0,0,${latest?.psi_channel ?? null},0,NULL,1,${JSON.stringify([receiptId])}::jsonb)`);
  await tx.execute(sql`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
    VALUES(${receiptId},${userId},${action},'transactions',${receiptId},
      ${JSON.stringify({ nonce, receipt, blockNumber, commitment })}::jsonb,'success')`);
  return { receiptId, blockNumber, commitment };
}

export async function monetaryInclusionMatches(tx: Executor, id: string, userId: string, action: string, expected: unknown) {
  const rows = (await tx.execute(sql`SELECT details FROM audit_logs
    WHERE id=${id} AND user_id=${userId} AND action=${action} AND status='success'`)).rows;
  if (rows.length !== 1) return false;
  const { receipt, nonce, commitment, blockNumber } = rows[0].details;
  if (!/^[a-f0-9]{64}$/.test(nonce) || monetaryDigest(receipt) !== monetaryDigest(expected) ||
      monetaryDigest({ nonce, receipt }) !== commitment) return false;
  const included = (await segment(tx)).get(id);
  return !!included && included.body.commitment === commitment && included.block.block_number === blockNumber;
}

export async function ownedMonetaryReceipts(tx: Executor, userId: string, receiptId?:string): Promise<MonetaryReceiptView[]> {
  const records = (await tx.execute(sql`SELECT id,resource_id,details FROM audit_logs
    WHERE action IN (${receiptAction},'monetary_staking_receipt_v2') AND user_id=${userId} AND status='success'
    ${receiptId ? sql`AND id=${receiptId}` : sql``}
    ORDER BY created_at DESC LIMIT 50`)).rows;
  if (!records.length) return [];
  let chain: ReturnType<typeof reviewMonetarySegment> | undefined;
  try { chain = await segment(tx); } catch { /* each private result is explicitly unverified */ }
  const result: MonetaryReceiptView[] = [];
  for (const row of records) {
    const { receipt, nonce, blockNumber, commitment } = row.details;
    if(receipt?.version===2 && receipt?.adapter==="sats_staking_v2"){
      const {stakingSource}=await import("./verified-sats-staking");
      let valid=false;
      try{
        const source=await stakingSource(tx,row.resource_id,userId);
        const included=chain?.get(row.resource_id);
        valid=row.id===row.resource_id && receipt.receiptId===row.resource_id && receipt.userId===userId &&
          /^[a-f0-9]{64}$/.test(nonce) && monetaryDigest({nonce,receipt})===commitment &&
          monetaryDigest(source)===monetaryDigest(receipt.source) && !!included &&
          included.body.commitment===commitment && included.block.block_number===blockNumber;
      }catch{/* Never present saved flags as verification. */}
      const s=receipt.source;
      result.push({receiptId:row.resource_id,sourceReceiptId:row.resource_id,
        operation:`sats_${s?.intent?.operation??"unknown"}`,asset:"SATS",decimals:0,
        amountUnits:String(s?.after?.amountSats??""),feeUnits:"0",
        effects:stakingEffects(s),settlement:"internal_posted",inclusion:valid?"verified":"reconciliation_required",
        createdAt:String(s?.at??""),blockNumber,commitment});
      continue;
    }
    let valid = false;
    try {
      const source = await sourceReceipt(tx, row.resource_id, userId);
      const authority=await authorisationReceipt(tx,{userId,receiptId:row.resource_id,
        requestId:receipt.requestId,amountUnits:receipt.amountUnits},source);
      const included = chain?.get(row.resource_id);
      valid = row.id===row.resource_id && receipt.receiptId === row.resource_id && receipt.source.userId === userId &&
        receipt.authorisation.userId === userId && /^[a-f0-9]{64}$/.test(nonce) &&
        monetaryDigest({ nonce, receipt }) === commitment &&
        monetaryDigest(source) === monetaryDigest(receipt.source) &&
        monetaryDigest(authority) === monetaryDigest(receipt.authorisation.audit) &&
        !!included && included.body.commitment === commitment && included.block.block_number === blockNumber;
    } catch { /* never trust saved verification status */ }
    result.push({ receiptId: row.resource_id, sourceReceiptId: row.resource_id,
      operation: String(receipt?.operation ?? "unknown"), asset: "NXT",
      amountUnits: String(receipt?.amountUnits ?? ""), feeUnits: String(receipt?.feeUnits ?? ""),
      issuance: receipt?.source?.issuance,
      decimals: 8, settlement: "internal_posted", inclusion: valid ? "verified" : "reconciliation_required",
      createdAt: String(receipt?.createdAt ?? ""), blockNumber, commitment });
  }
  return result;
}

function stakingEffects(s:any):NonNullable<MonetaryReceiptView["effects"]> {
  return [
    {asset:"SATS",account:"Owner available sats",deltaUnits:String(s?.principalDelta??""),decimals:0},
    {asset:"SATS",account:"Principal escrow",deltaUnits:/^-?\d+$/.test(String(s?.principalDelta))?String(-BigInt(s.principalDelta)):"",decimals:0},
    {asset:"NXT",account:"Founder reward funding debit",deltaUnits:s?.fundingUnits==="0"?"0":`-${s?.fundingUnits??""}`,decimals:8},
    {asset:"NXT",account:"Owner reward credit",deltaUnits:String(s?.rewardUnits??""),decimals:8},
    {asset:"NXT",account:"Treasury penalty credit",deltaUnits:String(s?.penaltyUnits??""),decimals:8},
    {asset:"NXT",account:"Reserved reward escrow",deltaUnits:[s?.fundingUnits,s?.rewardUnits,s?.penaltyUnits].every(v=>/^\d+$/.test(String(v)))?
      String(BigInt(s.fundingUnits)-BigInt(s.rewardUnits)-BigInt(s.penaltyUnits)):"",decimals:8},
  ];
}

export async function assertStakingAncestorIncluded(tx:Executor,id:string,userId:string,source:unknown) {
  const records=(await tx.execute(sql`SELECT details FROM audit_logs WHERE id=${id} AND user_id=${userId}
    AND action='monetary_staking_receipt_v2' AND resource_id=${id} AND status='success'`)).rows;
  const d=records[0]?.details;
  const chain=await segment(tx);
  const included=chain.get(id);
  if(records.length!==1 || d?.receipt?.version!==2 || d.receipt.adapter!=="sats_staking_v2" ||
    d.receipt.userId!==userId || d.receipt.receiptId!==id || !/^[a-f0-9]{64}$/.test(d.nonce) ||
    monetaryDigest(d.receipt.source)!==monetaryDigest(source) || monetaryDigest({nonce:d.nonce,receipt:d.receipt})!==d.commitment ||
    included?.body.commitment!==d.commitment || included?.block.block_number!==d.blockNumber)
    throw new Error("Prior staking receipt needs reconciliation");
  const {assertPublicStakingAncestor}=await import("./adapter-public-finance");
  await assertPublicStakingAncestor(tx,userId,id,source,chain);
}

/** Operation-specific V2 adapter; the V1 bundle receipt and block wire formats
 * above are unchanged. V2 uses the same blinded inclusion envelope. */
export async function includeStakingReceipt(tx:Executor,input:{receiptId:string;userId:string;requestId:string}) {
  const {stakingSource}=await import("./verified-sats-staking");
  const source=await stakingSource(tx,input.receiptId,input.userId);
  if(source.requestId!==input.requestId)throw new Error("Staking retry identity mismatch");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('nexus-monetary-chain-v1',0))`);
  const chain=await segment(tx);
  const last=[...chain.values()].at(-1);
  const nonce=randomBytes(32).toString("hex");
  const receipt={version:2,adapter:"sats_staking_v2",receiptId:input.receiptId,userId:input.userId,source};
  const commitment=monetaryDigest({nonce,receipt});
  const latest=(await tx.execute(sql`SELECT block_number,psi_channel FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1 FOR UPDATE`)).rows[0];
  const blockNumber=Number(latest?.block_number??-1)+1;
  const unsigned={version:1,blockNumber,receiptId:input.receiptId,commitment,previousHash:last?.body.hash??ZERO};
  const body={...unsigned,hash:monetaryDigest(unsigned)};
  await tx.execute(sql`INSERT INTO blockchain_blocks(id,block_number,content,wavelength_nm,psi_channel,
    wdm,oam,polarisation,band,energy_joules,lambda_mass_kg,frequency_hz,previous_psi,nxt_reward,miner_address,tx_count,transactions)
    VALUES(${randomUUID()},${blockNumber},${PREFIX+canonical(body)},550,'NEXUS-MONETARY-V1',
      0,0,'H','AUDIT',0,0,0,${latest?.psi_channel??null},0,NULL,1,${JSON.stringify([input.receiptId])}::jsonb)`);
  await tx.execute(sql`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
    VALUES(${input.receiptId},${input.userId},'monetary_staking_receipt_v2','sats_staking',${input.receiptId},
      ${JSON.stringify({nonce,receipt,blockNumber,commitment})}::jsonb,'success')`);
}
