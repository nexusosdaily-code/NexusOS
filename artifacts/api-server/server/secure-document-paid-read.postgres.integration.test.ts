import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import ts from "typescript";
import { drizzle } from "drizzle-orm/node-postgres";

// The application DB module is replaced by a disposable socket-only cluster,
// so neither the routes nor the finance workflow can reach DATABASE_URL.
const state = vi.hoisted(() => ({ pool: null as any, db: null as any }));
vi.mock("./db", () => ({ get pool() { return state.pool; }, get db() { return state.db; } }));

import { createInternalFinance, ensurePublicReserve } from "./internal-finance";
import { monetaryRequestBoundary } from "./monetary-policy";
import { documentReadSats, paidReadReference, withPaidRead } from "./service-fees";
import { getBand, hasAuthority } from "./physics";
import { PUBLIC_RESERVE_ADDRESS, paidReadSplit } from "@shared/internal-finance";

// Paid secure-document reads, exercised through the ACTUAL read-quote, read and
// download handlers from routes.ts (sliced from source, not re-implemented).
// Only identity, the document store and object storage are stubbed.
const source = readFileSync("server/routes.ts", "utf8");
const start = source.indexOf("  // Band authority for a document: derived");
const end = source.indexOf('  app.delete("/api/secure-documents/:docId"', start);
if (start < 0 || end <= start) throw new Error("Missing actual secure-document read routes");
const routeSource = source.slice(start, end);

const creator = "00000000-0000-4000-8000-0000000000c1";
const readerA = "00000000-0000-4000-8000-0000000000a1";
const readerB = "00000000-0000-4000-8000-0000000000b1";
const reserveUser = "00000000-0000-4000-8000-0000005e5e7e";
// 780 nm is GUEST band, so band authority never decides these cases.
const docs = new Map<string, any>([
  ["doc-1", { id: "doc-1", userId: creator, objectPath: "/objects/doc-1", originalName: "one.txt", size: 11, wavelength: "780" }],
  ["doc-2", { id: "doc-2", userId: creator, objectPath: "/objects/doc-2", originalName: "two.txt", size: 11, wavelength: "780" }],
  ["doc-missing", { id: "doc-missing", userId: creator, objectPath: "/objects/gone", originalName: "gone.txt", size: 1, wavelength: "780" }],
  ["doc-quotes", { id: "doc-quotes", userId: creator, objectPath: "/objects/doc-quotes", originalName: 'report "Q1"; final.pdf', size: 11, wavelength: "780" }],
  ["doc-unicode", { id: "doc-unicode", userId: creator, objectPath: "/objects/doc-unicode", originalName: "résumé-日本語.pdf", size: 11, wavelength: "780" }],
  ["doc-crlf", { id: "doc-crlf", userId: creator, objectPath: "/objects/doc-crlf", originalName: "evil.txt\r\nX-Injected: yes", size: 11, wavelength: "780" }],
  ["doc-controls", { id: "doc-controls", userId: creator, objectPath: "/objects/doc-controls", originalName: "\r\n\x00", size: 11, wavelength: "780" }],
]);
const files = new Map([
  ["/objects/doc-1", "DOC-ONE-BODY"],
  ["/objects/doc-2", "DOC-TWO-BODY"],
  ["/objects/doc-quotes", "DOC-QUOTES-BODY"],
  ["/objects/doc-unicode", "DOC-UNICODE-BODY"],
  ["/objects/doc-crlf", "DOC-CRLF-BODY"],
  ["/objects/doc-controls", "DOC-CONTROLS-BODY"],
]);
const downloads: string[] = [];

