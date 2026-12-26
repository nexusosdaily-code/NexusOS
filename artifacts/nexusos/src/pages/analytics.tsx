import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Link } from "wouter";
import {
  BarChart3,
  Activity,
  Waves,
  Atom,
  ArrowLeft,
  ShieldCheck,
  RefreshCw,
  AlertTriangle,
  Blocks,
  Receipt,
  Server,
  Cpu,
  ExternalLink,
  Loader2,
} from "lucide-react";
import type { ExplorerBlock, ExplorerOverview, ExplorerPage } from "@shared/explorer";
import {
  readValidated,
  validateExplorerBlock,
  validateExplorerOverview,
  validateExplorerPage,
} from "@/lib/explorer-read";
import { publicChainQueryOptions } from "@/lib/queryClient";
import { usePageMeta } from "@/hooks/use-page-meta";

const PLANCK_CONSTANT = 6.62607015e-34;
const SPEED_OF_LIGHT = 299792458;
const ACTIVE_BEACON_WINDOW_SEC = 300;
const RECENT_BLOCKS_LIMIT = 25;

export interface PublicTelemetryNode {
  id: string;
  emissionBand: string;
  status: string;
  lastBeaconAt?: string;
}

export interface PublicNetworkNodesSummary {
  nodes: PublicTelemetryNode[];
  total: number;
  active: number;
}

export interface BandDistributionEntry {
  key: string;
  label: string;
  minNm: number | null;
  maxNm: number | null;
  count: number;
  activeCount: number;
  percentage: number;
  color: string;
}

interface CanonicalBand {
  key: string;
  label: string;
  minNm: number;
  maxNm: number;
}

const CANONICAL_BANDS: CanonicalBand[] = [
  { key: "VIOLET", label: "Violet", minNm: 380, maxNm: 450 },
  { key: "BLUE", label: "Blue", minNm: 450, maxNm: 495 },
  { key: "CYAN", label: "Cyan", minNm: 495, maxNm: 520 },
  { key: "GREEN", label: "Green", minNm: 520, maxNm: 565 },
  { key: "YELLOW", label: "Yellow", minNm: 565, maxNm: 590 },
  { key: "ORANGE", label: "Orange", minNm: 590, maxNm: 625 },
  { key: "RED", label: "Red", minNm: 625, maxNm: 780 },
];

const BLOCK_KIND_LABELS: Record<ExplorerBlock["kind"], string> = {
  monetary: "Monetary Receipt",
  wls_file: "WLS File",
  wls_build: "WLS Build",
  wls_contract: "WLS Contract",
  legacy: "Legacy",
};

const INTEGRITY_LABELS: Record<ExplorerBlock["integrity"], string> = {
  public_linkage_checked: "Public linkage checked",
  reconciliation_required: "Reconciliation required",
  legacy_unverified: "Legacy unverified",
};

function wavelengthToColor(wavelengthNm: number): string {
  let r = 0, g = 0, b = 0;
  if (wavelengthNm >= 380 && wavelengthNm < 440) {
    r = -(wavelengthNm - 440) / (440 - 380);
    b = 1;
  } else if (wavelengthNm >= 440 && wavelengthNm < 490) {
    g = (wavelengthNm - 440) / (490 - 440);
    b = 1;
  } else if (wavelengthNm >= 490 && wavelengthNm < 510) {
    g = 1;
    b = -(wavelengthNm - 510) / (510 - 490);
  } else if (wavelengthNm >= 510 && wavelengthNm < 580) {
    r = (wavelengthNm - 510) / (580 - 510);
    g = 1;
  } else if (wavelengthNm >= 580 && wavelengthNm < 645) {
    r = 1;
    g = -(wavelengthNm - 645) / (645 - 580);
  } else if (wavelengthNm >= 645 && wavelengthNm <= 780) {
    r = 1;
  }
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function validatePublicNetworkNodes(value: unknown): PublicNetworkNodesSummary {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Network nodes response is malformed");
  }
  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj.nodes) || !isSafeNonNegativeInt(obj.total) || !isSafeNonNegativeInt(obj.active)) {
    throw new Error("Network nodes response is malformed");
  }
  const nodes: PublicTelemetryNode[] = obj.nodes.map((item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Network node item is malformed");
    }
    const row = item as Record<string, unknown>;
    if (
      typeof row.id !== "string" ||
      row.id.trim().length === 0 ||
      typeof row.emissionBand !== "string" ||
      typeof row.status !== "string"
    ) {
      throw new Error("Network node item is malformed");
    }
    return {
      id: row.id,
      emissionBand: row.emissionBand,
      status: row.status,
      ...(typeof row.lastBeaconAt === "string" ? { lastBeaconAt: row.lastBeaconAt } : {}),
    };
  });
  return { nodes, total: obj.total, active: obj.active };
}

