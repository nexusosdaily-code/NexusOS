import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import type { PublicTreasuryStatement, PublicTreasuryJournalKind } from "@shared/public-treasury";
import { TREASURY_POLICY_DATE } from "@shared/public-treasury";
import {
  ArrowLeft, Coins, Zap, Trash2, BarChart3,
  TrendingUp, CircleDollarSign, Waves, Globe
} from "lucide-react";

function wavelengthToColor(nm: number): string {
  if (nm < 380) return "#8b00ff";
  if (nm < 450) return "#6600cc";
  if (nm < 495) return "#0044ff";
  if (nm < 520) return "#00aaff";
  if (nm < 565) return "#00cc44";
  if (nm < 590) return "#aacc00";
  if (nm < 625) return "#ffaa00";
  return "#ff3300";
}

function bandColor(band: string): string {
  return band === "SYSTEM" ? "#8b5cf6" : band === "AUTH" ? "#3b82f6" :
    band === "USER" ? "#22c55e" : band === "GUEST" ? "#ef4444" : "#6b7280";
}

function fmtNxt(units: string | number): string {
  const u = typeof units === "string" ? BigInt(units) : BigInt(Math.round(Number(units)));
  const nxt = Number(u) / 1e8;
  return nxt.toFixed(8) + " NXT";
}


const JOURNAL_LABEL: Record<PublicTreasuryJournalKind, string> = {
  wnusd_mint_fee: "WNUSD mint fee (taken from the payer; not credited to any wallet)",
  wsats_mint_fee: "wSATS mint fee (taken from the payer; not credited to any wallet)",
  staking_penalty: "Staking early-exit penalty (reserved, not moved)",
  spectral_ordinal: "Spectral ordinal record (not a payment)",
  other: "Other recorded entry",
};

function fmtDecimalNxt(v: string): string {
  const [whole, frac = ""] = v.split(".");
  return `${BigInt(whole).toLocaleString()}.${(frac + "00000000").slice(0, 8)} NXT`;
}

/** Signed-in energy ledger (older endpoint); the public statement does not depend on it. */
interface TreasuryData {
  energy: { total_energy_cost_units: string; operation_count: string; stores: string; retrieves: string; deletes: string; transmits: string };
  byBand: { band: string; count: string; units: string }[];
  pendingProofs: number;
}

const CONSTITUTION_TEXT = [
  { clause: "§1", text: "All spectral operations carry an energy cost E=hf, where f is the file's frequency address." },
  { clause: "§2", text: "When a file is deleted, its wavelength ordinal (freq_hz ÷ 10⁶ NXT units) is recorded in the treasury journal. A journal entry is a record, not a payment into any wallet." },
  { clause: "§3", text: "Since 1 December 2026, all fees are paid to the public reserve wallet NXT-PUBLIC-RESERVE, never to the founder-held wallet. The reserve funds system maintenance, deliverables, and infrastructure — governed by the Sigma Constitution Engine." },
  { clause: "§4", text: "No ordinal is destroyed. All spectral addresses are preserved in the blockchain as immutable proof of existence." },
  { clause: "§5", text: "Energy costs scale with frequency: higher bands (SYSTEM/AUTH) carry greater energetic weight." },
  { clause: "§6", text: "A proposed 10% share of public reserve income is to be allocated to the Chairman Founder Nexus Charitable Trust, funding humanitarian deliverables aligned with Kardashev Type I civilization outcomes." },
  { clause: "§7", text: "The Charitable Trust is non-extractable by any single authority. Disbursements require Sigma Constitution Engine consensus and are recorded immutably on the wavelength blockchain." },
];

const FUND_ALLOCATION = [
  { label: "System Maintenance",                    pct: 35, color: "#8b5cf6" },
  { label: "Deliverables Fund",                     pct: 25, color: "#3b82f6" },
  { label: "Research Reserve",                      pct: 20, color: "#22c55e" },
  { label: "Agent Rewards",                         pct: 10, color: "#f59e0b" },
  { label: "Chairman Founder Nexus Charitable Trust", pct: 10, color: "#f43f5e" },
];

