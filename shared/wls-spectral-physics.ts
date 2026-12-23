// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WavelengthScript Spectral Physics Layer (`WLS_SPECTRAL_PHYSICS/1`).
 *
 * Opt-in derived physics, lossless power-of-two Planck octave scaling, unit-mass
 * accounting, algebraic Q51 hypercube indexing, and Russell-inspired 8-tone
 * harmonic organization built on top of the frozen 51-bit Spectral-Gap stack
 * (`WLS_SPECTRAL_GAP/1`, `/2`, `FRAMES/1`, `TUPLES/1`).
 *
 * Scientific & evidence boundaries (aligned with docs/RESEARCH_STATUS.md):
 * - Maxwell (`f = c / λ`), Planck (`E = h·f`), and Einstein (`Λ = E / c²`) are
 *   established physical equations used here as deterministic software models.
 * - Photons have zero rest mass (`m_0 = 0`); `Λ = h / (c·λ)` is relativistic
 *   energy-equivalent mass (`E / c²`), not a rest mass.
 * - Walter Russell's 8-tone octave layout is used strictly as a symmetric
 *   harmonic indexing convention in software, not as an experimentally proven
 *   cosmology.
 * - Wavelength `λ` on the uniform `2^-43 nm` grid remains the exact bit-preserving
 *   wire format; all mass/energy/Planck-tick values here are derived metrics.
 * - Not an encryption cipher and not a claim of physical `2^-43 nm` or
 *   Planck-length optical hardware resolution.
 */

import { C_LIGHT, CE_ENTRIES, H_PLANCK, NM_MIN } from "./wnsp-model";
import {
  SPECTRAL_GAP_BITS,
  SPECTRAL_GAP_BINS,
  packSpectralGap,
  unpackSpectralGap,
} from "./wls-spectral-gap";
import {
  SPECTRAL_GAP_FRAME_MAX_LENGTH,
  assertLaneFrame,
  type LaneFrame,
} from "./wls-spectral-gap-frames";
import {
  HUB_STRUCTURAL_STATUS,
  Q51_CAPABILITY_BITS,
  VACUUM_HEARTBEAT_GAP_VALUE,
  createVacuumHeartbeatWavelength,
  hasQ51LaneCapability,
  inspectHubWavelengthStructuralInto,
  isVacuumHeartbeatWavelength,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";

export {
  VACUUM_HEARTBEAT_GAP_VALUE,
  createVacuumHeartbeatWavelength,
  isVacuumHeartbeatWavelength,
};

export const WLS_SPECTRAL_PHYSICS_PROFILE = "WLS_SPECTRAL_PHYSICS/1" as const;

/** Reduced Planck constant ħ = h / (2π) in J·s. */
export const HBAR_PLANCK = H_PLANCK / (2 * Math.PI);

/** CODATA Newtonian gravitational constant G in m³·kg⁻¹·s⁻². */
export const G_NEWTON = 6.6743e-11;

/** Planck length ℓ_P = √(ħG / c³) in meters (≈ 1.616255e-35 m). */
export const PLANCK_LENGTH_M = Math.sqrt((HBAR_PLANCK * G_NEWTON) / (C_LIGHT ** 3));

/** Planck mass m_P = √(ħc / G) in kilograms (≈ 2.176434e-8 kg). */
export const PLANCK_MASS_KG = Math.sqrt((HBAR_PLANCK * C_LIGHT) / G_NEWTON);

/** Green reference wavelength matching server/physics.ts (`REF_NM = 560`). */
export const REFERENCE_GREEN_NM = 560;

/** Green octave anchor frequency matching server/physics.ts (`f₀ = 555 THz`). */
export const REFERENCE_ANCHOR_HZ = 555e12;

/** Safe power-of-two octave exponent range for IEEE-754 binary64 lossless scaling. */
export const MIN_OCTAVE_DELTA = -40;
export const MAX_OCTAVE_DELTA = 40;

/**
 * Symmetric 8-tone Russell-inspired harmonic cycle across 128 CE bins
 * (16 bins per tone: 8 × 16 = 128).
 *
 * Tone 0: equilibrium / rest node (phase 0)
 * Tones 1..3: compression ramp (+1, +2, +3)
 * Tone 4: midpoint amplitude peak (4)
 * Tones 5..7: symmetric expansion return (-3, -2, -1)
 */
export const RUSSELL_TONES_PER_OCTAVE = 8;
export const RUSSELL_BINS_PER_TONE = CE_ENTRIES / RUSSELL_TONES_PER_OCTAVE; // 16

export type RussellHarmonicRole =
  | "equilibrium"
  | "compression"
  | "amplitude_peak"
  | "expansion";

export interface RussellHarmonicPosition {
  readonly toneIndex: number; // 0..7
  readonly signedPhase: 0 | 1 | 2 | 3 | 4 | -3 | -2 | -1;
  readonly role: RussellHarmonicRole;
  readonly subIndexInTone: number; // 0..15
  readonly mirrorBin: number; // symmetric partner bin inside 0..127
}

export interface SpectralWordPhysics {
  readonly profile: typeof WLS_SPECTRAL_PHYSICS_PROFILE;
  readonly bin: number;
  readonly gapValue: bigint;
  readonly hypercubeIndex51: bigint;
  readonly wavelengthNm: number;
  readonly wavelengthM: number;
  /** Maxwell wave relation: f = c / λ (Hz). */
  readonly frequencyHz: number;
  /** Planck photon energy: E = h·f = h·c / λ (J). */
  readonly photonEnergyJ: number;
  /** Einstein relativistic energy-equivalent mass: Λ = E / c² = h / (c·λ) (kg). */
  readonly equivalentMassKg: number;
  /** Dimensionless unit mass normalized to REFERENCE_GREEN_NM (560 nm = 1.0). */
  readonly unitMassNormalized: number;
  /** Exact natural-unit ratio Λ / m_P = 2π·ℓ_P / λ. */
  readonly planckMassRatio: number;
  /** Integer Planck-length ticks above the 380 nm visible anchor. */
  readonly planckLengthTicksFrom380Nm: bigint;
  /** Exact integer quantum weight (128 - bin) for zero-drift integer accounting. */
  readonly discreteQuantumWeight: bigint;
  readonly russellHarmonic: RussellHarmonicPosition;
}

export interface OctaveScaledWavelength {
  readonly profile: typeof WLS_SPECTRAL_PHYSICS_PROFILE;
  readonly baseVisibleNm: number;
  readonly octaveDelta: number;
  readonly scaledWavelengthNm: number;
  readonly scaledFrequencyHz: number;
  readonly bandLabel: string;
}

export interface LaneFramePhysicsSummary<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof WLS_SPECTRAL_PHYSICS_PROFILE;
  readonly lane: L;
  readonly wordCount: number;
  readonly totalEnergyJ: number;
  readonly totalEquivalentMassKg: number;
  readonly totalUnitMassNormalized: number;
  readonly meanUnitMassNormalized: number;
  /** Exact integer sum of discrete quantum weights (zero float drift). */
  readonly exactQuantumSum: bigint;
  readonly toneCounts: readonly number[]; // length 8
}

