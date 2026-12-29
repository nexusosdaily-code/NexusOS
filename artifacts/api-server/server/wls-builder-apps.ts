import { randomUUID } from "node:crypto";
import type { Express, RequestHandler } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { BUILD_ID } from "@shared/wls-build-contract";
import { createInternalFinance } from "./internal-finance";

export const MAX_APP_PRICE_SATS = 10_000_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class WlsBuilderAppsError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "WlsBuilderAppsError";
  }
}

export const publishBuilderAppSchema = z.object({
  buildId: z.string().regex(BUILD_ID, "Valid verified build ID is required"),
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(80, "Title must be at most 80 characters"),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(400, "Description must be at most 400 characters"),
  priceSats: z.number().int("Price must be a whole number of sats").min(0).max(MAX_APP_PRICE_SATS),
}).strict();

export const recordBuilderAppPaymentSchema = z.object({
  receiptId: z.string().regex(UUID_RE, "Valid financial receipt ID is required"),
  kind: z.enum(["purchase", "tip"]).default("purchase"),
}).strict();

export interface PublicBuilderAppReceipt {
  receiptId: string;
  payerWalletAddress: string;
  amountSats: string;
  kind: "purchase" | "tip";
  recordedAt: string;
}

export interface PublicBuilderApp {
  id: string;
  buildId: string;
  builderWalletAddress: string;
  profile: string;
  programDigest: string;
  resultDigest: string;
  cycles: number;
  publicBlockId: string | null;
  title: string;
  description: string;
  priceSats: string;
  status: "active" | "archived";
  createdAt: string;
  verifiedPaymentsCount: number;
  verifiedSatsEarned: string;
  recentReceipts: PublicBuilderAppReceipt[];
}

export interface EligibleBuilderBuild {
  id: string;
  profile: string;
  programDigest: string;
  resultDigest: string;
  cycles: number;
  publicBlockId: string | null;
  recordedAt: string;
}

export interface FinanceEvidenceReader {
  participantEvidence(userId: string, receiptId: string): Promise<{
    record: {
      receiptId: string;
      operation: string;
      asset: string;
      from: string;
      to: string | null;
      amountUnits: string;
      recordedAt: string;
    };
  }>;
}

type AppRow = {
  id: string;
  owner_id: string;
  builder_wallet_address: string;
  build_id: string;
  profile: string;
  program_digest: string;
  result_digest: string;
  cycles: number;
  public_block_id: string | null;
  title: string;
  description: string;
  price_sats: string;
  status: "active" | "archived";
  created_at: Date;
  payments_count?: string;
  sats_earned?: string;
};

type PaymentRow = {
  app_id: string;
  receipt_id: string;
  payer_wallet_address: string;
  amount_sats: string;
  kind: "purchase" | "tip";
  recorded_at: Date;
};

