// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Website-Router-to-Worker Telemetry Propagation & Analyst Worker.
 *
 * Flow:
 * 1. Express router (`traffic-logger.ts`) calls `propagateRouterTelemetry(...)`
 *    with ALREADY privacy-minimised fields (zero raw IPs, zero user IDs, zero
 *    wave addresses, zero query strings).
 * 2. A bounded in-memory accumulator holds live counts between 15-minute
 *    Coordinator worker slots.
 * 3. `telemetry_analyst` registers on its dedicated Coordinator Ψ channel
 *    (`Ψ(92,14,H)`) and runs a slot-keyed 15-minute job (`telemetry:slot:...`)
 *    — plus on-demand admin triggers — to evaluate and categorize telemetry
 *    into a legible `TelemetryStatisticsReport`.
 */

import {
  PAGE_CATEGORY_LABELS,
  REFERRAL_CHANNEL_LABELS,
  TELEMETRY_ANALYST_AGENT,
  TELEMETRY_JOB_KIND,
  TRAFFIC_CATEGORY_LABELS,
  categorizePath,
  categorizeReferer,
  categorizeTrafficBucket,
  evaluateHealthVerdict,
  roundSharePct,
  telemetrySlotKey,
  type CategoryStat,
  type CountryStat,
  type LiveRouterBufferSnapshot,
  type PageCategory,
  type PageCategoryStat,
  type ReferralChannel,
  type ReferralStat,
  type StatusClassBreakdown,
  type TelemetryStatisticsReport,
  type TelemetryWindowSummary,
  type TrafficCategory,
} from "@shared/telemetry-statistics";
import {
  createCoordinatorRunner,
  createCoordinatorStore,
  type CoordinatorJob,
  type CoordinatorRunner,
  type CoordinatorStore,
  type Queryable,
} from "./coordinator-jobs";

export interface RouterTelemetrySignal {
  readonly storedPath: string;
  readonly storedReferer: string | null;
  readonly statusCode: number;
  readonly country: string | null;
  readonly isBot: boolean;
  readonly botName: string | null;
  readonly isDatacenter: boolean;
}

function emptyTrafficMap(): Record<TrafficCategory, number> {
  return {
    human_organic: 0,
    internal_au: 0,
    search_social_bot: 0,
    scanner_probe: 0,
    datacenter_nonbot: 0,
  };
}

function emptyPageMap(): Record<PageCategory, number> {
  return {
    landing: 0,
    core_wls_physics: 0,
    docs_guides: 0,
    api: 0,
    auth_probe: 0,
    static_asset: 0,
    other: 0,
  };
}

function emptyReferralMap(): Record<ReferralChannel, number> {
  return {
    x_twitter: 0,
    facebook: 0,
    instagram: 0,
    google_search: 0,
    sister_domains: 0,
    direct: 0,
    own_origin: 0,
    other: 0,
  };
}

function emptyStatus(): StatusClassBreakdown {
  return { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0, blocked403: 0, notFound404: 0 };
}

/** Bounded, zero-PII in-memory accumulator fed directly by the website router. */
export class RouterTelemetryAccumulator {
  private sinceIso = new Date().toISOString();
  private totalPropagated = 0;
  private byTraffic = emptyTrafficMap();
  private byPage = emptyPageMap();
  private byReferral = emptyReferralMap();
  private status = { ...emptyStatus() };

  record(signal: RouterTelemetrySignal): void {
    this.totalPropagated += 1;
    const tCat = categorizeTrafficBucket({
      isBot: signal.isBot,
      botName: signal.botName,
      isDatacenter: signal.isDatacenter,
      statusCode: signal.statusCode,
      country: signal.country,
      path: signal.storedPath,
    });
    const pCat = categorizePath(signal.storedPath);
    const rCat = categorizeReferer(signal.storedReferer);

    this.byTraffic[tCat] += 1;
    this.byPage[pCat] += 1;
    this.byReferral[rCat] += 1;

    if (signal.statusCode >= 500) this.status.s5xx += 1;
    else if (signal.statusCode >= 400) {
      this.status.s4xx += 1;
      if (signal.statusCode === 403) this.status.blocked403 += 1;
      if (signal.statusCode === 404) this.status.notFound404 += 1;
    } else if (signal.statusCode >= 300) this.status.s3xx += 1;
    else this.status.s2xx += 1;
  }