export interface MassConservationResult {
  readonly conserved: boolean;
  readonly exactQuantumMatch: boolean;
  readonly relativeMassDelta: number;
  readonly beforeQuantumSum: bigint;
  readonly afterQuantumSum: bigint;
}

export class SpectralPhysicsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpectralPhysicsError";
  }
}

const SIGNED_PHASES: readonly (0 | 1 | 2 | 3 | 4 | -3 | -2 | -1)[] = [
  0, 1, 2, 3, 4, -3, -2, -1,
];

function roleForTone(toneIndex: number): RussellHarmonicRole {
  if (toneIndex === 0) return "equilibrium";
  if (toneIndex >= 1 && toneIndex <= 3) return "compression";
  if (toneIndex === 4) return "amplitude_peak";
  return "expansion";
}

/**
 * Maps a 7-bit CE bin (0..127) to its symmetric 8-tone Russell harmonic position
 * and exact mirror partner bin.
 */
export function getRussellHarmonicPosition(bin: number): RussellHarmonicPosition {
  if (!Number.isInteger(bin) || bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralPhysicsError(`Bin must be an integer 0–${SPECTRAL_GAP_BINS - 1}.`);
  }
  const toneIndex = Math.floor(bin / RUSSELL_BINS_PER_TONE);
  const subIndexInTone = bin % RUSSELL_BINS_PER_TONE;
  // Symmetric mirror tone: 0↔0, 1↔7, 2↔6, 3↔5, 4↔4
  const mirrorTone = toneIndex === 0 || toneIndex === 4 ? toneIndex : 8 - toneIndex;
  const mirrorBin = mirrorTone * RUSSELL_BINS_PER_TONE + subIndexInTone;
  return {
    toneIndex,
    signedPhase: SIGNED_PHASES[toneIndex],
    role: roleForTone(toneIndex),
    subIndexInTone,
    mirrorBin,
  };
}

/**
 * Computes derived Maxwell, Planck, Einstein unit-mass, Q51 hypercube index,
 * and Russell harmonic metadata for any exact 51-bit Spectral-Gap wavelength.
 * Fails closed on NaN, Infinity, guard-band, or off-grid numbers.
 */
export function computeSpectralWordPhysics(nm: number): SpectralWordPhysics {
  const { bin, gapValue } = unpackSpectralGap(nm);
  const wavelengthM = nm * 1e-9;
  const frequencyHz = C_LIGHT / wavelengthM;
  const photonEnergyJ = H_PLANCK * frequencyHz;
  const equivalentMassKg = H_PLANCK / (C_LIGHT * wavelengthM);
  const unitMassNormalized = REFERENCE_GREEN_NM / nm;
  const planckMassRatio = (2 * Math.PI * PLANCK_LENGTH_M) / wavelengthM;
  const offsetM = (nm - NM_MIN) * 1e-9;
  const planckLengthTicksFrom380Nm = BigInt(Math.round(offsetM / PLANCK_LENGTH_M));
  const hypercubeIndex51 = (BigInt(bin) << BigInt(SPECTRAL_GAP_BITS)) | gapValue;
  const discreteQuantumWeight = BigInt(CE_ENTRIES - bin); // 128 at 380 nm down to 1 at 776.875 nm

  return {
    profile: WLS_SPECTRAL_PHYSICS_PROFILE,
    bin,
    gapValue,
    hypercubeIndex51,
    wavelengthNm: nm,
    wavelengthM,
    frequencyHz,
    photonEnergyJ,
    equivalentMassKg,
    unitMassNormalized,
    planckMassRatio,
    planckLengthTicksFrom380Nm,
    discreteQuantumWeight,
    russellHarmonic: getRussellHarmonicPosition(bin),
  };
}

