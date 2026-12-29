import { createHash } from "node:crypto";
import type { Express, RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { EXTERNAL_FUNDING_NOTICE } from "@shared/external-funding";
import { CHAIN_RECEIPT_KINDS, receiptBlockLink, verifyChainReceiptEvidence, type ChainReceiptEvidence, type ChainReceiptKind } from "@shared/wls-chain-receipt";
import { FAMILY_RECEIPT_KINDS, familyReceiptBlockLink, isFamilyReceiptKind } from "@shared/wls-family-receipt";
import { portableCanonical } from "@shared/wls-portable-proof";
import { EXTERNAL_RECEIPT_ACTION, checkedPublicExternalRow } from "./external-funding";
import { VERIFIED_LIGHTNING_RECEIPT_ACTION, publicLightningReceipt } from "./verified-lightning";
import { reviewMonetarySegment } from "./monetary-verification";
import { monetaryReceiptOwnerBoundary } from "./monetary-policy";
import { readBuildChain } from "./wls-build-block";
import { WlsFileRecords } from "./wls-file-records";
import { receiptPortableIssuer, type PortableIssuer } from "./wls-portable-issuer";
import { ContractSignatureError, contractSignatureService } from "./wls-contract-signatures";
import { FamilyReceiptError, familyReceiptService, signFamilyReceiptProof } from "./family-receipts";

/**
 * One workflow for every chain receipt outside internal finance: address-only
 * public records for Explorer and Spectral Mirror observation, and
 * participant-only signed .wlsproof and block-link exports for the verifier.
 * Read paths never post, pay, repair or call a provider.
 */
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const OBSERVABLE_KINDS = [...CHAIN_RECEIPT_KINDS, "wls_build", "wls_file", "wls_contract", ...FAMILY_RECEIPT_KINDS] as const;
export type ObservableKind = typeof OBSERVABLE_KINDS[number];
const ACTION: Record<ChainReceiptKind, string> = {
  external_funding: EXTERNAL_RECEIPT_ACTION, verified_lightning: VERIFIED_LIGHTNING_RECEIPT_ACTION,
};
export class ChainReceiptError extends Error { constructor(message: string, readonly status: number) { super(message); } }

async function monetaryChain(c: PoolClient) {
  const rows = (await c.query(`SELECT id,block_number,content,tx_count,transactions,nxt_reward::text FROM blockchain_blocks
    WHERE content LIKE 'NEXUS_MONETARY_V1:%' ORDER BY block_number LIMIT 10001`)).rows;
  if (rows.length > 10000) throw new ChainReceiptError("Chain requires extended verification", 423);
  return reviewMonetarySegment(rows);
}

export function chainReceiptService(pool: Pick<Pool, "connect">) {
  async function read<T>(work: (c: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      // Not READ ONLY: authoritative hold checks reuse row locks from the posting path.
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await c.query("SET LOCAL statement_timeout='5s'");
      await c.query("SET LOCAL lock_timeout='2s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  }
  async function evidenceFor(c: PoolClient, kind: ChainReceiptKind, receiptId: string,
      chain?: ReturnType<typeof reviewMonetarySegment>): Promise<{ owner: string; evidence: ChainReceiptEvidence }> {
    let owner: string, record: unknown, nonce: string | null, commitment: string, blockNumber: number | undefined;
    if (kind === "external_funding") {
      const row = (await c.query(`SELECT user_id,details FROM audit_logs WHERE id=$1 AND action=$2 AND status='success'`,
        [receiptId, ACTION.external_funding])).rows[0];
      if (!row) throw new ChainReceiptError("No matching external funding receipt", 404);
      record = await checkedPublicExternalRow(c, row);
      owner = row.user_id; nonce = row.details.nonce; commitment = row.details.commitment; blockNumber = row.details.blockNumber;
    } else {
      const found = await publicLightningReceipt(c, receiptId);
      if (!found) throw new ChainReceiptError("No matching verified Lightning receipt", 404);
      owner = found.owner; record = found.record; nonce = null; commitment = found.record.privateCommitment;
    }
    const included = (chain ?? await monetaryChain(c)).get(receiptId);
    if (!included || included.body.commitment !== commitment ||
        (blockNumber !== undefined && included.body.blockNumber !== blockNumber)) throw new Error("Receipt inclusion needs reconciliation");
    // Same offline checks the verifier runs, before anything is published or signed.
    const evidence = await verifyChainReceiptEvidence({ version: 1, kind, record, nonce, block: included.body });
    return { owner, evidence };
  }
  function kindOf(value: unknown): ChainReceiptKind {
    if (!(CHAIN_RECEIPT_KINDS as readonly unknown[]).includes(value)) throw new ChainReceiptError("Unsupported receipt type", 400);
    return value as ChainReceiptKind;
  }
  function idOf(value: unknown) {
    if (typeof value !== "string" || !UUID.test(value)) throw new ChainReceiptError("Invalid receipt identifier", 400);
    return value.toLowerCase();
  }
  /** Address-only public list for Explorer, newest block first. */
  async function publicRecords(rawKind: unknown, before?: number) {
    const kind = kindOf(rawKind);
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 0 || before > 2147483647)) throw new ChainReceiptError("Invalid receipt cursor", 400);
    return read(async c => {
      const rows = (await c.query(`SELECT id FROM audit_logs WHERE action=$1 AND status='success'
        AND ($2::integer IS NULL OR (details->>'blockNumber')::integer<$2)
        ORDER BY (details->>'blockNumber')::integer DESC LIMIT 50`, [ACTION[kind], before ?? null])).rows;
      const chain = await monetaryChain(c);
      const records: ChainReceiptEvidence[] = [];
      for (const row of rows) records.push((await evidenceFor(c, kind, row.id, chain)).evidence);
      return { kind, records, nextCursor: records.length === 50 ? records.at(-1)!.block.blockNumber : null,
        notice: kind === "external_funding" ? EXTERNAL_FUNDING_NOTICE :
          "Verified Lightning records show the paying wallet address, amount and fee only. The block commits to private provider evidence that is not published; the record’s link to that block is the issuer’s signed assertion." };
    });
  }
  /** One public record, exactly as Explorer lists it, for Spectral Mirror observation. */
  async function publicRecord(rawKind: unknown, rawId: unknown) {
    if (!(OBSERVABLE_KINDS as readonly unknown[]).includes(rawKind)) throw new ChainReceiptError("Unsupported receipt type", 400);
    const kind = rawKind as ObservableKind, receiptId = idOf(rawId);
    // Address-only contract signature record; checked by its own service and chain.
    if (kind === "wls_contract") {
      try { return { record: await contractSignatureService(pool).publicRecord(receiptId), observedAt: new Date().toISOString() }; }
      catch (e) { throw e instanceof ContractSignatureError ? new ChainReceiptError(e.message, e.status) : e; }
    }
    // Privacy-safe public observation for NXT, Lightning, WNUSD, P2P, and Wave receipts.
    if (isFamilyReceiptKind(kind)) {
      try { return await familyReceiptService(pool).publicRecord(kind, receiptId); }
      catch (e) { throw e instanceof FamilyReceiptError ? new ChainReceiptError(e.message, e.status) : e; }
    }
    return read(async c => {
      if (kind === "wls_build") {
        const block = [...(await readBuildChain(c)).values()].find(b => b.receiptId === receiptId);
        if (!block) throw new ChainReceiptError("No matching public build block", 404);
        return { record: { version: 1, kind, record: { receiptId }, block }, observedAt: new Date().toISOString() };
      }
      if (kind === "wls_file") {
        const found = (await new WlsFileRecords(pool).readPublicBlocks(c)).find(b => b.receiptId === receiptId);
        if (!found) throw new ChainReceiptError("No matching public file acknowledgement block", 404);
        if (found.integrity !== "linkage_checked") throw new Error("File block linkage unavailable");
        const block = { version: 1, number: found.number, receiptId: found.receiptId, previousHash: found.previousHash,
          commitment: found.commitment, hash: found.hash };
        return { record: { version: 1, kind, record: { receiptId }, block }, observedAt: new Date().toISOString() };
      }
      return { record: (await evidenceFor(c, kind, receiptId)).evidence, observedAt: new Date().toISOString() };
    });
  }
  /** Re-derived from authoritative records; only the receipt's own account may export it. */
  async function participantEvidence(userId: string, rawKind: unknown, rawId: unknown) {
    const kind = kindOf(rawKind), receiptId = idOf(rawId);
    return read(async c => {
      const { owner, evidence } = await evidenceFor(c, kind, receiptId);
      if (owner !== userId) throw new ChainReceiptError("Only a participant can export this receipt's signed proof", 403);
      return evidence;
    });
  }
  return { publicRecords, publicRecord, participantEvidence };
}

export function signReceiptProof(issuer: PortableIssuer, evidence: ChainReceiptEvidence) {
  const record = JSON.parse(JSON.stringify(evidence.record));
  return issuer.seal({ version: 1, kind: "receipt", keyId: issuer.keyId, issuedAt: new Date().toISOString(),
    claim: { receiptKind: evidence.kind, receiptId: evidence.record.receiptId,
      recordDigest: createHash("sha256").update(portableCanonical(record)).digest("hex") },
    payload: { record } });
}

export function registerChainReceipts(app: Express, getPool: () => Promise<Pool>, authenticate: RequestHandler,
    pilot: () => PortableIssuer | undefined = receiptPortableIssuer) {
  const fail = (res: any, error: any, unavailable: string) => {
    const status = error instanceof ChainReceiptError ? error.status : 503;
    res.status(status).json({ error: status === 503 ? unavailable : error.message });
  };
  const publicWindows = new Map<string, { until: number; count: number }>();
  const limited = (key: string, max: number, windows: Map<string, { until: number; count: number }>) => {
    const now = Date.now();
    if (windows.size >= 4096) for (const [k, w] of windows) if (w.until <= now) windows.delete(k);
    let window = windows.get(key);
    if (!window || window.until <= now) windows.set(key, window = { until: now + 60_000, count: 0 });
    return ++window.count > max;
  };
  app.get("/api/explorer/chain-receipts", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const before = req.query.before;
    if (before !== undefined && (typeof before !== "string" || !/^(0|[1-9]\d{0,9})$/.test(before))) {
      res.status(400).json({ error: "Invalid receipt cursor" }); return;
    }
    try { res.json(await chainReceiptService(await getPool()).publicRecords(req.query.kind, before === undefined ? undefined : Number(before))); }
    catch (error) { fail(res, error, "Explorer receipt records are unavailable; no receipt can be asserted."); }
  });
  // Spectral Mirror and Explorer record this public observation once the browser is online.
  app.get("/api/explorer/receipt/:kind/:receiptId", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (limited(req.ip ?? "unknown", 60, publicWindows)) { res.status(429).json({ error: "Lookup limit reached. Retry after one minute." }); return; }
    try { res.json(await chainReceiptService(await getPool()).publicRecord(req.params.kind, req.params.receiptId)); }
    catch (error) { fail(res, error, "The Explorer record is unavailable; nothing was recorded."); }
  });
  const exportWindows = new Map<string, { until: number; count: number }>();
  for (const file of ["portable-proof", "block-link"] as const) {
    app.get(`/api/chain-receipts/:kind/:receiptId/${file}`, authenticate, monetaryReceiptOwnerBoundary, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      if (limited(req.user!.id, 30, exportWindows)) { res.status(429).json({ error: "Export limit reached. Retry after one minute." }); return; }
      const issuer = pilot();
      if (file === "portable-proof" && !issuer) { res.status(404).json({ error: "Signed receipt proof export is not configured in this environment" }); return; }
      if (isFamilyReceiptKind(req.params.kind)) {
        try {
          const { evidence, privateDetails } = await familyReceiptService(await getPool())
            .participantEvidence(req.user!.id, req.params.kind, req.params.receiptId);
          if (file === "block-link") { res.json({ link: portableCanonical(familyReceiptBlockLink(evidence)) }); return; }
          res.json({ proof: signFamilyReceiptProof(issuer!, evidence, privateDetails) });
        } catch (error) {
          fail(res, error instanceof FamilyReceiptError ? new ChainReceiptError(error.message, error.status) : error,
            "Receipt evidence is unavailable; nothing was signed.");
        }
        return;
      }
      if (!issuer) { res.status(404).json({ error: "Signed receipt proof export is not configured in this environment" }); return; }
      try {
        const evidence = await chainReceiptService(await getPool()).participantEvidence(req.user!.id, req.params.kind, req.params.receiptId);
        if (file === "block-link") { res.json({ link: portableCanonical(receiptBlockLink(evidence)) }); return; }
        res.json({ proof: signReceiptProof(issuer, evidence) });
      } catch (error) { fail(res, error, "Receipt evidence is unavailable; nothing was signed."); }
    });
  }
}
