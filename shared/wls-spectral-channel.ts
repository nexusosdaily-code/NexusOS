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
import {
  ANTI_HERD_SPACING_PROFILE,
  COHERENCE_BOUND_PROFILE,
  COHERENCE_T2_T1_MAX_RATIO,
  PATH_PHASE_CONSTANTS,
  STORM_BREAKER_DEFAULT_AMPLIFICATION_CEILING,
  STORM_BREAKER_DEFAULT_COOLDOWN_MS,
  STORM_BREAKER_DEFAULT_COUPLING_GAIN,
  STORM_BREAKER_DEFAULT_WINDOW_MS,
  STORM_BREAKER_PROFILE,
  RetryStormCircuitBreaker,
  assertFreshPeerTelemetry,
  checkPeerTelemetryCoherence,
  computeRepulsiveRetryDelayMs,
  computeRetryStormAmplification,
  scheduleAntiHerdReconnectBatch,
  type ChannelHopKind,
  type CoherenceRejectionReason,
  type PathHistoryPhase,
  type PathHistoryPhaseInput,
  type PeerTelemetryCoherenceWindow,
  type PeerTelemetryFreshnessResult,
  type RepulsiveRetryDelayInput,
  type RepulsiveRetryDelayResult,
  type RetryStormBreakerOptions,
  type RetryStormBreakerState,
  type RetryStormDecision,
  type RetryStormSnapshot,
} from "./p2p-adaptive-telemetry-core";
import {
  QUARANTINE_DEFAULT_CAPACITY,
  QUARANTINE_LANE_IDS,
  QUARANTINE_LANE_MAX,
  QUARANTINE_LANE_MIN,
  QUARANTINE_LANE_PROFILE,
  QuarantineBandRouter,
  isQuarantineLaneId,
  selectQuarantineLane,
  type QuarantineEntryInput,
  type QuarantineLaneId,
  type QuarantineReason,
  type QuarantineRecord,
} from "./wls-spectral-lane-typecheck";