  snapshot(reset = false): LiveRouterBufferSnapshot {
    const snap: LiveRouterBufferSnapshot = {
      sinceIso: this.sinceIso,
      totalPropagated: this.totalPropagated,
      byTrafficCategory: { ...this.byTraffic },
      byPageCategory: { ...this.byPage },
      byReferralChannel: { ...this.byReferral },
      status: { ...this.status },
    };
    if (reset) {
      this.sinceIso = new Date().toISOString();
      this.totalPropagated = 0;
      this.byTraffic = emptyTrafficMap();
      this.byPage = emptyPageMap();
      this.byReferral = emptyReferralMap();
      this.status = { ...emptyStatus() };
    }
    return snap;
  }
}

export const routerTelemetryAccumulator = new RouterTelemetryAccumulator();

/** Called by `traffic-logger.ts` on every routed request with already-sanitized metadata only. */
export function propagateRouterTelemetry(signal: RouterTelemetrySignal): void {
  try {
    routerTelemetryAccumulator.record(signal);
  } catch {
    // Telemetry propagation must never disrupt request handling.
  }
}

interface RawTrafficRow {
  path: string | null;
  referer: string | null;
  status_code: number | string | null;
  country: string | null;
  is_bot: boolean | null;
  bot_name: string | null;
  is_datacenter_ip: boolean | null;
  hits: number | string;
}

/** Summarizes grouped SQL rows (zero PII) into a legible `TelemetryWindowSummary`. */
export function buildWindowSummaryFromRows(
  windowLabel: "24h" | "7d",
  rows: readonly RawTrafficRow[],
  prev24hRefRows?: readonly { referer: string | null; hits: number | string }[],
): TelemetryWindowSummary {
  let totalHits = 0;
  const tMap = emptyTrafficMap();
  const pMap = emptyPageMap();
  const rMap = emptyReferralMap();
  const countryMap = new Map<string, number>();
  const status = { ...emptyStatus() };

  for (const row of rows) {
    const hits = Number(row.hits) || 0;
    if (hits <= 0) continue;
    const code = Number(row.status_code) || 200;
    totalHits += hits;

    const tCat = categorizeTrafficBucket({
      isBot: Boolean(row.is_bot),
      botName: row.bot_name,
      isDatacenter: Boolean(row.is_datacenter_ip),
      statusCode: code,
      country: row.country,
      path: row.path,
    });
    const pCat = categorizePath(row.path);
    const rCat = categorizeReferer(row.referer);

    tMap[tCat] += hits;
    pMap[pCat] += hits;
    // Track referrals for human/residential traffic so bots don't distort channel mix
    if (tCat === "human_organic" || tCat === "internal_au") {
      rMap[rCat] += hits;
      const cc = (row.country ?? "").trim().toUpperCase() || "UNKNOWN";
      countryMap.set(cc, (countryMap.get(cc) ?? 0) + hits);
    }

    if (code >= 500) status.s5xx += hits;
    else if (code >= 400) {
      status.s4xx += hits;
      if (code === 403) status.blocked403 += hits;
      if (code === 404) status.notFound404 += hits;
    } else if (code >= 300) status.s3xx += hits;
    else status.s2xx += hits;
  }

  const prevRefMap = emptyReferralMap();
  if (prev24hRefRows) {
    for (const r of prev24hRefRows) {
      const hits = Number(r.hits) || 0;
      if (hits <= 0) continue;
      prevRefMap[categorizeReferer(r.referer)] += hits;
    }
  }

  const trafficCategories: CategoryStat[] = (Object.keys(tMap) as TrafficCategory[])
    .map((key) => ({
      key,
      label: TRAFFIC_CATEGORY_LABELS[key],
      hits: tMap[key],
      sharePct: roundSharePct(tMap[key], totalHits),
    }))
    .sort((a, b) => b.hits - a.hits);

  const pageCategories: PageCategoryStat[] = (Object.keys(pMap) as PageCategory[])
    .map((key) => ({
      key,
      label: PAGE_CATEGORY_LABELS[key],
      hits: pMap[key],
      sharePct: roundSharePct(pMap[key], totalHits),
    }))
    .sort((a, b) => b.hits - a.hits);

  const totalHumanRefs = Object.values(rMap).reduce((s, n) => s + n, 0);
  const referralChannels: ReferralStat[] = (Object.keys(rMap) as ReferralChannel[])
    .map((key) => {
      const hits = rMap[key];
      const base: ReferralStat = {
        key,
        label: REFERRAL_CHANNEL_LABELS[key],
        hits,
        sharePct: roundSharePct(hits, totalHumanRefs),
        ...(prev24hRefRows
          ? { prevHits24h: prevRefMap[key], delta24h: hits - prevRefMap[key] }
          : {}),
      };
      return base;
    })
    .filter((c) => c.hits > 0 || (c.prevHits24h ?? 0) > 0)
    .sort((a, b) => b.hits - a.hits);

  const topCountries: CountryStat[] = Array.from(countryMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([country, hits]) => ({
      country,
      hits,
      sharePct: roundSharePct(hits, totalHumanRefs),
    }));

  return {
    windowLabel,
    totalHits,
    humanOrganicHits: tMap.human_organic,
    internalAuHits: tMap.internal_au,
    botHits: tMap.search_social_bot,
    scannerProbeHits: tMap.scanner_probe,
    datacenterHits: tMap.datacenter_nonbot,
    status,
    trafficCategories,
    pageCategories,
    referralChannels,
    topCountries,
  };
}

