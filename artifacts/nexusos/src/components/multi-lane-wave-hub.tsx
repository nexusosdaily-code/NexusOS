// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  Shield, Copy, Check, ArrowUpRight, Waves, Key, Mail, Eye,
  Upload, Radio, HardDrive, Scale, Layers, Lock, Globe, Sparkles, Search, ChevronDown, ChevronUp,
  QrCode,
} from "lucide-react";
import {
  HUB_LANE_IDS,
  SPECTRAL_GAP_V2_PROFILE,
  createWaveHubManifest,
  decodeHubTextFrame,
  encodeHubTextFrame,
  type HubVisibility,
} from "@shared/wls-spectral-gap-v2";
import { pack51BitsToWavelength, unpackWavelengthTo51Bits } from "@shared/wls-spectral-gap";
import {
  decodeKeyControlFrame,
  encodeKeyControlFrame,
} from "@shared/wls-spectral-gap-frames";
import {
  decodeCanonicalSpectralText,
  decodeReedSolomonFrame,
  encodeReedSolomonFrame,
  serializeCanonicalSpectralText,
} from "@shared/wls-spectral-resilience";
import {
  HUB_EXTENDED_SUBLANES,
  SUBLANE_GROUPS,
  SUBLANE_STATUS_META,
  formatSubLaneCode,
  isWorkingSubLaneStatus,
  resolveSubLaneHref,
  subLaneCarrierNm,
  type SubLaneGroupId,
  type SubLaneStatus,
} from "@shared/wls-hub-sublanes";

interface MultiLaneWaveHubProps {
  waveAddress?: string | null;
  walletAddress?: string | null;
  username?: string | null;
}

const LANE_ICONS: Record<number, typeof Key> = {
  [HUB_LANE_IDS.KEY_CONTROL]: Key,
  [HUB_LANE_IDS.DIRECT_MESSAGING]: Mail,
  [HUB_LANE_IDS.P2P_FILE_SHARING]: Upload,
  [HUB_LANE_IDS.PRIVATE_CALL_STREAM]: Radio,
  [HUB_LANE_IDS.WAVE_VAULT]: HardDrive,
  [HUB_LANE_IDS.FINANCIAL_RECEIPT]: Scale,
  [HUB_LANE_IDS.EXTENDED_LANE]: Layers,
};

const LANE_ACCENTS: Record<number, string> = {
  [HUB_LANE_IDS.KEY_CONTROL]: "#a78bfa",
  [HUB_LANE_IDS.DIRECT_MESSAGING]: "#22d3ee",
  [HUB_LANE_IDS.P2P_FILE_SHARING]: "#34d399",
  [HUB_LANE_IDS.PRIVATE_CALL_STREAM]: "#f472b6",
  [HUB_LANE_IDS.WAVE_VAULT]: "#60a5fa",
  [HUB_LANE_IDS.FINANCIAL_RECEIPT]: "#fbbf24",
  [HUB_LANE_IDS.EXTENDED_LANE]: "#94a3b8",
};

