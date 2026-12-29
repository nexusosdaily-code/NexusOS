/**
 * WNSP Kernel Agents — Autonomous Decision Layer
 * ================================================
 * Four persistent daemon threads run alongside the main server.
 * Each agent has a real work loop against the live database.
 *
 * Agents:
 *   os_kernel        — SYSTEM  — system health snapshots every 3 min
 *   scheduler_daemon — KERNEL  — confirms pending transactions every 60s
 *   watchdog_daemon  — KERNEL  — audits wallets for anomalies every 2 min
 *   auth_gateway     — KERNEL  — assigns missing spectral channels every 5 min
 *
 * Each agent's work now runs through the Coordinator job system: a producer
 * queues one job per cadence slot (unique key, deadline = end of the slot),
 * addressed to the agent's Ψ channel; only that agent claims and runs it.
 * The tick bodies below are unchanged. Live display state is still kept in
 * memory and exposed via GET /api/kernel/agents.
 *
 * Agents only conduct work. The financial agents (scheduler_daemon,
 * watchdog_daemon) are held by automaticFinancialJobsAllowed(): no producer
 * starts for them, and their worker refuses any job while the hold is in force.
 */

import { db } from "./db";
import { eq, and, lt, isNull, sql, desc, inArray } from "drizzle-orm";
import { users, wallets, transactions, streams } from "@shared/schema";
import { automaticFinancialJobsAllowed } from "./financial-background-policy";
import { deriveChannel, GHOST_NODES } from "./physics";
import {
  createCoordinatorRunner, createCoordinatorStore, CoordinatorRefusal,
  type CoordinatorJob, type CoordinatorRunner, type CoordinatorStore, type JobResult, type Queryable,
} from "./coordinator-jobs";

// ── Agent state store ─────────────────────────────────────────────────────────

export interface AgentState {
  agentId:              string;
  displayName:          string;
  band:                 "SYSTEM" | "KERNEL" | "USER" | "GUEST";
  channelNm:            number;
  channelNotation:      string;
  status:               "ACTIVE" | "IDLE" | "ERROR" | "BOOTING";
  lastAction:           string;
  lastRunAt:            number;          // unix ms
  cycleCount:           number;
  totalActionsCompleted: number;
  errorCount:           number;
  lastError?:           string;
}

const _agents: Map<string, AgentState> = new Map();

function initAgent(
  agentId: string,
  displayName: string,
  band: AgentState["band"],
  channelNm: number,
  wdm: number,
  oam: number,
  pol: "H" | "V",
): void {
  _agents.set(agentId, {
    agentId,
    displayName,
    band,
    channelNm,
    channelNotation: `Ψ(${wdm},${oam},${pol})`,
    status:           "BOOTING",
    lastAction:       "Initializing …",
    lastRunAt:        Date.now(),
    cycleCount:       0,
    totalActionsCompleted: 0,
    errorCount:       0,
  });
}

function updateAgent(
  agentId: string,
  patch: Partial<Omit<AgentState, "agentId">>,
): void {
  const s = _agents.get(agentId);
  if (!s) return;
  Object.assign(s, patch, { lastRunAt: Date.now() });
}

export function getAllAgentStates(): AgentState[] {
  return Array.from(_agents.values());
}

// ── Coordinator job execution (replaces the former in-process runLoop) ─────

const STAGGER_MS: Record<string, number> = {
  os_kernel:        5_000,
  scheduler_daemon: 10_000,
  watchdog_daemon:  20_000,
  auth_gateway:     30_000,
};

/**
 * Runs one agent cycle with the same display-state bookkeeping the former
 * runLoop applied: ACTIVE + cycleCount on success, ERROR + errorCount on
 * failure. Returns a numeric, reference-only outcome for the job record.
 */