const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
let dir: string, started = false, pool: pg.Pool, server: Server, origin: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "paid-read-route-"));
  execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "pg.log"),
    "-o", `-h '' -k ${dir} -p 55497 -c max_connections=12`, "-w", "start"], { env, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: dir, port: 55497, user: userInfo().username, database: "postgres", password: "", max: 8 });
  state.pool = pool; state.db = drizzle(pool);
  await pool.query(`
    CREATE TABLE users(id text PRIMARY KEY,username text UNIQUE,password_hash text,role text,is_active boolean,withdrawals_blocked boolean DEFAULT false);
    CREATE TABLE wallets(id text PRIMARY KEY,user_id text,address text UNIQUE,balance numeric(30,8),locked_balance numeric(30,8) DEFAULT 0,updated_at timestamp DEFAULT now());
    CREATE TABLE lightning_wallets(id serial PRIMARY KEY,user_id text UNIQUE,sats_balance bigint,updated_at timestamp DEFAULT now());
    CREATE TABLE sats_stakes(id serial PRIMARY KEY,user_id text,amount_sats bigint,lock_days integer,nxt_yield numeric(30,8),status text,staked_at timestamp,matures_at timestamp,claimed_at timestamp);
    CREATE TABLE wnusd_positions(id text PRIMARY KEY,user_id text,stake_id integer,collateral_sats bigint,nxt_fee_sent numeric(30,8),wnusd_minted numeric(30,8),status text,col_ratio_pct numeric,btc_usd_at_mint numeric,updated_at timestamp DEFAULT now());
    CREATE TABLE wnusd_transactions(id text PRIMARY KEY,user_id text,position_id text,type text,sats_delta bigint,wnusd_delta numeric(30,8),nxt_fee numeric,col_ratio_pct numeric,btc_usd_at_time numeric);
    CREATE TABLE transactions(id text PRIMARY KEY,from_wallet_id text,to_wallet_id text,amount numeric(30,8),fee numeric,type text,status text,confirmed_at timestamp,metadata jsonb);
    CREATE TABLE lightning_transactions(id serial PRIMARY KEY,user_id text,type text,amount_sats bigint,status text,memo text,completed_at timestamp,created_at timestamp DEFAULT now());
    CREATE TABLE orbital_treasury(id text PRIMARY KEY,source_record_id text,source_label text,source_wavelength_nm numeric,source_frequency_hz numeric,source_psi_channel text,source_band text,ordinal_nxt_units bigint,operation_type text,deposited_by text,memo text,deposited_at timestamp DEFAULT now());
    CREATE TABLE audit_logs(id text PRIMARY KEY,user_id text,action text,resource text,resource_id text,details jsonb,status text,created_at timestamp DEFAULT now());
    CREATE TABLE blockchain_blocks(id text PRIMARY KEY,block_number integer UNIQUE,content text,wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,tx_count integer,transactions jsonb);`);

  const app = express();
  app.use(express.json());
  app.use(monetaryRequestBoundary);
  // Simulated identity only; the routes' own authorization remains intact.
  const authenticate = (req: any, res: any, next: any) => {
    const id = req.get("X-Fixture-User");
    if (![creator, readerA, readerB].includes(id)) return res.sendStatus(401);
    req.user = { id, username: id, role: "user", spectralWdm: 200 };
    next();
  };
  const storage = {
    getSecureDocument: async (id: string) => docs.get(id),
    getWallet: async (userId: string) => (await pool.query("SELECT * FROM wallets WHERE user_id=$1", [userId])).rows[0],
  };
  class ObjectNotFoundError extends Error { constructor() { super("Object not found"); this.name = "ObjectNotFoundError"; } }
  class ObjectStorageService {
    async getObjectEntityFile(path: string) { if (!files.has(path)) throw new ObjectNotFoundError(); return { path }; }
    async downloadObject(file: { path: string }, res: any) { downloads.push(file.path); res.status(200).end(files.get(file.path)); }
  }
  const mockRequire = (name: string) => {
    if (name === "./db") return { pool };
    if (name === "./objectStorage") return { ObjectStorageService, ObjectNotFoundError };
    throw new Error(`Unexpected import forbidden: ${name}`);
  };
  const js = ts.transpileModule(routeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const deps: Record<string, unknown> = {
    require: mockRequire, app, authenticate, storage, getBand, hasAuthority, documentReadSats, paidReadSplit,
    PUBLIC_RESERVE_ADDRESS, paidReadReference, withPaidRead, createInternalFinance, logAction: async () => {},
  };
  new Function(...Object.keys(deps), js)(...Object.values(deps));
  server = createServer(app);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}, 60_000);

