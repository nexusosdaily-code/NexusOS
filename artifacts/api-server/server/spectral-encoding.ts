/**
 * Spectral encoding answers. Every calculation is a WavelengthScript field
 * (shared/wls-spectral-programs.ts); this file only gathers inputs, walks long
 * text in pieces, hashes with the platform library and shapes responses.
 */
import { createHash } from "node:crypto";
import { callWlsCoreMath, compileWlsCoreMath, type CoreMathProgram } from "@shared/wls-core-math";
import { DENSITY_PROGRAM, ENCODING_PROGRAM, KERNEL_PROGRAM, OSCILLATION_PROGRAM, VECTOR_PROGRAM } from "@shared/wls-spectral-programs";
import type { CoreValue } from "@shared/wls-core-runtime";

export type Json = Record<string, any>;

const sources = {
  encoding: ENCODING_PROGRAM, vector: VECTOR_PROGRAM, density: DENSITY_PROGRAM,
  kernel: KERNEL_PROGRAM, oscillation: OSCILLATION_PROGRAM,
};
const compiled = new Map<keyof typeof sources, CoreMathProgram>();
const remembered = new Map<string, unknown>();

/**
 * Runs one WLS field. Fields are pure, so an answer for the same plain inputs is
 * reused; this keeps long repeated text from blocking the server.
 */
export function wls<T = any>(module: keyof typeof sources, field: string, ...args: CoreValue[]): T {
  let program = compiled.get(module);
  if (!program) compiled.set(module, program = compileWlsCoreMath(sources[module]));
  const plain = args.every(a => a === null || typeof a !== "object" && !Object.is(a, -0));
  const key = plain ? JSON.stringify([module, field, ...args]) : null;
  if (key !== null && remembered.has(key)) return remembered.get(key) as T;
  const result = callWlsCoreMath(program, field, args);
  if (key !== null && key.length < 256) {
    if (remembered.size >= 20_000) remembered.clear();
    remembered.set(key, result);
  }
  return result as T;
}

export const CE_VERSION = "1.0";
export const SE_VERSION = "1.0";
export const PROTOCOL = "WNSP/7.1";
export const HILBERT = { wdm: 256, oam: 50, pol: 2, dir: 2, total: 51_200 };
export const BASIS = "Ψ_channel = |λ_i⟩ ⊗ |OAM_j⟩ ⊗ |Pol_k⟩ ⊗ |Dir_d⟩";
export const PLANCK = 6.62607015e-34;
export const LIGHT = 299_792_458;
const ORTHOGONAL = "⟨Ψ_i | Ψ_j⟩ = 0  for i ≠ j";

// ── Input reading (matches how the retired service read values) ──────────────
export function text(value: unknown): string {
  if (typeof value !== "string") throw new Error("This field must be text");
  return value;
}
export function float(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return Number(value);
  if (typeof value === "string") {
    const s = value.trim().replace(/(?<=\d)_(?=\d)/g, "");
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return Number(s);
    if (/^[+-]?(inf|infinity)$/i.test(s)) return s.startsWith("-") ? -Infinity : Infinity;
    if (/^[+-]?nan$/i.test(s)) return NaN;
  }
  throw new TypeError("This field must be a number");
}
export function integer(value: unknown): number {
  if (typeof value === "boolean") return Number(value);
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const s = value.trim().replace(/(?<=\d)_(?=\d)/g, "");
    if (/^[+-]?\d+$/.test(s)) return Number(s);
  }
  throw new TypeError("This field must be a whole number");
}
/** First `count` characters, counting Unicode characters rather than storage units. */
export const head = (value: string, count: number) => Array.from(value.slice(0, count * 2)).slice(0, count).join("");
export const length = (value: string) => Array.from(value).length;

// ── Long requests pause so the web server can answer others ──────────────────
/** A calculation that pauses after each piece of work. */
export type Steps<T> = Generator<void, T, void>;
/** Characters handled between pauses. */
const PIECE = 500;