function classifyBandLabel(wavelengthNm: number): string {
  if (wavelengthNm >= 380 && wavelengthNm < 780) return "visible";
  if (wavelengthNm < 0.01) return "gamma";
  if (wavelengthNm < 10) return "x-ray";
  if (wavelengthNm < 380) return "ultraviolet";
  if (wavelengthNm < 1_000_000) return "infrared";
  if (wavelengthNm < 1_000_000_000) return "microwave-thz";
  return "radio";
}

/**
 * Losslessly scales a 51-bit visible-spectrum wavelength by `2^octaveDelta`.
 *
 * Because `2^octaveDelta` is an exact power of two, IEEE-754 binary64
 * multiplication shifts only the exponent and preserves all 52 mantissa bits
 * with zero rounding error.
 */
export function scaleWavelengthByOctave(
  visibleNm: number,
  octaveDelta: number,
): OctaveScaledWavelength {
  unpackSpectralGap(visibleNm);
  if (
    !Number.isInteger(octaveDelta) ||
    octaveDelta < MIN_OCTAVE_DELTA ||
    octaveDelta > MAX_OCTAVE_DELTA
  ) {
    throw new SpectralPhysicsError(
      `octaveDelta must be an integer between ${MIN_OCTAVE_DELTA} and ${MAX_OCTAVE_DELTA}.`,
    );
  }
  const scaledWavelengthNm = visibleNm * 2 ** octaveDelta;
  const scaledFrequencyHz = C_LIGHT / (scaledWavelengthNm * 1e-9);
  return {
    profile: WLS_SPECTRAL_PHYSICS_PROFILE,
    baseVisibleNm: visibleNm,
    octaveDelta,
    scaledWavelengthNm,
    scaledFrequencyHz,
    bandLabel: classifyBandLabel(scaledWavelengthNm),
  };
}

/**
 * Exact inverse of `scaleWavelengthByOctave`: restores the original 51-bit
 * visible wavelength with zero bit loss and validates it on the exact grid.
 */
export function unscaleWavelengthFromOctave(
  scaledWavelengthNm: number,
  octaveDelta: number,
): number {
  if (typeof scaledWavelengthNm !== "number" || !Number.isFinite(scaledWavelengthNm)) {
    throw new SpectralPhysicsError("Scaled wavelength must be a finite number.");
  }
  if (
    !Number.isInteger(octaveDelta) ||
    octaveDelta < MIN_OCTAVE_DELTA ||
    octaveDelta > MAX_OCTAVE_DELTA
  ) {
    throw new SpectralPhysicsError(
      `octaveDelta must be an integer between ${MIN_OCTAVE_DELTA} and ${MAX_OCTAVE_DELTA}.`,
    );
  }
  const restored = scaledWavelengthNm * 2 ** -octaveDelta;
  unpackSpectralGap(restored);
  return restored;
}

/**
 * Exact O(1) Hamming distance between two 51-bit Spectral-Gap wavelengths
 * on the Q51 hypercube (0..51).
 */
export function hypercubeDistance51(nmA: number, nmB: number): number {
  const a = unpackSpectralGap(nmA);
  const b = unpackSpectralGap(nmB);
  let xor =
    ((BigInt(a.bin) << BigInt(SPECTRAL_GAP_BITS)) | a.gapValue) ^
    ((BigInt(b.bin) << BigInt(SPECTRAL_GAP_BITS)) | b.gapValue);
  let dist = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    dist++;
  }
  return dist;
}

/**
 * Returns the exact symmetric Russell mirror wavelength inside [380, 780) nm,
 * preserving the 44-bit sub-step payload while reflecting the bin across the
 * octave midpoint.
 */
export function hypercubeMirrorWavelength(nm: number): number {
  const { bin, gapValue } = unpackSpectralGap(nm);
  const { mirrorBin } = getRussellHarmonicPosition(bin);
  return packSpectralGap(mirrorBin, gapValue);
}

/**
 * Whispering Gallery Mode (WGM) cavity radius `R = n·λ / (2π)` in meters
 * required to sustain resonance order `n` at wavelength `wavelengthNm`.
 */
export function computeWgmCavityRadiusM(wavelengthNm: number, harmonicOrder: number): number {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0) {
    throw new SpectralPhysicsError("wavelengthNm must be a positive finite number.");
  }
  if (!Number.isInteger(harmonicOrder) || harmonicOrder < 1) {
    throw new SpectralPhysicsError("harmonicOrder must be a positive integer.");
  }
  return (harmonicOrder * wavelengthNm * 1e-9) / (2 * Math.PI);
}

/**
 * OAM vortex beam null-core radius `r_null = |l|·λ / (2π)` in meters.
 */
export function computeOamNullCoreRadiusM(wavelengthNm: number, oamMode: number): number {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0) {
    throw new SpectralPhysicsError("wavelengthNm must be a positive finite number.");
  }
  if (!Number.isInteger(oamMode)) {
    throw new SpectralPhysicsError("oamMode must be an integer.");
  }
  return (Math.abs(oamMode) * wavelengthNm * 1e-9) / (2 * Math.PI);
}

/**
 * Computes additive Maxwell/Planck/Einstein unit-mass physics and Russell tone
 * distribution across an entire zero-copy `LaneFrame<L>`.
 */
