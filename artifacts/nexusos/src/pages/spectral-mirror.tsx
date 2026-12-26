import { useSpectralMirror } from "@/hooks/use-spectral-mirror";
import { Link } from "wouter";
import { TransactionReconciliation } from "../../../../shared/TransactionReconciliation";
import { observeExplorerRecord } from "@/lib/explorer-observation";
import { explorerUrl } from "@/lib/explorer-read";
import type { ExplorerBlock } from "@shared/explorer";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Blocks,
  Eye,
  EyeOff,
  Radio,
  ShieldCheck,
  Tv2,
  Zap,
} from "lucide-react";


const BAND_META: Record<string, { color: string; glow: string; range: string; desc: string }> = {
  SYSTEM: { color: "#7c3aed", glow: "shadow-[0_0_12px_#7c3aed66]", range: "380–480 nm", desc: "Highest authority · shortest wavelength · most energy" },
  KERNEL: { color: "#0ea5e9", glow: "shadow-[0_0_12px_#0ea5e966]", range: "480–495 nm", desc: "Kernel band · protocol-level operations" },
  USER:   { color: "#10b981", glow: "shadow-[0_0_12px_#10b98166]", range: "495–620 nm", desc: "User band · standard communications" },
  GUEST:  { color: "#f59e0b", glow: "shadow-[0_0_12px_#f59e0b66]", range: "620–780 nm", desc: "Guest band · lowest energy · longest wavelength" },
};

const EVENT_META: Record<string, { icon: typeof Tv2; color: string; label: string }> = {
  CAST_REGISTERED: { icon: Tv2,    color: "#8b5cf6", label: "Cast registered" },
  CAST_LIVE:       { icon: Radio,  color: "#ef4444", label: "Went live" },
  CAST_ENDED:      { icon: Zap,    color: "#6b7280", label: "Cast ended" },
  CAST_DROPPED:    { icon: Zap,    color: "#f59e0b", label: "Connection dropped" },
  VIEWER_JOIN:     { icon: Eye,    color: "#10b981", label: "Viewer joined" },
  VIEWER_LEFT:     { icon: EyeOff, color: "#6b7280", label: "Viewer left" },
  VIEWER_DROPPED:  { icon: EyeOff, color: "#f59e0b", label: "Viewer dropped" },
};

function nmToColor(nm: number): string {
  if (nm < 480) return "#7c3aed";
  if (nm < 495) return "#0ea5e9";
  if (nm < 620) return "#10b981";
  return "#f59e0b";
}

function nmToEmoji(nm: number): string {
  if (nm < 450) return "🟣";
  if (nm < 495) return "🔵";
  if (nm < 570) return "🟢";
  if (nm < 620) return "🟡";
  return "🟠";
}

function parseEvent(messageText: string): { eventKey: string; title: string; psi: string } {
  const parts = messageText.split(" · ");
  return {
    eventKey: parts[0] ?? "",
    title: parts[1] ?? "",
    psi: parts[2] ?? "",
  };
}

function SpectrumBar({ nm, pct }: { nm: number; pct: number }) {
  const col = nmToColor(nm);
  return (
    <div className="relative h-2 bg-white/5 rounded-full overflow-hidden w-full">
      <div
        className="h-full rounded-full transition-all duration-700"
        style={{ width: `${Math.max(pct, 1)}%`, backgroundColor: col, boxShadow: `0 0 8px ${col}66` }}
      />
    </div>
  );
}

function Pulse() {
  return (
    <span className="relative flex h-2.5 w-2.5">
      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#10b981] opacity-75" />
      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#10b981]" />
    </span>
  );
}

function RedPulse() {
  return (
    <span className="relative flex h-2 w-2">
      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#ef4444] opacity-75" />
      <span className="relative inline-flex rounded-full h-2 w-2 bg-[#ef4444]" />
    </span>
  );
}