/** Runs without pausing, for short input. */
export function run<T>(steps: Steps<T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
/** Runs the same calculation, letting other requests in at every pause. */
export async function paced<T>(steps: Steps<T>): Promise<T> {
  let step = steps.next();
  while (!step.done) {
    await new Promise<void>(resolve => setImmediate(resolve));
    step = steps.next();
  }
  return step.value;
}
function* each<T, R>(items: readonly T[], convert: (item: T, index: number) => R): Steps<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i++) {
    results.push(convert(items[i], i));
    if ((i + 1) % PIECE === 0) yield;
  }
  return results;
}

// ── Totals over long lists, in pieces that fit one WLS run ───────────────────
function* totalSteps(values: number[]): Steps<number> {
  let sum = 0;
  for (let i = 0; i < values.length; i += 128) {
    sum = wls("encoding", "add", sum, values.slice(i, i + 128));
    if ((i / 128 + 1) % 8 === 0) yield;
  }
  return sum;
}
export const total = (values: number[]): number => run(totalSteps(values));
function* squares(values: number[], mean: number): Steps<number> {
  let sum = 0;
  for (let i = 0; i < values.length; i += 100) {
    sum = wls("encoding", "add_squares", sum, values.slice(i, i + 100), mean);
    if ((i / 100 + 1) % 8 === 0) yield;
  }
  return sum;
}

// ── WNSP-CE / WNSP-SE ─────────────────────────────────────────────────────────
export function ceToken(symbol: unknown): Json {
  const value = text(symbol);
  const { ordinal, normalised } = wls("encoding", "token", value);
  return { protocol: "WNSP-CE", version: CE_VERSION, symbol: value, ordinal, normalised };
}
export function* ceTextSteps(value: unknown): Steps<Json> {
  const tokens = yield* each(Array.from(text(value)), symbol => ceToken(symbol));
  return { protocol: "WNSP-CE", version: CE_VERSION, input_text: value, token_count: tokens.length, tokens };
}

const intensityLevel = (intensity: unknown): number => {
  if (typeof intensity !== "number" && typeof intensity !== "boolean") throw new TypeError("intensity must be a number");
  return wls("encoding", "intensity_level", Number(intensity));
};

function charFrame(symbol: string, level: number, index: number, now: number): Json {
  const { nm, defined } = wls("encoding", "wascii", symbol);
  const { f, e, m } = wls("encoding", "wave", nm);
  return {
    sync: 0xAA, symbol, wavelength_nm: nm, frequency_hz: f, energy_joules: e, lambda_mass_kg: m,
    intensity_level: level, checksum: wls("encoding", "checksum", symbol, nm),
    payload_bit: index % 2, timestamp_ms: now * 1000, wascii_defined: defined,
  };
}
function pairFrame(first: string, second: string, level: number, cycles: unknown): Json {
  const p = wls("encoding", "pair", first, second);
  return {
    protocol: "WNSP-SE", version: SE_VERSION, scheme: "dual_wavelength", ce_symbols: [first, second],
    wavelength_start_nm: p.wl1, wavelength_end_nm: p.wl2, frequency_start_hz: p.f1, frequency_end_hz: p.f2,
    energy_joules: p.energy, lambda_mass_kg: p.mass, intensity: level, cycles,
    wascii_defined: [p.d1, p.d2],
  };
}

/** How the retired service wrote a time inside the phase-token input. */
const timeText = (seconds: number) => Number.isInteger(seconds) ? `${seconds}.0` : String(seconds);
const sha256 = (value: string) => createHash("sha256").update(value.replace(/\p{Surrogate}/gu, "?"), "utf8").digest("hex");

