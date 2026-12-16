// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WavelengthScript Temporal Framing & Physical Channel Calibration (`WLS_SPECTRAL_CHANNEL/1`).
 *
 * Implements the 3-layer separation on top of frozen Stages 1–3:
 * - Layer 1 (Invariant Identity): canonical `(λ₀, m, p, ±k̂)` Hilbert tuples and
 *   `LaneFrame<L>` buffers — never mutated by time, temperature, pressure, or motion.
 * - Layer 2 (Orthogonal Timeline `t`): `TemporalSlot`, deterministic slot anchors,
 *   bounded replay/TTL window guard (`TemporalWindowGuard`), and out-of-order
 *   frame deskewing (`deskewTemporalFrames`).
 * - Layer 3 (Opt-in Channel Envelope `T, P, v`): deterministic physics calibration
 *   transform modeling thermo-optic/thermal expansion (`T`), photoelastic stress
 *   and birefringence (`P`), relativistic Doppler shift and chromatic dispersion (`v`),
 *   exact inverse drift compensation, and closed-loop adaptive Reed-Solomon parity
 *   sizing (`encodeAdaptiveChannelFrame` / `decodeAdaptiveChannelFrame`).
 *
 * Security & honesty boundaries:
 * - Strictly a framing, calibration, and transport-resilience layer — NEVER a cipher.
 *   Confidentiality, authenticity, and integrity remain 100% owned by X-Wing,
 *   AES-256-GCM, ML-DSA-65, and SHA-256.
 * - Software-supplied `T, P, v, t` values do not prove physical location, speed,
 *   or hardware telemetry without trusted external sensors.
 * - Leaves `WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, and `WLS_SPECTRAL_GAP_TUPLES/1`
 *   frozen and unchanged.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { NM_MAX, NM_MIN } from "./wnsp-model";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_SUB_STEP_NM,
  SPECTRAL_GAP_SUB_STATES,
  packSpectralGap,
  unpackSpectralGap,
} from "./wls-spectral-gap";
import {
  isActiveHubLaneId,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";
import {
  assertLaneFrame,
  computeLaneFrameAnchor,
  type LaneFrame,
} from "./wls-spectral-gap-frames";
import {
  RS_MAX_PARITY_SYMBOLS,
  decodeReedSolomonFrame,
  encodeReedSolomonFrame,
  type ReedSolomonProtectedFrame,
  type ReedSolomonRecoveryResult,
} from "./wls-spectral-resilience";
import {
  packHilbertTuple,
  type HilbertCoordinateInput,
  type HilbertTuple,
} from "./wls-spectral-gap-tuples";

export const SPECTRAL_CHANNEL_PROFILE = "WLS_SPECTRAL_CHANNEL/1" as const;

/** Exact speed of light in vacuum (m/s). */
export const SPEED_OF_LIGHT_MPS = 299_792_458;

/** Maximum relative speed fraction |v|/c allowed in the bounded Doppler model. */
export const MAX_RELATIVE_BETA = 0.99;

/** Maximum bounded TTL for a TemporalSlot (24 hours in ms). */
export const TEMPORAL_MAX_TTL_MS = 86_400_000;

/** Default allowed future clock skew tolerance when validating frame freshness (5 s). */
export const TEMPORAL_DEFAULT_FUTURE_SKEW_MS = 5_000;

/** Default maximum entries retained by TemporalWindowGuard. */
export const TEMPORAL_DEFAULT_GUARD_CAPACITY = 4_096;

/** Reference temperature (20 °C in Kelvin) and pressure (1 atm in kPa). */
export const REFERENCE_TEMPERATURE_K = 293.15;
export const REFERENCE_PRESSURE_KPA = 101.325;

export type OpticalMediumId = "vacuum" | "silica" | "silicon";

export interface OpticalMediumConstants {
  readonly id: OpticalMediumId;
  /** Nominal refractive index at reference (T₀, P₀) near 550 nm. */
  readonly n0: number;
  /** Linear thermal expansion coefficient α (1 / K). */
  readonly alphaPerK: number;
  /** Thermo-optic coefficient dn/dT (1 / K). */
  readonly dnDtPerK: number;
  /** Isotropic pressure-index coefficient (1 / kPa). */
  readonly dnDpPerKPa: number;
  /** Stress-optic birefringence coefficient (rad / (kPa · m)). */
  readonly birefringenceRadPerKPaM: number;
  /** Nominal chromatic dispersion parameter D (ps / (nm · km)). */
  readonly dispersionPsPerNmKm: number;
}

/**
 * Documented reference medium models for deterministic software simulation and
 * hardware-calibration testing. Values are standard order-of-magnitude constants
 * for vacuum, fused silica, and crystalline silicon.
 */
export const OPTICAL_MEDIA: Readonly<Record<OpticalMediumId, OpticalMediumConstants>> = Object.freeze({
  vacuum: Object.freeze({
    id: "vacuum",
    n0: 1.0,
    alphaPerK: 0,
    dnDtPerK: 0,
    dnDpPerKPa: 0,
    birefringenceRadPerKPaM: 0,
    dispersionPsPerNmKm: 0,
  }),
  silica: Object.freeze({
    id: "silica",
    n0: 1.46,
    alphaPerK: 5.5e-7,
    dnDtPerK: 1.0e-5,
    dnDpPerKPa: 1.1e-8,
    birefringenceRadPerKPaM: 3.5e-6,
    dispersionPsPerNmKm: 17.0,
  }),
  silicon: Object.freeze({
    id: "silicon",
    n0: 3.48,
    alphaPerK: 2.6e-6,
    dnDtPerK: 1.86e-4,
    dnDpPerKPa: 2.5e-8,
    birefringenceRadPerKPaM: 1.2e-5,
    dispersionPsPerNmKm: 120.0,
  }),
});

export interface ChannelCondition {
  /** Absolute temperature in Kelvin (> 0). Defaults to 293.15 K (20 °C). */
  readonly temperatureK: number;
  /** Ambient/mechanical pressure in kPa (>= 0). Defaults to 101.325 kPa (1 atm). */
  readonly pressureKPa: number;
  /** Relative sender-receiver velocity in m/s (positive = receding, negative = approaching). */
  readonly velocityMps: number;
  /** Optical medium model. Defaults to "silica". */
  readonly medium: OpticalMediumId;
  /** Optional physical link length in km (>= 0) for dispersion & birefringence estimation. */
  readonly linkLengthKm?: number;
}

export const REFERENCE_CHANNEL_CONDITION: Readonly<ChannelCondition> = Object.freeze({
  temperatureK: REFERENCE_TEMPERATURE_K,
  pressureKPa: REFERENCE_PRESSURE_KPA,
  velocityMps: 0,
  medium: "silica",
  linkLengthKm: 0,
});

export type SpectralChannelErrorCode =
  | "INVALID_CHANNEL_CONDITION"
  | "INVALID_TEMPORAL_SLOT"
  | "TEMPORAL_EXPIRED"
  | "TEMPORAL_FUTURE_SKEW"
  | "TEMPORAL_REPLAY"
  | "ANCHOR_MISMATCH"
  | "DRIFT_OUT_OF_RANGE";

export class SpectralChannelError extends Error {
  readonly code: SpectralChannelErrorCode;

  constructor(code: SpectralChannelErrorCode, message: string) {
    super(message);
    this.name = "SpectralChannelError";
    this.code = code;
  }
}

export interface TemporalSlot {
  /** Non-negative TDM slot index. */
  readonly slotIndex: number;
  /** Non-negative monotonic sequence number within the lane. */
  readonly sequence: number;
  /** Emission timestamp in Unix milliseconds. */
  readonly emittedAtMs: number;
  /** Validity / coherence window in milliseconds (1..86,400,000). */
  readonly ttlMs: number;
}

export interface ChannelObservation {
  readonly profile: typeof SPECTRAL_CHANNEL_PROFILE;
  readonly canonicalLambdaNm: number;
  readonly observedLambdaNm: number;
  readonly deltaLambdaThermalNm: number;
  readonly deltaLambdaPressureNm: number;
  readonly deltaLambdaDopplerNm: number;
  readonly totalScaleFactor: number;
  readonly birefringencePhaseRad: number;
  readonly dispersionDelayPs: number;
  /** Bounded normalized channel stress score in [0, 1]. */
  readonly stressScore: number;
  readonly condition: Readonly<ChannelCondition>;
}

export type AdaptiveDensityMode = "expanded" | "nominal" | "contracted";

export interface AdaptiveResiliencePolicy {
  readonly profile: typeof SPECTRAL_CHANNEL_PROFILE;
  readonly mode: AdaptiveDensityMode;
  readonly paritySymbols: number;
  readonly guardBandNm: number;
  readonly stressScore: number;
  readonly recommendedMaxSkewMs: number;
}

export interface AdaptiveChannelPacket<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof SPECTRAL_CHANNEL_PROFILE;
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly mode: AdaptiveDensityMode;
  readonly slot: Readonly<TemporalSlot>;
  readonly condition: Readonly<ChannelCondition>;
  /** Protected wavelengths (data + adaptive Reed-Solomon parity). */
  readonly protectedWavelengths: readonly number[];
  /** Optional Layer 1 canonical Hilbert tuple metadata. */
  readonly hilbertTuple?: Readonly<HilbertTuple>;
  /** Deterministic SHA-256 anchor over canonical LaneFrame + TemporalSlot + mode. */
  readonly packetAnchor: string;
}

export interface DecodedAdaptiveChannelPacket<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof SPECTRAL_CHANNEL_PROFILE;
  readonly laneId: L;
  readonly frame: LaneFrame<L>;
  readonly recovery: ReedSolomonRecoveryResult<L>;
  readonly slot: Readonly<TemporalSlot>;
  readonly condition: Readonly<ChannelCondition>;
  readonly mode: AdaptiveDensityMode;
  readonly packetAnchor: string;
}

export interface DeskewResult<T extends { readonly slot: TemporalSlot }> {
  readonly ordered: readonly T[];
  readonly droppedExpired: number;
  readonly droppedDuplicates: number;
  readonly maxSkewMs: number;
}

const UTF8 = new TextEncoder();
const PACKET_ANCHOR_DOMAIN = UTF8.encode("WLS_SPECTRAL_CHANNEL_PACKET/1\0");

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/** Validates and freezes a ChannelCondition. Fails closed on unphysical inputs. */
export function normalizeChannelCondition(input?: Partial<ChannelCondition>): Readonly<ChannelCondition> {
  const temperatureK = input?.temperatureK ?? REFERENCE_TEMPERATURE_K;
  const pressureKPa = input?.pressureKPa ?? REFERENCE_PRESSURE_KPA;
  const velocityMps = input?.velocityMps ?? 0;
  const medium = input?.medium ?? "silica";
  const linkLengthKm = input?.linkLengthKm ?? 0;

  if (typeof temperatureK !== "number" || !Number.isFinite(temperatureK) || temperatureK <= 0 || temperatureK > 10_000) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      "temperatureK must be a finite number in (0, 10000] K.",
    );
  }
  if (typeof pressureKPa !== "number" || !Number.isFinite(pressureKPa) || pressureKPa < 0 || pressureKPa > 1e8) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      "pressureKPa must be a finite number in [0, 1e8] kPa.",
    );
  }
  if (typeof velocityMps !== "number" || !Number.isFinite(velocityMps)) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      "velocityMps must be a finite number.",
    );
  }
  const beta = velocityMps / SPEED_OF_LIGHT_MPS;
  if (Math.abs(beta) > MAX_RELATIVE_BETA) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      `|velocityMps| must be <= ${MAX_RELATIVE_BETA}c.`,
    );
  }
  if (!Object.prototype.hasOwnProperty.call(OPTICAL_MEDIA, medium)) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      `Unsupported optical medium: ${String(medium)}.`,
    );
  }
  if (typeof linkLengthKm !== "number" || !Number.isFinite(linkLengthKm) || linkLengthKm < 0 || linkLengthKm > 1e6) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      "linkLengthKm must be a finite number in [0, 1e6] km.",
    );
  }

  return Object.freeze({ temperatureK, pressureKPa, velocityMps, medium, linkLengthKm });
}

/** Validates and freezes a TemporalSlot. */
export function validateTemporalSlot(slot: TemporalSlot): Readonly<TemporalSlot> {
  if (!slot || typeof slot !== "object") {
    throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "TemporalSlot must be an object.");
  }
  const { slotIndex, sequence, emittedAtMs, ttlMs } = slot;
  if (!Number.isSafeInteger(slotIndex) || slotIndex < 0) {
    throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "slotIndex must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "sequence must be a non-negative safe integer.");
  }
  if (typeof emittedAtMs !== "number" || !Number.isFinite(emittedAtMs) || emittedAtMs < 0) {
    throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "emittedAtMs must be a non-negative finite number.");
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > TEMPORAL_MAX_TTL_MS) {
    throw new SpectralChannelError(
      "INVALID_TEMPORAL_SLOT",
      `ttlMs must be a safe integer in 1..${TEMPORAL_MAX_TTL_MS}.`,
    );
  }
  return Object.freeze({ slotIndex, sequence, emittedAtMs, ttlMs });
}

/**
 * Computes the exact multiplicative scale factor induced by `(T, P, v)` on a
 * canonical wavelength `λ₀`:
 *   λ_observed = λ₀ * mediumFactor(T, P) * dopplerFactor(v)
 *
 * Strictly positive and invertible so `compensateChannelDrift` recovers `λ₀`.
 */
function computeChannelFactors(condition: Readonly<ChannelCondition>): {
  readonly medium: OpticalMediumConstants;
  readonly thermalFrac: number;
  readonly pressureFrac: number;
  readonly dopplerFactor: number;
  readonly totalScaleFactor: number;
  readonly stressScore: number;
} {
  const medium = OPTICAL_MEDIA[condition.medium];
  const deltaT = condition.temperatureK - REFERENCE_TEMPERATURE_K;
  const deltaP = condition.pressureKPa - REFERENCE_PRESSURE_KPA;
  const beta = condition.velocityMps / SPEED_OF_LIGHT_MPS;

  const thermalFrac = (medium.alphaPerK + medium.dnDtPerK / medium.n0) * deltaT;
  const pressureFrac = (medium.dnDpPerKPa / medium.n0) * deltaP;
  const mediumFactor = 1 + thermalFrac + pressureFrac;
  if (!(mediumFactor > 0.1 && mediumFactor < 10)) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      "Combined thermal and pressure shift falls outside physical linear calibration bounds.",
    );
  }

  const dopplerFactor = Math.sqrt((1 + beta) / (1 - beta));
  const totalScaleFactor = mediumFactor * dopplerFactor;

  // Bounded composite stress score in [0, 1] reflecting thermal, pressure, and motion drift.
  const thermalStress = Math.min(1, Math.abs(deltaT) / 100); // 100 K swing -> 1.0
  const pressureStress = Math.min(1, Math.abs(deltaP) / 5_000); // 5 MPa swing -> 1.0
  const velocityStress = Math.min(1, Math.abs(beta) / 1e-4); // ~30 km/s -> 1.0
  const stressScore = Math.min(
    1,
    Number((0.5 * thermalStress + 0.25 * pressureStress + 0.25 * velocityStress).toFixed(6)),
  );

  return { medium, thermalFrac, pressureFrac, dopplerFactor, totalScaleFactor, stressScore };
}

/**
 * Projects a canonical 51-bit spectral-gap wavelength `λ₀` through a physical
 * `(T, P, v)` channel condition without modifying `λ₀`.
 */
export function observeThroughChannel(
  canonicalLambdaNm: number,
  conditionInput?: Partial<ChannelCondition>,
): ChannelObservation {
  // Verify canonical wavelength sits strictly on the frozen 51-bit grid.
  unpackSpectralGap(canonicalLambdaNm);
  const condition = normalizeChannelCondition(conditionInput);
  const { medium, thermalFrac, pressureFrac, dopplerFactor, totalScaleFactor, stressScore } =
    computeChannelFactors(condition);

  const deltaLambdaThermalNm = canonicalLambdaNm * thermalFrac;
  const deltaLambdaPressureNm = canonicalLambdaNm * pressureFrac;
  const mediumShiftedNm = canonicalLambdaNm + deltaLambdaThermalNm + deltaLambdaPressureNm;
  const observedLambdaNm = canonicalLambdaNm * totalScaleFactor;
  const deltaLambdaDopplerNm = observedLambdaNm - mediumShiftedNm;

  const deltaP = condition.pressureKPa - REFERENCE_PRESSURE_KPA;
  const lengthKm = condition.linkLengthKm ?? 0;
  const birefringencePhaseRad = medium.birefringenceRadPerKPaM * deltaP * (lengthKm * 1_000);
  // Chromatic dispersion relative to 550 nm center wavelength.
  const dispersionDelayPs = medium.dispersionPsPerNmKm * lengthKm * (canonicalLambdaNm - 550);

  return Object.freeze({
    profile: SPECTRAL_CHANNEL_PROFILE,
    canonicalLambdaNm,
    observedLambdaNm,
    deltaLambdaThermalNm,
    deltaLambdaPressureNm,
    deltaLambdaDopplerNm,
    totalScaleFactor,
    birefringencePhaseRad,
    dispersionDelayPs,
    stressScore,
    condition,
  });
}

/**
 * Inverts a `(T, P, v)` observation back to its exact canonical 51-bit
 * spectral-gap wavelength on `[380, 780) nm`.
 *
 * Fails closed if the compensated wavelength falls outside `[380, 780)` or
 * outside the nearest valid 51-bit grid point tolerance.
 */
export function compensateChannelDrift(
  observedLambdaNm: number,
  conditionInput?: Partial<ChannelCondition>,
  maxSnapToleranceNm = 1e-9,
): { readonly canonicalLambdaNm: number; readonly residualNm: number } {
  if (typeof observedLambdaNm !== "number" || !Number.isFinite(observedLambdaNm) || observedLambdaNm <= 0) {
    throw new SpectralChannelError("DRIFT_OUT_OF_RANGE", "observedLambdaNm must be a positive finite number.");
  }
  if (typeof maxSnapToleranceNm !== "number" || !Number.isFinite(maxSnapToleranceNm) || maxSnapToleranceNm < 0) {
    throw new SpectralChannelError("INVALID_CHANNEL_CONDITION", "maxSnapToleranceNm must be >= 0.");
  }

  const condition = normalizeChannelCondition(conditionInput);
  const { totalScaleFactor } = computeChannelFactors(condition);
  const estimated = observedLambdaNm / totalScaleFactor;

  if (!Number.isFinite(estimated) || estimated < NM_MIN - maxSnapToleranceNm || estimated >= NM_MAX) {
    throw new SpectralChannelError(
      "DRIFT_OUT_OF_RANGE",
      `Compensated wavelength (${estimated} nm) lies outside [${NM_MIN}, ${NM_MAX}) nm.`,
    );
  }

  const clampedEst = Math.max(NM_MIN, estimated);
  const bin = Math.min(SPECTRAL_GAP_BINS - 1, Math.floor((clampedEst - NM_MIN) / 3.125));
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralChannelError("DRIFT_OUT_OF_RANGE", "Compensated wavelength lies outside CE128 bins.");
  }
  const baseNm = NM_MIN + bin * 3.125;
  const maxStep = Number(SPECTRAL_GAP_SUB_STATES) - 1;
  let rawSteps = Math.round((clampedEst - baseNm) / SPECTRAL_GAP_SUB_STEP_NM);
  if (rawSteps < 0) rawSteps = 0;
  if (rawSteps > maxStep) rawSteps = maxStep;

  const canonicalLambdaNm = packSpectralGap(bin, BigInt(rawSteps));
  const residualNm = Math.abs(estimated - canonicalLambdaNm);
  if (residualNm > maxSnapToleranceNm) {
    throw new SpectralChannelError(
      "DRIFT_OUT_OF_RANGE",
      `Residual drift (${residualNm} nm) exceeds snap tolerance (${maxSnapToleranceNm} nm).`,
    );
  }

  return Object.freeze({ canonicalLambdaNm, residualNm });
}

/**
 * Recommends adaptive Stage 2 Reed-Solomon parity count and guard band width
 * from the physical `(T, P, v)` channel stress score:
 * - stress <= 0.15 -> "expanded"   (min parity, peak payload density)
 * - stress <= 0.55 -> "nominal"    (balanced parity)
 * - stress >  0.55 -> "contracted" (high parity, wider guard band)
 */
export function recommendAdaptiveResilience(
  conditionInput?: Partial<ChannelCondition>,
  options?: { readonly minParity?: number; readonly maxParity?: number },
): AdaptiveResiliencePolicy {
  const condition = normalizeChannelCondition(conditionInput);
  const { stressScore } = computeChannelFactors(condition);
  const minParity = options?.minParity ?? 2;
  const maxParity = options?.maxParity ?? Math.min(12, RS_MAX_PARITY_SYMBOLS);

  if (
    !Number.isInteger(minParity) ||
    !Number.isInteger(maxParity) ||
    minParity < 1 ||
    maxParity > RS_MAX_PARITY_SYMBOLS ||
    minParity > maxParity
  ) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      `Invalid adaptive parity bounds: minParity=${minParity}, maxParity=${maxParity}.`,
    );
  }

  const span = maxParity - minParity;
  const paritySymbols = Math.min(
    maxParity,
    Math.max(minParity, minParity + Math.round(stressScore * span)),
  );
  const mode: AdaptiveDensityMode =
    stressScore <= 0.15 ? "expanded" : stressScore <= 0.55 ? "nominal" : "contracted";
  const guardBandNm = Number((0.05 + stressScore * 0.45).toFixed(4));
  const recommendedMaxSkewMs = Math.round(250 + stressScore * 2_750);

  return Object.freeze({
    profile: SPECTRAL_CHANNEL_PROFILE,
    mode,
    paritySymbols,
    guardBandNm,
    stressScore,
    recommendedMaxSkewMs,
  });
}

function computePacketAnchor<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  slot: Readonly<TemporalSlot>,
  mode: AdaptiveDensityMode,
  parityCount: number,
): string {
  const frameAnchor = computeLaneFrameAnchor(frame);
  const payload = UTF8.encode(
    `${frame.laneId}|${frameAnchor}|${slot.slotIndex}|${slot.sequence}|${slot.emittedAtMs}|${slot.ttlMs}|${mode}|${parityCount}`,
  );
  const joined = new Uint8Array(PACKET_ANCHOR_DOMAIN.length + payload.length);
  joined.set(PACKET_ANCHOR_DOMAIN, 0);
  joined.set(payload, PACKET_ANCHOR_DOMAIN.length);
  return toHex(sha256(joined));
}

/**
 * Bounded replay & freshness guard for Layer 2 (`t`) temporal frames.
 * Rejects expired frames, future-skewed frames, and replayed `(laneId, sequence)` pairs.
 */
export class TemporalWindowGuard {
  private readonly seen = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly maxFutureSkewMs: number;

  constructor(options?: { readonly maxEntries?: number; readonly maxFutureSkewMs?: number }) {
    const maxEntries = options?.maxEntries ?? TEMPORAL_DEFAULT_GUARD_CAPACITY;
    const maxFutureSkewMs = options?.maxFutureSkewMs ?? TEMPORAL_DEFAULT_FUTURE_SKEW_MS;
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "maxEntries must be a positive integer.");
    }
    if (!Number.isSafeInteger(maxFutureSkewMs) || maxFutureSkewMs < 0) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "maxFutureSkewMs must be >= 0.");
    }
    this.maxEntries = maxEntries;
    this.maxFutureSkewMs = maxFutureSkewMs;
  }

  get size(): number {
    return this.seen.size;
  }

  /** Prunes expired entries and enforces the bounded memory cap. */
  prune(nowMs: number): void {
    for (const [key, expiresAt] of this.seen) {
      if (nowMs > expiresAt) {
        this.seen.delete(key);
      }
    }
    while (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
  }

  /** Validates freshness and uniqueness; records `(laneId, sequence)` on acceptance. */
  admit(laneId: HubActiveLaneId, slotInput: TemporalSlot, nowMs: number): Readonly<TemporalSlot> {
    if (!isActiveHubLaneId(laneId)) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", `Lane ${String(laneId)} is reserved and fail-closed.`);
    }
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "nowMs must be a non-negative finite number.");
    }
    const slot = validateTemporalSlot(slotInput);
    const expiresAt = slot.emittedAtMs + slot.ttlMs;
    if (nowMs > expiresAt) {
      throw new SpectralChannelError(
        "TEMPORAL_EXPIRED",
        `Temporal frame (lane=${laneId}, seq=${slot.sequence}) expired at ${expiresAt} ms (now=${nowMs} ms).`,
      );
    }
    if (slot.emittedAtMs - nowMs > this.maxFutureSkewMs) {
      throw new SpectralChannelError(
        "TEMPORAL_FUTURE_SKEW",
        `Temporal frame emission time exceeds future skew tolerance (${this.maxFutureSkewMs} ms).`,
      );
    }

    const key = `${laneId}:${slot.slotIndex}:${slot.sequence}`;
    if (this.seen.has(key)) {
      throw new SpectralChannelError(
        "TEMPORAL_REPLAY",
        `Replay detected for lane=${laneId}, slot=${slot.slotIndex}, seq=${slot.sequence}.`,
      );
    }

    this.prune(nowMs);
    this.seen.set(key, expiresAt);
    return slot;
  }
}

/**
 * Re-orders out-of-order temporal frames by `(slotIndex, sequence)`, drops
 * expired or duplicate entries, and reports arrival skew in milliseconds.
 */
export function deskewTemporalFrames<T extends { readonly slot: TemporalSlot }>(
  items: readonly T[],
  nowMs: number,
  options?: { readonly maxFutureSkewMs?: number },
): DeskewResult<T> {
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
    throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "nowMs must be a non-negative finite number.");
  }
  const maxFutureSkewMs = options?.maxFutureSkewMs ?? TEMPORAL_DEFAULT_FUTURE_SKEW_MS;
  const seen = new Set<string>();
  const valid: T[] = [];
  let droppedExpired = 0;
  let droppedDuplicates = 0;
  let minEmitted = Number.POSITIVE_INFINITY;
  let maxEmitted = Number.NEGATIVE_INFINITY;

  for (const item of items) {
    const slot = validateTemporalSlot(item.slot);
    if (nowMs > slot.emittedAtMs + slot.ttlMs || slot.emittedAtMs - nowMs > maxFutureSkewMs) {
      droppedExpired++;
      continue;
    }
    const key = `${slot.slotIndex}:${slot.sequence}`;
    if (seen.has(key)) {
      droppedDuplicates++;
      continue;
    }
    seen.add(key);
    if (slot.emittedAtMs < minEmitted) minEmitted = slot.emittedAtMs;
    if (slot.emittedAtMs > maxEmitted) maxEmitted = slot.emittedAtMs;
    valid.push(item);
  }

  valid.sort((a, b) =>
    a.slot.slotIndex !== b.slot.slotIndex
      ? a.slot.slotIndex - b.slot.slotIndex
      : a.slot.sequence - b.slot.sequence,
  );

  const maxSkewMs = valid.length >= 2 ? maxEmitted - minEmitted : 0;
  return Object.freeze({
    ordered: Object.freeze(valid),
    droppedExpired,
    droppedDuplicates,
    maxSkewMs,
  });
}

/**
 * End-to-end cohesive encoder combining:
 * - Layer 1: typed zero-copy `LaneFrame<L>` + optional canonical `HilbertTuple`
 * - Layer 2: `TemporalSlot` (`t`) + deterministic SHA-256 packet anchor
 * - Layer 3: adaptive Stage 2 GF(2^41) Reed-Solomon parity derived from `(T, P, v)`
 */
export function encodeAdaptiveChannelFrame<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  slotInput: TemporalSlot,
  conditionInput?: Partial<ChannelCondition>,
  options?: {
    readonly hilbertCoordinate?: HilbertCoordinateInput;
    readonly minParity?: number;
    readonly maxParity?: number;
  },
): AdaptiveChannelPacket<L> {
  assertLaneFrame(frame, frame.laneId);
  const slot = validateTemporalSlot(slotInput);
  const condition = normalizeChannelCondition(conditionInput);
  const policy = recommendAdaptiveResilience(condition, {
    minParity: options?.minParity,
    maxParity: options?.maxParity,
  });

  const protectedRs: ReedSolomonProtectedFrame<L> = encodeReedSolomonFrame(frame, policy.paritySymbols);
  const hilbertTuple = options?.hilbertCoordinate
    ? packHilbertTuple(options.hilbertCoordinate)
    : undefined;
  const packetAnchor = computePacketAnchor(frame, slot, policy.mode, policy.paritySymbols);

  return Object.freeze({
    profile: SPECTRAL_CHANNEL_PROFILE,
    laneId: frame.laneId,
    dataLength: protectedRs.dataLength,
    parityCount: protectedRs.parityCount,
    mode: policy.mode,
    slot,
    condition,
    protectedWavelengths: Object.freeze(Array.from(protectedRs.frame.wavelengths)),
    ...(hilbertTuple ? { hilbertTuple } : {}),
    packetAnchor,
  });
}

/**
 * Verifies temporal freshness/replay (Layer 2), runs Stage 2 Reed-Solomon
 * recovery, and validates the deterministic SHA-256 packet anchor so any
 * tampering or excess corruption fails closed.
 */
export function decodeAdaptiveChannelFrame<L extends HubActiveLaneId>(
  packet: AdaptiveChannelPacket<L>,
  nowMs: number,
  options?: {
    readonly guard?: TemporalWindowGuard;
    readonly maxFutureSkewMs?: number;
  },
): DecodedAdaptiveChannelPacket<L> {
  if (!packet || packet.profile !== SPECTRAL_CHANNEL_PROFILE) {
    throw new SpectralChannelError("ANCHOR_MISMATCH", `Expected ${SPECTRAL_CHANNEL_PROFILE} packet.`);
  }
  if (!isActiveHubLaneId(packet.laneId)) {
    throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", `Lane ${String(packet.laneId)} is reserved.`);
  }

  const condition = normalizeChannelCondition(packet.condition);
  const slot = options?.guard
    ? options.guard.admit(packet.laneId, packet.slot, nowMs)
    : new TemporalWindowGuard({ maxFutureSkewMs: options?.maxFutureSkewMs }).admit(
        packet.laneId,
        packet.slot,
        nowMs,
      );

  const recovery = decodeReedSolomonFrame({
    laneId: packet.laneId,
    dataLength: packet.dataLength,
    parityCount: packet.parityCount,
    wavelengths: packet.protectedWavelengths,
  });

  const expectedAnchor = computePacketAnchor(recovery.frame, slot, packet.mode, packet.parityCount);
  if (expectedAnchor !== packet.packetAnchor) {
    throw new SpectralChannelError(
      "ANCHOR_MISMATCH",
      "Decoded frame anchor does not match packetAnchor; packet was altered or misframed.",
    );
  }

  return Object.freeze({
    profile: SPECTRAL_CHANNEL_PROFILE,
    laneId: packet.laneId,
    frame: recovery.frame,
    recovery,
    slot,
    condition,
    mode: packet.mode,
    packetAnchor: expectedAnchor,
  });
}
