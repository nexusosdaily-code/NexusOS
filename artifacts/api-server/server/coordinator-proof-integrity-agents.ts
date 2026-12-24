/**
 * Proof and integrity agents — the first event-triggered agents on the
 * Coordinator job system.
 *
 *  - Proof Agent: when a build finishes, replays its compiled program in the
 *    portable runtime and checks it against the receipt (and, once included,
 *    checks the block link) exactly as the export and WLS Verifier will. On a
 *    pass the person is prompted to download; the download is their action and
 *    is signed only then, with the existing Preview key.
 *  - Integrity Agent: re-checks the public block histories (build, monetary
 *    receipt, file acknowledgement), audits every chain receipt with the
 *    Verifier's offline checks, and reports Stage 0 inventory drift as a
 *    prompt for approval. It never refreshes, repairs or rewrites anything.
 *
 * Jobs start on events (a finished build, a public inclusion, a server start
 * with new source), not on a timer. Job keys merge duplicate events. Job rows
 * hold references and counts only.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Pool, PoolClient } from "pg";
import { CHAIN_RECEIPT_KINDS } from "@shared/wls-chain-receipt";
import {
  INTEGRITY_AGENT, INTEGRITY_JOB_KINDS, PROOF_AGENT, PROOF_JOB_KINDS, proofJobKey,
} from "@shared/coordinator-proof-integrity";
import {
  CoordinatorRefusal, createCoordinatorRunner, createCoordinatorStore,
  type CoordinatorJob, type CoordinatorRunner, type CoordinatorStore, type JobResult, type Queryable,
} from "./coordinator-jobs";
import { ChainReceiptError, chainReceiptService } from "./chain-receipts";
import { reviewMonetarySegment } from "./monetary-verification";
import { readBuildChain } from "./wls-build-block";
import { WlsBuildRecords, isDatabaseError } from "./wls-build-records";
import { WlsFileRecords } from "./wls-file-records";
import { localPortableIssuer } from "./wls-portable-issuer";

// ── Private program handoff (memory only, never persisted) ──────────────────

const HANDOFF_TTL_MS = 30 * 60_000;
const HANDOFF_MAX = 32;

/**
 * Holds a just-launched build's compiled program until its proof job runs.
 * Programs can reveal private code, so they never enter the job record or the
 * database; after a restart the job reports `program_not_retained`.
 */
export class ProofProgramHandoff {
  private readonly held = new Map<string, { program: string; until: number }>();
  constructor(private readonly now: () => number = Date.now) {}
  put(receiptId: string, program: string) {
    const t = this.now();
    for (const [k, v] of this.held) if (v.until <= t) this.held.delete(k);
    while (this.held.size >= HANDOFF_MAX) this.held.delete(this.held.keys().next().value!);
    this.held.set(receiptId.toLowerCase(), { program, until: t + HANDOFF_TTL_MS });
  }
  /** Kept until the check reaches a verdict, so a retry after a database error still has it. */
  peek(receiptId: string): string | null {
    const entry = this.held.get(receiptId.toLowerCase());
    return entry && entry.until > this.now() ? entry.program : null;
  }
  drop(receiptId: string) { this.held.delete(receiptId.toLowerCase()); }
  get size() { return this.held.size; }
}

// ── Checks ───────────────────────────────────────────────────────────────────

export interface ProofChecker {
  agentProofCheck: WlsBuildRecords["agentProofCheck"];
}

/** A failed check is a fixed-code refusal (never retried); database trouble is thrown as-is. */
function refuseUnlessDatabase(error: unknown, code: string): never {
  if (isDatabaseError(error)) throw error;
  throw new CoordinatorRefusal(code);
}

async function readOnly<T>(pool: Pick<Pool, "connect">, work: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await c.query("SET LOCAL statement_timeout='10s'");
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); }
}

