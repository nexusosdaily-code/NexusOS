import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import pg from "pg";
import express from "express";
import ts from "typescript";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import * as orm from "drizzle-orm";
import * as schema from "@shared/schema";
import * as receiptLinksModule from "./wallet-receipt-links";

// Disposable PostgreSQL is the only database boundary. The two Wallet history
// handlers are extracted verbatim from routes.ts so the live JSONB extraction
// and self-joins in wallet-receipt-links.ts run against real rows.
const fixture = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", () => ({
  db: new Proxy({}, { get: (_t, key) => {
    const value = fixture.db[key]; return typeof value === "function" ? value.bind(fixture.db) : value;
  } }),
  pool: { connect: () => { throw new Error("pool unused"); }, query: () => { throw new Error("pool unused"); } },
}));
import { storage } from "./storage";

const PORT = 55483;
const ROUTES = ["/api/wallet", "/api/lightning/transactions"];
let pool: pg.Pool, server: Server, directory: string, origin: string, started = false;

const source = ts.createSourceFile("routes.ts", readFileSync("server/routes.ts", "utf8"), ts.ScriptTarget.Latest, true);
const handlers = new Map<string, string>();
(function walk(node: ts.Node) {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(source) === "app" && node.expression.name.text === "get" &&
      node.arguments.length && ts.isStringLiteral(node.arguments[0]) && ROUTES.includes(node.arguments[0].text)) {
    const fn = node.arguments.at(-1)!;
    if (ts.isArrowFunction(fn)) handlers.set(node.arguments[0].text, fn.getText(source));
  }
  ts.forEachChild(node, walk);
})(source);

const scope: Record<string, any> = {
  storage,
  fixtureImport: async (path: string) => {
    if (path === "./db" || path === "./db.js") return fixture;
    if (path.includes("shared/schema")) return schema;
    if (path === "drizzle-orm") return orm;
    if (path === "./wallet-receipt-links") return receiptLinksModule;
    throw new Error(`Unmocked dependency prohibited: ${path}`);
  },
};
function compile(code: string) {
  const js = ts.transpileModule(`const result=(${code.replaceAll("import(", "fixtureImport(")});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return new Function(...Object.keys(scope), `${js};return result;`)(...Object.values(scope));
}

const TABLES = [schema.users, schema.wallets, schema.lightningWallets, schema.lightningTransactions,
  schema.auditLogs, schema.transactions, schema.satsStakes, schema.wnusdPositions];

beforeAll(async () => {
  expect([...handlers.keys()].sort()).toEqual([...ROUTES].sort());
  directory = mkdtempSync(join(tmpdir(), "wnsp-receipt-links-pg-"));
  execFileSync("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(directory, "data"), "-l", join(directory, "postgres.log"),
    "-o", `-h '' -k ${directory} -p ${PORT} -c max_connections=20`, "-w", "start"], { stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: directory, port: PORT, user: userInfo().username, database: "postgres", password: "", max: 5 });
  fixture.db = drizzle(pool, { schema });

  // Columns, types and defaults come from the real schema.
  const dialect = new PgDialect();
  const literal = (v: any) => typeof v === "string" ? `'${v.replaceAll("'", "''")}'`
    : typeof v === "object" ? `'${JSON.stringify(v).replaceAll("'", "''")}'` : String(v);
  for (const table of TABLES) {
    const config = getTableConfig(table);
    const columns = config.columns.map(col => {
      let d = "";
      if (col.default !== undefined) {
        if (col.default instanceof orm.SQL) {
          const query = dialect.sqlToQuery(col.default);
          d = " DEFAULT " + query.sql.replace(/\$(\d+)/g, (_s, n) => literal(query.params[Number(n) - 1]));
        } else d = " DEFAULT " + literal(col.default);
      }
      return `"${col.name}" ${col.getSQLType()}${col.primary ? " PRIMARY KEY" : ""}${col.notNull ? " NOT NULL" : ""}${col.isUnique ? " UNIQUE" : ""}${d}`;
    });
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
  }
  await pool.query(`CREATE TABLE lightning_payment_queue(id serial PRIMARY KEY,user_id varchar(36),tx_id integer,
    invoice text,amount_sats bigint,status text DEFAULT 'queued',attempts integer DEFAULT 0,last_error text,
    paid_at timestamp,created_at timestamp DEFAULT now())`);

  const app = express();
  app.use(async (req: any, _res, next) => {
    const [user] = await fixture.db.select().from(schema.users).where(orm.eq(schema.users.id, req.get("x-user") ?? "a"));
    req.user = user; next();
  });
  for (const [path, code] of handlers) app.get(path, compile(code));
  server = createServer(app);
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as any).port}`;
  await seed();
}, 60_000);

afterAll(async () => {
  if (server) await new Promise<void>(done => server.close(() => done()));
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(directory, "data"), "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const ln: Record<string, number> = {};
const nxt: Record<string, string> = {};

async function audit(id: string, userId: string, action: string, resourceId: string | null, details: unknown, status = "success") {
  await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource,resource_id,details,status)
    VALUES($1,$2,$3,'fixture',$4,$5,$6)`, [id, userId, action, resourceId, JSON.stringify(details), status]);
}
async function lnRow(key: string, type: string, memo: string, userId = "a", status = "completed") {
  const { rows } = await pool.query(`INSERT INTO lightning_transactions(user_id,type,amount_sats,memo,status,created_at)
    VALUES($1,$2,1000,$3,$4,now() - ($5 || ' seconds')::interval) RETURNING id`,
    [userId, type, memo, status, String(Object.keys(ln).length)]);
  ln[key] = rows[0].id;
}
async function nxtRow(key: string, type: string, metadata: unknown) {
  const id = `nxt-${key}`;
  await pool.query(`INSERT INTO transactions(id,from_wallet_id,to_wallet_id,amount,type,status,metadata,created_at)
    VALUES($1,'wallet-a','wallet-b','1',$2,'completed',$3,now() - ($4 || ' seconds')::interval)`,
    [id, type, JSON.stringify(metadata), String(100 + Object.keys(nxt).length)]);
  nxt[key] = id;
}

