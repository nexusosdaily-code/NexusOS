// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

/**
 * Orthogonal Extended Sub-Lane Registry (`WLS_SPECTRAL_GAP/2`, Lane 15: 1111).
 *
 * Every ecosystem tool gets its own unique 12-bit extended sub-lane ID (1..4095)
 * with Hamming(47,41) single-bit error correction. True duplicates from the old
 * QuickActions and AppNav cards are merged into single canonical lanes so the
 * Hub stays clutter-free without losing any underlying route.
 */
import { packExtendedLaneWavelength } from "./wls-spectral-gap-v2";

export type SubLaneGroupId =
  | "comms"
  | "data"
  | "infra"
  | "dev"
  | "research"
  | "finance"
  | "community";

export interface SubLaneGroupMeta {
  id: SubLaneGroupId;
  label: string;
  accent: string;
}

export const SUBLANE_GROUPS: readonly SubLaneGroupMeta[] = [
  { id: "comms",     label: "Comms & Identity",   accent: "#22d3ee" },
  { id: "data",      label: "Data & Storage",     accent: "#60a5fa" },
  { id: "infra",     label: "Infrastructure",     accent: "#f59e0b" },
  { id: "dev",       label: "Dev & Spectral",     accent: "#34d399" },
  { id: "research",  label: "Physics & Research", accent: "#f472b6" },
  { id: "finance",   label: "Finance & Campaign", accent: "#fb923c" },
  { id: "community", label: "Community",          accent: "#a78bfa" },
] as const;

export type SubLaneStatus = "live" | "local" | "spec" | "archive";

export const SUBLANE_STATUSES: readonly SubLaneStatus[] = [
  "live",
  "local",
  "spec",
  "archive",
] as const;

export interface SubLaneStatusMeta {
  id: SubLaneStatus;
  label: string;
  description: string;
}

export const SUBLANE_STATUS_META: Record<SubLaneStatus, SubLaneStatusMeta> = {
  live: {
    id: "live",
    label: "Live",
    description: "Real backend or realtime service",
  },
  local: {
    id: "local",
    label: "Local",
    description: "Runs locally in your browser",
  },
  spec: {
    id: "spec",
    label: "Spec",
    description: "Physics, protocol, or reference documentation",
  },
  archive: {
    id: "archive",
    label: "Archive",
    description: "Inactive promo kit or legacy snapshot",
  },
};

export function isWorkingSubLaneStatus(status: SubLaneStatus): boolean {
  return status === "live" || status === "local";
}

export interface HubExtendedSubLane {
  subLaneId: number; // 1..4095 (12-bit Lane 15 sub-lane ID)
  group: SubLaneGroupId;
  status: SubLaneStatus;
  label: string;
  href: string; // supports :username token
  purpose: string;
  mergedFrom?: readonly string[];
}

export function formatSubLaneCode(subLaneId: number): string {
  return `L15.${String(subLaneId).padStart(3, "0")}`;
}

export function resolveSubLaneHref(entry: HubExtendedSubLane, username?: string | null): string {
  if (!entry.href.includes(":username")) return entry.href;
  const clean = username?.trim();
  return clean ? entry.href.replace(":username", encodeURIComponent(clean)) : "/directory";
}

export function subLaneCarrierNm(subLaneId: number): number {
  return packExtendedLaneWavelength(subLaneId, 1n);
}