export function* tokenStreamSteps(ce: Json, intensity: unknown, cycles: unknown, now: number): Steps<Json> {
  const level = intensityLevel(intensity);
  const tokens: unknown = ce.tokens === undefined ? [] : ce.tokens;
  if (!Array.isArray(tokens)) throw new TypeError("tokens must be a list");
  const symbols = yield* each(tokens, token => {
    if (!token || typeof token !== "object" || Array.isArray(token)) throw new TypeError("Each token must be an object");
    return text((token as Json).symbol === undefined ? " " : (token as Json).symbol);
  });
  const spectral = yield* each(symbols, (symbol, i) => charFrame(symbol, level, i, now));
  const padded = symbols.length % 2 ? [...symbols, " "] : symbols;
  const frames: Json[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    frames.push(pairFrame(padded[i], padded[i + 1], level, cycles));
    if ((i + 2) % PIECE === 0) yield;
  }

  const wavelengths = spectral.map(f => f.wavelength_nm as number);
  const sum = yield* totalSteps(wavelengths);
  const mean: number = wls("encoding", "ratio", sum, wavelengths.length);
  const gamma: number = wls("encoding", "coherence", sum, yield* squares(wavelengths, mean), wavelengths.length);
  const seed = ce.input_text === undefined ? "" : String(ce.input_text);
  return {
    protocol: "WNSP-SE", version: SE_VERSION,
    psq_token: `PSQ-${sha256(`${seed}:${tokens.length}:${timeText(now)}:10`).slice(0, 24)}-TTL10`,
    coherence_gamma: wls("density", "rounded", gamma, 6),
    coherence_valid: gamma >= 0.70, coherence_threshold: 0.70,
    frame_count: spectral.length, spectral_frames: spectral, frames,
    total_energy_joules: yield* totalSteps(spectral.map(f => f.energy_joules)),
    total_lambda_mass_kg: yield* totalSteps(spectral.map(f => f.lambda_mass_kg)),
    chars_per_dual_frame: wls("encoding", "ratio", tokens.length, frames.length),
    physics_equation: "Λ = hf/c²",
    wascii_standard: "WNSP-SE v1.0 / November 2025",
  };
}

export function* transmitSteps(content: unknown, sender: unknown, recipient: unknown, intensity: unknown, cycles: unknown, now: number): Steps<Json> {
  intensityLevel(intensity);
  const ce = yield* ceTextSteps(content);
  const se = yield* tokenStreamSteps(ce, intensity, cycles, now);
  const characters = ce.token_count as number;
  const sum = wls("encoding", "envelope", characters, se.frame_count, 2);
  const chars: number = wls("encoding", "ratio", characters, se.frames.length);
  return {
    protocol: PROTOCOL, sender, recipient, timestamp: now,
    spectral_hash: sha256(content as string).slice(0, 16),
    layers: {
      ce: { standard: "WNSP-CE", version: CE_VERSION, description: "Character Encoding — semantic layer", token_count: characters, tokens: ce.tokens },
      se: {
        standard: "WNSP-SE", version: SE_VERSION, description: "Spectral Encoding — physical wave layer (Λ = hf/c²)",
        wascii_standard: "WNSP-SE v1.0 / November 2025",
        frame_count: se.frame_count, frames: se.frames, spectral_frames: se.spectral_frames,
        psq_token: se.psq_token, coherence_gamma: se.coherence_gamma, coherence_valid: se.coherence_valid,
        total_lambda_mass_kg: se.total_lambda_mass_kg, total_energy_joules: se.total_energy_joules,
        chars_per_frame: chars,
      },
    },
    summary: {
      characters, ce_tokens: characters, se_frames: se.frame_count, total_mass_kg: se.total_lambda_mass_kg,
      efficiency: `${wls("encoding", "envelope", characters, se.frames.length, 2).efficiency} chars/dual-frame`,
      coherence: se.coherence_gamma, psq_token: se.psq_token,
    },
    validation: { status: "VALID — Lambda mass conserved", equation: "Λ = hf/c²", timestamp: now },
    density: {
      equation: "D_WNSP = N_λ · N_OAM · N_Pol · R_sym · M", d_wnsp: sum.d_wnsp, hilbert_channels: HILBERT.total,
      r_sym: 2, m: 1, cycles_required: wls("encoding", "envelope", se.frame_count, se.frame_count, 2).cycles,
      frames_this_msg: se.frame_count, unit: "symbols per cycle",
      note: "cycles_required = ceil(frames / D_WNSP). At Phase 3 (photonic), all 51,200 channels route simultaneously — a single cycle carries the entire message.",
    },
  };
}

