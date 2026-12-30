import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { createPublicKey, generateKeyPairSync, randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import { createServer } from "node:http";
import { createInternalFinance, registerInternalFinance, ensurePublicReserve, serviceFeeReference, nxtFeeToSats } from "./internal-finance";
import { monetaryRequestBoundary } from "./monetary-policy";
import { portableKeyId, sealPortableProof } from "./wls-portable-issuer";
import { verifyFinanceEvidence, PUBLIC_RESERVE_ADDRESS, paidReadSplit } from "@shared/internal-finance";
import { verifyPortableProof, type PortablePins } from "@shared/wls-portable-proof";
import { checkFinanceBlockLink } from "@shared/wls-finance-link";

// Service fees post payer -> public reserve through the internal finance
// workflow, atomically with the paid action, and produce the same Explorer
// block, .wlsproof and block link as every other financial record.
const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
let dir: string, started = false, pool: pg.Pool, service: ReturnType<typeof createInternalFinance>;
const owner = "00000000-0000-4000-8000-0000000000f1", reserveUser = "00000000-0000-4000-8000-0000005e5e7e";
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "service-fee-test-"));
  execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "pg.log"),
    "-o", `-h '' -k ${dir} -p 55491 -c max_connections=12`, "-w", "start"], { env, stdio: "pipe" });
  started = true;
  pool = new pg.Pool({ host: dir, port: 55491, user: userInfo().username, database: "postgres", password: "", max: 8 });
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
    CREATE TABLE blockchain_blocks(id text PRIMARY KEY,block_number integer UNIQUE,content text,wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,tx_count integer,transactions jsonb);
    CREATE TABLE paid_actions(id serial PRIMARY KEY,label text);`);
  service = createInternalFinance(pool);
}, 60000);
afterAll(async () => {
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { env, stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await pool.query(`TRUNCATE users,wallets,lightning_wallets,sats_stakes,wnusd_positions,wnusd_transactions,
    transactions,lightning_transactions,audit_logs,blockchain_blocks,orbital_treasury,paid_actions RESTART IDENTITY`);
  await pool.query(`INSERT INTO users(id,username,role,is_active) VALUES($1,'synthetic-payer','user',true)`, [owner]);
  await ensurePublicReserve(pool);
  await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,'NXT-PAYER',0)", [owner]);
  await pool.query("INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,10000)", [owner]);
});
const sats = async (user: string) => BigInt((await pool.query("SELECT sats_balance::text s FROM lightning_wallets WHERE user_id=$1", [user])).rows[0].s);
const actions = async () => (await pool.query("SELECT count(*)::int n FROM paid_actions")).rows[0].n as number;
const charge = (amount: bigint, opts: { expected?: unknown; requestId?: string; fail?: boolean } = {}) =>
  service.chargeServiceFee(owner, { service: "api_key", amountSats: amount, expectedSats: opts.expected ?? amount.toString(),
    requestId: opts.requestId ?? randomUUID(), reference: serviceFeeReference({ name: "fixture" }) }, async () => {
    // The paid action runs on the fee's own transaction connection.
    const { walletScope } = await import("./wallet-transaction-context");
    const scope = walletScope.getStore();
    if (!scope?.active) throw new Error("action ran outside the fee transaction");
    const { sql } = await import("drizzle-orm");
    await scope.db.execute(sql`INSERT INTO paid_actions(label) VALUES('fixture')`);
    if (opts.fail) throw new Error("paid action failed");
    return "delivered";
  });

describe("service fees through the internal finance workflow", () => {
  it("expresses existing NXT fees in whole sats, rounding up", () => {
    expect(nxtFeeToSats("5")).toBe(5000n);
    expect(nxtFeeToSats("0.0000001")).toBe(1n);
    expect(nxtFeeToSats("0.001")).toBe(1n);
    expect(() => nxtFeeToSats("0")).toThrow();
  });
  it("posts payer -> public reserve with the action, a verifiable Explorer block and ledger rows", async () => {
    const out = await charge(5000n);
    if (out.replayed) throw new Error("unexpected replay");
    expect(out.result).toBe("delivered");
    expect(await actions()).toBe(1);
    expect(await sats(owner)).toBe(5000n);
    expect(await sats(reserveUser)).toBe(5000n);
    const checked = await verifyFinanceEvidence(out.fee.evidence);
    expect(checked.record).toMatchObject({ operation: "fee", asset: "SATS", amountUnits: "5000", feeUnits: "5000",
      from: "NXT-PAYER", to: PUBLIC_RESERVE_ADDRESS, terms: { serviceFee: { service: "api_key" } } });
    expect(out.fee).toMatchObject({ amountSats: "5000", payTo: PUBLIC_RESERVE_ADDRESS, blockNumber: out.fee.evidence.block.blockNumber });
    const ledger = (await pool.query("SELECT type,amount_sats::text a FROM lightning_transactions ORDER BY id")).rows;
    expect(ledger).toEqual([{ type: "internal_fee_v1", a: "-5000" }, { type: "internal_fee_v1", a: "5000" }]);
    const pub = await service.publicRecords();
    expect(pub.records.map(r => r.record.receiptId)).toEqual([out.fee.receiptId]);
    expect(JSON.stringify(pub)).not.toContain(owner);
    // The record exposes only a commitment to the paid action, not its fields.
    expect(JSON.stringify(out.fee.evidence.record)).not.toContain("fixture");
  });
  it("replays a request ID without charging or running the action twice", async () => {
    const requestId = randomUUID();
    const first = await charge(5000n, { requestId });
    const second = await charge(5000n, { requestId });
    expect(second.replayed).toBe(true);
    expect(second.fee.receiptId).toBe(first.fee.receiptId);
    expect(await actions()).toBe(1);
    expect(await sats(owner)).toBe(5000n);
  });
  it("recovers a completed request even after the current fee changes", async () => {
    const requestId = randomUUID();
    const first = await charge(5000n, { requestId });
    // Same stored body (expected 5000) retried after the fee became 6000.
    const second = await charge(6000n, { requestId, expected: "5000" });
    expect(second.replayed).toBe(true);
    expect(second.fee.receiptId).toBe(first.fee.receiptId);
    expect(await actions()).toBe(1);
    expect(await sats(owner)).toBe(5000n);
  });
  it("charges nothing when the confirmed amount differs, the request ID is missing or the payer cannot cover it", async () => {
    await expect(charge(5000n, { expected: "4999" })).rejects.toMatchObject({ status: 409, quote: { amountSats: "5000" } });
    await expect(charge(5000n, { requestId: "short" })).rejects.toMatchObject({ status: 400 });
    await expect(charge(10001n)).rejects.toThrow(/Insufficient/);
    expect(await sats(owner)).toBe(10000n);
    expect(await actions()).toBe(0);
    expect((await pool.query("SELECT count(*)::int n FROM blockchain_blocks")).rows[0].n).toBe(0);
  });
  it("rolls back the fee, the block and the action together when the action fails", async () => {
    await expect(charge(5000n, { fail: true })).rejects.toThrow("paid action failed");
    expect(await sats(owner)).toBe(10000n);
    expect(await sats(reserveUser)).toBe(0n);
    expect(await actions()).toBe(0);
    expect((await pool.query("SELECT count(*)::int n FROM blockchain_blocks")).rows[0].n).toBe(0);
    expect((await pool.query("SELECT count(*)::int n FROM lightning_transactions")).rows[0].n).toBe(0);
  });
  it("refuses fee intents through the general quote endpoint", async () => {
    await expect(service.quote(owner, { intent: { operation: "fee", service: "api_key", amountUnits: "1",
      reference: "a".repeat(64) }, confirmPublic: true })).rejects.toMatchObject({ status: 400 });
  });
  it("exports a .wlsproof and block link that match in the verifier", async () => {
    const out = await charge(5000n);
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
    const keyId = portableKeyId(spki);
    const pin = { spki, kind: "pilot" as const, notBefore: "2026-01-01T00:00:00.000Z" };
    const pins: PortablePins = { [keyId]: pin };
    const app = express();
    app.use(express.json()); app.use(monetaryRequestBoundary);
    registerInternalFinance(app, async () => pool, (req, res, next) => {
      if (req.get("X-Synthetic-Actor") !== owner) { res.sendStatus(401); return; }
      req.user = { id: owner } as any; next();
    }, () => ({ keyId, pin, seal: p => sealPortableProof(p, privateKey) }) as any);
    const server = createServer(app);
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const get = (kind: string) => fetch(`${base}/api/internal-finance/receipts/${out.fee.receiptId}/${kind}`,
      { headers: { "X-Synthetic-Actor": owner, "X-Monetary-Owner": owner } });
    try {
      const proofRes = await get("portable-proof"), linkRes = await get("block-link");
      expect([proofRes.status, linkRes.status]).toEqual([200, 200]);
      const { proof } = await proofRes.json(), { link } = await linkRes.json();
      const view = await verifyPortableProof(proof, pins, Date.now());
      expect(view).toMatchObject({ kind: "finance", authenticity: "verified" });
      const match = await checkFinanceBlockLink(link, view.financeClaim!, view.financeRecord);
      expect(match).toMatchObject({ number: out.fee.blockNumber, hash: out.fee.evidence.block.hash });
      expect(match.record).toMatchObject({ operation: "fee", amountUnits: "5000" });
    } finally { await new Promise<void>(r => server.close(() => r())); }
  });
});

// Paid secure-document reads: reader -> creator 90% / public reserve 10%
// (founder-approved split), charged atomically with the access it grants.
describe("paid reads through the internal finance workflow", () => {
  const creator = "00000000-0000-4000-8000-0000000000c1";
  const reference = serviceFeeReference({ service: "document_read", action: { docId: "doc-1" } });
  beforeEach(async () => {
    await pool.query(`INSERT INTO users(id,username,role,is_active) VALUES($1,'synthetic-creator','user',true)`, [creator]);
    await pool.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,'NXT-CREATOR',0)", [creator]);
  });
  const read = (amount: bigint, opts: { expected?: unknown; requestId?: string; seller?: string; fail?: boolean } = {}) =>
    service.chargePaidRead(owner, { service: "document_read", amountSats: amount, seller: opts.seller ?? "NXT-CREATOR",
      expectedSats: opts.expected ?? amount.toString(), requestId: opts.requestId ?? randomUUID(), reference }, async () => {
      const { walletScope } = await import("./wallet-transaction-context");
      const scope = walletScope.getStore();
      if (!scope?.active) throw new Error("action ran outside the paid-read transaction");
      const { sql } = await import("drizzle-orm");
      await scope.db.execute(sql`INSERT INTO paid_actions(label) VALUES('read')`);
      if (opts.fail) throw new Error("access grant failed");
      return "granted";
    });

  it("splits exactly, never giving the creator more than 90%", () => {
    expect(paidReadSplit(1000n)).toEqual({ seller: 900n, reserve: 100n });
    expect(paidReadSplit(901n)).toEqual({ seller: 810n, reserve: 91n });
    expect(paidReadSplit(2n)).toEqual({ seller: 1n, reserve: 1n });
    expect(() => paidReadSplit(1n)).toThrow();
  });
  it("posts reader -> creator and public reserve with one verifiable public record", async () => {
    const out = await read(901n);
    if (out.replayed) throw new Error("unexpected replay");
    expect(out.result).toBe("granted");
    expect(await sats(owner)).toBe(10000n - 901n);
    expect(await sats(creator)).toBe(810n);
    expect(await sats(reserveUser)).toBe(91n);
    const checked = await verifyFinanceEvidence(out.fee.evidence);
    expect(checked.record).toMatchObject({ operation: "purchase", asset: "SATS", amountUnits: "901", feeUnits: "91",
      from: "NXT-PAYER", to: "NXT-CREATOR", terms: { paidRead: { service: "document_read", reference, sellerBasisPoints: "9000" } } });
    expect(checked.record.effects).toEqual([
      { address: "NXT-PAYER", asset: "SATS", deltaUnits: "-901" },
      { address: "NXT-CREATOR", asset: "SATS", deltaUnits: "810" },
      { address: PUBLIC_RESERVE_ADDRESS, asset: "SATS", deltaUnits: "91" },
    ]);
    expect(out.fee.payTo).toBe("NXT-CREATOR");
    const pub = await service.publicRecords();
    expect(pub.records.map(r => r.record.receiptId)).toEqual([out.fee.receiptId]);
    expect(JSON.stringify(pub)).not.toContain(owner);
    expect(JSON.stringify(pub)).not.toContain(creator);
    // Both participants can export the signed proof; the record is theirs.
    expect((await service.participantEvidence(creator, out.fee.receiptId)).record.receiptId).toBe(out.fee.receiptId);
  });
  it("rejects a record whose split was altered", async () => {
    const out = await read(1000n);
    const tampered = JSON.parse(JSON.stringify(out.fee.evidence));
    tampered.record.effects[1].deltaUnits = "950"; tampered.record.effects[2].deltaUnits = "50"; tampered.record.feeUnits = "50";
    await expect(verifyFinanceEvidence(tampered)).rejects.toThrow();
  });
  it("replays a request ID without charging or granting twice", async () => {
    const requestId = randomUUID();
    const first = await read(1000n, { requestId });
    const second = await read(1000n, { requestId });
    expect(second.replayed).toBe(true);
    expect(second.fee.receiptId).toBe(first.fee.receiptId);
    expect(await actions()).toBe(1);
    expect(await sats(creator)).toBe(900n);
  });
  it("charges nothing on a changed price, an unpayable creator, self-payment or a failed grant", async () => {
    await expect(read(1000n, { expected: "999" })).rejects.toMatchObject({ status: 409, quote: { amountSats: "1000", sellerSats: "900", reserveSats: "100" } });
    await pool.query("UPDATE users SET is_active=false WHERE id=$1", [creator]);
    await expect(read(1000n)).rejects.toMatchObject({ status: 423 });
    await pool.query("UPDATE users SET is_active=true WHERE id=$1", [creator]);
    await expect(read(1000n, { seller: "NXT-PAYER" })).rejects.toMatchObject({ status: 423 });
    await expect(read(1000n, { seller: PUBLIC_RESERVE_ADDRESS })).rejects.toMatchObject({ status: 423 });
    await expect(read(10001n)).rejects.toThrow(/Insufficient/);
    await expect(read(1000n, { fail: true })).rejects.toThrow("access grant failed");
    expect(await sats(owner)).toBe(10000n);
    expect(await sats(reserveUser)).toBe(0n);
    expect(await actions()).toBe(0);
    expect((await pool.query("SELECT count(*)::int n FROM blockchain_blocks")).rows[0].n).toBe(0);
  });
  it("refuses paid-read intents through the general quote endpoint", async () => {
    await expect(service.quote(owner, { intent: { operation: "purchase", service: "document_read", amountUnits: "1000",
      seller: "NXT-CREATOR", reference }, confirmPublic: true })).rejects.toMatchObject({ status: 400 });
  });
});