async function seed() {
  for (const id of ["a", "b"]) {
    await pool.query(`INSERT INTO users(id,username,password_hash) VALUES($1,$2,'synthetic-only')`, [id, id]);
    await pool.query(`INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$2,$3,'1000')`, [`wallet-${id}`, id, `NXT-FIXTURE-${id.toUpperCase()}`]);
    await pool.query(`INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,5000)`, [id]);
  }

  // Internal workflow: posted -> committed inclusion receipt (JSON number block).
  await audit("post-ln", "a", "internal_finance_posted_v1", "req-ln", { receiptId: "rcpt-internal-ln" });
  await audit("rcpt-internal-ln", "a", "monetary_internal_receipt_v3", null, { blockNumber: 42 });
  await lnRow("internalCommitted", "internal_transfer_out", "Internal financial request a/req-ln");
  // Internal workflow posted but inclusion not committed (failed status) -> null.
  await audit("post-unsettled", "a", "internal_finance_posted_v1", "req-unsettled", { receiptId: "rcpt-unsettled" });
  await audit("rcpt-unsettled", "a", "monetary_internal_receipt_v3", null, { blockNumber: 43 }, "failed");
  await lnRow("internalUnsettled", "internal_transfer_out", "Internal financial request a/req-unsettled");
  // Internal workflow posted with no inclusion row at all -> null.
  await audit("post-missing", "a", "internal_finance_posted_v1", "req-missing", { receiptId: "rcpt-never-written" });
  await lnRow("internalMissing", "internal_transfer_in", "Internal financial request a/req-missing");

  // Verified staking: public adapter receipt keyed by resource_id (string block).
  await audit("pub-stake-1", "a", "monetary_public_adapter_v2", "stake-src-1", { blockNumber: "77" });
  await lnRow("stakingPublic", "verified_stake", "stake-src-1");
  // Verified staking: private staking receipt fallback keyed by id.
  await audit("stk-private-2", "a", "monetary_staking_receipt_v2", null, { blockNumber: 88 });
  await lnRow("stakingPrivate", "verified_unstake", "stk-private-2");
  // Verified staking with no committed receipt -> null.
  await lnRow("stakingUnsettled", "verified_stake", "stake-src-pending");

  // Verified Lightning: intent -> receipt.
  await lnRow("verifiedLightning", "withdrawal", "Verified Lightning: synthetic");
  await audit("vl-intent-1", "a", "verified_lightning_intent_v1", String(ln.verifiedLightning), { receiptId: "vl-receipt-1" });
  await audit("vl-receipt-1", "a", "verified_lightning_receipt_v1", null, { blockNumber: 99 });
  // Verified Lightning withdrawal whose only intent belongs to another user -> null.
  await lnRow("verifiedForeign", "withdrawal", "Verified Lightning: foreign intent");
  await audit("vl-intent-b", "b", "verified_lightning_intent_v1", String(ln.verifiedForeign), { receiptId: "vl-receipt-b" });
  await audit("vl-receipt-b", "b", "verified_lightning_receipt_v1", null, { blockNumber: 100 });

  // Legacy pre-workflow rows, including ones whose memo mimics a workflow memo.
  await lnRow("legacyDeposit", "deposit", "");
  await lnRow("legacyWithdrawal", "withdrawal", "Internal financial request a/req-ln");
  await lnRow("legacyStake", "stake", "stake-src-1");

  // NXT ledger rows.
  await audit("post-nxt", "a", "internal_finance_posted_v1", "req-nxt", { receiptId: "rcpt-internal-nxt" });
  await audit("rcpt-internal-nxt", "a", "monetary_internal_receipt_v3", null, { blockNumber: 15 });
  await nxtRow("internalCommitted", "internal_transfer", { monetaryOwner: "a", requestId: "req-nxt" });
  await nxtRow("internalUnsettled", "internal_transfer", { monetaryOwner: "a", requestId: "req-unsettled" });
  await nxtRow("stakingReward", "staking_reward_release", { stakingReceiptId: "stake-src-1" });
  await nxtRow("stakingUnsettled", "staking_reward_reserve", { stakingReceiptId: "stake-src-pending" });
  await nxtRow("legacyTransfer", "transfer", { monetaryOwner: "a", requestId: "req-nxt", stakingReceiptId: "stake-src-1" });
  await nxtRow("legacyNoMeta", "send", null);
}