export function computeLaneFramePhysics<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
): LaneFramePhysicsSummary<L> {
  assertLaneFrame(frame, frame.laneId);
  const toneCounts = [0, 0, 0, 0, 0, 0, 0, 0];
  let totalEnergyJ = 0;
  let totalEquivalentMassKg = 0;
  let totalUnitMassNormalized = 0;
  let exactQuantumSum = 0n;

  for (let i = 0; i < frame.wavelengths.length; i++) {
    const info = computeSpectralWordPhysics(frame.wavelengths[i]);
    totalEnergyJ += info.photonEnergyJ;
    totalEquivalentMassKg += info.equivalentMassKg;
    totalUnitMassNormalized += info.unitMassNormalized;
    exactQuantumSum += info.discreteQuantumWeight;
    toneCounts[info.russellHarmonic.toneIndex]++;
  }

  const wordCount = frame.wavelengths.length;
  return {
    profile: WLS_SPECTRAL_PHYSICS_PROFILE,
    lane: frame.laneId,
    wordCount,
    totalEnergyJ,
    totalEquivalentMassKg,
    totalUnitMassNormalized,
    meanUnitMassNormalized: wordCount > 0 ? totalUnitMassNormalized / wordCount : 0,
    exactQuantumSum,
    toneCounts,
  };
}

/**
 * Checks whether two `LaneFrame` physics summaries conserve both exact integer
 * quantum weight and normalized unit mass within floating-point tolerance.
 */
export function verifyFrameMassConservation(
  before: LaneFramePhysicsSummary,
  after: LaneFramePhysicsSummary,
  maxRelativeDrift = 1e-12,
): MassConservationResult {
  const exactQuantumMatch = before.exactQuantumSum === after.exactQuantumSum;
  const denom = Math.max(Math.abs(before.totalUnitMassNormalized), 1e-15);
  const relativeMassDelta =
    Math.abs(before.totalUnitMassNormalized - after.totalUnitMassNormalized) / denom;
  return {
    conserved: exactQuantumMatch && relativeMassDelta <= maxRelativeDrift,
    exactQuantumMatch,
    relativeMassDelta,
    beforeQuantumSum: before.exactQuantumSum,
    afterQuantumSum: after.exactQuantumSum,
  };
}

// ── Deterministic Minimum-Entropy Noise-Floor Gate (Bridge #2) ───────────
// Gates empty, all-zero, or below-floor idle frames before parity or storage
// allocation, returning a fixed `gapValue = 0` vacuum heartbeat wavelength
// when a lane is specified. Software resource gating only — not physical ZPE.

export const Q51_NOISE_FLOOR_PROFILE = "WLS_Q51_NOISE_FLOOR/1" as const;

export type NoiseFloorGateReason =
  | "ADMITTED"
  | "EMPTY_FRAME"
  | "ZERO_INFORMATION"
  | "BELOW_ENTROPY_FLOOR";

export interface NoiseFloorGateOptions {
  /** Optional active lane ID used to emit the fixed `gapValue = 0` vacuum heartbeat when gated. */
  readonly laneId?: HubActiveLaneId;
  /** Minimum deterministic Shannon entropy in bits per symbol (`0..8`, default `0`). */
  readonly minEntropyBits?: number;
  /** Minimum frame length before `minEntropyBits` is enforced (default `2`, so 1-byte payloads pass unless `1`). */
  readonly minEntropySampleLength?: number;
  /** Minimum count of non-zero bytes or non-heartbeat words required to admit (default `1`). */
  readonly minNonZeroCount?: number;
}

export interface NoiseFloorGateResult {
  readonly profile: typeof Q51_NOISE_FLOOR_PROFILE;
  readonly admitted: boolean;
  readonly reason: NoiseFloorGateReason;
  readonly allocateParity: boolean;
  readonly allocateStorage: boolean;
  readonly elementCount: number;
  readonly nonZeroCount: number;
  readonly distinctCount: number;
  readonly shannonEntropyBits: number;
  /** Fixed `gapValue = 0` liveness heartbeat when gated and `laneId` was provided, else `null`. */
  readonly heartbeatWavelength: number | null;
}

const BYTE_HISTOGRAM_SCRATCH = new Uint32Array(256);
const STRUCTURAL_SCRATCH = new Int32Array(4);

function normalizeNoiseFloorOptions(options: NoiseFloorGateOptions = {}): {
  heartbeatWavelength: number | null;
  minEntropyBits: number;
  minEntropySampleLength: number;
  minNonZeroCount: number;
} {
  const minEntropyBits = options.minEntropyBits ?? 0;
  if (typeof minEntropyBits !== "number" || !Number.isFinite(minEntropyBits) || minEntropyBits < 0 || minEntropyBits > 8) {
    throw new SpectralPhysicsError("minEntropyBits must be a finite number in [0, 8].");
  }
  const minEntropySampleLength = options.minEntropySampleLength ?? 2;
  if (!Number.isInteger(minEntropySampleLength) || minEntropySampleLength < 1) {
    throw new SpectralPhysicsError("minEntropySampleLength must be a positive integer.");
  }
  const minNonZeroCount = options.minNonZeroCount ?? 1;
  if (!Number.isInteger(minNonZeroCount) || minNonZeroCount < 1) {
    throw new SpectralPhysicsError("minNonZeroCount must be a positive integer.");
  }
  let heartbeatWavelength: number | null = null;
  if (options.laneId !== undefined) {
    if (!hasQ51LaneCapability(options.laneId, Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM)) {
      throw new SpectralPhysicsError(`Lane ${String(options.laneId)} does not support vacuum heartbeats.`);
    }
    heartbeatWavelength = createVacuumHeartbeatWavelength(options.laneId);
  }
  return { heartbeatWavelength, minEntropyBits, minEntropySampleLength, minNonZeroCount };
}