export default function OrbitalTreasury() {
  const [tab, setTab] = useState<"overview" | "deposits" | "energy" | "constitution">("overview");

  const statement = useQuery<PublicTreasuryStatement>({
    queryKey: ["/api/public-treasury"],
    refetchInterval: 30_000,
  });
  // Energy ledger is only available when signed in; failure here never hides the public statement.
  const { data } = useQuery<TreasuryData>({
    queryKey: ["/api/orbital-treasury"],
    refetchInterval: 30_000,
    retry: false,
  });

  const s = statement.data;
  const isLoading = statement.isLoading;
  const reserveNxt = s ? fmtDecimalNxt(s.reserve.nxt) : "—";
  const reserveSats = s ? BigInt(s.reserve.internalSats).toLocaleString() : "—";
  const totalUnits  = Number(s?.journal.totalUnits ?? "0");
  const totalNxt    = (totalUnits / 1e8).toFixed(8);
  const depositCount = s?.journal.entryCount ?? 0;
  const entries = s?.journal.entries ?? [];

  // Journal entries by band (record list only; not a balance)
  const bandMap = new Map<string, { band: string; count: number; units: number }>();
  for (const e of entries) {
    const b = bandMap.get(e.band) ?? { band: e.band, count: 0, units: 0 };
    b.count++; b.units += Number(e.units); bandMap.set(e.band, b);
  }
  const byBand = [...bandMap.values()].sort((a, b) => b.units - a.units);
  const totalBandUnits = byBand.reduce((a, b) => a + b.units, 0) || 1;

  return (
    <div className="min-h-screen bg-black text-white flex flex-col" style={{ fontFamily: "monospace" }}>

      {/* Header */}
      <div className="border-b border-white/10 px-4 sm:px-6 py-3 sm:py-4">
        <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <Link href="/wnsp">
              <button className="text-white/30 hover:text-white/60 transition-colors mt-0.5 sm:mt-0" aria-label="Back to WNSP">
                <ArrowLeft size={16} />
              </button>
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Globe size={14} className="text-amber-400 flex-shrink-0" />
                <h1 className="text-sm font-bold tracking-wider text-amber-400">Orbital Treasury</h1>
                <a href="https://orbitaltreasury.io" target="_blank" rel="noreferrer"
                  className="text-[9px] px-2 py-0.5 rounded-full border border-amber-400/25 text-amber-400/60 hover:text-amber-400 hover:border-amber-400/50 transition-colors whitespace-nowrap">
                  orbitaltreasury.io ↗
                </a>
              </div>
              <div className="text-white/30 text-[10px] mt-0.5 break-words">Public reserve statement · fees go to {s?.reserve.address ?? "NXT-PUBLIC-RESERVE"} since {TREASURY_POLICY_DATE}</div>
            </div>
          </div>

          {/* Balance display */}
          <div className="w-full sm:w-auto text-left sm:text-right border border-amber-400/20 rounded-lg px-3.5 sm:px-4 py-2 flex-shrink-0" style={{ background: "rgba(251,191,36,0.04)" }}>
            <div className="text-amber-400 font-bold text-base sm:text-lg break-all" data-testid="text-reserve-nxt">{isLoading ? "—" : reserveNxt}</div>
            <div className="text-white/30 text-[9px] uppercase" data-testid="text-reserve-sats">{reserveSats} internal sats · public reserve</div>
          </div>
        </div>
      </div>

      {/* Tab nav */}
      <div className="flex border-b border-white/10 px-4 sm:px-6 overflow-x-auto">
        {(["overview", "deposits", "energy", "constitution"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            data-testid={`tab-${t}`}
            className="px-3 sm:px-4 py-3 text-[11px] sm:text-xs uppercase tracking-wider sm:tracking-widest transition-all border-b-2 whitespace-nowrap flex-shrink-0"
            style={{
              color: tab === t ? "#fbbf24" : "rgba(255,255,255,0.3)",
              borderColor: tab === t ? "#fbbf24" : "transparent",
            }}>
            {t === "deposits" ? "journal" : t}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">

        {/* ── OVERVIEW ────────────────────────────────────────────────────── */}
        {tab === "overview" && (
          <div className="p-6 space-y-6">

            {/* Public reserve statement */}
            <section className="border border-emerald-400/30 rounded-xl p-5 space-y-3" style={{ background: "rgba(52,211,153,0.04)" }}
              aria-label="Public reserve statement" data-testid="section-public-reserve">
              <div className="text-emerald-300 text-xs font-bold uppercase tracking-wider">Public reserve wallet</div>
              {statement.isError ? (
                <p role="alert" className="text-xs text-rose-300">The treasury statement is unavailable right now. No balance is shown rather than an old or guessed one.</p>
              ) : (
                <dl className="grid gap-3 sm:grid-cols-3 text-xs">
                  <div><dt className="text-white/40 text-[10px] uppercase">Address</dt><dd className="break-all text-white/90" data-testid="text-reserve-address">{s?.reserve.address ?? "—"}</dd></div>
                  <div><dt className="text-white/40 text-[10px] uppercase">NXT</dt><dd className="text-amber-300 font-bold">{reserveNxt}</dd></div>
                  <div><dt className="text-white/40 text-[10px] uppercase">Internal sats</dt><dd className="text-amber-300 font-bold">{reserveSats}</dd></div>
                </dl>
              )}
              <p className="text-white/60 text-[11px] leading-relaxed">
                Since {TREASURY_POLICY_DATE}, every NexusOS fee is paid to this wallet. It is a system wallet no one can sign in to,
                including the founder. Fees are never burned and never go to the founder-held wallet that was previously labelled
                “Orbital Treasury”. Internal sats are ecosystem accounting, not Bitcoin held on-chain.
              </p>
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <Link href="/nexus-explorer?view=finance" className="inline-flex min-h-11 items-center underline text-emerald-300">Public finance records in Explorer</Link>
                {s && <span className="text-white/30">Read {new Date(s.observedAt).toLocaleString()}</span>}
              </div>
            </section>

            {/* Stats grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { icon: <Coins size={14} />, label: "Reserve NXT", value: reserveNxt, color: "#fbbf24" },
                { icon: <CircleDollarSign size={14} />, label: "Reserve internal sats", value: reserveSats, color: "#f59e0b" },
                { icon: <Trash2 size={14} />, label: "Past journal entries", value: depositCount.toLocaleString(), color: "#f87171" },
                { icon: <Zap size={14} />, label: "Operations Tracked", value: data ? Number(data.energy.operation_count).toLocaleString() : "Sign in", color: "#34d399" },
              ].map(({ icon, label, value, color }) => (
                <div key={label} className="border border-white/10 rounded-xl p-4 text-center" style={{ background: `${color}08` }}>
                  <div className="flex justify-center mb-2" style={{ color }}>{icon}</div>
                  <div className="font-bold text-lg break-all" style={{ color }}>{value}</div>
                  <div className="text-white/30 text-[9px] uppercase mt-1">{label}</div>
                </div>
              ))}
            </div>

            {/* Fund allocation */}
            <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.02)" }}>
              <div className="text-white/30 text-[10px] uppercase tracking-widest mb-4 flex items-center gap-2">
                <BarChart3 size={11} /> Proposed allocation policy
              </div>
              <p className="text-white/40 text-[10px] mb-3">Percentages only. No separate wallets hold these shares yet, so no amounts are shown.</p>
              <div className="space-y-3">
                {FUND_ALLOCATION.map(({ label, pct, color }) => {
                  return (
                    <div key={label}>
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span style={{ color }}>{label}</span>
                        <span className="text-white/50">{pct}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                        <div className="h-full rounded-full transition-all duration-700"
                          style={{ width: `${pct}%`, background: color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Spectrum band breakdown */}
            {byBand.length > 0 && (
              <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.02)" }}>
                <div className="text-white/30 text-[10px] uppercase tracking-widest mb-4 flex items-center gap-2">
                  <Waves size={11} /> Past journal entries by band (records, not a balance)
                </div>
                <div className="space-y-2">
                  {byBand.map(b => {
                    const pct = Math.round((b.units / totalBandUnits) * 100);
                    const col = bandColor(b.band);
                    const nxt = (b.units / 1e8).toFixed(6);
                    return (
                      <div key={b.band}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <div className="flex items-center gap-2">
                            <div className="w-2 h-2 rounded-full" style={{ background: col }} />
                            <span style={{ color: col }}>{b.band}</span>
                            <span className="text-white/30">({b.count} entries)</span>
                          </div>
                          <span className="text-white/50">{nxt} NXT</span>
                        </div>
                        <div className="h-1 rounded-full bg-white/5">
                          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: col }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Chairman Founder Nexus Charitable Trust */}
            <div className="border border-rose-500/30 rounded-xl p-5" style={{ background: "rgba(244,63,94,0.04)" }}>
              <div className="flex items-start gap-3 mb-4">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                  style={{ background: "rgba(244,63,94,0.15)", border: "1px solid rgba(244,63,94,0.3)" }}>
                  <Globe size={14} className="text-rose-400" />
                </div>
                <div>
                  <div className="text-rose-400 text-xs font-bold uppercase tracking-wider">Chairman Founder Nexus Charitable Trust</div>
                  <div className="text-white/40 text-[10px] mt-0.5">§6 · §7 Sigma Constitution · proposed 10% share</div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                {[
                  { label: "Trust Balance", value: "No wallet yet" },
                  { label: "Funds held",    value: "None" },
                  { label: "Governance",    value: "Sigma Engine" },
                ].map(({ label, value }) => (
                  <div key={label} className="text-center border border-rose-500/15 rounded-lg py-2 px-3" style={{ background: "rgba(244,63,94,0.06)" }}>
                    <div className="text-rose-300 font-bold text-sm">{value}</div>
                    <div className="text-white/30 text-[9px] uppercase mt-0.5">{label}</div>
                  </div>
                ))}
              </div>
              <div className="space-y-1.5 text-[10px] text-white/40 leading-relaxed">
                <div>• Funds humanitarian deliverables aligned with Kardashev Type I civilization outcomes</div>
                <div>• Non-extractable by any single authority — requires consensus-based disbursement</div>
                <div>• Every disbursement recorded immutably on the wavelength blockchain as public proof</div>
                <div>• Open, transparent, AGPL-3.0 — <span className="text-rose-400/70">"we prove our work to the people willingly"</span></div>
              </div>
            </div>

            {/* Constitutional formula */}
            <div className="border border-amber-400/20 rounded-xl p-5" style={{ background: "rgba(251,191,36,0.03)" }}>
              <div className="text-amber-400/60 text-[10px] uppercase tracking-widest mb-3">Constitutional Ordinal Formula</div>
              <div className="space-y-2 text-xs font-mono text-white/70">
                <div><span className="text-amber-400">E</span> = <span className="text-cyan-400">h</span> × <span className="text-green-400">f</span></div>
                <div><span className="text-amber-400">ordinal_nxt_units</span> = ROUND( <span className="text-green-400">frequency_hz</span> ÷ 10⁶ )</div>
                <div className="text-white/30 text-[10px] mt-3">At 555THz (f₀) → 555,000,000 units = 5.55 NXT per file</div>
                <div className="text-white/30 text-[10px]">SYSTEM band (400nm, 749THz) → 7.49 NXT · GUEST band (700nm, 428THz) → 4.28 NXT</div>
                <div className="text-white/30 text-[10px]">Λ = hf/c² — the Lambda Boson mass of each reclaimed ordinal is preserved on chain</div>
              </div>
            </div>
          </div>
        )}

        {/* ── DEPOSITS ────────────────────────────────────────────────────── */}
        {tab === "deposits" && (
          <div className="p-6">
            {depositCount === 0 ? (
              <div className="text-center text-white/20 py-20">
                <Trash2 size={32} className="mx-auto mb-4 opacity-30" />
                <div className="text-sm">{statement.isError ? "The journal is unavailable right now" : "No journal entries"}</div>
                <div className="text-xs mt-2">Delete a spectral file to reclaim its ordinal → treasury</div>
                <Link href="/spectral-library">
                  <button className="mt-4 px-4 py-2 rounded-lg text-xs border border-white/10 text-white/40 hover:text-white/60 transition-all">
                    Open Spectral Library
                  </button>
                </Link>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-white/50 text-[11px] leading-relaxed mb-3 border border-white/10 rounded-lg p-3" data-testid="text-journal-notice">
                  This is the older treasury journal: {depositCount} recorded entries totalling {totalNxt} NXT. It is a record list,
                  not a wallet balance. The WNUSD mint fees listed here were taken from the payers' wallets but were not credited to any
                  wallet, including the founder's. Entries show no names or wallet identities.
                </div>
                {entries.map((d, i) => {
                  const nm = parseFloat(d.wavelengthNm);
                  const col = wavelengthToColor(nm);
                  return (
                    <div key={`${d.recordedAt}-${i}`} className="border border-white/10 rounded-lg px-4 py-3 flex items-center gap-4"
                      style={{ background: `${col}06` }}>
                      <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
                        style={{ background: `${col}20`, border: `1px solid ${col}40` }}>
                        <Coins size={12} style={{ color: col }} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-white/80 text-xs">{JOURNAL_LABEL[d.kind]}</div>
                        <div className="flex items-center gap-3 mt-0.5">
                          <span className="text-[9px]" style={{ color: col }}>{nm.toFixed(2)}nm</span>
                          <span className="text-[9px] px-1 rounded" style={{ background: bandColor(d.band) + "20", color: bandColor(d.band) }}>{d.band}</span>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <div className="text-amber-400 font-bold text-xs">{fmtNxt(d.units)}</div>
                        <div className="text-white/20 text-[9px]">{new Date(d.recordedAt).toLocaleDateString()}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── ENERGY LEDGER ───────────────────────────────────────────────── */}
        {tab === "energy" && (
          <div className="p-6 space-y-6">
            {!data && <p className="text-white/40 text-xs">Sign in to see the live energy ledger counts.</p>}
            <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.02)" }}>
              <div className="text-white/30 text-[10px] uppercase tracking-widest mb-4 flex items-center gap-2">
                <Zap size={11} /> Constitutional Energy Accounting
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { op: "STORE",    n: data?.energy.stores    ?? 0, mult: "200×", color: "#22c55e" },
                  { op: "RETRIEVE", n: data?.energy.retrieves ?? 0, mult: "10×",  color: "#3b82f6" },
                  { op: "DELETE",   n: data?.energy.deletes   ?? 0, mult: "50×",  color: "#ef4444" },
                  { op: "TRANSMIT", n: data?.energy.transmits ?? 0, mult: "30×",  color: "#f59e0b" },
                ].map(({ op, n, mult, color }) => (
                  <div key={op} className="border border-white/10 rounded-lg p-3 text-center" style={{ background: `${color}08` }}>
                    <div className="font-bold text-lg" style={{ color }}>{n}</div>
                    <div className="text-white/30 text-[9px] uppercase">{op}</div>
                    <div className="text-[9px] mt-1" style={{ color: color + "80" }}>f/10¹² × {mult} cost</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.02)" }}>
              <div className="text-white/30 text-[10px] uppercase tracking-widest mb-3">Energy Cost Scale Reference</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-white/20 text-[9px] uppercase">
                      <th className="text-left py-1">Band</th>
                      <th className="text-right">λ (nm)</th>
                      <th className="text-right">f (THz)</th>
                      <th className="text-right">STORE cost</th>
                      <th className="text-right">DELETE ordinal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {[
                      { band: "SYSTEM", nm: 410,  f: 731, storeF: 200, col: "#8b5cf6" },
                      { band: "AUTH",   nm: 480,  f: 624, storeF: 200, col: "#3b82f6" },
                      { band: "USER",   nm: 550,  f: 545, storeF: 200, col: "#22c55e" },
                      { band: "GUEST",  nm: 680,  f: 441, storeF: 200, col: "#ef4444" },
                    ].map(({ band, nm, f, col }) => {
                      const ordinal = Math.round(f * 1e12 / 1e6);
                      const store   = Math.round((f * 1e12 / 1e12) * 200);
                      return (
                        <tr key={band} className="text-white/60">
                          <td className="py-2">
                            <span className="px-1.5 py-0.5 rounded text-[9px]" style={{ background: col + "20", color: col }}>{band}</span>
                          </td>
                          <td className="text-right py-2">{nm}</td>
                          <td className="text-right py-2">{f}</td>
                          <td className="text-right py-2 text-emerald-400">{store.toLocaleString()} units</td>
                          <td className="text-right py-2 text-amber-400">{ordinal.toLocaleString()} units</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.02)" }}>
              <div className="text-white/30 text-[10px] uppercase tracking-widest mb-3">Total Energy Costs Tracked</div>
              <div className="text-2xl font-bold text-emerald-400">
                {parseInt(data?.energy.total_energy_cost_units ?? "0").toLocaleString()} <span className="text-sm text-white/30">NXT units</span>
              </div>
              <div className="text-white/30 text-xs mt-1">= {(parseInt(data?.energy.total_energy_cost_units ?? "0") / 1e8).toFixed(8)} NXT</div>
              <div className="text-white/20 text-[10px] mt-3">All operations priced by E=hf — the photon energy at the file's spectral address.</div>
            </div>
          </div>
        )}

        {/* ── CONSTITUTION ────────────────────────────────────────────────── */}
        {tab === "constitution" && (
          <div className="p-6 space-y-6">
            <div className="border border-amber-400/20 rounded-xl p-5" style={{ background: "rgba(251,191,36,0.03)" }}>
              <div className="flex items-center gap-2 mb-4">
                <CircleDollarSign size={14} className="text-amber-400" />
                <span className="text-amber-400 text-xs font-bold uppercase tracking-widest">Sigma Constitution — Economic Articles</span>
              </div>
              <div className="space-y-4">
                {CONSTITUTION_TEXT.map(({ clause, text }) => (
                  <div key={clause} className="flex items-start gap-3">
                    <span className="text-amber-400 text-xs font-bold flex-shrink-0 mt-0.5">{clause}</span>
                    <p className="text-white/60 text-xs leading-relaxed">{text}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-white/10 rounded-xl p-5" style={{ background: "rgba(255,255,255,0.02)" }}>
              <div className="text-white/30 text-[10px] uppercase tracking-widest mb-4">Operational Flow</div>
              <div className="space-y-3">
                {[
                  { step: "1", label: "File stored at Ψ channel", detail: "User stores a file → STORE energy cost charged (200 × f/THz NXT units)", color: "#22c55e" },
                  { step: "2", label: "File proven on blockchain", detail: "Auditor agent mines proof block → SHA-256 hash anchored at wavelength address", color: "#3b82f6" },
                  { step: "3", label: "User deletes file", detail: "Ordinal (freq_hz ÷ 10⁶ NXT units) recorded in the treasury journal (a record, not a payment)", color: "#ef4444" },
                  { step: "4", label: "Public reserve funds deliverables", detail: "Proposed: 35% maintenance · 25% deliverables · 20% research · 10% agent rewards · 10% charitable trust", color: "#f59e0b" },
                  { step: "5", label: "Ψ address preserved forever", detail: "Deletion is soft — the spectral address lives on chain as immutable proof of existence", color: "#8b5cf6" },
                ].map(({ step, label, detail, color }) => (
                  <div key={step} className="flex items-start gap-3">
                    <div className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 text-xs font-bold"
                      style={{ background: color + "20", color, border: `1px solid ${color}40` }}>
                      {step}
                    </div>
                    <div>
                      <div className="text-xs font-bold" style={{ color }}>{label}</div>
                      <div className="text-white/40 text-[10px] mt-0.5">{detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-white/10 rounded-xl p-5 text-center" style={{ background: "rgba(255,255,255,0.01)" }}>
              <div className="text-white/20 text-[10px] uppercase tracking-widest mb-2">AGPL-3.0 · 100-Year Project</div>
              <div className="text-white/40 text-xs leading-relaxed">
                "We prove our work to the people willingly."<br />
                Every ordinal is public. Every proof is verifiable. Public reserve balances are shown by wallet address.
              </div>
              <div className="flex justify-center gap-4 mt-4">
                <Link href="/wnsp">
                  <button className="px-3 py-1.5 rounded text-xs border border-white/10 text-white/40 hover:text-white/60 transition-all">
                    WNSP Protocol
                  </button>
                </Link>
                <Link href="/spectral-library">
                  <button className="px-3 py-1.5 rounded text-xs border border-amber-400/20 text-amber-400/60 hover:text-amber-400 transition-all">
                    Spectral Library
                  </button>
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
