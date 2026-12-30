import { beforeAll, afterAll, beforeEach, it, expect, describe } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import pg from "pg";
import {
  createCoordinatorStore, createCoordinatorRunner, CoordinatorInputError, CoordinatorRefusal,
  type CoordinatorStore,
} from "./coordinator-jobs";

// Disposable, socket-only PostgreSQL; never the application database.
const PORT = 55467;
let directory: string, pool: pg.Pool, started = false;
const hostEnv = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NIX_PATH", "NIX_CONFIG"]
  .filter(k => process.env[k]).map(k => [k, process.env[k]!]));
const newPool = () => new pg.Pool({ host: directory, port: PORT, user: userInfo().username, database: "postgres", password: "", max: 6 });

const A = { agentId: "agent_a", displayName: "Agent A", band: "KERNEL", psiChannel: "Ψ(1,1,H)", channelNm: 400, cadenceMs: 60_000 };
const B = { agentId: "agent_b", displayName: "Agent B", band: "KERNEL", psiChannel: "Ψ(2,2,V)", channelNm: 410, cadenceMs: 60_000 };

let store: CoordinatorStore;

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "coordinator-pg-"));
  execFileSync("initdb", ["-D", join(directory, "data"), "-A", "trust", "--no-locale", "-U", userInfo().username], { env: hostEnv, stdio: "pipe" });
  execFileSync("pg_ctl", ["-D", join(directory, "data"), "-l", join(directory, "postgres.log"),
    "-o", `-h '' -k ${directory} -p ${PORT} -c max_connections=20`, "-w", "start"], { env: hostEnv, stdio: "pipe" });
  started = true;
  pool = newPool();
  await pool.query(readFileSync("migrations/20261208_coordinator_jobs.sql", "utf8"));
}, 60_000);

afterAll(async () => {
  await pool?.end();
  if (started) execFileSync("pg_ctl", ["-D", join(directory, "data"), "-m", "immediate", "-w", "stop"], { env: hostEnv, stdio: "pipe" });
  if (directory) rmSync(directory, { recursive: true, force: true });
});

beforeEach(async () => {
  await pool.query("DELETE FROM coordinator_jobs; DELETE FROM coordinator_agents;");
  store = createCoordinatorStore(pool);
  await store.registerAgent(A);
  await store.registerAgent(B);
});

const job = (key: string, extra: Record<string, unknown> = {}) =>
  ({ jobKey: key, kind: "check_health", targetChannel: A.psiChannel, ...extra }) as any;

describe("permanent store", () => {
  it("keeps queued jobs across a restart (new pool, new store, new runner)", async () => {
    await store.enqueue(job("restart-1"));
    const second = newPool();
    try {
      const restarted = createCoordinatorStore(second);
      const runner = createCoordinatorRunner(restarted);
      let ran = 0;
      runner.addWorker({ agentId: A.agentId, leaseMs: 60_000, handler: async () => { ran++; return { kind: "finished", outcome: { checked: 1 } }; } });
      expect(await runner.drain(A.agentId)).toBe(1);
      expect(ran).toBe(1);
      const [stored] = await restarted.listJobs({ agentId: A.agentId });
      expect(stored).toMatchObject({ jobKey: "restart-1", status: "finished", attempts: 1, outcome: { checked: 1 } });
      expect(stored.durationMs).toBeGreaterThanOrEqual(0);
    } finally { await second.end(); }
  });

  it("recovers a job left running by a crashed process once its lease lapses", async () => {
    const queued = await store.enqueue(job("crash-1", { maxAttempts: 2 }));
    const claimed = await store.claimNext(A.agentId, 1_000);
    expect(claimed?.id).toBe(queued!.id);
    await pool.query("UPDATE coordinator_jobs SET lease_until = now() - interval '1 second' WHERE id=$1", [queued!.id]);
    expect(await store.sweep()).toMatchObject({ recovered: 1, expired: 0 });
    // The stale runner can no longer finish the reclaimed job.
    expect(await store.complete(claimed!, {})).toBe(false);
    const again = await store.claimNext(A.agentId, 60_000);
    expect(again).toMatchObject({ id: queued!.id, attempts: 2 });
    expect(await store.complete(again!, {})).toBe(true);
  });

  it("fails a lapsed job with no attempts left instead of rerunning it", async () => {
    const queued = await store.enqueue(job("crash-2"));
    await store.claimNext(A.agentId, 1_000);
    await pool.query("UPDATE coordinator_jobs SET lease_until = now() - interval '1 second' WHERE id=$1", [queued!.id]);
    expect(await store.sweep()).toMatchObject({ recovered: 0, expired: 1 });
    expect(await store.getJob(queued!.id)).toMatchObject({ status: "failed", errorCode: "lease_expired" });
  });
});