function timeAgo(iso: string): string {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function blockKindLabel(kind: ExplorerBlock["kind"]): string {
  switch (kind) {
    case "monetary":
      return "Monetary record";
    case "wls_file":
      return "WLS file receipt";
    case "wls_build":
      return "WLS build launch";
    case "wls_contract":
      return "Contract signature";
    default:
      return "Legacy record";
  }
}

function receiptPrefix(receiptId: string | null): string {
  return receiptId ? `${receiptId.slice(0, 8)}…` : "No receipt ID";
}

function integrityBadge(integrity: ExplorerBlock["integrity"]) {
  if (integrity === "public_linkage_checked") {
    return {
      label: "Public linkage checked",
      className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
      verified: true,
    };
  }
  if (integrity === "reconciliation_required") {
    return {
      label: "Reconciliation required",
      className: "border-amber-500/30 bg-amber-500/10 text-amber-300",
      verified: false,
    };
  }
  return {
    label: "Legacy · unverified",
    className: "border-white/15 bg-white/[0.04] text-white/60",
    verified: false,
  };
}

function formatBlockTimestamp(recordedAt: string | null): { text: string; title?: string } {
  if (!recordedAt || !Number.isFinite(Date.parse(recordedAt))) {
    return { text: "Not recorded" };
  }
  return {
    text: timeAgo(recordedAt),
    title: new Date(recordedAt).toLocaleString(),
  };
}

export default function SpectralMirrorPage() {
  const mirror = useSpectralMirror();
  const stats = mirror.stats.data;
  const txFeed = mirror.feed.data?.records ?? [];
  const chainBlocks = mirror.blocks.data?.items ?? [];
  const chainBlocksTotal = mirror.blocks.data?.total;
  const loading = mirror.stats.isPending || mirror.feed.isPending;
  const updatedAt = Math.max(
    mirror.stats.dataUpdatedAt,
    mirror.feed.dataUpdatedAt,
    mirror.blocks.dataUpdatedAt,
  );
  const refreshError = mirror.stats.isError || mirror.feed.isError || mirror.blocks.isError;

  const dominantColor = stats?.dominantBand ? BAND_META[stats.dominantBand]?.color ?? "#10b981" : "#10b981";

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white font-sans overflow-x-hidden">
      <header className="sticky top-0 z-10 bg-[#0a0a0f]/90 backdrop-blur border-b border-white/[0.06] px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2">
        <Link href="/auth">
          <span className="flex items-center gap-2 text-white/50 hover:text-white transition-colors text-sm cursor-pointer">
            <ArrowLeft size={14} /> NexusOS
          </span>
        </Link>
        <div className="flex items-center gap-2 text-sm text-white/40 font-mono">
          <Radio size={12} className="text-[#10b981]" />
          Spectral Mirror · Live Archive
        </div>
        <div className="flex items-center gap-2 text-xs text-white/30 font-mono">
          <Pulse />
          <span>{updatedAt ? `Updated ${new Date(updatedAt).toLocaleTimeString()}` : "Waiting for first update"}</span>
          {refreshError && <span role="status" className="text-amber-400">Refresh unavailable; displayed data may be out of date.</span>}
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">

        {/* Title */}
        <div className="text-center mb-14">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-white/30 border border-white/10 rounded-full px-4 py-1.5 mb-6">
            <Pulse />
            Live · Recording since 2 May 2026
          </div>
          <h1 className="text-4xl font-bold text-white mb-3">Spectral Mirror</h1>
          <a href="#transaction-reconciliation" className="inline-flex min-h-11 items-center text-sm text-emerald-300 underline">Compare financial evidence · read-only</a>
          <p className="text-white/50 text-base max-w-lg mx-auto leading-7">
            Live public archive of deliberate passport broadcasts and privacy-safe
            public chain block headers. Private messages, broadcast viewer
            identities, and account payloads are never recorded here.
          </p>
        </div>

        {loading ? (
          <div className="text-center py-20 text-white/30 font-mono text-sm animate-pulse">
            Querying the archive…
          </div>
        ) : (
          <>
            {/* Key stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
              {[
                { label: "Records archived", value: stats?.total.toLocaleString() ?? "0", sub: "all time", color: "#10b981" },
                { label: "Transmissions logged", value: txFeed.length > 0 ? txFeed.filter(r => r.messageText.startsWith("CAST_LIVE")).length.toString() : "0", sub: "sessions mirrored", color: "#ef4444" },
                { label: "Average wavelength", value: stats?.avgNm ? `${stats.avgNm.toFixed(1)} nm` : "—", sub: "across all records", color: "#8b5cf6" },
                { label: "Unique Ψ channels", value: stats?.uniqueChannels.toLocaleString() ?? "0", sub: "of 51,200 possible", color: "#0ea5e9" },
              ].map((s, i) => (
                <div key={i} data-testid={`stat-card-${i}`} className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-5">
                  <div className="text-2xl font-bold font-mono mb-1" style={{ color: s.color }}>{s.value}</div>
                  <div className="text-xs text-white/60 font-semibold mb-0.5">{s.label}</div>
                  <div className="text-xs text-white/30 font-mono">{s.sub}</div>
                </div>
              ))}
            </div>

            {/* Live public chain & receipt activity */}
            <section
              data-testid="public-chain-activity"
              className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-5 sm:p-6 mb-8"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Blocks size={14} className="text-[#10b981] shrink-0" />
                  <h2 className="text-xs font-bold uppercase tracking-widest text-white/60 font-mono">
                    Public Chain &amp; Receipt Activity
                  </h2>
                  {typeof chainBlocksTotal === "number" && (
                    <span className="text-xs font-mono text-white/30">
                      ({chainBlocksTotal.toLocaleString()} blocks)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span className="flex items-center gap-1.5 text-white/30">
                    <Pulse />
                    <span>auto-refresh 15s</span>
                  </span>
                  <Link href="/nexus-explorer">
                    <span
                      data-testid="link-open-explorer"
                      className="inline-flex min-h-9 items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer"
                    >
                      Open Explorer
                      <ArrowUpRight size={13} />
                    </span>
                  </Link>
                </div>
              </div>
              <p className="text-xs text-white/40 mb-5 leading-5">
                Privacy-safe public block headers and receipt linkage statuses from Explorer. No private messages, wave identities, user names, or private payloads appear here.
              </p>

              {mirror.blocks.isPending ? (
                <div className="text-center py-6 text-xs text-white/30 font-mono animate-pulse">
                  Loading public chain blocks…
                </div>
              ) : mirror.blocks.isError && chainBlocks.length === 0 ? (
                <div role="status" className="text-center py-6 text-xs text-amber-300/80 font-mono">
                  Public chain activity is temporarily unavailable.
                </div>
              ) : chainBlocks.length === 0 ? (
                <div className="text-center py-8">
                  <Blocks size={26} className="mx-auto mb-3 text-white/10" />
                  <p className="text-sm text-white/30 font-mono">No public chain blocks recorded yet.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {chainBlocks.map((block) => {
                    const badge = integrityBadge(block.integrity);
                    const ts = formatBlockTimestamp(block.recordedAt);
                    return (
                      <Link
                        key={block.id}
                        href={explorerUrl("blocks", "block", String(block.blockNumber))}
                      >
                        <div
                          data-testid={`chain-block-${block.blockNumber}`}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.05] hover:bg-white/[0.05] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-mono font-bold text-white">
                                Block #{block.blockNumber}
                              </span>
                              <span className="text-xs text-white/60">
                                {blockKindLabel(block.kind)}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 mt-1 flex-wrap text-xs font-mono text-white/35">
                              <span>Receipt: {receiptPrefix(block.receiptId)}</span>
                              <span aria-hidden="true">·</span>
                              <time dateTime={block.recordedAt ?? undefined} title={ts.title}>
                                {ts.text}
                              </time>
                            </div>
                          </div>
                          <span
                            className={`inline-flex self-start sm:self-center items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${badge.className}`}
                          >
                            {badge.verified ? <ShieldCheck size={12} /> : <AlertTriangle size={12} />}
                            {badge.label}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Live transmission feed */}
            <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-6 mb-8">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-xs font-bold uppercase tracking-widest text-white/40 font-mono">
                  Transmission Feed
                </h2>
                <div className="flex items-center gap-2 text-xs text-white/30 font-mono">
                  <RedPulse />
                  <span>auto-refresh 15s</span>
                </div>
              </div>

              {txFeed.length === 0 ? (
                <div className="text-center py-8">
                  <Tv2 size={28} className="mx-auto mb-3 text-white/10" />
                  <p className="text-sm text-white/30 font-mono">No transmissions mirrored yet.</p>
                  <p className="text-xs text-white/20 mt-1">Go live from the Media Library to populate this feed.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {txFeed.map((rec) => {
                    const { eventKey, title, psi } = parseEvent(rec.messageText);
                    const meta = EVENT_META[eventKey];
                    if (!meta) return null;
                    const Icon = meta.icon;
                    const col  = nmToColor(rec.nm);
                    return (
                      <div
                        key={rec.id}
                        data-testid={`tx-event-${rec.id}`}
                        className="flex items-start gap-3 px-4 py-3 rounded-lg bg-white/[0.02] border border-white/[0.05] hover:bg-white/[0.04] transition-colors"
                      >
                        <Icon size={13} style={{ color: meta.color, marginTop: 2, flexShrink: 0 }} />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-baseline gap-2 flex-wrap">
                            <span className="text-xs font-mono font-bold" style={{ color: meta.color }}>
                              {meta.label}
                            </span>
                            <span className="text-xs text-white/50 truncate">{title}</span>
                          </div>
                          <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                            <span className="text-xs font-mono" style={{ color: col }}>
                              {psi}
                            </span>
                            <span className="text-xs text-white/25 font-mono">{rec.nm.toFixed(1)} nm</span>
                            {rec.senderHandle && (
                              <span className="text-xs text-white/25">@{rec.senderHandle}</span>
                            )}
                          </div>
                        </div>
                        <span className="text-xs text-white/20 font-mono whitespace-nowrap flex-shrink-0">
                          {timeAgo(rec.createdAt)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Band distribution */}
            <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-6 mb-8">
              <h2 className="text-xs font-bold uppercase tracking-widest text-white/40 font-mono mb-5">
                Authority Band Distribution
              </h2>
              {stats?.total === 0 ? (
                <p className="text-sm text-white/30 text-center py-4">
                  No messages archived yet. Use <code className="text-[#8b5cf6]">/mirror store</code> on the bot to add the first record.
                </p>
              ) : (
                <div className="space-y-5">
                  {(["SYSTEM", "KERNEL", "USER", "GUEST"] as const).map(band => {
                    const meta  = BAND_META[band];
                    const entry = stats?.bands[band];
                    const count = entry?.count ?? 0;
                    const pct   = entry?.pct ?? 0;
                    return (
                      <div key={band} data-testid={`band-row-${band}`}>
                        <div className="flex items-center justify-between mb-1.5">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.color, boxShadow: `0 0 6px ${meta.color}88` }} />
                            <span className="text-sm font-mono text-white/80">{band}</span>
                            <span className="text-xs text-white/30">{meta.range}</span>
                          </div>
                          <div className="text-right">
                            <span className="text-sm font-mono" style={{ color: meta.color }}>{pct.toFixed(1)}%</span>
                            <span className="text-xs text-white/30 ml-2">{count} record{count !== 1 ? "s" : ""}</span>
                          </div>
                        </div>
                        <SpectrumBar nm={parseFloat(meta.range.split("–")[0])} pct={pct} />
                        <p className="text-xs text-white/25 mt-1 font-mono">{meta.desc}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Spectrum bar */}
            <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-6 mb-8">
              <h2 className="text-xs font-bold uppercase tracking-widest text-white/40 font-mono mb-4">
                Visible Spectrum · 380–780 nm
              </h2>
              <div className="flex h-8 rounded-lg overflow-hidden w-full mb-3">
                {Array.from({ length: 128 }, (_, i) => {
                  const nm = 380 + i * 3.125;
                  return (
                    <div key={i} className="flex-1" style={{ backgroundColor: `hsl(${270 - (nm - 380) / 400 * 270}, 80%, 50%)`, opacity: 0.7 }} />
                  );
                })}
              </div>
              <div className="flex justify-between text-xs font-mono text-white/30">
                <span>380 nm · SYSTEM</span>
                <span>480 nm · KERNEL</span>
                <span>495 nm · USER</span>
                <span>620 nm · GUEST</span>
                <span>780 nm</span>
              </div>
              {stats?.dominantNm && (
                <div className="mt-3 flex items-center gap-2 text-xs font-mono text-white/50">
                  <span>{nmToEmoji(stats.dominantNm)}</span>
                  <span>
                    Current dominant: <span style={{ color: dominantColor }}>{stats.dominantNm.toFixed(1)} nm</span>
                    {" "}· {stats.dominantBand} band
                  </span>
                </div>
              )}
            </div>

            {/* What this is */}
            <div
              data-testid="what-the-mirror-is"
              className="border border-white/[0.06] rounded-xl p-6 mb-8 bg-white/[0.015]"
            >
              <h2 className="text-xs font-bold uppercase tracking-widest text-white/40 font-mono mb-4">
                What the Mirror Is
              </h2>
              <div className="space-y-3 text-sm text-white/60 leading-7">
                <p>
                  <strong className="text-white/80 font-medium">Public passport broadcasts:</strong>{" "}
                  Only deliberate public passport broadcasts appear in the spectral archive stats
                  and transmission feed. Each public record is CE-encoded using{" "}
                  <code className="text-[#10b981]">λ = 380 + (charCode % 128) × 3.125 nm</code>{" "}
                  and mapped to its content-derived channel address{" "}
                  <code className="text-[#8b5cf6]">Ψ(wdm, oam, pol)</code>.
                </p>
                <p>
                  <strong className="text-white/80 font-medium">Privacy-safe public block headers:</strong>{" "}
                  The Public Chain &amp; Receipt Activity stream reflects non-identifying public
                  block headers from Explorer — block number, block kind, receipt ID prefix,
                  linkage integrity status, and timestamp. Private messages, broadcast viewer
                  activity, wave identities, user names, and private payloads are excluded by
                  design.
                </p>
                <p>
                  <strong className="text-white/80 font-medium">Browser-local online/offline reconciliation:</strong>{" "}
                  Use the read-only Transaction Reconciliation tool below to compare public chain
                  records against your offline or local proof files directly in your browser
                  without uploading private evidence.
                </p>
              </div>
            </div>

            {/* Footer links */}
            <div className="flex flex-wrap gap-4 justify-center text-xs font-mono">
              <Link href="/nexus-explorer">
                <span className="text-emerald-300 hover:underline cursor-pointer">Explorer</span>
              </Link>
              <span className="text-white/20">·</span>
              <Link href="/videos">
                <span className="text-[#ef4444] hover:underline cursor-pointer">Video Archive</span>
              </Link>
              <span className="text-white/20">·</span>
              <Link href="/hardware-spec">
                <span className="text-[#8b5cf6] hover:underline cursor-pointer">Research Paper §11</span>
              </Link>
              <span className="text-white/20">·</span>
              <Link href="/ce-code-writer">
                <span className="text-[#0ea5e9] hover:underline cursor-pointer">CE Encoder</span>
              </Link>
              <span className="text-white/20">·</span>
              <Link href="/compression-explorer">
                <span className="text-[#10b981] hover:underline cursor-pointer">Compression Explorer</span>
              </Link>
              <span className="text-white/20">·</span>
              <a href="https://t.me/nexuswnspbot" target="_blank" rel="noopener noreferrer" className="text-[#f59e0b] hover:underline">
                @nexuswnspbot
              </a>
            </div>
          </>
        )}
        <TransactionReconciliation surface="spectral-mirror" observe={observeExplorerRecord} />
      </div>
    </div>
  );
}