export function lambdaMessage(content: string, sender: unknown, recipient: unknown, intensity: unknown, cycles: unknown, now: number): Json {
  const result = run(transmitSteps(content, sender, recipient, intensity, cycles, now));
  const frames = result.layers.se.frames as Json[];
  const characters = length(content);
  const per: number = wls("encoding", "ratio", characters, frames.length);
  return {
    message: {
      content, sender, recipient, frames, total_lambda_mass_kg: result.layers.se.total_lambda_mass_kg,
      frame_count: frames.length, hash: result.spectral_hash,
    },
    efficiency: {
      characters, particles: frames.length, chars_per_particle: per,
      vs_v2_improvement: `${wls("encoding", "envelope", characters, frames.length, 2).efficiency}x`,
    },
    validation: result.validation,
  };
}

export function waveProperties(wavelength: number) {
  const { f, e, m } = wls("encoding", "wave", wavelength);
  return { f: f as number, e: e as number, m: m as number };
}

export function charToWavelength(char: unknown): Json {
  const token = ceToken(char);
  const wavelength: number = wls("encoding", "bridge_nm", token.normalised);
  const { f, m } = waveProperties(wavelength);
  return { char, wnsp_ce: token, wavelength_nm: wavelength, frequency_hz: f, lambda_mass_kg: m, protocol_layers: ["WNSP-CE", "WNSP-SE"] };
}

// ── Spectral vector (WASCII v2.0) ─────────────────────────────────────────────
export function* spectralVectorSteps(value: unknown): Steps<Json> {
  const input = text(value);
  const wavelengths: number[] = [];
  const states: Json[] = [];
  const keys = new Set<number>();
  const bands = new Map<number, number>();
  let uv = 0, nir = 0, lowest = Infinity, highest = -Infinity, seen = 0;
  for (const ch of input) {
    if (++seen % PIECE === 0) yield;
    const nm: number = wls("encoding", "vector_nm", ch);
    if (!nm) continue;
    const { key, nm: _raw, ...state } = wls("vector", "state", nm);
    wavelengths.push(nm);
    states.push({ char: ch, ...state });
    keys.add(key);
    if (state.wdm_channel !== null) bands.set(state.wdm_channel, (bands.get(state.wdm_channel) ?? 0) + 1);
    if (nm < 380) uv++; else if (nm >= 780) nir++;
    lowest = Math.min(lowest, nm); highest = Math.max(highest, nm);
  }
  const empty = !wavelengths.length;
  const count = wavelengths.length;
  const sum = yield* totalSteps(wavelengths);
  const centroid: number = empty ? 0 : wls("vector", "centre", sum, count);
  const visible = [...bands.values()].reduce((a, b) => a + b, 0);
  let entropy = 0;
  if (visible > 1) {
    for (const n of bands.values()) entropy = wls("vector", "entropy_step", entropy, n, visible);
    entropy = wls("vector", "entropy_final", entropy);
  }
  let dominant: number | null = null;
  for (const [band, n] of bands) if (dominant === null || n > bands.get(dominant)!) dominant = band;
  const dominantNm: number = dominant === null ? 0 : wls("vector", "dominant", dominant);
  return {
    bands: Object.fromEntries([...bands].sort((a, b) => a[0] - b[0])),
    extended_uv: uv, extended_nir: nir, character_states: states,
    centroid_nm: wls("vector", "rounded", centroid, 4),
    bandwidth_nm: empty ? 0 : wls("vector", "spread", yield* squares(wavelengths, centroid), count),
    spectral_entropy: entropy, dominant_nm: dominantNm,
    dominant_band: wls("vector", "dominant_name", dominantNm),
    compression_range: empty ? [0, 0] : [wls("vector", "rounded", lowest, 2), wls("vector", "rounded", highest, 2)],
    total_chars: count, unique_states: keys.size, version: "WASCII-v2.0",
    input,
    theory: "Each character is a compression state on the Λ=hf/c² curve. The distribution of those states across WDM bands is the spectral fingerprint — unique to this exact string, derived from physics.",
  };
}

// ── Density equation ─────────────────────────────────────────────────────────
/** Python's max(low, min(value, high)), including its answer for a non-number. */
const within = (value: number, low: number, high: number): number =>
  Number.isNaN(value) ? low : value === Infinity ? high : value === -Infinity ? low : wls("density", "clamp", value, low, high);

