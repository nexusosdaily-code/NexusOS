// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  Shield, Copy, Check, ArrowUpRight, Waves, Key, Mail,
  Upload, Radio, HardDrive, Scale, Layers, Lock, Globe, Sparkles,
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

interface MultiLaneWaveHubProps {
  waveAddress?: string | null;
  walletAddress?: string | null;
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

type TestableLaneId =
  | typeof HUB_LANE_IDS.DIRECT_MESSAGING
  | typeof HUB_LANE_IDS.P2P_FILE_SHARING
  | typeof HUB_LANE_IDS.PRIVATE_CALL_STREAM
  | typeof HUB_LANE_IDS.WAVE_VAULT
  | typeof HUB_LANE_IDS.FINANCIAL_RECEIPT;

export function MultiLaneWaveHub({ waveAddress, walletAddress }: MultiLaneWaveHubProps) {
  const manifest = useMemo(
    () => createWaveHubManifest({ waveAddress, walletAddress }),
    [waveAddress, walletAddress],
  );

  const [copiedField, setCopiedField] = useState<"wave" | "wallet" | null>(null);
  const [showInspector, setShowInspector] = useState(false);
  const [testLane, setTestLane] = useState<TestableLaneId>(HUB_LANE_IDS.DIRECT_MESSAGING);
  const [testVisibility, setTestVisibility] = useState<HubVisibility>("private");
  const [testText, setTestText] = useState("Kia ora");
  const [simulateFlip, setSimulateFlip] = useState(false);

  const copyValue = async (field: "wave" | "wallet", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      /* clipboard unavailable */
    }
  };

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

      {/* Cryptography Boundary Disclosure */}
      <div className="rounded-xl px-3 py-2 bg-violet-500/10 border border-violet-500/25 flex items-start gap-2">
        <Shield className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
        <p className="text-[11px] text-violet-200/90 leading-relaxed">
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
            <div className="space-y-1.5 text-[11px] font-mono">
              <div className="text-white/60">
                Packed 51-bit wavelengths ({liveFrame.wavelengths.length}):{" "}
                <span className="text-cyan-300">
                  {liveFrame.wavelengths.slice(0, 4).map((nm) => `${nm.toFixed(6)} nm`).join(" · ")}
                  {liveFrame.wavelengths.length > 4 ? ` · +${liveFrame.wavelengths.length - 4} more` : ""}
                </span>
              </div>
              <div className="text-emerald-300">
                Decoded cleanly on Lane {liveFrame.decoded.laneId} ({liveFrame.decoded.lane.headerBits}) ·{" "}
                {liveFrame.decoded.visibility} · &ldquo;{liveFrame.decoded.text}&rdquo;
                {liveFrame.decoded.correctedErrors > 0
                  ? ` · Hamming(47,41) auto-repaired ${liveFrame.decoded.correctedErrors} bit flip!`
                  : " · 0 bit errors"}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