export {
  ANTI_HERD_SPACING_PROFILE,
  COHERENCE_BOUND_PROFILE,
  COHERENCE_T2_T1_MAX_RATIO,
  PATH_PHASE_CONSTANTS,
  QUARANTINE_DEFAULT_CAPACITY,
  QUARANTINE_LANE_IDS,
  QUARANTINE_LANE_MAX,
  QUARANTINE_LANE_MIN,
  QUARANTINE_LANE_PROFILE,
  QuarantineBandRouter,
  STORM_BREAKER_DEFAULT_AMPLIFICATION_CEILING,
  STORM_BREAKER_DEFAULT_COOLDOWN_MS,
  STORM_BREAKER_DEFAULT_COUPLING_GAIN,
  STORM_BREAKER_DEFAULT_WINDOW_MS,
  STORM_BREAKER_PROFILE,
  RetryStormCircuitBreaker,
  assertFreshPeerTelemetry,
  checkPeerTelemetryCoherence,
  computeRepulsiveRetryDelayMs,
  computeRetryStormAmplification,
  isQuarantineLaneId,
  scheduleAntiHerdReconnectBatch,
  selectQuarantineLane,
  type ChannelHopKind,
  type CoherenceRejectionReason,
  type PathHistoryPhase,
  type PathHistoryPhaseInput,
  type PeerTelemetryCoherenceWindow,
  type PeerTelemetryFreshnessResult,
  type QuarantineEntryInput,
  type QuarantineLaneId,
  type QuarantineReason,
  type QuarantineRecord,
  type RepulsiveRetryDelayInput,
  type RepulsiveRetryDelayResult,
  type RetryStormBreakerOptions,
  type RetryStormBreakerState,
  type RetryStormDecision,
  type RetryStormSnapshot,
};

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
  | "DRIFT_OUT_OF_RANGE"
  | "COHERENCE_BOUND_VIOLATION"
  | "TELEMETRY_STALE"
  | "BUFFER_BUDGET_EXCEEDED"
  | "QUEUE_CONSERVATION_VIOLATION"
  | "RETRY_STORM_OPEN";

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
  /** Optional deterministic hop/retry path-history freshness metadata (Claim #14; never mutates 51-bit payload). */
  readonly pathPhase?: Readonly<PathHistoryPhase>;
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
  /** Verified deterministic hop/retry path-history freshness metadata when carried by the packet. */
  readonly pathPhase?: Readonly<PathHistoryPhase>;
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

  /** Validates freshness, optional `T2 <= 2*T1` session coherence, and uniqueness; records `(laneId, sequence)` on acceptance. */
  admit(
    laneId: HubActiveLaneId,
    slotInput: TemporalSlot,
    nowMs: number,
    options?: {
      readonly sessionCoherence?: {
        readonly sessionStartedAtMs: number;
        readonly sessionTtlMs: number;
        readonly maxRatio?: number;
        readonly enforceSessionExpiry?: boolean;
      };
    },
  ): Readonly<TemporalSlot> {
    if (!isActiveHubLaneId(laneId)) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", `Lane ${String(laneId)} is reserved and fail-closed.`);
    }
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", "nowMs must be a non-negative finite number.");
    }
    const slot = validateTemporalSlot(slotInput);
    if (options?.sessionCoherence) {
      assertSessionCoherenceBound(
        {
          sessionStartedAtMs: options.sessionCoherence.sessionStartedAtMs,
          sessionTtlMs: options.sessionCoherence.sessionTtlMs,
          telemetryTtlMs: slot.ttlMs,
          maxRatio: options.sessionCoherence.maxRatio,
        },
        slot.emittedAtMs,
        nowMs,
        {
          maxFutureSkewMs: this.maxFutureSkewMs,
          enforceSessionExpiry: options.sessionCoherence.enforceSessionExpiry,
        },
      );
    }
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
 * Validates and constructs deterministic hop/retry path-history phase metadata (Claim #14).
 * Computes `γ = min(π/2, directHops·π/32 + turnRelayHops·π/8 + retryCount·π/6)` and
 * route freshness weight `cos(γ) ∈ [0, 1]`. Strictly classical hop metadata — never
 * mutates 51-bit payloads and makes no claim of quantum geometric Berry phase.
 */
export function createPathHistoryPhase(input?: PathHistoryPhaseInput): Readonly<PathHistoryPhase> {
  const directHops = input?.directHops ?? 0;
  const turnRelayHops = input?.turnRelayHops ?? 0;
  const retryCount = input?.retryCount ?? 0;
  if (!Number.isSafeInteger(directHops) || directHops < 0) {
    throw new SpectralChannelError("INVALID_CHANNEL_CONDITION", "directHops must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(turnRelayHops) || turnRelayHops < 0) {
    throw new SpectralChannelError("INVALID_CHANNEL_CONDITION", "turnRelayHops must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(retryCount) || retryCount < 0) {
    throw new SpectralChannelError("INVALID_CHANNEL_CONDITION", "retryCount must be a non-negative safe integer.");
  }
  const rawAngle =
    directHops * PATH_PHASE_CONSTANTS.directHopRad +
    turnRelayHops * PATH_PHASE_CONSTANTS.turnRelayHopRad +
    retryCount * PATH_PHASE_CONSTANTS.retryHopRad;
  const phaseAngleRad = Number(Math.min(PATH_PHASE_CONSTANTS.maxPhaseRad, rawAngle).toFixed(6));
  const freshnessWeight = Number(Math.max(0, Math.cos(phaseAngleRad)).toFixed(6));
  return Object.freeze({
    directHops,
    turnRelayHops,
    retryCount,
    phaseAngleRad,
    freshnessWeight,
  });
}

/** Pure immutable hop/retry transition for channel path-history phase metadata (Claim #14). */
export function recordPathHop(
  current: PathHistoryPhase | undefined,
  hop: ChannelHopKind,
): Readonly<PathHistoryPhase> {
  if (hop !== "direct" && hop !== "turn_relay" && hop !== "retry") {
    throw new SpectralChannelError("INVALID_CHANNEL_CONDITION", `Unsupported channel hop kind: ${String(hop)}.`);
  }
  const base = current ? validatePathHistoryPhase(current) : createPathHistoryPhase();
  return createPathHistoryPhase({
    directHops: base.directHops + (hop === "direct" ? 1 : 0),
    turnRelayHops: base.turnRelayHops + (hop === "turn_relay" ? 1 : 0),
    retryCount: base.retryCount + (hop === "retry" ? 1 : 0),
  });
}

/** Validates a carried `PathHistoryPhase` record, failing closed if angle or freshness weight was altered. */
export function validatePathHistoryPhase(phase: PathHistoryPhase): Readonly<PathHistoryPhase> {
  if (!phase || typeof phase !== "object") {
    throw new SpectralChannelError("INVALID_CHANNEL_CONDITION", "pathPhase must be an object.");
  }
  const expected = createPathHistoryPhase({
    directHops: phase.directHops,
    turnRelayHops: phase.turnRelayHops,
    retryCount: phase.retryCount,
  });
  if (
    typeof phase.phaseAngleRad !== "number" ||
    !Number.isFinite(phase.phaseAngleRad) ||
    Math.abs(phase.phaseAngleRad - expected.phaseAngleRad) > 1e-6 ||
    typeof phase.freshnessWeight !== "number" ||
    !Number.isFinite(phase.freshnessWeight) ||
    Math.abs(phase.freshnessWeight - expected.freshnessWeight) > 1e-6
  ) {
    throw new SpectralChannelError(
      "INVALID_CHANNEL_CONDITION",
      "pathPhase phaseAngleRad or freshnessWeight does not match hop/retry counts.",
    );
  }
  return expected;
}

/**
 * Advances hop/retry path-history phase metadata on an `AdaptiveChannelPacket`
 * without mutating any 51-bit wavelength in `protectedWavelengths` or `packetAnchor`.
 */
export function advanceAdaptivePacketPathPhase<L extends HubActiveLaneId>(
  packet: AdaptiveChannelPacket<L>,
  hop: ChannelHopKind,
): AdaptiveChannelPacket<L> {
  const nextPhase = recordPathHop(packet.pathPhase, hop);
  return Object.freeze({
    ...packet,
    pathPhase: nextPhase,
  });
}

/**
 * End-to-end cohesive encoder combining:
 * - Layer 1: typed zero-copy `LaneFrame<L>` + optional canonical `HilbertTuple`
 * - Layer 2: `TemporalSlot` (`t`) + deterministic SHA-256 packet anchor
 * - Layer 3: adaptive Stage 2 GF(2^41) Reed-Solomon parity derived from `(T, P, v)`
 *            + optional deterministic hop/retry path-history phase metadata (Claim #14)
 */
export function encodeAdaptiveChannelFrame<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  slotInput: TemporalSlot,
  conditionInput?: Partial<ChannelCondition>,
  options?: {
    readonly hilbertCoordinate?: HilbertCoordinateInput;
    readonly pathPhase?: PathHistoryPhaseInput;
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
  const pathPhase = options?.pathPhase ? createPathHistoryPhase(options.pathPhase) : undefined;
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
    ...(pathPhase ? { pathPhase } : {}),
    packetAnchor,
  });
}

function computeRejectedPacketDigest(packet: unknown): string {
  try {
    const raw =
      packet && typeof packet === "object"
        ? JSON.stringify({
            profile: (packet as Record<string, unknown>).profile ?? null,
            laneId: (packet as Record<string, unknown>).laneId ?? null,
            dataLength: (packet as Record<string, unknown>).dataLength ?? null,
            parityCount: (packet as Record<string, unknown>).parityCount ?? null,
            packetAnchor: (packet as Record<string, unknown>).packetAnchor ?? null,
            slot: (packet as Record<string, unknown>).slot ?? null,
          })
        : String(packet);
    return toHex(sha256(UTF8.encode(raw)));
  } catch {
    return toHex(sha256(UTF8.encode("UNSERIALIZABLE_PACKET")));
  }
}

function classifyDecodeErrorToQuarantineReason(err: unknown): QuarantineReason {
  if (err instanceof SpectralChannelError) {
    switch (err.code) {
      case "TEMPORAL_REPLAY":
        return "replay_suspect";
      case "COHERENCE_BOUND_VIOLATION":
      case "TELEMETRY_STALE":
      case "TEMPORAL_EXPIRED":
      case "TEMPORAL_FUTURE_SKEW":
        return "stale_coherence";
      case "ANCHOR_MISMATCH":
        return "anchor_mismatch";
      case "BUFFER_BUDGET_EXCEEDED":
        return "budget_overflow";
      case "RETRY_STORM_OPEN":
        return "storm_throttled";
      default:
        return "malformed_frame";
    }
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  if (msg.includes("lane")) return "cross_lane_violation";
  if (msg.includes("reed-solomon") || msg.includes("hamming") || msg.includes("uncorrectable")) {
    return "uncorrectable_fec";
  }
  return "malformed_frame";
}

/**
 * Verifies temporal freshness/replay (Layer 2), optional `T2 <= 2*T1` session
 * coherence (#26), runs Stage 2 Reed-Solomon recovery, validates optional
 * path-history phase metadata (#14), and validates the deterministic SHA-256
 * packet anchor so any tampering or excess corruption fails closed.
 *
 * When a `QuarantineBandRouter` is provided (#30), rejected frames are recorded
 * into the corresponding reserved quarantine lane (`6..14`) for audit before
 * re-throwing fail-closed — never silently dropped or mixed into active lanes.
 */
export function decodeAdaptiveChannelFrame<L extends HubActiveLaneId>(
  packet: AdaptiveChannelPacket<L>,
  nowMs: number,
  options?: {
    readonly guard?: TemporalWindowGuard;
    readonly maxFutureSkewMs?: number;
    readonly sessionCoherence?: {
      readonly sessionStartedAtMs: number;
      readonly sessionTtlMs: number;
      readonly maxRatio?: number;
      readonly enforceSessionExpiry?: boolean;
    };
    readonly quarantine?: QuarantineBandRouter;
  },
): DecodedAdaptiveChannelPacket<L> {
  const safeCapturedAtMs = typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs >= 0 ? nowMs : 0;
  try {
    if (!packet || packet.profile !== SPECTRAL_CHANNEL_PROFILE) {
      throw new SpectralChannelError("ANCHOR_MISMATCH", `Expected ${SPECTRAL_CHANNEL_PROFILE} packet.`);
    }
    if (!isActiveHubLaneId(packet.laneId)) {
      throw new SpectralChannelError("INVALID_TEMPORAL_SLOT", `Lane ${String(packet.laneId)} is reserved.`);
    }

    const condition = normalizeChannelCondition(packet.condition);
    const pathPhase = packet.pathPhase !== undefined ? validatePathHistoryPhase(packet.pathPhase) : undefined;
    const admitOpts = options?.sessionCoherence ? { sessionCoherence: options.sessionCoherence } : undefined;
    const slot = options?.guard
      ? options.guard.admit(packet.laneId, packet.slot, nowMs, admitOpts)
      : new TemporalWindowGuard({ maxFutureSkewMs: options?.maxFutureSkewMs }).admit(
          packet.laneId,
          packet.slot,
          nowMs,
          admitOpts,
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
      ...(pathPhase ? { pathPhase } : {}),
      packetAnchor: expectedAnchor,
    });
  } catch (err) {
    if (options?.quarantine) {
      const sourceLaneId =
        packet && typeof packet === "object" && typeof packet.laneId === "number" ? packet.laneId : null;
      options.quarantine.quarantine({
        sourceLaneId,
        reason: classifyDecodeErrorToQuarantineReason(err),
        detail: err instanceof Error ? err.message : String(err),
        capturedAtMs: safeCapturedAtMs,
        payloadDigestHex: computeRejectedPacketDigest(packet),
      });
    }
    throw err;
  }
}

// ── Phase 5: Session Coherence Bound (#26) ───────────────────────────────
// Deterministic software staleness/TTL invariant (`T2 <= 2*T1`).
// Not physical Bloch spin relaxation.

export interface SessionCoherenceWindow {
  readonly sessionStartedAtMs: number;
  /** Session lifetime T1 in ms (1..TEMPORAL_MAX_TTL_MS). */
  readonly sessionTtlMs: number;
  /** Telemetry or route coherence TTL T2 in ms (1..TEMPORAL_MAX_TTL_MS). */
  readonly telemetryTtlMs: number;
  /** Optional tightened ratio cap in (0, 2]; defaults to 2 (T2 <= 2*T1). */
  readonly maxRatio?: number;
}

export interface CoherenceValidationResult {
  readonly profile: typeof COHERENCE_BOUND_PROFILE;
  readonly valid: boolean;
  readonly reason?: CoherenceRejectionReason;
  readonly sessionExpiresAtMs: number;
  readonly telemetryExpiresAtMs: number;
  readonly effectiveExpiresAtMs: number;
  readonly remainingMs: number;
  readonly coherenceRatio: number;
}

/**
 * Validates that a telemetry sample or route record emitted at `sampleEmittedAtMs`
 * satisfies the `T2 <= 2*T1` session coherence bound (Claim #26) at `nowMs`.
 */
export function validateSessionCoherenceBound(
  window: SessionCoherenceWindow,
  sampleEmittedAtMs: number,
  nowMs: number,
  options?: {
    readonly maxFutureSkewMs?: number;
    readonly enforceSessionExpiry?: boolean;
  },
): CoherenceValidationResult {
  const checked = checkPeerTelemetryCoherence({ sampledAtMs: sampleEmittedAtMs }, window, nowMs, options);
  return Object.freeze({
    profile: checked.profile,
    valid: checked.fresh,
    ...(checked.reason ? { reason: checked.reason } : {}),
    sessionExpiresAtMs: checked.sessionExpiresAtMs,
    telemetryExpiresAtMs: checked.telemetryExpiresAtMs,
    effectiveExpiresAtMs: checked.effectiveExpiresAtMs,
    remainingMs: checked.remainingMs,
    coherenceRatio: checked.coherenceRatio,
  });
}

/** Fail-closed assertion enforcing the `T2 <= 2*T1` session coherence bound (Claim #26). */
export function assertSessionCoherenceBound(
  window: SessionCoherenceWindow,
  sampleEmittedAtMs: number,
  nowMs: number,
  options?: {
    readonly maxFutureSkewMs?: number;
    readonly enforceSessionExpiry?: boolean;
  },
): CoherenceValidationResult {
  const result = validateSessionCoherenceBound(window, sampleEmittedAtMs, nowMs, options);
  if (!result.valid) {
    if (result.reason === "T2_EXCEEDS_2T1") {
      throw new SpectralChannelError(
        "COHERENCE_BOUND_VIOLATION",
        `Telemetry TTL (${window.telemetryTtlMs} ms) violates session coherence bound T2 <= ${(window.maxRatio ?? COHERENCE_T2_T1_MAX_RATIO)}*T1 (sessionTtlMs=${window.sessionTtlMs} ms).`,
      );
    }
    if (result.reason === "FUTURE_SKEW") {
      throw new SpectralChannelError(
        "TEMPORAL_FUTURE_SKEW",
        "Telemetry sample timestamp exceeds allowed future skew tolerance.",
      );
    }
    if (result.reason === "INVALID_WINDOW") {
      throw new SpectralChannelError(
        "INVALID_TEMPORAL_SLOT",
        "Invalid session coherence window or timestamp.",
      );
    }
    throw new SpectralChannelError(
      "TELEMETRY_STALE",
      `Telemetry/route rejected as stale (${result.reason ?? "EXPIRED"}) at nowMs=${nowMs}.`,
    );
  }
  return result;
}

// ── Phase 5: Comb-Indexed Multi-Lane Buffer Budget (#27) ─────────────────
// Deterministic memory budgeting: M = floor(ramBudgetBytes / sliceSizeBytes).
// Prevents concurrent messaging, P2P file, and livestream buffers from starving
// each other. Deterministic software ring/comb math — not optical crystal memory.

export const COMB_BUFFER_BUDGET_PROFILE = "WLS_COMB_BUFFER_BUDGET/1" as const;
export const COMB_DEFAULT_SLICE_BYTES = 16 * 1024;

export interface CombLaneUsage {
  readonly laneId: number;
  readonly slices: number;
  readonly bytes: number;
  readonly capSlices: number;
  readonly items: number;
}

export interface CombAllocationResult {
  readonly ok: boolean;
  readonly combIndex?: number;
  readonly slicesUsed?: number;
  readonly reason?:
    | "INVALID_LANE"
    | "INVALID_SIZE"
    | "DUPLICATE_ID"
    | "LANE_CAP_EXCEEDED"
    | "GLOBAL_BUDGET_EXCEEDED";
}

export interface CombBufferSnapshot {
  readonly profile: typeof COMB_BUFFER_BUDGET_PROFILE;
  readonly ramBudgetBytes: number;
  readonly sliceSizeBytes: number;
  readonly capacitySlices: number;
  readonly usedSlices: number;
  readonly availableSlices: number;
  readonly usedBytes: number;
  readonly lanes: Readonly<Record<number, CombLaneUsage>>;
}

/** Computes exact deterministic comb capacity `M = Math.floor(ramBudgetBytes / sliceSizeBytes)` (Claim #27). */
export function computeCombBufferCapacity(ramBudgetBytes: number, sliceSizeBytes: number): number {
  if (!Number.isSafeInteger(ramBudgetBytes) || ramBudgetBytes < 1) {
    throw new SpectralChannelError(
      "BUFFER_BUDGET_EXCEEDED",
      "ramBudgetBytes must be a positive safe integer.",
    );
  }
  if (!Number.isSafeInteger(sliceSizeBytes) || sliceSizeBytes < 1) {
    throw new SpectralChannelError(
      "BUFFER_BUDGET_EXCEEDED",
      "sliceSizeBytes must be a positive safe integer.",
    );
  }
  const m = Math.floor(ramBudgetBytes / sliceSizeBytes);
  if (m < 1) {
    throw new SpectralChannelError(
      "BUFFER_BUDGET_EXCEEDED",
      `RAM budget (${ramBudgetBytes} B) is smaller than one slice (${sliceSizeBytes} B); M = 0.`,
    );
  }
  return m;
}

interface CombSlotEntry {
  readonly laneId: number;
  readonly itemId: string;
  readonly byteLength: number;
  readonly combIndices: readonly number[];
}

/**
 * Deterministic comb-indexed multi-lane memory budget controller (Claim #27).
 * Guarantees:
 *   1. `sum(lane.slices) === usedSlices <= M = Math.floor(ramBudgetBytes / sliceSizeBytes)`
 *   2. Per-lane caps prevent messaging (Lane 1), P2P files (Lane 2), and livestream (Lane 3)
 *      from starving one another.
 */
export class CombLaneBufferBudget {
  readonly ramBudgetBytes: number;
  readonly sliceSizeBytes: number;
  readonly capacitySlices: number;
  private readonly defaultLaneCapSlices: number;
  private readonly laneCaps = new Map<number, number>();
  private readonly combOccupied: Uint8Array;
  private readonly entries = new Map<string, CombSlotEntry>();
  private readonly laneSliceCounts = new Map<number, number>();
  private readonly laneByteCounts = new Map<number, number>();
  private readonly laneItemCounts = new Map<number, number>();
  private totalUsedSlices = 0;
  private totalUsedBytes = 0;
  private combCursor = 0;

  constructor(options: {
    readonly ramBudgetBytes: number;
    readonly sliceSizeBytes?: number;
    readonly defaultLaneCapSlices?: number;
    readonly laneMaxSlices?: Readonly<Partial<Record<number, number>>>;
  }) {
    const sliceSizeBytes = options.sliceSizeBytes ?? COMB_DEFAULT_SLICE_BYTES;
    const capacitySlices = computeCombBufferCapacity(options.ramBudgetBytes, sliceSizeBytes);
    const defaultCap = options.defaultLaneCapSlices ?? capacitySlices;
    if (!Number.isSafeInteger(defaultCap) || defaultCap < 1 || defaultCap > capacitySlices) {
      throw new SpectralChannelError(
        "BUFFER_BUDGET_EXCEEDED",
        `defaultLaneCapSlices (${String(defaultCap)}) must be an integer in 1..${capacitySlices}.`,
      );
    }

    this.ramBudgetBytes = options.ramBudgetBytes;
    this.sliceSizeBytes = sliceSizeBytes;
    this.capacitySlices = capacitySlices;
    this.defaultLaneCapSlices = defaultCap;
    this.combOccupied = new Uint8Array(capacitySlices);

    if (options.laneMaxSlices) {
      for (const [k, cap] of Object.entries(options.laneMaxSlices)) {
        const laneId = Number(k);
        if (!Number.isInteger(laneId) || laneId < 0 || laneId > 15) {
          throw new SpectralChannelError("BUFFER_BUDGET_EXCEEDED", `Invalid laneId in laneMaxSlices: ${k}.`);
        }
        if (typeof cap !== "number" || !Number.isSafeInteger(cap) || cap < 1 || cap > capacitySlices) {
          throw new SpectralChannelError(
            "BUFFER_BUDGET_EXCEEDED",
            `laneMaxSlices[${laneId}] (${String(cap)}) must be an integer in 1..${capacitySlices}.`,
          );
        }
        this.laneCaps.set(laneId, cap);
      }
    }
  }

  get usedSlices(): number {
    return this.totalUsedSlices;
  }

  get availableSlices(): number {
    return this.capacitySlices - this.totalUsedSlices;
  }

  get usedBytes(): number {
    return this.totalUsedBytes;
  }

  laneCapSlices(laneId: number): number {
    return this.laneCaps.get(laneId) ?? this.defaultLaneCapSlices;
  }

  laneUsage(laneId: number): Readonly<CombLaneUsage> {
    return Object.freeze({
      laneId,
      slices: this.laneSliceCounts.get(laneId) ?? 0,
      bytes: this.laneByteCounts.get(laneId) ?? 0,
      capSlices: this.laneCapSlices(laneId),
      items: this.laneItemCounts.get(laneId) ?? 0,
    });
  }

  tryAllocate(laneId: number, itemId: string, byteLength: number): Readonly<CombAllocationResult> {
    if (!Number.isInteger(laneId) || laneId < 0 || laneId > 15) {
      return Object.freeze({ ok: false, reason: "INVALID_LANE" });
    }
    if (typeof itemId !== "string" || itemId.length === 0) {
      return Object.freeze({ ok: false, reason: "INVALID_SIZE" });
    }
    if (!Number.isSafeInteger(byteLength) || byteLength < 1) {
      return Object.freeze({ ok: false, reason: "INVALID_SIZE" });
    }
    const key = `${laneId}:${itemId}`;
    if (this.entries.has(key)) {
      return Object.freeze({ ok: false, reason: "DUPLICATE_ID" });
    }

    const slicesNeeded = Math.ceil(byteLength / this.sliceSizeBytes);
    const currentLaneSlices = this.laneSliceCounts.get(laneId) ?? 0;
    const cap = this.laneCapSlices(laneId);
    if (currentLaneSlices + slicesNeeded > cap) {
      return Object.freeze({ ok: false, reason: "LANE_CAP_EXCEEDED" });
    }
    if (this.totalUsedSlices + slicesNeeded > this.capacitySlices) {
      return Object.freeze({ ok: false, reason: "GLOBAL_BUDGET_EXCEEDED" });
    }

    // Deterministically claim `slicesNeeded` free comb indices starting from `combCursor`.
    const claimed: number[] = [];
    for (let step = 0; step < this.capacitySlices && claimed.length < slicesNeeded; step++) {
      const idx = (this.combCursor + step) % this.capacitySlices;
      if (this.combOccupied[idx] === 0) {
        claimed.push(idx);
      }
    }
    if (claimed.length < slicesNeeded) {
      return Object.freeze({ ok: false, reason: "GLOBAL_BUDGET_EXCEEDED" });
    }
    for (const idx of claimed) {
      this.combOccupied[idx] = 1;
    }
    this.combCursor = (claimed[claimed.length - 1] + 1) % this.capacitySlices;

    this.entries.set(key, {
      laneId,
      itemId,
      byteLength,
      combIndices: Object.freeze(claimed),
    });
    this.laneSliceCounts.set(laneId, currentLaneSlices + slicesNeeded);
    this.laneByteCounts.set(laneId, (this.laneByteCounts.get(laneId) ?? 0) + byteLength);
    this.laneItemCounts.set(laneId, (this.laneItemCounts.get(laneId) ?? 0) + 1);
    this.totalUsedSlices += slicesNeeded;
    this.totalUsedBytes += byteLength;

    return Object.freeze({
      ok: true,
      combIndex: claimed[0],
      slicesUsed: slicesNeeded,
    });
  }

  /** Fail-closed allocation that throws `SpectralChannelError("BUFFER_BUDGET_EXCEEDED")` on overflow. */
  allocate(laneId: number, itemId: string, byteLength: number): Readonly<{ combIndex: number; slicesUsed: number }> {
    const res = this.tryAllocate(laneId, itemId, byteLength);
    if (!res.ok || res.combIndex === undefined || res.slicesUsed === undefined) {
      throw new SpectralChannelError(
        "BUFFER_BUDGET_EXCEEDED",
        `Comb buffer allocation denied on lane ${laneId} for "${itemId}" (${byteLength} B): ${res.reason ?? "EXCEEDED"}.`,
      );
    }
    return Object.freeze({ combIndex: res.combIndex, slicesUsed: res.slicesUsed });
  }

  release(laneId: number, itemId: string): boolean {
    const key = `${laneId}:${itemId}`;
    const entry = this.entries.get(key);
    if (!entry) return false;

    for (const idx of entry.combIndices) {
      this.combOccupied[idx] = 0;
    }
    const slicesFreed = entry.combIndices.length;
    this.entries.delete(key);
    this.laneSliceCounts.set(laneId, Math.max(0, (this.laneSliceCounts.get(laneId) ?? 0) - slicesFreed));
    this.laneByteCounts.set(laneId, Math.max(0, (this.laneByteCounts.get(laneId) ?? 0) - entry.byteLength));
    this.laneItemCounts.set(laneId, Math.max(0, (this.laneItemCounts.get(laneId) ?? 0) - 1));
    this.totalUsedSlices = Math.max(0, this.totalUsedSlices - slicesFreed);
    this.totalUsedBytes = Math.max(0, this.totalUsedBytes - entry.byteLength);
    return true;
  }

  snapshot(): Readonly<CombBufferSnapshot> {
    const lanes: Record<number, CombLaneUsage> = {};
    const activeLaneIds = new Set<number>([
      ...this.laneCaps.keys(),
      ...this.laneSliceCounts.keys(),
    ]);
    for (const laneId of Array.from(activeLaneIds).sort((a, b) => a - b)) {
      lanes[laneId] = this.laneUsage(laneId);
    }
    return Object.freeze({
      profile: COMB_BUFFER_BUDGET_PROFILE,
      ramBudgetBytes: this.ramBudgetBytes,
      sliceSizeBytes: this.sliceSizeBytes,
      capacitySlices: this.capacitySlices,
      usedSlices: this.totalUsedSlices,
      availableSlices: this.availableSlices,
      usedBytes: this.totalUsedBytes,
      lanes: Object.freeze(lanes),
    });
  }
}

// ── Phase 5: Canonical Queue Conservation Accounting (#32) ───────────────
// Strict `created - consumed === inFlight` accounting on every active Ψ lane
// queue to prevent leaks, phantom consumes, and double-consumes.
// Classical queue conservation algebra — not quantum second quantization.

export const QUEUE_CONSERVATION_PROFILE = "WLS_QUEUE_CONSERVATION/1" as const;

export interface QueueConservationSnapshot {
  readonly profile: typeof QUEUE_CONSERVATION_PROFILE;
  readonly laneId: HubActiveLaneId;
  readonly created: number;
  readonly consumed: number;
  readonly inFlight: number;
  readonly conserved: boolean;
  readonly maxInFlight: number;
}

export interface QueueConservationCheckResult {
  readonly profile: typeof QUEUE_CONSERVATION_PROFILE;
  readonly valid: boolean;
  readonly deficit: number;
  readonly reason?: "INVALID_COUNTS" | "UNDERFLOW" | "CONSERVATION_MISMATCH";
}

/** Pure invariant checker for `created - consumed === inFlight` (Claim #32). */
export function verifyQueueConservation(counts: {
  readonly created: number;
  readonly consumed: number;
  readonly inFlight: number;
}): Readonly<QueueConservationCheckResult> {
  const { created, consumed, inFlight } = counts ?? ({} as never);
  if (
    !Number.isSafeInteger(created) ||
    created < 0 ||
    !Number.isSafeInteger(consumed) ||
    consumed < 0 ||
    !Number.isSafeInteger(inFlight) ||
    inFlight < 0
  ) {
    return Object.freeze({
      profile: QUEUE_CONSERVATION_PROFILE,
      valid: false,
      deficit: Number.NaN,
      reason: "INVALID_COUNTS",
    });
  }
  if (consumed > created) {
    return Object.freeze({
      profile: QUEUE_CONSERVATION_PROFILE,
      valid: false,
      deficit: created - consumed - inFlight,
      reason: "UNDERFLOW",
    });
  }
  const deficit = created - consumed - inFlight;
  if (deficit !== 0) {
    return Object.freeze({
      profile: QUEUE_CONSERVATION_PROFILE,
      valid: false,
      deficit,
      reason: "CONSERVATION_MISMATCH",
    });
  }
  return Object.freeze({
    profile: QUEUE_CONSERVATION_PROFILE,
    valid: true,
    deficit: 0,
  });
}

/**
 * Conserved lane queue enforcing strict `created - consumed === inFlight`
 * accounting (Claim #32), optional fail-closed storm-breaker integration (#37),
 * and duplicate/double-consume rejection on an active Ψ lane.
 */
export class ConservedLaneQueue<T> {
  readonly laneId: HubActiveLaneId;
  readonly maxInFlight: number;
  private readonly stormBreaker?: RetryStormCircuitBreaker;
  private readonly inFlightItems = new Map<string, T>();
  private readonly settledIds = new Set<string>();
  private readonly maxSettledHistory: number;
  private createdCount = 0;
  private consumedCount = 0;

  constructor(
    laneId: HubActiveLaneId,
    options?: {
      readonly maxInFlight?: number;
      readonly maxSettledHistory?: number;
      readonly stormBreaker?: RetryStormCircuitBreaker;
    },
  ) {
    if (!isActiveHubLaneId(laneId)) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        `Lane ${String(laneId)} is reserved and cannot host an active conserved queue.`,
      );
    }
    const maxInFlight = options?.maxInFlight ?? 1_024;
    const maxSettledHistory = options?.maxSettledHistory ?? 4_096;
    if (!Number.isSafeInteger(maxInFlight) || maxInFlight < 1) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        "maxInFlight must be a positive safe integer.",
      );
    }
    if (!Number.isSafeInteger(maxSettledHistory) || maxSettledHistory < 1) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        "maxSettledHistory must be a positive safe integer.",
      );
    }
    this.laneId = laneId;
    this.maxInFlight = maxInFlight;
    this.maxSettledHistory = maxSettledHistory;
    this.stormBreaker = options?.stormBreaker;
  }

  get created(): number {
    return this.createdCount;
  }

  get consumed(): number {
    return this.consumedCount;
  }

  get inFlight(): number {
    return this.inFlightItems.size;
  }

  hasInFlight(id: string): boolean {
    return this.inFlightItems.has(id);
  }

  /**
   * Enqueues one item into the lane queue (`created += 1`, `inFlight += 1`).
   * Rejects duplicate IDs, already-settled IDs, queue overflow, and open
   * retry-storm circuit breakers fail-closed.
   */
  create(
    id: string,
    payload: T,
    options?: { readonly nowMs?: number; readonly isRetry?: boolean; readonly burstDepth?: number },
  ): Readonly<QueueConservationSnapshot> {
    if (typeof id !== "string" || id.length === 0) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        "Queue item id must be a non-empty string.",
      );
    }
    if (this.stormBreaker) {
      const nowMs = options?.nowMs ?? Date.now();
      const decision = this.stormBreaker.recordAttempt({
        nowMs,
        isRetry: Boolean(options?.isRetry),
        burstDepth: options?.burstDepth,
      });
      if (!decision.allowed) {
        throw new SpectralChannelError(
          "RETRY_STORM_OPEN",
          `Lane ${this.laneId} queue blocked by retry-storm circuit breaker (${decision.reason ?? "CIRCUIT_OPEN"}).`,
        );
      }
    }
    if (this.inFlightItems.has(id)) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        `Duplicate in-flight item "${id}" on lane ${this.laneId}.`,
      );
    }
    if (this.settledIds.has(id)) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        `Item "${id}" was already consumed on lane ${this.laneId}; replay/re-creation forbidden.`,
      );
    }
    if (this.inFlightItems.size >= this.maxInFlight) {
      throw new SpectralChannelError(
        "BUFFER_BUDGET_EXCEEDED",
        `Lane ${this.laneId} queue reached maxInFlight (${this.maxInFlight}).`,
      );
    }

    this.inFlightItems.set(id, payload);
    this.createdCount++;
    return this.assertConserved();
  }

  /**
   * Consumes one in-flight item (`consumed += 1`, `inFlight -= 1`).
   * Fails closed on double-consume or unknown IDs so `consumed` can never exceed `created`.
   */
  consume(
    id: string,
    options?: { readonly nowMs?: number },
  ): Readonly<{ item: T; snapshot: Readonly<QueueConservationSnapshot> }> {
    if (typeof id !== "string" || id.length === 0) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        "Queue item id must be a non-empty string.",
      );
    }
    if (!this.inFlightItems.has(id)) {
      const reason = this.settledIds.has(id)
        ? `Double-consume detected for item "${id}" on lane ${this.laneId}.`
        : `Unknown in-flight item "${id}" on lane ${this.laneId}.`;
      throw new SpectralChannelError("QUEUE_CONSERVATION_VIOLATION", reason);
    }
    const item = this.inFlightItems.get(id)!;
    this.inFlightItems.delete(id);
    this.consumedCount++;
    this.settledIds.add(id);
    if (this.settledIds.size > this.maxSettledHistory) {
      const oldest = this.settledIds.values().next().value;
      if (oldest !== undefined) this.settledIds.delete(oldest);
    }
    if (this.stormBreaker && options?.nowMs !== undefined) {
      this.stormBreaker.recordSuccess(options.nowMs);
    }
    return Object.freeze({
      item,
      snapshot: this.assertConserved(),
    });
  }

  assertConserved(): Readonly<QueueConservationSnapshot> {
    const check = verifyQueueConservation({
      created: this.createdCount,
      consumed: this.consumedCount,
      inFlight: this.inFlightItems.size,
    });
    if (!check.valid) {
      throw new SpectralChannelError(
        "QUEUE_CONSERVATION_VIOLATION",
        `Queue conservation violated on lane ${this.laneId}: created=${this.createdCount}, consumed=${this.consumedCount}, inFlight=${this.inFlightItems.size}.`,
      );
    }
    return this.snapshot();
  }

  snapshot(): Readonly<QueueConservationSnapshot> {
    const inFlight = this.inFlightItems.size;
    return Object.freeze({
      profile: QUEUE_CONSERVATION_PROFILE,
      laneId: this.laneId,
      created: this.createdCount,
      consumed: this.consumedCount,
      inFlight,
      conserved: this.createdCount - this.consumedCount === inFlight,
      maxInFlight: this.maxInFlight,
    });
  }
}
