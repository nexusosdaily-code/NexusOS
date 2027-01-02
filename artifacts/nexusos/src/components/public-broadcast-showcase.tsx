import { useState, useEffect, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Radio,
  Clock,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Trash2,
  ShieldCheck,
  LoaderCircle,
  RefreshCw,
  MonitorPlay,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
} from "lucide-react";
import {
  formatBroadcastTtlLabel,
  nextPromoSlideIndex,
  type PublicBroadcastItem,
  type PublicBroadcastStatus,
} from "@shared/public-broadcasts";
import { ShareToNostrButton, promoNostrText } from "@/components/share-to-nostr";

export interface CampaignPromoVideo {
  id: string;
  title: string;
  label: string;
  tag: string;
}

interface PublicBroadcastsPayload {
  broadcasts: PublicBroadcastItem[];
  promoPaneVisible?: boolean;
}

interface AdminBroadcastItem extends PublicBroadcastItem {
  senderId: string;
  status: PublicBroadcastStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  isLivePublic: boolean;
}

function formatExpiryRemaining(expiresAtIso: string): string {
  const diffMs = Date.parse(expiresAtIso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return "Expired";
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`;
  }
  if (hours >= 1) return `${hours}h left`;
  const mins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
  return `${mins}m left`;
}

/**
 * Single front-page promo pane (preserving the original NEXUSOS CAMPAIGN frame)
 * that cycles through the campaign video and approved, unexpired user P2P promo broadcasts.
 * Hidden completely when admin turns off front-page promo pane visibility.
 */
export function MainPromoCarousel({
  campaignVideos,
}: {
  campaignVideos: readonly CampaignPromoVideo[];
}) {
  const { data } = useQuery<PublicBroadcastsPayload | null>({
    queryKey: ["/api/public-broadcasts/public"],
    staleTime: 15_000,
    retry: false,
  });

  const promoPaneVisible = data?.promoPaneVisible !== false;
  const approvedBroadcasts = Array.isArray(data?.broadcasts) ? data.broadcasts : [];

  const slides = [
    ...campaignVideos.map((v) => ({ kind: "campaign" as const, id: `campaign-${v.id}`, video: v })),
    ...approvedBroadcasts.map((b) => ({ kind: "broadcast" as const, id: `broadcast-${b.id}`, broadcast: b })),
  ];

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (index >= slides.length) setIndex(0);
  }, [index, slides.length]);

  useEffect(() => {
    if (slides.length <= 1 || paused || sharing) return;
    const timer = window.setInterval(() => {
      setIndex((cur) => nextPromoSlideIndex(cur, slides.length, 1));
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [slides.length, paused, sharing]);

  if (!promoPaneVisible || slides.length === 0) return null;

  const active = slides[Math.min(index, slides.length - 1)];

  return (
    <div
      data-testid="main-promo-pane"
      className="rounded-2xl overflow-hidden"
      style={{ background: "hsl(222 47% 7%)", border: "1px solid rgba(34,211,238,0.15)" }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b"
        style={{ borderColor: "rgba(255,255,255,0.05)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <MonitorPlay className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="text-xs font-semibold text-white/70 uppercase tracking-wider truncate">
            NexusOS Campaign
          </span>
          {slides.length > 1 && (
            <span className="text-[10px] font-mono text-cyan-300/70 px-1.5 py-0.5 rounded bg-cyan-400/10 border border-cyan-400/20 shrink-0">
              {index + 1} / {slides.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {slides.length > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous promo"
                data-testid="promo-prev"
                onClick={() => setIndex((cur) => nextPromoSlideIndex(cur, slides.length, -1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-white/60 hover:text-white hover:border-cyan-400/40 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Next promo"
                data-testid="promo-next"
                onClick={() => setIndex((cur) => nextPromoSlideIndex(cur, slides.length, 1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 text-white/60 hover:text-white hover:border-cyan-400/40 transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <Link href="/workspace/transmission">
            <span className="text-[11px] font-mono text-amber-300/80 hover:text-amber-200 transition-colors cursor-pointer">
              Share via P2P
            </span>
          </Link>
          <Link href="/campaign">
            <span className="text-[11px] font-mono text-cyan-400/70 hover:text-cyan-300 transition-colors flex items-center gap-1 cursor-pointer">
              Back the campaign <ChevronRight className="w-3 h-3" />
            </span>
          </Link>
        </div>
      </div>

      {/* Active Slide */}
      <div className="p-4 space-y-3">
        {active.kind === "campaign" ? (
          <div className="space-y-2.5">
            <div
              className="relative w-full rounded-xl overflow-hidden"
              style={{ paddingBottom: "56.25%", background: "#050a14" }}
            >
              <iframe
                className="absolute inset-0 w-full h-full"
                src={`https://www.youtube.com/embed/${active.video.id}?rel=0&modestbranding=1`}
                title={active.video.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
            <div className="flex items-start gap-2">
              <span
                className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 mt-0.5"
                style={{ background: "rgba(34,211,238,0.15)", color: "#22d3ee" }}
              >
                {active.video.tag}
              </span>
              <div className="min-w-0">
                <p className="text-xs text-white/80 leading-snug">{active.video.title}</p>
                <p className="text-[10px] text-white/35 mt-0.5 font-mono">{active.video.label}</p>
              </div>
            </div>
          </div>
        ) : (
          <div
            data-testid={`public-broadcast-card-${active.broadcast.id}`}
            className="space-y-2.5"
          >
            {active.broadcast.hasMedia && active.broadcast.mediaKind === "video" && (
              <div className="relative w-full rounded-xl overflow-hidden bg-black" style={{ aspectRatio: "16 / 9" }}>
                <video
                  key={active.broadcast.id}
                  src={`/api/public-broadcasts/media/${active.broadcast.id}`}
                  controls
                  preload="metadata"
                  playsInline
                  onPlay={() => setPaused(true)}
                  onPause={() => setPaused(false)}
                  onEnded={() => setPaused(false)}
                  className="h-full w-full object-contain"
                />
              </div>
            )}
            {active.broadcast.hasMedia && active.broadcast.mediaKind === "image" && (
              <div className="relative w-full rounded-xl overflow-hidden bg-slate-950" style={{ aspectRatio: "16 / 9" }}>
                <img
                  src={`/api/public-broadcasts/media/${active.broadcast.id}`}
                  alt={active.broadcast.title}
                  loading="lazy"
                  className="h-full w-full object-contain"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase"
                  style={{ background: "rgba(251,191,36,0.16)", color: "#fcd34d" }}
                >
                  <Radio className="w-2.5 h-2.5" /> P2P Promo
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-white/40">
                  <Clock className="w-2.5 h-2.5" /> {formatExpiryRemaining(active.broadcast.expiresAt)}
                </span>
              </div>
              <p className="text-xs font-semibold text-white/90 leading-snug">{active.broadcast.title}</p>
              <p className="text-[11px] text-white/65 leading-relaxed whitespace-pre-line">{active.broadcast.message}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/5">
                <span className="text-[10px] font-mono text-white/35">
                  Shared via P2P by @{active.broadcast.senderName}
                </span>
                <ShareToNostrButton text={promoNostrText(active.broadcast)} testId="button-nostr-promo" onOpenChange={setSharing} />
                {active.broadcast.linkUrl && (
                  <a
                    href={active.broadcast.linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:text-cyan-200 transition-colors"
                  >
                    Visit link <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Slide indicator dots */}
        {slides.length > 1 && (
          <div className="flex items-center justify-center gap-1.5 pt-1" role="tablist" aria-label="Promo slides">
            {slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`Show promo slide ${i + 1}`}
                onClick={() => setIndex(i)}
                className={`h-1.5 rounded-full transition-all ${
                  i === index ? "w-6 bg-cyan-400" : "w-1.5 bg-white/20 hover:bg-white/40"
                }`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Legacy card list export kept for compatibility if referenced elsewhere.
 */
export function PublicBroadcastShowcaseCards({
  emptyFallback,
}: {
  emptyFallback?: React.ReactNode;
} = {}) {
  const { data } = useQuery<PublicBroadcastsPayload | null>({
    queryKey: ["/api/public-broadcasts/public"],
    staleTime: 30_000,
    retry: false,
  });

  const items = Array.isArray(data?.broadcasts) ? data.broadcasts : [];
  if (items.length === 0) return <>{emptyFallback ?? null}</>;

  return (
    <>
      {items.map((item) => (
        <div
          key={item.id}
          data-testid={`public-broadcast-card-${item.id}`}
          className="rounded-xl overflow-hidden flex flex-col justify-between"
          style={{ background: "rgba(15,23,42,0.75)", border: "1px solid rgba(34,211,238,0.18)" }}
        >
          {item.hasMedia && item.mediaKind === "video" && (
            <div className="relative w-full bg-black" style={{ aspectRatio: "16 / 9" }}>
              <video
                src={`/api/public-broadcasts/media/${item.id}`}
                controls
                preload="metadata"
                playsInline
                className="h-full w-full object-contain"
              />
            </div>
          )}
          {item.hasMedia && item.mediaKind === "image" && (
            <div className="relative w-full bg-slate-950" style={{ aspectRatio: "16 / 9" }}>
              <img
                src={`/api/public-broadcasts/media/${item.id}`}
                alt={item.title}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            </div>
          )}
          <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded uppercase"
                  style={{ background: "rgba(251,191,36,0.16)", color: "#fcd34d" }}
                >
                  <Radio className="w-2.5 h-2.5" /> Public Broadcast
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-white/40">
                  <Clock className="w-2.5 h-2.5" /> {formatExpiryRemaining(item.expiresAt)}
                </span>
              </div>
              <p className="text-xs font-semibold text-white/90 leading-snug">{item.title}</p>
              <p className="text-[11px] text-white/60 leading-relaxed whitespace-pre-line">{item.message}</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5">
              <span className="text-[10px] font-mono text-white/35">by @{item.senderName}</span>
              {item.linkUrl && (
                <a
                  href={item.linkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:text-cyan-200 transition-colors"
                >
                  Visit link <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Admin-only promo control & moderation queue rendered inside the P2P Admin tab when user.role === "admin".
 */
export function AdminBroadcastQueue() {
  const queryClient = useQueryClient();
  const [items, setItems] = useState<AdminBroadcastItem[]>([]);
  const [promoPaneVisible, setPromoPaneVisible] = useState<boolean>(true);
  const [togglingPane, setTogglingPane] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/public-broadcasts/admin/queue", { credentials: "include" });
      if (!res.ok) {
        setError("Could not load broadcast review queue.");
        return;
      }
      const data = await res.json();
      setItems(Array.isArray(data?.broadcasts) ? data.broadcasts : []);
      if (typeof data?.promoPaneVisible === "boolean") {
        setPromoPaneVisible(data.promoPaneVisible);
      }
    } catch {
      setError("Network error loading broadcast review queue.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchQueue();
  }, [fetchQueue]);

  const togglePromoPane = async () => {
    setTogglingPane(true);
    setError("");
    try {
      const nextVisible = !promoPaneVisible;
      const res = await fetch("/api/public-broadcasts/admin/promo-pane", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ visible: nextVisible }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || "Could not update front-page promo pane setting.");
        return;
      }
      const data = await res.json();
      setPromoPaneVisible(Boolean(data?.promoPaneVisible));
      void queryClient.invalidateQueries({ queryKey: ["/api/public-broadcasts/public"] });
    } catch {
      setError("Network error updating front-page promo pane setting.");
    } finally {
      setTogglingPane(false);
    }
  };

  const decide = async (id: string, decision: "approve" | "reject" | "remove") => {
    setBusyId(id);
    setError("");
    try {
      const res = await fetch(`/api/public-broadcasts/admin/${id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          decision,
          reviewNote: notes[id]?.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || "Decision failed.");
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["/api/public-broadcasts/public"] });
      await fetchQueue();
    } catch {
      setError("Network error updating decision.");
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = items.filter((i) => i.status === "pending").length;
  const liveCount = items.filter((i) => i.isLivePublic).length;

  return (
    <div
      data-testid="admin-broadcast-queue"
      className="rounded-2xl overflow-hidden"
      style={{ background: "hsl(222 47% 7%)", border: "1px solid rgba(251,191,36,0.22)" }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b"
        style={{ borderColor: "rgba(255,255,255,0.06)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-300" />
          <span className="text-xs font-semibold text-white/80 uppercase tracking-wider">
            P2P Promo &amp; Front-Page Control
          </span>
          {pendingCount > 0 && (
            <span className="rounded-full bg-amber-400/20 border border-amber-400/40 px-2 py-0.5 text-[10px] font-mono font-bold text-amber-200">
              {pendingCount} pending
            </span>
          )}
          <span className="text-[10px] font-mono text-white/40">{liveCount} live</span>
        </div>
        <button
          type="button"
          onClick={() => void fetchQueue()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] font-mono text-white/60 hover:text-white hover:border-white/25 transition-colors"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* Front-page promo pane kill-switch */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
          style={{
            background: promoPaneVisible ? "rgba(16,185,129,0.07)" : "rgba(244,63,94,0.08)",
            border: promoPaneVisible ? "1px solid rgba(52,211,153,0.25)" : "1px solid rgba(251,113,133,0.3)",
          }}
        >
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              {promoPaneVisible ? (
                <Eye className="w-4 h-4 text-emerald-300 shrink-0" />
              ) : (
                <EyeOff className="w-4 h-4 text-rose-300 shrink-0" />
              )}
              <p className="text-xs font-semibold text-white">
                Front-page promo pane is {promoPaneVisible ? "visible" : "hidden"}
              </p>
            </div>
            <p className="text-[11px] text-white/55">
              {promoPaneVisible
                ? "The main NexusOS Campaign pane cycles through approved P2P promos on the front page."
                : "The entire promo pane is removed from the front page for all visitors until you restore it."}
            </p>
          </div>
          <button
            type="button"
            data-testid="admin-toggle-promo-pane"
            disabled={togglingPane}
            onClick={() => void togglePromoPane()}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
              promoPaneVisible
                ? "border-rose-400/40 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                : "border-emerald-400/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
            }`}
          >
            {togglingPane ? (
              <LoaderCircle className="w-3.5 h-3.5 animate-spin" />
            ) : promoPaneVisible ? (
              <EyeOff className="w-3.5 h-3.5" />
            ) : (
              <Eye className="w-3.5 h-3.5" />
            )}
            {promoPaneVisible ? "Remove promo pane from front page" : "Restore promo pane to front page"}
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </p>
        )}

        {loading && items.length === 0 ? (
          <div className="flex items-center gap-2 text-xs text-white/40 py-2">
            <LoaderCircle className="w-4 h-4 animate-spin" /> Loading review queue…
          </div>
        ) : items.length === 0 ? (
          <p className="text-xs text-white/40">No public broadcast submissions yet.</p>
        ) : (
          <div className="space-y-3">
            {items.slice(0, 12).map((item) => (
              <div
                key={item.id}
                className="rounded-xl p-3 space-y-2.5"
                style={{ background: "rgba(15,23,42,0.7)", border: "1px solid rgba(255,255,255,0.07)" }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white/90">{item.title}</p>
                    <p className="text-[10px] font-mono text-white/40 mt-0.5">
                      @{item.senderName} · TTL {formatBroadcastTtlLabel(item.ttlHours)} ·{" "}
                      {item.isLivePublic ? formatExpiryRemaining(item.expiresAt) : item.status.toUpperCase()}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold uppercase ${
                      item.status === "approved"
                        ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-200"
                        : item.status === "pending"
                          ? "border-amber-300/35 bg-amber-300/10 text-amber-100"
                          : "border-rose-400/35 bg-rose-400/10 text-rose-200"
                    }`}
                  >
                    {item.status}
                  </span>
                </div>

                <p className="text-[11px] text-white/65 leading-relaxed whitespace-pre-line">{item.message}</p>

                {item.linkUrl && (
                  <a
                    href={item.linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:underline break-all"
                  >
                    {item.linkUrl} <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}

                {item.hasMedia && item.mediaKind === "video" && (
                  <video
                    src={`/api/public-broadcasts/media/${item.id}`}
                    controls
                    preload="metadata"
                    className="max-h-52 w-full rounded-lg bg-black"
                  />
                )}
                {item.hasMedia && item.mediaKind === "image" && (
                  <img
                    src={`/api/public-broadcasts/media/${item.id}`}
                    alt={item.title}
                    loading="lazy"
                    className="max-h-52 rounded-lg object-contain bg-slate-950"
                  />
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {item.isLivePublic && <ShareToNostrButton text={promoNostrText(item)} testId={`button-nostr-queue-${item.id}`} />}
                  <input
                    type="text"
                    placeholder="Optional moderation note..."
                    value={notes[item.id] ?? ""}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    className="min-h-8 flex-1 min-w-[160px] rounded-lg border border-white/10 bg-slate-950/60 px-2.5 text-xs text-white placeholder:text-white/25 focus:border-cyan-400/50 focus:outline-none"
                  />
                  {item.status !== "approved" && (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "approve")}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 px-3 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                  )}
                  {item.status === "pending" && (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "reject")}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-400/40 px-3 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  )}
                  {item.status !== "removed" && (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "remove")}
                      className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-rose-500/20 border border-rose-400/40 px-3 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