/**
 * Deterministic single-pass noise-floor gate for raw byte payloads.
 * Empty, all-zero, or below-floor payloads return `admitted: false` with
 * `allocateParity: false` and `allocateStorage: false` so callers can emit the
 * fixed `gapValue = 0` vacuum heartbeat instead of allocating parity or storage.
 */
export function evaluatePayloadNoiseFloor(
  payload: Uint8Array,
  options: NoiseFloorGateOptions = {},
): NoiseFloorGateResult {
  if (!(payload instanceof Uint8Array)) {
    throw new SpectralPhysicsError("Noise-floor gate payload must be a Uint8Array.");
  }
  const cfg = normalizeNoiseFloorOptions(options);
  const len = payload.length;
  if (len === 0) {
    return Object.freeze({
      profile: Q51_NOISE_FLOOR_PROFILE,
      admitted: false,
      reason: "EMPTY_FRAME",
      allocateParity: false,
      allocateStorage: false,
      elementCount: 0,
      nonZeroCount: 0,
      distinctCount: 0,
      shannonEntropyBits: 0,
      heartbeatWavelength: cfg.heartbeatWavelength,
    });
  }

  BYTE_HISTOGRAM_SCRATCH.fill(0);
  let nonZeroCount = 0;
  for (let i = 0; i < len; i++) {
    const b = payload[i];
    if (b !== 0) nonZeroCount++;
    BYTE_HISTOGRAM_SCRATCH[b]++;
  }

  let distinctCount = 0;
  let entropy = 0;
  for (let b = 0; b < 256; b++) {
    const c = BYTE_HISTOGRAM_SCRATCH[b];
    if (c > 0) {
      distinctCount++;
      const p = c / len;
      entropy -= p * Math.log2(p);
    }
  }
  // Guard against IEEE-754 -0
  const shannonEntropyBits = entropy === 0 ? 0 : entropy;

  if (nonZeroCount < cfg.minNonZeroCount) {
    return Object.freeze({
      profile: Q51_NOISE_FLOOR_PROFILE,
      admitted: false,
      reason: "ZERO_INFORMATION",
      allocateParity: false,
      allocateStorage: false,
      elementCount: len,
      nonZeroCount,
      distinctCount,
      shannonEntropyBits,
      heartbeatWavelength: cfg.heartbeatWavelength,
    });
  }

  if (cfg.minEntropyBits > 0 && len >= cfg.minEntropySampleLength && shannonEntropyBits < cfg.minEntropyBits) {
    return Object.freeze({
      profile: Q51_NOISE_FLOOR_PROFILE,
      admitted: false,
      reason: "BELOW_ENTROPY_FLOOR",
      allocateParity: false,
      allocateStorage: false,
      elementCount: len,
      nonZeroCount,
      distinctCount,
      shannonEntropyBits,
      heartbeatWavelength: cfg.heartbeatWavelength,
    });
  }

  return Object.freeze({
    profile: Q51_NOISE_FLOOR_PROFILE,
    admitted: true,
    reason: "ADMITTED",
    allocateParity: true,
    allocateStorage: true,
    elementCount: len,
    nonZeroCount,
    distinctCount,
    shannonEntropyBits,
    heartbeatWavelength: null,
  });
}

/**
 * Deterministic noise-floor gate for Q51 `WLS_SPECTRAL_GAP/2` wavelength sequences.
 * Empty frames and all-vacuum-heartbeat (`gapValue = 0`) sequences are gated without
 * allocating parity or storage. Fails closed on non-finite, off-grid, or reserved-lane
 * wavelengths.
 */
export function evaluateWavelengthNoiseFloor(
  wavelengths: Float64Array | readonly number[],
  options: NoiseFloorGateOptions = {},
): NoiseFloorGateResult {
  if (!(wavelengths instanceof Float64Array) && !Array.isArray(wavelengths)) {
    throw new SpectralPhysicsError("Noise-floor gate wavelengths must be a Float64Array or array.");
  }
  const cfg = normalizeNoiseFloorOptions(options);
  const len = wavelengths.length;
  if (len === 0) {
    return Object.freeze({
      profile: Q51_NOISE_FLOOR_PROFILE,
      admitted: false,
      reason: "EMPTY_FRAME",
      allocateParity: false,
      allocateStorage: false,
      elementCount: 0,
      nonZeroCount: 0,
      distinctCount: 0,
      shannonEntropyBits: 0,
      heartbeatWavelength: cfg.heartbeatWavelength,
    });
  }

  let nonZeroCount = 0;
  const counts = new Map<number, number>();
  for (let i = 0; i < len; i++) {
    const nm = wavelengths[i];
    const status = inspectHubWavelengthStructuralInto(nm, STRUCTURAL_SCRATCH, 0);
    if (status !== HUB_STRUCTURAL_STATUS.OK) {
      throw new SpectralPhysicsError(`Invalid Q51 wavelength at index ${i} (structural status ${status}).`);
    }
    if (STRUCTURAL_SCRATCH[3] === 0) {
      nonZeroCount++;
    }
    counts.set(nm, (counts.get(nm) ?? 0) + 1);
  }

  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / len;
    entropy -= p * Math.log2(p);
  }
  const shannonEntropyBits = entropy === 0 ? 0 : entropy;

  if (nonZeroCount < cfg.minNonZeroCount) {
    return Object.freeze({
      profile: Q51_NOISE_FLOOR_PROFILE,
      admitted: false,
      reason: "ZERO_INFORMATION",
      allocateParity: false,
      allocateStorage: false,
      elementCount: len,
      nonZeroCount,
      distinctCount: counts.size,
      shannonEntropyBits,
      heartbeatWavelength: cfg.heartbeatWavelength,
    });
  }

  if (cfg.minEntropyBits > 0 && len >= cfg.minEntropySampleLength && shannonEntropyBits < cfg.minEntropyBits) {
    return Object.freeze({
      profile: Q51_NOISE_FLOOR_PROFILE,
      admitted: false,
      reason: "BELOW_ENTROPY_FLOOR",
      allocateParity: false,
      allocateStorage: false,
      elementCount: len,
      nonZeroCount,
      distinctCount: counts.size,
      shannonEntropyBits,
      heartbeatWavelength: cfg.heartbeatWavelength,
    });
  }

  return Object.freeze({
    profile: Q51_NOISE_FLOOR_PROFILE,
    admitted: true,
    reason: "ADMITTED",
    allocateParity: true,
    allocateStorage: true,
    elementCount: len,
    nonZeroCount,
    distinctCount: counts.size,
    shannonEntropyBits,
    heartbeatWavelength: null,
  });
}