export function density(nWdm = 256, nOam = 50, nPol = 2, rSym = 2, m = 1, wavelength = 550): Json {
  const d = wls("density", "density", nWdm, nOam, nPol, HILBERT.dir, rSym, m, wavelength);
  const phase = (n: number, label: string, wdm: number, symbolsPerCycle: number, depth: number, note: string) => {
    const p = wls("density", "phase", wdm, nOam, nPol, symbolsPerCycle, depth);
    return { phase: n, label, n_wdm: wdm, n_oam: nOam, n_pol: nPol, r_sym: symbolsPerCycle, m: depth, channels: p.channels, d_symbols: p.symbols, note };
  };
  return {
    equation: "D_WNSP = N_λ · N_OAM · N_Pol · N_Dir · R_sym · M",
    energy_equation: "D_energy = D_WNSP · λ / (h · c)",
    lambda_equation: "Λ = hf / c²   (compression state at reference wavelength)",
    hilbert_space: { n_wdm: nWdm, n_oam: nOam, n_pol: nPol, n_dir: HILBERT.dir, total_channels: d.channels, channel_basis: BASIS, dimension_note: d.note },
    parameters: { r_sym: rSym, m, wavelength_nm: wavelength, band: d.band, frequency_thz: d.thz, energy_ev: d.ev, energy_joules: d.energy, lambda_mass_kg: d.mass },
    density: { d_raw: d.d_raw, d_energy: d.d_energy, d_energy_unit: "symbols per joule", d_raw_unit: "symbols per cycle" },
    scaling_phases: [
      phase(1, "Phase 1 — TCP/IP overlay (now)", 100, 2, 1, "100 WDM bands (WASCII v1.0/v2.0), minimal modulation"),
      phase(2, "Phase 2 — Full Hilbert, on-chain CE ordinals", 256, 2, 1, "All 256 WDM channels active, CE ordinals on-chain"),
      phase(3, "Phase 3 — Native photonic routing", 256, 16, 64, "Addresses ARE physical channels. Λ=hf/c² governs routing."),
    ],
    shannon_comparison: {
      shannon: "C ∝ B · log₂(1 + SNR)   — capacity via compression",
      wnsp: "D ∝ N_λ · N_OAM · N_Pol · R_sym · M   — capacity via dimensional expansion",
      key_difference: "Shannon compresses harder into a single channel. WNSP adds orthogonal dimensions. These scale differently: Shannon hits diminishing returns with SNR; WNSP scales linearly with each new dimension.",
    },
    theory: "WNSP scales capacity by expanding the Hilbert space — adding orthogonal dimensions rather than compressing a single channel. At higher frequency (shorter λ, higher compression state), photons carry more energy (Λ=hf/c²), so density per joule decreases along the compression curve. The full photonic address space (51,200 channels) is structurally identical to the quantum address space of the first wavefunction.",
    version: "WNSP-Density-v2.0",
  };
}

export function densityFromArguments(args: Json): Json {
  const read = (parse: (v: unknown) => number, key: string, fallback: number) => {
    const value = args[key] === undefined ? fallback : args[key];
    try { return parse(value); } catch { return fallback; }
  };
  return density(
    within(read(integer, "n_wdm", 256), 1, 256),
    within(read(integer, "n_oam", 50), 1, 100),
    within(read(integer, "n_pol", 2), 1, 4),
    within(read(float, "r_sym", 2), 1, 1024),
    within(read(float, "m", 1), 1, 256),
    within(read(float, "wavelength_nm", 550), 380, 780),
  );
}

export const channelDensity = (band: number): Json => wls("density", "channel_density", band);
export const densityBand = (wavelength: number): number => wls("density", "band_of", wavelength);

