import { randomUUID } from "node:crypto";
import type { Express, RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { PUBLIC_RESERVE_ADDRESS } from "@shared/internal-finance";
import { createInternalFinance } from "./internal-finance";
import type { FinanceEvidenceReader } from "./wls-builder-apps";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/;

export const PROOF_STAMP_MIN_SATS = 100n;

export class WlsDocumentProofsError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "WlsDocumentProofsError";
  }
}

export const createDocumentProofSchema = z.object({
  documentSha256: z.string().trim().toLowerCase().regex(HEX64_RE, "Document SHA-256 must be 64 lowercase hex characters"),
  label: z.string().trim().min(3, "Label must be at least 3 characters").max(80, "Label must be at most 80 characters"),
  category: z.enum(["contract", "invoice", "research", "media", "dataset", "other"]),
  byteSize: z.number().int().min(0).max(1_000_000_000_000).nullable().optional(),
  visibility: z.enum(["public", "unlisted"]).default("public"),
  receiptId: z.string().regex(UUID_RE, "Valid financial receipt ID is required"),
}).strict();

export interface PublicDocumentProof {
  id: string;
  stamperWalletAddress: string;
  documentSha256: string;
  label: string;
  category: "contract" | "invoice" | "research" | "media" | "dataset" | "other";
  byteSize: number | null;
  receiptId: string;
  feeSats: string;
  visibility: "public" | "unlisted";
  stampedAt: string;
}

type ProofRow = {
  id: string;
  owner_id: string;
  stamper_wallet_address: string;
  document_sha256: string;
  label: string;
  category: PublicDocumentProof["category"];
  byte_size: string | null;
  receipt_id: string;
  fee_sats: string;
  visibility: "public" | "unlisted";
  stamped_at: Date;
};

function toPublicProof(r: ProofRow): PublicDocumentProof {
  return {
    id: r.id,
    stamperWalletAddress: r.stamper_wallet_address,
    documentSha256: r.document_sha256,
    label: r.label,
    category: r.category,
    byteSize: r.byte_size === null || r.byte_size === undefined ? null : Number(r.byte_size),
    receiptId: r.receipt_id,
    feeSats: String(r.fee_sats),
    visibility: r.visibility,
    stampedAt: r.stamped_at instanceof Date ? r.stamped_at.toISOString() : new Date(r.stamped_at).toISOString(),
  };
}

export class WlsDocumentProofsService {
  constructor(
    private readonly pool: Pick<Pool, "connect">,
    private readonly financeReader?: FinanceEvidenceReader,
    private readonly reserveAddress: string = PUBLIC_RESERVE_ADDRESS,
  ) {}