/** Re-walks each public block history from its start in one read-only snapshot. */
export async function checkLedgerHistories(pool: Pick<Pool, "connect">) {
  return readOnly(pool, async c => {
    let buildBlocks: number;
    try { buildBlocks = (await readBuildChain(c)).size; }
    catch (e) { refuseUnlessDatabase(e, /capacity/i.test((e as Error)?.message ?? "") ? "ledger_chain_too_long" : "build_chain_needs_review"); }
    const rows = (await c.query(`SELECT id,block_number,content,tx_count,transactions,nxt_reward::text FROM blockchain_blocks
      WHERE content LIKE 'NEXUS_MONETARY_V1:%' ORDER BY block_number LIMIT 10001`)).rows;
    if (rows.length > 10000) throw new CoordinatorRefusal("ledger_chain_too_long");
    let monetaryBlocks: number;
    try { monetaryBlocks = reviewMonetarySegment(rows).size; }
    catch (e) { refuseUnlessDatabase(e, "monetary_chain_needs_review"); }
    let fileBlocks: number;
    try {
      const blocks = await new WlsFileRecords(pool).readPublicBlocks(c);
      if (blocks.some(b => b.integrity !== "linkage_checked")) throw new CoordinatorRefusal("file_chain_needs_review");
      fileBlocks = blocks.length;
    } catch (e) {
      if (e instanceof CoordinatorRefusal) throw e;
      refuseUnlessDatabase(e, (e as { status?: number })?.status === 503 ? "ledger_chain_too_long" : "file_chain_needs_review");
    }
    return { passed: true, buildBlocks, monetaryBlocks, fileBlocks };
  });
}

const RECEIPT_AUDIT_PAGES = 20;

/** Audits every published chain receipt with the Verifier's offline checks (read path only). */
export async function auditChainReceipts(pool: Pick<Pool, "connect">) {
  const service = chainReceiptService(pool);
  const counts: Record<string, number> = {};
  let truncated = false;
  for (const kind of CHAIN_RECEIPT_KINDS) {
    let before: number | undefined, seen = 0, pages = 0;
    for (;;) {
      let page: Awaited<ReturnType<typeof service.publicRecords>>;
      try { page = await service.publicRecords(kind, before); }
      catch (e) {
        if (e instanceof ChainReceiptError && e.status === 423) throw new CoordinatorRefusal("receipt_chain_too_long");
        refuseUnlessDatabase(e, "receipt_evidence_mismatch");
      }
      seen += page.records.length;
      if (page.nextCursor === null) break;
      if (++pages >= RECEIPT_AUDIT_PAGES) { truncated = true; break; }
      before = page.nextCursor;
    }
    counts[kind] = seen;
  }
  return { passed: true, externalFunding: counts.external_funding ?? 0, verifiedLightning: counts.verified_lightning ?? 0, truncated };
}

// ── Stage 0 inventory drift (check-only) ────────────────────────────────────

export type InventoryRun = { ok: true } | { ok: false; drift: boolean };
export type InventoryRunner = (script: string, args: readonly string[], root: string) => Promise<InventoryRun>;

/** Exactly these check-only invocations; never `--capture` and never the write mode. */
export const STAGE0_CHECKS = [
  { script: "scripts/wls-stage0-inventory.mjs", args: [] as string[], flag: "sourceCatalogDrift" },
  { script: "scripts/wls-inventory.mjs", args: ["--check"], flag: "routeCensusDrift" },
] as const;

export const runInventoryCheck: InventoryRunner = (script, args, root) => new Promise(done => {
  if (args.some(a => a !== "--check")) { done({ ok: false, drift: false }); return; }
  const env: Record<string, string> = { NODE_ENV: "test" };
  for (const k of ["PATH", "HOME", "LANG"]) if (process.env[k]) env[k] = process.env[k]!;
  execFile(process.execPath, [script, ...args], { cwd: root, env, timeout: 60_000, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
    if (!error) { done({ ok: true }); return; }
    done({ ok: false, drift: /drift/i.test(`${stdout}\n${stderr}`) });
  });
});