export function capacity(): Json {
  const at = (wdm: number, rSym: number, m: number) => density(wdm, 50, 2, rSym, m, 550).density.d_raw;
  const figures = wls("density", "capacity", HILBERT.total);
  return {
    wdm_channels: HILBERT.wdm, oam_modes: HILBERT.oam, polarization_modes: HILBERT.pol, total_channels: HILBERT.total,
    bits_per_symbol_16qam: figures.bits, theoretical_tbps_at_100gbaud: figures.tbps,
    hilbert_space: { channel_basis: BASIS, dim_wdm: HILBERT.wdm, dim_oam: HILBERT.oam, dim_pol: HILBERT.pol, total_dim: HILBERT.total, orthogonality: ORTHOGONAL },
    density_equation: {
      formula: "D_WNSP = N_λ · N_OAM · N_Pol · N_Dir · R_sym · M", energy_formula: "D_energy = D_WNSP · λ / (h · c)",
      phase_1_complete: at(100, 2, 1), phase_2_now: at(256, 2, 1), phase_3_photonic: at(256, 16, 64),
      active_phase: 2, active_wdm_bands: HILBERT.wdm,
      shannon_vs_wnsp: "Shannon: C ∝ log(1+SNR). WNSP: D ∝ N·R·M. Orthogonal expansion, not compression.",
    },
  };
}

// ── Simulations ──────────────────────────────────────────────────────────────
export function* simulateSteps(content: unknown, now: number): Steps<Json> {
  const result = yield* transmitSteps(content, "sim", "substrate", 32, 1, now);
  const se = result.layers.se;
  const frames = se.frames as Json[];
  const occupation = yield* each(frames, (frame, i) => {
    const start: number = wls("kernel", "occupancy", frame.wavelength_start_nm);
    const end: number = wls("kernel", "occupancy", frame.wavelength_end_nm);
    const oam = i % HILBERT.oam, pol = i % HILBERT.pol;
    return {
      frame_index: i, symbols: frame.ce_symbols,
      wavelength_start_nm: frame.wavelength_start_nm, wavelength_end_nm: frame.wavelength_end_nm,
      wdm_i_start: start, wdm_i_end: end, oam_j: oam, pol_k: pol, polarisation: pol === 0 ? "H" : "V",
      channel_start: wls<number>("kernel", "channel_index", start, oam, pol),
      channel_end: wls<number>("kernel", "channel_index", end, oam, 1 - pol),
      energy_joules: frame.energy_joules, lambda_mass_kg: frame.lambda_mass_kg,
    };
  });
  const ids = [...occupation.map(o => o.channel_start), ...occupation.map(o => o.channel_end)];
  const characters = length(content as string);
  return {
    status: "simulated", protocol: `WNSP-SE v${SE_VERSION}`, wascii_standard: "WNSP-SE v1.0 / November 2025",
    input: content, chars: characters, frames: frames.length,
    packing_ratio: wls("encoding", "ratio", characters, frames.length),
    packing_scheme: "dual-wavelength (2 chars/frame)",
    spectral_frames: se.spectral_frames, psq_token: se.psq_token, coherence_gamma: se.coherence_gamma,
    coherence_valid: se.coherence_valid, coherence_threshold: 0.70,
    orthogonality_valid: ids.length === new Set(ids).size, orthogonality_proof: ORTHOGONAL,
    channel_occupation: occupation, hilbert_dim: HILBERT.total,
    total_energy_joules: yield* totalSteps(occupation.map(o => o.energy_joules)),
    total_lambda_mass_kg: yield* totalSteps(occupation.map(o => o.lambda_mass_kg)),
  };
}

/** The retired service drew these from a fixed random seed, so they never changed. */
const SAMPLE_INDICES = [41905, 7296, 1639, 48598, 18024, 16049, 14628, 9144, 48265, 6717, 44348, 48540, 35741, 5697, 38698, 27651, 2082, 1952, 6140, 14328, 15247, 33118, 39453, 1739, 36781, 13031, 46925, 42590, 45962, 35713, 27493, 14446, 29439, 38618, 18231, 425, 49729, 10463, 45753, 27696, 22298, 18210, 10189, 14110, 50036, 22059, 6698, 6078, 24898, 6338, 23526, 22541, 39565, 17335, 2847, 47823, 30108, 35142, 8180, 24807, 5164, 36178, 19213, 41198, 40535, 23700, 37837, 12601, 46174, 4558, 3003, 43336, 14935, 50663, 18965, 5229, 15256, 6619, 24911, 18217, 29714, 41660, 23909, 10659, 24260, 23283, 13730, 43920, 17496, 45994, 44796, 42469, 4679, 39920, 41613, 11215, 35005, 47784, 16043, 10708];
const SHOWN_SAMPLES = 10;

