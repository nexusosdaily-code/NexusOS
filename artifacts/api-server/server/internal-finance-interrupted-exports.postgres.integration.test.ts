// Disposable, socket-only PostgreSQL. Synthetic data only; no app startup and
// no network listener for the database. Interrupts participant receipt reads
// (participantEvidence and the signed .wlsproof / block-link export routes)
// during deep staking ancestor verification and checks that the read
// transaction is rolled back, its connection is released (or discarded), its
// read snapshot expires, nothing is signed, clients get 503 rather than a 4xx
// verdict, and later exports succeed with unchanged, verifiable evidence.
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import pg from "pg";
import express from "express";
import { sql } from "drizzle-orm";
import { createInternalFinance, registerInternalFinance } from "./internal-finance";
import { monetaryRequestBoundary } from "./monetary-policy";
import { portableKeyId, sealPortableProof } from "./wls-portable-issuer";
import { seedStakingHistory } from "./public-finance-scaling-fixture";
import { verifyPortableProof, type PortablePins } from "@shared/wls-portable-proof";
import { checkFinanceBlockLink } from "@shared/wls-finance-link";
import * as monetary from "./monetary-verification";

const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const PORT = 55482, POOL_MAX = 2, DEPTH = 40;
const owner = "00000000-0000-4000-8000-000000000001", founder = "00000000-0000-4000-8000-000000000003";
const outsider = "00000000-0000-4000-8000-000000000004";
let dir: string, started = false, setup: pg.Pool, small: pg.Pool, admin: pg.Client;

type Tagged = pg.PoolClient & { tag?: string; log?: string[] };
const textOf = (args: any[]) => typeof args[0] === "string" ? args[0] : args[0]?.text ?? "";
const connection = () => ({ host: dir, port: PORT, user: userInfo().username, database: "postgres", password: "" });
const isAncestorLookup = (t: string) => t.includes("action='sats_staking_posted'");
// The root ancestor's penalty-journal read: reached only after the deepest recursion.
const isDeepTarget = (t: string) => /FROM orbital_treasury/i.test(t);
const isOwnershipCheck = (t: string) => /SELECT address FROM wallets WHERE user_id/i.test(t);

const arrivals: { tag: string; pid: number; ancestorLookups: number; outcome: Promise<string> }[] = [];
const clientErrors: Error[] = [];
const nativeQueries = new Map<string, number>();
const requestTag = new AsyncLocalStorage<string>();

