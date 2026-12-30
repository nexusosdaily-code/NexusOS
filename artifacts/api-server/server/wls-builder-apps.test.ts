import { describe, it, expect, beforeEach } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { Pool, PoolClient } from "pg";
import {
  WlsBuilderAppsService,
  registerWlsBuilderAppsRoutes,
  publishBuilderAppSchema,
  recordBuilderAppPaymentSchema,
  type FinanceEvidenceReader,
} from "./wls-builder-apps";

const BUILD_1 = "11111111-1111-4111-8111-111111111111";
const BUILD_2 = "22222222-2222-4222-8222-222222222222";
const RECEIPT_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RECEIPT_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PROG_HEX = "a".repeat(64);
const RES_HEX = "b".repeat(64);

function createFakePool() {
  const users = new Map<string, { id: string; is_active: boolean }>([
    ["builder-1", { id: "builder-1", is_active: true }],
    ["buyer-1", { id: "buyer-1", is_active: true }],
  ]);
  const wallets = new Map<string, string>([
    ["builder-1", "NXT-BUILDER-WALLET-001"],
    ["buyer-1", "NXT-BUYER-WALLET-001"],
  ]);
  const builds = new Map<string, any>([
    [BUILD_1, {
      id: BUILD_1, owner_id: "builder-1", profile: "core/1", program_digest: PROG_HEX,
      result_digest: RES_HEX, cycles: 42, public_block_id: "block-001", recorded_at: new Date("2026-12-04T00:00:00Z"),
    }],
    [BUILD_2, {
      id: BUILD_2, owner_id: "builder-1", profile: "core/1", program_digest: PROG_HEX,
      result_digest: RES_HEX, cycles: 19, public_block_id: null, recorded_at: new Date("2026-12-04T01:00:00Z"),
    }],
  ]);
  const apps = new Map<string, any>();
  const payments = new Map<string, any>(); // keyed by receipt_id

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
      if (q.startsWith("SELECT id, profile, program_digest, result_digest, cycles, public_block_id FROM wls_build_receipts")) {
        const b = builds.get(params[0]);
        const match = b && b.owner_id === params[1] ? [b] : [];
        return { rows: match, rowCount: match.length };
      }
      if (q.startsWith("SELECT id FROM wls_builder_apps WHERE build_id = $1")) {
        const found = [...apps.values()].filter((a) => a.build_id === params[0]);
        return { rows: found.map((a) => ({ id: a.id })), rowCount: found.length };
      }
      if (q.startsWith("INSERT INTO wls_builder_apps")) {
        const row = {
          id: params[0], owner_id: params[1], builder_wallet_address: params[2], build_id: params[3],
          profile: params[4], program_digest: params[5], result_digest: params[6], cycles: params[7],
          public_block_id: params[8], title: params[9], description: params[10], price_sats: params[11],
          status: "active", created_at: new Date("2026-12-04T02:00:00Z"),
        };
        apps.set(row.id, row);
        return { rows: [row], rowCount: 1 };
      }
      if (q.startsWith("UPDATE wls_builder_apps SET status = 'archived'")) {
        const a = apps.get(params[0]);
        if (!a || a.owner_id !== params[1]) return { rows: [], rowCount: 0 };
        a.status = "archived";
        return { rows: [{ id: a.id }], rowCount: 1 };
      }
      if (q.includes("FROM wls_builder_apps WHERE id = $1")) {
        const a = apps.get(params[0]);
        return { rows: a ? [a] : [], rowCount: a ? 1 : 0 };
      }
      if (q.includes("FROM wls_builder_app_payments WHERE receipt_id = $1")) {
        const p = payments.get(params[0]);
        return { rows: p ? [p] : [], rowCount: p ? 1 : 0 };
      }
      if (q.startsWith("INSERT INTO wls_builder_app_payments")) {
        const row = {
          id: params[0], app_id: params[1], receipt_id: params[2], payer_wallet_address: params[3],
          builder_wallet_address: params[4], amount_sats: params[5], kind: params[6],
          recorded_at: new Date("2026-12-04T03:00:00Z"),
        };
        payments.set(row.receipt_id, row);
        return { rows: [row], rowCount: 1 };
      }
      if (q.includes("FROM wls_builder_app_payments WHERE app_id = ANY($1::uuid[])")) {
        const ids = new Set(params[0] as string[]);
        const rows = [...payments.values()].filter((p) => ids.has(p.app_id));
        return { rows, rowCount: rows.length };
      }
      if (q.includes("FROM wls_builder_apps a") && q.includes("WHERE a.status = 'active'")) {
        const rows = [...apps.values()].filter((a) => a.status === "active").map((a) => {
          const ap = [...payments.values()].filter((p) => p.app_id === a.id);
          return {
            ...a,
            payments_count: String(ap.length),
            sats_earned: String(ap.reduce((s, p) => s + BigInt(p.amount_sats), 0n)),
          };
        });
        return { rows, rowCount: rows.length };
      }
      if (q.includes("AS active_apps")) {
        const activeApps = [...apps.values()].filter((a) => a.status === "active").length;
        const allPayments = [...payments.values()];
        const totalSats = allPayments.reduce((s, p) => s + BigInt(p.amount_sats), 0n);
        return {
          rows: [{ active_apps: String(activeApps), total_payments: String(allPayments.length), total_sats: totalSats.toString() }],
          rowCount: 1,
        };
      }
      if (q.includes("FROM wls_builder_apps a") && q.includes("WHERE a.owner_id = $1")) {
        const rows = [...apps.values()].filter((a) => a.owner_id === params[0]).map((a) => ({
          ...a, payments_count: "0", sats_earned: "0",
        }));
        return { rows, rowCount: rows.length };
      }
      if (q.includes("FROM wls_build_receipts b LEFT JOIN wls_builder_apps a")) {
        const listed = new Set([...apps.values()].map((a) => a.build_id));
        const rows = [...builds.values()].filter((b) => b.owner_id === params[0] && !listed.has(b.id));
        return { rows, rowCount: rows.length };
      }
      throw new Error(`Unhandled query in test fake: ${q}`);
    }) as any,
    release: () => {},
  };

  const pool = { connect: async () => client as PoolClient } as unknown as Pick<Pool, "connect">;
  return { pool, apps, payments };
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

