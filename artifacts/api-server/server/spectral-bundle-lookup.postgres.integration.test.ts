import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { SQL } from "drizzle-orm";
import * as schema from "@shared/schema";
import { createSpectralBundleHandler } from "./spectral-bundle-create-handler";

const fixture = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", () => ({
  db: new Proxy({}, { get: (_target, key) => {
    const value = fixture.db[key];
    return typeof value === "function" ? value.bind(fixture.db) : value;
  } }),
}));

const indexName = "audit_logs_bundle_intent_idx";
const migration = readFileSync("migrations/20261117_spectral_bundle_receipt_lookup.sql", "utf8");
const key = "00000000-0000-4000-8000-000000000001";
const absentKey = "00000000-0000-4000-8000-000000000000";
const response = { ok: true, requestId: key, receiptId: "synthetic-receipt", bundle: { id: "synthetic-bundle" } };
let directory: string, started = false, pool: pg.Pool;
let lookup: { sql: string; params: unknown[] };
// Deliberately no application configuration or provider credentials inherited by
// PostgreSQL. The client is socket-only, with no environment connection fallback.
const toolEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LD_LIBRARY_PATH", "LANG"]
  .filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]!]));
const command = (bin: string, args: string[]) =>
  execFileSync(bin, args, { env: toolEnv, stdio: "pipe", timeout: 60_000 });

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "wnsp-bundle-lookup-"));
  command("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username]);
  command("pg_ctl", ["-D", join(directory, "data"), "-l", join(directory, "postgres.log"),
    "-o", `-h '' -k ${directory} -p 55442 -c max_connections=24`, "-w", "start"]);
  started = true;
  pool = new pg.Pool({ host: directory, port: 55442, user: userInfo().username,
    database: "postgres", password: "", max: 10, statement_timeout: 30_000 });
  fixture.db = drizzle(pool, { schema, logger: { logQuery(sql, params) {
    if (sql.startsWith("select ") && sql.includes('from "audit_logs"')) lookup = { sql, params };
  } } });
  // Actual schema columns/defaults; no app startup, copied tables or app DB.
  const dialect = new PgDialect();
  const literal = (value: any): string => typeof value === "string"
    ? `'${value.replaceAll("'", "''")}'` : String(value);
  for (const table of [schema.users, schema.wallets, schema.auditLogs]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      let defaults = "";
      if (column.default !== undefined) {
        if (column.default instanceof SQL) {
          const query = dialect.sqlToQuery(column.default);
          defaults = " DEFAULT " + query.sql.replace(/\$(\d+)/g, (_s, n) => literal(query.params[Number(n) - 1]));
        } else defaults = " DEFAULT " + literal(column.default);
      }
      return `"${column.name}" ${column.getSQLType()}${column.primary ? " PRIMARY KEY" : ""}${column.notNull ? " NOT NULL" : ""}${defaults}`;
    });
    await pool.query(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
  }
  await pool.query(`INSERT INTO users(id,username,password_hash) VALUES
    ('account','synthetic-account','synthetic-only'),('other','synthetic-other','synthetic-only');
    INSERT INTO wallets(id,user_id,address,balance,locked_balance)
    VALUES('wallet','account','synthetic-address',0,0);
    CREATE INDEX audit_logs_user_id_idx ON audit_logs(user_id);
    CREATE INDEX audit_logs_action_idx ON audit_logs(action);
    CREATE INDEX audit_logs_created_at_idx ON audit_logs(created_at);
    INSERT INTO audit_logs(id,user_id,action,resource,details)
    SELECT md5(i::text), CASE WHEN i <= 300000 THEN 'account' ELSE 'other' END,
      CASE WHEN i <= 200000 OR i > 800000 THEN 'spectral_bundle_nxt_posted' ELSE 'synthetic_noise' END,
      'synthetic-history', jsonb_build_object('requestId',md5(('intent-'||i)::text),
        'padding',repeat('synthetic-only-',20),'historicalMarker',i)
    FROM generate_series(1,1000000) i;
    ANALYZE audit_logs`);
  // Near matches must not supply the account-bound durable response.
  for (const [id, user, action] of [
    ["decoy-user", "other", "spectral_bundle_nxt_posted"],
    ["decoy-action", "account", "synthetic_noise"],
    ["receipt", "account", "spectral_bundle_nxt_posted"],
  ]) await pool.query(`INSERT INTO audit_logs(id,user_id,action,resource,details) VALUES($1,$2,$3,'synthetic',$4)`,
    [id, user, action, JSON.stringify({ requestId: key, payload: { nxtUnits: "1000000000", runesAmount: 0, satsAmount: 0 },
      response: id === "receipt" ? response : { wrong: id } })]);
  await pool.query("ANALYZE audit_logs");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network/provider access forbidden"); }));
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await pool?.end();
  if (started) command("pg_ctl", ["-D", join(directory, "data"), "-m", "immediate", "-w", "stop"]);
  if (directory) rmSync(directory, { recursive: true, force: true });
});