async function tagged(tag: string) {
  const c = await small.connect() as Tagged;
  c.tag = tag; c.log = []; nativeQueries.set(tag, 0);
  return c;
}
/** A finance service whose clients come from the SMALL real pool and are tagged. */
const service = (tag: string) => createInternalFinance({ connect: () => tagged(tag) } as any);
const clientLog = (pid: number): string[] => (small as any)._clients.find((c: any) => c.processID === pid).log;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "finance-export-interrupt-"));
  execFileSync("initdb", ["-D", join(dir, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env, stdio: "pipe" });
  // Unix socket only (`-h ''`): nothing listens on TCP.
  execFileSync("pg_ctl", ["-D", join(dir, "data"), "-l", join(dir, "pg.log"),
    "-o", `-h '' -k ${dir} -p ${PORT} -c max_connections=8`, "-w", "start"], { env, stdio: "pipe" });
  started = true;
  setup = new pg.Pool({ ...connection(), max: 1 });
  admin = new pg.Client(connection());
  await admin.connect();
  small = new pg.Pool({ ...connection(), max: POOL_MAX });
  small.on("error", error => clientErrors.push(error));
  small.on("connect", raw => {
    const c = raw as Tagged, query = c.query.bind(c);
    c.on("error", error => clientErrors.push(error));
    c.query = ((...args: any[]) => {
      const t = textOf(args);
      if (c.tag) { c.log!.push(t); nativeQueries.set(c.tag, (nativeQueries.get(c.tag) ?? 0) + 1); }
      const pending = (query as any)(...args);
      if (c.tag && isDeepTarget(t)) arrivals.push({ tag: c.tag, pid: (c as any).processID,
        ancestorLookups: c.log!.filter(isAncestorLookup).length,
        outcome: pending.then(() => "completed", (e: any) => String(e?.code ?? e?.message)) });
      return pending;
    }) as any;
  });
  await setup.query(`
    CREATE TABLE users(id text PRIMARY KEY,username text UNIQUE,password_hash text,role text,is_active boolean,withdrawals_blocked boolean DEFAULT false);
    CREATE TABLE wallets(id text PRIMARY KEY,user_id text,address text UNIQUE,balance numeric(30,8),locked_balance numeric(30,8) DEFAULT 0,updated_at timestamp DEFAULT now());
    CREATE TABLE lightning_transactions(id serial PRIMARY KEY,user_id text,type text,amount_sats bigint,status text,memo text,completed_at timestamp,created_at timestamp DEFAULT now());
    CREATE TABLE transactions(id text PRIMARY KEY,from_wallet_id text,to_wallet_id text,amount numeric(30,8),fee numeric,type text,status text,confirmed_at timestamp,metadata jsonb);
    CREATE TABLE wnusd_transactions(id text PRIMARY KEY,user_id text,position_id text,type text,sats_delta bigint,wnusd_delta numeric(30,8),nxt_fee numeric,col_ratio_pct numeric,btc_usd_at_time numeric);
    CREATE TABLE orbital_treasury(id text PRIMARY KEY,source_record_id text,source_label text,source_wavelength_nm numeric,source_frequency_hz numeric,source_psi_channel text,source_band text,ordinal_nxt_units bigint,operation_type text,deposited_by text,memo text,deposited_at timestamp DEFAULT now());
    CREATE TABLE audit_logs(id text PRIMARY KEY,user_id text,action text,resource text,resource_id text,details jsonb,status text,created_at timestamp DEFAULT now());
    CREATE TABLE blockchain_blocks(id text PRIMARY KEY,block_number integer UNIQUE,content text,wavelength_nm numeric,psi_channel text,wdm integer,oam integer,polarisation text,band text,energy_joules numeric,lambda_mass_kg numeric,frequency_hz numeric,previous_psi text,nxt_reward numeric(20,8),miner_address text,tx_count integer,transactions jsonb);`);
}, 60000);
afterAll(async () => {
  await small?.end(); await setup?.end(); await admin?.end().catch(() => {});
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { env, stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  arrivals.length = 0; clientErrors.length = 0; nativeQueries.clear();
  await setup.query(`TRUNCATE users,wallets,lightning_transactions,transactions,wnusd_transactions,orbital_treasury,audit_logs,blockchain_blocks RESTART IDENTITY`);
  await setup.query(`INSERT INTO users(id,username,role,is_active) VALUES($1,'synthetic-owner','user',true),($2,'Nexus','admin',true),($3,'synthetic-outsider','user',true)`, [owner, founder, outsider]);
  await setup.query(`INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,'NXT-OWNER',0),($2,$2,'NXT-FOUNDER',0),($3,$3,'NXT-OUTSIDER',0)`, [owner, founder, outsider]);
});

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitFor<T>(probe: () => Promise<T | undefined> | T | undefined, what: string, ms = 4000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== false) return value as T;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
}
/** Holds the root ancestor's penalty-journal read in a lock wait; production
 * lock_timeout (5s) is unchanged, so every interruption must land well before it. */