async function queryGroupedTraffic(db: Queryable, intervalSql: "24 hours" | "7 days"): Promise<RawTrafficRow[]> {
  const { rows } = await db.query(
    `SELECT path, referer, status_code, country, is_bot, bot_name, is_datacenter_ip, COUNT(*)::int AS hits
     FROM traffic_logs
     WHERE created_at >= NOW() - INTERVAL '${intervalSql}'
     GROUP BY path, referer, status_code, country, is_bot, bot_name, is_datacenter_ip`,
  );
  return rows as RawTrafficRow[];
}

async function queryPrev24hHumanReferers(db: Queryable): Promise<{ referer: string | null; hits: number }[]> {
  const { rows } = await db.query(
    `SELECT referer, COUNT(*)::int AS hits
     FROM traffic_logs
     WHERE created_at >= NOW() - INTERVAL '48 hours'
       AND created_at < NOW() - INTERVAL '24 hours'
       AND COALESCE(is_bot, false) = false
       AND COALESCE(is_datacenter_ip, false) = false
     GROUP BY referer`,
  );
  return rows as { referer: string | null; hits: number }[];
}

// ── Worker singleton state ───────────────────────────────────────────────────

let latestReport: TelemetryStatisticsReport | null = null;
let jobsCompleted = 0;
let activeStore: CoordinatorStore | null = null;
let activeRunner: CoordinatorRunner | null = null;
let activePool: Queryable | null = null;
let cadenceTimer: ReturnType<typeof setInterval> | null = null;

export async function runTelemetryCategorization(
  db: Queryable,
  options: { slotKey?: string; jobId?: string | null; resetRouterBuffer?: boolean } = {},
): Promise<TelemetryStatisticsReport> {
  const started = Date.now();
  const slotKey = options.slotKey ?? telemetrySlotKey();
  const liveRouterBuffer = routerTelemetryAccumulator.snapshot(Boolean(options.resetRouterBuffer));

  const [rows24h, prevRefs24h, rows7d] = await Promise.all([
    queryGroupedTraffic(db, "24 hours"),
    queryPrev24hHumanReferers(db),
    queryGroupedTraffic(db, "7 days"),
  ]);

  const last24h = buildWindowSummaryFromRows("24h", rows24h, prevRefs24h);
  const last7d = buildWindowSummaryFromRows("7d", rows7d);
  const { verdict, summary } = evaluateHealthVerdict({
    totalHits: last24h.totalHits,
    s5xx: last24h.status.s5xx,
    scannerProbeHits: last24h.scannerProbeHits,
  });

  jobsCompleted += 1;
  const report: TelemetryStatisticsReport = {
    generatedAt: new Date().toISOString(),
    slotKey,
    cadenceMinutes: TELEMETRY_ANALYST_AGENT.cadenceMs / 60_000,
    healthVerdict: verdict,
    healthSummary: summary,
    liveRouterBuffer,
    last24h,
    last7d,
    workerMeta: {
      agentId: TELEMETRY_ANALYST_AGENT.agentId,
      psiChannel: TELEMETRY_ANALYST_AGENT.psiChannel,
      lastJobId: options.jobId ?? null,
      lastRunMs: Date.now() - started,
      jobsCompleted,
    },
  };

  latestReport = report;
  return report;
}