async function replay(amount = "10") {
  let status = 200, body: any;
  const req = { user: { id: "account" }, get: () => key, body: { nxtAmount: amount } };
  const res = { setHeader() {}, status(code: number) { status = code; return this; }, json(value: unknown) { body = value; return this; } };
  await createSpectralBundleHandler(pool)(req as any, res as any);
  return { status, body };
}

const nodes = (plan: any): any[] => [plan, ...(plan.Plans ?? []).flatMap(nodes)];
async function plans() {
  const results: Record<string, any> = {};
  for (const [name, requestId] of [["hit", key], ["miss", absentKey]]) {
    const params = [...lookup.params];
    params[params.indexOf(key)] = requestId;
    const result = await pool.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + lookup.sql, params);
    results[name] = result.rows[0]["QUERY PLAN"][0];
  }
  return results;
}

// Measure queued account-row acquisition separately from receipt-query time.
// A real blocker ensures every request has queued before release; no sleeps or
// disabled planner options can manufacture the before/after result.
async function contention() {
  const blocker = await pool.connect();
  const observer = await pool.connect();
  const samples: Array<{ waitMs: number; lookupMs: number; heldMs: number }> = [];
  let completed: Promise<void[]> | undefined;
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM users WHERE id='account' FOR UPDATE");
    const jobs = Array.from({ length: 8 }, async () => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const start = performance.now();
        await client.query("SELECT id FROM users WHERE id='account' FOR UPDATE");
        const acquired = performance.now();
        const result = await client.query(lookup.sql, lookup.params);
        const found = performance.now();
        expect(result.rows[0].details.response).toEqual(response);
        await client.query("COMMIT");
        samples.push({ waitMs: acquired - start, lookupMs: found - acquired, heldMs: performance.now() - acquired });
      } finally { await client.query("ROLLBACK"); client.release(); }
    });
    completed = Promise.all(jobs);
    // Catch worker failures without leaving an unhandled rejection while polling.
    void completed.catch(() => {});
    const deadline = performance.now() + 10_000;
    while (true) {
      const { rows } = await observer.query(`SELECT count(*)::int n FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT id FROM users%'`);
      if (rows[0].n === 8) break;
      if (performance.now() > deadline) throw new Error("Eight account waiters never queued");
    }
    const release = performance.now();
    await blocker.query("COMMIT");
    await completed;
    return { drainMs: performance.now() - release, samples };
  } finally {
    // Release the queue even on an assertion/deadline failure, and settle all
    // clients before teardown tries to close the fixture pool.
    await blocker.query("ROLLBACK");
    await completed?.catch(() => {});
    blocker.release(); observer.release();
  }
}

async function fingerprint() {
  return (await pool.query(`SELECT count(*)::text n,
    sum(hashtextextended(row_to_json(a)::text,0)::numeric)::text fingerprint FROM audit_logs a`)).rows[0];
}

