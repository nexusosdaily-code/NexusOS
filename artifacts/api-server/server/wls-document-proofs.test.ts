import { describe, it, expect, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { Pool, PoolClient } from "pg";
import { PUBLIC_RESERVE_ADDRESS } from "@shared/internal-finance";
import {
  WlsDocumentProofsService,
  registerWlsDocumentProofsRoutes,
  PROOF_STAMP_MIN_SATS,
} from "./wls-document-proofs";
import type { FinanceEvidenceReader } from "./wls-builder-apps";

const DOC_SHA_1 = "a".repeat(64);
const DOC_SHA_2 = "b".repeat(64);
const RECEIPT_VALID = "11111111-1111-4111-8111-111111111111";
const RECEIPT_LOW_FEE = "22222222-2222-4222-8222-222222222222";
const RECEIPT_WRONG_DEST = "33333333-3333-4333-8333-333333333333";
const RECEIPT_UNLISTED = "44444444-4444-4444-8444-444444444444";

function createFakePool() {
  const users = new Map([
    ["user-1", { id: "user-1", is_active: true }],
    ["user-2", { id: "user-2", is_active: true }],
  ]);
  const wallets = new Map([
    ["user-1", "NXT-STAMPER-WALLET-001"],
    ["user-2", "NXT-STAMPER-WALLET-002"],
  ]);
  const proofs = new Map<string, any>(); // keyed by receipt_id

  const client: Partial<PoolClient> = {
    query: (async (sql: string, params: any[] = []) => {
      const q = sql.replace(/\s+/g, " ").trim();
      if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL)/.test(q)) return { rows: [], rowCount: 0 };

      if (q.startsWith("SELECT id FROM users WHERE id = $1")) {
        const u = users.get(params[0]);
        return { rows: u?.is_active ? [{ id: u.id }] : [], rowCount: u?.is_active ? 1 : 0 };
      }
      if (q.startsWith("SELECT address FROM wallets WHERE user_id = $1")) {
        const addr = wallets.get(params[0]);
        return { rows: addr ? [{ address: addr }] : [], rowCount: addr ? 1 : 0 };
      }
      if (q.includes("FROM wls_document_proofs WHERE receipt_id = $1")) {
        const p = proofs.get(params[0]);
        return { rows: p ? [p] : [], rowCount: p ? 1 : 0 };
      }
      if (q.startsWith("INSERT INTO wls_document_proofs")) {
        const row = {
          id: params[0], owner_id: params[1], stamper_wallet_address: params[2],
          document_sha256: params[3], label: params[4], category: params[5],
          byte_size: params[6] === null ? null : String(params[6]),
          receipt_id: params[7], fee_sats: params[8], visibility: params[9],
          stamped_at: new Date("2026-12-04T06:00:00Z"),
        };
        proofs.set(row.receipt_id, row);
        return { rows: [row], rowCount: 1 };
      }
      if (q.includes("FROM wls_document_proofs WHERE visibility = 'public'")) {
        const rows = [...proofs.values()].filter((p) => p.visibility === "public");
        return { rows, rowCount: rows.length };
      }
      if (q.includes("AS total_stamps")) {
        const all = [...proofs.values()];
        const unique = new Set(all.map((p) => p.document_sha256)).size;
        const fees = all.reduce((s, p) => s + BigInt(p.fee_sats), 0n);
        return { rows: [{ total_stamps: String(all.length), unique_docs: String(unique), total_fees: fees.toString() }], rowCount: 1 };
      }
      if (q.includes("FROM wls_document_proofs WHERE document_sha256 = $1")) {
        const rows = [...proofs.values()].filter((p) => p.document_sha256 === params[0]);
        return { rows, rowCount: rows.length };
      }
      if (q.includes("FROM wls_document_proofs WHERE owner_id = $1")) {
        const rows = [...proofs.values()].filter((p) => p.owner_id === params[0]);
        return { rows, rowCount: rows.length };
      }
      throw new Error(`Unhandled query in document proofs test fake: ${q}`);
    }) as any,
    release: () => {},
  };

  return { pool: { connect: async () => client as PoolClient } as unknown as Pick<Pool, "connect"> };
}

function fakeFinance(receipts: Record<string, any>): FinanceEvidenceReader {
  return {
    async participantEvidence(_userId: string, receiptId: string) {
      const r = receipts[receiptId];
      if (!r) {
        const err: any = new Error("Receipt not found");
        err.status = 404;
        throw err;
      }
      return { record: r };
    },
  };
}

