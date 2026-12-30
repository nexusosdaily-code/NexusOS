// Disposable, socket-only PostgreSQL. Synthetic data only; no app startup and
// no network listener. Interrupts public receipt reads during deep staking
// ancestor verification and checks that the read transaction is rolled back,
// its connection is released (or discarded), its read snapshot expires, and
// other and later readers are unaffected.
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { sql } from "drizzle-orm";
import { createInternalFinance } from "./internal-finance";
import { seedStakingHistory, padMonetarySegment } from "./public-finance-scaling-fixture";
import * as monetary from "./monetary-verification";

const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const PORT = 55481, POOL_MAX = 2, DEPTH = 40;
const owner = "00000000-0000-4000-8000-000000000001", founder = "00000000-0000-4000-8000-000000000003";
let dir: string, started = false, setup: pg.Pool, small: pg.Pool, admin: pg.Client;

type Tagged = pg.PoolClient & { tag?: string; log?: string[] };
const textOf = (args: any[]) => typeof args[0] === "string" ? args[0] : args[0]?.text ?? "";
const connection = () => ({ host: dir, port: PORT, user: userInfo().username, database: "postgres", password: "" });
// Ancestor verification issues one posting lookup per lineage level; the first
// penalty-journal read happens only at the root, after the deepest recursion.
const isAncestorLookup = (t: string) => t.includes("action='sats_staking_posted'");
const isDeepTarget = (t: string) => /FROM orbital_treasury/i.test(t);

const arrivals: { tag: string; pid: number; ancestorLookups: number; outcome: Promise<string> }[] = [];
const clientErrors: Error[] = [];
const nativeQueries = new Map<string, number>();

