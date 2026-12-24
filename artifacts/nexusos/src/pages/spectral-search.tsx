import { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ArrowLeft,
  ArrowUpRight,
  Search,
  Radio,
  Layers,
  Blocks,
  Receipt,
  FileCode2,
  Play,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { contractAppBand } from "@shared/wls-contract-app-label-rule";
import {
  HUB_EXTENDED_SUBLANES,
  SUBLANE_GROUPS,
  SUBLANE_STATUS_META,
  formatSubLaneCode,
  resolveSubLaneHref,
  type SubLaneStatus,
} from "@shared/wls-hub-sublanes";
import type { ExplorerSearchResult } from "@shared/explorer";
import {
  ExplorerReadError,
  explorerUrl,
  readValidated,
  validateExplorerSearch,
} from "@/lib/explorer-read";

function nmToColor(nm: number): string {
  if (nm < 450) return "#6600cc";
  if (nm < 495) return "#0044ff";
  if (nm < 520) return "#00aaff";
  if (nm < 565) return "#00cc44";
  if (nm < 590) return "#aacc00";
  if (nm < 625) return "#ffaa00";
  return "#ff3300";
}

function nmToBand(nm: number): string {
  return contractAppBand(nm);
}

function ceEncode(name: string): { nm: number; psi: string; band: string } {
  const codes = name
    .toUpperCase()
    .split("")
    .map((c) => c.charCodeAt(0))
    .filter((c) => c >= 32 && c <= 126);
  if (!codes.length) codes.push(77);
  const avg = codes.reduce((a, b) => a + b, 0) / codes.length;
  const nm = parseFloat((380 + ((avg - 32) / 94) * 400).toFixed(2));
  const wdm = Math.floor((nm - 380) / 4) + 1;
  const oam = codes.reduce((a, b) => a + b, 0) % 50;
  const pol = codes.length % 2 === 0 ? "H" : "V";
  return { nm, psi: `Ψ(${wdm},${oam},${pol})`, band: nmToBand(nm) };
}

const H_PLANCK = 6.626e-34;
const C = 3e8;

function calcEnergy(nm: number) {
  const lambda = nm * 1e-9;
  const f = C / lambda;
  const eJ = H_PLANCK * f;
  const eV = eJ / 1.602e-19;
  return { f: (f / 1e12).toFixed(3), eJ: eJ.toExponential(3), eV: eV.toFixed(3) };
}

function shannonEntropy(text: string): {
  H: number;
  Hnorm: number;
  coherence: number;
  occupiedBins: number;
} {
  const chars = text
    .toUpperCase()
    .split("")
    .filter((c) => {
      const code = c.charCodeAt(0);
      return code >= 32 && code <= 126;
    });
  if (chars.length === 0) return { H: 0, Hnorm: 0, coherence: 1, occupiedBins: 0 };

  const bins: Record<number, number> = {};
  chars.forEach((c) => {
    const code = c.charCodeAt(0);
    const wdm = Math.floor(((code - 32) / 94) * 255);
    bins[wdm] = (bins[wdm] || 0) + 1;
  });

  const total = chars.length;
  const probs = Object.values(bins).map((count) => count / total);
  const H = -probs.reduce((sum, p) => sum + (p > 0 ? p * Math.log2(p) : 0), 0);
  const occupied = Object.keys(bins).length;
  const maxH = occupied > 1 ? Math.log2(occupied) : 1;
  const Hnorm = maxH > 0 ? H / maxH : 0;
  return {
    H: parseFloat(H.toFixed(4)),
    Hnorm: parseFloat(Hnorm.toFixed(4)),
    coherence: parseFloat((1 - Hnorm).toFixed(4)),
    occupiedBins: occupied,
  };
}

export type SearchResultSource = "tool" | "explorer" | "node";

export type SearchResultType =
  | "tool"
  | "node"
  | "block"
  | "receipt"
  | "execution"
  | "contract";

export interface SearchResult {
  id: string;
  source: SearchResultSource;
  type: SearchResultType;
  title: string;
  subtitle: string;
  href: string;
  nm: number;
  psi: string;
  band: string;
  delta: number;
  proximityScore: number;
  coherenceScore: number;
  compositeScore: number;
  entropy: number;
  relevanceTier: number;
  statusBadge?: {
    label: string;
    description: string;
    className: string;
  };
  extra?: string;
}

interface PublicNetworkNode {
  id: string;
  name: string;
  purpose?: string | null;
  wavelengthNm: string;
  psiChannel: string;
  emissionBand: string;
  status: string;
  capabilities?: string[];
}

type RawCandidate = Omit<
  SearchResult,
  "delta" | "proximityScore" | "coherenceScore" | "compositeScore" | "entropy"
>;

const STATUS_BADGE_CLASSES: Record<SubLaneStatus, string> = {
  live: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  local: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  spec: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  archive: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

const OFFLINE_BADGE_CLASS = "bg-white/5 text-white/40 border-white/15";

const GROUP_LABEL_MAP = new Map(SUBLANE_GROUPS.map((g) => [g.id, g.label]));

const EXPLORER_IDENTIFIER_RE =
  /^#?(?:\d+|[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|[a-zA-Z0-9][a-zA-Z0-9_-]{0,99})$/i;

export function isExplorerSearchableQuery(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.length >= 1 && trimmed.length <= 100 && EXPLORER_IDENTIFIER_RE.test(trimmed);
}

export function explorerResultHref(result: ExplorerSearchResult): string {
  const view =
    result.type === "receipt"
      ? "receipts"
      : result.type === "execution"
        ? "executions"
        : result.type === "contract"
          ? "contracts"
          : "blocks";
  return explorerUrl(view, result.type, result.id);
}

function matchesTokens(tokens: string[], fields: Array<string | null | undefined>): boolean {
  const haystack = fields
    .filter((f): f is string => typeof f === "string" && f.length > 0)
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function computeRelevanceTier(queryLower: string, title: string, extraFields: string[]): number {
  const titleLower = title.toLowerCase();
  if (titleLower === queryLower) return 4;
  if (titleLower.startsWith(queryLower)) return 3;
  if (titleLower.includes(queryLower)) return 2;
  if (extraFields.some((f) => f.toLowerCase().includes(queryLower))) return 1;
  return 0;
}

function rankResults(queryNm: number, raw: RawCandidate[]): SearchResult[] {
  return raw
    .map((r) => {
      const delta = Math.abs(r.nm - queryNm);
      const proximityScore = 1 / (1 + delta / 100);
      const { coherence, H } = shannonEntropy(r.title);
      const compositeScore = 0.7 * proximityScore + 0.3 * coherence;
      return {
        ...r,
        delta,
        proximityScore,
        coherenceScore: coherence,
        compositeScore,
        entropy: H,
      };
    })
    .sort((a, b) => {
      if (b.relevanceTier !== a.relevanceTier) return b.relevanceTier - a.relevanceTier;
      return b.compositeScore - a.compositeScore;
    });
}

const TYPE_ICONS: Record<SearchResultType, React.ReactNode> = {
  tool: <Layers size={11} />,
  node: <Radio size={11} />,
  block: <Blocks size={11} />,
  receipt: <Receipt size={11} />,
  execution: <Play size={11} />,
  contract: <FileCode2 size={11} />,
};

const TYPE_COLORS: Record<SearchResultType, string> = {
  tool: "#34d399",
  node: "#06b6d4",
  block: "#f59e0b",
  receipt: "#a78bfa",
  execution: "#38bdf8",
  contract: "#f472b6",
};

const EXPLORER_TYPE_SUBTITLES: Record<ExplorerSearchResult["type"], string> = {
  block: "Public Explorer block record",
  receipt: "Public Explorer receipt commitment",
  execution: "Public contract execution record",
  contract: "Public deployed WavelengthScript contract",
};

type SourceFilter = "all" | SearchResultSource;

export default function SpectralSearchPage() {
  const initialQuery =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("q") ?? ""
      : "";
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery.trim());
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = setTimeout(() => setDebouncedQuery(trimmed), 150);
    return () => clearTimeout(timer);
  }, [query]);

  const trimmedQuery = query.trim();
  const canQueryExplorer = isExplorerSearchableQuery(debouncedQuery);

  const nodesQuery = useQuery<{ nodes: PublicNetworkNode[]; total?: number; active?: number }>({
    queryKey: ["/api/network/nodes"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/network/nodes", {
        method: "GET",
        cache: "no-store",
        signal,
      });
      if (!response.ok) {
        throw new Error(`Network nodes unavailable (${response.status})`);
      }
      const data: unknown = await response.json();
      if (
        !data ||
        typeof data !== "object" ||
        !Array.isArray((data as { nodes?: unknown }).nodes)
      ) {
        throw new Error("Network nodes response is malformed");
      }
      return data as { nodes: PublicNetworkNode[]; total?: number; active?: number };
    },
  });

  const explorerQuery = useQuery<{ results: ExplorerSearchResult[]; observedAt: string }>({
    queryKey: ["/api/explorer/search", debouncedQuery],
    enabled: canQueryExplorer,
    queryFn: async ({ signal }) => {
      try {
        return await readValidated(
          `/api/explorer/search?q=${encodeURIComponent(debouncedQuery)}`,
          validateExplorerSearch,
          signal,
        );
      } catch (err) {
        // 400 indicates the query is not an Explorer identifier shape, not a backend outage.
        if (err instanceof ExplorerReadError && err.status === 400) {
          return { results: [], observedAt: new Date().toISOString() };
        }
        throw err;
      }
    },
  });

  const enc = trimmedQuery ? ceEncode(trimmedQuery) : null;
  const energy = enc ? calcEnergy(enc.nm) : null;
  const queryEntropy = trimmedQuery ? shannonEntropy(trimmedQuery) : null;

  const allResults = useMemo<SearchResult[]>(() => {
    if (!trimmedQuery || !enc) return [];
    const queryLower = trimmedQuery.toLowerCase();
    const tokens = queryLower.split(/\s+/).filter(Boolean);
    const candidates: RawCandidate[] = [];

    // 1. Live public Explorer records (exact identifier matches from /api/explorer/search)
    for (const item of explorerQuery.data?.results ?? []) {
      const itemEnc = ceEncode(item.label);
      candidates.push({
        id: `explorer-${item.type}-${item.id}`,
        source: "explorer",
        type: item.type,
        title: item.label,
        subtitle: `${EXPLORER_TYPE_SUBTITLES[item.type]} · ID ${item.id}`,
        href: explorerResultHref(item),
        nm: itemEnc.nm,
        psi: itemEnc.psi,
        band: itemEnc.band,
        relevanceTier: 5,
        statusBadge: {
          label: SUBLANE_STATUS_META.live.label,
          description: "Live public Explorer index record",
          className: STATUS_BADGE_CLASSES.live,
        },
        extra: "Explorer",
      });
    }

    // 2. Public network nodes from /api/network/nodes
    for (const node of nodesQuery.data?.nodes ?? []) {
      const capabilities = Array.isArray(node.capabilities) ? node.capabilities : [];
      const searchable = [
        node.name,
        node.purpose,
        node.psiChannel,
        node.emissionBand,
        node.wavelengthNm,
        node.status,
        ...capabilities,
      ];
      if (!matchesTokens(tokens, searchable)) continue;
      const parsedNm = parseFloat(node.wavelengthNm);
      const fallbackEnc = ceEncode(node.name);
      const nm = Number.isFinite(parsedNm) ? parsedNm : fallbackEnc.nm;
      const isActive = node.status === "active";
      candidates.push({
        id: `node-${node.id}`,
        source: "node",
        type: "node",
        title: node.name,
        subtitle: [
          node.purpose || "Public spectral network node",
          node.psiChannel,
          capabilities.length > 0 ? capabilities.join(", ") : null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: "/network",
        nm,
        psi: node.psiChannel || fallbackEnc.psi,
        band: node.emissionBand || nmToBand(nm),
        relevanceTier:
          computeRelevanceTier(queryLower, node.name, [
            node.psiChannel,
            node.purpose ?? "",
            node.emissionBand,
          ]) + (isActive ? 1 : 0),
        statusBadge: isActive
          ? {
              label: SUBLANE_STATUS_META.live.label,
              description: "Active public network node",
              className: STATUS_BADGE_CLASSES.live,
            }
          : {
              label: "Offline",
              description: "Registered node currently offline",
              className: OFFLINE_BADGE_CLASS,
            },
        extra: isActive ? "Active node" : "Offline node",
      });
    }

    // 3. Canonical Hub sub-lane registry (tools, specs, local apps, archive kits)
    for (const entry of HUB_EXTENDED_SUBLANES) {
      const code = formatSubLaneCode(entry.subLaneId);
      const groupLabel = GROUP_LABEL_MAP.get(entry.group) ?? entry.group;
      const statusMeta = SUBLANE_STATUS_META[entry.status];
      const href = resolveSubLaneHref(entry);
      const searchable = [
        entry.label,
        entry.purpose,
        entry.href,
        href,
        code,
        entry.group,
        groupLabel,
        statusMeta.label,
      ];
      if (!matchesTokens(tokens, searchable)) continue;
      const toolEnc = ceEncode(entry.label);
      candidates.push({
        id: `sublane-${entry.subLaneId}`,
        source: "tool",
        type: "tool",
        title: entry.label,
        subtitle: entry.purpose,
        href,
        nm: toolEnc.nm,
        psi: toolEnc.psi,
        band: toolEnc.band,
        relevanceTier: computeRelevanceTier(queryLower, entry.label, [
          code,
          entry.purpose,
          groupLabel,
          href,
        ]),
        statusBadge: {
          label: statusMeta.label,
          description: statusMeta.description,
          className: STATUS_BADGE_CLASSES[entry.status],
        },
        extra: `${groupLabel} · ${code}`,
      });
    }

    return rankResults(enc.nm, candidates);
  }, [trimmedQuery, enc, explorerQuery.data, nodesQuery.data]);

  const filteredResults = useMemo(() => {
    if (sourceFilter === "all") return allResults;
    return allResults.filter((r) => r.source === sourceFilter);
  }, [allResults, sourceFilter]);

  const counts = useMemo(
    () => ({
      all: allResults.length,
      explorer: allResults.filter((r) => r.source === "explorer").length,
      node: allResults.filter((r) => r.source === "node").length,
      tool: allResults.filter((r) => r.source === "tool").length,
    }),
    [allResults],
  );

  const isSearchingLive =
    Boolean(trimmedQuery) &&
    (nodesQuery.isLoading || (canQueryExplorer && explorerQuery.isFetching));

  const spectralBar = enc ? (
    <div
      className="relative h-5 rounded-full overflow-hidden"
      style={{
        background:
          "linear-gradient(to right, #6600cc,#0044ff,#00aaff,#00cc44,#aacc00,#ffaa00,#ff3300)",
      }}
    >
      <div
        className="absolute top-0 bottom-0 w-0.5 bg-white/80 shadow-lg"
        style={{
          left: `${Math.min(100, Math.max(0, ((enc.nm - 380) / 400) * 100))}%`,
        }}
      />
    </div>
  ) : null;

  return (
    <div
      className="min-h-screen bg-black text-white flex flex-col overflow-x-hidden"
      style={{ fontFamily: "monospace" }}
    >
      <header className="border-b border-white/10 px-4 sm:px-6 py-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 flex-shrink-0">
        <h1 className="sr-only">Spectral Search</h1>
        <Link
          href="/nexus-command"
          aria-label="Back to Nexus Command"
          className="text-white/40 hover:text-white/80 transition-colors inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg"
        >
          <ArrowLeft size={16} />
          <span className="sr-only">Back to Nexus Command</span>
        </Link>
        <div className="flex items-center gap-2">
          <Search size={14} className="text-amber-400" />
          <span className="text-sm font-bold tracking-wider text-amber-400">
            SPECTRAL SEARCH
          </span>
          <div className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
        </div>
        <span className="text-white/30 text-[10px] w-full sm:w-auto sm:ml-auto">
          Public Explorer, active network nodes &amp; Hub registry · EM proximity + Shannon coherence
        </span>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-5 sm:p-6 max-w-4xl mx-auto w-full space-y-5">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setDebouncedQuery(query.trim());
          }}
        >
          <div className="relative">
            <Search
              size={15}
              className="absolute left-4 top-1/2 -translate-y-1/2 text-white/30 pointer-events-none"
            />
            <input
              type="search"
              className="w-full bg-white/5 border border-white/15 rounded-xl pl-11 pr-4 py-3.5 text-sm sm:text-base text-white outline-none placeholder-white/30 focus:border-amber-400/40 transition-colors"
              placeholder="Search tools, specs, nodes, block #, receipt UUID, contract slug…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
              data-testid="input-search"
            />
          </div>

          {enc && queryEntropy && (
            <div className="space-y-2.5">
              {spectralBar}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {[
                  { label: "Query wavelength", value: `${enc.nm}nm`, color: nmToColor(enc.nm) },
                  { label: "Ψ channel", value: enc.psi, color: "#06b6d4" },
                  { label: "Band", value: enc.band, color: nmToColor(enc.nm) },
                  { label: "Frequency", value: `${energy?.f}THz`, color: "#a78bfa" },
                  { label: "E=hf", value: `${energy?.eJ}J`, color: "#f59e0b" },
                ].map(({ label, value, color }) => (
                  <div
                    key={label}
                    className="border border-white/8 rounded-lg px-2.5 py-1.5 min-w-0"
                    style={{ background: color + "08" }}
                  >
                    <div className="text-[9px] text-white/35 truncate">{label}</div>
                    <div className="text-[11px] font-bold truncate" style={{ color }}>
                      {value}
                    </div>
                  </div>
                ))}
              </div>

              <div
                className="border border-amber-400/15 rounded-lg px-3.5 py-3 grid grid-cols-2 sm:flex sm:items-center gap-3 sm:gap-5"
                style={{ background: "rgba(251,191,36,0.03)" }}
              >
                <div>
                  <div className="text-[9px] text-white/35 mb-0.5">H = −Σpᵢlog₂pᵢ</div>
                  <div className="text-xs font-bold text-amber-400">
                    {queryEntropy.H.toFixed(3)} bits
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-white/35 mb-0.5">Channel coherence</div>
                  <div
                    className="text-xs font-bold"
                    style={{
                      color:
                        queryEntropy.coherence > 0.6
                          ? "#22c55e"
                          : queryEntropy.coherence > 0.35
                            ? "#f59e0b"
                            : "#ef4444",
                    }}
                  >
                    {(queryEntropy.coherence * 100).toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-white/35 mb-0.5">WDM bins</div>
                  <div className="text-xs font-bold text-white/60">
                    {queryEntropy.occupiedBins}
                  </div>
                </div>
                <div className="col-span-2 sm:flex-1">
                  <div className="text-[9px] text-white/35 mb-1.5">Spectral focus</div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${queryEntropy.coherence * 100}%`,
                        background:
                          queryEntropy.coherence > 0.6
                            ? "#22c55e"
                            : queryEntropy.coherence > 0.35
                              ? "#f59e0b"
                              : "#ef4444",
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter search sources">
                  {(
                    [
                      { id: "all", label: "All", count: counts.all },
                      { id: "explorer", label: "Explorer", count: counts.explorer },
                      { id: "node", label: "Network", count: counts.node },
                      { id: "tool", label: "Hub Tools", count: counts.tool },
                    ] as const
                  ).map((tab) => {
                    const active = sourceFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSourceFilter(tab.id)}
                        data-testid={`filter-${tab.id}`}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                          active
                            ? "border-amber-400/50 bg-amber-400/15 text-amber-300 font-bold"
                            : "border-white/10 bg-white/5 text-white/50 hover:text-white/80"
                        }`}
                      >
                        {tab.label} ({tab.count})
                      </button>
                    );
                  })}
                </div>
                <div className="text-white/35 text-[10px]">
                  {filteredResults.length} {filteredResults.length === 1 ? "match" : "matches"} · public sources only
                </div>
              </div>
            </div>
          )}
        </form>

        {isSearchingLive && (
          <div
            role="status"
            data-testid="search-loading"
            className="flex items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-400/5 px-3.5 py-2.5 text-xs text-amber-200"
          >
            <Loader2 size={14} className="animate-spin flex-shrink-0" />
            <span>Querying live public Explorer index and network nodes…</span>
          </div>
        )}

        {explorerQuery.isError && canQueryExplorer && (
          <div
            role="alert"
            data-testid="explorer-error"
            className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
          >
            <AlertTriangle size={14} className="mt-0.5 flex-shrink-0 text-rose-300" />
            <span>
              Live Explorer search is temporarily unavailable. Hub tools and available network
              results are still shown below.
            </span>
          </div>
        )}

        {nodesQuery.isError && trimmedQuery && (
          <div
            role="alert"
            data-testid="nodes-error"
            className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
          >
            <AlertTriangle size={14} className="mt-0.5 flex-shrink-0 text-amber-300" />
            <span>
              Active network nodes could not be loaded. Hub tools and available Explorer results
              are still shown below.
            </span>
          </div>
        )}

        {trimmedQuery && filteredResults.length > 0 && (
          <div className="space-y-2.5" data-testid="search-results">
            {filteredResults.map((r, idx) => {
              const col = nmToColor(r.nm);
              const typeCol = TYPE_COLORS[r.type] ?? "#6b7280";
              const proximityPct = Math.max(0, 100 - r.delta / 4);
              const coherencePct = r.coherenceScore * 100;
              const compositePct = r.compositeScore * 100;
              return (
                <Link
                  key={r.id}
                  href={r.href}
                  data-testid={`result-${r.id}`}
                  className="block border border-white/10 rounded-xl p-3.5 sm:p-4 hover:border-amber-400/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 transition-all group"
                  style={{ background: col + "06" }}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <div
                        className="w-7 h-7 rounded-lg border flex items-center justify-center flex-shrink-0 mt-0.5"
                        style={{
                          borderColor: typeCol + "40",
                          color: typeCol,
                          background: typeCol + "14",
                        }}
                      >
                        {TYPE_ICONS[r.type]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span className="text-xs sm:text-[13px] text-white font-bold group-hover:text-amber-300 transition-colors break-words">
                            {r.title}
                          </span>
                          <span
                            className="text-[9px] px-1.5 py-0.5 rounded-full border uppercase tracking-wide"
                            style={{ borderColor: typeCol + "45", color: typeCol }}
                          >
                            {r.type}
                          </span>
                          {r.statusBadge && (
                            <span
                              title={r.statusBadge.description}
                              className={`text-[9px] px-1.5 py-0.5 rounded-full border font-semibold ${r.statusBadge.className}`}
                            >
                              {r.statusBadge.label}
                            </span>
                          )}
                          <ArrowUpRight
                            size={12}
                            className="text-white/30 group-hover:text-amber-300 transition-colors ml-auto sm:ml-0 flex-shrink-0"
                          />
                        </div>
                        <div className="text-[11px] text-white/55 mb-2 break-words">
                          {r.subtitle}
                        </div>
                        <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[10px]">
                          <div className="flex items-center gap-1">
                            <div className="w-2 h-2 rounded-full" style={{ background: col }} />
                            <span className="font-bold" style={{ color: col }}>
                              {r.nm}nm
                            </span>
                          </div>
                          <span className="text-white/40">{r.psi}</span>
                          <span className="text-white/35">[{r.band}]</span>
                          <span className="text-white/35">Δλ={r.delta.toFixed(1)}nm</span>
                          <span className="text-white/30">H={r.entropy.toFixed(3)}b</span>
                          {r.extra && <span className="text-white/40">{r.extra}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/5 flex-shrink-0 text-right">
                      <div className="flex items-center gap-3 sm:flex-col sm:items-end sm:gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] text-white/30">EM</span>
                          <div className="w-10 sm:w-12 h-1 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${proximityPct}%`, background: col }}
                            />
                          </div>
                          <span className="text-[9px] text-white/45 w-7 text-right">
                            {proximityPct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[9px] text-white/30">Coh</span>
                          <div className="w-10 sm:w-12 h-1 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${coherencePct}%`, background: "#22c55e" }}
                            />
                          </div>
                          <span className="text-[9px] text-white/45 w-7 text-right">
                            {coherencePct.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-10 sm:w-12 h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${compositePct}%`, background: "#f59e0b" }}
                          />
                        </div>
                        <span className="text-[10px] font-bold text-amber-400">#{idx + 1}</span>
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

        {trimmedQuery && !isSearchingLive && filteredResults.length === 0 && (
          <div
            data-testid="search-empty"
            className="text-center py-10 px-4 border border-white/10 rounded-xl bg-white/[0.02]"
          >
            <Search size={26} className="text-white/20 mx-auto mb-3" />
            <div className="text-white/75 text-sm font-bold mb-1">
              No public matches found for “{trimmedQuery}”
            </div>
            <div className="text-white/40 text-xs max-w-md mx-auto leading-relaxed">
              Try a Hub tool name or sub-lane code (for example, Wallet or L15.102), a public
              network node name, or an Explorer block number, receipt UUID, hash, or contract slug.
              Private messages and locked vault files are never indexed.
            </div>
          </div>
        )}

        {!trimmedQuery && (
          <div className="space-y-4">
            <div className="text-white/40 text-[10px] uppercase tracking-widest">
              Cross-ecosystem public search
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              {[
                {
                  icon: <Blocks size={14} />,
                  title: "Live Explorer Index",
                  desc: "Look up public block numbers, receipt UUIDs, 64-char hashes, and deployed contract slugs straight from Nexus Explorer.",
                },
                {
                  icon: <Radio size={14} />,
                  title: "Active Network Nodes",
                  desc: "Discover registered public spectral nodes by name, Ψ channel, emission band, or capabilities and jump straight to the network view.",
                },
                {
                  icon: <Layers size={14} />,
                  title: `Hub Tool Registry (${HUB_EXTENDED_SUBLANES.length} entries)`,
                  desc: "Search every canonical NexusOS tool, local utility, protocol spec, and archive entry with honest Live, Local, Spec, and Archive badges.",
                },
              ].map(({ icon, title, desc }) => (
                <div key={title} className="border border-white/10 rounded-xl p-4 bg-white/[0.02]">
                  <div className="text-amber-400/70 mb-2">{icon}</div>
                  <div className="text-white/80 text-xs font-bold mb-1">{title}</div>
                  <div className="text-white/45 text-[11px] leading-relaxed">{desc}</div>
                </div>
              ))}
            </div>
            <div
              className="border border-white/10 rounded-xl px-4 py-3 text-center text-[10px] text-white/40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1"
              style={{ background: "rgba(251,191,36,0.02)" }}
            >
              <span className="text-amber-400/70 font-bold tracking-widest">
                H = −Σ pᵢ log₂ pᵢ
              </span>
              <span>
                Queries ranked by match relevance, EM wavelength proximity, and Shannon coherence ·
                public data only
              </span>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
