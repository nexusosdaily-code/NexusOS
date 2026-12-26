/**
 * Coordinator job system — the one place ecosystem work is queued, carried
 * out and monitored.
 *
 * Founder rule: agents only conduct work (prepare, check, deliver, notify,
 * hand off). They never decide, approve, sign, move money, publish or change
 * rules. When a step needs a person the job stops in `awaiting_person` and
 * resumes only after an authorised person acts.
 *
 * Guarantees:
 *  - Jobs live in PostgreSQL and survive restarts (running jobs whose lease
 *    expires are recovered by the sweeper).
 *  - `job_key` is unique, so the same piece of work can never be queued twice.
 *  - A claim is a single `FOR UPDATE SKIP LOCKED` update, so one job runs once;
 *    completion is bound to the claiming agent and attempt number, so a stale
 *    runner cannot finish a job that was reclaimed.
 *  - Work addressed to a Ψ channel is only claimed by the agent registered on
 *    that channel.
 *  - Job records carry references only; identities, wave addresses and
 *    free-text content are refused before they reach the database.
 */
import { randomUUID } from "node:crypto";
import type { CoordinatorJobStatus } from "@shared/coordinator-db-schema";

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
}

export type JobRefs = Record<string, string | number | boolean>;

export interface CoordinatorAgentSpec {
  agentId: string;
  displayName: string;
  band: string;
  psiChannel: string;
  channelNm: number;
  cadenceMs?: number | null;
}

export interface EnqueueInput {
  jobKey: string;
  kind: string;
  targetChannel: string;
  priority?: number;
  deadlineAt?: Date | null;
  runAfter?: Date | null;
  maxAttempts?: number;
  refs?: JobRefs;
}

export interface CoordinatorJob {
  id: string;
  jobKey: string;
  kind: string;
  targetChannel: string;
  status: CoordinatorJobStatus;
  priority: number;
  refs: JobRefs;
  deadlineAt: string | null;
  runAfter: string;
  attempts: number;
  maxAttempts: number;
  claimedBy: string | null;
  leaseUntil: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  outcome: Record<string, number | boolean> | null;
  errorCode: string | null;
  personPrompt: string | null;
  resumedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Reference-only validation ────────────────────────────────────────────────

const KEY_PATTERN = /^[a-z][a-zA-Z0-9_]{0,39}$/;
// Plain ASCII tokens only: no spaces, "@", "/", Ψ or other free text, so
// usernames-in-sentences, emails, wave addresses (wnsp://Ψ(...)) and message
// bodies cannot be stored.
const VALUE_PATTERN = /^[A-Za-z0-9:_.\-]{1,128}$/;
const FORBIDDEN_KEY_PARTS = [
  "user", "name", "email", "phone", "address", "wallet", "identity", "wave",
  "payload", "content", "message", "body", "text", "secret", "token", "password",
  "pin", "mnemonic", "seed", "private", "ip",
];
const CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * A handler's explicit refusal to conduct the work (for example, a financial
 * job while the verification hold is in force). Never retried.
 */
export class CoordinatorRefusal extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "CoordinatorRefusal";
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(code)) throw new Error("refusal code must be a fixed code");
  }
}

export class CoordinatorInputError extends Error {
  constructor(message: string) { super(message); this.name = "CoordinatorInputError"; }
}

export function assertReferenceOnly(refs: unknown, label = "refs"): JobRefs {
  if (refs === undefined || refs === null) return {};
  if (typeof refs !== "object" || Array.isArray(refs)) throw new CoordinatorInputError(`${label} must be an object of references`);
  const entries = Object.entries(refs as Record<string, unknown>);
  if (entries.length > 16) throw new CoordinatorInputError(`${label} may hold at most 16 references`);
  const out: JobRefs = {};
  for (const [key, value] of entries) {
    if (!KEY_PATTERN.test(key)) throw new CoordinatorInputError(`${label} key is not a reference name`);
    const lower = key.toLowerCase();
    const words = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split("_");
    // Long parts match anywhere ("walletAddress", "username"); short ones
    // ("ip", "pin") only as whole words so "receiptRef" stays allowed.
    if (FORBIDDEN_KEY_PARTS.some(part => part.length >= 4 ? lower.includes(part) : words.includes(part))) {
      throw new CoordinatorInputError(`${label} may not carry identities or private content`);
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new CoordinatorInputError(`${label} numbers must be finite`);
      out[key] = value;
    } else if (typeof value === "boolean") {
      out[key] = value;
    } else if (typeof value === "string") {
      if (!VALUE_PATTERN.test(value)) throw new CoordinatorInputError(`${label} values must be plain reference tokens`);
      out[key] = value;
    } else {
      throw new CoordinatorInputError(`${label} values must be references, not nested content`);
    }
  }
  return out;
}