/** A finance service whose clients come from the SMALL real pool and are tagged. */
function service(tag: string) {
  return createInternalFinance({ async connect() {
    const c = await small.connect() as Tagged;
    c.tag = tag; c.log = []; nativeQueries.set(tag, 0);
    return c;
  } } as any);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "finance-interrupt-"));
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
    // Errors on a checked-out client must not become uncaught process errors.
    c.on("error", error => clientErrors.push(error));
    c.query = ((...args: any[]) => {
      const t = textOf(args);
      if (c.tag) { c.log!.push(t); nativeQueries.set(c.tag, (nativeQueries.get(c.tag) ?? 0) + 1); }
      const pending = (query as any)(...args);
      if (c.tag && isDeepTarget(t)) arrivals.push({ tag: c.tag, pid: (c as any).processID,
        ancestorLookups: c.log!.filter(isAncestorLookup).length,
        // The native outcome of the interrupted statement itself (SQLSTATE).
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
  await setup.query(`INSERT INTO users(id,username,role,is_active) VALUES($1,'synthetic-owner','user',true),($2,'Nexus','admin',true)`, [owner, founder]);
  await setup.query(`INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,'NXT-OWNER',0),($2,$2,'NXT-FOUNDER',0)`, [owner, founder]);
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
  return { async release() { await admin.query("ROLLBACK"); } };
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
// Verification helpers deliberately swallow ancestor errors into "requires
// reconciliation"; such status-less errors map to HTTP 503 (unavailable), never
// to a 4xx integrity verdict. Only these statuses reach clients verbatim.
const PUBLIC_RECORD_CLIENT_STATUSES = [400, 404], PUBLIC_PAGE_CLIENT_STATUSES = [400, 403, 404, 409, 423];
/** Captures every snapshot reader so its expiry can be checked after the request ends. */
function captureReaders() {
  const original = monetary.withMonetaryReadSnapshot, readers: any[] = [];
  const spy = vi.spyOn(monetary, "withMonetaryReadSnapshot").mockImplementation((tx: any, work: any) =>
    original(tx, reader => { readers.push(reader); return work(reader); }));
  return { readers, restore: () => spy.mockRestore() };
}
/** Database-side proof that no reader transaction is left open or holding locks. */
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
async function expectSessionDefaultsRestored() {
  const c = await small.connect() as Tagged;
  c.tag = undefined;
  try {
    // SET LOCAL ended with the rolled-back transaction: session defaults are restored.
    expect((await c.query("SHOW statement_timeout")).rows[0].statement_timeout).toBe("0");
    expect((await c.query("SHOW transaction_isolation")).rows[0].transaction_isolation).toBe("read committed");
  } finally { c.release(); }
}

describe("interrupted public receipt reads", () => {
  it("rolls back and returns a cancelled deep publicRecord read, expires its snapshot and serves the next read unchanged", async () => {
    const { publicIds } = await seedStakingHistory(setup, owner, founder, DEPTH);
    const target = publicIds.at(-1)!;
    const baselineService = service("baseline");
    const baseline = await baselineService.publicRecord(target);
    const baselineQueries = nativeQueries.get("baseline")!;
    expect(JSON.stringify(baseline)).not.toContain("DO-NOT-DISCLOSE");

    const capture = captureReaders(), hold = await holdDeepRead();
    let pid = 0;
    try {
      const failed = service("cancelled").publicRecord(target).then(() => null, e => e);
      const arrival = await interrupt("cancelled", "cancel");
      pid = arrival.pid;
      // The whole ancestry was traversed before the root's penalty read.
      expect(arrival.ancestorLookups).toBe(DEPTH);
      const error = await failed;
      expect(error).toBeInstanceOf(Error);
      expect(await arrival.outcome).toBe("57014"); // query_canceled by request, before any timeout
      expect(PUBLIC_RECORD_CLIENT_STATUSES).not.toContain(error.status);
      expect(String(error.message)).not.toContain("DO-NOT-DISCLOSE");
      const log: string[] = (small as any)._clients.find((c: any) => c.processID === pid).log;
      expect(log).toContain("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      expect(log).toContain("SET LOCAL statement_timeout='10s'");
      expect(log).toContain("SET LOCAL lock_timeout='5s'");
      expect(log.at(-1)).toBe("ROLLBACK");
      expect(log).not.toContain("COMMIT");
      expect(nativeQueries.get("cancelled")!).toBeLessThanOrEqual(baselineQueries);
    } finally { await hold.release(); capture.restore(); }

    // Snapshot expiry: the failed request's reader can no longer serve rows.
    expect(capture.readers).toHaveLength(1);
    await expect(capture.readers[0].execute(sql`SELECT 1`)).rejects.toThrow("Monetary read snapshot expired");
    // The cancelled connection itself survives, is idle outside any transaction,
    // and was returned to the pool rather than leaked.
    assertPoolSettled();
    expect(await assertNoLeftoverTransactions()).toContain(pid);
    expect(clientErrors).toEqual([]);
    await expectSessionDefaultsRestored();

    // Subsequent read: identical evidence, full re-verification (same native
    // query count as the baseline, so nothing was retained from the failure).
    const again = service("again");
    expect(await again.publicRecord(target)).toEqual({ ...baseline, observedAt: expect.any(String) });
    expect(nativeQueries.get("again")).toBe(baselineQueries);
    assertPoolSettled();
  }, 60000);

  it("discards a publicRecords connection lost mid-ancestry without disturbing a concurrent reader or starving later ones", async () => {
    const { publicIds } = await seedStakingHistory(setup, owner, founder, DEPTH);
    const deep = publicIds.at(-1)!;
    const baselinePage = await service("baseline-page").publicRecords();
    const pageQueries = nativeQueries.get("baseline-page")!;
    const baselineRecord = await service("baseline-record").publicRecord(deep);
    expect(baselinePage.records).toHaveLength(DEPTH);
    expect(JSON.stringify(baselinePage)).not.toContain("DO-NOT-DISCLOSE");
    const before = await assertNoLeftoverTransactions();

    const capture = captureReaders(), hold = await holdDeepRead();
    let lost = 0;
    try {
      // Both connections of the small pool are now inside deep verification.
      const failed = service("lost").publicRecords().then(() => null, e => e);
      const survivor = service("survivor").publicRecord(deep);
      const arrival = await interrupt("lost", "terminate");
      lost = arrival.pid;
      expect(arrival.ancestorLookups).toBe(DEPTH);
      expect(await arrival.outcome).toBe("57P01"); // admin_shutdown: the connection was lost
      const error = await failed;
      expect(error).toBeInstanceOf(Error);
      expect(PUBLIC_PAGE_CLIENT_STATUSES).not.toContain(error.status);
      expect(String(error.message)).not.toContain("DO-NOT-DISCLOSE");
      const other = await waitFor(() => arrivals.find(a => a.tag === "survivor"), "the concurrent reader");
      expect(other.pid).not.toBe(lost);
      expect(other.ancestorLookups).toBe(DEPTH);
      await hold.release();
      // Failed-read isolation: the concurrent reader on the other connection
      // completes with exactly the baseline evidence.
      expect(await survivor).toEqual({ ...baselineRecord, observedAt: expect.any(String) });
    } finally { await hold.release().catch(() => {}); capture.restore(); }

    expect(capture.readers).toHaveLength(2);
    for (const reader of capture.readers) await expect(reader.execute(sql`SELECT 1`)).rejects.toThrow("Monetary read snapshot expired");
    // The lost connection was discarded (never handed back out), not leaked.
    assertPoolSettled();
    expect((small as any)._clients.map((c: any) => c.processID)).not.toContain(lost);
    const live = await assertNoLeftoverTransactions();
    expect(live).not.toContain(lost);
    expect(before.length).toBeLessThanOrEqual(POOL_MAX);
    // Only the lost connection reported an error, and it was handled by a listener.
    expect(clientErrors.every(e => /terminat/i.test(e.message))).toBe(true);

    // No starvation: a burst larger than the pool queues and all succeed with
    // the same full verification work and evidence.
    const burst = Array.from({ length: 6 }, (_, i) => service(`burst-${i}`));
    const running = Promise.all(burst.map(s => s.publicRecords()));
    await waitFor(() => small.waitingCount > 0, "the burst to queue behind the small pool");
    const pages = await running;
    for (const [i, page] of pages.entries()) {
      expect(page).toEqual({ ...baselinePage });
      expect(nativeQueries.get(`burst-${i}`)).toBe(pageQueries);
    }
    assertPoolSettled();
    await assertNoLeftoverTransactions();
  }, 90000);

  it("keeps the depth and segment refusals after an interrupted maximum-depth read on the small pool", async () => {
    const { publicIds } = await seedStakingHistory(setup, owner, founder, 102);
    const hold = await holdDeepRead();
    try {
      const failed = service("deepest").publicRecord(publicIds[100]).then(() => null, e => e);
      const arrival = await interrupt("deepest", "cancel");
      expect(arrival.ancestorLookups).toBe(101);
      expect(await arrival.outcome).toBe("57014");
      expect(PUBLIC_RECORD_CLIENT_STATUSES).not.toContain((await failed).status);
    } finally { await hold.release(); }
    assertPoolSettled();
    await assertNoLeftoverTransactions();
    const reader = service("refusals");
    await expect(reader.publicRecord(publicIds[100])).resolves.toBeDefined();
    await expect(reader.publicRecord(publicIds[101])).rejects.toThrow("requires reconciliation");
    await padMonetarySegment(setup, 10001);
    await expect(reader.publicRecord(publicIds[0])).rejects.toMatchObject({ status: 423, message: "Chain requires extended verification" });
    await expect(reader.publicRecords()).rejects.toMatchObject({ status: 423, message: "Chain requires extended verification" });
    assertPoolSettled();
    await assertNoLeftoverTransactions();
  }, 90000);
});