async function holdDeepRead() {
  await admin.query("BEGIN");
  await admin.query("LOCK TABLE orbital_treasury IN ACCESS EXCLUSIVE MODE");
  let held = true;
  return { async release() { if (held) { held = false; await admin.query("ROLLBACK"); } } };
}
const lockWaiting = async (pid: number) =>
  (await admin.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
async function interrupt(tag: string, mode: "cancel" | "terminate") {
  const arrival = await waitFor(() => arrivals.find(a => a.tag === tag), `${tag} to reach deep ancestor verification`);
  await waitFor(() => lockWaiting(arrival.pid), `${tag} to wait on the held read`);
  const ok = (await admin.query(mode === "cancel" ? "SELECT pg_cancel_backend($1) ok" : "SELECT pg_terminate_backend($1) ok", [arrival.pid])).rows[0].ok;
  expect(ok).toBe(true);
  return arrival;
}
// Only these statuses reach export clients verbatim; anything else is 503.
const EXPORT_CLIENT_STATUSES = [400, 403, 404, 409, 423];
function captureReaders() {
  const original = monetary.withMonetaryReadSnapshot, readers: any[] = [];
  const spy = vi.spyOn(monetary, "withMonetaryReadSnapshot").mockImplementation((tx: any, work: any) =>
    original(tx, reader => { readers.push(reader); return work(reader); }));
  return { readers, restore: () => spy.mockRestore() };
}
async function assertNoLeftoverTransactions() {
  const others = (await admin.query(`SELECT pid,state,xact_start FROM pg_stat_activity
    WHERE datname='postgres' AND backend_type='client backend' AND pid<>pg_backend_pid()`)).rows;
  for (const row of others) {
    expect(row.state).toBe("idle");
    expect(row.xact_start).toBeNull();
  }
  const locks = (await admin.query(`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
    WHERE a.pid<>pg_backend_pid() AND l.locktype='relation'`)).rows[0].n;
  expect(locks).toBe(0);
  return others.map(r => r.pid as number);
}
function assertPoolSettled() {
  expect(small.waitingCount).toBe(0);
  expect(small.totalCount).toBeLessThanOrEqual(POOL_MAX);
  expect(small.idleCount).toBe(small.totalCount);
}
function assertRolledBack(pid: number) {
  const log = clientLog(pid);
  expect(log).toContain("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  expect(log).toContain("SET LOCAL statement_timeout='10s'");
  expect(log).toContain("SET LOCAL lock_timeout='5s'");
  expect(log.at(-1)).toBe("ROLLBACK");
  expect(log).not.toContain("COMMIT");
  // The read failed before participant ownership was ever checked.
  expect(log.some(isOwnershipCheck)).toBe(false);
}

/** Real HTTP export routes over the small pool, with a counting test issuer. */
async function exportServer() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("hex");
  const keyId = portableKeyId(spki);
  const pin = { spki, kind: "pilot" as const, notBefore: "2026-01-01T00:00:00.000Z" };
  const pins: PortablePins = { [keyId]: pin };
  const seals: string[] = [];
  const app = express();
  app.use(express.json()); app.use(monetaryRequestBoundary);
  app.use((req, _res, next) => requestTag.run(String(req.get("X-Test-Tag")), next));
  registerInternalFinance(app,
    // The registration-time reserve setup runs outside any request; it is not
    // under test, so it never receives a connection.
    () => requestTag.getStore() ? Promise.resolve({ connect: () => tagged(requestTag.getStore()!) } as any) : new Promise(() => {}),
    (req, res, next) => {
      const actor = req.get("X-Synthetic-Actor");
      if (actor !== owner && actor !== outsider) { res.sendStatus(401); return; }
      req.user = { id: actor } as any; next();
    },
    () => ({ keyId, pin, seal: (p: any) => { const proof = sealPortableProof(p, privateKey); seals.push(proof); return proof; } }) as any);
  const server = createServer(app);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = async (tag: string, receiptId: string, kind: "portable-proof" | "block-link", actor = owner) => {
    const res = await fetch(`${base}/api/internal-finance/receipts/${receiptId}/${kind}`,
      { headers: { "X-Synthetic-Actor": actor, "X-Monetary-Owner": actor, "X-Test-Tag": tag } });
    return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
  };
  return { get, seals, pins, close: () => new Promise<void>(r => server.close(() => r())) };
}
async function expectVerifiedExport(http: Awaited<ReturnType<typeof exportServer>>, tag: string, receiptId: string, baseline: any) {
  const proofRes = await http.get(`${tag}-proof`, receiptId, "portable-proof");
  const linkRes = await http.get(`${tag}-link`, receiptId, "block-link");
  expect([proofRes.status, linkRes.status]).toEqual([200, 200]);
  const view = await verifyPortableProof(proofRes.body.proof, http.pins, Date.now());
  expect(view).toMatchObject({ kind: "finance", authenticity: "verified" });
  expect(view.financeRecord).toEqual(baseline.record);
  const match = await checkFinanceBlockLink(linkRes.body.link, view.financeClaim!, view.financeRecord);
  expect(match).toMatchObject({ number: baseline.block.blockNumber, hash: baseline.block.hash });
  return proofRes.body.proof as string;
}

describe("interrupted participant receipt exports", () => {
  it("rolls back and returns a cancelled deep participantEvidence read, expires its snapshot and re-verifies the next export", async () => {
    const { publicIds } = await seedStakingHistory(setup, owner, founder, DEPTH);
    const target = publicIds.at(-1)!;
    const baseline = await service("baseline").participantEvidence(owner, target);
    const baselineQueries = nativeQueries.get("baseline")!;
    expect(baseline.record.receiptId).toBe(target);
    expect(JSON.stringify(baseline)).not.toContain("DO-NOT-DISCLOSE");

    const capture = captureReaders(), hold = await holdDeepRead();
    let pid = 0;
    try {
      const failed = service("cancelled").participantEvidence(owner, target).then(() => null, e => e);
      const arrival = await interrupt("cancelled", "cancel");
      pid = arrival.pid;
      expect(arrival.ancestorLookups).toBe(DEPTH);
      const error = await failed;
      expect(error).toBeInstanceOf(Error);
      expect(await arrival.outcome).toBe("57014"); // query_canceled by request, before any timeout
      // Not an integrity or ownership verdict: the HTTP layer maps it to 503.
      expect(EXPORT_CLIENT_STATUSES).not.toContain(error.status);
      expect(String(error.message)).not.toContain("DO-NOT-DISCLOSE");
      assertRolledBack(pid);
      expect(nativeQueries.get("cancelled")!).toBeLessThan(baselineQueries);
    } finally { await hold.release(); capture.restore(); }

    expect(capture.readers).toHaveLength(1);
    await expect(capture.readers[0].execute(sql`SELECT 1`)).rejects.toThrow("Monetary read snapshot expired");
    // The cancelled connection survives, idle outside any transaction, back in the pool.
    assertPoolSettled();
    expect(await assertNoLeftoverTransactions()).toContain(pid);
    expect(clientErrors).toEqual([]);
    const c = await small.connect() as Tagged;
    c.tag = undefined;
    try {
      expect((await c.query("SHOW statement_timeout")).rows[0].statement_timeout).toBe("0");
      expect((await c.query("SHOW transaction_isolation")).rows[0].transaction_isolation).toBe("read committed");
    } finally { c.release(); }

    // Full re-verification with identical evidence; ownership is still enforced.
    expect(await service("again").participantEvidence(owner, target)).toEqual(baseline);
    expect(nativeQueries.get("again")).toBe(baselineQueries);
    await expect(service("outsider").participantEvidence(outsider, target)).rejects.toMatchObject({ status: 403 });
    assertPoolSettled();
  }, 60000);

  it("signs nothing for a terminated .wlsproof export, answers 503, spares a concurrent export and serves later exports", async () => {
    const { publicIds } = await seedStakingHistory(setup, owner, founder, DEPTH);
    const deep = publicIds.at(-1)!, shallow = publicIds[DEPTH - 2];
    const baseline = await service("baseline").participantEvidence(owner, deep);
    const shallowBaseline = await service("baseline-shallow").participantEvidence(owner, shallow);
    const http = await exportServer();
    try {
      const capture = captureReaders(), hold = await holdDeepRead();
      let lost = 0;
      try {
        // Both connections of the small pool are now inside deep verification.
        const failed = http.get("lost", deep, "portable-proof");
        const survivor = http.get("survivor", shallow, "portable-proof");
        const arrival = await interrupt("lost", "terminate");
        lost = arrival.pid;
        expect(arrival.ancestorLookups).toBe(DEPTH);
        expect(await arrival.outcome).toBe("57P01"); // admin_shutdown: the connection was lost
        const response = await failed;
        expect(response).toEqual({ status: 503, cache: "no-store", body: { error: "Financial evidence is unavailable; nothing was signed." } });
        expect(http.seals).toHaveLength(0);
        const other = await waitFor(() => arrivals.find(a => a.tag === "survivor"), "the concurrent export");
        expect(other.pid).not.toBe(lost);
        await hold.release();
        // Failed-read isolation: the concurrent export signs exactly the baseline evidence.
        const ok = await survivor;
        expect(ok.status).toBe(200);
        expect(http.seals).toEqual([ok.body.proof]);
        const view = await verifyPortableProof(ok.body.proof, http.pins, Date.now());
        expect(view).toMatchObject({ kind: "finance", authenticity: "verified" });
        expect(view.financeRecord).toEqual(shallowBaseline.record);
      } finally { await hold.release().catch(() => {}); capture.restore(); }

      expect(capture.readers).toHaveLength(2);
      for (const reader of capture.readers) await expect(reader.execute(sql`SELECT 1`)).rejects.toThrow("Monetary read snapshot expired");
      // The lost connection was discarded, never handed back out, not leaked.
      assertPoolSettled();
      expect((small as any)._clients.map((c: any) => c.processID)).not.toContain(lost);
      expect(await assertNoLeftoverTransactions()).not.toContain(lost);
      expect(clientErrors.every(e => /terminat/i.test(e.message))).toBe(true);

      // Later exports succeed with unchanged, verifiable evidence; a burst larger
      // than the pool queues rather than starving.
      const sealsBefore = http.seals.length;
      const burst = await Promise.all(Array.from({ length: 3 }, (_, i) => expectVerifiedExport(http, `burst-${i}`, deep, baseline)));
      expect(http.seals.slice(sealsBefore)).toEqual(expect.arrayContaining(burst));
      expect(http.seals).toHaveLength(sealsBefore + burst.length);
      // A non-participant still gets the ownership verdict, and nothing is signed.
      const refused = await http.get("outsider", deep, "portable-proof", outsider);
      expect(refused.status).toBe(403);
      expect(http.seals).toHaveLength(sealsBefore + burst.length);
      assertPoolSettled();
      await assertNoLeftoverTransactions();
    } finally { await http.close(); }
  }, 90000);

  it("answers 503 for a cancelled block-link export, rolls back, and links the same block on retry", async () => {
    const { publicIds } = await seedStakingHistory(setup, owner, founder, DEPTH);
    const target = publicIds.at(-1)!;
    const baseline = await service("baseline").participantEvidence(owner, target);
    const http = await exportServer();
    try {
      const hold = await holdDeepRead();
      let pid = 0;
      try {
        const failed = http.get("cancelled-link", target, "block-link");
        const arrival = await interrupt("cancelled-link", "cancel");
        pid = arrival.pid;
        expect(arrival.ancestorLookups).toBe(DEPTH);
        expect(await arrival.outcome).toBe("57014");
        const response = await failed;
        expect(response).toEqual({ status: 503, cache: "no-store", body: { error: "Financial evidence is unavailable; nothing was signed." } });
        expect(JSON.stringify(response)).not.toContain(baseline.nonce);
        assertRolledBack(pid);
      } finally { await hold.release(); }
      assertPoolSettled();
      expect(await assertNoLeftoverTransactions()).toContain(pid);
      expect(clientErrors).toEqual([]);
      expect(http.seals).toHaveLength(0);
      const proof = await expectVerifiedExport(http, "retry", target, baseline);
      expect(http.seals).toEqual([proof]);
      assertPoolSettled();
      await assertNoLeftoverTransactions();
    } finally { await http.close(); }
  }, 60000);
});