  private async tx<T>(mode: "read" | "write", work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query(mode === "read" ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN");
      await c.query("SET LOCAL statement_timeout='5s'");
      if (mode === "write") await c.query("SET LOCAL lock_timeout='3s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (error) {
      await c.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      c.release();
    }
  }

  async listPublic(): Promise<{
    reserveAddress: string;
    minFeeSats: string;
    proofs: PublicDocumentProof[];
    stats: { totalStamps: number; uniqueDocuments: number; totalFeeSats: string };
  }> {
    return this.tx("read", async (c) => {
      const rows = (await c.query<ProofRow>(
        `SELECT id, owner_id, stamper_wallet_address, document_sha256, label, category,
                byte_size::text, receipt_id, fee_sats::text, visibility, stamped_at
         FROM wls_document_proofs
         WHERE visibility = 'public'
         ORDER BY stamped_at DESC, id DESC
         LIMIT 100`,
      )).rows;
      const statsRow = (await c.query<{ total_stamps: string; unique_docs: string; total_fees: string }>(
        `SELECT COUNT(*)::text AS total_stamps,
                COUNT(DISTINCT document_sha256)::text AS unique_docs,
                COALESCE(SUM(fee_sats), 0)::text AS total_fees
         FROM wls_document_proofs`,
      )).rows[0];
      return {
        reserveAddress: this.reserveAddress,
        minFeeSats: PROOF_STAMP_MIN_SATS.toString(),
        proofs: rows.map(toPublicProof),
        stats: {
          totalStamps: Number(statsRow?.total_stamps ?? 0),
          uniqueDocuments: Number(statsRow?.unique_docs ?? 0),
          totalFeeSats: String(statsRow?.total_fees ?? "0"),
        },
      };
    });
  }

  async lookupBySha256(rawSha: string): Promise<{
    documentSha256: string;
    found: boolean;
    proofs: PublicDocumentProof[];
  }> {
    const sha = rawSha.trim().toLowerCase();
    if (!HEX64_RE.test(sha)) {
      throw new WlsDocumentProofsError("Provide a valid 64-character lowercase SHA-256 fingerprint", 400);
    }
    return this.tx("read", async (c) => {
      const rows = (await c.query<ProofRow>(
        `SELECT id, owner_id, stamper_wallet_address, document_sha256, label, category,
                byte_size::text, receipt_id, fee_sats::text, visibility, stamped_at
         FROM wls_document_proofs
         WHERE document_sha256 = $1
         ORDER BY stamped_at ASC, id ASC
         LIMIT 50`,
        [sha],
      )).rows;
      return {
        documentSha256: sha,
        found: rows.length > 0,
        proofs: rows.map(toPublicProof),
      };
    });
  }

  async listMine(userId: string): Promise<{
    walletAddress: string | null;
    reserveAddress: string;
    minFeeSats: string;
    myProofs: PublicDocumentProof[];
  }> {
    return this.tx("read", async (c) => {
      const walletRow = (await c.query<{ address: string }>(
        `SELECT address FROM wallets WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [userId],
      )).rows[0];
      const rows = (await c.query<ProofRow>(
        `SELECT id, owner_id, stamper_wallet_address, document_sha256, label, category,
                byte_size::text, receipt_id, fee_sats::text, visibility, stamped_at
         FROM wls_document_proofs
         WHERE owner_id = $1
         ORDER BY stamped_at DESC
         LIMIT 100`,
        [userId],
      )).rows;
      return {
        walletAddress: walletRow?.address ?? null,
        reserveAddress: this.reserveAddress,
        minFeeSats: PROOF_STAMP_MIN_SATS.toString(),
        myProofs: rows.map(toPublicProof),
      };
    });
  }

  async stampDocument(userId: string, rawInput: unknown): Promise<{
    proof: PublicDocumentProof;
    alreadyRecorded: boolean;
  }> {
    const input = createDocumentProofSchema.parse(rawInput);
    const finance = this.financeReader ?? createInternalFinance(this.pool);

    let evidence: Awaited<ReturnType<FinanceEvidenceReader["participantEvidence"]>>;
    try {
      evidence = await finance.participantEvidence(userId, input.receiptId);
    } catch (error: any) {
      const status = [400, 403, 404, 409, 423].includes(error?.status) ? error.status : 503;
      throw new WlsDocumentProofsError(
        status === 503 ? "Financial receipt evidence is temporarily unavailable" : (error?.message || "Invalid financial receipt"),
        status,
      );
    }

    const rec = evidence.record;
    if (rec.operation !== "transfer" || rec.asset !== "SATS") {
      throw new WlsDocumentProofsError("Only verified internal sats transfer receipts can anchor a document proof", 400);
    }
    if (!rec.to || rec.to !== this.reserveAddress) {
      throw new WlsDocumentProofsError("Receipt must pay the Public Reserve wallet address", 400);
    }
    const feeSats = BigInt(rec.amountUnits);
    if (feeSats < PROOF_STAMP_MIN_SATS) {
      throw new WlsDocumentProofsError(`Document proof stamp requires at least ${PROOF_STAMP_MIN_SATS.toString()} sats`, 400);
    }

    return this.tx("write", async (c) => {
      const activeUser = await c.query(`SELECT id FROM users WHERE id = $1 AND is_active = true FOR SHARE`, [userId]);
      if (activeUser.rowCount !== 1) throw new WlsDocumentProofsError("An active signed-in account is required", 403);

      const existing = (await c.query<ProofRow>(
        `SELECT id, owner_id, stamper_wallet_address, document_sha256, label, category,
                byte_size::text, receipt_id, fee_sats::text, visibility, stamped_at
         FROM wls_document_proofs
         WHERE receipt_id = $1`,
        [input.receiptId],
      )).rows[0];
      if (existing) {
        if (existing.owner_id === userId && existing.document_sha256 === input.documentSha256) {
          return { proof: toPublicProof(existing), alreadyRecorded: true };
        }
        throw new WlsDocumentProofsError("This financial receipt is already linked to a different document proof", 409);
      }

      const callerWallets = new Set(
        (await c.query<{ address: string }>(`SELECT address FROM wallets WHERE user_id = $1`, [userId])).rows.map((r) => r.address),
      );
      if (!callerWallets.has(rec.from)) {
        throw new WlsDocumentProofsError("Only the sender of this sats service receipt can stamp a document with it", 403);
      }

      const id = randomUUID();
      const inserted = (await c.query<ProofRow>(
        `INSERT INTO wls_document_proofs (
           id, owner_id, stamper_wallet_address, document_sha256, label, category,
           byte_size, receipt_id, fee_sats, visibility
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::bigint, $10)
         RETURNING id, owner_id, stamper_wallet_address, document_sha256, label, category,
                   byte_size::text, receipt_id, fee_sats::text, visibility, stamped_at`,
        [
          id, userId, rec.from, input.documentSha256, input.label, input.category,
          input.byteSize ?? null, input.receiptId, feeSats.toString(), input.visibility,
        ],
      )).rows[0];

      return { proof: toPublicProof(inserted), alreadyRecorded: false };
    });
  }
}

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
};

const sameOriginJson: RequestHandler = (req, res, next) => {
  try {
    const origin = new URL(req.get("origin") ?? "");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (origin.origin !== req.get("origin") || origin.host !== req.get("host") ||
        (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:"))) {
      throw new Error();
    }
  } catch {
    res.status(403).json({ error: "Use the same-origin Verifiable Proof Service interface" });
    return;
  }
  if (!req.is("application/json")) {
    res.status(415).json({ error: "Use a JSON request body" });
    return;
  }
  next();
};

export function registerWlsDocumentProofsRoutes(
  app: Express,
  getPool: () => Promise<Pool>,
  authenticate: RequestHandler,
  financeReader?: FinanceEvidenceReader,
  reserveAddress: string = PUBLIC_RESERVE_ADDRESS,
) {
  const handle = (run: (service: WlsDocumentProofsService, req: any) => Promise<unknown>): RequestHandler => async (req, res) => {
    try {
      const pool = await getPool();
      const service = new WlsDocumentProofsService(pool, financeReader, reserveAddress);
      res.json(await run(service, req));
    } catch (error) {
      if (error instanceof WlsDocumentProofsError) {
        res.status(error.status).json({ error: error.message });
      } else if (error instanceof z.ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Invalid document proof request" });
      } else {
        res.status(503).json({ error: "Verifiable Proof Service is temporarily unavailable" });
      }
    }
  };

  app.get("/api/wls-proofs", noStore, handle((service) => service.listPublic()));
  app.get("/api/wls-proofs/lookup/:sha256", noStore, handle((service, req) => service.lookupBySha256(String(req.params.sha256))));
  app.get("/api/wls-proofs/mine", noStore, authenticate, handle((service, req) => service.listMine(req.user!.id)));
  app.post("/api/wls-proofs", noStore, sameOriginJson, authenticate, handle((service, req) => service.stampDocument(req.user!.id, req.body)));
}