describe("WLS Builder Apps (Phase 1)", () => {
  let pool: Pick<Pool, "connect">;

  beforeEach(() => {
    pool = createFakePool().pool;
  });

  it("validates publish and payment schemas strictly", () => {
    expect(publishBuilderAppSchema.safeParse({
      buildId: BUILD_1, title: "Spectral Hash Tool", description: "Computes verified WLS spectral checksums.", priceSats: 1500,
    }).success).toBe(true);
    expect(publishBuilderAppSchema.safeParse({
      buildId: "not-a-uuid", title: "Hi", description: "short", priceSats: -1,
    }).success).toBe(false);
    expect(recordBuilderAppPaymentSchema.safeParse({ receiptId: RECEIPT_1, kind: "purchase" }).success).toBe(true);
    expect(recordBuilderAppPaymentSchema.safeParse({ receiptId: "bad", kind: "purchase" }).success).toBe(false);
  });

  it("publishes verified builds, omits private ownerId publicly, and enforces ownership", async () => {
    const svc = new WlsBuilderAppsService(pool);
    const { app } = await svc.publish("builder-1", {
      buildId: BUILD_1,
      title: "Spectral Checksum App",
      description: "Runs verified core/1 spectral checksums in the WLS VM.",
      priceSats: 2500,
    });
    expect(app.builderWalletAddress).toBe("NXT-BUILDER-WALLET-001");
    expect((app as any).owner_id).toBeUndefined();
    expect((app as any).ownerId).toBeUndefined();

    // Duplicate listing of the same build is rejected.
    await expect(svc.publish("builder-1", {
      buildId: BUILD_1,
      title: "Duplicate Listing",
      description: "Attempting to list the same verified build twice.",
      priceSats: 1000,
    })).rejects.toMatchObject({ status: 409 });

    // Another user cannot list builder-1's build.
    await expect(svc.publish("buyer-1", {
      buildId: BUILD_2,
      title: "Stolen Build",
      description: "Attempting to list another user's verified build.",
      priceSats: 1000,
    })).rejects.toMatchObject({ status: 404 });

    // Another user cannot archive builder-1's app.
    await expect(svc.archive("buyer-1", app.id)).rejects.toMatchObject({ status: 404 });

    const pub = await svc.listPublic();
    expect(pub.apps).toHaveLength(1);
    expect(pub.stats.activeApps).toBe(1);
    expect((pub.apps[0] as any).owner_id).toBeUndefined();
  });

  it("verifies sats transfer receipts, allows idempotent retry, and blocks replay/underpayment/wrong-recipient", async () => {
    const finance = fakeFinance({
      [RECEIPT_1]: {
        receiptId: RECEIPT_1, operation: "transfer", asset: "SATS",
        from: "NXT-BUYER-WALLET-001", to: "NXT-BUILDER-WALLET-001",
        amountUnits: "2500", recordedAt: "2026-12-04T02:30:00Z",
      },
      [RECEIPT_2]: {
        receiptId: RECEIPT_2, operation: "transfer", asset: "SATS",
        from: "NXT-BUYER-WALLET-001", to: "NXT-BUILDER-WALLET-001",
        amountUnits: "500", recordedAt: "2026-12-04T02:35:00Z",
      },
    });
    const svc = new WlsBuilderAppsService(pool, finance);
    const { app: paidApp } = await svc.publish("builder-1", {
      buildId: BUILD_1,
      title: "Paid Spectral App",
      description: "A verified WLS program priced at 2,500 sats.",
      priceSats: 2500,
    });
    const { app: freeApp } = await svc.publish("builder-1", {
      buildId: BUILD_2,
      title: "Free Spectral App",
      description: "A free verified WLS program that welcomes sats tips.",
      priceSats: 0,
    });

    // Underpayment rejected for paid app.
    await expect(svc.recordPayment("buyer-1", paidApp.id, { receiptId: RECEIPT_2, kind: "purchase" }))
      .rejects.toMatchObject({ status: 400 });

    // Exact payment accepted.
    const first = await svc.recordPayment("buyer-1", paidApp.id, { receiptId: RECEIPT_1, kind: "purchase" });
    expect(first.alreadyRecorded).toBe(false);
    expect(first.payment.amountSats).toBe("2500");

    // Idempotent retry on same app succeeds cleanly.
    const retry = await svc.recordPayment("buyer-1", paidApp.id, { receiptId: RECEIPT_1, kind: "purchase" });
    expect(retry.alreadyRecorded).toBe(true);

    // Replaying RECEIPT_1 against a different app fails with 409!
    await expect(svc.recordPayment("buyer-1", freeApp.id, { receiptId: RECEIPT_1, kind: "tip" }))
      .rejects.toMatchObject({ status: 409 });

    // Tip on free app succeeds and updates public stats.
    const tip = await svc.recordPayment("buyer-1", freeApp.id, { receiptId: RECEIPT_2, kind: "purchase" });
    expect(tip.payment.kind).toBe("tip");

    const pub = await svc.listPublic();
    expect(pub.stats.totalPayments).toBe(2);
    expect(pub.stats.totalSatsEarned).toBe("3000");
  });

  it("enforces same-origin and authentication on write routes", async () => {
    const app = express();
    app.use(express.json());
    registerWlsBuilderAppsRoutes(
      app,
      async () => pool as Pool,
      (req, res, next) => {
        if (req.get("x-test-user")) { (req as any).user = { id: req.get("x-test-user") }; next(); }
        else res.status(401).json({ error: "Auth required" });
      },
    );
    const server: Server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const pubRes = await fetch(`${base}/api/wls-apps`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.headers.get("cache-control")).toBe("no-store");

      // Missing Origin rejected with 403.
      const crossRes = await fetch(`${base}/api/wls-apps`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-test-user": "builder-1" },
        body: JSON.stringify({ buildId: BUILD_1, title: "Test App", description: "A test verified WLS build.", priceSats: 0 }),
      });
      expect(crossRes.status).toBe(403);

      // Same-origin without auth rejected with 401.
      const unauthRes = await fetch(`${base}/api/wls-apps`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ buildId: BUILD_1, title: "Test App", description: "A test verified WLS build.", priceSats: 0 }),
      });
      expect(unauthRes.status).toBe(401);

      // Same-origin with auth succeeds!
      const okRes = await fetch(`${base}/api/wls-apps`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base, "x-test-user": "builder-1" },
        body: JSON.stringify({ buildId: BUILD_1, title: "Test App", description: "A test verified WLS build.", priceSats: 100 }),
      });
      expect(okRes.status).toBe(200);
      const body = await okRes.json();
      expect(body.app.priceSats).toBe("100");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