export async function startTelemetryAnalystWorker(deps?: {
  pool?: Queryable;
  pollMs?: number;
}): Promise<{ enqueueSlot: (slotKey?: string) => Promise<void>; stop: () => void }> {
  const pool = deps?.pool ?? (await import("./db")).pool;
  activePool = pool;

  const store = await createCoordinatorStore(pool);
  activeStore = store;
  await store.registerAgent(TELEMETRY_ANALYST_AGENT);

  const runner = createCoordinatorRunner(store);
  runner.addWorker({
    agentId: TELEMETRY_ANALYST_AGENT.agentId,
    leaseMs: 60_000,
    handler: async (job: CoordinatorJob) => {
      const slot = typeof job.refs.slot === "string" ? job.refs.slot : telemetrySlotKey();
      const report = await runTelemetryCategorization(pool, {
        slotKey: slot,
        jobId: job.id,
        resetRouterBuffer: true,
      });
      return {
        kind: "finished",
        outcome: {
          total_24h: report.last24h.totalHits,
          human_organic_24h: report.last24h.humanOrganicHits,
          scanner_24h: report.last24h.scannerProbeHits,
          errors_5xx: report.last24h.status.s5xx,
          router_propagated: report.liveRouterBuffer.totalPropagated,
        },
      };
    },
  });
  activeRunner = runner;

  const enqueueSlot = async (slot = telemetrySlotKey()) => {
    const snap = routerTelemetryAccumulator.snapshot(false);
    await store.enqueue({
      jobKey: `telemetry:slot:${slot}`,
      kind: TELEMETRY_JOB_KIND,
      targetChannel: TELEMETRY_ANALYST_AGENT.psiChannel,
      maxAttempts: 1,
      refs: {
        slot,
        window: "24h_7d",
        routerEvents: snap.totalPropagated,
      },
    });
    await runner.drain(TELEMETRY_ANALYST_AGENT.agentId);
  };

  // Queue initial slot on startup, then every 15 minutes
  await enqueueSlot().catch(() => {});
  if (cadenceTimer) clearInterval(cadenceTimer);
  cadenceTimer = setInterval(() => {
    enqueueSlot().catch(() => {});
  }, TELEMETRY_ANALYST_AGENT.cadenceMs);

  return {
    enqueueSlot,
    stop: () => {
      if (cadenceTimer) {
        clearInterval(cadenceTimer);
        cadenceTimer = null;
      }
    },
  };
}

/** Returns the latest worker-produced report (or runs a fresh snapshot if none exists yet). */
export async function getLatestTelemetryStatistics(poolOverride?: Queryable): Promise<TelemetryStatisticsReport> {
  if (latestReport) {
    // Always merge the freshest live router buffer view so operators see live propagation
    return {
      ...latestReport,
      liveRouterBuffer: routerTelemetryAccumulator.snapshot(false),
    };
  }
  const db = poolOverride ?? activePool ?? (await import("./db")).pool;
  return runTelemetryCategorization(db, { resetRouterBuffer: false });
}

/** Admin-triggered immediate categorization job on the Coordinator Ψ channel. */
export async function triggerTelemetryAnalysisNow(poolOverride?: Queryable): Promise<TelemetryStatisticsReport> {
  const db = poolOverride ?? activePool ?? (await import("./db")).pool;
  const manualSlot = `${telemetrySlotKey()}-m${Date.now() % 100000}`;
  if (activeStore) {
    const snap = routerTelemetryAccumulator.snapshot(false);
    const job = await activeStore.enqueue({
      jobKey: `telemetry:manual:${manualSlot}`,
      kind: TELEMETRY_JOB_KIND,
      targetChannel: TELEMETRY_ANALYST_AGENT.psiChannel,
      maxAttempts: 1,
      refs: {
        slot: manualSlot,
        window: "24h_7d",
        routerEvents: snap.totalPropagated,
      },
    });
    if (activeRunner) {
      await activeRunner.drain(TELEMETRY_ANALYST_AGENT.agentId);
      if (latestReport && job && latestReport.workerMeta.lastJobId === job.id) {
        return latestReport;
      }
    }
  }
  return runTelemetryCategorization(db, { slotKey: manualSlot, resetRouterBuffer: true });
}