export const HUB_EXTENDED_SUBLANES: readonly HubExtendedSubLane[] = [
  // ── Comms & Identity (L15.001–009) ──────────────────────────────────────
  { subLaneId: 1,   group: "comms", status: "live",    label: "Public Connect Link",  href: "/connect/:username",     purpose: "Shareable wnsp.io/connect invite & website backlink" },
  { subLaneId: 2,   group: "comms", status: "live",    label: "Directory",            href: "/directory",             purpose: "Search NexusOS members & wave addresses", mergedFrom: ["Quick Actions", "Communications"] },
  { subLaneId: 3,   group: "comms", status: "live",    label: "My Profile",           href: "/profile/:username",     purpose: "Your account profile and public presence", mergedFrom: ["Quick Actions"] },
  { subLaneId: 4,   group: "comms", status: "live",    label: "Spectral Passport",    href: "/passport",              purpose: "Portable spectral identity & public broadcast" },
  { subLaneId: 5,   group: "comms", status: "live",    label: "Wave Channels",        href: "/phonebook",             purpose: "Saved wave channels and contacts" },
  { subLaneId: 6,   group: "comms", status: "spec",    label: "Live Streaming Guide", href: "/live-guide",            purpose: "How to start private or public live broadcasts", mergedFrom: ["Quick Actions"] },
  { subLaneId: 7,   group: "comms", status: "spec",    label: "Offline Guidance",     href: "/p2p-terminal",          purpose: "Offline P2P verification and Bluetooth notice" },
  { subLaneId: 8,   group: "comms", status: "live",    label: "Social Broadcast",     href: "/social-broadcast",      purpose: "Manual approved social publishing drafts" },
  { subLaneId: 9,   group: "comms", status: "local",   label: "Silicon Bridge",       href: "/silicon-bridge",        purpose: "Bridge between classical devices and Ψ channels" },

  // ── Data & Storage (L15.100–107) ────────────────────────────────────────
  { subLaneId: 100, group: "data",  status: "live",    label: "Ledger",               href: "/ledger",                purpose: "Unified ledger records and proofs" },
  { subLaneId: 101, group: "data",  status: "live",    label: "Blockchain",           href: "/blockchain",            purpose: "NexusOS block history and spectral anchors" },
  { subLaneId: 102, group: "data",  status: "live",    label: "Nexus Explorer",       href: "/nexus-explorer",        purpose: "Inspect blocks, transactions, and wave proofs" },
  { subLaneId: 103, group: "data",  status: "live",    label: "Spectral DB",          href: "/spectral-db",           purpose: "Spectral-indexed database workspace" },
  { subLaneId: 104, group: "data",  status: "live",    label: "WLS Files",            href: "/workspace/wls-files",   purpose: "WavelengthScript file records and proofs" },
  { subLaneId: 105, group: "data",  status: "live",    label: "Secure Docs",          href: "/secure-docs",           purpose: "Protected document storage and reads" },
  { subLaneId: 106, group: "data",  status: "live",    label: "Agent Bus",            href: "/agent-bus",             purpose: "Persistent Ψ-channel coordinator job bus" },
  { subLaneId: 107, group: "data",  status: "spec",    label: "Shared Workspace Audit", href: "/shared-workspace-audit", purpose: "Audit boundaries for shared workspace tools", mergedFrom: ["Quick Actions"] },

  // ── Infrastructure & Governance (L15.200–214) ───────────────────────────
  { subLaneId: 200, group: "infra", status: "live",    label: "Nexus Command",        href: "/nexus-command",         purpose: "System command and live operations view" },
  { subLaneId: 201, group: "infra", status: "spec",    label: "K1 Platform",          href: "/k1",                    purpose: "Kardashev Type I orchestration platform" },
  { subLaneId: 202, group: "infra", status: "live",    label: "Kernel",               href: "/kernel",                purpose: "WNSP AI OS kernel status and boot phases" },
  { subLaneId: 203, group: "infra", status: "live",    label: "WNSP Coordinator",     href: "/wnsp/coordinator",      purpose: "Coordinator queue and human-in-the-loop jobs" },
  { subLaneId: 204, group: "infra", status: "live",    label: "Governance",           href: "/governance",            purpose: "Protocol proposals and weighted governance" },
  { subLaneId: 205, group: "infra", status: "spec",    label: "Constitution",         href: "/constitution",          purpose: "NexusOS constitutional articles and safeguards" },
  { subLaneId: 206, group: "infra", status: "live",    label: "Compliance Monitor",   href: "/constitution/compliance", purpose: "Live constitutional compliance status" },
  { subLaneId: 207, group: "infra", status: "spec",    label: "Founding Architects",  href: "/founders",              purpose: "Founding lineage and project authorship" },
  { subLaneId: 208, group: "infra", status: "spec",    label: "Stewards",             href: "/stewards",              purpose: "Community stewardship and oversight" },
  { subLaneId: 209, group: "infra", status: "spec",    label: "Joint Venture",        href: "/joint-venture",         purpose: "Partnership and joint venture records" },
  { subLaneId: 210, group: "infra", status: "spec",    label: "Founders Charity",     href: "/founders-charity",      purpose: "Charitable trust boundaries and records" },
  { subLaneId: 211, group: "infra", status: "spec",    label: "AI Hardware Fund",     href: "/hardware-treasury",     purpose: "Hardware crowdfund treasury records" },
  { subLaneId: 212, group: "infra", status: "spec",    label: "SOP",                  href: "/sop",                   purpose: "Standard operating procedures" },
  { subLaneId: 213, group: "infra", status: "live",    label: "Hardware Lab",         href: "/hardware-lab",          purpose: "Physics calibration verifier and spectrometer" },
  { subLaneId: 214, group: "infra", status: "live",    label: "Settings",             href: "/settings",              purpose: "Account, security, and lane preferences" },

  // ── Developer & Spectral Tools (L15.300–316) ────────────────────────────
  { subLaneId: 300, group: "dev",   status: "local",   label: "CE-SE Pipeline",       href: "/ce-se-pipeline",        purpose: "4-stage WavelengthScript transpile, compile & VM run", mergedFrom: ["Developer", "Build"] },
  { subLaneId: 301, group: "dev",   status: "live",    label: "Encoding Lab",         href: "/encoding-lab",          purpose: "Live CE-SE character and spectral encoding lab", mergedFrom: ["Quick Actions", "Communications"] },
  { subLaneId: 302, group: "dev",   status: "live",    label: "CE Code Writer",       href: "/ce-code-writer",        purpose: "Multilingual & historical script CE-SE encoder" },
  { subLaneId: 303, group: "dev",   status: "local",   label: "WavelengthScript",     href: "/wavelength-lang",       purpose: "Language spec, transpiler, and compiler" },
  { subLaneId: 304, group: "dev",   status: "local",   label: "WNSP VM",              href: "/wnsp-vm",               purpose: "Step-by-step spectral bytecode virtual machine" },
  { subLaneId: 305, group: "dev",   status: "live",    label: "Spectral IDE",         href: "/spectral-ide",          purpose: "Interactive WavelengthScript authoring workspace" },
  { subLaneId: 306, group: "dev",   status: "live",    label: "API Keys",             href: "/developer/keys",        purpose: "Developer API key management" },
  { subLaneId: 307, group: "dev",   status: "live",    label: "GitHub Bridge",        href: "/github",                purpose: "Repository provenance and export bridge" },
  { subLaneId: 308, group: "dev",   status: "local",   label: "Learning Lab",         href: "/learning-lab",          purpose: "Guided WavelengthScript learning workspace" },
  { subLaneId: 309, group: "dev",   status: "live",    label: "Spectral Library",     href: "/spectral-library",      purpose: "Reusable spectral modules and examples" },
  { subLaneId: 310, group: "dev",   status: "live",    label: "Analytics",            href: "/workspace/analytics",   purpose: "Workspace activity and diagnostics" },
  { subLaneId: 311, group: "dev",   status: "local",   label: "Photonic Ledger",      href: "/photonic-ledger",       purpose: "Photonic ledger proofs and windowed reads" },
  { subLaneId: 312, group: "dev",   status: "spec",    label: "Hardware Spec",        href: "/hardware-spec",         purpose: "AGPL-3.0 SNIC, PHR-1 & relay mesh specification" },
  { subLaneId: 313, group: "dev",   status: "live",    label: "Spectral Router",      href: "/spectral-router",       purpose: "Ψ-channel packet routing engine" },
  { subLaneId: 314, group: "dev",   status: "live",    label: "Spectral Search",      href: "/spectral-search",       purpose: "Cross-layer spectral proximity search" },
  { subLaneId: 315, group: "dev",   status: "local",   label: "Compression Explorer", href: "/compression-explorer",  purpose: "Interactive Λ=hf/c² compression curve" },
  { subLaneId: 316, group: "dev",   status: "live",    label: "Spectral Contracts",   href: "/spectral-contracts",    purpose: "ML-DSA-65 signed documents and WLS proofs" },

  // ── Physics & Research (L15.400–433) ────────────────────────────────────
  { subLaneId: 400, group: "research", status: "spec", label: "Build With Us",         href: "/build",                     purpose: "Contributor overview and active build areas" },
  { subLaneId: 401, group: "research", status: "spec", label: "Roadmap",               href: "/roadmap",                   purpose: "NexusOS development milestones" },
  { subLaneId: 402, group: "research", status: "spec", label: "Hardware PoC",          href: "/poc",                       purpose: "Proof-of-concept hardware disclosures" },
  { subLaneId: 403, group: "research", status: "spec", label: "Hardware Results",      href: "/hardware-results",          purpose: "Recorded prototype test measurements" },
  { subLaneId: 404, group: "research", status: "spec", label: "WNSP Protocol Spec",    href: "/protocol",                  purpose: "Formal WNSP addressing and channel spec" },
  { subLaneId: 405, group: "research", status: "spec", label: "NexusOS Pipeline",      href: "/pipeline",                  purpose: "End-to-end architecture pipeline overview" },
  { subLaneId: 406, group: "research", status: "live", label: "Spectral Mirror",       href: "/spectral-mirror",           purpose: "Public spectral reflection explorer" },
  { subLaneId: 407, group: "research", status: "spec", label: "WNSP Paper",            href: "/wnsp-paper",                purpose: "Published WNSP research paper" },
  { subLaneId: 408, group: "research", status: "spec", label: "Theory Paper",          href: "/paper",                     purpose: "Theory of Compression States paper" },
  { subLaneId: 409, group: "research", status: "spec", label: "Reposed Theory",        href: "/reposed-theory",            purpose: "Foundational theoretical notes" },
  { subLaneId: 410, group: "research", status: "spec", label: "Russell Octave Layers", href: "/octave-layers",             purpose: "Octave resonance and harmonic mapping" },
  { subLaneId: 411, group: "research", status: "spec", label: "Planck Alignment",      href: "/planck-alignment",          purpose: "Planck constant alignment derivations" },
  { subLaneId: 412, group: "research", status: "spec", label: "How to Plug In",        href: "/how-to-plug-in",            purpose: "Getting started with NexusOS tools" },
  { subLaneId: 413, group: "research", status: "spec", label: "Start Guide",           href: "/start",                     purpose: "Quick-start orientation" },
  { subLaneId: 414, group: "research", status: "spec", label: "§1 Theory of Compression States", href: "/oscillating-quanta", purpose: "Act 1 of 20 · Λ=hf/c²" },
  { subLaneId: 415, group: "research", status: "spec", label: "§2 The Universal ONE",            href: "/universal-one",      purpose: "Act 2 of 20 · f₀ First Oscillation" },
  { subLaneId: 416, group: "research", status: "spec", label: "§3 Unified Compression Theory",   href: "/unified-compression-theory", purpose: "Act 3 of 20 · 4 forces = 1 Λ" },
  { subLaneId: 417, group: "research", status: "spec", label: "§4 The Mechanism",                href: "/matter-protocol",    purpose: "Act 4 of 20 · Controlled Octave Inversion" },
  { subLaneId: 418, group: "research", status: "spec", label: "§5 The Address",                  href: "/universal-address",  purpose: "Act 5 of 20 · Ψ Universal Namespace" },
  { subLaneId: 419, group: "research", status: "spec", label: "§6 The Catalogue",                href: "/element-catalogue",  purpose: "Act 6 of 20 · 118 Elements × Octaves" },
  { subLaneId: 420, group: "research", status: "spec", label: "§7 The Trap",                     href: "/standing-wave-trap", purpose: "Act 7 of 20 · Standing Wave Trap" },
  { subLaneId: 421, group: "research", status: "spec", label: "§8 The Lossless Channel",         href: "/lossless-channel",   purpose: "Act 8 of 20 · Ghost Node Waveguides" },
  { subLaneId: 422, group: "research", status: "spec", label: "§9 Resonance Cavity",             href: "/resonance-cavity",   purpose: "Act 9 of 20 · WGM & OAM Physics" },
  { subLaneId: 423, group: "research", status: "spec", label: "§10 The Exchange",                href: "/polariton-exchange", purpose: "Act 10 of 20 · Polariton Formation" },
  { subLaneId: 424, group: "research", status: "spec", label: "§11 The Emitter",                 href: "/the-emitter",        purpose: "Act 11 of 20 · Purcell Factor" },
  { subLaneId: 425, group: "research", status: "spec", label: "§12 The Network",                 href: "/the-network",        purpose: "Act 12 of 20 · Tight-Binding Dispersion" },
  { subLaneId: 426, group: "research", status: "spec", label: "§13 The Observer",                href: "/the-observer",       purpose: "Act 13 of 20 · Dispersive Readout" },
  { subLaneId: 427, group: "research", status: "spec", label: "§14 The Memory",                  href: "/the-memory",         purpose: "Act 14 of 20 · Quantum Coherence Time" },
  { subLaneId: 428, group: "research", status: "spec", label: "§15 The Void",                    href: "/cosmic-lattice",     purpose: "Act 15 of 20 · Cosmic ZPE Floor" },
  { subLaneId: 429, group: "research", status: "spec", label: "§16 The Entangler",               href: "/the-entangler",      purpose: "Act 16 of 20 · Bell States" },
  { subLaneId: 430, group: "research", status: "spec", label: "§17 The Field",                   href: "/the-field",          purpose: "Act 17 of 20 · Primordial Substrate" },
  { subLaneId: 431, group: "research", status: "spec", label: "§18 The Coherent State",          href: "/the-coherent-state", purpose: "Act 18 of 20 · â|α⟩=α|α⟩" },
  { subLaneId: 432, group: "research", status: "spec", label: "§19 The Squeezed State",          href: "/the-squeezed-state", purpose: "Act 19 of 20 · ΔX₁·ΔX₂ ≥ ¼" },
  { subLaneId: 433, group: "research", status: "spec", label: "§20 The Bogoliubov Transform",    href: "/the-bogoliubov-transform", purpose: "Act 20 of 20 · Λ_B=Λ₀·cosh(2r)" },

  // ── Finance & Campaign (L15.500–532) ────────────────────────────────────
  { subLaneId: 500, group: "finance",  status: "live",    label: "Shareholders",          href: "/shareholders",        purpose: "Shareholder register and disclosures", mergedFrom: ["Quick Actions", "Campaign"] },
  { subLaneId: 501, group: "finance",  status: "live",    label: "NXT Wallet",            href: "/wallet",              purpose: "NXT balances and verified transfers", mergedFrom: ["Quick Actions"] },
  { subLaneId: 502, group: "finance",  status: "live",    label: "Receive",               href: "/receive",             purpose: "Receive sats or NXT addresses" },
  { subLaneId: 503, group: "finance",  status: "live",    label: "Portfolio",             href: "/portfolio",           purpose: "Holdings and position summary" },
  { subLaneId: 504, group: "finance",  status: "live",    label: "Liquidity Pools",       href: "/lp-pools",            purpose: "Pool reserves and telemetry" },
  { subLaneId: 505, group: "finance",  status: "live",    label: "WNUSD Stablecoin",      href: "/stablecoin",          purpose: "WNUSD positions and reconciliation" },
  { subLaneId: 506, group: "finance",  status: "live",    label: "Stake & Earn",          href: "/stake-earn",          purpose: "Staking overview and lock periods" },
  { subLaneId: 507, group: "finance",  status: "live",    label: "WNSP Staking",          href: "/wnsp-staking",        purpose: "WNSP staking records" },
  { subLaneId: 508, group: "finance",  status: "live",    label: "Rune Staking",          href: "/rune-staking",        purpose: "Rune staking records" },
  { subLaneId: 509, group: "finance",  status: "live",    label: "Bitcoin Bridge",        href: "/wnsp/ordinals",       purpose: "Bitcoin ordinals & inscription bridge" },
  { subLaneId: 510, group: "finance",  status: "live",    label: "Community Mint",        href: "/community-mint",      purpose: "Community mint history" },
  { subLaneId: 511, group: "finance",  status: "live",    label: "Marketplace",           href: "/marketplace",         purpose: "Ecosystem marketplace" },
  { subLaneId: 512, group: "finance",  status: "spec",    label: "NEXUS•WAVELENGTH Rune", href: "/rune-etching",        purpose: "Rune etching specification" },
  { subLaneId: 513, group: "finance",  status: "live",    label: "Mint Runes",            href: "/rune-mint",           purpose: "Rune minting interface" },
  { subLaneId: 514, group: "finance",  status: "live",    label: "Fractal BTC",           href: "/fractal-btc",         purpose: "Fractal Bitcoin bridge" },
  { subLaneId: 515, group: "finance",  status: "live",    label: "NXT↔FB Swap",           href: "/nxt-fb-swap",         purpose: "NXT and Fractal BTC swap" },
  { subLaneId: 516, group: "finance",  status: "live",    label: "Rune ↔ NXT Swap",       href: "/rune-swap",           purpose: "Rune and NXT swap" },
  { subLaneId: 517, group: "finance",  status: "live",    label: "NXT→NXWV Pipeline",     href: "/rune-pipeline",       purpose: "NXT to NXWV conversion pipeline" },
  { subLaneId: 518, group: "finance",  status: "live",    label: "Spectral Bundle",       href: "/spectral-bundle",     purpose: "Create and inspect spectral bundles" },
  { subLaneId: 519, group: "finance",  status: "live",    label: "Wallet Sentinel",       href: "/btc-sentinel",        purpose: "Bitcoin wallet UTXO sentinel" },
  { subLaneId: 520, group: "finance",  status: "live",    label: "Assets Sentinel",       href: "/btc-assets-sentinel", purpose: "Protected Rune/Ordinal asset sentinel" },
  { subLaneId: 521, group: "finance",  status: "live",    label: "Mempool Monitor",       href: "/mempool",             purpose: "Live Bitcoin mempool fees" },
  { subLaneId: 522, group: "finance",  status: "archive", label: "Campaign Hub",          href: "/campaign",            purpose: "Hardware & ecosystem campaign hub" },
  { subLaneId: 523, group: "finance",  status: "archive", label: "NXT Campaign",          href: "/nxt-campaign",        purpose: "NXT campaign overview" },
  { subLaneId: 524, group: "finance",  status: "archive", label: "NXT Airdrop",           href: "/airdrop",             purpose: "Airdrop eligibility and claims" },
  { subLaneId: 525, group: "finance",  status: "archive", label: "Indiegogo",             href: "/indiegogo",           purpose: "Indiegogo campaign details" },
  { subLaneId: 526, group: "finance",  status: "archive", label: "Crowdfund",             href: "/crowdfund",           purpose: "Hardware crowdfund information" },
  { subLaneId: 527, group: "finance",  status: "spec",    label: "Evidence",              href: "/evidence",            purpose: "Published evidence and verification" },
  { subLaneId: 528, group: "finance",  status: "spec",    label: "SNIC Spec",             href: "/snic",                purpose: "SNIC hardware architecture overview" },
  { subLaneId: 529, group: "finance",  status: "live",    label: "Nostr Bridge",          href: "/nostr-bridge",        purpose: "Nostr relay and identity bridge" },
  { subLaneId: 530, group: "finance",  status: "archive", label: "Coinsniper",            href: "/coinsniper",          purpose: "Listing information" },
  { subLaneId: 531, group: "finance",  status: "archive", label: "Genesis Quest",         href: "/quest",               purpose: "Community onboarding quest" },
  { subLaneId: 532, group: "finance",  status: "live",    label: "Join the Team",         href: "/join-community",      purpose: "Contributor sign-up" },

  // ── Community (L15.600–604) ─────────────────────────────────────────────
  { subLaneId: 600, group: "community", status: "live",    label: "Community",            href: "/community",           purpose: "Community discussions and updates" },
  { subLaneId: 601, group: "community", status: "archive", label: "Telegram Hub",         href: "/telegram-hub",        purpose: "Telegram updates and hold status" },
  { subLaneId: 602, group: "community", status: "archive", label: "Quora Kit",            href: "/quora",               purpose: "Q&A reference kit" },
  { subLaneId: 603, group: "community", status: "archive", label: "Reddit Kit",           href: "/reddit",              purpose: "Reddit reference kit" },
  { subLaneId: 604, group: "community", status: "live",    label: "Media Library",        href: "/media-library",       purpose: "Public media assets and videos" },
] as const;
