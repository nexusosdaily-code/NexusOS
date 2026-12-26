/** Fixed descriptive records served by the spectral requests. Figures are computed in WLS. */
import { BASIS, CE_VERSION, HILBERT, PROTOCOL, SE_VERSION, wls, type Json } from "./spectral-encoding";

export function protocolInfo(): Json {
  return {
    protocol: PROTOCOL,
    standards: {
      "WNSP-CE": {
        version: CE_VERSION, name: "Character Encoding Standard", layer: "1 — Semantic",
        description: "Converts human-readable symbols into normalised ordinal tokens. Agnostic to physical medium. Output consumed exclusively by WNSP-SE.",
        output: "Normalised ordinal codes in [0, 1] per symbol", endpoint: "/api/wnsp/ce/encode",
      },
      "WNSP-SE": {
        version: SE_VERSION, name: "Spectral Encoding Standard", layer: "2 — Physical",
        description: "Maps WNSP-CE tokens into electromagnetic wave frames. Governed by Λ = hf/c². Two symbols packed per photon frame.",
        output: "Wavelength/frequency/lambda-mass frames", equation: "Λ = hf/c²", endpoint: "/api/wnsp/se/encode",
        first_oscillation_hz: 555e12, root_harmonic_hz: 7.83,
        hilbert_space: {
          channel_basis: BASIS,
          sub_spaces: {
            "|λ_i⟩": { name: "WDM wavelength", dim: HILBERT.wdm },
            "|OAM_j⟩": { name: "Orbital angular momentum", dim: HILBERT.oam },
            "|Pol_k⟩": { name: "Polarisation (H/V)", dim: HILBERT.pol },
          },
          total_dim: HILBERT.total, orthogonality: "⟨Ψ_i | Ψ_j⟩ = 0  for i ≠ j",
        },
      },
    },
    handoff: "CE  →  ordinal tokens  →  SE  →  wave frames",
    full_stack_endpoint: "/api/wnsp/transmit",
  };
}

export function constants(): Json {
  return {
    planckConstant: 6.62607015e-34, speedOfLight: 299_792_458, visibleMinNm: 380, visibleMaxNm: 780,
    firstOscillationHz: 555e12, rootHarmonicHz: 7.83, wdmChannels: 256, oamModes: 8, channelSpacing: 1.5625,
    wnsp_ce_version: CE_VERSION, wnsp_se_version: SE_VERSION,
  };
}

export function health(): Json {
  return {
    status: "healthy", service: "Spectral API", version: "7.1.0", protocol: PROTOCOL,
    standards: [`WNSP-CE v${CE_VERSION}`, `WNSP-SE v${SE_VERSION}`], physics: "Λ = hf/c²",
  };
}

export function authorityModel(): Json {
  const band = (name: string, rank: number, wdmRange: string, wavelength: string, description: string, coreAgents: string[]) =>
    ({ band: name, rank, wdm_range: wdmRange, wavelength, description, core_agents: coreAgents });
  return {
    model: "Spectral Authority Bands",
    rule: "sender.rank ≤ receiver.rank (lower rank = higher authority)",
    bands: [
      band("SYSTEM", 0, "0 – 63", "380 – 479 nm (violet/UV)", "Core OS processes — unrestricted access", ["os_kernel", "bus_router"]),
      band("KERNEL", 1, "64 – 127", "480 – 559 nm (blue/cyan)", "Kernel-level daemons — write to USER and GUEST", ["scheduler_daemon", "watchdog_daemon", "auth_gateway"]),
      band("USER", 2, "128 – 191", "560 – 659 nm (green/yellow/orange)", "User-space AI agents — write to USER and GUEST", []),
      band("GUEST", 3, "192 – 255", "660 – 780 nm (red/near-IR)", "External/untrusted agents — write to GUEST only", []),
    ],
  };
}