export function assertOutcome(outcome: unknown): Record<string, number | boolean> {
  const refs = assertReferenceOnly(outcome, "outcome");
  for (const value of Object.values(refs)) {
    if (typeof value === "string") throw new CoordinatorInputError("outcome holds counts and flags only");
  }
  return refs as Record<string, number | boolean>;
}

function assertCode(code: string, label: string): string {
  if (!CODE_PATTERN.test(code)) throw new CoordinatorInputError(`${label} must be a fixed code`);
  return code;
}

function assertJobKey(key: string): string {
  if (typeof key !== "string" || !VALUE_PATTERN.test(key)) throw new CoordinatorInputError("jobKey must be a plain reference token");
  return key;
}

/** A fixed error code; never the error message, which may quote stored values. */
export function errorCodeFor(err: unknown): string {
  if (err instanceof CoordinatorRefusal) return err.code;
  if (err instanceof CoordinatorInputError) return "invalid_reference";
  const name = (err as any)?.name;
  if (name === "AbortError" || name === "TimeoutError") return "handler_timeout";
  return "handler_error";
}

// ── Store ────────────────────────────────────────────────────────────────────

const JOB_COLUMNS = `id, job_key AS "jobKey", kind, target_channel AS "targetChannel", status, priority, refs,
  deadline_at AS "deadlineAt", run_after AS "runAfter", attempts, max_attempts AS "maxAttempts",
  claimed_by AS "claimedBy", lease_until AS "leaseUntil", started_at AS "startedAt", finished_at AS "finishedAt",
  duration_ms AS "durationMs", outcome, error_code AS "errorCode", person_prompt AS "personPrompt",
  resumed_at AS "resumedAt", created_at AS "createdAt", updated_at AS "updatedAt"`;