export function findWorkspaceRoot(start = process.cwd()): string | null {
  let dir = resolve(start);
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, STAGE0_CHECKS[0].script))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "generated-artifacts", "attached_assets", "files", "coverage", "__tests__"]);

/**
 * Cheap fingerprint of the Stage 0 source roots (paths, sizes, times) plus the
 * accepted catalogue and census. Unchanged sources give the same job key, so
 * repeated restarts merge into one check.
 */
export function stage0SourceFingerprint(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string) => {
    let entries;
    try { entries = readdirSync(join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path); continue; }
      try { const s = statSync(join(root, path)); h.update(`${path}\0${s.size}\0${Math.floor(s.mtimeMs)}\n`); } catch { /* vanished */ }
    }
  };
  for (const r of ["artifacts", "shared", "scripts", "lib"]) walk(r);
  for (const f of ["shared/wls-stage0-source-catalog.json", "shared/wls-capability-census.json"]) {
    try { h.update(readFileSync(join(root, f))); } catch { /* checked by the job */ }
  }
  return h.digest("hex").slice(0, 32);
}

export async function checkStage0Inventory(root: string | null, run: InventoryRunner = runInventoryCheck) {
  if (!root) throw new CoordinatorRefusal("inventory_check_unavailable");
  const outcome: Record<string, boolean> = {};
  for (const check of STAGE0_CHECKS) {
    const r = await run(check.script, check.args, root);
    if (!r.ok && !r.drift) throw new CoordinatorRefusal("inventory_check_unavailable");
    outcome[check.flag] = !r.ok;
  }
  return outcome as { sourceCatalogDrift: boolean; routeCensusDrift: boolean };
}

// ── Handlers ────────────────────────────────────────────────────────────────

export interface AgentDeps {
  proofs: () => Promise<ProofChecker>;
  handoff: ProofProgramHandoff;
  proofNotBefore: () => string | undefined;
  ledger: () => Promise<{ passed: boolean; buildBlocks: number; monetaryBlocks: number; fileBlocks: number }>;
  receipts: () => Promise<{ passed: boolean; externalFunding: number; verifiedLightning: number; truncated: boolean }>;
  stage0: () => Promise<{ sourceCatalogDrift: boolean; routeCensusDrift: boolean }>;
}

export function proofJobHandler(deps: Pick<AgentDeps, "proofs" | "handoff" | "proofNotBefore">) {
  return async (job: CoordinatorJob): Promise<JobResult> => {
    const receiptId = String(job.refs.buildRef ?? "");
    const part = job.kind === PROOF_JOB_KINDS.blockLink ? "block_link" : "build";
    const prompt = part === "build" ? "download_checked_proof" : "download_checked_block_link";
    // The person acted on the prompt (downloaded, or confirmed in the Coordinator).
    if (job.resumedAt) {
      deps.handoff.drop(receiptId);
      return { kind: "finished", outcome: { checked: true, personActed: true } };
    }
    const program = part === "build" ? deps.handoff.peek(receiptId) : null;
    const result = await (await deps.proofs()).agentProofCheck(receiptId, part, program, deps.proofNotBefore());
    if (part === "build") deps.handoff.drop(receiptId);
    if (!result.ok) throw new CoordinatorRefusal(result.code);
    return { kind: "awaiting_person", prompt };
  };
}

