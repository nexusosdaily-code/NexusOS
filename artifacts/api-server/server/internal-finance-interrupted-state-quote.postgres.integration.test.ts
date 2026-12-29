// Disposable, socket-only PostgreSQL. Synthetic data only; no app startup and
// no network listener for the database. Interrupts the authenticated account
// state read (GET /api/internal-finance/state) and the quote writer
// (POST /api/internal-finance/quote) while each waits on a held ACCESS
// EXCLUSIVE lock, and checks that the transaction is rolled back, its
// connection is released (cancel) or discarded (terminate), no quote is
// created, clients get 503 rather than a 4xx verdict, and later state and
// quote requests succeed unchanged.
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import pg from "pg";
import express from "express";
import { ensurePublicReserve, registerInternalFinance } from "./internal-finance";
import { monetaryRequestBoundary } from "./monetary-policy";

const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const PORT = 55484, POOL_MAX = 2;
const owner = "00000000-0000-4000-8000-000000000001", position = "00000000-0000-4000-8000-000000000004";
const treasuryUser = "00000000-0000-4000-8000-0000005e5e7e";
const SWAP = { operation: "swap", direction: "sats_to_nxt", amountUnits: "1000" };
const UNAVAILABLE = "Financial evidence is unavailable; no new outcome can be asserted. Recover any pending request before retrying.";
let dir: string, started = false, setup: pg.Pool, small: pg.Pool, admin: pg.Client;

type Tagged = pg.PoolClient & { tag?: string; log?: string[] };
const textOf = (args: any[]) => typeof args[0] === "string" ? args[0] : args[0]?.text ?? "";
const connection = () => ({ host: dir, port: PORT, user: userInfo().username, database: "postgres", password: "" });
// The state read reaches the NXT history mid-snapshot; the quote writer reaches
// its serializing table lock after taking the internal-finance advisory lock.
const isStateTarget = (t: string) => /FROM transactions WHERE from_wallet_id/i.test(t);
const isQuoteTarget = (t: string) => /^\s*LOCK TABLE users,wallets/i.test(t);
const isQuoteInsert = (t: string) => /INSERT INTO audit_logs/i.test(t);

const arrivals: { tag: string; pid: number; outcome: Promise<string> }[] = [];
const clientErrors: Error[] = [];
const requestTag = new AsyncLocalStorage<string>();

