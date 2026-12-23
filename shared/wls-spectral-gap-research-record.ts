/**
 * Shared public research record for the WavelengthScript 51-bit Spectral-Gap
 * comparative engineering preprint archived on Zenodo (DOI: 10.5281/zenodo.25299578).
 *
 * Keeps /research-transparency, /wavelength-lang, /wnsp, /development-record,
 * and server-side crawler metadata (server/seo-meta.ts) aligned from one source.
 */

export const SPECTRAL_GAP_PREPRINT = {
  id: "spectral-gap-record",
  date: "16 December 2026",
  doi: "10.5281/zenodo.25299578",
  doiUrl: "https://doi.org/10.5281/zenodo.25299578",
  githubPaperUrl:
    "https://github.com/nexusosdaily-code/NexusOS/blob/main/docs/wls-spectral-gap-comparative-paper.md",
  scientificAttributionUrl:
    "https://github.com/nexusosdaily-code/NexusOS/blob/main/docs/scientific-attribution-and-prior-art-disclosure.md",
  title:
    "51-Bit IEEE-754 Spectral-Gap Stack & Comparative Preprint",
  paperTitle:
    "Comparative Analysis of Exact Visible-Spectrum IEEE-754 State-Space Encoding and WavelengthScript Against Prior Work in Floating-Point Packing, Error-Correcting Codes, and Multi-Dimensional Photonics",
  status:
    "Verified in-repository engineering preprint archived on Zenodo (not externally peer-reviewed)",
  origin:
    "Independently derived inside NexusOS from founder Te Rata Pou's WavelengthScript design question — \"what is between the 3.125 nm?\" — inside the 128-bin visible-spectrum table (380–780 nm). Literature cross-reference, formalization, and reference software layers were drafted in collaboration with Replit Agent.",
  summary:
    "Documents the five-layer software stack implemented and tested in WavelengthScript (WLS-CORE-GAP/1), cross-references each primitive against named prior researchers, states explicit physical and cryptographic boundaries, and sets six concrete research and engineering directions to pursue next.",
} as const;

export interface SpectralGapLayerRecord {
  readonly layer: string;
  readonly profile: string;
  readonly established: string;
  readonly verification: string;
}

export const SPECTRAL_GAP_ESTABLISHED_LAYERS: readonly SpectralGapLayerRecord[] = [
  {
    layer: "Layer 1 · Exact 51-bit grid",
    profile: "WLS_SPECTRAL_GAP/1",
    established:
      "Packs 51 exact IEEE-754 binary64 bits into valid, finite, order-preserving wavelengths in [380, 780) nm using a uniform 2^-43 nm step across the 512 nm ULP boundary (128 coarse bins × 2^44 sub-steps = 2^51 states) with a fail-closed guard band at [2.0, 3.125) nm inside each bin.",
    verification:
      "Single-wavelength Unicode + 23-bit metadata, 6-wavelength SHA-256 key verification checks, and HKDF carrier verified in server/wls-spectral-gap.test.ts.",
  },
  {
    layer: "Layer 2 · Orthogonal lanes & zero-copy frames",
    profile: "WLS_SPECTRAL_GAP/2 & WLS_SPECTRAL_GAP_FRAMES/1",
    established:
      "Embeds a 4-bit orthogonal lane header (16 primary lanes plus 4,096 extended sub-lanes under Lane 15) and per-wavelength Hamming(47,41) single-bit error correction inside contiguous Float64Array frames with deterministic SHA-256 Merkle anchors.",
    verification:
      "Compile-time and runtime lane isolation (preventing cross-lane decoding between messaging, files, calls, vault, and receipts) verified in server/wls-spectral-gap-v2.test.ts and server/wls-spectral-gap-frames.test.ts.",
  },
  {
    layer: "Layer 3 · Human & transport resilience",
    profile: "WLS_SPECTRAL_RESILIENCE/1",
    established:
      "Aligns systematic Reed-Solomon error correction over GF(2^41) (primitive polynomial x^41 + x^3 + 1) directly to the 41-bit lane word so parity symbols are themselves valid wavelengths, paired with decoupled CIELAB ΔE00 ≥ 15 human verification swatches and canonical non-rounding text serialization.",
    verification:
      "Burst erasure recovery, ΔE00 ≥ 15 perceptual spacing checks, and round-trip text frames verified in server/wls-spectral-resilience.test.ts.",
  },
  {
    layer: "Layer 4 · 59-bit Hilbert tuples & clean-room proof",
    profile: "WLS_SPECTRAL_GAP_TUPLES/1",
    established:
      "Extends the 51-bit scalar into exact 59-bit fixed-width tuples (λ0, m, p, ±k̂) spanning 2^51 × 200 ≈ 4.50 × 10^17 software coordinate states, backed by frozen IEEE-754 golden vectors, a zero-import clean-room verifier, and the WLS-native self-verifier (WLS_SPECTRAL_GAP_SELF_VERIFIER/1) running inside WLS-CORE-GAP/1.",
    verification:
      "Zero-import static check, 100% golden-vector agreement in both the clean-room verifier and the WLS-native self-verifier (shared/wls-spectral-gap-self-verifier.ts) verified via scripts/wls-spectral-gap-bijection-vectors.ts --check, server/wls-spectral-gap-bijection.test.ts, and server/wls-spectral-gap-self-verifier.test.ts.",
  },
  {
    layer: "Layer 5 · Temporal framing & medium calibration",
    profile: "WLS_SPECTRAL_CHANNEL/1",
    established:
      "Enforces a three-layer split between invariant identity (λ0, m, p, ±k̂), orthogonal time-slot framing (t with replay/TTL guard and deskewing), and opt-in physical medium calibration (T, P, v across vacuum, silica, and silicon) driving closed-loop adaptive Reed-Solomon parity sizing.",
    verification:
      "Unified forward/inverse multiplicative scaling eliminated a 1-ULP (2^-43 nm) drift across all 128 bins and all three modeled media; verified across 62 passing spectral-gap tests in server/wls-spectral-channel.test.ts.",
  },
];