describe("no double runs", () => {
  it("refuses a second job with the same unique key", async () => {
    expect(await store.enqueue(job("same"))).not.toBeNull();
    expect(await store.enqueue(job("same"))).toBeNull();
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM coordinator_jobs WHERE job_key='same'");
    expect(rows[0].n).toBe(1);
  });

  it("runs each job exactly once when many runners claim at the same time", async () => {
    for (let i = 0; i < 20; i++) await store.enqueue(job(`race-${i}`));
    const seen: string[] = [];
    const runners = Array.from({ length: 5 }, () => {
      const r = createCoordinatorRunner(createCoordinatorStore(pool));
      r.addWorker({ agentId: A.agentId, leaseMs: 60_000, handler: async j => {
        seen.push(j.id);
        await new Promise(res => setTimeout(res, 5));
        return { kind: "finished" };
      } });
      return r;
    });
    await Promise.all(runners.map(r => r.drain(A.agentId, 50)));
    expect(seen).toHaveLength(20);
    expect(new Set(seen).size).toBe(20);
    expect((await store.summary()).totals.finished).toBe(20);
  });
});

describe("Ψ channel addressing", () => {
  it("only lets the agent registered on the target channel claim its work", async () => {
    await store.enqueue(job("for-a"));
    expect(await store.claimNext(B.agentId, 60_000)).toBeNull();
    expect(await store.claimNext("unregistered_agent", 60_000)).toBeNull();
    expect(await store.claimNext(A.agentId, 60_000)).toMatchObject({ jobKey: "for-a", claimedBy: A.agentId });
  });

  it("stops a released agent from claiming", async () => {
    await store.enqueue(job("released"));
    await store.releaseAgent(A.agentId);
    expect(await store.claimNext(A.agentId, 60_000)).toBeNull();
  });

  it("rejects work addressed to an unknown channel", async () => {
    await expect(store.enqueue({ ...job("nowhere"), targetChannel: "Ψ(9,9,H)" })).rejects.toThrow();
  });

  it("claims by priority, then age", async () => {
    await store.enqueue(job("low", { priority: 9 }));
    await store.enqueue(job("high", { priority: 1 }));
    expect((await store.claimNext(A.agentId, 60_000))?.jobKey).toBe("high");
  });
});

describe("retries and deadlines", () => {
  it("retries a failing job up to its limit, then marks it failed with a fixed code", async () => {
    await store.enqueue(job("flaky", { maxAttempts: 2 }));
    const runner = createCoordinatorRunner(store);
    let calls = 0;
    runner.addWorker({ agentId: A.agentId, leaseMs: 60_000, retryDelayMs: 0, handler: async () => {
      calls++;
      throw new Error("relation users (username)=(private-name) does not exist");
    } });
    expect(await runner.runOne(A.agentId)).toBe("retry");
    expect(await runner.runOne(A.agentId)).toBe("failed");
    expect(await runner.runOne(A.agentId)).toBe("none");
    expect(calls).toBe(2);
    const [failed] = await store.listJobs({ status: "failed" });
    expect(failed).toMatchObject({ attempts: 2, errorCode: "handler_error" });
    expect(JSON.stringify(failed)).not.toContain("private-name");
  });

  it("does not retry an explicit refusal", async () => {
    await store.enqueue(job("refused", { maxAttempts: 3 }));
    const runner = createCoordinatorRunner(store);
    runner.addWorker({ agentId: A.agentId, leaseMs: 60_000, retryDelayMs: 0, handler: async () => {
      throw new CoordinatorRefusal("held_by_financial_policy");
    } });
    expect(await runner.runOne(A.agentId)).toBe("failed");
    expect((await store.listJobs())[0]).toMatchObject({ status: "failed", errorCode: "held_by_financial_policy", attempts: 1 });
  });

  it("never starts a job after its deadline and fails it on sweep", async () => {
    await store.enqueue(job("late", { deadlineAt: new Date(Date.now() - 1_000) }));
    expect(await store.claimNext(A.agentId, 60_000)).toBeNull();
    expect(await store.sweep()).toMatchObject({ deadlines: 1 });
    expect((await store.listJobs())[0]).toMatchObject({ status: "failed", errorCode: "deadline_passed" });
  });

  it("does not schedule a retry beyond the deadline", async () => {
    await store.enqueue(job("tight", { maxAttempts: 3, deadlineAt: new Date(Date.now() + 5_000) }));
    const runner = createCoordinatorRunner(store);
    runner.addWorker({ agentId: A.agentId, leaseMs: 60_000, retryDelayMs: 60_000, handler: async () => { throw new Error("x"); } });
    expect(await runner.runOne(A.agentId)).toBe("failed");
  });

  it("holds future work until its start time", async () => {
    await store.enqueue(job("later", { runAfter: new Date(Date.now() + 60_000) }));
    expect(await store.claimNext(A.agentId, 60_000)).toBeNull();
  });
});