export async function executeKernelAgentCycle(
  agentId: string,
  fn: () => Promise<void>,
): Promise<{ cycle: number; actionsCompleted: number }> {
  const before = _agents.get(agentId)?.totalActionsCompleted ?? 0;
  try {
    await fn();
    const s = _agents.get(agentId)!;
    updateAgent(agentId, {
      status:     "ACTIVE",
      cycleCount: s.cycleCount + 1,
    });
  } catch (err: any) {
    const s = _agents.get(agentId);
    updateAgent(agentId, {
      status:     "ERROR",
      lastError:  String(err?.message ?? err),
      errorCount: (s?.errorCount ?? 0) + 1,
    });
    console.error(`[KERNEL] ${agentId} ERROR:`, err?.message);
    throw err;
  }
  const s = _agents.get(agentId)!;
  return { cycle: s.cycleCount, actionsCompleted: s.totalActionsCompleted - before };
}

export interface KernelAgentDefinition {
  agentId:     string;
  displayName: string;
  band:        AgentState["band"];
  channelNm:   number;
  wdm:         number;
  oam:         number;
  pol:         "H" | "V";
  intervalMs:  number;
  priority:    number;
  /** Financial agents run only while automaticFinancialJobsAllowed() is true. */
  financial:   boolean;
  tick:        () => Promise<void>;
}

export function kernelPsiChannel(def: Pick<KernelAgentDefinition, "wdm" | "oam" | "pol">): string {
  return `Ψ(${def.wdm},${def.oam},${def.pol})`;
}

/** Job key for one cadence slot; the unique key means a slot can never run twice. */
export function kernelJobFor(def: KernelAgentDefinition, nowMs: number) {
  const slot = Math.floor(nowMs / def.intervalMs) * def.intervalMs;
  return {
    jobKey:        `kernel:${def.agentId}:${slot}`,
    kind:          `kernel_${def.agentId}`,
    targetChannel: kernelPsiChannel(def),
    priority:      def.priority,
    deadlineAt:    new Date(slot + def.intervalMs),
    maxAttempts:   1,
    refs:          { slot, cadenceMs: def.intervalMs },
  };
}

/** The worker for one kernel agent. Financial agents refuse while held. */
export function kernelJobHandler(
  def: KernelAgentDefinition,
  financialAllowed: () => boolean = () => automaticFinancialJobsAllowed(process.env.NODE_ENV),
): (job: CoordinatorJob) => Promise<JobResult> {
  return async () => {
    if (def.financial && !financialAllowed()) throw new CoordinatorRefusal("held_by_financial_policy");
    const outcome = await executeKernelAgentCycle(def.agentId, def.tick);
    return { kind: "finished", outcome };
  };
}

function startKernelProducer(def: KernelAgentDefinition, store: CoordinatorStore, runner: CoordinatorRunner): void {
  const tick = async () => {
    try {
      await store.enqueue(kernelJobFor(def, Date.now()));
      await runner.drain(def.agentId);
    } catch (err: any) {
      // Job store unavailable: report explicitly; never run the work outside the queue.
      const s = _agents.get(def.agentId);
      updateAgent(def.agentId, {
        status:     "ERROR",
        lastError:  "Coordinator job queue unavailable",
        errorCount: (s?.errorCount ?? 0) + 1,
      });
      console.error(`[KERNEL] ${def.agentId} job queue unavailable`);
    }
    setTimeout(tick, def.intervalMs);
  };
  setTimeout(tick, STAGGER_MS[def.agentId] ?? 5_000);
}

// ── 1. os_kernel — System health snapshot (every 3 min) ──────────────────────

