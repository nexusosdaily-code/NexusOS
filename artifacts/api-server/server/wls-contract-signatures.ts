import { createHash, randomBytes, randomUUID } from "node:crypto";
import express, { type Express, type RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { portableCanonical, type UnsignedPortableProof } from "@shared/wls-portable-proof";
import {
  CONTRACT_CONTENT_MAX_BYTES, CONTRACT_PUBLIC_NOTICE, CONTRACT_PUBLIC_PROFILE, CONTRACT_SCHEME,
  contractBlockLink, contractPrivateCommitment, contractProofClaim, contractProofPayload, contractRecordCommitment,
  contractSignatureMessage, isContractPublicRecord, isContractSignedRecord, verifyContractEvidence, verifyContractSignedRecord,
  type ContractBlock, type ContractEvidence, type ContractPublicRecord, type ContractSignedRecord,
} from "@shared/wls-contract-signature";
import {
  CONTRACT_BLOCK_INSERT, CONTRACT_BLOCK_PREFIX, CONTRACT_CHAIN_LIMIT, CONTRACT_ZERO, contractBlockHashSync, readContractChain,
} from "./wls-contract-block";
import { configuredLatticeSecret, latticeSignerStrict, LatticeSecretUnavailable } from "./lattice-identity";
import { monetaryReceiptOwnerBoundary, nonFinancialContractBlockAppend } from "./monetary-policy";
import { contractPortableIssuer, type PortableIssuer } from "./wls-portable-issuer";

/**
 * Contract signing in the shared WLS evidence workflow. The server signs for
 * the authenticated account only (operator-custodial ML-DSA-65 key), records a
 * zero-value block, and issues owner-only .wlsproof and block-link files.
 * Contract text is hashed and discarded; it is never stored or published.
 */
export const CONTRACT_ROOT = "/api/wls/contract-signatures";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export class ContractSignatureError extends Error { constructor(message: string, readonly status: number) { super(message); } }

type Row = { id: string; owner_id: string; request_id: string; content_hash: string; content_bytes: number;
  signed_record: ContractSignedRecord; public_record: ContractPublicRecord; opening: string; public_block_id: string; recorded_at: Date };
const columns = "id,owner_id,request_id,content_hash,content_bytes,signed_record,public_record,opening,public_block_id,recorded_at";

export type ContractSigner = { id: string; spectralNm: number | null };
export type ContractSignOptions = { secret?: () => string | null; now?: () => Date };

export function contractSignatureService(pool: Pick<Pool, "connect">, options: ContractSignOptions = {}) {
  const secretOf = options.secret ?? (() => configuredLatticeSecret());
  const now = options.now ?? (() => new Date());
  async function transaction<T>(mode: "read" | "write", work: (c: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      await c.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      if (mode === "write") await c.query("SET LOCAL lock_timeout='3s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  }
  /** Re-derives public evidence from the private row and the checked chain; never trusts either alone. */
  async function evidenceOf(row: Row, chain: Map<string, ContractBlock>) {
    const block = chain.get(row.public_block_id);
    if (!block || !isContractPublicRecord(row.public_record) || !isContractSignedRecord(row.signed_record) ||
        block.receiptId !== row.id || row.public_record.receiptId !== row.id)
      throw new Error("Contract signature linkage requires review");
    const evidence = await verifyContractEvidence({ version: 1, kind: "wls_contract", record: row.public_record, block });
    if (await contractPrivateCommitment(row.opening, row.signed_record) !== row.public_record.privateCommitment)
      throw new Error("Contract signature linkage requires review");
    return evidence;
  }
  function project(row: Row, block: ContractBlock) {
    return { receiptId: row.id, requestId: row.request_id, contentHash: row.content_hash, contentBytes: row.content_bytes,
      signedAt: row.signed_record.signedAt, scheme: row.signed_record.scheme, custody: row.signed_record.custody,
      signerKeyId: row.signed_record.signerKeyId, blockNumber: block.number, blockHash: block.hash };
  }

  /** Signs for the authenticated account only. Refuses before any write when the secret is missing. */
  async function sign(signer: ContractSigner, input: { requestId: string; content: string }) {
    const secret = secretOf();
    if (!secret) throw new LatticeSecretUnavailable();
    if (typeof signer.spectralNm !== "number" || !Number.isFinite(signer.spectralNm) || signer.spectralNm <= 0)
      throw new ContractSignatureError("Your account has no spectral identity yet, so it cannot sign. Nothing was signed.", 422);
    const contentBytes = Buffer.byteLength(input.content, "utf8");
    if (!contentBytes || contentBytes > CONTRACT_CONTENT_MAX_BYTES) throw new ContractSignatureError("Contract text must be 1 byte to 64 KiB.", 413);
    const contentHash = sha(input.content);
    const existing = await transaction("read", async c => (await c.query<Row>(
      `SELECT ${columns} FROM wls_contract_signatures WHERE owner_id=$1 AND request_id=$2`, [signer.id, input.requestId])).rows[0]);
    if (existing) return replay(existing, contentHash);

    // Sign before taking the chain lock: key derivation is deliberately slow.
    const receiptId = randomUUID(), signedAt = now().toISOString();
    const key = latticeSignerStrict(signer.id, signer.spectralNm, secret);
    let signed: ContractSignedRecord;
    try {
      const signerKeyId = sha(key.publicKey);
      const signature = key.sign(contractSignatureMessage({ receiptId, signerKeyId, contentHash, signedAt }));
      signed = { version: 1, receiptId, contentHash, signedAt, scheme: CONTRACT_SCHEME,
        custody: "operator_custodial", signerKeyId, publicKey: key.publicKey, signature };
    } finally { key.dispose(); }
    await verifyContractSignedRecord(signed); // Self-check with the same offline verifier.
    const opening = randomBytes(32).toString("hex");
    const record: ContractPublicRecord = { version: 1, profile: CONTRACT_PUBLIC_PROFILE, receiptId, contentHash, signedAt,
      scheme: CONTRACT_SCHEME, privateCommitment: await contractPrivateCommitment(opening, signed) };
    const commitment = await contractRecordCommitment(record);

    return transaction("write", async c => {
      // Shares only global block-number allocation with the other chain writers.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('nexus-monetary-chain-v1',0))");
      const raced = (await c.query<Row>(`SELECT ${columns} FROM wls_contract_signatures WHERE owner_id=$1 AND request_id=$2`,
        [signer.id, input.requestId])).rows[0];
      if (raced) return replay(raced, contentHash);
      const chain = await readContractChain(c);
      if (chain.size >= CONTRACT_CHAIN_LIMIT) throw new ContractSignatureError("Public contract linkage capacity reached", 503);
      const latest = (await c.query("SELECT block_number,psi_channel FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1 FOR UPDATE")).rows[0];
      const blockId = randomUUID();
      const unsigned = { version: 1 as const, number: (latest?.block_number ?? -1) + 1, receiptId,
        previousHash: [...chain.values()].at(-1)?.hash ?? CONTRACT_ZERO, commitment };
      const block: ContractBlock = { ...unsigned, hash: contractBlockHashSync(unsigned) };
      const params = [blockId, block.number, CONTRACT_BLOCK_PREFIX + JSON.stringify(block), latest?.psi_channel ?? null, JSON.stringify([receiptId])];
      await nonFinancialContractBlockAppend(CONTRACT_BLOCK_INSERT, params, () => c.query(CONTRACT_BLOCK_INSERT, params));
      const row = (await c.query<Row>(`INSERT INTO wls_contract_signatures
        (id,owner_id,request_id,content_hash,content_bytes,signed_record,public_record,opening,public_block_id)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9) RETURNING ${columns}`,
        [receiptId, signer.id, input.requestId, contentHash, contentBytes, JSON.stringify(signed), JSON.stringify(record), opening, blockId])).rows[0];
      const readback = await readContractChain(c);
      await evidenceOf(row, readback);
      return { ...project(row, readback.get(blockId)!), replayed: false };
    });
  }
  async function replay(row: Row, contentHash: string) {
    if (row.content_hash !== contentHash) throw new ContractSignatureError("This request was already used to sign different text. Nothing was signed.", 409);
    return transaction("read", async c => {
      const chain = await readContractChain(c);
      await evidenceOf(row, chain);
      return { ...project(row, chain.get(row.public_block_id)!), replayed: true };
    });
  }
  /** Owner-only metadata. No content (never stored) and no private opening. */
  async function mine(owner: string) {
    return transaction("read", async c => {
      const rows = (await c.query<Row>(`SELECT ${columns} FROM wls_contract_signatures WHERE owner_id=$1
        ORDER BY recorded_at DESC, id DESC LIMIT 100`, [owner])).rows;
      if (!rows.length) return { items: [] };
      const chain = await readContractChain(c);
      const items = [];
      for (const row of rows) { await evidenceOf(row, chain); items.push(project(row, chain.get(row.public_block_id)!)); }
      return { items };
    });
  }
  async function ownedRow(c: PoolClient, owner: string, receiptId: string) {
    if (!UUID.test(receiptId)) throw new ContractSignatureError("Invalid receipt identifier", 400);
    const row = (await c.query<Row>(`SELECT ${columns} FROM wls_contract_signatures WHERE id=$1`, [receiptId])).rows[0];
    // Same response for "missing" and "someone else's", so existence is not disclosed.
    if (!row || row.owner_id !== owner) throw new ContractSignatureError("No matching contract signature for this account", 404);
    return row;
  }
  /** Participant evidence: the private signed record, the opening and the checked public evidence. */
  async function participantEvidence(owner: string, receiptId: string) {
    return transaction("read", async c => {
      const row = await ownedRow(c, owner, receiptId);
      const evidence = await evidenceOf(row, await readContractChain(c));
      return { evidence, signed: row.signed_record, opening: row.opening };
    });
  }
  /** One address-only public record, for Explorer and Spectral Mirror observation. */
  async function publicRecord(receiptId: string): Promise<ContractEvidence> {
    if (!UUID.test(receiptId)) throw new ContractSignatureError("Invalid receipt identifier", 400);
    return transaction("read", async c => {
      const row = (await c.query<Row>(`SELECT ${columns} FROM wls_contract_signatures WHERE id=$1`, [receiptId])).rows[0];
      if (!row) throw new ContractSignatureError("No matching public contract signature block", 404);
      return evidenceOf(row, await readContractChain(c));
    });
  }
  async function publicRecords(before?: number) {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 0 || before > 2147483647)) throw new ContractSignatureError("Invalid receipt cursor", 400);
    return transaction("read", async c => {
      const chain = await readContractChain(c);
      const blocks = [...chain.entries()].filter(([, b]) => before === undefined || b.number < before)
        .sort(([, a], [, b]) => b.number - a.number).slice(0, 50);
      const rows = blocks.length ? (await c.query<Row>(`SELECT ${columns} FROM wls_contract_signatures WHERE public_block_id = ANY($1::varchar[])`,
        [blocks.map(([id]) => id)])).rows : [];
      const byBlock = new Map(rows.map(r => [r.public_block_id, r]));
      const records: ContractEvidence[] = [];
      for (const [id] of blocks) {
        const row = byBlock.get(id);
        if (!row) throw new Error("Contract signature linkage requires review");
        records.push(await evidenceOf(row, chain));
      }
      return { kind: "wls_contract" as const, records, nextCursor: records.length === 50 ? records.at(-1)!.block.number : null,
        notice: CONTRACT_PUBLIC_NOTICE };
    });
  }
  return { sign, mine, participantEvidence, publicRecord, publicRecords };
}

/** Owner .wlsproof: the public record plus the private signed record; contract text is never included. */
export async function sealContractProof(issuer: PortableIssuer, record: ContractPublicRecord, signed: ContractSignedRecord) {
  const payload = contractProofPayload(record, signed);
  const proof = { version: 1, kind: "contract", keyId: issuer.keyId, issuedAt: new Date().toISOString(),
    claim: await contractProofClaim(payload), payload };
  return issuer.seal(proof as unknown as UnsignedPortableProof);
}

const signBody = z.object({ requestId: z.string().regex(UUID), content: z.string().min(1).max(CONTRACT_CONTENT_MAX_BYTES),
  consent: z.literal(true) }).strict();

/** Mount before the global parser so contract bodies use a strict, small limit. */
export const contractInputBoundary = [
  express.json({ limit: "200kb", strict: true }),
  ((err, _req, res, _next) => {
    const status = err?.status === 413 ? 413 : 400;
    res.status(status).json({ error: status === 413 ? "Contract text is too large (64 KiB maximum)." : "Invalid contract signing request" });
  }) as express.ErrorRequestHandler,
] as const;

export function registerContractSignatureRoutes(app: Express, getPool: () => Promise<Pool>, authenticate: RequestHandler,
    loadSigner: (userId: string) => Promise<ContractSigner | null>,
    pilot: () => PortableIssuer | undefined = contractPortableIssuer, options: ContractSignOptions = {}) {
  const windows = new Map<string, { until: number; count: number }>();
  const limited = (key: string, max: number) => {
    const now = Date.now();
    if (windows.size >= 4096) for (const [k, w] of windows) if (w.until <= now) windows.delete(k);
    let window = windows.get(key);
    if (!window || window.until <= now) windows.set(key, window = { until: now + 60_000, count: 0 });
    return ++window.count > max;
  };
  const noStore: RequestHandler = (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); };
  const sameOrigin: RequestHandler = (req, res, next) => {
    try {
      const origin = new URL(req.get("origin") ?? "");
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
      if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
          (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) throw new Error();
    } catch { res.status(403).json({ error: "A same-origin signing request is required" }); return; }
    if (!req.is("application/json")) { res.status(415).json({ error: "Unsupported signing request media type" }); return; }
    next();
  };
  const fail = (res: any, error: unknown, unavailable: string) => {
    if (error instanceof LatticeSecretUnavailable) { res.status(503).json({ code: "LATTICE_SECRET_REQUIRED", error: error.message }); return; }
    if (error instanceof z.ZodError) { res.status(400).json({ error: "Invalid contract signing request" }); return; }
    const status = error instanceof ContractSignatureError ? error.status : 503;
    res.status(status).json({ error: status === 503 && !(error instanceof ContractSignatureError) ? unavailable : (error as Error).message });
  };
  const service = async () => contractSignatureService(await getPool(), options);

  app.post(CONTRACT_ROOT + "/sign", noStore, sameOrigin, authenticate, monetaryReceiptOwnerBoundary, async (req, res) => {
    if (limited(`sign:${req.user!.id}`, 10)) { res.status(429).json({ error: "Signing limit reached. Retry after one minute." }); return; }
    try {
      const body = signBody.parse(req.body);
      const signer = await loadSigner(req.user!.id);
      if (!signer || signer.id !== req.user!.id) throw new ContractSignatureError("Account unavailable. Nothing was signed.", 401);
      res.json(await (await service()).sign(signer, body));
    } catch (error) { fail(res, error, "Contract signing is unavailable. Retry the same request to check whether it was recorded."); }
  });
  app.get(CONTRACT_ROOT + "/mine", noStore, authenticate, monetaryReceiptOwnerBoundary, async (req, res) => {
    try { res.json(await (await service()).mine(req.user!.id)); }
    catch (error) { fail(res, error, "Your contract signatures are unavailable right now."); }
  });
  for (const file of ["portable-proof", "block-link"] as const) {
    app.get(`${CONTRACT_ROOT}/:receiptId/${file}`, noStore, authenticate, monetaryReceiptOwnerBoundary, async (req, res) => {
      if (limited(`export:${req.user!.id}`, 30)) { res.status(429).json({ error: "Export limit reached. Retry after one minute." }); return; }
      try {
        const { evidence, signed, opening } = await (await service()).participantEvidence(req.user!.id, req.params.receiptId);
        if (file === "block-link") { res.json({ link: portableCanonical(contractBlockLink(evidence.block, opening)) }); return; }
        const issuer = pilot();
        if (!issuer) { res.status(404).json({ error: "Signed proof export is not configured in this environment" }); return; }
        res.json({ proof: await sealContractProof(issuer, evidence.record, signed) });
      } catch (error) { fail(res, error, "Contract evidence is unavailable; nothing was signed."); }
    });
  }
  app.get("/api/explorer/contract-signatures", noStore, async (req, res) => {
    if (limited(`list:${req.ip ?? "unknown"}`, 60)) { res.status(429).json({ error: "Lookup limit reached. Retry after one minute." }); return; }
    const before = req.query.before;
    if (before !== undefined && (typeof before !== "string" || !/^(0|[1-9]\d{0,9})$/.test(before))) {
      res.status(400).json({ error: "Invalid receipt cursor" }); return;
    }
    try { res.json(await (await service()).publicRecords(before === undefined ? undefined : Number(before))); }
    catch (error) { fail(res, error, "Explorer contract signature records are unavailable; no signature can be asserted."); }
  });
}