describe("waiting for a person", () => {
  it("stops at a prompt and resumes only after a person acts", async () => {
    const queued = await store.enqueue(job("needs-person"));
    const runner = createCoordinatorRunner(store);
    const resumedFlags: boolean[] = [];
    runner.addWorker({ agentId: A.agentId, leaseMs: 60_000, handler: async j => {
      resumedFlags.push(j.resumedAt !== null);
      return j.resumedAt ? { kind: "finished" } : { kind: "awaiting_person", prompt: "approve_delivery" };
    } });
    expect(await runner.runOne(A.agentId)).toBe("awaiting_person");
    expect(await store.getJob(queued!.id)).toMatchObject({ status: "awaiting_person", personPrompt: "approve_delivery", attempts: 0 });
    // Nothing picks it up until the person acts.
    expect(await runner.drain(A.agentId)).toBe(0);
    expect(await store.cancel("00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(await store.resume(queued!.id)).toMatchObject({ status: "waiting" });
    expect(await runner.runOne(A.agentId)).toBe("finished");
    expect(resumedFlags).toEqual([false, true]);
    expect(await store.resume(queued!.id)).toBeNull();
  });

  it("lets a person cancel waiting work but not finished work", async () => {
    const a = await store.enqueue(job("cancel-me"));
    expect(await store.cancel(a!.id)).toMatchObject({ status: "cancelled" });
    const b = await store.enqueue(job("done"));
    const claimed = await store.claimNext(A.agentId, 60_000);
    await store.complete(claimed!, {});
    expect(await store.cancel(b!.id)).toBeNull();
  });
});

describe("references only", () => {
  it.each([
    [{ username: "alice" }],
    [{ walletAddress: "nx1abc" }],
    [{ note: "wnsp://Ψ(12,3,V)/alice" }],
    [{ contact: "alice@example.com" }],
    [{ detail: "free text with spaces" }],
    [{ nested: { a: 1 } }],
    [{ payloadRef: "x" }],
  ])("refuses %j", async refs => {
    await expect(store.enqueue(job("bad", { refs }))).rejects.toBeInstanceOf(CoordinatorInputError);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM coordinator_jobs");
    expect(rows[0].n).toBe(0);
  });

  it("refuses text outcomes", async () => {
    await store.enqueue(job("outcome"));
    const claimed = await store.claimNext(A.agentId, 60_000);
    await expect(store.complete(claimed!, { summary: "alice" })).rejects.toBeInstanceOf(CoordinatorInputError);
  });

  it("stores plain references", async () => {
    const queued = await store.enqueue(job("good", { refs: { slot: 1700000000000, receiptRef: "rcpt-123", dryRun: true } }));
    expect(queued?.refs).toEqual({ slot: 1700000000000, receiptRef: "rcpt-123", dryRun: true });
  });
});

describe("summary", () => {
  it("reports real counts, timings and which agent is behind", async () => {
    await store.enqueue(job("s1"));
    const c = await store.claimNext(A.agentId, 60_000);
    await store.complete(c!, {});
    await store.enqueue({ ...job("s2"), targetChannel: B.psiChannel, runAfter: new Date(Date.now() - 5 * 60_000) });
    await pool.query("UPDATE coordinator_jobs SET run_after = now() - interval '5 minutes' WHERE job_key='s2'");
    const s = await store.summary();
    expect(s.totals).toMatchObject({ finished: 1, waiting: 1, running: 0, failed: 0 });
    expect(s.last24h.finished).toBe(1);
    expect(s.last24h.avgDurationMs).not.toBeNull();
    const b = s.agents.find(a => a.agentId === B.agentId)!;
    expect(b).toMatchObject({ waiting: 1, overdue: 1, behind: true, behindReason: "overdue_jobs" });
    expect(b.oldestWaitingSeconds).toBeGreaterThanOrEqual(299);
    expect(s.behindAgents).toEqual([B.agentId]);
    expect(s.agents.find(a => a.agentId === A.agentId)).toMatchObject({ finished24h: 1, behind: false });
  });
});