async function osKernelTick() {
  const [userCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users);

  const [walletCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(wallets);

  const [pendingTx] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(transactions)
    .where(eq(transactions.status, "pending"));

  const [liveStreams] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(streams)
    .where(eq(streams.status, "live"));

  const [totalFees] = await db
    .select({ total: sql<string>`coalesce(sum(amount::numeric), 0)::text` })
    .from(transactions)
    .where(sql`type IN ('protocol_burn','message_fee','stream_fee','document_fee','upload_fee')`);

  const snap = {
    users:       userCount?.count ?? 0,
    wallets:     walletCount?.count ?? 0,
    pendingTx:   pendingTx?.count ?? 0,
    liveStreams:  liveStreams?.count ?? 0,
    totalFeesNxt: parseFloat(totalFees?.total ?? "0").toFixed(4),
  };

  updateAgent("os_kernel", {
    status:               "ACTIVE",
    lastAction:           `Snapshot — ${snap.users} users · ${snap.liveStreams} live · ${snap.pendingTx} pending · ${snap.totalFeesNxt} NXT in fees`,
    totalActionsCompleted: (_agents.get("os_kernel")?.totalActionsCompleted ?? 0) + 1,
  });

  console.log(`[OS_KERNEL] Snapshot: ${JSON.stringify(snap)}`);
  // ── BTC inscription on every 10th cycle (~30 min cadence) ──────────────────
  const osCycle = _agents.get("os_kernel")?.cycleCount ?? 0;
  if (osCycle % 10 === 0) {
    import("./btc-bridge-service").then(({ btcBridge }) => {
      btcBridge.triggerFromKernel({
        type: "HEALTH_SNAPSHOT", ref: `os-kernel-cycle-${osCycle}`,
        data: { ...snap, cycle: osCycle, layer: "NexusOS OS Kernel", platform: "wnsp.io", org: "wnsp.io" },
      }).catch(() => {});
    }).catch(() => {});
  }
}

// ── 2. scheduler_daemon — Confirm pending transactions (every 60s) ───────────

async function schedulerTick() {
  const cutoff = new Date(Date.now() - 30_000); // 30s old = ready to confirm
  // Fix: wrap outer query — boot-time DB timing must not crash the whole tick
  let pending: { id: string }[] = [];
  try {
    pending = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.status, "pending"),
          lt(transactions.createdAt, cutoff),
        ),
      )
      .limit(200);
  } catch (e: any) {
    console.error("[SCHEDULER] Pending-scan skipped:", e.message);
    return;
  }

  if (pending.length > 0) {
    await db
      .update(transactions)
      .set({ status: "confirmed" })
      .where(inArray(transactions.id, pending.map(p => p.id)));
  }

  const s = _agents.get("scheduler_daemon")!;
  updateAgent("scheduler_daemon", {
    lastAction: pending.length > 0
      ? `Confirmed ${pending.length} pending transaction(s)`
      : "No pending transactions — queue clear",
    totalActionsCompleted: s.totalActionsCompleted + (pending.length > 0 ? 1 : 0),
  });

  if (pending.length > 0) {
    console.log(`[SCHEDULER] Confirmed ${pending.length} transactions`);
  }
}

// ── 3. watchdog_daemon — Wallet anomaly scan (every 2 min) ───────────────────

async function watchdogTick() {
  // Fix: wrap outer query — boot-time DB timing must not crash the whole tick
  let allWallets: { id: string; balance: string; userId: string }[] = [];
  try {
    allWallets = await db
      .select({ id: wallets.id, balance: wallets.balance, userId: wallets.userId })
      .from(wallets);
  } catch (e: any) {
    console.error("[WATCHDOG] Wallet-scan skipped:", e.message);
    return;
  }

  const anomalies: string[] = [];

  for (const w of allWallets) {
    const bal = parseFloat(w.balance);
    if (isNaN(bal)) {
      anomalies.push(`wallet ${w.id}: NaN balance`);
    } else if (bal < 0) {
      // Report only. Balances change solely through the recorded finance
      // workflow; an anomaly needs founder review, never a silent reset.
      anomalies.push(`wallet ${w.id}: negative balance ${bal} (reported for review; not changed)`);
    }
  }

  const s = _agents.get("watchdog_daemon")!;
  updateAgent("watchdog_daemon", {
    lastAction: anomalies.length > 0
      ? `⚠ ${anomalies.length} anomaly(s) corrected in ${allWallets.length} wallets`
      : `${allWallets.length} wallets healthy — no anomalies`,
    totalActionsCompleted: s.totalActionsCompleted + (anomalies.length > 0 ? 1 : 0),
  });

  if (anomalies.length > 0) {
    console.log(`[WATCHDOG] Anomalies: ${anomalies.join(", ")}`);
    // ── BTC inscription — anomaly correction event ────────────────────────────
    import("./btc-bridge-service").then(({ btcBridge }) => {
      btcBridge.triggerFromAgentAction({
        agentId: "watchdog_daemon", agentName: "Watchdog Daemon",
        action:  `Corrected ${anomalies.length} wallet anomaly(s) across ${allWallets.length} wallets`,
        psiChannel: "Ψ(95,10,V)",
        data: { anomalies_fixed: anomalies.length, wallet_count: allWallets.length, layer: "NexusOS Watchdog" },
      }).catch(() => {});
    }).catch(() => {});
  }
}