const SECTORS: [string, string, string, number, string, string, number, number][] = [
  ["defense", "Military & Sovereign Defense", "SYSTEM", 0, "#dc2626", "Sovereign security — geometrically inaccessible to lower-authority channels. Orthogonality is the security model.", 8, 0],
  ["governance", "Governance", "SYSTEM", 0, "#7c3aed", "Constitutional authority — planetary coordination, law, and Σ-field enhanced policy.", 35, 5],
  ["energy", "Energy", "KERNEL", 1, "#ca8a04", "Planetary-scale power generation, Schumann resonance harvesting, orbital solar, fusion photonics.", 75, 10],
  ["computing", "Computing", "KERNEL", 1, "#0891b2", "Photonic computation — Lambda Gate processors, OAM qubit registers, wavelength-division parallel processing.", 95, 15],
  ["communications", "Communications", "KERNEL", 1, "#16a34a", "Global wavelength routing mesh — spectral relay, OAM channel allocation, interplanetary link planning.", 115, 20],
  ["resources", "Resources", "USER", 2, "#ea580c", "Planetary materials and logistics — wavelength ledger, photonic manufacturing, optimal transport.", 140, 25],
  ["healthcare", "Healthcare", "USER", 2, "#be185d", "Biomedical systems — spectral diagnostics, pharmaceutical logistics, coherence-based treatment protocols.", 162, 30],
  ["education", "Education", "USER", 2, "#0284c7", "Knowledge distribution — spectral curriculum, open-access AGPL infrastructure, wavelength-addressed learning.", 182, 35],
  ["individual", "Individual / Personal", "GUEST", 3, "#6b7280", "Personal sovereignty — every human assigned a unique Ψ_channel derived from their identity compression state.", 235, 45],
];

export function sectorMap(): Json {
  const range = (wdm: string, nm: string, description: string) => ({ wdm_range: wdm, nm, description });
  return {
    model: "WNSP Sector Constitutional Map v1.0",
    principle: "Compression state determines authority. Λ=hf/c².",
    orthogonality: "⟨Ψ_i | Ψ_j⟩ = 0 for all i ≠ j — sectors never interfere.",
    hilbert_dim: HILBERT.total, phase: 2,
    sectors: SECTORS.map(([id, name, band, authorityRank, color, description, wdm, oam]) => ({
      id, name, band, authority_rank: authorityRank, color, description,
      wdm, oam, pol: 0, pol_label: "H", psi: `Ψ(${wdm},${oam},H)`, uri: `wnsp://Ψ(${wdm},${oam},H)/`,
      ...wls("density", "sector", wdm, oam, 0),
    })),
    band_map: {
      SYSTEM: range("0–63", "380–472 nm", "Sovereign — violet/UV"),
      KERNEL: range("64–127", "472–563 nm", "Kernel authority — blue/cyan"),
      USER: range("128–191", "563–655 nm", "User authority — green/yellow/orange"),
      GUEST: range("192–255", "655–750 nm", "Public access — red"),
    },
  };
}

export function sdkSpecification(): Json {
  return {
    name: "Nexus Photonic Development SDK", version: "1.0.0", license: "AGPL-3.0", equation: "Λ = hf/c²",
    description: "Every instruction in a Nexus-native application is encoded through WNSP-CE (character → ordinal token) and WNSP-SE (token → wave frame). Each component receives a physical wavelength address in the visible spectrum and a unique Ψ(wdm, oam, H/V) Hilbert channel. Two components with orthogonal channels cannot interfere — by physics.",
    component_types: {
      route: "HTTP endpoint — maps to spectral routing address",
      function: "Processing unit — maps to spectral computation address",
      variable: "State holder — maps to spectral memory address",
      event: "Interrupt signal — maps to spectral event channel",
      component: "UI element — maps to spectral render address",
    },
    spectrum_bands: {
      violet: { range_nm: "380–449", role: "System routes" },
      blue: { range_nm: "450–489", role: "Authentication + security" },
      cyan: { range_nm: "490–519", role: "Data streams" },
      green: { range_nm: "520–564", role: "Core functions" },
      yellow: { range_nm: "565–589", role: "UI components" },
      orange: { range_nm: "590–624", role: "Events + interrupts" },
      red: { range_nm: "625–780", role: "Storage + persistence" },
    },
    encoding_pipeline: [
      "1. Write instruction as text",
      "2. WNSP-CE: text → normalised ordinal tokens [0,1]",
      "3. WNSP-SE: tokens → wave frames (λ, f, E, Λ)",
      "4. Ψ allocation: SHA256(instruction) → unique Hilbert channel",
      "5. Component lives at its wavelength address in the spectrum",
    ],
    guarantees: [
      "Orthogonality: ⟨Ψ_i | Ψ_j⟩ = 0 — no two components share a channel",
      "Determinism: same instruction always maps to same spectral address",
      "Physics-grounded: addresses are positions in the EM spectrum, not memory offsets",
    ],
    example_app: {
      routes: [
        { path: "/", instruction: "function home() {}" },
        { path: "/auth", instruction: "function auth() {}" },
        { path: "/api", instruction: "function api() {}" },
      ],
    },
  };
}