// ── O(1) Structural Pre-Filter Before Cryptographic Verification (Bridge #18) ──
// Rejects off-grid, reserved-lane, capability-mismatched, bad-Hamming-syndrome,
// or quantum-weight-mismatched frames in nanoseconds BEFORE running SHA-256 or
// ML-DSA-65 verification.
//
// SECURITY BOUNDARY: Strictly a structural DoS pre-filter. NEVER replaces
// SHA-256, ML-DSA-65, X-Wing, or AES-256-GCM.

export const Q51_PREFILTER_PROFILE = "WLS_Q51_PREFILTER/1" as const;

export type Q51PrefilterRejectReason =
  | "INVALID_FRAME_TYPE"
  | "EMPTY_FRAME"
  | "FRAME_TOO_LARGE"
  | "NON_FINITE_OR_OUT_OF_RANGE"
  | "OFF_GRID_WAVELENGTH"
  | "RESERVED_LANE"
  | "LANE_MISMATCH"
  | "CAPABILITY_MISMATCH"
  | "BAD_HAMMING_SYNDROME"
  | "EXCESS_HAMMING_REPAIRS"
  | "BELOW_NOISE_FLOOR"
  | "QUANTUM_WEIGHT_MISMATCH"
  | "INVALID_WEIGHT_EXPECTATION";

export interface Q51WordPrefilterOptions {
  readonly expectedLaneId?: HubActiveLaneId;
  readonly requiredCapabilityMask?: number;
  /** When `false`, even single-bit correctable syndromes (`1..47`) are rejected. Defaults to `true`. */
  readonly allowSingleBitRepair?: boolean;
  /** When `true`, rejects fixed `gapValue = 0` vacuum heartbeat words. Defaults to `false`. */
  readonly rejectVacuumHeartbeat?: boolean;
}

export type Q51WordPrefilterResult =
  | {
      readonly ok: true;
      readonly profile: typeof Q51_PREFILTER_PROFILE;
      readonly bin: number;
      readonly laneId: HubActiveLaneId;
      readonly syndrome: number;
      readonly discreteQuantumWeight: number;
      readonly isVacuumHeartbeat: boolean;
      /** Always `true`: structural pre-filter never replaces SHA-256 / ML-DSA-65. */
      readonly cryptoVerificationRequired: true;
    }
  | {
      readonly ok: false;
      readonly profile: typeof Q51_PREFILTER_PROFILE;
      readonly reason: Q51PrefilterRejectReason;
      readonly bin?: number;
      readonly laneId?: number;
      readonly syndrome?: number;
      readonly cryptoVerificationRequired: false;
    };

/**
 * O(1) zero-BigInt structural pre-filter for a single Q51 `WLS_SPECTRAL_GAP/2`
 * wavelength ahead of cryptographic verification.
 */