function toIso(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

export class WlsBuilderAppsService {
  constructor(
    private readonly pool: Pick<Pool, "connect">,
    private readonly financeReader?: FinanceEvidenceReader,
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

  private async hydrateApps(c: PoolClient, rows: AppRow[]): Promise<PublicBuilderApp[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const payments = (await c.query<PaymentRow>(
      `SELECT app_id, receipt_id, payer_wallet_address, amount_sats::text, kind, recorded_at
       FROM wls_builder_app_payments
       WHERE app_id = ANY($1::uuid[])
       ORDER BY recorded_at DESC
       LIMIT 200`,
      [ids],
    )).rows;
    const byApp = new Map<string, PublicBuilderAppReceipt[]>();
    for (const p of payments) {
      const list = byApp.get(p.app_id) ?? [];
      if (list.length < 5) {
        list.push({
          receiptId: p.receipt_id,
          payerWalletAddress: p.payer_wallet_address,
          amountSats: p.amount_sats,
          kind: p.kind,
          recordedAt: toIso(p.recorded_at),
        });
        byApp.set(p.app_id, list);
      }
    }
    return rows.map((r) => ({
      id: r.id,
      buildId: r.build_id,
      builderWalletAddress: r.builder_wallet_address,
      profile: r.profile,
      programDigest: r.program_digest,
      resultDigest: r.result_digest,
      cycles: r.cycles,
      publicBlockId: r.public_block_id,
      title: r.title,
      description: r.description,
      priceSats: String(r.price_sats),
      status: r.status,
      createdAt: toIso(r.created_at),
      verifiedPaymentsCount: Number(r.payments_count ?? 0),
      verifiedSatsEarned: String(r.sats_earned ?? "0"),
      recentReceipts: byApp.get(r.id) ?? [],
    }));
  }

  async listPublic(): Promise<{ apps: PublicBuilderApp[]; stats: { activeApps: number; totalPayments: number; totalSatsEarned: string } }> {
    return this.tx("read", async (c) => {
      const rows = (await c.query<AppRow>(
        `SELECT a.id, a.owner_id, a.builder_wallet_address, a.build_id, a.profile, a.program_digest,
                a.result_digest, a.cycles, a.public_block_id, a.title, a.description, a.price_sats::text,
                a.status, a.created_at,
                COALESCE(p.cnt, 0)::text AS payments_count,
                COALESCE(p.total_sats, 0)::text AS sats_earned
         FROM wls_builder_apps a
         LEFT JOIN (
           SELECT app_id, COUNT(*)::bigint AS cnt, COALESCE(SUM(amount_sats), 0)::bigint AS total_sats
           FROM wls_builder_app_payments
           GROUP BY app_id
         ) p ON p.app_id = a.id
         WHERE a.status = 'active'
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT 100`,
      )).rows;
      const statsRow = (await c.query<{ active_apps: string; total_payments: string; total_sats: string }>(
        `SELECT
           (SELECT COUNT(*)::text FROM wls_builder_apps WHERE status = 'active') AS active_apps,
           (SELECT COUNT(*)::text FROM wls_builder_app_payments) AS total_payments,
           (SELECT COALESCE(SUM(amount_sats), 0)::text FROM wls_builder_app_payments) AS total_sats`,
      )).rows[0];
      return {
        apps: await this.hydrateApps(c, rows),
        stats: {
          activeApps: Number(statsRow?.active_apps ?? 0),
          totalPayments: Number(statsRow?.total_payments ?? 0),
          totalSatsEarned: String(statsRow?.total_sats ?? "0"),
        },
      };
    });
  }

  async listMine(userId: string): Promise<{
    walletAddress: string | null;
    myApps: PublicBuilderApp[];
    eligibleBuilds: EligibleBuilderBuild[];
  }> {
    return this.tx("read", async (c) => {
      const walletRow = (await c.query<{ address: string }>(
        `SELECT address FROM wallets WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [userId],
      )).rows[0];
      const rows = (await c.query<AppRow>(
        `SELECT a.id, a.owner_id, a.builder_wallet_address, a.build_id, a.profile, a.program_digest,
                a.result_digest, a.cycles, a.public_block_id, a.title, a.description, a.price_sats::text,
                a.status, a.created_at,
                COALESCE(p.cnt, 0)::text AS payments_count,
                COALESCE(p.total_sats, 0)::text AS sats_earned
         FROM wls_builder_apps a
         LEFT JOIN (
           SELECT app_id, COUNT(*)::bigint AS cnt, COALESCE(SUM(amount_sats), 0)::bigint AS total_sats
           FROM wls_builder_app_payments
           GROUP BY app_id
         ) p ON p.app_id = a.id
         WHERE a.owner_id = $1
         ORDER BY a.created_at DESC
         LIMIT 100`,
        [userId],
      )).rows;
      const builds = (await c.query<{
        id: string;
        profile: string;
        program_digest: string;
        result_digest: string;
        cycles: number;
        public_block_id: string | null;
        recorded_at: Date;
      }>(
        `SELECT b.id, b.profile, b.program_digest, b.result_digest, b.cycles, b.public_block_id, b.recorded_at
         FROM wls_build_receipts b
         LEFT JOIN wls_builder_apps a ON a.build_id = b.id
         WHERE b.owner_id = $1 AND a.id IS NULL
         ORDER BY b.recorded_at DESC
         LIMIT 50`,
        [userId],
      )).rows;
      return {
        walletAddress: walletRow?.address ?? null,
        myApps: await this.hydrateApps(c, rows),
        eligibleBuilds: builds.map((b) => ({
          id: b.id,
          profile: b.profile,
          programDigest: b.program_digest,
          resultDigest: b.result_digest,
          cycles: b.cycles,
          publicBlockId: b.public_block_id,
          recordedAt: toIso(b.recorded_at),
        })),
      };
    });
  }

  async publish(userId: string, rawInput: unknown): Promise<{ app: PublicBuilderApp }> {
    const input = publishBuilderAppSchema.parse(rawInput);
    return this.tx("write", async (c) => {
      const activeUser = await c.query(`SELECT id FROM users WHERE id = $1 AND is_active = true FOR SHARE`, [userId]);
      if (activeUser.rowCount !== 1) throw new WlsBuilderAppsError("An active signed-in account is required", 403);

      const walletRow = (await c.query<{ address: string }>(
        `SELECT address FROM wallets WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [userId],
      )).rows[0];
      if (!walletRow?.address) throw new WlsBuilderAppsError("A wallet address is required before publishing an app", 400);

      const buildRow = (await c.query<{
        id: string;
        profile: string;
        program_digest: string;
        result_digest: string;
        cycles: number;
        public_block_id: string | null;
      }>(
        `SELECT id, profile, program_digest, result_digest, cycles, public_block_id
         FROM wls_build_receipts
         WHERE id = $1 AND owner_id = $2`,
        [input.buildId, userId],
      )).rows[0];
      if (!buildRow) throw new WlsBuilderAppsError("Verified build not found for this account", 404);

      const existing = await c.query(`SELECT id FROM wls_builder_apps WHERE build_id = $1`, [input.buildId]);
      if (existing.rowCount && existing.rowCount > 0) {
        throw new WlsBuilderAppsError("This verified build is already listed", 409);
      }

      const id = randomUUID();
      const inserted = (await c.query<AppRow>(
        `INSERT INTO wls_builder_apps (
           id, owner_id, builder_wallet_address, build_id, profile, program_digest,
           result_digest, cycles, public_block_id, title, description, price_sats, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::bigint, 'active')
         RETURNING id, owner_id, builder_wallet_address, build_id, profile, program_digest,
                   result_digest, cycles, public_block_id, title, description, price_sats::text,
                   status, created_at`,
        [
          id, userId, walletRow.address, buildRow.id, buildRow.profile, buildRow.program_digest,
          buildRow.result_digest, buildRow.cycles, buildRow.public_block_id,
          input.title, input.description, String(input.priceSats),
        ],
      )).rows[0];

      const [app] = await this.hydrateApps(c, [inserted]);
      return { app };
    });
  }

  async archive(userId: string, appId: string): Promise<{ ok: true; id: string; status: "archived" }> {
    if (!UUID_RE.test(appId)) throw new WlsBuilderAppsError("Invalid app ID", 400);
    return this.tx("write", async (c) => {
      const updated = await c.query(
        `UPDATE wls_builder_apps
         SET status = 'archived', updated_at = now()
         WHERE id = $1 AND owner_id = $2
         RETURNING id`,
        [appId, userId],
      );
      if (updated.rowCount !== 1) throw new WlsBuilderAppsError("App listing not found for this account", 404);
      return { ok: true as const, id: appId, status: "archived" as const };
    });
  }

  async recordPayment(userId: string, appId: string, rawInput: unknown): Promise<{
    payment: PublicBuilderAppReceipt & { appId: string; builderWalletAddress: string };
    alreadyRecorded: boolean;
  }> {
    if (!UUID_RE.test(appId)) throw new WlsBuilderAppsError("Invalid app ID", 400);
    const input = recordBuilderAppPaymentSchema.parse(rawInput);

    // Verify receipt from authoritative internal-finance ledgers first (read-only).
    const finance = this.financeReader ?? createInternalFinance(this.pool);
    let evidence: Awaited<ReturnType<FinanceEvidenceReader["participantEvidence"]>>;
    try {
      evidence = await finance.participantEvidence(userId, input.receiptId);
    } catch (error: any) {
      const status = [400, 403, 404, 409, 423].includes(error?.status) ? error.status : 503;
      throw new WlsBuilderAppsError(
        status === 503 ? "Financial receipt evidence is temporarily unavailable" : (error?.message || "Invalid financial receipt"),
        status,
      );
    }

    const rec = evidence.record;
    if (rec.operation !== "transfer" || rec.asset !== "SATS") {
      throw new WlsBuilderAppsError("Only verified internal sats transfer receipts can be linked to a builder app", 400);
    }
    const amount = BigInt(rec.amountUnits);
    if (amount <= 0n) {
      throw new WlsBuilderAppsError("Payment receipt must transfer a positive amount of sats", 400);
    }

    return this.tx("write", async (c) => {
      const appRow = (await c.query<AppRow>(
        `SELECT id, owner_id, builder_wallet_address, build_id, profile, program_digest,
                result_digest, cycles, public_block_id, title, description, price_sats::text,
                status, created_at
         FROM wls_builder_apps
         WHERE id = $1`,
        [appId],
      )).rows[0];
      if (!appRow) throw new WlsBuilderAppsError("Builder app listing not found", 404);

      // Idempotent retry check for an already-linked receipt.
      const existing = (await c.query<PaymentRow & { builder_wallet_address: string }>(
        `SELECT app_id, receipt_id, payer_wallet_address, builder_wallet_address, amount_sats::text, kind, recorded_at
         FROM wls_builder_app_payments
         WHERE receipt_id = $1`,
        [input.receiptId],
      )).rows[0];
      if (existing) {
        if (existing.app_id !== appId) {
          throw new WlsBuilderAppsError("This financial receipt is already linked to a different app", 409);
        }
        return {
          payment: {
            appId: existing.app_id,
            receiptId: existing.receipt_id,
            payerWalletAddress: existing.payer_wallet_address,
            builderWalletAddress: existing.builder_wallet_address,
            amountSats: existing.amount_sats,
            kind: existing.kind,
            recordedAt: toIso(existing.recorded_at),
          },
          alreadyRecorded: true,
        };
      }

      if (appRow.status !== "active") {
        throw new WlsBuilderAppsError("This app listing is archived and no longer accepts new payments", 409);
      }
      if (!rec.to || rec.to !== appRow.builder_wallet_address) {
        throw new WlsBuilderAppsError("Receipt recipient does not match this app's builder wallet address", 400);
      }

      const callerWallets = new Set(
        (await c.query<{ address: string }>(`SELECT address FROM wallets WHERE user_id = $1`, [userId])).rows.map((r) => r.address),
      );
      if (!callerWallets.has(rec.from)) {
        throw new WlsBuilderAppsError("Only the sender of this sats transfer can link the receipt", 403);
      }

      const listedPrice = BigInt(appRow.price_sats);
      const effectiveKind: "purchase" | "tip" = listedPrice === 0n ? "tip" : input.kind;
      if (effectiveKind === "purchase" && amount < listedPrice) {
        throw new WlsBuilderAppsError(`Receipt amount (${amount} sats) is below the listed price (${listedPrice} sats)`, 400);
      }

      const paymentId = randomUUID();
      const inserted = (await c.query<PaymentRow & { builder_wallet_address: string }>(
        `INSERT INTO wls_builder_app_payments (
           id, app_id, receipt_id, payer_wallet_address, builder_wallet_address, amount_sats, kind
         ) VALUES ($1, $2, $3, $4, $5, $6::bigint, $7)
         RETURNING app_id, receipt_id, payer_wallet_address, builder_wallet_address, amount_sats::text, kind, recorded_at`,
        [paymentId, appId, input.receiptId, rec.from, appRow.builder_wallet_address, amount.toString(), effectiveKind],
      )).rows[0];

      return {
        payment: {
          appId: inserted.app_id,
          receiptId: inserted.receipt_id,
          payerWalletAddress: inserted.payer_wallet_address,
          builderWalletAddress: inserted.builder_wallet_address,
          amountSats: inserted.amount_sats,
          kind: inserted.kind,
          recordedAt: toIso(inserted.recorded_at),
        },
        alreadyRecorded: false,
      };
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
    res.status(403).json({ error: "Use the same-origin Builder Apps interface" });
    return;
  }
  if (!req.is("application/json")) {
    res.status(415).json({ error: "Use a JSON request body" });
    return;
  }
  next();
};

export function registerWlsBuilderAppsRoutes(
  app: Express,
  getPool: () => Promise<Pool>,
  authenticate: RequestHandler,
  financeReader?: FinanceEvidenceReader,
) {
  const handle = (run: (service: WlsBuilderAppsService, req: any) => Promise<unknown>): RequestHandler => async (req, res) => {
    try {
      const pool = await getPool();
      const service = new WlsBuilderAppsService(pool, financeReader);
      res.json(await run(service, req));
    } catch (error) {
      if (error instanceof WlsBuilderAppsError) {
        res.status(error.status).json({ error: error.message });
      } else if (error instanceof z.ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Invalid Builder App request" });
      } else {
        res.status(503).json({ error: "Builder Apps service is temporarily unavailable" });
      }
    }
  };

  app.get("/api/wls-apps", noStore, handle((service) => service.listPublic()));
  app.get("/api/wls-apps/mine", noStore, authenticate, handle((service, req) => service.listMine(req.user!.id)));
  app.post("/api/wls-apps", noStore, sameOriginJson, authenticate, handle((service, req) => service.publish(req.user!.id, req.body)));
  app.post("/api/wls-apps/:id/archive", noStore, sameOriginJson, authenticate, handle((service, req) => service.archive(req.user!.id, String(req.params.id))));
  app.post("/api/wls-apps/:id/record-payment", noStore, sameOriginJson, authenticate, handle((service, req) => service.recordPayment(req.user!.id, String(req.params.id), req.body)));
}