afterAll(async () => {
  vi.restoreAllMocks();
  if (server) { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { env, stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  downloads.length = 0;
  await pool.query(`TRUNCATE users,wallets,lightning_wallets,sats_stakes,wnusd_positions,wnusd_transactions,
    transactions,lightning_transactions,audit_logs,blockchain_blocks,orbital_treasury RESTART IDENTITY`);
  for (const [id, name, address] of [[creator, "synthetic-creator", "NXT-CREATOR"],
    [readerA, "synthetic-reader-a", "NXT-READER-A"], [readerB, "synthetic-reader-b", "NXT-READER-B"]]) {
    await pool.query("INSERT INTO users(id,username,role,is_active) VALUES($1,$2,'user',true)", [id, name]);
    await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,$2,0)", [id, address]);
    await pool.query("INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,$2)", [id, id === creator ? 0 : 1_000_000]);
  }
  await ensurePublicReserve(pool);
});

const get = (path: string, user: string) => fetch(origin + path, { headers: { "X-Fixture-User": user } });
const download = (docId: string, user: string, receipt?: string) =>
  get(`/api/secure-documents/${docId}/download${receipt === undefined ? "" : `?receipt=${encodeURIComponent(receipt)}`}`, user);
const sats = async (user: string) =>
  BigInt((await pool.query("SELECT sats_balance::text s FROM lightning_wallets WHERE user_id=$1", [user])).rows[0]?.s ?? "0");
const blocks = async () => (await pool.query("SELECT count(*)::int n FROM blockchain_blocks")).rows[0].n as number;

async function payRead(docId: string, user: string) {
  const quote = await (await get(`/api/secure-documents/${docId}/read-quote`, user)).json();
  expect(quote).toMatchObject({ owner: false, payTo: "NXT-CREATOR" });
  const res = await fetch(`${origin}/api/secure-documents/${docId}/read`, { method: "POST",
    headers: { "X-Fixture-User": user, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ expectedSats: quote.amountSats }) });
  const body = await res.json();
  expect(res.status, JSON.stringify(body)).toBe(200);
  expect(body.downloadUrl).toBe(`/api/secure-documents/${docId}/download?receipt=${body.receipt.receiptId}`);
  return { receiptId: body.receipt.receiptId as string, amountSats: BigInt(quote.amountSats) };
}
async function expectPaymentRequired(res: Response) {
  expect(res.status).toBe(402);
  expect(await res.json()).toMatchObject({ code: "PAID_READ_REQUIRED" });
}