export function prefilterQ51Word(
  nm: unknown,
  options: Q51WordPrefilterOptions = {},
): Q51WordPrefilterResult {
  if (
    options.expectedLaneId !== undefined &&
    !hasQ51LaneCapability(options.expectedLaneId, Q51_CAPABILITY_BITS.ACTIVE)
  ) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "RESERVED_LANE",
      laneId: options.expectedLaneId,
      cryptoVerificationRequired: false,
    };
  }

  const status = inspectHubWavelengthStructuralInto(nm, STRUCTURAL_SCRATCH, 0);
  const bin = STRUCTURAL_SCRATCH[0];
  const laneId = STRUCTURAL_SCRATCH[1];
  const syndrome = STRUCTURAL_SCRATCH[2];
  const isVacuumHeartbeat = STRUCTURAL_SCRATCH[3] === 1;

  if (status === HUB_STRUCTURAL_STATUS.NON_FINITE_OR_OUT_OF_RANGE) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "NON_FINITE_OR_OUT_OF_RANGE",
      cryptoVerificationRequired: false,
    };
  }
  if (status === HUB_STRUCTURAL_STATUS.OFF_GRID) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "OFF_GRID_WAVELENGTH",
      bin,
      laneId,
      cryptoVerificationRequired: false,
    };
  }
  if (status === HUB_STRUCTURAL_STATUS.RESERVED_LANE) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "RESERVED_LANE",
      bin,
      laneId,
      cryptoVerificationRequired: false,
    };
  }
  if (status === HUB_STRUCTURAL_STATUS.BAD_SYNDROME) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "BAD_HAMMING_SYNDROME",
      bin,
      laneId,
      syndrome,
      cryptoVerificationRequired: false,
    };
  }
  if (options.allowSingleBitRepair === false && syndrome !== 0) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "BAD_HAMMING_SYNDROME",
      bin,
      laneId,
      syndrome,
      cryptoVerificationRequired: false,
    };
  }
  if (options.expectedLaneId !== undefined && laneId !== options.expectedLaneId) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "LANE_MISMATCH",
      bin,
      laneId,
      syndrome,
      cryptoVerificationRequired: false,
    };
  }
  if (
    options.requiredCapabilityMask !== undefined &&
    !hasQ51LaneCapability(laneId, options.requiredCapabilityMask)
  ) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "CAPABILITY_MISMATCH",
      bin,
      laneId,
      syndrome,
      cryptoVerificationRequired: false,
    };
  }
  if (options.rejectVacuumHeartbeat === true && isVacuumHeartbeat) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "BELOW_NOISE_FLOOR",
      bin,
      laneId,
      syndrome,
      cryptoVerificationRequired: false,
    };
  }

  return {
    ok: true,
    profile: Q51_PREFILTER_PROFILE,
    bin,
    laneId: laneId as HubActiveLaneId,
    syndrome,
    discreteQuantumWeight: CE_ENTRIES - bin,
    isVacuumHeartbeat,
    cryptoVerificationRequired: true,
  };
}

export interface Q51FramePrefilterOptions {
  readonly expectedLaneId?: HubActiveLaneId;
  readonly requiredCapabilityMask?: number;
  /** Exact expected integer sum of `discreteQuantumWeight = 128 - bin` across all words. */
  readonly expectedQuantumWeightSum?: bigint;
  /** When `false`, rejects any non-zero Hamming(47,41) syndrome. Defaults to `true`. */
  readonly allowSingleBitRepair?: boolean;
  /** Optional upper bound on single-bit Hamming repairs tolerated per frame. */
  readonly maxCorrectedErrors?: number;
  /** When `true`, rejects frames consisting solely of `gapValue = 0` vacuum heartbeats. */
  readonly enforceNoiseFloor?: boolean;
  /** Maximum frame length (defaults to `SPECTRAL_GAP_FRAME_MAX_LENGTH`). */
  readonly maxLength?: number;
}

export type Q51FramePrefilterResult =
  | {
      readonly ok: true;
      readonly profile: typeof Q51_PREFILTER_PROFILE;
      readonly laneId: HubActiveLaneId;
      readonly wordCount: number;
      readonly correctedErrors: number;
      readonly nonHeartbeatWords: number;
      readonly exactQuantumSum: bigint;
      /** Always `true`: structural pre-filter never replaces SHA-256 / ML-DSA-65. */
      readonly cryptoVerificationRequired: true;
    }
  | {
      readonly ok: false;
      readonly profile: typeof Q51_PREFILTER_PROFILE;
      readonly reason: Q51PrefilterRejectReason;
      readonly failedIndex?: number;
      readonly laneId?: number;
      readonly syndrome?: number;
      readonly exactQuantumSum?: bigint;
      readonly expectedQuantumWeightSum?: bigint;
      readonly cryptoVerificationRequired: false;
    };

/**
 * Fast fail-closed structural pre-filter for an incoming Q51 frame combining:
 * 1. Q51 `2^-43 nm` grid membership & active-lane O(1) capability bitmask check
 * 2. Hamming(47,41) syndrome validation (fail-fast on first bad word)
 * 3. Optional noise-floor check (rejecting all-vacuum-heartbeat frames)
 * 4. Exact integer `discreteQuantumWeight` conservation (`exactQuantumSum === expectedQuantumWeightSum`)
 *
 * Strictly runs AHEAD of SHA-256 / ML-DSA-65 verification and NEVER replaces it.
 */