const STATUS_BADGE_CLASSES: Record<SubLaneStatus, string> = {
  live: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  local: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  spec: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  archive: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

type TestableLaneId =
  | typeof HUB_LANE_IDS.DIRECT_MESSAGING
  | typeof HUB_LANE_IDS.P2P_FILE_SHARING
  | typeof HUB_LANE_IDS.PRIVATE_CALL_STREAM
  | typeof HUB_LANE_IDS.WAVE_VAULT
  | typeof HUB_LANE_IDS.FINANCIAL_RECEIPT;

const DEMO_KEY_FINGERPRINT_HEX =
  "a3f90b12c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f";

export function MultiLaneWaveHub({ waveAddress, walletAddress, username }: MultiLaneWaveHubProps) {
  const manifest = useMemo(
    () => createWaveHubManifest({ waveAddress, walletAddress }),
    [waveAddress, walletAddress],
  );

  const [copiedField, setCopiedField] = useState<"wave" | "wallet" | "canonical" | null>(null);
  const [showInspector, setShowInspector] = useState(false);
  const [showSubLanes, setShowSubLanes] = useState(false);
  const [availabilityFilter, setAvailabilityFilter] = useState<"working" | "all">("working");
  const [activeGroup, setActiveGroup] = useState<SubLaneGroupId | "all">("all");
  const [subLaneQuery, setSubLaneQuery] = useState("");
  const [testLane, setTestLane] = useState<TestableLaneId>(HUB_LANE_IDS.DIRECT_MESSAGING);
  const [testVisibility, setTestVisibility] = useState<HubVisibility>("private");
  const [testText, setTestText] = useState("Kia ora");
  const [simulateFlip, setSimulateFlip] = useState(false);
  const [keyFingerprintInput, setKeyFingerprintInput] = useState(DEMO_KEY_FINGERPRINT_HEX);
  const [simulateDrop, setSimulateDrop] = useState(false);

  const workingSubLanes = useMemo(
    () => HUB_EXTENDED_SUBLANES.filter((entry) => isWorkingSubLaneStatus(entry.status)),
    [],
  );

  const scopedSubLanes = availabilityFilter === "working" ? workingSubLanes : HUB_EXTENDED_SUBLANES;

  const filteredSubLanes = useMemo(() => {
    const q = subLaneQuery.trim().toLowerCase();
    return scopedSubLanes.filter((entry) => {
      if (activeGroup !== "all" && entry.group !== activeGroup) return false;
      if (!q) return true;
      return (
        entry.label.toLowerCase().includes(q) ||
        entry.purpose.toLowerCase().includes(q) ||
        SUBLANE_STATUS_META[entry.status].label.toLowerCase().includes(q) ||
        formatSubLaneCode(entry.subLaneId).toLowerCase().includes(q)
      );
    });
  }, [scopedSubLanes, activeGroup, subLaneQuery]);

  const hiddenByAvailabilityCount = useMemo(() => {
    if (availabilityFilter === "all") return 0;
    const q = subLaneQuery.trim().toLowerCase();
    return HUB_EXTENDED_SUBLANES.filter((entry) => {
      if (isWorkingSubLaneStatus(entry.status)) return false;
      if (activeGroup !== "all" && entry.group !== activeGroup) return false;
      if (!q) return true;
      return (
        entry.label.toLowerCase().includes(q) ||
        entry.purpose.toLowerCase().includes(q) ||
        SUBLANE_STATUS_META[entry.status].label.toLowerCase().includes(q) ||
        formatSubLaneCode(entry.subLaneId).toLowerCase().includes(q)
      );
    }).length;
  }, [availabilityFilter, activeGroup, subLaneQuery]);

  const copyValue = async (field: "wave" | "wallet" | "canonical", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      /* clipboard unavailable */
    }
  };

  const liveKeyCheck = useMemo(() => {
    const clean = keyFingerprintInput.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(clean)) {
      return { error: "Enter a 64-character hex SHA-256 key fingerprint." as const };
    }
    try {
      const baseFrame = encodeKeyControlFrame(clean);
      const protectedFrame = encodeReedSolomonFrame(baseFrame, 2);
      const canonicalText = serializeCanonicalSpectralText(protectedFrame);
      const received: (number | null)[] = Array.from(protectedFrame.frame.wavelengths);
      if (simulateDrop) {
        received[2] = null;
      }
      const recovered = decodeReedSolomonFrame({
        laneId: HUB_LANE_IDS.KEY_CONTROL,
        dataLength: protectedFrame.dataLength,
        parityCount: protectedFrame.parityCount,
        wavelengths: received,
      });
      const verifiedKey = decodeKeyControlFrame(recovered.frame);
      const exactTextCheck = decodeCanonicalSpectralText(canonicalText, {
        expectedLaneId: HUB_LANE_IDS.KEY_CONTROL,
      });
      return {
        swatches: recovered.swatches,
        canonicalText,
        verifiedFingerprint: verifiedKey.fingerprintHex,
        correctedErasures: recovered.correctedErasures,
        parityCount: protectedFrame.parityCount,
        exactMatch: exactTextCheck.frame.length === baseFrame.length,
      };
    } catch (err: any) {
      return { error: err?.message ?? "Key-check encoding error" };
    }
  }, [keyFingerprintInput, simulateDrop]);

  const liveFrame = useMemo(() => {
    const trimmed = testText.slice(0, 24);
    if (!trimmed) return null;
    try {
      const encoded = encodeHubTextFrame({
        laneId: testLane,
        visibility: testVisibility,
        text: trimmed,
      });
      const wavelengths = [...encoded.wavelengths];
      if (simulateFlip && wavelengths.length > 0) {
        const flipped51 = unpackWavelengthTo51Bits(wavelengths[0]) ^ (1n << 9n);
        wavelengths[0] = pack51BitsToWavelength(flipped51);
      }
      const decoded = decodeHubTextFrame(wavelengths, testLane);
      return { encoded, decoded, wavelengths };
    } catch (err: any) {
      return { error: err?.message ?? "Encoding error" };
    }
  }, [testLane, testVisibility, testText, simulateFlip]);

  const primaryLanes = manifest.lanes.filter((l) => l.id !== HUB_LANE_IDS.EXTENDED_LANE);

  return (
    <section
      data-testid="multi-lane-wave-hub"
      className="rounded-2xl p-4 sm:p-5 space-y-4"
      style={{
        background: "linear-gradient(135deg, rgba(15,23,42,0.96), rgba(17,24,39,0.92))",
        border: "1px solid rgba(34,211,238,0.22)",
      }}
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Waves className="w-4 h-4 text-cyan-400" />
            <h2 className="text-base sm:text-lg font-bold text-white">Multi-Lane Wave Hub</h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              {SPECTRAL_GAP_V2_PROFILE}
            </span>
            <span
              data-testid="hub-p2p-status"
              className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                manifest.p2pReady
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/30"
              }`}
            >
              {manifest.p2pReady ? "P2P Hub Ready" : "Wave + Wallet Pending"}
            </span>
          </div>
          <p className="text-xs text-white/60 max-w-2xl">
            One wave channel and wallet address powering 16 orthogonal top-level lanes (plus 4,096 extended sub-lanes under Lane 15).
            Messaging, P2P files, private calls, Wave Vault, and receipts stay isolated so requests never collide.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowInspector((v) => !v)}
          data-testid="toggle-hub-inspector"
          className="text-xs font-mono px-3 py-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 transition-colors"
        >
          {showInspector ? "Hide live lane test" : "Test a live lane frame"}
        </button>
      </div>

      {/* Single Identity Bar: Wave Channel + Wallet Address */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="rounded-xl px-3 py-2.5 bg-black/30 border border-white/10 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-white/40 font-mono">Wave Channel</div>
            <div className="text-xs font-mono text-cyan-300 truncate" data-testid="hub-wave-address">
              {manifest.waveAddress ? `Active · ${manifest.waveAddress}` : "Sign out & back in to register wave address"}
            </div>
          </div>
          {manifest.waveAddress && (
            <button
              type="button"
              onClick={() => void copyValue("wave", manifest.waveAddress!)}
              aria-label="Copy wave address"
              className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70"
            >
              {copiedField === "wave" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        <div className="rounded-xl px-3 py-2.5 bg-black/30 border border-white/10 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-white/40 font-mono">Wallet Address</div>
            <div className="text-xs font-mono text-emerald-300 truncate" data-testid="hub-wallet-address">
              {manifest.walletAddress ?? "Sign out & back in to provision 0 NXT wallet"}
            </div>
          </div>
          {manifest.walletAddress && (
            <button
              type="button"
              onClick={() => void copyValue("wallet", manifest.walletAddress!)}
              aria-label="Copy wallet address"
              className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70"
            >
              {copiedField === "wallet" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Plain-Language Privacy & Security Strip */}
      <div
        data-testid="hub-privacy-strip"
        className="rounded-xl px-3 py-2.5 bg-slate-900/75 border border-cyan-500/20 space-y-1.5"
      >
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-white">
          <Lock className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
          <span>Privacy &amp; Security Boundaries</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] leading-relaxed">
          <div className="flex items-start gap-1.5 text-emerald-200/90 min-w-0">
            <Shield className="w-3.5 h-3.5 text-emerald-300 shrink-0 mt-0.5" />
            <p className="min-w-0 break-words">
              <strong className="text-emerald-100">Protected:</strong> Locked files in Wave Vault and private P2P transfers use your device encryption keys and WebRTC transit encryption.
            </p>
          </div>
          <div className="flex items-start gap-1.5 text-slate-300/90 min-w-0">
            <Eye className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
            <p className="min-w-0 break-words">
              <strong className="text-white">Visible:</strong> Account and routing metadata stored on the server, relay headers when direct P2P cannot connect, and public ledger or chain records stay visible.
            </p>
          </div>
        </div>
      </div>

      {/* Cryptography Boundary Disclosure */}
      <div className="rounded-xl px-3 py-2 bg-violet-500/10 border border-violet-500/25 flex items-start gap-2">
        <Shield className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
        <p className="text-[11px] text-violet-200/90 leading-relaxed min-w-0 break-words">
          <strong className="text-violet-100">Cryptography stays in charge:</strong>{" "}
          {manifest.cryptographyBoundary}
        </p>
      </div>

      {/* 6 Active Orthogonal Tool Lanes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {primaryLanes.map((lane) => {
          const Icon = LANE_ICONS[lane.id] ?? Layers;
          const accent = LANE_ACCENTS[lane.id] ?? "#22d3ee";
          return (
            <Link key={lane.id} href={lane.href}>
              <div
                data-testid={`hub-lane-card-${lane.id}`}
                className="group h-full rounded-xl p-3 bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/25 transition-all cursor-pointer flex flex-col justify-between gap-2"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                        style={{ background: `${accent}1f`, color: accent }}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-xs font-semibold text-white">{lane.label}</span>
                    </div>
                    <span
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/40 border border-white/10"
                      style={{ color: accent }}
                    >
                      L{lane.id} · {lane.headerBits}
                    </span>
                  </div>
                  <p className="text-[11px] text-white/55 leading-snug">{lane.purpose}</p>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-white/5">
                  <span className="text-[10px] text-white/40 truncate pr-2">{lane.cryptographyRule}</span>
                  <span className="text-[11px] font-medium text-cyan-300 group-hover:text-cyan-200 inline-flex items-center gap-0.5 shrink-0">
                    Open <ArrowUpRight className="w-3 h-3" />
                  </span>
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {/* File sharing shortcuts, always visible */}
      <nav aria-label="File sharing shortcuts" className="grid grid-cols-1 gap-2.5">
        {[
          { label: "WLS Files & QR", detail: "QR invitations, links and receipts", href: "/workspace/wls-files", Icon: QrCode },
        ].map(({ label, detail, href, Icon }) => (
          <Link
            key={href}
            href={href}
            className="flex min-h-12 min-w-0 items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 hover:bg-white/[0.07] hover:border-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            <Icon className="w-4 h-4 shrink-0 text-cyan-300" aria-hidden="true" />
            <span className="min-w-0 break-words">
              <span className="block text-xs font-semibold text-white">{label}</span>
              <span className="block text-[11px] text-white/55">{detail}</span>
            </span>
          </Link>
        ))}
      </nav>

      {/* Ecosystem Extended Sub-Lanes Launcher (Lane 15 · 1111) */}
      <div className="rounded-xl p-3 bg-black/25 border border-white/10 space-y-2.5" data-testid="hub-extended-sublanes">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-2" />
            <input
              type="text"
              value={subLaneQuery}
              onChange={(e) => {
                setSubLaneQuery(e.target.value);
                if (e.target.value.trim()) setShowSubLanes(true);
              }}
              placeholder={`Search ${scopedSubLanes.length} ${availabilityFilter === "working" ? "live & local" : "extended"} lanes (e.g. Directory, VM, Shareholders)…`}
              data-testid="input-search-sublanes"
              className="w-full text-xs bg-slate-950/80 text-white placeholder:text-white/35 border border-white/10 rounded-lg pl-8 pr-3 py-1.5 focus:outline-none focus:border-cyan-400/50"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowSubLanes((v) => !v)}
            data-testid="toggle-extended-sublanes"
            className="inline-flex items-center gap-1.5 text-xs font-mono px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-cyan-200 border border-white/10 transition-colors shrink-0"
          >
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            {showSubLanes
              ? "Hide extended lanes"
              : availabilityFilter === "working"
                ? `${workingSubLanes.length} Live & Local tools`
                : `All ${HUB_EXTENDED_SUBLANES.length} Lane 15 tools`}
            {showSubLanes ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* One-tap availability filter: Live & Local tools vs. All tools */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Filter tools by availability"
            className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-950/80 border border-white/10"
          >
            <button
              type="button"
              onClick={() => {
                setAvailabilityFilter("working");
                setShowSubLanes(true);
              }}
              aria-pressed={availabilityFilter === "working"}
              data-testid="sublane-availability-working"
              className={`text-[11px] font-medium px-2.5 py-1 rounded-md transition-colors ${
                availabilityFilter === "working"
                  ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/40"
                  : "text-white/60 hover:text-white border border-transparent"
              }`}
            >
              Live &amp; Local tools ({workingSubLanes.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setAvailabilityFilter("all");
                setShowSubLanes(true);
              }}
              aria-pressed={availabilityFilter === "all"}
              data-testid="sublane-availability-all"
              className={`text-[11px] font-medium px-2.5 py-1 rounded-md transition-colors ${
                availabilityFilter === "all"
                  ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                  : "text-white/60 hover:text-white border border-transparent"
              }`}
            >
              All tools ({HUB_EXTENDED_SUBLANES.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-white/50">
            <span className={`px-1.5 py-0.5 rounded border ${STATUS_BADGE_CLASSES.live}`}>Live</span>
            <span className={`px-1.5 py-0.5 rounded border ${STATUS_BADGE_CLASSES.local}`}>Local</span>
            <span className={`px-1.5 py-0.5 rounded border ${STATUS_BADGE_CLASSES.spec}`}>Spec</span>
            <span className={`px-1.5 py-0.5 rounded border ${STATUS_BADGE_CLASSES.archive}`}>Archive</span>
          </div>
        </div>

        {/* Compact domain filter pills */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveGroup("all");
              setShowSubLanes(true);
            }}
            data-testid="sublane-filter-all"
            className={`text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors ${
              activeGroup === "all" && showSubLanes
                ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/40"
                : "bg-white/[0.03] text-white/60 border-white/10 hover:text-white"
            }`}
          >
            All ({scopedSubLanes.length})
          </button>
          {SUBLANE_GROUPS.map((g) => {
            const count = scopedSubLanes.filter((e) => e.group === g.id).length;
            const totalInGroup = HUB_EXTENDED_SUBLANES.filter((e) => e.group === g.id).length;
            const active = activeGroup === g.id && showSubLanes;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  if (count === 0 && totalInGroup > 0) {
                    setAvailabilityFilter("all");
                  }
                  setActiveGroup(g.id);
                  setShowSubLanes(true);
                }}
                data-testid={`sublane-filter-${g.id}`}
                className="text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors"
                style={{
                  background: active ? `${g.accent}24` : "rgba(255,255,255,0.03)",
                  color: active ? g.accent : "rgba(255,255,255,0.62)",
                  borderColor: active ? `${g.accent}66` : "rgba(255,255,255,0.1)",
                }}
              >
                {g.label} ({count})
              </button>
            );
          })}
        </div>

        {showSubLanes && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1 max-h-[380px] overflow-y-auto pr-1" data-testid="hub-sublanes-grid">
            {filteredSubLanes.map((entry) => {
              const groupMeta = SUBLANE_GROUPS.find((g) => g.id === entry.group);
              const accent = groupMeta?.accent ?? "#22d3ee";
              const statusMeta = SUBLANE_STATUS_META[entry.status];
              const href = resolveSubLaneHref(entry, username);
              const code = formatSubLaneCode(entry.subLaneId);
              const nm = subLaneCarrierNm(entry.subLaneId);
              return (
                <Link key={entry.subLaneId} href={href}>
                  <div
                    data-testid={`hub-sublane-${entry.subLaneId}`}
                    className="group rounded-lg p-2.5 bg-white/[0.025] hover:bg-white/[0.07] border border-white/8 hover:border-white/25 transition-all cursor-pointer flex flex-col justify-between gap-1.5 h-full min-w-0"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-1.5">
                      <span className="text-xs font-semibold text-white group-hover:text-cyan-200 leading-snug min-w-0 break-words">
                        {entry.label}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          data-testid={`hub-sublane-status-${entry.subLaneId}`}
                          title={statusMeta.description}
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${STATUS_BADGE_CLASSES[entry.status]}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/40 border border-white/10"
                          style={{ color: accent }}
                        >
                          {code}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-white/50 leading-snug break-words">{entry.purpose}</p>
                    <div className="flex items-center justify-between text-[10px] font-mono text-white/35 pt-1 border-t border-white/5">
                      <span>{nm.toFixed(4)} nm</span>
                      <span className="text-cyan-300/80 group-hover:text-cyan-200 inline-flex items-center gap-0.5">
                        Open <ArrowUpRight className="w-3 h-3" />
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
            {filteredSubLanes.length === 0 && (
              <div className="col-span-full text-center py-6 text-xs text-white/45 space-y-2">
                <p>
                  No {availabilityFilter === "working" ? "Live or Local" : "extended"} lanes match
                  {subLaneQuery.trim() ? ` "${subLaneQuery.trim()}"` : " this filter"}.
                </p>
                {hiddenByAvailabilityCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setAvailabilityFilter("all")}
                    data-testid="sublane-switch-to-all"
                    className="text-xs font-medium px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 transition-colors"
                  >
                    Show {hiddenByAvailabilityCount} matching Spec / Archive {hiddenByAvailabilityCount === 1 ? "entry" : "entries"}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Reserved & Extended Lane Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/45 font-mono pt-1">
        <span>Lanes 6–14: Reserved (fail-closed)</span>
        <span>Lane 15 (1111): Extended Escape → 4,096 sub-lanes</span>
        <span>Hamming(47,41) single-bit typo recovery active</span>
      </div>

      {/* Optional Live Lane Frame Inspector */}
      {showInspector && (
        <div
          data-testid="hub-frame-inspector"
          className="rounded-xl p-3.5 bg-black/40 border border-cyan-500/25 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            Live WLS_SPECTRAL_GAP/2 Frame &amp; Hamming(47,41) Check
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select lane"
              value={testLane}
              onChange={(e) => setTestLane(Number(e.target.value) as TestableLaneId)}
              className="text-xs font-mono bg-slate-900 text-white border border-white/15 rounded-lg px-2.5 py-1.5"
            >
              <option value={HUB_LANE_IDS.DIRECT_MESSAGING}>Lane 1 (0001) · Direct Messaging</option>
              <option value={HUB_LANE_IDS.P2P_FILE_SHARING}>Lane 2 (0010) · P2P File Sharing</option>
              <option value={HUB_LANE_IDS.PRIVATE_CALL_STREAM}>Lane 3 (0011) · Private Calls</option>
              <option value={HUB_LANE_IDS.WAVE_VAULT}>Lane 4 (0100) · Wave Vault</option>
              <option value={HUB_LANE_IDS.FINANCIAL_RECEIPT}>Lane 5 (0101) · Financial Receipts</option>
            </select>

            <button
              type="button"
              onClick={() => setTestVisibility((v) => (v === "private" ? "public" : "private"))}
              className="inline-flex items-center gap-1 text-xs font-mono px-2.5 py-1.5 rounded-lg bg-slate-900 border border-white/15 text-white/80 hover:text-white"
            >
              {testVisibility === "private" ? <Lock className="w-3 h-3 text-violet-300" /> : <Globe className="w-3 h-3 text-emerald-300" />}
              {testVisibility === "private" ? "Private" : "Public"}
            </button>

            <input
              type="text"
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              maxLength={24}
              placeholder="Type a short note..."
              className="flex-1 min-w-[160px] text-xs bg-slate-900 text-white border border-white/15 rounded-lg px-2.5 py-1.5"
            />

            <label className="inline-flex items-center gap-1.5 text-xs text-amber-200/90 cursor-pointer">
              <input
                type="checkbox"
                checked={simulateFlip}
                onChange={(e) => setSimulateFlip(e.target.checked)}
                className="rounded"
              />
              Simulate 1-bit flip
            </label>
          </div>

          {liveFrame && "decoded" in liveFrame && liveFrame.decoded && (
            <div className="space-y-1.5 text-[11px] font-mono min-w-0">
              <div className="text-white/60 break-words">
                Packed 51-bit wavelengths ({liveFrame.wavelengths.length}):{" "}
                <span className="text-cyan-300">
                  {liveFrame.wavelengths.slice(0, 4).map((nm) => `${nm.toFixed(6)} nm`).join(" · ")}
                  {liveFrame.wavelengths.length > 4 ? ` · +${liveFrame.wavelengths.length - 4} more` : ""}
                </span>
              </div>
              <div
                data-testid="hub-inspector-swatches"
                className="flex flex-wrap items-center gap-1"
              >
                {liveFrame.decoded.swatches.slice(0, 8).map((swatch, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center rounded-full border border-white/15 px-2 py-0.5 text-[10px] font-sans font-medium leading-none"
                    style={{ backgroundColor: swatch.hex, color: swatch.textHex }}
                    title={`Symbol ${idx + 1}: ${swatch.name} (${swatch.hex})`}
                  >
                    {swatch.name}
                  </span>
                ))}
                {liveFrame.decoded.swatches.length > 8 && (
                  <span className="text-[10px] text-white/45">
                    +{liveFrame.decoded.swatches.length - 8} more
                  </span>
                )}
              </div>
              <div className="text-emerald-300 break-words">
                Decoded cleanly on Lane {liveFrame.decoded.laneId} ({liveFrame.decoded.lane.headerBits}) ·{" "}
                {liveFrame.decoded.visibility} · &ldquo;{liveFrame.decoded.text}&rdquo;
                {liveFrame.decoded.correctedErrors > 0
                  ? ` · Hamming(47,41) auto-repaired ${liveFrame.decoded.correctedErrors} bit flip!`
                  : " · 0 bit errors"}
              </div>
            </div>
          )}

          {/* Lane 0 Perceptual Key-Check Swatches, Cross-Symbol RS Recovery & Exact Text */}
          <div
            data-testid="hub-key-check-resilience"
            className="pt-3 border-t border-white/10 space-y-2 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-200">
                <Key className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                <span>Lane 0 Key-Check Swatches (CIELAB ΔE) &amp; Reed-Solomon Recovery</span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-amber-200/90 cursor-pointer">
                <input
                  type="checkbox"
                  checked={simulateDrop}
                  onChange={(e) => setSimulateDrop(e.target.checked)}
                  className="rounded"
                />
                Simulate dropped wavelength (RS recovery)
              </label>
            </div>

            <input
              type="text"
              aria-label="SHA-256 key fingerprint"
              value={keyFingerprintInput}
              onChange={(e) => setKeyFingerprintInput(e.target.value)}
              maxLength={64}
              placeholder="64-character hex SHA-256 key fingerprint..."
              className="w-full text-[11px] font-mono bg-slate-900 text-white border border-white/15 rounded-lg px-2.5 py-1.5 min-w-0"
            />

            {"error" in liveKeyCheck ? (
              <p className="text-[11px] text-amber-300">{liveKeyCheck.error}</p>
            ) : (
              <div className="space-y-2 min-w-0">
                <div
                  data-testid="hub-key-check-swatches"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {liveKeyCheck.swatches.map((swatch, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 rounded-full border border-white/20 px-2 py-0.5 text-[10px] font-medium leading-none"
                      style={{ backgroundColor: swatch.hex, color: swatch.textHex }}
                      title={`Slot ${idx + 1}: ${swatch.name} (${swatch.hex})`}
                    >
                      {idx + 1}. {swatch.name}
                    </span>
                  ))}
                </div>

                <div
                  data-testid="hub-key-check-rs-status"
                  className="text-[11px] font-mono text-emerald-300 break-words"
                >
                  {liveKeyCheck.correctedErasures > 0
                    ? `Reed-Solomon (+${liveKeyCheck.parityCount} parity) recovered ${liveKeyCheck.correctedErasures} dropped wavelength bit-exact!`
                    : `7 data + ${liveKeyCheck.parityCount} RS parity wavelengths verified · 0 dropped symbols`}
                </div>

                <div className="rounded-lg bg-slate-950/80 border border-white/10 p-2 flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[10px] uppercase tracking-wider text-white/45 font-mono">
                      Canonical Non-Rounding Text (Copy / SMS Safe)
                    </div>
                    <div
                      data-testid="hub-key-check-canonical-text"
                      className="text-[10px] font-mono text-cyan-200 break-all leading-relaxed"
                    >
                      {liveKeyCheck.canonicalText}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue("canonical", liveKeyCheck.canonicalText)}
                    aria-label="Copy canonical spectral text"
                    className="shrink-0 p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70"
                  >
                    {copiedField === "canonical" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