const EXPECTED_LN: Record<string, [string | null, number | null]> = {
  internalCommitted: ["rcpt-internal-ln", 42],
  internalUnsettled: [null, null],
  internalMissing: [null, null],
  stakingPublic: ["pub-stake-1", 77],
  stakingPrivate: ["stk-private-2", 88],
  stakingUnsettled: [null, null],
  verifiedLightning: ["vl-receipt-1", 99],
  verifiedForeign: [null, null],
  legacyDeposit: [null, null],
  legacyWithdrawal: [null, null],
  legacyStake: [null, null],
};
const EXPECTED_NXT: Record<string, [string | null, number | null]> = {
  internalCommitted: ["rcpt-internal-nxt", 15],
  internalUnsettled: [null, null],
  stakingReward: ["pub-stake-1", 77],
  stakingUnsettled: [null, null],
  legacyTransfer: [null, null],
  legacyNoMeta: [null, null],
};

// xmin changes on any UPDATE (even a no-op one), so it catches hidden writes.
async function snapshot() {
  const state: Record<string, unknown> = {};
  for (const table of [...TABLES.map(t => getTableConfig(t).name), "lightning_payment_queue"]) {
    state[table] = (await pool.query(`SELECT xmin::text AS __xmin, t.* FROM "${table}" t ORDER BY 2`)).rows;
  }
  return JSON.stringify(state);
}
async function get(path: string, user = "a") {
  const r = await fetch(origin + path, { headers: { "x-user": user } });
  const body = await r.json();
  expect(r.status, JSON.stringify(body)).toBe(200);
  return body;
}

describe("Wallet history receipt links against disposable PostgreSQL", () => {
  it("GET /api/wallet returns exact receiptId and blockNumber per row", async () => {
    const body = await get("/api/wallet");
    const byId = new Map<string, any>(body.recentTransactions.map((t: any) => [t.id, t]));
    for (const [key, [receiptId, blockNumber]] of Object.entries(EXPECTED_LN)) {
      const row = byId.get(`ln-${ln[key]}`);
      expect(row, key).toBeDefined();
      expect({ key, receiptId: row.receiptId, blockNumber: row.blockNumber }).toEqual({ key, receiptId, blockNumber });
    }
    for (const [key, [receiptId, blockNumber]] of Object.entries(EXPECTED_NXT)) {
      const row = byId.get(`nxt-${nxt[key]}`);
      expect(row, key).toBeDefined();
      expect({ key, receiptId: row.receiptId, blockNumber: row.blockNumber }).toEqual({ key, receiptId, blockNumber });
    }
    expect(body.recentTransactions).toHaveLength(Object.keys(EXPECTED_LN).length + Object.keys(EXPECTED_NXT).length);
  });

  it("GET /api/lightning/transactions returns exact receiptId and blockNumber per row", async () => {
    const body = await get("/api/lightning/transactions");
    const byId = new Map<number, any>(body.transactions.map((t: any) => [t.id, t]));
    for (const [key, [receiptId, blockNumber]] of Object.entries(EXPECTED_LN)) {
      const row = byId.get(ln[key]);
      expect(row, key).toBeDefined();
      expect({ key, receiptId: row.receiptId, blockNumber: row.blockNumber }).toEqual({ key, receiptId, blockNumber });
    }
    expect(body.transactions).toHaveLength(Object.keys(EXPECTED_LN).length);
  });

  it("another user's history never borrows this user's receipts", async () => {
    const wallet = await get("/api/wallet", "b");
    const lightning = await get("/api/lightning/transactions", "b");
    expect(lightning.transactions).toEqual([]);
    // User b only sees the NXT rows addressed to wallet-b; legacy rows stay unlinked and
    // workflow rows resolve to the same committed receipts, never fabricated ones.
    for (const t of wallet.recentTransactions) {
      const key = Object.keys(nxt).find(k => `nxt-${nxt[k]}` === t.id)!;
      expect([t.receiptId, t.blockNumber]).toEqual(EXPECTED_NXT[key]);
    }
  });

  it("history reads modify no database rows", async () => {
    const before = await snapshot();
    for (let i = 0; i < 3; i++) {
      await Promise.all([get("/api/wallet"), get("/api/lightning/transactions"), get("/api/wallet", "b")]);
    }
    expect(await snapshot()).toBe(before);
  });
});