export function integrityJobHandler(deps: Pick<AgentDeps, "ledger" | "receipts" | "stage0">) {
  return async (job: CoordinatorJob): Promise<JobResult> => {
    if (job.kind === INTEGRITY_JOB_KINDS.ledger) return { kind: "finished", outcome: await deps.ledger() };
    if (job.kind === INTEGRITY_JOB_KINDS.receipts) return { kind: "finished", outcome: await deps.receipts() };
    if (job.kind === INTEGRITY_JOB_KINDS.stage0) {
      const drift = await deps.stage0();
      // Drift is reported for approval only; the agent never refreshes the inventory.
      if (drift.sourceCatalogDrift || drift.routeCensusDrift) return { kind: "awaiting_person", prompt: "stage0_refresh_approval_needed" };
      return { kind: "finished", outcome: { ...drift, passed: true } };
    }
    throw new CoordinatorRefusal("unknown_job_kind");
  };
}

// ── Producers (event-triggered, duplicate-merging) ──────────────────────────

const HOUR = 60 * 60_000;

export function proofJobFor(part: "build" | "block_link", receiptId: string, now = Date.now()) {
  return {
    jobKey: proofJobKey(part, receiptId),
    kind: part === "build" ? PROOF_JOB_KINDS.build : PROOF_JOB_KINDS.blockLink,
    targetChannel: PROOF_AGENT.psiChannel, priority: 4, maxAttempts: 2,
    // Held programs expire after 30 minutes; a late job would only report that.
    deadlineAt: new Date(now + (part === "build" ? HANDOFF_TTL_MS : 24 * HOUR)),
    refs: { buildRef: receiptId.toLowerCase() },
  };
}

/** Keyed by the latest block number: events at the same chain head merge into one check. */
export function integrityJobFor(kind: "ledger" | "receipts", headBlock: number, now = Date.now()) {
  return {
    jobKey: `integrity:${kind}:${headBlock}`, kind: INTEGRITY_JOB_KINDS[kind],
    targetChannel: INTEGRITY_AGENT.psiChannel, priority: 6, maxAttempts: 2,
    deadlineAt: new Date(now + 6 * HOUR), refs: { headBlock },
  };
}

export function stage0JobFor(fingerprint: string, now = Date.now()) {
  return {
    jobKey: `integrity:stage0:${fingerprint}`, kind: INTEGRITY_JOB_KINDS.stage0,
    targetChannel: INTEGRITY_AGENT.psiChannel, priority: 7, maxAttempts: 1,
    deadlineAt: new Date(now + 24 * HOUR), refs: { sourceRef: fingerprint },
  };
}

export interface ProofIntegrityAgents {
  store: CoordinatorStore;
  runner: CoordinatorRunner;
  handoff: ProofProgramHandoff;
  onBuildLaunched(receiptId: string, program: string): Promise<void>;
  onBuildIncluded(receiptId: string): Promise<void>;
  onProofDownloaded(part: "build" | "block_link", receiptId: string): Promise<void>;
  onStartup(): Promise<void>;
}

export interface CreateAgentsOptions {
  db: Queryable;
  deps: Omit<AgentDeps, "handoff">;
  handoff?: ProofProgramHandoff;
  headBlock: () => Promise<number>;
  stage0Fingerprint: () => string | null;
  log?: (event: Record<string, unknown>) => void;
}