function toIso(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapJob(row: any): CoordinatorJob {
  return {
    ...row,
    deadlineAt: toIso(row.deadlineAt), runAfter: toIso(row.runAfter)!, leaseUntil: toIso(row.leaseUntil),
    startedAt: toIso(row.startedAt), finishedAt: toIso(row.finishedAt), resumedAt: toIso(row.resumedAt),
    createdAt: toIso(row.createdAt)!, updatedAt: toIso(row.updatedAt)!,
  };
}

export interface AgentBacklog {
  agentId: string;
  displayName: string;
  psiChannel: string;
  band: string;
  cadenceMs: number | null;
  active: boolean;
  waiting: number;
  running: number;
  awaitingPerson: number;
  finished24h: number;
  failed24h: number;
  overdue: number;
  oldestWaitingSeconds: number | null;
  lastFinishedAt: string | null;
  avgDurationMs24h: number | null;
  behind: boolean;
  behindReason: "overdue_jobs" | "no_recent_finish" | null;
}

export interface CoordinatorSummary {
  generatedAt: string;
  totals: Record<CoordinatorJobStatus, number>;
  last24h: { finished: number; failed: number; avgDurationMs: number | null; p95DurationMs: number | null };
  agents: AgentBacklog[];
  behindAgents: string[];
}

export function createCoordinatorStore(db: Queryable) {
  async function registerAgent(spec: CoordinatorAgentSpec): Promise<void> {
    await db.query(
      `INSERT INTO coordinator_agents(agent_id, display_name, band, psi_channel, channel_nm, cadence_ms, active)
       VALUES($1,$2,$3,$4,$5,$6,true)
       ON CONFLICT (agent_id) DO UPDATE SET display_name=EXCLUDED.display_name, band=EXCLUDED.band,
         psi_channel=EXCLUDED.psi_channel, channel_nm=EXCLUDED.channel_nm, cadence_ms=EXCLUDED.cadence_ms,
         active=true, updated_at=now()`,
      [spec.agentId, spec.displayName, spec.band, spec.psiChannel, spec.channelNm, spec.cadenceMs ?? null],
    );
  }

  async function releaseAgent(agentId: string): Promise<boolean> {
    const r = await db.query(`UPDATE coordinator_agents SET active=false, updated_at=now() WHERE agent_id=$1`, [agentId]);
    return (r.rowCount ?? 0) > 0;
  }

  /** Inserts once per job key; returns null if the key already exists. */
  async function enqueue(input: EnqueueInput): Promise<CoordinatorJob | null> {
    const priority = input.priority ?? 5;
    const maxAttempts = input.maxAttempts ?? 1;
    if (!Number.isInteger(priority) || priority < 1 || priority > 10) throw new CoordinatorInputError("priority must be 1–10");
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new CoordinatorInputError("maxAttempts must be 1–10");
    const refs = assertReferenceOnly(input.refs);
    const r = await db.query(
      `INSERT INTO coordinator_jobs(id, job_key, kind, target_channel, priority, refs, deadline_at, run_after, max_attempts)
       VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,COALESCE($8, now()),$9)
       ON CONFLICT (job_key) DO NOTHING
       RETURNING ${JOB_COLUMNS}`,
      [randomUUID(), assertJobKey(input.jobKey), assertCode(input.kind, "kind"), input.targetChannel, priority,
        JSON.stringify(refs), input.deadlineAt ?? null, input.runAfter ?? null, maxAttempts],
    );
    return r.rows[0] ? mapJob(r.rows[0]) : null;
  }

  /**
   * Claims the next waiting job addressed to the agent's own Ψ channel.
   * Only an active agent registered on that channel can claim it.
   */
  async function claimNext(agentId: string, leaseMs: number): Promise<CoordinatorJob | null> {
    const r = await db.query(
      `UPDATE coordinator_jobs j
         SET status='running', attempts=j.attempts+1, claimed_by=$1, started_at=now(),
             lease_until=now() + ($2::int * interval '1 millisecond'), updated_at=now()
       WHERE j.status='waiting' AND j.id = (
         SELECT c.id FROM coordinator_jobs c
         JOIN coordinator_agents a ON a.psi_channel=c.target_channel AND a.agent_id=$1 AND a.active
         WHERE c.status='waiting' AND c.run_after<=now() AND (c.deadline_at IS NULL OR c.deadline_at>now())
         ORDER BY c.priority, c.created_at
         FOR UPDATE OF c SKIP LOCKED
         LIMIT 1)
       RETURNING ${JOB_COLUMNS}`,
      [agentId, Math.max(1_000, Math.floor(leaseMs))],
    );
    return r.rows[0] ? mapJob(r.rows[0]) : null;
  }

  const owned = `id=$1 AND status='running' AND claimed_by=$2 AND attempts=$3`;

  async function complete(job: CoordinatorJob, outcome: unknown = {}): Promise<boolean> {
    const r = await db.query(
      `UPDATE coordinator_jobs SET status='finished', finished_at=now(), lease_until=NULL, error_code=NULL,
         duration_ms=GREATEST(0, (EXTRACT(EPOCH FROM (now()-started_at))*1000)::int), outcome=$4::jsonb, updated_at=now()
       WHERE ${owned}`,
      [job.id, job.claimedBy, job.attempts, JSON.stringify(assertOutcome(outcome))],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /** Retries while attempts remain and the deadline has not passed; otherwise fails. */
  async function fail(job: CoordinatorJob, code: string, retryDelayMs = 30_000, final = false): Promise<"retry" | "failed" | "lost"> {
    const retryable = `NOT $6::boolean AND attempts < max_attempts
      AND (deadline_at IS NULL OR deadline_at > now() + ($5::int * interval '1 millisecond'))`;
    const r = await db.query(
      `UPDATE coordinator_jobs SET
         status = CASE WHEN ${retryable} THEN 'waiting' ELSE 'failed' END,
         run_after = now() + ($5::int * interval '1 millisecond'),
         finished_at = CASE WHEN ${retryable} THEN NULL ELSE now() END,
         duration_ms=GREATEST(0, (EXTRACT(EPOCH FROM (now()-started_at))*1000)::int),
         lease_until=NULL, error_code=$4, updated_at=now()
       WHERE ${owned}
       RETURNING status`,
      [job.id, job.claimedBy, job.attempts, assertCode(code, "error code"), Math.max(0, Math.floor(retryDelayMs)), final],
    );
    if (!r.rows[0]) return "lost";
    return r.rows[0].status === "waiting" ? "retry" : "failed";
  }

  /**
   * Stops at a person-facing prompt. Waiting for a person does not consume an attempt.
   * The original deadline bounded the agent's own first pass; a person may respond
   * later, so it is cleared here and on resume (otherwise the sweep fails the job).
   */
  async function awaitPerson(job: CoordinatorJob, promptCode: string): Promise<boolean> {
    const r = await db.query(
      `UPDATE coordinator_jobs SET status='awaiting_person', person_prompt=$4, attempts=attempts-1,
         lease_until=NULL, deadline_at=NULL, updated_at=now()
       WHERE ${owned}`,
      [job.id, job.claimedBy, job.attempts, assertCode(promptCode, "person prompt")],
    );
    return (r.rowCount ?? 0) > 0;
  }

  /** Called only from an authorised person's action. */
  async function resume(jobId: string): Promise<CoordinatorJob | null> {
    const r = await db.query(
      `UPDATE coordinator_jobs SET status='waiting', run_after=now(), resumed_at=now(), deadline_at=NULL, updated_at=now()
       WHERE id=$1 AND status='awaiting_person'
       RETURNING ${JOB_COLUMNS}`,
      [jobId],
    );
    return r.rows[0] ? mapJob(r.rows[0]) : null;
  }

  async function cancel(jobId: string): Promise<CoordinatorJob | null> {
    const r = await db.query(
      `UPDATE coordinator_jobs SET status='cancelled', finished_at=now(), lease_until=NULL, updated_at=now()
       WHERE id=$1 AND status IN ('waiting','awaiting_person')
       RETURNING ${JOB_COLUMNS}`,
      [jobId],
    );
    return r.rows[0] ? mapJob(r.rows[0]) : null;
  }

  /**
   * Restart/crash recovery and deadline enforcement:
   *  - running jobs whose lease expired go back to waiting (if attempts and
   *    deadline allow) or fail with `lease_expired`;
   *  - waiting jobs past their deadline fail with `deadline_passed`.
   */
  async function sweep(): Promise<{ recovered: number; expired: number; deadlines: number }> {
    const leases = await db.query(
      `UPDATE coordinator_jobs SET
         status = CASE WHEN attempts < max_attempts AND (deadline_at IS NULL OR deadline_at > now()) THEN 'waiting' ELSE 'failed' END,
         finished_at = CASE WHEN attempts < max_attempts AND (deadline_at IS NULL OR deadline_at > now()) THEN NULL ELSE now() END,
         run_after = now(), lease_until=NULL, error_code='lease_expired', updated_at=now()
       WHERE status='running' AND lease_until < now()
       RETURNING status`,
    );
    const deadlines = await db.query(
      `UPDATE coordinator_jobs SET status='failed', finished_at=now(), error_code='deadline_passed', updated_at=now()
       WHERE status='waiting' AND deadline_at IS NOT NULL AND deadline_at <= now()`,
    );
    const recovered = leases.rows.filter(r => r.status === "waiting").length;
    return { recovered, expired: leases.rows.length - recovered, deadlines: deadlines.rowCount ?? 0 };
  }

  async function getJob(id: string): Promise<CoordinatorJob | null> {
    const r = await db.query(`SELECT ${JOB_COLUMNS} FROM coordinator_jobs WHERE id=$1`, [id]);
    return r.rows[0] ? mapJob(r.rows[0]) : null;
  }

  async function listJobsByKeys(keys: string[]): Promise<CoordinatorJob[]> {
    if (!keys.length) return [];
    const r = await db.query(`SELECT ${JOB_COLUMNS} FROM coordinator_jobs WHERE job_key = ANY($1::text[]) LIMIT 200`,
      [keys.slice(0, 200).map(assertJobKey)]);
    return r.rows.map(mapJob);
  }

  async function listJobs(opts: { status?: string; agentId?: string; limit?: number } = {}): Promise<CoordinatorJob[]> {
    const limit = Math.min(200, Math.max(1, Math.floor(opts.limit ?? 50)));
    const r = await db.query(
      `SELECT ${JOB_COLUMNS} FROM coordinator_jobs
       WHERE ($1::text IS NULL OR status=$1)
         AND ($2::text IS NULL OR target_channel=(SELECT psi_channel FROM coordinator_agents WHERE agent_id=$2))
       ORDER BY updated_at DESC LIMIT $3`,
      [opts.status ?? null, opts.agentId ?? null, limit],
    );
    return r.rows.map(mapJob);
  }

  async function summary(now = new Date()): Promise<CoordinatorSummary> {
    const totalsRows = await db.query(`SELECT status, count(*)::int AS n FROM coordinator_jobs GROUP BY status`);
    const totals = { waiting: 0, running: 0, finished: 0, failed: 0, awaiting_person: 0, cancelled: 0 } as Record<CoordinatorJobStatus, number>;
    for (const row of totalsRows.rows) if (row.status in totals) totals[row.status as CoordinatorJobStatus] = row.n;
    const day = await db.query(
      `SELECT count(*) FILTER (WHERE status='finished')::int AS finished,
              count(*) FILTER (WHERE status='failed')::int AS failed,
              (avg(duration_ms) FILTER (WHERE status='finished'))::float AS avg,
              (percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE status='finished'))::float AS p95
       FROM coordinator_jobs WHERE finished_at > $1::timestamptz - interval '24 hours'`,
      [now],
    );
    const agentRows = await db.query(
      `SELECT a.agent_id AS "agentId", a.display_name AS "displayName", a.psi_channel AS "psiChannel", a.band,
              a.cadence_ms AS "cadenceMs", a.active,
              count(j.*) FILTER (WHERE j.status='waiting')::int AS waiting,
              count(j.*) FILTER (WHERE j.status='running')::int AS running,
              count(j.*) FILTER (WHERE j.status='awaiting_person')::int AS "awaitingPerson",
              count(j.*) FILTER (WHERE j.status='finished' AND j.finished_at > $1::timestamptz - interval '24 hours')::int AS "finished24h",
              count(j.*) FILTER (WHERE j.status='failed' AND j.finished_at > $1::timestamptz - interval '24 hours')::int AS "failed24h",
              count(j.*) FILTER (WHERE j.status='waiting' AND j.run_after < $1::timestamptz - interval '60 seconds')::int AS overdue,
              (EXTRACT(EPOCH FROM ($1::timestamptz - min(j.run_after) FILTER (WHERE j.status='waiting'))))::float AS "oldestWaitingSeconds",
              max(j.finished_at) FILTER (WHERE j.status='finished') AS "lastFinishedAt",
              (avg(j.duration_ms) FILTER (WHERE j.status='finished' AND j.finished_at > $1::timestamptz - interval '24 hours'))::float AS "avgDurationMs24h"
       FROM coordinator_agents a
       LEFT JOIN coordinator_jobs j ON j.target_channel=a.psi_channel
       GROUP BY a.agent_id ORDER BY a.agent_id`,
      [now],
    );
    // Jobs are only produced for agents with a cadence and an open producer;
    // an agent is "behind" when work is overdue, or when it has produced work
    // before but has not finished anything for more than two cadences.
    const agents: AgentBacklog[] = agentRows.rows.map(row => {
      const lastFinishedAt = toIso(row.lastFinishedAt);
      let behindReason: AgentBacklog["behindReason"] = null;
      if (row.overdue > 0) behindReason = "overdue_jobs";
      else if (row.active && row.cadenceMs && lastFinishedAt
        && now.getTime() - Date.parse(lastFinishedAt) > 2 * row.cadenceMs + 60_000) behindReason = "no_recent_finish";
      return {
        ...row,
        oldestWaitingSeconds: row.oldestWaitingSeconds === null ? null : Math.max(0, Math.round(row.oldestWaitingSeconds)),
        avgDurationMs24h: row.avgDurationMs24h === null ? null : Math.round(row.avgDurationMs24h),
        lastFinishedAt,
        behind: behindReason !== null,
        behindReason,
      };
    });
    const d = day.rows[0] ?? {};
    return {
      generatedAt: now.toISOString(),
      totals,
      last24h: {
        finished: d.finished ?? 0, failed: d.failed ?? 0,
        avgDurationMs: d.avg == null ? null : Math.round(d.avg),
        p95DurationMs: d.p95 == null ? null : Math.round(d.p95),
      },
      agents,
      behindAgents: agents.filter(a => a.behind).map(a => a.agentId),
    };
  }

  return { registerAgent, releaseAgent, enqueue, claimNext, complete, fail, awaitPerson, resume, cancel, sweep, getJob, listJobs, listJobsByKeys, summary };
}

export type CoordinatorStore = ReturnType<typeof createCoordinatorStore>;

// ── Runner ───────────────────────────────────────────────────────────────────

export type JobResult =
  | { kind: "finished"; outcome?: Record<string, number | boolean> }
  | { kind: "awaiting_person"; prompt: string };

export type JobHandler = (job: CoordinatorJob) => Promise<JobResult | void>;

export interface WorkerSpec {
  agentId: string;
  leaseMs: number;
  retryDelayMs?: number;
  handler: JobHandler;
}

/**
 * Runs each registered agent's jobs. A worker only ever claims jobs addressed
 * to its own Ψ channel (enforced in SQL by `claimNext`).
 */
export function createCoordinatorRunner(store: CoordinatorStore, log: (event: Record<string, unknown>) => void = () => {}) {
  const workers = new Map<string, WorkerSpec>();
  const draining = new Set<string>();

  function addWorker(spec: WorkerSpec) { workers.set(spec.agentId, spec); }

  async function runOne(agentId: string): Promise<"none" | "finished" | "retry" | "failed" | "awaiting_person" | "lost"> {
    const worker = workers.get(agentId);
    if (!worker) return "none";
    const job = await store.claimNext(agentId, worker.leaseMs);
    if (!job) return "none";
    try {
      const result = await worker.handler(job);
      if (result && result.kind === "awaiting_person") {
        const ok = await store.awaitPerson(job, result.prompt);
        log({ event: "coordinator_job_awaiting_person", jobId: job.id, agentId, prompt: result.prompt });
        return ok ? "awaiting_person" : "lost";
      }
      const ok = await store.complete(job, result?.outcome ?? {});
      if (!ok) log({ event: "coordinator_job_lost_lease", jobId: job.id, agentId });
      return ok ? "finished" : "lost";
    } catch (err) {
      const code = errorCodeFor(err);
      const outcome = await store.fail(job, code, worker.retryDelayMs ?? 30_000, err instanceof CoordinatorRefusal);
      log({ event: "coordinator_job_error", jobId: job.id, agentId, code, outcome });
      return outcome;
    }
  }

  /** Runs this agent's ready jobs one at a time (bounded per call). */
  async function drain(agentId: string, maxJobs = 10): Promise<number> {
    if (draining.has(agentId)) return 0;
    draining.add(agentId);
    let ran = 0;
    try {
      while (ran < maxJobs) {
        const r = await runOne(agentId);
        if (r === "none") break;
        ran++;
      }
    } finally {
      draining.delete(agentId);
    }
    return ran;
  }

  async function tick(): Promise<void> {
    const swept = await store.sweep();
    if (swept.recovered || swept.expired || swept.deadlines) log({ event: "coordinator_sweep", ...swept });
    for (const agentId of workers.keys()) await drain(agentId);
  }

  return { addWorker, runOne, drain, tick, workers };
}

export type CoordinatorRunner = ReturnType<typeof createCoordinatorRunner>;