export interface SpectralGapPriorWorkEntry {
  readonly domain: string;
  readonly researchers: string;
  readonly differentiation: string;
}

export const SPECTRAL_GAP_PRIOR_WORK: readonly SpectralGapPriorWorkEntry[] = [
  {
    domain: "Float bit-packing",
    researchers:
      "David Gudeman (1993); Mike Pall (LuaJIT), SpiderMonkey & JavaScriptCore (NaN-boxing); Olivier Melançon, Manuel Serrano & Marc Feeley (Float Self-Tagging, OOPSLA 2025)",
    differentiation:
      "Every spectral-gap value remains a valid, finite, totally ordered visible wavelength in [380, 780) nm compatible with legacy 7-bit CE128 tables, while carrying 4-bit lane isolation and Hamming(47,41) inside the same 51-bit payload.",
  },
  {
    domain: "Mantissa sub-grid encoding",
    researchers:
      "Carina Heßeling (FernUniversität in Hagen, EICC 2022) — Pareto-Optimal Covert Channels in Sensor Data Transmission",
    differentiation:
      "Rejects steganography and security-by-obscurity: open, deterministic, fail-closed on off-grid values across the 512 nm ULP boundary, and strictly separated from cryptography.",
  },
  {
    domain: "Multi-dimensional optical multiplexing",
    researchers:
      "Hao Huang, Alan E. Willner, Miles J. Padgett, Moshe Tur et al. (Optics Letters, 2014); Kaiheng Zou, Kai Pang et al. (Nature Communications, 2022)",
    differentiation:
      "Credits their physical laboratory WDM × OAM × polarisation links and makes no claim of physical laser execution; contributes a deterministic software coordinate and calibration grammar aligned to those axes.",
  },
  {
    domain: "Error-correcting codes & color perception",
    researchers:
      "Évariste Galois (finite fields); Richard W. Hamming (1950); Irving S. Reed & Gustave Solomon (1960); Gaurav Sharma, Wencheng Wu & Edul N. Dalal (CIEDE2000, 2005)",
    differentiation:
      "Uses standard finite-field coding and CIEDE2000 without claiming new bounds, aligning GF(2^41) parity directly to the 41-bit lane word and decoupling ΔE00 ≥ 15 human swatches from the exact 51-bit carrier.",
  },
  {
    domain: "Classical & quantum physics foundations",
    researchers:
      "James Clerk Maxwell (1865); Max Planck (1900); Albert Einstein (1905); Claude E. Shannon (1948); Nikola Tesla & Walter Russell (historical conceptual inspiration)",
    differentiation:
      "Models f=c/λ, E=hf, and relativistic energy-equivalent mass Λ=E/c² (photons have zero rest mass) deterministically in WLS_SPECTRAL_PHYSICS/1; credits Russell's 8-tone octave strictly as a symmetric software indexing convention, not an experimentally proven cosmology.",
  },
  {
    domain: "Post-quantum cryptography & WebRTC transport",
    researchers:
      "NIST FIPS 203 (ML-KEM / CRYSTALS-Kyber) & FIPS 204 (ML-DSA / CRYSTALS-Dilithium); Daniel J. Bernstein (X25519); Barbosa et al. (X-Wing); Daemen & Rijmen (AES); McGrew & Viega (GCM); Ralph Merkle (1979); W3C/IETF WebRTC & TURN working groups",
    differentiation:
      "Spectral encoding never replaces cryptography: all secrecy, authentication, and Merkle integrity remain 100% anchored to these audited standards, while live WebRTC getStats() telemetry drives adaptive GF(2^41) parity and backpressure pacing.",
  },
];