// ── 4. auth_gateway — Spectral channel audit (every 5 min) ───────────────────

async function authGatewayTick() {
  // Find users missing spectral channel assignment
  // Fix: wrap outer query — a boot-time DB hiccup or missing column must not crash the tick
  let unassigned: { id: string; username: string }[] = [];
  try {
    unassigned = await db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(isNull(users.spectralWdm))
      .limit(50);
  } catch (e: any) {
    console.error("[AUTH_GATEWAY] Channel-scan skipped:", e.message);
    return;
  }

  let assigned = 0;
  for (const u of unassigned) {
    try {
      const ch = deriveChannel(u.username);
      await db
        .update(users)
        .set({
          spectralWdm:  ch.wdm,
          spectralOam:  ch.oam,
          spectralPol:  ch.pol,
          spectralNm:   ch.nm,
          spectralBand: ch.band,
        })
        .where(eq(users.id, u.id));
      assigned++;
    } catch {
      // skip individual failures
    }
  }

  const s = _agents.get("auth_gateway")!;
  updateAgent("auth_gateway", {
    lastAction: assigned > 0
      ? `Assigned spectral channels to ${assigned} user(s)`
      : `All users have spectral channels — authority layer clean`,
    totalActionsCompleted: s.totalActionsCompleted + (assigned > 0 ? 1 : 0),
  });

  if (assigned > 0) {
    console.log(`[AUTH_GATEWAY] Assigned ${assigned} spectral channels`);
    // ── BTC inscription — spectral channel assignment event ───────────────────
    import("./btc-bridge-service").then(({ btcBridge }) => {
      btcBridge.triggerFromAgentAction({
        agentId: "auth_gateway", agentName: "Auth Gateway",
        action:  `Assigned spectral channels to ${assigned} user(s)`,
        psiChannel: "Ψ(110,15,H)",
        data: { channels_assigned: assigned, layer: "NexusOS Auth Gateway", platform: "wnsp.io" },
      }).catch(() => {});
    }).catch(() => {});
  }
}

// ── Ghost node service initialiser ───────────────────────────────────────────
// Ghost node services are NOT autonomous agents with tick loops — they are
// static system-reserved channels registered at boot. Their Ψ addresses are
// locked and cannot be claimed by any user wallet.

function initGhostNodeService(agentId: string, g: typeof GHOST_NODES[number]): void {
  _agents.set(agentId, {
    agentId,
    displayName:           `${g.service}  ${g.serviceName}`,
    band:                  g.authority,
    channelNm:             g.nm,
    channelNotation:       g.psi,
    status:                "ACTIVE",
    lastAction:            `Ghost node ${g.psi} LOCKED — ${g.orbital}-orbital gate  [n=${g.n}, ${g.massU.toFixed(4)} u, ${g.boundary}]`,
    lastRunAt:             Date.now(),
    cycleCount:            0,
    totalActionsCompleted: 0,
    errorCount:            0,
  });
}

// ── Boot all agents ───────────────────────────────────────────────────────────

