import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { WlsFileRecords } from "./wls-file-records";
import { WLS_RELAY_LIMITS, type WlsFileRelayCheckpoint } from "./wls-file-relay-policy";
import { WLS_FILE_SOURCE } from "@shared/wls-file-execution";
import {
  RELAY_FIXTURE_STATEMENT_TIMEOUT_MS, provisionRelayPilot, relayLedgerDdl, runRelayDecision,
  type RelayFixtureCommand, type RelayFixtureDecision,
} from "../../../scripts/fixtures/wls-file-relay-postgres";

const hostEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]!]]));
const spawnWorker = promisify(execFile);
const port = 55449;
const users = Array.from({ length: 13 }, () => randomUUID());
const ttl = WLS_RELAY_LIMITS.credentialMs;
const egressMax = WLS_RELAY_LIMITS.egressBytesPerAttempt;
const deny = (reason: string) => ({ ok: false, reason });
let directory: string, pool: pg.Pool, records: WlsFileRecords, pgStartAttempted = false;
let startsAt: number, now: number, sequence = 0;

function pgCtl(...args: string[]) {
  execFileSync("pg_ctl", ["-D", join(directory, "data"), "-t", "10", ...args],
    { env: hostEnv, timeout: 15_000, stdio: "pipe" });
}
function start() {
  pgStartAttempted = true;
  pgCtl("-l", join(directory, "postgres.log"), "-o",
    `-h '' -k '${directory}' -p ${port} -c fsync=on -c synchronous_commit=on`, "-w", "start");
  pool = new pg.Pool({ host: directory, port, user: "fixture", database: "postgres", password: "",
    connectionTimeoutMillis: 5_000 });
  records = new WlsFileRecords(pool);
}
function stop() {
  try {
    pgCtl("-m", "immediate", "-w", "stop");
  } catch (error) {
    try { pgCtl("status"); }
    catch (statusError) {
      if ((statusError as { status?: number }).status === 3) { pgStartAttempted = false; return; }
    }
    throw error;
  }
  pgStartAttempted = false;
}