async function tagged(tag: string) {
  const c = await small.connect() as Tagged;
  c.tag = tag; c.log = [];
  return c;
}
const clientLog = (pid: number): string[] => (small as any)._clients.find((c: any) => c.processID === pid).log;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "finance-state-quote-interrupt-"));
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
      if (c.tag) c.log!.push(t);
      const pending = (query as any)(...args);
      if (c.tag && (isStateTarget(t) || isQuoteTarget(t))) arrivals.push({ tag: c.tag, pid: (c as any).processID,
        outcome: pending.then(() => "completed", (e: any) => String(e?.code ?? e?.message)) });
      return pending;
    }) as any;
  });
  await setup.query(`
    CREATE TABLE users(id text PRIMARY KEY,username text UNIQUE,password_hash text,role text,is_active boolean,withdrawals_blocked boolean DEFAULT false);
    CREATE TABLE wallets(id text PRIMARY KEY,user_id text,address text UNIQUE,balance numeric(30,8),locked_balance numeric(30,8) DEFAULT 0,updated_at timestamp DEFAULT now());
    CREATE TABLE lightning_wallets(id serial PRIMARY KEY,user_id text UNIQUE,sats_balance bigint,updated_at timestamp DEFAULT now());
    CREATE TABLE sats_stakes(id serial PRIMARY KEY,user_id text,amount_sats bigint,lock_days integer,nxt_yield numeric(30,8),status text,staked_at timestamp,matures_at timestamp,claimed_at timestamp);
    CREATE TABLE wnusd_positions(id text PRIMARY KEY,user_id text,stake_id integer,collateral_sats bigint,nxt_fee_sent numeric(30,8),wnusd_minted numeric(30,8),status text,col_ratio_pct numeric,btc_usd_at_mint numeric,updated_at timestamp DEFAULT now());
    CREATE TABLE wnusd_transactions(id text PRIMARY KEY,user_id text,position_id text,type text,sats_delta bigint,wnusd_delta numeric(30,8),nxt_fee numeric,col_ratio_pct numeric,btc_usd_at_time numeric);
    CREATE TABLE transactions(id text PRIMARY KEY,from_wallet_id text,to_wallet_id text,amount numeric(30,8),fee numeric,type text,status text,confirmed_at timestamp,metadata jsonb);
    CREATE TABLE lightning_transactions(id serial PRIMARY KEY,user_id text,type text,amount_sats bigint,status text,memo text,completed_at timestamp,created_at timestamp DEFAULT now());
    CREATE TABLE audit_logs(id text PRIMARY KEY,user_id text,action text,resource text,resource_id text,details jsonb,status text,created_at timestamp DEFAULT now());`);
}, 60000);
afterAll(async () => {
  await small?.end(); await setup?.end(); await admin?.end().catch(() => {});
  if (started) execFileSync("pg_ctl", ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"], { env, stdio: "pipe" });
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  arrivals.length = 0; clientErrors.length = 0;
  await setup.query(`TRUNCATE users,wallets,lightning_wallets,sats_stakes,wnusd_positions,wnusd_transactions,
    transactions,lightning_transactions,audit_logs RESTART IDENTITY`);
  await setup.query(`INSERT INTO users(id,username,role,is_active) VALUES($1,'synthetic-owner','user',true)`, [owner]);
  await ensurePublicReserve(setup);
  await setup.query("UPDATE wallets SET balance=100000000000 WHERE user_id=$1", [treasuryUser]);
  await setup.query("UPDATE lightning_wallets SET sats_balance=1000000 WHERE user_id=$1", [treasuryUser]);
  await setup.query("INSERT INTO wallets(id,user_id,address,balance) VALUES($1,$1,'NXT-OWNER',500000000)", [owner]);
  await setup.query("INSERT INTO lightning_wallets(user_id,sats_balance) VALUES($1,10000)", [owner]);
  await setup.query(`INSERT INTO sats_stakes(user_id,amount_sats,lock_days,nxt_yield,status,staked_at,matures_at)
    VALUES($1,800,7,2,'active','2000-01-01','2000-01-08')`, [owner]);
  await setup.query(`INSERT INTO wnusd_positions(id,user_id,stake_id,collateral_sats,nxt_fee_sent,wnusd_minted,status,col_ratio_pct,btc_usd_at_mint)
    VALUES($1,$2,1,800,0,10,'active',150,66000)`, [position, owner]);
  await setup.query(`INSERT INTO wnusd_transactions(id,user_id,position_id,type,sats_delta,wnusd_delta)
    VALUES('00000000-0000-4000-8000-0000000000a1',$1,$2,'auto_mint',800,10)`, [owner, position]);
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
/** Production lock_timeout (5s) is unchanged, so every interruption must land well before it. */
async function holdTransactions() {
  await admin.query("BEGIN");
  await admin.query("LOCK TABLE transactions IN ACCESS EXCLUSIVE MODE");
  let held = true;
  return { async release() { if (held) { held = false; await admin.query("ROLLBACK"); } } };
}
const lockWaiting = async (pid: number) =>
  (await admin.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.wait_event_type === "Lock";
async function interrupt(tag: string, mode: "cancel" | "terminate") {
  const arrival = await waitFor(() => arrivals.find(a => a.tag === tag), `${tag} to reach the held table`);
  await waitFor(() => lockWaiting(arrival.pid), `${tag} to wait on the held lock`);
  const ok = (await admin.query(mode === "cancel" ? "SELECT pg_cancel_backend($1) ok" : "SELECT pg_terminate_backend($1) ok", [arrival.pid])).rows[0].ok;
  expect(ok).toBe(true);
  return arrival;
}
async function assertNoLeftoverTransactions() {
  const others = (await admin.query(`SELECT pid,state,xact_start FROM pg_stat_activity
    WHERE datname='postgres' AND backend_type='client backend' AND pid<>pg_backend_pid()`)).rows;
  for (const row of others) {
    expect(row.state).toBe("idle");
    expect(row.xact_start).toBeNull();
  }
  // Neither table locks nor the serializing internal-finance advisory lock survive.
  const locks = (await admin.query(`SELECT count(*)::int n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
    WHERE a.pid<>pg_backend_pid() AND l.locktype IN ('relation','advisory')`)).rows[0].n;
  expect(locks).toBe(0);
  return others.map(r => r.pid as number);
}
function assertPoolSettled() {
  expect(small.waitingCount).toBe(0);
  expect(small.totalCount).toBeLessThanOrEqual(POOL_MAX);
  expect(small.idleCount).toBe(small.totalCount);
}
async function assertSessionDefaults() {
  const c = await small.connect() as Tagged;
  c.tag = undefined;
  try {
    expect((await c.query("SHOW statement_timeout")).rows[0].statement_timeout).toBe("0");
    expect((await c.query("SHOW lock_timeout")).rows[0].lock_timeout).toBe("0");
    expect((await c.query("SHOW transaction_isolation")).rows[0].transaction_isolation).toBe("read committed");
    expect((await c.query("SHOW transaction_read_only")).rows[0].transaction_read_only).toBe("off");
  } finally { c.release(); }
}
const quoteRows = async () => (await setup.query(`SELECT id FROM audit_logs WHERE action='internal_finance_quote_v1' ORDER BY id`)).rows.map(r => r.id as string);
const balances = async () => (await setup.query(`SELECT (SELECT json_agg(w ORDER BY id) FROM wallets w) w,
  (SELECT json_agg(l ORDER BY id) FROM lightning_wallets l) l`)).rows[0];

/** Real HTTP state and quote routes over the small pool. */
async function financeServer() {
  const app = express();
  app.use(express.json()); app.use(monetaryRequestBoundary);
  app.use((req, _res, next) => requestTag.run(String(req.get("X-Test-Tag")), next));
  registerInternalFinance(app,
    // The registration-time reserve setup runs outside any request; it is
    // prepared in beforeEach instead and never receives a connection here.
    () => requestTag.getStore() ? Promise.resolve({ connect: () => tagged(requestTag.getStore()!) } as any) : new Promise(() => {}),
    (req, res, next) => {
      if (req.get("X-Synthetic-Actor") !== owner) { res.sendStatus(401); return; }
      req.user = { id: owner } as any; next();
    });
  const server = createServer(app);
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (tag: string, path: "state" | "quote", body?: unknown) => {
    const res = await fetch(`${base}/api/internal-finance/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "X-Synthetic-Actor": owner, "X-Monetary-Owner": owner, "X-Test-Tag": tag,
        ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: base }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
  };
  return {
    state: (tag: string) => call(tag, "state"),
    quote: (tag: string) => call(tag, "quote", { intent: SWAP, confirmPublic: true }),
    close: () => new Promise<void>(r => server.close(() => r())),
  };
}
function assertStateRolledBack(pid: number) {
  const log = clientLog(pid);
  expect(log[0]).toBe("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  expect(log).toContain("SET LOCAL statement_timeout='10s'");
  expect(log).toContain("SET LOCAL lock_timeout='5s'");
  expect(log.at(-1)).toBe("ROLLBACK");
  expect(log).not.toContain("COMMIT");
}
function assertQuoteRolledBack(pid: number) {
  const log = clientLog(pid);
  expect(log[0]).toBe("BEGIN");
  expect(log).toContain("SELECT pg_advisory_xact_lock(hashtextextended('internal-finance-v1',0))");
  expect(log.some(isQuoteTarget)).toBe(true);
  expect(log.some(isQuoteInsert)).toBe(false);
  expect(log.at(-1)).toBe("ROLLBACK");
  expect(log).not.toContain("COMMIT");
}

describe("interrupted internal-finance state and quote requests", () => {
  it("answers 503 for a cancelled state read, rolls back, returns the connection and serves the same state later", async () => {
    const http = await financeServer();
    try {
      const baseline = await http.state("baseline");
      expect(baseline.status).toBe(200);
      expect(baseline.body).toMatchObject({ walletAddress: "NXT-OWNER", internalSats: "10000", nxtUnits8: "50000000000000000" });
      expect(baseline.body.stakes).toHaveLength(1);
      expect(baseline.body.positions).toHaveLength(1);
      const before = await balances();

      const hold = await holdTransactions();
      let pid = 0;
      try {
        const failed = http.state("cancelled");
        const arrival = await interrupt("cancelled", "cancel");
        pid = arrival.pid;
        expect(await arrival.outcome).toBe("57014"); // query_canceled by request, before any timeout
        // Not a 4xx verdict about the account: the client is told to retry.
        expect(await failed).toEqual({ status: 503, cache: "no-store", body: { error: UNAVAILABLE } });
        assertStateRolledBack(pid);
      } finally { await hold.release(); }

      // The cancelled connection survives, idle outside any transaction, back in the pool.
      assertPoolSettled();
      expect(await assertNoLeftoverTransactions()).toContain(pid);
      expect(clientErrors).toEqual([]);
      await assertSessionDefaults();

      const again = await http.state("again");
      expect(again).toEqual(baseline);
      expect(await balances()).toEqual(before);
      expect(await quoteRows()).toEqual([]);
      assertPoolSettled();
    } finally { await http.close(); }
  }, 60000);

  it("answers 503 for a terminated state read, discards the lost connection and serves the same state later", async () => {
    const http = await financeServer();
    try {
      const baseline = await http.state("baseline");
      expect(baseline.status).toBe(200);
      const hold = await holdTransactions();
      let lost = 0;
      try {
        const failed = http.state("lost");
        const arrival = await interrupt("lost", "terminate");
        lost = arrival.pid;
        expect(await arrival.outcome).toBe("57P01"); // admin_shutdown: the connection was lost
        expect(await failed).toEqual({ status: 503, cache: "no-store", body: { error: UNAVAILABLE } });
      } finally { await hold.release(); }

      // The lost connection was discarded, never handed back out, not leaked.
      assertPoolSettled();
      expect((small as any)._clients.map((c: any) => c.processID)).not.toContain(lost);
      expect(await assertNoLeftoverTransactions()).not.toContain(lost);
      expect(clientErrors.every(e => /terminat/i.test(e.message))).toBe(true);
      await assertSessionDefaults();

      // A burst larger than the pool queues rather than starving, and every
      // response is the unchanged baseline state.
      const burst = await Promise.all(Array.from({ length: 3 }, (_, i) => http.state(`burst-${i}`)));
      for (const res of burst) expect(res).toEqual(baseline);
      assertPoolSettled();
      await assertNoLeftoverTransactions();
    } finally { await http.close(); }
  }, 60000);

  it("creates no quote for a cancelled quote request, answers 503, releases the advisory lock and quotes unchanged later", async () => {
    const http = await financeServer();
    try {
      const baseline = await http.quote("baseline");
      expect(baseline.status).toBe(200);
      expect(await quoteRows()).toEqual([baseline.body.quoteId]);
      const before = await balances();

      const hold = await holdTransactions();
      let pid = 0;
      try {
        const failed = http.quote("cancelled");
        const arrival = await interrupt("cancelled", "cancel");
        pid = arrival.pid;
        expect(await arrival.outcome).toBe("57014");
        expect(await failed).toEqual({ status: 503, cache: "no-store", body: { error: UNAVAILABLE } });
        assertQuoteRolledBack(pid);
      } finally { await hold.release(); }

      assertPoolSettled();
      expect(await assertNoLeftoverTransactions()).toContain(pid);
      expect(clientErrors).toEqual([]);
      await assertSessionDefaults();
      // No quote was created and nothing moved.
      expect(await quoteRows()).toEqual([baseline.body.quoteId]);
      expect(await balances()).toEqual(before);

      // The advisory lock is free: a later quote succeeds with identical effects.
      const again = await http.quote("again");
      expect(again.status).toBe(200);
      expect(again.body.quoteId).not.toBe(baseline.body.quoteId);
      expect({ ...again.body, quoteId: undefined, expiresAt: undefined }).toEqual({ ...baseline.body, quoteId: undefined, expiresAt: undefined });
      expect((await quoteRows()).sort()).toEqual([baseline.body.quoteId, again.body.quoteId].sort());
      expect(await balances()).toEqual(before);
      assertPoolSettled();
      await assertNoLeftoverTransactions();
    } finally { await http.close(); }
  }, 60000);

  it("creates no quote for a terminated quote request, spares a concurrent state read and quotes unchanged later", async () => {
    const http = await financeServer();
    try {
      const baselineState = await http.state("baseline-state");
      const baseline = await http.quote("baseline");
      expect([baselineState.status, baseline.status]).toEqual([200, 200]);
      const before = await balances();

      const hold = await holdTransactions();
      let lost = 0;
      try {
        // Both connections of the small pool are now waiting on the held lock.
        const failed = http.quote("lost");
        const survivor = http.state("survivor");
        const arrival = await interrupt("lost", "terminate");
        lost = arrival.pid;
        expect(await arrival.outcome).toBe("57P01");
        expect(await failed).toEqual({ status: 503, cache: "no-store", body: { error: UNAVAILABLE } });
        const other = await waitFor(() => arrivals.find(a => a.tag === "survivor"), "the concurrent state read");
        expect(other.pid).not.toBe(lost);
        await hold.release();
        // Failed-request isolation: the concurrent read returns the unchanged state.
        expect(await survivor).toEqual(baselineState);
      } finally { await hold.release(); }

      assertPoolSettled();
      expect((small as any)._clients.map((c: any) => c.processID)).not.toContain(lost);
      expect(await assertNoLeftoverTransactions()).not.toContain(lost);
      expect(clientErrors.every(e => /terminat/i.test(e.message))).toBe(true);
      await assertSessionDefaults();
      expect(await quoteRows()).toEqual([baseline.body.quoteId]);
      expect(await balances()).toEqual(before);

      const again = await http.quote("again");
      expect(again.status).toBe(200);
      expect({ ...again.body, quoteId: undefined, expiresAt: undefined }).toEqual({ ...baseline.body, quoteId: undefined, expiresAt: undefined });
      expect((await quoteRows()).sort()).toEqual([baseline.body.quoteId, again.body.quoteId].sort());
      expect(await http.state("after")).toEqual(baselineState);
      assertPoolSettled();
      await assertNoLeftoverTransactions();
    } finally { await http.close(); }
  }, 60000);
});