export const SPECTRAL_GAP_BOUNDARIES: readonly string[] = [
  "Software representation, not physical laser resolution: physical optical transceivers do not resolve 2^-43 nm sub-steps; the 51-bit grid is an exact IEEE-754 software state space running on conventional computers.",
  "Encoding is not cryptography: spectral-gap frames, Hamming(47,41), Reed-Solomon, and (T, P, v, t) envelopes provide zero confidentiality or sender authentication. Real security remains 100% delegated to X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.",
  "No free CPU speedup from simulating physics: modeling (T, P, v) on silicon CPUs consumes compute rather than creating free bandwidth; it is justified only when driving concrete software behavior such as adaptive parity, deskewing, or future sensor calibration.",
  "No sensor-free physical proof: software-supplied temperature, pressure, velocity, or time values do not prove physical location or environment unless bound to trusted hardware sensors.",
  "WavelengthScript is strictly WLS-only: no Python, Rust, WebAssembly, or other foreign-language runtimes or dependencies are imported, invoked, or required inside WavelengthScript.",
  "Preprint status: the Zenodo manuscript (DOI: 10.5281/zenodo.25299578) records verified in-repository engineering and mathematical proofs, not independent external peer review.",
];

export interface SpectralGapDirectionEntry {
  readonly number: number;
  readonly title: string;
  readonly detail: string;
  readonly status: string;
}

export const SPECTRAL_GAP_DIRECTIONS: readonly SpectralGapDirectionEntry[] = [
  {
    number: 1,
    title: "Machine-checked IEEE-754 formal proof (Lean 4 / Coq / Z3)",
    detail:
      "Translate the hand-checked Theorem 1 bijection (WLS_SPECTRAL_GAP/1), the 59-bit Hilbert tuple bijection, and the forward/inverse numerical error bound of WLS_SPECTRAL_CHANNEL/1 into a machine-checked formal proof over IEEE-754 binary64.",
    status: "Proposed research track · not yet started",
  },
  {
    number: 2,
    title: "WLS-native spectral-gap self-verifier (strictly WLS-only)",
    detail:
      "Execute canonical WavelengthScript (WLS-CORE-GAP/1) self-verification programs under strict static lane checking to validate 51-bit IEEE-754 packing, 512 nm ULP transitions, lane isolation, Merkle anchors, and frozen golden vectors with zero Python, Rust, or other foreign-language dependencies inside WavelengthScript.",
    status: "Complete (WLS_SPECTRAL_GAP_SELF_VERIFIER/1 native WLS-CORE-GAP/1 self-verifier passing 100% of frozen golden vectors and negative rejection cases; WavelengthScript strictly WLS-only)",
  },
  {
    number: 3,
    title: "Zero-copy Float64Array frame & GF(2^41) pipeline optimization",
    detail:
      "Accelerate Hamming(47,41) syndrome checks, GF(2^41) Reed-Solomon encoding and decoding, and contiguous Float64Array Merkle hashing in pure WLS-compatible TypeScript using bit-parallel 32-bit arithmetic, precomputed generator tables, and reusable typed-array scratch buffers — with zero WebAssembly or foreign-language runtimes.",
    status: "Complete (bit-parallel 32-bit Hamming(47,41), table-accelerated GF(2^41) Reed-Solomon with incremental Chien search, and zero-copy little-endian Float64Array Merkle hashing verified bit-identical to frozen vectors)",
  },
  {
    number: 4,
    title: "Live telemetry-driven adaptive FEC for WebRTC P2P & Wave Vault",
    detail:
      "Connect WLS_SPECTRAL_CHANNEL/1's stress score to measured WebRTC packet-loss, RTT jitter, and TURN-relay telemetry so NexusOS P2P file transfers and Wave Vault syncs automatically adjust parity overhead on real mobile and cross-network links.",
    status: "Step 2 complete (live WebRTC getStats() adaptive GF(2^41) parity & dynamic backpressure pacing verified)",
  },
  {
    number: 5,
    title: "Compile-time static lane-brand type checking in WavelengthScript",
    detail:
      "Promote lane brands (such as LaneFrame<1> Messaging vs LaneFrame<5> Financial Receipts) from runtime handle checks into a static WavelengthScript compiler pass that rejects cross-lane misuse before a single VM instruction executes.",
    status: "Step 3 complete (WLS_SPECTRAL_LANE_CHECK/1 strict compile-time lane checking enforced by default)",
  },
  {
    number: 6,
    title: "Hardware-in-the-loop optical calibration bridge",
    detail:
      "When physical WDM spectrometers or silicon-photonic testbeds are connected to the Hardware Lab, feed real measured (λ_obs, T, P) readings into compensateChannelDrift to benchmark real thermo-optic and stress-optic calibration accuracy.",
    status: "Long-term hardware track · awaits physical optical testbed",
  },
];