export function prefilterQ51Frame(
  wavelengths: unknown,
  options: Q51FramePrefilterOptions = {},
): Q51FramePrefilterResult {
  if (!(wavelengths instanceof Float64Array) && !Array.isArray(wavelengths)) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "INVALID_FRAME_TYPE",
      cryptoVerificationRequired: false,
    };
  }
  const maxLength = options.maxLength ?? SPECTRAL_GAP_FRAME_MAX_LENGTH;
  if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "FRAME_TOO_LARGE",
      cryptoVerificationRequired: false,
    };
  }
  const len = wavelengths.length;
  if (len === 0) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "EMPTY_FRAME",
      cryptoVerificationRequired: false,
    };
  }
  if (len > maxLength) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "FRAME_TOO_LARGE",
      cryptoVerificationRequired: false,
    };
  }
  if (
    options.expectedLaneId !== undefined &&
    !hasQ51LaneCapability(options.expectedLaneId, Q51_CAPABILITY_BITS.ACTIVE)
  ) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "RESERVED_LANE",
      laneId: options.expectedLaneId,
      cryptoVerificationRequired: false,
    };
  }
  if (
    options.expectedQuantumWeightSum !== undefined &&
    (typeof options.expectedQuantumWeightSum !== "bigint" || options.expectedQuantumWeightSum < 0n)
  ) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "INVALID_WEIGHT_EXPECTATION",
      cryptoVerificationRequired: false,
    };
  }

  const allowRepair = options.allowSingleBitRepair !== false;
  let frameLaneId: number = options.expectedLaneId ?? -1;
  let correctedErrors = 0;
  let nonHeartbeatWords = 0;
  // Max possible weight sum is 128 * 65,536 = 8,388,608 << Number.MAX_SAFE_INTEGER.
  let weightSum = 0;

  for (let i = 0; i < len; i++) {
    const status = inspectHubWavelengthStructuralInto(wavelengths[i], STRUCTURAL_SCRATCH, 0);
    const bin = STRUCTURAL_SCRATCH[0];
    const laneId = STRUCTURAL_SCRATCH[1];
    const syndrome = STRUCTURAL_SCRATCH[2];

    if (status !== HUB_STRUCTURAL_STATUS.OK) {
      const reason: Q51PrefilterRejectReason =
        status === HUB_STRUCTURAL_STATUS.NON_FINITE_OR_OUT_OF_RANGE
          ? "NON_FINITE_OR_OUT_OF_RANGE"
          : status === HUB_STRUCTURAL_STATUS.OFF_GRID
            ? "OFF_GRID_WAVELENGTH"
            : status === HUB_STRUCTURAL_STATUS.RESERVED_LANE
              ? "RESERVED_LANE"
              : "BAD_HAMMING_SYNDROME";
      return {
        ok: false,
        profile: Q51_PREFILTER_PROFILE,
        reason,
        failedIndex: i,
        laneId: laneId >= 0 ? laneId : undefined,
        syndrome: syndrome >= 0 ? syndrome : undefined,
        cryptoVerificationRequired: false,
      };
    }

    if (!allowRepair && syndrome !== 0) {
      return {
        ok: false,
        profile: Q51_PREFILTER_PROFILE,
        reason: "BAD_HAMMING_SYNDROME",
        failedIndex: i,
        laneId,
        syndrome,
        cryptoVerificationRequired: false,
      };
    }

    if (frameLaneId === -1) {
      frameLaneId = laneId;
    } else if (laneId !== frameLaneId) {
      return {
        ok: false,
        profile: Q51_PREFILTER_PROFILE,
        reason: "LANE_MISMATCH",
        failedIndex: i,
        laneId,
        syndrome,
        cryptoVerificationRequired: false,
      };
    }

    if (
      options.requiredCapabilityMask !== undefined &&
      !hasQ51LaneCapability(laneId, options.requiredCapabilityMask)
    ) {
      return {
        ok: false,
        profile: Q51_PREFILTER_PROFILE,
        reason: "CAPABILITY_MISMATCH",
        failedIndex: i,
        laneId,
        syndrome,
        cryptoVerificationRequired: false,
      };
    }

    if (syndrome > 0) correctedErrors++;
    if (STRUCTURAL_SCRATCH[3] === 0) nonHeartbeatWords++;
    weightSum += CE_ENTRIES - bin;
  }

  if (options.maxCorrectedErrors !== undefined && correctedErrors > options.maxCorrectedErrors) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "EXCESS_HAMMING_REPAIRS",
      laneId: frameLaneId,
      cryptoVerificationRequired: false,
    };
  }

  if (options.enforceNoiseFloor === true && nonHeartbeatWords === 0) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "BELOW_NOISE_FLOOR",
      laneId: frameLaneId,
      cryptoVerificationRequired: false,
    };
  }

  const exactQuantumSum = BigInt(weightSum);
  if (
    options.expectedQuantumWeightSum !== undefined &&
    exactQuantumSum !== options.expectedQuantumWeightSum
  ) {
    return {
      ok: false,
      profile: Q51_PREFILTER_PROFILE,
      reason: "QUANTUM_WEIGHT_MISMATCH",
      laneId: frameLaneId,
      exactQuantumSum,
      expectedQuantumWeightSum: options.expectedQuantumWeightSum,
      cryptoVerificationRequired: false,
    };
  }

  return {
    ok: true,
    profile: Q51_PREFILTER_PROFILE,
    laneId: frameLaneId as HubActiveLaneId,
    wordCount: len,
    correctedErrors,
    nonHeartbeatWords,
    exactQuantumSum,
    cryptoVerificationRequired: true,
  };
}

export type Q51PrefilteredCryptoResult<T> =
  | {
      readonly ok: false;
      readonly stage: "structural_prefilter";
      readonly prefilter: Extract<Q51FramePrefilterResult, { readonly ok: false }>;
    }
  | {
      readonly ok: true;
      readonly stage: "crypto_verified";
      readonly prefilter: Extract<Q51FramePrefilterResult, { readonly ok: true }>;
      readonly cryptoResult: T;
    };

/**
 * Ingress guard that runs `prefilterQ51Frame` strictly BEFORE invoking
 * cryptographic verification (`SHA-256` / `ML-DSA-65` / `X-Wing` / `AES-256-GCM`).
 * Malformed frames are rejected in nanoseconds without invoking `verifyCrypto`.
 */
export async function runQ51PrefilterBeforeCrypto<T>(
  wavelengths: unknown,
  options: Q51FramePrefilterOptions,
  verifyCrypto: () => T | Promise<T>,
): Promise<Q51PrefilteredCryptoResult<T>> {
  const prefilter = prefilterQ51Frame(wavelengths, options);
  if (!prefilter.ok) {
    return {
      ok: false,
      stage: "structural_prefilter",
      prefilter,
    };
  }
  const cryptoResult = await verifyCrypto();
  return {
    ok: true,
    stage: "crypto_verified",
    prefilter,
    cryptoResult,
  };
}