it("measures million-row plans and lock queues, preserving exact durable replay", async () => {
  expect((await pool.query("SHOW listen_addresses")).rows[0].listen_addresses).toBe("");
  expect(await replay()).toEqual({ status: 200, body: response });
  expect(lookup.params).toEqual(["account", key]);
  const beforeRows = await fingerprint();
  const before = { plans: await plans(), contention: await contention() };
  // Apply the actual standalone concurrent migration, twice to test reruns.
  await pool.query(migration);
  await pool.query(migration);
  const after = { plans: await plans(), contention: await contention() };
  for (const name of ["hit", "miss"]) {
    const baseline = before.plans[name].Plan;
    const indexed = after.plans[name].Plan;
    expect(nodes(baseline).some(n => (n["Rows Removed by Filter"] ?? 0) >= 100_000)).toBe(true);
    expect(nodes(indexed).some(n => n["Index Name"] === indexName)).toBe(true);
    expect(indexed["Shared Hit Blocks"] + indexed["Shared Read Blocks"])
      .toBeLessThan((baseline["Shared Hit Blocks"] + baseline["Shared Read Blocks"]) / 10);
  }
  // Validate metadata and schema parity, not only one lucky query plan.
  const config = getTableConfig(schema.auditLogs).indexes.find(i => i.config.name === indexName)!.config;
  expect(config.unique).toBe(false);
  const dialect = new PgDialect();
  expect(dialect.sqlToQuery(config.where!).sql).toBe(`"audit_logs"."action" = 'spectral_bundle_nxt_posted'`);
  expect((config.columns[0] as any).name).toBe("user_id");
  expect(dialect.sqlToQuery(config.columns[1] as SQL).sql).toBe(`("audit_logs"."details"->>'requestId')`);
  const metadata = (await pool.query(`SELECT indisvalid,indisunique,pg_get_indexdef(indexrelid) definition,
    pg_relation_size(indexrelid)::text bytes FROM pg_index WHERE indexrelid=$1::regclass`, [indexName])).rows[0];
  expect(metadata).toMatchObject({ indisvalid: true, indisunique: false });
  expect(metadata.definition).toContain("(details ->> 'requestId'::text)");
  // Fixed action predicate must work under generic plans as well as unnamed
  // custom plans. Only the account and request ID are parameters.
  const client = await pool.connect();
  try {
    await client.query("SET plan_cache_mode=force_generic_plan");
    await client.query("PREPARE bundle_lookup(varchar,text) AS " + lookup.sql);
    const result = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
      EXECUTE bundle_lookup('account','${key}')`);
    expect(nodes(result.rows[0]["QUERY PLAN"][0].Plan).some(n => n["Index Name"] === indexName)).toBe(true);
  } finally { await client.query("DEALLOCATE ALL"); await client.query("RESET plan_cache_mode"); client.release(); }
  expect(await replay("10.00000000")).toEqual({ status: 200, body: response });
  expect((await replay("10.00000001")).status).toBe(409);
  await pool.query("UPDATE users SET withdrawals_blocked=true WHERE id='account'");
  expect((await replay()).status).toBe(200); // read-only committed outcome, not new spending
  await pool.query("UPDATE users SET withdrawals_blocked=false WHERE id='account'; UPDATE wallets SET locked_balance=1 WHERE id='wallet'");
  expect((await replay()).status).toBe(200);
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(await fingerprint()).toEqual(beforeRows);
  const evidence = {
    postgres: (await pool.query("SELECT version()")).rows[0].version,
    rows: beforeRows.n, workload: "300k target-account rows, 400k bundle actions, 1m total; 8 queued retries",
    index: metadata, before, after,
    note: "Local synthetic measurements, not production throughput. Cache state differs across phases; migration itself warms pages. No timing thresholds; buffer/plan assertions only.",
  };
  mkdirSync("generated-artifacts", { recursive: true });
  writeFileSync("generated-artifacts/spectral-bundle-lookup.json", JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
}, 120_000);