describe("WLS Real-World Verifiable Proof Service (Phase 3)", () => {
  let pool: Pick<Pool, "connect">;
  let finance: FinanceEvidenceReader;

  beforeEach(() => {
    pool = createFakePool().pool;
    finance = fakeFinance({
      [RECEIPT_VALID]: {
        receiptId: RECEIPT_VALID, operation: "transfer", asset: "SATS",
        from: "NXT-STAMPER-WALLET-001", to: PUBLIC_RESERVE_ADDRESS,
        amountUnits: PROOF_STAMP_MIN_SATS.toString(), recordedAt: "2026-12-04T05:55:00Z",
      },
      [RECEIPT_LOW_FEE]: {
        receiptId: RECEIPT_LOW_FEE, operation: "transfer", asset: "SATS",
        from: "NXT-STAMPER-WALLET-001", to: PUBLIC_RESERVE_ADDRESS,
        amountUnits: "50", recordedAt: "2026-12-04T05:55:00Z",
      },
      [RECEIPT_WRONG_DEST]: {
        receiptId: RECEIPT_WRONG_DEST, operation: "transfer", asset: "SATS",
        from: "NXT-STAMPER-WALLET-001", to: "NXT-SOMEONE-ELSE-999",
        amountUnits: "500", recordedAt: "2026-12-04T05:55:00Z",
      },
      [RECEIPT_UNLISTED]: {
        receiptId: RECEIPT_UNLISTED, operation: "transfer", asset: "SATS",
        from: "NXT-STAMPER-WALLET-001", to: PUBLIC_RESERVE_ADDRESS,
        amountUnits: "250", recordedAt: "2026-12-04T05:58:00Z",
      },
    });
  });

  it("rejects under-minimum fees, wrong recipients, non-sender receipts, and cross-document replay", async () => {
    const svc = new WlsDocumentProofsService(pool, finance);

    await expect(svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_1, label: "Low fee doc", category: "contract", visibility: "public", receiptId: RECEIPT_LOW_FEE,
    })).rejects.toMatchObject({ status: 400 });

    await expect(svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_1, label: "Wrong dest doc", category: "contract", visibility: "public", receiptId: RECEIPT_WRONG_DEST,
    })).rejects.toMatchObject({ status: 400 });

    // Non-sender cannot use user-1's receipt.
    await expect(svc.stampDocument("user-2", {
      documentSha256: DOC_SHA_1, label: "Stolen receipt", category: "contract", visibility: "public", receiptId: RECEIPT_VALID,
    })).rejects.toMatchObject({ status: 403 });

    // Valid stamp succeeds.
    const first = await svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_1, label: "2026 Research Paper v1", category: "research", byteSize: 42000, visibility: "public", receiptId: RECEIPT_VALID,
    });
    expect(first.alreadyRecorded).toBe(false);
    expect(first.proof.feeSats).toBe("100");
    expect((first.proof as any).owner_id).toBeUndefined();

    // Idempotent retry on same owner + receipt + document succeeds.
    const retry = await svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_1, label: "2026 Research Paper v1", category: "research", byteSize: 42000, visibility: "public", receiptId: RECEIPT_VALID,
    });
    expect(retry.alreadyRecorded).toBe(true);

    // Replaying same receipt for a different document fails with 409.
    await expect(svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_2, label: "Replay doc", category: "contract", visibility: "public", receiptId: RECEIPT_VALID,
    })).rejects.toMatchObject({ status: 409 });
  });

  it("keeps unlisted proofs out of the public directory while allowing exact SHA-256 lookup", async () => {
    const svc = new WlsDocumentProofsService(pool, finance);
    await svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_1, label: "Public Contract", category: "contract", visibility: "public", receiptId: RECEIPT_VALID,
    });
    await svc.stampDocument("user-1", {
      documentSha256: DOC_SHA_2, label: "Private Invoice Hash", category: "invoice", visibility: "unlisted", receiptId: RECEIPT_UNLISTED,
    });

    const pub = await svc.listPublic();
    expect(pub.proofs).toHaveLength(1);
    expect(pub.proofs[0].documentSha256).toBe(DOC_SHA_1);
    expect(pub.stats.totalStamps).toBe(2);
    expect(pub.stats.totalFeeSats).toBe("350");

    const lookup = await svc.lookupBySha256(DOC_SHA_2);
    expect(lookup.found).toBe(true);
    expect(lookup.proofs[0].receiptId).toBe(RECEIPT_UNLISTED);
    expect((lookup.proofs[0] as any).owner_id).toBeUndefined();
  });

  it("enforces same-origin and authentication on POST /api/wls-proofs", async () => {
    const app = express();
    app.use(express.json());
    registerWlsDocumentProofsRoutes(
      app,
      async () => pool as Pool,
      (req, res, next) => {
        if (req.get("x-test-user")) { (req as any).user = { id: req.get("x-test-user") }; next(); }
        else res.status(401).json({ error: "Auth required" });
      },
      finance,
    );
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const pubRes = await fetch(`${base}/api/wls-proofs`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.headers.get("cache-control")).toBe("no-store");

      const crossRes = await fetch(`${base}/api/wls-proofs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-user": "user-1" },
        body: JSON.stringify({
          documentSha256: DOC_SHA_1, label: "Cross origin", category: "contract", visibility: "public", receiptId: RECEIPT_VALID,
        }),
      });
      expect(crossRes.status).toBe(403);

      const okRes = await fetch(`${base}/api/wls-proofs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base, "x-test-user": "user-1" },
        body: JSON.stringify({
          documentSha256: DOC_SHA_1, label: "Valid Stamp", category: "contract", visibility: "public", receiptId: RECEIPT_VALID,
        }),
      });
      expect(okRes.status).toBe(200);
      const body = await okRes.json();
      expect(body.proof.documentSha256).toBe(DOC_SHA_1);

      const lookupRes = await fetch(`${base}/api/wls-proofs/lookup/${DOC_SHA_1}`);
      expect(lookupRes.status).toBe(200);
      const lookupBody = await lookupRes.json();
      expect(lookupBody.found).toBe(true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
