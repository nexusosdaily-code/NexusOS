/** Current editorial interpretation. Original numbered disclosures are separate. */
export interface ResearchEvidence {
  act: number;
  route: string;
  title: string;
  established: string;
  proposal: string;
  limitation: string;
}

/** Acts that still have a page. The others stay in this record without one. */
export const LIVE_ACT_ROUTES: ReadonlySet<string> = new Set(["/oscillating-quanta", "/resonance-cavity"]);

export const RESEARCH_EVIDENCE: readonly ResearchEvidence[] = [
  { act: 1, route: "/oscillating-quanta", title: "Theory of Compression States",
    established: "E = hf and E/c² give photon energy and its mass equivalent; a photon has zero rest mass.",
    proposal: "NexusOS uses Λ = hf/c² as compression-state bookkeeping for spectral software.",
    limitation: "This conversion does not prove force unification, gravitational control or a new photon rest mass." },
  { act: 2, route: "/universal-one", title: "The Universal ONE",
    established: "At f₀ = 555 THz, λ ≈ 540 nm and hf₀ ≈ 2.295 eV. An octave doubles frequency.",
    proposal: "555 THz is the project's chosen reference for its octave framework.",
    limitation: "A chosen reference is not observational evidence of the universe's first oscillation." },
  { act: 3, route: "/unified-compression-theory", title: "Unified Compression Theory",
    established: "Gravity, electromagnetism and the weak and strong interactions have independently tested descriptions.",
    proposal: "The project proposes organising their scales through compression octaves.",
    limitation: "Matching energy units does not derive the interactions or validate a unified field theory." },
  { act: 4, route: "/matter-protocol", title: "The Mechanism",
    established: "ΔE = hf₀(2ⁿ² − 2ⁿ¹) is an energy difference between the model's coordinates.",
    proposal: "Controlled octave inversion is a proposed matter-control programme.",
    limitation: "A mass-energy coordinate is not an atomic excitation level. Energy matching alone does not demonstrate transmutation; emitted frequency uses |ΔE|/h." },
  { act: 5, route: "/universal-address", title: "The Address",
    established: "256 × 50 × 2 × 2 = 51,200 nominal coordinate combinations.",
    proposal: "Ψ addressing labels wavelength, OAM, polarisation and direction; legacy three-coordinate URIs omit direction.",
    limitation: "A finite namespace cannot uniquely label every possible physical state. Deterministic naming does not prevent infrastructure blocking or guarantee independent optical modes." },
  { act: 6, route: "/element-catalogue", title: "The Catalogue",
    established: "n = log₂(mc²/E₀) is a logarithmic transformation of a selected atomic or isotope mass.",
    proposal: "The catalogue investigates numerical relationships between elemental masses and octave coordinates.",
    limitation: "Krypton's value is near 35, not exactly 35. Near-integer values do not establish stability, synthesis or Russell's atomic model; isotope masses differ." },
  { act: 7, route: "/standing-wave-trap", title: "The Trap",
    established: "Two counterpropagating waves superpose as 2A cos(kx) cos(ωt). Superposition and tensor products are different operations.",
    proposal: "The project proposes a Ψ trap associated with selected octave coordinates.",
    limitation: "A vacant numerical mass coordinate is not empty physical space or a demonstrated matter trap." },
  { act: 8, route: "/lossless-channel", title: "The Lossless Channel",
    established: "I(d) = I₀e^(−αd) describes attenuation; Shannon capacity is B log₂(1 + S/N) with consistent signal/noise power units.",
    proposal: "Ghost-node propagation is a proposed low-loss channel architecture.",
    limitation: "No measured result establishes α = 0. A tensor product or zero net propagation does not guarantee zero loss. Missing catalogue entries do not eliminate diffraction, coupling loss or noise. Vacuum energy is not a universal Shannon noise-power floor." },
  { act: 9, route: "/resonance-cavity", title: "The Cavity",
    established: "A simplified ring condition is 2πR n_eff ≈ mλ for vacuum wavelength λ; Q = ω₀U/P_loss.",
    proposal: "Resonators are proposed SNIC building blocks.",
    limitation: "Mode index m is not the logarithmic mass octave. Device loss, mode separation and full-array capacity require measurements." },
  { act: 10, route: "/polariton-exchange", title: "The Exchange",
    established: "The resonant single-excitation Jaynes–Cummings model gives ΩR = 2g; coherent exchange competes with cavity and emitter decay.",
    proposal: "Light–matter coupling is proposed as a WNSP interface.",
    limitation: "An ideal excitation-conserving Hamiltonian does not imply lossless devices, exchange without an excitation, or a completed SNIC experiment." },
  { act: 11, route: "/the-emitter", title: "The Emitter",
    established: "The ideal Purcell factor is (3/4π²)(λ/n)³Q/V, with resonant, spatial and dipole alignment assumptions.",
    proposal: "Cavity-assisted emitters could prepare selected Ψ carriers.",
    limitation: "A calculated enhancement is not a measured single-photon source or an energy source without supplied excitation." },
  { act: 12, route: "/the-network", title: "The Network",
    established: "The ideal coupled-resonator dispersion is ω(k) = ω₀ − 2J cos(ka).",
    proposal: "The project maps coupled cavities onto a future Spectral Relay Mesh.",
    limitation: "Zero ideal group velocity does not give unlimited usable storage; bandwidth, disorder and loss constrain delay." },
  { act: 13, route: "/the-observer", title: "The Observer",
    established: "Dispersive readout uses χ ≈ g²/Δ when |Δ| is sufficiently larger than g.",
    proposal: "Selected-observable readout could support a future Ψ register.",
    limitation: "QND preserves a selected observable ideally, not an arbitrary unknown quantum state. Measurement still has back-action and dephasing." },
  { act: 14, route: "/the-memory", title: "The Memory",
    established: "In the standard two-level relaxation model, 1/T₂ = 1/(2T₁) + 1/Tφ. AFC echo time is 1/Δ when Δ is in Hz.",
    proposal: "DLCZ and AFC are proposed quantum-memory ingredients for Ψ nodes.",
    limitation: "Published lifetimes, capacity and efficiency requirements are targets, not NexusOS memory measurements. Persistent addresses do not imply persistent quantum states." },
  { act: 15, route: "/cosmic-lattice", title: "The Void",
    established: "Cosmic voids and baryon acoustic oscillations are observational subjects; logarithmic mass coordinates can be calculated.",
    proposal: "The project proposes a compression boundary and selected void-scale comparisons.",
    limitation: "Selected numerical matches do not prove a vacuum-energy boundary, a collapse ceiling or the quoted chance probabilities without a defined statistical analysis." },
  { act: 16, route: "/the-entangler", title: "The Entangler",
    established: "Bell states and entanglement swapping are established; the CHSH bounds are 2 classically and 2√2 quantum mechanically under their assumptions.",
    proposal: "The project proposes a Ψ-addressed repeater architecture.",
    limitation: "Entanglement does not carry controllable messages faster than light. A software state calculation is not a physical Bell-pair experiment." },
  { act: 17, route: "/the-field", title: "The Field",
    established: "[â, â†] = 1 and Eₙ = hf(n + ½) describe a bosonic oscillator mode.",
    proposal: "The project models nominal Ψ channels as bosonic modes.",
    limitation: "Photon-number n differs from mass-octave n. Mode independence is a physical assumption; vacuum energy is not an undriven extractable power supply." },
  { act: 18, route: "/the-coherent-state", title: "The Coherent State",
    established: "â|α⟩ = α|α⟩; mean photon number is |α|² and ideal counts are Poissonian.",
    proposal: "Coherent states provide a proposed reference carrier for Ψ encoding.",
    limitation: "There is no universal sharp classical/quantum boundary at one photon. Dimensional position and momentum uncertainties cannot be equated as identical quantities." },
  { act: 19, route: "/the-squeezed-state", title: "The Squeezed State",
    established: "Squeezing reduces one quadrature's noise while increasing the conjugate noise. Ideal squeezed vacuum is super-Poissonian and has a non-negative Gaussian Wigner function.",
    proposal: "Squeezed Ψ readout is a proposed integration of established optical techniques.",
    limitation: "Quadrature squeezing does not automatically suppress photon-number noise or establish hardware performance." },
  { act: 20, route: "/the-bogoliubov-transform", title: "The Bogoliubov Transform",
    established: "b̂ = uâ + vâ† with |u|² − |v|² = 1 preserves bosonic commutation. A single-mode squeezed vacuum is pure; a reduced mode of a two-mode pair is thermal.",
    proposal: "ΛB = Λ₀ cosh(2r), with Λ₀ = hf/(2c²), is the project's vacuum-energy mass-equivalent extension.",
    limitation: "Driven photon generation requires external energy. Compression-state and mass-displacement applications are hypotheses, not demonstrated hardware." },
];

export function researchText(entry: ResearchEvidence): string {
  return `Established basis: ${entry.established} NexusOS proposal: ${entry.proposal} Evidence limit: ${entry.limitation}`;
}