beforeAll(async () => {
  directory = mkdtempSync("/tmp/wls-relay-ledger-pg-");
  execFileSync("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", "fixture"],
    { env: hostEnv, timeout: 20_000, stdio: "pipe" });
  start();
  expect((await pool.query("SHOW listen_addresses")).rows[0].listen_addresses).toBe("");
  await pool.query("CREATE TABLE users(id varchar PRIMARY KEY, is_active boolean NOT NULL)");
  await pool.query(readFileSync("migrations/20261118_wls_file_operations.sql", "utf8"));
  await pool.query(relayLedgerDdl);
  await pool.query("INSERT INTO users SELECT unnest($1::varchar[]), true", [users]);
});
afterAll(async () => {
  try { await pool?.end(); }
  finally {
    if (pgStartAttempted) stop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});
beforeEach(async () => {
  await pool.query("TRUNCATE fixture_relay_pilot, wls_file_signals, wls_file_operations; UPDATE users SET is_active=true");
  startsAt = Date.now() - 1_000;
  now = startsAt + 60_000;
});

const provision = (budgetMicros = 10_000n) => provisionRelayPilot(pool, {
  startsAt, endsAt: startsAt + WLS_RELAY_LIMITS.pilotMs, allowedUserIds: users.slice(0, -1),
  fixedCostMicros: 100n, attemptCostMicros: 7n, egressMicrosPerGB: 50_000n, budgetMicros,
});
async function operation(sender: number, recipient: number, accepted = true) {
  const id = randomUUID();
  await records.admit(users[sender], users[recipient], WLS_FILE_SOURCE, {
    id, recipient: "wnsp://Ψ(1,2,H)/recipient", size: 4, name: "synthetic.bin", digest: "a".repeat(64),
  }, true);
  if (accepted) await records.accept(users[recipient], id);
  return id;
}
const plan = (actor: number, operationId: string, at = now): RelayFixtureCommand =>
  ({ kind: "plan", actor: users[actor], operationId, now: at });
const egress = (actor: number, operationId: string, bytes: number, at = now): RelayFixtureCommand =>
  ({ kind: "egress", actor: users[actor], operationId, now: at, bytes });

// Each call has a new OS process and DB connection. Nothing is shared in JS memory.
function launch(command: RelayFixtureCommand, replyMode?: "crash-after-commit") {
  const name = `fixture-relay-${++sequence}`;
  const args = ["--import", "tsx", "scripts/fixtures/wls-file-relay-postgres-worker.ts",
    directory, String(port), name, JSON.stringify(command)];
  if (replyMode) args.push(replyMode);
  const done = spawnWorker(process.execPath, args, { env: hostEnv, timeout: RELAY_FIXTURE_STATEMENT_TIMEOUT_MS + 10_000 })
    .then(({ stdout }) => JSON.parse(stdout) as RelayFixtureDecision);
  void done.catch(() => {}); // Failures still reject when awaited after releasing test locks.
  return { name, done };
}
const worker = (command: RelayFixtureCommand) => launch(command).done;

async function waitForBlocked(names: string[], blockerPid?: number) {
  const deadline = performance.now() + 8_000;
  while (performance.now() < deadline) {
    const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE application_name = ANY($1::text[])
        AND CASE WHEN $2::int IS NULL THEN cardinality(pg_blocking_pids(pid)) > 0
                 ELSE $2::int = ANY(pg_blocking_pids(pid)) END`, [names, blockerPid ?? null]);
    if (rows[0].n === names.length) return;
    await delay(20);
  }
  throw new Error("Expected the fixture workers to be blocked in PostgreSQL");
}
async function underLock<T>(sql: string, params: unknown[], run: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(sql, params);
    const result = await run(c);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally { c.release(); }
}
const pilotLock = "SELECT 1 FROM fixture_relay_pilot WHERE singleton FOR UPDATE";
async function race(commands: RelayFixtureCommand[]) {
  const jobs = await underLock(pilotLock, [], async () => {
    const contenders = commands.map(command => launch(command));
    await waitForBlocked(contenders.map(job => job.name));
    return contenders;
  });
  return Promise.all(jobs.map(job => job.done));
}
async function checkpoint() {
  const { rows } = await pool.query<{ checkpoint: WlsFileRelayCheckpoint }>(
    "SELECT checkpoint FROM fixture_relay_pilot WHERE singleton");
  return rows[0].checkpoint;
}

it("requires canonical recipient acceptance and account eligibility, with no dormant pilot created by a worker", async () => {
  const id = await operation(0, 1, false);
  expect(await worker(plan(0, id))).toEqual(deny("pilot_unavailable"));
  expect((await pool.query("SELECT 1 FROM fixture_relay_pilot")).rowCount).toBe(0);
  await provision();
  await expect(records.accept(users[0], id)).rejects.toThrow("Request cannot be accepted");
  expect(await worker(plan(0, id))).toEqual(deny("ineligible"));
  const accepted = await records.accept(users[1], id);
  expect((await records.accept(users[1], id)).acceptedAt).toBe(accepted.acceptedAt);
  expect(await worker(plan(2, id))).toEqual(deny("ineligible"));
  const notAllowed = await operation(2, users.length - 1);
  expect(await worker(plan(2, notAllowed))).toEqual(deny("ineligible"));
  expect(await worker(plan(0, id))).toEqual({ ok: true, credential: {
    scope: "offline-wls-file-relay", operationId: id, participantId: users[0], expiresAt: now + ttl,
  } });
  expect(await worker(egress(1, id, 1))).toEqual(deny("no_grant"));
  await records.verify(users[1], id, "a".repeat(64), 4);
  expect(await worker(egress(0, id, 1))).toEqual(deny("ineligible"));
  expect(await worker(plan(1, id))).toEqual(deny("ineligible"));
});

it("rechecks cancellation and both account rows inside admission after PostgreSQL lock waits", async () => {
  await provision();
  const cancelled = await operation(0, 1);
  const queued = await underLock(pilotLock, [], async () => {
    const job = launch(plan(0, cancelled));
    await waitForBlocked([job.name]);
    await records.cancel(users[1], cancelled);
    return job;
  });
  expect(await queued.done).toEqual(deny("ineligible"));
  const id = await operation(0, 1);
  for (const account of [0, 1]) {
    const queued = await underLock("UPDATE users SET is_active=false WHERE id=$1", [users[account]], async () => {
      const job = launch(plan(0, id));
      await waitForBlocked([job.name]);
      return job;
    });
    expect(await queued.done).toEqual(deny("ineligible"));
    await pool.query("UPDATE users SET is_active=true WHERE id=$1", [users[account]]);
  }
  expect((await checkpoint()).attempts).toEqual([]);
  const operationLocked = await underLock("SELECT 1 FROM wls_file_operations WHERE id=$1 FOR UPDATE", [id], async () => {
    const job = launch(plan(0, id));
    await waitForBlocked([job.name]);
    return job;
  });
  expect(await operationLocked.done).toMatchObject({ ok: true });
  await pool.query("UPDATE users SET is_active=false WHERE id=$1", [users[1]]);
  expect(await worker(egress(0, id, 1))).toEqual(deny("ineligible"));
  expect((await checkpoint()).attempts[0][1].egressBytes).toBe(0);
});

it("leaves the relay budget untouched on account lock timeout and admits a retry after release", async () => {
  await provision(160n); // Exactly one attempt fits.
  const id = await operation(0, 1);
  const other = await operation(2, 3);
  const before = await checkpoint();
  await underLock("SELECT 1 FROM users WHERE id=$1 FOR UPDATE", [users[1]], async c => {
    const { rows: [{ pid }] } = await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    const job = launch(plan(0, id));
    await waitForBlocked([job.name], pid);
    // Keep the recipient row locked until PostgreSQL cancels the waiting statement.
    await expect(job.done).rejects.toMatchObject({
      code: 1, signal: null, stdout: "",
      stderr: expect.stringMatching(/canceling statement due to statement timeout[\s\S]*\bcode: '57014'/),
    });
    expect(await checkpoint()).toEqual(before);
  });

  expect(await worker(plan(0, id))).toEqual({ ok: true, credential: {
    scope: "offline-wls-file-relay", operationId: id, participantId: users[0], expiresAt: now + ttl,
  } });
  expect(await worker(plan(2, other))).toEqual(deny("budget"));
  expect((await checkpoint()).attempts).toEqual([[id, expect.objectContaining({
    plannedFor: [users[0]], expiresAt: now + ttl, egressBytes: 0,
  })]]);
});

it("admits only one cross-role contender and reserves the unclaimed participant's slot", async () => {
  await provision();
  const ids = [await operation(0, 1), await operation(2, 0)];
  const decisions = await race([plan(0, ids[0]), plan(2, ids[1])]);
  expect(decisions.filter(decision => decision.ok)).toHaveLength(1);
  expect(decisions.filter(decision => !decision.ok)).toEqual([deny("user_capacity")]);
  const winner = decisions.findIndex(decision => decision.ok);
  expect((await checkpoint()).attempts.map(([id]) => id)).toEqual([ids[winner]]);
  const unclaimed = winner === 0 ? 1 : 0;
  const next = await operation(3, unclaimed);
  expect(await worker(plan(3, next, now + ttl - 1))).toEqual(deny("user_capacity"));
  expect(await worker(plan(3, next, now + ttl))).toMatchObject({ ok: true });
});

it("preserves the four-attempt global capacity across disjoint workers and replacement processes", async () => {
  await provision();
  const ids = await Promise.all(Array.from({ length: 5 }, (_, i) => operation(i * 2, i * 2 + 1)));
  const decisions = await race(ids.map((id, i) => plan(i * 2, id)));
  expect(decisions.filter(decision => decision.ok)).toHaveLength(4);
  expect(decisions.filter(decision => !decision.ok)).toEqual([deny("global_capacity")]);
  expect((await checkpoint()).attempts).toHaveLength(4);
  const loser = decisions.findIndex(decision => !decision.ok);
  expect(await worker(plan(loser * 2, ids[loser], now + ttl - 1))).toEqual(deny("global_capacity"));
  expect(await worker(plan(loser * 2, ids[loser], now + ttl))).toMatchObject({ ok: true });
});

it("makes one exact budget reservation, shares its deadline, and never refunds or renews it on restart", async () => {
  await provision(160n); // 100 fixed + 7 per attempt + 53 rounded egress microdollars.
  const ids = [await operation(0, 1), await operation(2, 3)];
  const decisions = await race([plan(0, ids[0]), plan(2, ids[1])]);
  expect(decisions.filter(decision => decision.ok)).toHaveLength(1);
  expect(decisions.filter(decision => !decision.ok)).toEqual([deny("budget")]);
  const winner = decisions.findIndex(decision => decision.ok), loser = 1 - winner, id = ids[winner];
  expect(await worker(plan(winner * 2, id, now + 1))).toEqual(decisions[winner]);
  expect(await worker(plan(winner * 2 + 1, id, now + 2))).toMatchObject({
    ok: true, credential: { operationId: id, participantId: users[winner * 2 + 1], expiresAt: now + ttl },
  });
  expect(await worker(egress(winner * 2, id, 1, now + 2))).toEqual({ ok: true });
  expect(await worker(plan(winner * 2, id, now + ttl))).toEqual(deny("expired"));
  expect(await worker(plan(winner * 2, id, now + ttl - 1))).toEqual(deny("pilot_unavailable"));
  expect(await worker(plan(loser * 2, ids[loser], now + ttl))).toEqual(deny("budget"));
  await records.cancel(users[winner * 2], id);
  expect(await worker(plan(loser * 2, ids[loser], now + ttl + 1))).toEqual(deny("budget"));
  expect((await checkpoint()).attempts).toEqual([[id, expect.objectContaining({ expiresAt: now + ttl, egressBytes: 1 })]]);
});

it("persists the 32-attempt lifetime limit after all active slots expire", async () => {
  await provision();
  for (let offset = 0; offset < WLS_RELAY_LIMITS.attemptsGlobal; offset += 4) {
    const at = now + (offset / 4) * ttl;
    vi.setSystemTime(at); // Only the fixture caller's recorded acceptance time is synthetic.
    try {
      const ids = await Promise.all(Array.from({ length: 4 }, (_, i) => operation(i * 2, i * 2 + 1)));
      const decisions = await Promise.all(ids.map((id, i) => runRelayDecision(pool, plan(i * 2, id, at))));
      expect(decisions.every(decision => decision.ok)).toBe(true);
    } finally { vi.useRealTimers(); }
  }
  const id = await operation(8, 9, false);
  const at = now + 8 * ttl;
  vi.setSystemTime(at);
  try { await records.accept(users[9], id); } finally { vi.useRealTimers(); }
  expect(await worker(plan(8, id, at))).toEqual(deny("attempt_limit"));
  expect((await checkpoint()).attempts).toHaveLength(32);
});

it("does not return or reserve a plan if the database rejects commit", async () => {
  await provision(160n);
  const id = await operation(0, 1);
  await pool.query(`CREATE FUNCTION fixture_fail_relay_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic relay commit failure'; END; $$;
    CREATE CONSTRAINT TRIGGER fixture_fail_relay_commit AFTER UPDATE ON fixture_relay_pilot
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fixture_fail_relay_commit()`);
  try {
    await expect(worker(plan(0, id))).rejects.toMatchObject({
      stdout: "", stderr: expect.stringContaining("synthetic relay commit failure"),
    });
    expect((await checkpoint()).attempts).toEqual([]);
  } finally {
    await pool.query("DROP TRIGGER fixture_fail_relay_commit ON fixture_relay_pilot; DROP FUNCTION fixture_fail_relay_commit()");
  }
  expect(await worker(plan(0, id))).toMatchObject({ ok: true });
});

it("recovers the original relay deadline without reserving twice after a lost commit reply", async () => {
  await provision(160n); // Budget for exactly one reservation.
  const id = await operation(0, 1);
  const expiresAt = now + ttl;
  await expect(launch(plan(0, id), "crash-after-commit").done).rejects.toMatchObject({
    signal: "SIGKILL", killed: false, stdout: "",
  });

  // Read the committed reservation on the test process's separate connection, before retrying.
  const committed = await checkpoint();
  expect(committed.attempts).toEqual([[id, expect.objectContaining({
    senderId: users[0], recipientId: users[1], expiresAt, plannedFor: [users[0]], egressBytes: 0,
  })]]);

  const retryAt = now + 1_000;
  expect(await worker(plan(0, id, retryAt))).toEqual({ ok: true, credential: {
    scope: "offline-wls-file-relay", operationId: id, participantId: users[0], expiresAt,
  } });
  expect(await checkpoint()).toEqual({ ...committed, lastTime: retryAt });
});

it("meters combined usage atomically and retains the emergency stop after PostgreSQL crash recovery", async () => {
  await provision();
  const id = await operation(0, 1), other = await operation(2, 3);
  const plans = await race([plan(0, id), plan(1, id)]);
  expect(plans).toEqual([0, 1].map(i => ({ ok: true, credential: {
    scope: "offline-wls-file-relay", operationId: id, participantId: users[i], expiresAt: now + ttl,
  } })));
  const bytes = egressMax / 2 + 1;
  const usage = await race([egress(0, id, bytes), egress(1, id, bytes)]);
  expect(usage.filter(decision => decision.ok)).toHaveLength(1);
  expect(usage.filter(decision => !decision.ok)).toEqual([deny("egress_limit")]);
  expect(await worker(egress(0, id, egressMax - bytes))).toEqual({ ok: true });
  expect(await worker(egress(1, id, 1))).toEqual(deny("egress_limit"));
  expect(await worker({ kind: "stop" })).toEqual({ ok: true });
  const stopped = await checkpoint();
  expect(stopped.stopped).toBe(true);
  expect(stopped.attempts).toEqual([[id, expect.objectContaining({ egressBytes: egressMax })]]);
  await pool.end();
  stop(); // Immediate stop forces recovery instead of a graceful shutdown/checkpoint.
  start();
  expect(await checkpoint()).toEqual(stopped);
  await expect(provision(1_000_000n)).rejects.toMatchObject({ code: "23505" });
  expect(await worker(plan(2, other))).toEqual(deny("pilot_unavailable"));
  expect(await worker(plan(1, id))).toEqual(deny("pilot_unavailable"));
  expect(await worker(egress(0, id, 1))).toEqual(deny("pilot_unavailable"));
  expect(await checkpoint()).toEqual(stopped);
});