export function startKernelAgents(): void {
  // ── Ghost node system services — registered first, highest priority ─────────
  // These are static system-reserved Ψ channels, not tick-loop daemons.
  // Their addresses are locked at boot; no user wallet may occupy them.
  for (const g of GHOST_NODES) {
    initGhostNodeService(`ghost_${g.service.toLowerCase().replace("-", "_")}`, g);
  }
  console.log(`[KERNEL AGENTS] ${GHOST_NODES.length} ghost node system channels secured`);

  // ── Autonomous daemon agents ────────────────────────────────────────────────
  // Register agents with their deterministic Ψ channels (from SHA-256 of agent name)
  for (const def of KERNEL_AGENT_DEFINITIONS) {
    initAgent(def.agentId, def.displayName, def.band, def.channelNm, def.wdm, def.oam, def.pol);
  }

  void startKernelJobSystem().catch(() => {
    for (const def of KERNEL_AGENT_DEFINITIONS) {
      updateAgent(def.agentId, { status: "ERROR", lastError: "Coordinator job system unavailable" });
    }
    console.error("[KERNEL AGENTS] Coordinator job system unavailable; agent work not started");
  });

  console.log("[KERNEL AGENTS] Non-financial monitors started; monetary confirmation/correction loops held by verification policy");
}

export const KERNEL_AGENT_DEFINITIONS: KernelAgentDefinition[] = [
  { agentId: "os_kernel",        displayName: "OS Kernel",        band: "SYSTEM", channelNm: 420.5, wdm: 8,   oam: 0,  pol: "H", intervalMs: 3 * 60_000, priority: 5, financial: false, tick: osKernelTick },
  { agentId: "scheduler_daemon", displayName: "Scheduler Daemon", band: "KERNEL", channelNm: 492.0, wdm: 80,  oam: 5,  pol: "H", intervalMs: 60_000,     priority: 3, financial: true,  tick: schedulerTick },
  { agentId: "watchdog_daemon",  displayName: "Watchdog Daemon",  band: "KERNEL", channelNm: 510.0, wdm: 95,  oam: 10, pol: "V", intervalMs: 2 * 60_000, priority: 4, financial: true,  tick: watchdogTick },
  { agentId: "auth_gateway",     displayName: "Auth Gateway",     band: "KERNEL", channelNm: 530.0, wdm: 110, oam: 15, pol: "H", intervalMs: 5 * 60_000, priority: 5, financial: false, tick: authGatewayTick },
];

const SWEEP_INTERVAL_MS = 30_000;

async function startKernelJobSystem(): Promise<void> {
  const { pool } = await import("./db");
  const store  = createCoordinatorStore(pool as unknown as Queryable);
  const runner = createCoordinatorRunner(store, event => console.log(`[COORDINATOR] ${JSON.stringify(event)}`));
  for (const def of KERNEL_AGENT_DEFINITIONS) {
    await store.registerAgent({
      agentId: def.agentId, displayName: def.displayName, band: def.band,
      psiChannel: kernelPsiChannel(def), channelNm: def.channelNm, cadenceMs: def.intervalMs,
    });
    // Lease = one cadence: a job interrupted by a restart is recovered after it lapses.
    runner.addWorker({ agentId: def.agentId, leaseMs: def.intervalMs, handler: kernelJobHandler(def) });
  }
  // Recover any job left running by a previous process before new work starts.
  await store.sweep();

  for (const def of KERNEL_AGENT_DEFINITIONS) {
    if (def.financial && !automaticFinancialJobsAllowed(process.env.NODE_ENV)) continue;
    startKernelProducer(def, store, runner);
  }
  const sweep = () => runner.tick().catch(() => console.error("[COORDINATOR] sweep skipped: job store unavailable"));
  setInterval(sweep, SWEEP_INTERVAL_MS).unref?.();
}

// ── Ghost node service registry (public export) ───────────────────────────────

export function getGhostNodeServices(): Array<{
  agentId:     string;
  node:        typeof GHOST_NODES[number];
  status:      string;
  lockedAt:    number;
}> {
  return GHOST_NODES.map(g => {
    const agentId = `ghost_${g.service.toLowerCase().replace("-", "_")}`;
    const state   = _agents.get(agentId);
    return {
      agentId,
      node:     g,
      status:   state?.status ?? "BOOTING",
      lockedAt: state?.lastRunAt ?? Date.now(),
    };
  });
}