export function orthogonality(): Json {
  const samples = SAMPLE_INDICES.map(index => {
    const { wdm_i, oam_j, pol_k, dir_d } = wls("kernel", "coordinates", index);
    return {
      index, wdm_i, oam_j, pol_k, dir_d,
      basis: `|λ_${wdm_i}⟩ ⊗ |OAM_${oam_j}⟩ ⊗ |Pol_${pol_k === 0 ? "H" : "V"}⟩ ⊗ |Dir_${dir_d === 0 ? "+k̂" : "−k̂"}⟩`,
    };
  });
  return {
    hilbert_dim: HILBERT.total, dim_wdm: HILBERT.wdm, dim_oam: HILBERT.oam, dim_pol: HILBERT.pol, dim_dir: HILBERT.dir, channel_basis: BASIS,
    orthogonality: ORTHOGONAL,
    proof: "Each channel is a unique tensor-product basis vector. Distinct (wdm_i, oam_j, pol_k, dir_d) quadruplets are orthogonal by construction.",
    sample_validated: new Set(samples.map(s => `${s.wdm_i},${s.oam_j},${s.pol_k},${s.dir_d}`)).size === samples.length,
    sample_size: samples.length, sample_channels: samples.slice(0, SHOWN_SAMPLES),
  };
}

export function oscillate(data: Json, now: number): { status: number; data: Json } {
  const time = data.t_ms !== undefined ? float(data.t_ms) : wls<number>("oscillation", "milliseconds", now);
  let place: Json;
  if (data.wavelength_nm !== undefined) {
    const value = float(data.wavelength_nm);
    place = wls("oscillation", "from_wavelength", Number.isNaN(value) || value === Infinity ? 780 : value === -Infinity ? 380 : value);
  } else if (data.wdm !== undefined) {
    place = wls("oscillation", "from_channel", integer(data.wdm));
  } else {
    return { status: 400, data: { error: "Provide at least one of: wavelength_nm (nm) or wdm (0–255)" } };
  }
  const s = wls("oscillation", "state", place.nm, time);
  return { status: 200, data: {
    wdm: place.wdm, t_ms: time, nm: s.nm, frequency_hz: s.frequency, period_s: s.period, energy_j: s.energy,
    lambda_kg: s.mass, phase_rad: s.phase_rad, amplitude: s.amplitude,
    waveform: Array.from({ length: 128 }, (_, i) => wls<number>("oscillation", "sample", s.angle, i)),
    derived_from: s.note,
  } };
}

export function spectrometer(now: number): Json {
  return { wavelength_nm: wls("kernel", "spectrometer", now), device: "simulated", hardware: false, timestamp: now };
}

// ── Developer encoding ───────────────────────────────────────────────────────
export async function encodeInstruction(
  instruction: string, label: unknown, now: number,
  allocate: (agent: string) => Promise<string>,
): Promise<Json> {
  const result = await paced(transmitSteps(instruction, "nexus_dev", "photon", 32, 1, now));
  const frames = result.layers.se.frames as Json[];
  if (!frames.length) return { label, instruction, frames: [] };
  const first = frames[0], last = frames[frames.length - 1];
  const start = first.wavelength_start_nm, end = last.wavelength_end_nm;
  const middle: number = wls("density", "midpoint", start, end);
  const round = (value: number, places: number): number => wls("density", "rounded", value, places);
  const channel = await allocate(`nexus_instr_${label || head(instruction, 8).trim()}`);
  return {
    label: label || instruction, instruction, frame_count: frames.length,
    wavelength_start_nm: round(start, 2), wavelength_end_nm: round(end, 2), wavelength_mid_nm: round(middle, 2),
    frequency_hz: round(wls("density", "midpoint", first.frequency_start_hz, last.frequency_end_hz), 0),
    energy_joules: total(frames.map(f => f.energy_joules)),
    lambda_mass_kg: total(frames.map(f => f.lambda_mass_kg)),
    spectrum_color: wls("density", "colour", middle), psi_channel: channel,
    ce_token_count: result.layers.ce.tokens.length, frames,
  };
}