export async function createProofIntegrityAgents(opts: CreateAgentsOptions): Promise<ProofIntegrityAgents> {
  const store = createCoordinatorStore(opts.db);
  const log = opts.log ?? (() => {});
  const runner = createCoordinatorRunner(store, log);
  const handoff = opts.handoff ?? new ProofProgramHandoff();
  for (const agent of [PROOF_AGENT, INTEGRITY_AGENT]) {
    await store.registerAgent({ ...agent, cadenceMs: null });
  }
  runner.addWorker({ agentId: PROOF_AGENT.agentId, leaseMs: 120_000, retryDelayMs: 15_000,
    handler: proofJobHandler({ ...opts.deps, handoff }) });
  runner.addWorker({ agentId: INTEGRITY_AGENT.agentId, leaseMs: 5 * 60_000, retryDelayMs: 60_000,
    handler: integrityJobHandler(opts.deps) });

  const drain = (agentId: string) => runner.drain(agentId).then(() => {}, () => log({ event: "coordinator_drain_skipped", agentId }));
  const integrity = async () => {
    const head = await opts.headBlock();
    await store.enqueue(integrityJobFor("ledger", head));
    await store.enqueue(integrityJobFor("receipts", head));
  };
  return {
    store, runner, handoff,
    async onBuildLaunched(receiptId, program) {
      handoff.put(receiptId, program);
      await store.enqueue(proofJobFor("build", receiptId));
      await drain(PROOF_AGENT.agentId);
    },
    async onBuildIncluded(receiptId) {
      await store.enqueue(proofJobFor("block_link", receiptId));
      await integrity();
      await drain(PROOF_AGENT.agentId);
      await drain(INTEGRITY_AGENT.agentId);
    },
    async onProofDownloaded(part, receiptId) {
      // The person's own download is the action the prompt asked for.
      const job = (await store.listJobsByKeys([proofJobKey(part, receiptId)]))[0];
      if (job?.status === "awaiting_person" && await store.resume(job.id)) await drain(PROOF_AGENT.agentId);
    },
    async onStartup() {
      await integrity();
      const fingerprint = opts.stage0Fingerprint();
      if (fingerprint) await store.enqueue(stage0JobFor(fingerprint));
      await drain(PROOF_AGENT.agentId);
      await drain(INTEGRITY_AGENT.agentId);
    },
  };
}

// ── Process wiring ──────────────────────────────────────────────────────────

let started: Promise<ProofIntegrityAgents> | null = null;
const RETRY_TICK_MS = 60_000;

/** Called once at server start. Until then every hook is a no-op (tests, scripts). */
export function startProofIntegrityAgents(): Promise<ProofIntegrityAgents> {
  started ??= (async () => {
    const { pool } = await import("./db");
    const root = findWorkspaceRoot();
    const agents = await createProofIntegrityAgents({
      db: pool as unknown as Queryable,
      log: event => console.log(`[COORDINATOR] ${JSON.stringify(event)}`),
      headBlock: async () => Number((await pool.query("SELECT COALESCE(max(block_number),-1)::int AS n FROM blockchain_blocks")).rows[0]?.n ?? -1),
      stage0Fingerprint: () => (root ? stage0SourceFingerprint(root) : null),
      deps: {
        proofs: async () => new WlsBuildRecords(pool),
        proofNotBefore: () => localPortableIssuer()?.pin.notBefore,
        ledger: () => checkLedgerHistories(pool),
        receipts: () => auditChainReceipts(pool),
        stage0: () => checkStage0Inventory(root),
      },
    });
    await agents.store.sweep();
    // Retries and lease recovery only; new work is produced by events.
    setInterval(() => { void agents.runner.tick().catch(() => {}); }, RETRY_TICK_MS).unref?.();
    return agents;
  })();
  return started;
}

function whenStarted(work: (agents: ProofIntegrityAgents) => Promise<void>): void {
  if (!started) return;
  void started.then(work).catch(() => console.error("[COORDINATOR] proof/integrity job not queued: job store unavailable"));
}

/** Fire-and-forget hooks for request paths: they never delay or fail the person's request. */
export const proofIntegrityEvents = {
  buildLaunched: (receiptId: string, program: string) => whenStarted(a => a.onBuildLaunched(receiptId, program)),
  buildIncluded: (receiptId: string) => whenStarted(a => a.onBuildIncluded(receiptId)),
  proofDownloaded: (part: "build" | "block_link", receiptId: string) => whenStarted(a => a.onProofDownloaded(part, receiptId)),
};

export async function proofChecksFor(receiptIds: string[]) {
  if (!started || !receiptIds.length) return new Map<string, CoordinatorJob>();
  const agents = await started;
  const jobs = await agents.store.listJobsByKeys(receiptIds.map(id => proofJobKey("build", id)));
  return new Map(jobs.map(j => [String(j.refs.buildRef), j]));
}