function isNodeRecentlyActive(node: PublicTelemetryNode, nowMs: number): boolean {
  if (node.status !== "active") return false;
  if (!node.lastBeaconAt) return true;
  const beaconMs = Date.parse(node.lastBeaconAt);
  if (!Number.isFinite(beaconMs)) return false;
  return (nowMs - beaconMs) / 1000 < ACTIVE_BEACON_WINDOW_SEC;
}

export function computeBandDistribution(
  nodes: PublicTelemetryNode[],
  nowMs: number = Date.now(),
): BandDistributionEntry[] {
  const counts = new Map<string, { count: number; activeCount: number }>();
  for (const node of nodes) {
    const raw = node.emissionBand.trim().toUpperCase();
    const key = raw.length > 0 ? raw : "OTHER";
    const current = counts.get(key) ?? { count: 0, activeCount: 0 };
    current.count += 1;
    if (isNodeRecentlyActive(node, nowMs)) {
      current.activeCount += 1;
    }
    counts.set(key, current);
  }

  const total = nodes.length;
  const canonicalKeys = new Set(CANONICAL_BANDS.map((b) => b.key));
  const result: BandDistributionEntry[] = CANONICAL_BANDS.map((band) => {
    const bucket = counts.get(band.key) ?? { count: 0, activeCount: 0 };
    return {
      key: band.key,
      label: band.label,
      minNm: band.minNm,
      maxNm: band.maxNm,
      count: bucket.count,
      activeCount: bucket.activeCount,
      percentage: total > 0 ? Math.round((bucket.count / total) * 100) : 0,
      color: wavelengthToColor((band.minNm + band.maxNm) / 2),
    };
  });

  for (const [key, bucket] of counts.entries()) {
    if (canonicalKeys.has(key)) continue;
    const label = key.charAt(0) + key.slice(1).toLowerCase();
    result.push({
      key,
      label,
      minNm: null,
      maxNm: null,
      count: bucket.count,
      activeCount: bucket.activeCount,
      percentage: total > 0 ? Math.round((bucket.count / total) * 100) : 0,
      color: "rgb(148, 163, 184)",
    });
  }

  return result;
}

export function computeBlockKindBreakdown(blocks: ExplorerBlock[]): Array<{
  kind: ExplorerBlock["kind"];
  label: string;
  count: number;
  percentage: number;
}> {
  const counts = new Map<ExplorerBlock["kind"], number>();
  for (const block of blocks) {
    counts.set(block.kind, (counts.get(block.kind) ?? 0) + 1);
  }
  const total = blocks.length;
  return (Object.keys(BLOCK_KIND_LABELS) as ExplorerBlock["kind"][])
    .map((kind) => {
      const count = counts.get(kind) ?? 0;
      return {
        kind,
        label: BLOCK_KIND_LABELS[kind],
        count,
        percentage: total > 0 ? Math.round((count / total) * 100) : 0,
      };
    })
    .filter((entry) => entry.count > 0);
}

function formatObservedTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function ErrorCallout({
  testId,
  title,
  detail,
  onRetry,
}: {
  testId: string;
  title: string;
  detail: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="rounded-lg border border-red-500/40 bg-red-950/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      role="alert"
      data-testid={testId}
    >
      <div className="flex items-start gap-3 min-w-0">
        <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <div className="text-sm font-semibold text-red-200">{title}</div>
          <p className="text-xs text-red-300/80 mt-0.5 break-words">{detail}</p>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        className="border-red-400/40 text-red-200 hover:bg-red-900/40 shrink-0 self-start sm:self-center"
        data-testid={`${testId}-retry`}
      >
        <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
        Retry
      </Button>
    </div>
  );
}

function LoadingState({ testId, label }: { testId: string; label: string }) {
  return (
    <div
      className="flex items-center justify-center gap-2 py-8 text-sm text-gray-400"
      data-testid={testId}
    >
      <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
      <span>{label}</span>
    </div>
  );
}

export default function AnalyticsPage() {
  usePageMeta({
    title: "Spectral Analytics — NexusOS",
    description:
      "Live privacy-safe aggregate telemetry for confirmed NexusOS blocks, public receipts, and active spectral network nodes.",
  });

  const overviewQuery = useQuery<ExplorerOverview>({
    queryKey: ["/api/explorer/overview"],
    queryFn: ({ signal }) =>
      readValidated("/api/explorer/overview", validateExplorerOverview, signal),
    ...publicChainQueryOptions,
  });

  const blocksQuery = useQuery<ExplorerPage<ExplorerBlock>>({
    queryKey: ["/api/explorer/blocks", RECENT_BLOCKS_LIMIT],
    queryFn: ({ signal }) =>
      readValidated(
        `/api/explorer/blocks?limit=${RECENT_BLOCKS_LIMIT}&offset=0`,
        (value) => validateExplorerPage(value, validateExplorerBlock),
        signal,
      ),
    ...publicChainQueryOptions,
  });

  const nodesQuery = useQuery<PublicNetworkNodesSummary>({
    queryKey: ["/api/network/nodes"],
    queryFn: ({ signal }) =>
      readValidated("/api/network/nodes", validatePublicNetworkNodes, signal),
    ...publicChainQueryOptions,
  });

  const overview = overviewQuery.isError ? undefined : overviewQuery.data;
  const blocksPage = blocksQuery.isError ? undefined : blocksQuery.data;
  const nodesData = nodesQuery.isError ? undefined : nodesQuery.data;

  const isRefreshing =
    overviewQuery.isFetching || blocksQuery.isFetching || nodesQuery.isFetching;

  const handleRefreshAll = () => {
    void overviewQuery.refetch();
    void blocksQuery.refetch();
    void nodesQuery.refetch();
  };

  const bandDistribution = nodesData ? computeBandDistribution(nodesData.nodes) : [];
  const populatedBands = bandDistribution.filter((b) => b.count > 0);
  const blockKindBreakdown = blocksPage ? computeBlockKindBreakdown(blocksPage.items) : [];

  const verifiedRecentCount = blocksPage
    ? blocksPage.items.filter((b) => b.integrity === "public_linkage_checked").length
    : 0;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-950 p-3 sm:p-4 md:p-6 overflow-x-hidden">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <Link href="/">
            <Button
              variant="ghost"
              size="sm"
              className="text-gray-400 hover:text-white px-2 sm:px-3"
              data-testid="button-back"
            >
              <ArrowLeft className="w-4 h-4 mr-1.5" />
              Back to Home
            </Button>
          </Link>

          <div className="flex items-center gap-2">
            {overview?.observedAt && (
              <span
                className="text-xs text-gray-400 font-mono hidden sm:inline"
                data-testid="text-observed-at"
              >
                Observed: {formatObservedTime(overview.observedAt)}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshAll}
              disabled={isRefreshing}
              className="border-purple-500/40 text-purple-200 hover:bg-purple-950/60"
              data-testid="button-refresh"
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isRefreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </div>

        <div className="text-center mb-6">
          <div className="flex items-center justify-center gap-2.5 mb-3">
            <BarChart3 className="w-8 h-8 sm:w-10 sm:h-10 text-purple-400 shrink-0" />
            <h1
              className="text-2xl sm:text-4xl font-bold bg-gradient-to-r from-purple-400 via-pink-400 to-cyan-400 bg-clip-text text-transparent"
              data-testid="text-title"
            >
              Spectral Analytics
            </h1>
          </div>
          <p className="text-base sm:text-xl text-purple-300 mb-2">
            Live public chain telemetry and spectral band distribution
          </p>
          <p className="text-xs sm:text-sm text-gray-400 font-mono">
            Live data from public Explorer and network node directory
          </p>
        </div>

        <div
          className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3.5 py-2.5 mb-6 flex items-start gap-2.5 text-xs sm:text-sm text-emerald-200/90"
          data-testid="privacy-notice"
        >
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <p className="min-w-0">
            <span className="font-semibold text-emerald-300">Public aggregates only:</span>{" "}
            Metrics reflect confirmed public chain blocks, public receipts, and registered public
            network nodes. No private messages, private vault files, personal identities, or
            operator logs are accessed or displayed.
          </p>
        </div>

        {overviewQuery.isError && (
          <div className="mb-4">
            <ErrorCallout
              testId="error-explorer-overview"
              title="Explorer overview is unavailable"
              detail="Could not load confirmed block and public receipt counts from /api/explorer/overview. No placeholder numbers are shown."
              onRetry={() => void overviewQuery.refetch()}
            />
          </div>
        )}

        {nodesQuery.isError && (
          <div className="mb-4">
            <ErrorCallout
              testId="error-network-nodes"
              title="Network node telemetry is unavailable"
              detail="Could not load active node counts or spectral band distribution from /api/network/nodes. No placeholder numbers are shown."
              onRetry={() => void nodesQuery.refetch()}
            />
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
          <Card
            className="bg-gradient-to-br from-purple-900/20 to-purple-950/20 border-purple-500/30 p-3 sm:p-4 min-w-0"
            data-testid="card-confirmed-blocks"
          >
            <div className="flex items-center gap-1.5 text-purple-400 text-xs sm:text-sm mb-1">
              <Blocks className="w-4 h-4 shrink-0" />
              <span className="truncate">BLOCKS</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-white font-mono truncate">
              {overviewQuery.isPending
                ? "…"
                : overview
                  ? overview.blockCount.toLocaleString()
                  : "Unavailable"}
            </div>
            <div className="text-purple-300 text-xs mt-0.5 truncate">
              {overviewQuery.isPending
                ? "Loading overview"
                : overview
                  ? overview.highestBlockNumber !== null
                    ? `Height #${overview.highestBlockNumber.toLocaleString()}`
                    : "No blocks yet"
                  : "Feed error"}
            </div>
          </Card>

          <Card
            className="bg-gradient-to-br from-cyan-900/20 to-cyan-950/20 border-cyan-500/30 p-3 sm:p-4 min-w-0"
            data-testid="card-public-receipts"
          >
            <div className="flex items-center gap-1.5 text-cyan-400 text-xs sm:text-sm mb-1">
              <Receipt className="w-4 h-4 shrink-0" />
              <span className="truncate">RECEIPTS</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-white font-mono truncate">
              {overviewQuery.isPending
                ? "…"
                : overview
                  ? overview.monetaryBlockCount.toLocaleString()
                  : "Unavailable"}
            </div>
            <div className="text-cyan-300 text-xs mt-0.5 truncate">
              {overviewQuery.isPending
                ? "Loading overview"
                : overview
                  ? "Public receipt blocks"
                  : "Feed error"}
            </div>
          </Card>

          <Card
            className="bg-gradient-to-br from-emerald-900/20 to-emerald-950/20 border-emerald-500/30 p-3 sm:p-4 min-w-0"
            data-testid="card-active-nodes"
          >
            <div className="flex items-center gap-1.5 text-emerald-400 text-xs sm:text-sm mb-1">
              <Server className="w-4 h-4 shrink-0" />
              <span className="truncate">ACTIVE NODES</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-white font-mono truncate">
              {nodesQuery.isPending
                ? "…"
                : nodesData
                  ? nodesData.active.toLocaleString()
                  : "Unavailable"}
            </div>
            <div className="text-emerald-300 text-xs mt-0.5 truncate">
              {nodesQuery.isPending
                ? "Loading nodes"
                : nodesData
                  ? `of ${nodesData.total.toLocaleString()} registered`
                  : "Feed error"}
            </div>
          </Card>

          <Card
            className="bg-gradient-to-br from-amber-900/20 to-amber-950/20 border-amber-500/30 p-3 sm:p-4 min-w-0"
            data-testid="card-public-executions"
          >
            <div className="flex items-center gap-1.5 text-amber-400 text-xs sm:text-sm mb-1">
              <Cpu className="w-4 h-4 shrink-0" />
              <span className="truncate">EXECUTIONS</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-white font-mono truncate">
              {overviewQuery.isPending
                ? "…"
                : overview
                  ? overview.publicExecutionCount.toLocaleString()
                  : "Unavailable"}
            </div>
            <div className="text-amber-300 text-xs mt-0.5 truncate">
              {overviewQuery.isPending
                ? "Loading overview"
                : overview
                  ? "Public contract runs"
                  : "Feed error"}
            </div>
          </Card>
        </div>

        <Tabs defaultValue="spectrum" className="space-y-6">
          <TabsList
            className="grid w-full grid-cols-3 bg-slate-900/50 text-xs sm:text-sm"
            data-testid="tabs-analytics"
          >
            <TabsTrigger value="spectrum" data-testid="tab-spectrum">
              Spectrum Bands
            </TabsTrigger>
            <TabsTrigger value="blocks" data-testid="tab-blocks">
              Recent Blocks
            </TabsTrigger>
            <TabsTrigger value="physics" data-testid="tab-physics">
              Physics Ref
            </TabsTrigger>
          </TabsList>

          <TabsContent value="spectrum" className="space-y-6">
            <Card
              className="bg-slate-900/60 border-purple-500/30 p-4 sm:p-6"
              data-testid="card-spectrum-distribution"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-lg sm:text-xl font-bold text-purple-400 flex items-center gap-2">
                  <Waves className="w-5 h-5 shrink-0" />
                  Spectral Band Distribution
                </h2>
                {nodesData && (
                  <Badge
                    variant="outline"
                    className="border-purple-400/40 text-purple-200 font-mono text-xs"
                  >
                    {nodesData.total.toLocaleString()} public{" "}
                    {nodesData.total === 1 ? "node" : "nodes"}
                  </Badge>
                )}
              </div>

              {nodesQuery.isPending ? (
                <LoadingState
                  testId="loading-spectrum-distribution"
                  label="Loading public network node bands…"
                />
              ) : nodesQuery.isError ? (
                <ErrorCallout
                  testId="error-spectrum-distribution"
                  title="Band distribution unavailable"
                  detail="Live network node data could not be loaded."
                  onRetry={() => void nodesQuery.refetch()}
                />
              ) : !nodesData || nodesData.nodes.length === 0 ? (
                <div
                  className="rounded-lg border border-slate-700/80 bg-slate-800/40 p-6 text-center text-sm text-gray-400"
                  data-testid="empty-spectrum-distribution"
                >
                  No public network nodes are registered yet. Spectral band shares will appear
                  here once public nodes announce their emission bands.
                </div>
              ) : (
                <>
                  <div
                    className="h-12 sm:h-14 rounded-lg overflow-hidden flex mb-4 border border-slate-700/70"
                    data-testid="spectrum-bar"
                  >
                    {populatedBands.map((band) => (
                      <div
                        key={band.key}
                        className="h-full relative group transition-all flex items-center justify-center"
                        style={{
                          flex: band.count,
                          background:
                            band.minNm !== null && band.maxNm !== null
                              ? `linear-gradient(to right, ${wavelengthToColor(band.minNm)}, ${wavelengthToColor(band.maxNm)})`
                              : band.color,
                        }}
                        title={`${band.label}: ${band.count} nodes (${band.percentage}%)`}
                        data-testid={`spectrum-band-${band.key.toLowerCase()}`}
                      >
                        {band.percentage >= 12 && (
                          <span className="text-slate-950 text-xs font-bold px-1 truncate">
                            {band.percentage}%
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {bandDistribution.map((band) => (
                      <div
                        key={band.key}
                        className="bg-slate-800/50 rounded-lg p-3 border border-slate-700 min-w-0"
                        data-testid={`band-stats-${band.key.toLowerCase()}`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: band.color }}
                            />
                            <span className="text-white text-sm font-medium truncate">
                              {band.label}
                            </span>
                          </div>
                          <span className="text-xs font-mono text-gray-300 shrink-0">
                            {band.percentage}%
                          </span>
                        </div>
                        <div className="text-xs text-gray-400">
                          {band.minNm !== null && band.maxNm !== null
                            ? `${band.minNm}–${band.maxNm} nm`
                            : "Unlisted band"}
                        </div>
                        <div className="mt-2">
                          <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${band.percentage}%`,
                                backgroundColor: band.color,
                              }}
                            />
                          </div>
                          <div className="flex justify-between text-xs mt-1.5 text-gray-400 font-mono">
                            <span>
                              {band.count} {band.count === 1 ? "node" : "nodes"}
                            </span>
                            <span className="text-emerald-400">{band.activeCount} active</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Card>

            <Card
              className="bg-slate-900/60 border-cyan-500/30 p-4 sm:p-6"
              data-testid="card-block-breakdown"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h3 className="text-lg font-bold text-cyan-400 flex items-center gap-2">
                  <Activity className="w-5 h-5 shrink-0" />
                  Recent Public Block Breakdown
                </h3>
                {blocksPage && (
                  <span className="text-xs text-gray-400 font-mono">
                    Latest {blocksPage.items.length} of {blocksPage.total.toLocaleString()} blocks
                  </span>
                )}
              </div>

              {blocksQuery.isPending ? (
                <LoadingState
                  testId="loading-block-breakdown"
                  label="Loading recent public blocks…"
                />
              ) : blocksQuery.isError ? (
                <ErrorCallout
                  testId="error-block-breakdown"
                  title="Recent block breakdown unavailable"
                  detail="Could not load recent public blocks from /api/explorer/blocks."
                  onRetry={() => void blocksQuery.refetch()}
                />
              ) : !blocksPage || blocksPage.items.length === 0 ? (
                <div
                  className="rounded-lg border border-slate-700/80 bg-slate-800/40 p-6 text-center text-sm text-gray-400"
                  data-testid="empty-block-breakdown"
                >
                  No public blocks recorded yet.
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-3">
                    {blockKindBreakdown.map((item) => (
                      <div key={item.kind} data-testid={`block-kind-${item.kind}`}>
                        <div className="flex justify-between text-xs sm:text-sm mb-1 gap-2">
                          <span className="text-gray-200 truncate">{item.label}</span>
                          <span className="text-gray-400 font-mono shrink-0">
                            {item.count} ({item.percentage}%)
                          </span>
                        </div>
                        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-cyan-500"
                            style={{ width: `${item.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="pt-3 border-t border-slate-700/80 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
                    <span>
                      Public linkage checked in this window:{" "}
                      <span className="text-emerald-400 font-mono font-semibold">
                        {verifiedRecentCount} / {blocksPage.items.length}
                      </span>
                    </span>
                    {overview && overview.numberingGaps > 0 && (
                      <span className="text-amber-300 font-mono">
                        Numbering gaps: {overview.numberingGaps.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="blocks" className="space-y-6">
            <Card
              className="bg-slate-900/60 border-amber-500/30 p-4 sm:p-6"
              data-testid="card-recent-blocks"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-lg sm:text-xl font-bold text-amber-400 flex items-center gap-2">
                  <Blocks className="w-5 h-5 shrink-0" />
                  Recent Public Blocks
                </h2>
                <Link href="/nexus-explorer">
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-amber-500/40 text-amber-200 hover:bg-amber-950/50 text-xs"
                    data-testid="link-open-explorer"
                  >
                    Open Explorer
                    <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                  </Button>
                </Link>
              </div>

              {blocksQuery.isPending ? (
                <LoadingState
                  testId="loading-recent-blocks"
                  label="Loading recent public blocks…"
                />
              ) : blocksQuery.isError ? (
                <ErrorCallout
                  testId="error-recent-blocks"
                  title="Recent public blocks unavailable"
                  detail="Could not load recent public blocks from /api/explorer/blocks."
                  onRetry={() => void blocksQuery.refetch()}
                />
              ) : !blocksPage || blocksPage.items.length === 0 ? (
                <div
                  className="rounded-lg border border-slate-700/80 bg-slate-800/40 p-6 text-center text-sm text-gray-400"
                  data-testid="empty-recent-blocks"
                >
                  No public blocks recorded yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {blocksPage.items.map((block) => (
                    <div
                      key={block.id}
                      className="bg-slate-800/50 border border-slate-700 rounded-lg p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      data-testid={`recent-block-${block.blockNumber}`}
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-white font-mono font-semibold text-sm">
                          #{block.blockNumber.toLocaleString()}
                        </span>
                        <Badge
                          variant="outline"
                          className="text-xs border-cyan-500/40 text-cyan-200"
                        >
                          {BLOCK_KIND_LABELS[block.kind]}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`text-xs ${
                            block.integrity === "public_linkage_checked"
                              ? "border-emerald-500/40 text-emerald-300"
                              : block.integrity === "reconciliation_required"
                                ? "border-amber-500/40 text-amber-300"
                                : "border-slate-500/40 text-gray-300"
                          }`}
                        >
                          {INTEGRITY_LABELS[block.integrity]}
                        </Badge>
                      </div>
                      <div className="text-xs text-gray-400 font-mono shrink-0">
                        {formatObservedTime(block.recordedAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="physics" className="space-y-6">
            <Card
              className="bg-slate-900/60 border-amber-500/30 p-4 sm:p-6"
              data-testid="card-lambda-physics"
            >
              <h2 className="text-lg sm:text-xl font-bold text-amber-400 mb-4 flex items-center gap-2">
                <Atom className="w-5 h-5 shrink-0" />
                Lambda Boson Physical Constants
              </h2>
              <div className="space-y-4">
                <div className="bg-slate-800/50 rounded-lg p-4 text-center">
                  <div className="text-3xl sm:text-4xl font-bold text-amber-400 font-mono mb-2">
                    Λ = hf/c²
                  </div>
                  <div className="text-gray-400 text-sm">Reference Equation</div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-slate-800/50 rounded-lg p-3">
                    <div className="text-cyan-400 text-sm">h (Planck)</div>
                    <div className="text-white font-mono text-sm">
                      {PLANCK_CONSTANT.toExponential(4)}
                    </div>
                    <div className="text-gray-500 text-xs">J·s</div>
                  </div>
                  <div className="bg-slate-800/50 rounded-lg p-3">
                    <div className="text-orange-400 text-sm">c (Light)</div>
                    <div className="text-white font-mono text-sm">
                      {SPEED_OF_LIGHT.toLocaleString()}
                    </div>
                    <div className="text-gray-500 text-xs">m/s</div>
                  </div>
                  <div className="bg-slate-800/50 rounded-lg p-3">
                    <div className="text-green-400 text-sm">h / c² Factor</div>
                    <div className="text-white font-mono text-sm">
                      {(PLANCK_CONSTANT / SPEED_OF_LIGHT ** 2).toExponential(4)}
                    </div>
                    <div className="text-gray-500 text-xs">kg·s</div>
                  </div>
                  <div className="bg-slate-800/50 rounded-lg p-3">
                    <div className="text-purple-400 text-sm">Visible Spectrum</div>
                    <div className="text-white font-mono text-sm">380–780 nm</div>
                    <div className="text-gray-500 text-xs">7 canonical bands</div>
                  </div>
                </div>
              </div>
            </Card>

            <Card
              className="bg-slate-900/60 border-green-500/30 p-4 sm:p-6"
              data-testid="card-conservation"
            >
              <h3 className="text-lg font-bold text-green-400 mb-4">
                Energy-Mass Conservation Reference
              </h3>
              {(() => {
                const f = 5e14;
                const E_hf = PLANCK_CONSTANT * f;
                const lambda = (PLANCK_CONSTANT * f) / (SPEED_OF_LIGHT * SPEED_OF_LIGHT);
                const E_mc2 = lambda * (SPEED_OF_LIGHT * SPEED_OF_LIGHT);
                const equal = Math.abs(E_hf - E_mc2) < 1e-40;
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="text-center space-y-1.5 bg-slate-800/40 rounded-lg p-3">
                      <div className="text-xl font-bold text-cyan-400 font-mono">E = hf</div>
                      <div className="text-gray-400 text-xs">Energy from frequency</div>
                      <div className="text-xs text-gray-500 font-mono">
                        f = {f.toExponential(2)} Hz
                      </div>
                      <div className="text-base text-white font-mono font-bold">
                        {E_hf.toExponential(4)} J
                      </div>
                    </div>

                    <div className="text-center space-y-1.5 border border-orange-500/30 rounded-lg p-3 bg-orange-500/5">
                      <div className="text-xl font-bold text-orange-400 font-mono">Λ = hf/c²</div>
                      <div className="text-gray-400 text-xs">Reference mass equivalent</div>
                      <div className="text-xs text-gray-500 font-mono">Lambda Boson</div>
                      <div className="text-base text-orange-300 font-mono font-bold">
                        {lambda.toExponential(4)} kg
                      </div>
                    </div>

                    <div className="text-center space-y-1.5 bg-slate-800/40 rounded-lg p-3">
                      <div className="text-xl font-bold text-purple-400 font-mono">E = Λc²</div>
                      <div className="text-gray-400 text-xs">Energy from mass</div>
                      <div className="text-xs text-gray-500 font-mono">
                        c = {SPEED_OF_LIGHT.toExponential(3)} m/s
                      </div>
                      <div className="text-base text-white font-mono font-bold">
                        {E_mc2.toExponential(4)} J
                      </div>
                    </div>

                    <div className="text-center space-y-1.5 bg-slate-800/40 rounded-lg p-3">
                      <div
                        className={`text-xl font-bold font-mono ${
                          equal ? "text-green-400" : "text-red-400"
                        }`}
                      >
                        {equal ? "EQUAL" : "ERROR"}
                      </div>
                      <div className="text-gray-400 text-xs">Identity check</div>
                      <div
                        className={`text-xs font-mono ${equal ? "text-green-400" : "text-red-400"}`}
                      >
                        hf = Λc² = {E_hf.toExponential(2)} J
                      </div>
                    </div>
                  </div>
                );
              })()}
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