describe("secure-document download gate", () => {
  it("lets the owner download free, with or without a receipt and without charging", async () => {
    const quote = await (await get("/api/secure-documents/doc-1/read-quote", creator)).json();
    expect(quote).toMatchObject({ owner: true, amountSats: "0" });
    const res = await download("doc-1", creator);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("DOC-ONE-BODY");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="one.txt"; filename*=UTF-8\'\'one.txt');
    expect(await blocks()).toBe(0);
  });

  it("safely encodes quotes, semicolons, non-ASCII and CR/LF document names in Content-Disposition", async () => {
    const quotesRes = await download("doc-quotes", creator);
    expect(quotesRes.status).toBe(200);
    expect(await quotesRes.text()).toBe("DOC-QUOTES-BODY");
    const quotesHeader = quotesRes.headers.get("content-disposition")!;
    expect(quotesHeader).toBe('attachment; filename="report _Q1__ final.pdf"; filename*=UTF-8\'\'report%20%22Q1%22%3B%20final.pdf');
    expect(decodeURIComponent(quotesHeader.split("filename*=UTF-8''")[1])).toBe('report "Q1"; final.pdf');

    const unicodeRes = await download("doc-unicode", creator);
    expect(unicodeRes.status).toBe(200);
    expect(await unicodeRes.text()).toBe("DOC-UNICODE-BODY");
    const unicodeHeader = unicodeRes.headers.get("content-disposition")!;
    const fallbackMatch = unicodeHeader.match(/^attachment; filename="([^"]+)"; filename\*=UTF-8''(.+)$/);
    expect(fallbackMatch).not.toBeNull();
    expect(fallbackMatch![1]).toMatch(/^[\x20-\x7e]+$/);
    expect(decodeURIComponent(fallbackMatch![2])).toBe("résumé-日本語.pdf");

    const crlfRes = await download("doc-crlf", creator);
    expect(crlfRes.status).toBe(200);
    expect(await crlfRes.text()).toBe("DOC-CRLF-BODY");
    expect(crlfRes.headers.get("x-injected")).toBeNull();
    const crlfHeader = crlfRes.headers.get("content-disposition")!;
    expect(crlfHeader).not.toMatch(/[\r\n]/);
    expect(crlfHeader).toBe('attachment; filename="evil.txt X-Injected: yes"; filename*=UTF-8\'\'evil.txt%20X-Injected%3A%20yes');

    const controlsRes = await download("doc-controls", creator);
    expect(controlsRes.status).toBe(200);
    expect(await controlsRes.text()).toBe("DOC-CONTROLS-BODY");
    expect(controlsRes.headers.get("content-disposition")).toBe('attachment; filename="document"; filename*=UTF-8\'\'document');
  });

  it("refuses a non-owner with no receipt or a malformed or unknown receipt", async () => {
    await expectPaymentRequired(await download("doc-1", readerA));
    await expectPaymentRequired(await download("doc-1", readerA, ""));
    await expectPaymentRequired(await download("doc-1", readerA, "not-a-receipt"));
    await expectPaymentRequired(await download("doc-1", readerA, randomUUID()));
    expect(downloads).toEqual([]);
  });

  it("streams the file for the payer's own valid receipt", async () => {
    const before = await sats(readerA);
    const { receiptId, amountSats } = await payRead("doc-1", readerA);
    expect(await sats(readerA)).toBe(before - amountSats);
    const res = await download("doc-1", readerA, receiptId);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("DOC-ONE-BODY");
    expect(downloads).toEqual(["/objects/doc-1"]);
  });

  it("refuses another reader's receipt for the same document", async () => {
    const { receiptId } = await payRead("doc-1", readerB);
    expect((await download("doc-1", readerB, receiptId)).status).toBe(200);
    downloads.length = 0;
    const balance = await sats(readerA);
    await expectPaymentRequired(await download("doc-1", readerA, receiptId));
    expect(downloads).toEqual([]);
    expect(await sats(readerA)).toBe(balance);
  });

  it("refuses the payer's receipt for a different document", async () => {
    const { receiptId } = await payRead("doc-2", readerA);
    await expectPaymentRequired(await download("doc-1", readerA, receiptId));
    expect(downloads).toEqual([]);
    expect((await download("doc-2", readerA, receiptId)).status).toBe(200);
  });

  it("refuses a receipt older than 24 hours", async () => {
    const { receiptId } = await payRead("doc-1", readerA);
    const realNow = Date.now;
    const recordedAt = realNow();
    vi.spyOn(Date, "now").mockImplementation(() => recordedAt + 24 * 60 * 60 * 1000 - 60_000);
    expect((await download("doc-1", readerA, receiptId)).status).toBe(200);
    downloads.length = 0;
    vi.spyOn(Date, "now").mockImplementation(() => recordedAt + 24 * 60 * 60 * 1000 + 60_000);
    await expectPaymentRequired(await download("doc-1", readerA, receiptId));
    expect(downloads).toEqual([]);
  });
});

describe("paid read posting", () => {
  it("charges nothing when the document file is missing", async () => {
    const quote = await (await get("/api/secure-documents/doc-missing/read-quote", readerA)).json();
    const before = [await sats(readerA), await sats(creator), await sats(reserveUser)];
    const res = await fetch(`${origin}/api/secure-documents/doc-missing/read`, { method: "POST",
      headers: { "X-Fixture-User": readerA, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ expectedSats: quote.amountSats }) });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ outcome: "not_posted" });
    expect([await sats(readerA), await sats(creator), await sats(reserveUser)]).toEqual(before);
    expect(await blocks()).toBe(0);
    expect((await pool.query("SELECT count(*)::int n FROM lightning_transactions")).rows[0].n).toBe(0);
  });
});
