// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Zero-dependency WebRTC Telemetry → Adaptive GF(2^41) Reed-Solomon Policy Core
 * (`WLS_P2P_ADAPTIVE_TELEMETRY/1`).
 *
 * Pure deterministic telemetry extraction and adaptive parity/backpressure
 * calculation matching `WLS_SPECTRAL_CHANNEL/1` (`recommendAdaptiveResilience`),
 * kept free of heavy codec imports so browser P2P transfers stay lean without
 * adding chunks to the Vite entry preload table.
 */

export const P2P_ADAPTIVE_TELEMETRY_PROFILE = "WLS_P2P_ADAPTIVE_TELEMETRY/1" as const;
export const P2P_FEC_PROFILE = "WLS_P2P_RS_FEC/1" as const;
/** Value both peers advertise in signaling (`adaptiveFec: 1`) when supporting GF(2^41) RS parity frames. */
export const P2P_ADAPTIVE_FEC_VERSION = 1 as const;
/** Value both peers advertise in signaling (`heraldCommit: 1`) when supporting Q51 heralded session commit (#28). */
export const P2P_HERALD_COMMIT_VERSION = 1 as const;
/** Value both peers advertise in signaling (`blindRelayCoding: 1`) when supporting blind XOR relay coding (#31). */
export const P2P_BLIND_RELAY_CODING_VERSION = 1 as const;
/** Default bounded timeout (ms) for the heralded Q51 session commit handshake before failing closed. */
export const P2P_HERALD_DEFAULT_TIMEOUT_MS = 5_000;
/** Wire header version for `WLSF` binary GF(2^41) Reed-Solomon stripe frames. */
export const P2P_FEC_FRAME_VERSION = 1 as const;
/** Stripe version used when both peers advertise `laneHardening: 1` (see wls-lane-hardening). */
export const P2P_FEC_HARDENED_FRAME_VERSION = 2 as const;
/** Value both peers advertise in signaling beside `adaptiveFec`. */
export const P2P_LANE_HARDENING_VERSION = 1 as const;
/** 24-byte 8-byte-aligned header so the trailing Float64Array wavelengths are naturally aligned. */
export const P2P_FEC_HEADER_BYTES = 24;
/** Maximum payload bytes per RS stripe (4096 B -> 820 GF(2^41) symbols + <=16 parity = 836 <= 2048). */
export const P2P_FEC_STRIPE_MAX_BYTES = 4096;
/** Maximum stripes per protected P2P chunk/frame (32 * 4096 B = 128 KiB = P2P_PQ_MAX_FRAME_BYTES). */
export const P2P_FEC_MAX_STRIPES = 32;
/** Bytes packed into each 41-bit GF(2^41) spectral-gap symbol (40 bits <= 41 bits, zero bit-straddling). */
export const P2P_FEC_BYTES_PER_SYMBOL = 5;

/** 0 = raw 16 KiB binary chunk (non-PQ); 1 = serialized PQ wire frame UTF-8 bytes (already PQ-encrypted). */
export type P2PFecFrameKind = 0 | 1;

export interface P2PAdaptiveFecState {
  /** True when both peers negotiated adaptive GF(2^41) Reed-Solomon FEC. */
  readonly negotiated: boolean;
  /** "active" when negotiated; "fallback" when using legacy 16 KiB wire framing without FEC. */
  readonly mode: "active" | "fallback";
  /** Current GF(2^41) Reed-Solomon parity symbol count per stripe (0 in fallback mode). */
  readonly paritySymbols: number;
  /** Total FEC stripes encoded (sender) or decoded (receiver). */
  readonly blocksProcessed: number;
  /** Total FEC stripes that required error, erasure, or Hamming single-bit recovery. */
  readonly blocksRecovered: number;
  /** Total unknown GF(2^41) symbol errors corrected across the transfer. */
  readonly correctedSymbolErrors: number;
  /** Total GF(2^41) symbol erasures corrected across the transfer. */
  readonly correctedErasures: number;
  /** Total per-wavelength Hamming(47,41) single-bit errors corrected across the transfer. */
  readonly hammingCorrectedBits: number;
}

/** Fast zero-dependency check for the 4-byte ASCII "WLSF" magic header on inbound ArrayBuffers. */
export function isP2PFecFrame(data: ArrayBuffer): boolean {
  if (!(data instanceof ArrayBuffer) || data.byteLength < P2P_FEC_HEADER_BYTES) return false;
  const bytes = new Uint8Array(data, 0, 4);
  return bytes[0] === 0x57 && bytes[1] === 0x4c && bytes[2] === 0x53 && bytes[3] === 0x46;
}

const REF_TEMP_K = 293.15;
const REF_PRESSURE_KPA = 101.325;
const SPEED_OF_LIGHT_MPS = 299_792_458;
const RS_MAX_PARITY = 32;

export type AdaptiveDensityMode = "expanded" | "nominal" | "contracted";

export interface AdaptiveResiliencePolicy {
  readonly profile: "WLS_SPECTRAL_CHANNEL/1";
  readonly mode: AdaptiveDensityMode;
  readonly paritySymbols: number;
  readonly guardBandNm: number;
  readonly stressScore: number;
  readonly recommendedMaxSkewMs: number;
}

export interface ChannelCondition {
  readonly temperatureK: number;
  readonly pressureKPa: number;
  readonly velocityMps: number;
  readonly medium: "vacuum" | "silica" | "silicon";
  readonly linkLengthKm?: number;
}

export interface WebRtcLinkTelemetry {
  /** Smoothed round-trip time in milliseconds (>= 0). */
  readonly rttMs: number;
  /** Observed packet loss fraction in [0, 1]. */
  readonly packetLossRatio: number;
  /** Observed transport jitter in milliseconds (>= 0). */
  readonly jitterMs: number;
  /** Current RTCDataChannel.bufferedAmount in bytes (>= 0). */
  readonly bufferedAmountBytes: number;
  /** Whether the active ICE candidate pair routes through a TURN relay. */
  readonly relayUsed: boolean;
  /** Local Unix timestamp (ms) when this sample was taken. */
  readonly sampledAtMs: number;
  /** Optional observed retransmission ratio in [0, 1] from outbound-rtp stats or app retries. */
  readonly retransmitRatio?: number;
}

/** Smooth Bogoliubov-dispersion pacing bounds (Claim #38). */
export const P2P_PACING_LOW_WATER_MIN_BYTES = 16 * 1024;
export const P2P_PACING_LOW_WATER_MAX_BYTES = 64 * 1024;
export const P2P_PACING_HIGH_WATER_MIN_BYTES = 64 * 1024;
export const P2P_PACING_HIGH_WATER_MAX_BYTES = 256 * 1024;
/** Dimensionless Bogoliubov interaction coupling `2gn` controlling the linear-to-quadratic crossover. */
export const P2P_DISPERSION_INTERACTION_COUPLING = 1.0;

/** Convex weights unifying latency, packet loss, buffer pressure, and relay cost (Claim #9). */
export const P2P_UNIFIED_COST_WEIGHTS = Object.freeze({
  loss: 0.45,
  latency: 0.3,
  buffer: 0.15,
  relay: 0.1,
});

/** Scaling constants mapping normalized congestion and retransmission pressure to effective squeezing `r` (Claim #36). */
export const P2P_HYPERBOLIC_BASE_R_SCALE = 0.65;
export const P2P_HYPERBOLIC_RETRANSMIT_R_SCALE = 0.35;
export const P2P_HYPERBOLIC_MAX_R = 4.0;

/** Deterministic path-history hop/retry phase increments in radians (Claim #14 — software metadata only). */
export const PATH_PHASE_CONSTANTS = Object.freeze({
  directHopRad: Math.PI / 32,
  turnRelayHopRad: Math.PI / 8,
  retryHopRad: Math.PI / 6,
  maxPhaseRad: Math.PI / 2,
});

export type ChannelHopKind = "direct" | "turn_relay" | "retry";

export interface PathHistoryPhaseInput {
  readonly directHops?: number;
  readonly turnRelayHops?: number;
  readonly retryCount?: number;
}

export interface PathHistoryPhase {
  /** Number of direct peer hops traversed (>= 0 integer). */
  readonly directHops: number;
  /** Number of TURN relay hops traversed (>= 0 integer). */
  readonly turnRelayHops: number;
  /** Number of retries/retransmissions accumulated (>= 0 integer). */
  readonly retryCount: number;
  /** Deterministic accumulated path-history phase angle γ in [0, π/2] radians. */
  readonly phaseAngleRad: number;
  /** Deterministic route freshness weight cos(γ) in [0, 1]. */
  readonly freshnessWeight: number;
}

export interface UnifiedRoutingPotential {
  /** Normalized latency + jitter cost in [0, 1]. */
  readonly latencyCost: number;
  /** Normalized packet loss cost in [0, 1]. */
  readonly lossCost: number;
  /** Normalized RTCDataChannel buffer pressure cost in [0, 1]. */
  readonly bufferCost: number;
  /** Normalized TURN relay cost in [0, 1]. */
  readonly relayCost: number;
  /** Unweighted convex combination of the 4 normalized costs in [0, 1]. */
  readonly basePotential: number;
  /** Effective stress/squeezing parameter r >= 0 driven by base potential and retransmissions. */
  readonly effectiveSqueezingR: number;
  /** Hyperbolic stress cost multiplier cosh(2r) >= 1 (Claim #36). */
  readonly hyperbolicWeight: number;
  /** Unclamped cosh(2r)-weighted cost (basePotential * cosh(2r)) for scheduler/quota comparisons. */
  readonly weightedCost: number;
  /** Unified normalized routing potential clamped to [0, 1] (Claim #9). */
  readonly potential: number;
}

export interface SmoothDispersionPacing {
  /** Normalized congestion coordinate k in [0, 1] (unified routing potential). */
  readonly congestionK: number;
  /** Normalized Bogoliubov-dispersion throttle E(k)/E(1) in [0, 1]. */
  readonly dispersionThrottle: number;
  /** Smooth RTCDataChannel.bufferedAmountLowThreshold watermark in [16 KiB, 64 KiB]. */
  readonly bufferLowThresholdBytes: number;
  /** Smooth sender high-water pause threshold in [64 KiB, 256 KiB] (4x low-water). */
  readonly highWaterBytes: number;
}

export type TurnRelayRecommendation =
  | "direct_preferred"
  | "direct_monitor"
  | "fallback_to_turn"
  | "relay_active"
  | "relay_throttled";

export interface P2PAdaptiveTelemetrySnapshot {
  readonly profile: typeof P2P_ADAPTIVE_TELEMETRY_PROFILE;
  readonly telemetry: WebRtcLinkTelemetry;
  readonly policy: AdaptiveResiliencePolicy;
  /** Unified 4-cost routing potential with hyperbolic cosh(2r) stress weighting (Claims #9, #36). */
  readonly routingPotential: UnifiedRoutingPotential;
  /** Smooth linear-to-quadratic Bogoliubov-dispersion pacing watermarks (Claim #38). */
  readonly pacing: SmoothDispersionPacing;
  /** Coherent TURN relay decision driven by the same unified routing potential (Claim #9). */
  readonly relayRecommendation: TurnRelayRecommendation;
  /** Deterministic hop/retry path-history freshness metadata (Claim #14). */
  readonly pathPhase: PathHistoryPhase;
  /** Dynamic RTCDataChannel.bufferedAmountLowThreshold watermark (bytes). */
  readonly recommendedBufferLowThresholdBytes: number;
  /** Dynamic sender high-water pause threshold (bytes). */
  readonly recommendedHighWaterBytes: number;
}

function clampFinite(value: unknown, min: number, max: number, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function extractWebRtcTelemetry(
  stats: Iterable<Record<string, unknown>>,
  bufferedAmountBytes = 0,
  nowMs = Date.now(),
): WebRtcLinkTelemetry {
  const candidatesById = new Map<string, Record<string, unknown>>();
  let activePair: Record<string, unknown> | null = null;
  let fallbackPair: Record<string, unknown> | null = null;

  let packetsLost = 0;
  let packetsTotal = 0;
  let outboundSent = 0;
  let outboundRetransmitted = 0;
  let jitterSec = 0;
  let rtpRttSec = 0;

  for (const stat of stats) {
    if (!stat || typeof stat !== "object") continue;
    const type = stat.type;
    if (type === "local-candidate" || type === "remote-candidate") {
      if (typeof stat.id === "string") candidatesById.set(stat.id, stat);
    } else if (type === "candidate-pair") {
      if (stat.nominated === true || stat.selected === true) {
        activePair = stat;
      } else if (stat.state === "succeeded" && !fallbackPair) {
        fallbackPair = stat;
      }
    } else if (type === "remote-inbound-rtp" || type === "inbound-rtp") {
      const lost = clampFinite(stat.packetsLost, 0, Number.MAX_SAFE_INTEGER, 0);
      const recv = clampFinite(stat.packetsReceived, 0, Number.MAX_SAFE_INTEGER, 0);
      packetsLost += lost;
      packetsTotal += lost + recv;
      jitterSec = Math.max(jitterSec, clampFinite(stat.jitter, 0, 60, 0));
      rtpRttSec = Math.max(rtpRttSec, clampFinite(stat.roundTripTime, 0, 60, 0));
    } else if (type === "outbound-rtp") {
      const sent = clampFinite(stat.packetsSent, 0, Number.MAX_SAFE_INTEGER, 0);
      const retransmitted = clampFinite(stat.retransmittedPacketsSent, 0, Number.MAX_SAFE_INTEGER, 0);
      outboundSent += sent;
      outboundRetransmitted += retransmitted;
      if (packetsTotal === 0 && sent > 0) {
        packetsTotal += sent;
      }
    }
  }

  const pair = activePair ?? fallbackPair;
  const pairRttSec = pair ? clampFinite(pair.currentRoundTripTime, 0, 60, 0) : 0;
  const rttMs = Math.round((pairRttSec > 0 ? pairRttSec : rtpRttSec) * 1000 * 10) / 10;
  const jitterMs = Math.round(jitterSec * 1000 * 10) / 10;
  const packetLossRatio =
    packetsTotal > 0 ? Math.min(1, Math.max(0, packetsLost / packetsTotal)) : 0;
  const retransmitRatio =
    outboundSent > 0 ? Math.min(1, Math.max(0, outboundRetransmitted / outboundSent)) : 0;

  let relayUsed = false;
  if (pair) {
    const localCand = typeof pair.localCandidateId === "string"
      ? candidatesById.get(pair.localCandidateId)
      : undefined;
    const remoteCand = typeof pair.remoteCandidateId === "string"
      ? candidatesById.get(pair.remoteCandidateId)
      : undefined;
    if (localCand?.candidateType === "relay" || remoteCand?.candidateType === "relay") {
      relayUsed = true;
    }
  }

  return Object.freeze({
    rttMs,
    packetLossRatio: Number(packetLossRatio.toFixed(4)),
    jitterMs,
    bufferedAmountBytes: Math.round(clampFinite(bufferedAmountBytes, 0, Number.MAX_SAFE_INTEGER, 0)),
    relayUsed,
    sampledAtMs: Math.round(clampFinite(nowMs, 0, Number.MAX_SAFE_INTEGER, 0)),
    ...(retransmitRatio > 0 ? { retransmitRatio: Number(retransmitRatio.toFixed(4)) } : {}),
  });
}

/**
 * Computes the hyperbolic stress cost multiplier `cosh(2r)` (Claim #36).
 * Strictly >= 1, equal to 1 at `r = 0`, and monotonically increasing with `r >= 0`.
 * Deterministic classical scheduling/throttling weight — not physical squeezing.
 */
export function computeHyperbolicStressWeight(r: number): number {
  const clampedR = clampFinite(r, 0, P2P_HYPERBOLIC_MAX_R, 0);
  return Number(Math.cosh(2 * clampedR).toFixed(6));
}

/**
 * Combines latency/jitter, packet loss, buffer pressure, and TURN relay cost into
 * one normalized scalar routing potential in `[0, 1]` (Claim #9), amplified by the
 * hyperbolic `cosh(2r)` stress multiplier under high load or retransmissions (Claim #36).
 * Software control-loop metric only — not physical force unification.
 */
export function computeUnifiedRoutingPotential(
  telemetry: WebRtcLinkTelemetry,
): UnifiedRoutingPotential {
  const rttNorm = Math.min(1, clampFinite(telemetry.rttMs, 0, 5_000, 0) / 450);
  const jitterNorm = Math.min(1, clampFinite(telemetry.jitterMs, 0, 1_000, 0) / 80);
  const latencyCost = Number(Math.min(1, 0.7 * rttNorm + 0.3 * jitterNorm).toFixed(6));
  const lossCost = Number(Math.min(1, clampFinite(telemetry.packetLossRatio, 0, 1, 0) / 0.12).toFixed(6));
  const bufferCost = Number(
    Math.min(1, clampFinite(telemetry.bufferedAmountBytes, 0, 4 * 1024 * 1024, 0) / (512 * 1024)).toFixed(6),
  );
  const relayCost = telemetry.relayUsed ? 1 : 0;

  const basePotential = Number(
    Math.min(
      1,
      Math.max(
        0,
        lossCost * P2P_UNIFIED_COST_WEIGHTS.loss +
          latencyCost * P2P_UNIFIED_COST_WEIGHTS.latency +
          bufferCost * P2P_UNIFIED_COST_WEIGHTS.buffer +
          relayCost * P2P_UNIFIED_COST_WEIGHTS.relay,
      ),
    ).toFixed(6),
  );

  const retransmitRatio = clampFinite(telemetry.retransmitRatio ?? 0, 0, 1, 0);
  const effectiveSqueezingR = Number(
    Math.min(
      P2P_HYPERBOLIC_MAX_R,
      basePotential * P2P_HYPERBOLIC_BASE_R_SCALE +
        retransmitRatio * P2P_HYPERBOLIC_RETRANSMIT_R_SCALE,
    ).toFixed(6),
  );
  const hyperbolicWeight = computeHyperbolicStressWeight(effectiveSqueezingR);
  const weightedCost = Number((basePotential * hyperbolicWeight).toFixed(6));
  const potential = Number(Math.min(1, Math.max(0, weightedCost)).toFixed(6));

  return Object.freeze({
    latencyCost,
    lossCost,
    bufferCost,
    relayCost,
    basePotential,
    effectiveSqueezingR,
    hyperbolicWeight,
    weightedCost,
    potential,
  });
}

/**
 * Evaluates the normalized Bogoliubov-dispersion congestion curve (Claim #38):
 *   E(k) = sqrt(eps * (eps + coupling)) / sqrt(1 + coupling), where eps = k^2.
 * Smoothly crosses from linear response at low `k` to quadratic braking at high `k`,
 * strictly bounded in `[0, 1]` with `f(0) = 0` and `f(1) = 1`.
 */
export function computeBogoliubovDispersionThrottle(
  congestionK: number,
  interactionCoupling = P2P_DISPERSION_INTERACTION_COUPLING,
): number {
  const k = clampFinite(congestionK, 0, 1, 0);
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  const coupling = clampFinite(interactionCoupling, 1e-6, 100, P2P_DISPERSION_INTERACTION_COUPLING);
  const eps = k * k;
  const raw = Math.sqrt(eps * (eps + coupling));
  const norm = Math.sqrt(1 + coupling);
  return Number(Math.min(1, Math.max(0, raw / norm)).toFixed(6));
}

/**
 * Computes continuous bounded RTCDataChannel low-water and high-water backpressure
 * thresholds along the Bogoliubov-dispersion curve (Claim #38), replacing hard
 * 3-step `64/32/16 KiB` jumps while preserving the safe `[16 KiB, 64 KiB]` low-water
 * and `[64 KiB, 256 KiB]` high-water envelope.
 */
export function computeSmoothDispersionPacing(
  congestionK: number,
  options?: { readonly interactionCoupling?: number },
): SmoothDispersionPacing {
  const k = clampFinite(congestionK, 0, 1, 0);
  const dispersionThrottle = computeBogoliubovDispersionThrottle(
    k,
    options?.interactionCoupling ?? P2P_DISPERSION_INTERACTION_COUPLING,
  );
  const lowSpan = P2P_PACING_LOW_WATER_MAX_BYTES - P2P_PACING_LOW_WATER_MIN_BYTES;
  const bufferLowThresholdBytes = Math.min(
    P2P_PACING_LOW_WATER_MAX_BYTES,
    Math.max(
      P2P_PACING_LOW_WATER_MIN_BYTES,
      Math.round(P2P_PACING_LOW_WATER_MAX_BYTES - dispersionThrottle * lowSpan),
    ),
  );
  const highWaterBytes = Math.min(
    P2P_PACING_HIGH_WATER_MAX_BYTES,
    Math.max(P2P_PACING_HIGH_WATER_MIN_BYTES, bufferLowThresholdBytes * 4),
  );

  return Object.freeze({
    congestionK: Number(k.toFixed(6)),
    dispersionThrottle,
    bufferLowThresholdBytes,
    highWaterBytes,
  });
}

/**
 * Maps the unified 4-cost routing potential and active relay state to one coherent
 * TURN relay recommendation (Claim #9).
 */
export function recommendTurnRelayAction(
  potential: number,
  relayUsed: boolean,
): TurnRelayRecommendation {
  const p = clampFinite(potential, 0, 1, 0);
  if (relayUsed) {
    return p > 0.55 ? "relay_throttled" : "relay_active";
  }
  if (p <= 0.15) return "direct_preferred";
  if (p <= 0.55) return "direct_monitor";
  return "fallback_to_turn";
}

function sanitizeHopCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(1_000_000, Math.floor(value));
}

/**
 * Computes deterministic hop/retry path-history phase angle `γ ∈ [0, π/2]` and
 * route freshness weight `cos(γ) ∈ [0, 1]` (Claim #14). Strictly classical hop
 * metadata — never mutates 51-bit payloads and makes no claim of quantum Berry phase.
 */
export function computePathHistoryPhase(input?: PathHistoryPhaseInput): Readonly<PathHistoryPhase> {
  const directHops = sanitizeHopCount(input?.directHops);
  const turnRelayHops = sanitizeHopCount(input?.turnRelayHops);
  const retryCount = sanitizeHopCount(input?.retryCount);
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

/** Pure immutable hop/retry transition for path-history phase metadata (Claim #14). */
export function advancePathHistoryPhase(
  current: PathHistoryPhase | undefined,
  hop: ChannelHopKind,
): Readonly<PathHistoryPhase> {
  const base = current ?? computePathHistoryPhase();
  return computePathHistoryPhase({
    directHops: base.directHops + (hop === "direct" ? 1 : 0),
    turnRelayHops: base.turnRelayHops + (hop === "turn_relay" ? 1 : 0),
    retryCount: base.retryCount + (hop === "retry" ? 1 : 0),
  });
}

export function telemetryToChannelCondition(telemetry: WebRtcLinkTelemetry): ChannelCondition {
  const routing = computeUnifiedRoutingPotential(telemetry);
  const combined = routing.potential;
  const rttScore = Math.min(1, clampFinite(telemetry.rttMs, 0, 5_000, 0) / 450);

  const temperatureK = Number((REF_TEMP_K + combined * 100).toFixed(3));
  const pressureKPa = Number((REF_PRESSURE_KPA + combined * 5_000).toFixed(3));
  const velocityMps = Number((combined * 29_979.2458).toFixed(3));
  const linkLengthKm = Number((rttScore * 120).toFixed(3));

  return Object.freeze({
    temperatureK,
    pressureKPa,
    velocityMps,
    medium: "silica",
    linkLengthKm,
  });
}

export function recommendP2PAdaptiveTelemetry(
  telemetry: WebRtcLinkTelemetry,
  options?: {
    readonly minParity?: number;
    readonly maxParity?: number;
    readonly pathPhase?: PathHistoryPhaseInput;
    readonly interactionCoupling?: number;
  },
): P2PAdaptiveTelemetrySnapshot {
  const routingPotential = computeUnifiedRoutingPotential(telemetry);
  const condition = telemetryToChannelCondition(telemetry);
  const minParity = options?.minParity ?? 2;
  const maxParity = options?.maxParity ?? Math.min(12, RS_MAX_PARITY);

  const thermalStress = Math.min(1, Math.abs(condition.temperatureK - REF_TEMP_K) / 100);
  const pressureStress = Math.min(1, Math.abs(condition.pressureKPa - REF_PRESSURE_KPA) / 5_000);
  const velocityStress = Math.min(1, Math.abs(condition.velocityMps / SPEED_OF_LIGHT_MPS) / 1e-4);
  const stressScore = Math.min(
    1,
    Number((0.5 * thermalStress + 0.25 * pressureStress + 0.25 * velocityStress).toFixed(6)),
  );

  const span = maxParity - minParity;
  const paritySymbols = Math.min(
    maxParity,
    Math.max(minParity, minParity + Math.round(stressScore * span)),
  );
  const mode: AdaptiveDensityMode =
    stressScore <= 0.15 ? "expanded" : stressScore <= 0.55 ? "nominal" : "contracted";
  const guardBandNm = Number((0.05 + stressScore * 0.45).toFixed(4));
  const recommendedMaxSkewMs = Math.round(250 + stressScore * 2_750);

  const policy: AdaptiveResiliencePolicy = Object.freeze({
    profile: "WLS_SPECTRAL_CHANNEL/1",
    mode,
    paritySymbols,
    guardBandNm,
    stressScore,
    recommendedMaxSkewMs,
  });
  const pacing = computeSmoothDispersionPacing(routingPotential.potential, {
    interactionCoupling: options?.interactionCoupling,
  });
  const relayRecommendation = recommendTurnRelayAction(routingPotential.potential, telemetry.relayUsed);
  const pathPhase = computePathHistoryPhase(
    options?.pathPhase ?? {
      directHops: telemetry.relayUsed ? 0 : 1,
      turnRelayHops: telemetry.relayUsed ? 1 : 0,
      retryCount: 0,
    },
  );

  return Object.freeze({
    profile: P2P_ADAPTIVE_TELEMETRY_PROFILE,
    telemetry,
    policy,
    routingPotential,
    pacing,
    relayRecommendation,
    pathPhase,
    recommendedBufferLowThresholdBytes: pacing.bufferLowThresholdBytes,
    recommendedHighWaterBytes: pacing.highWaterBytes,
  });
}

// ── Opt-In Q51 Variable Squeezing & Two-Mode Mixing Negotiation ──────────
// Pure zero-dependency negotiation helpers preserving the frozen 16 KiB wire
// chunk fallback and legacy r = 1 behavior for older peers.

export type P2PSqueezingLevel = 0 | 1 | 2;
export const P2P_DEFAULT_SQUEEZING_LEVEL: P2PSqueezingLevel = 1;
export const P2P_SUPPORTED_SQUEEZING_PROFILES: readonly P2PSqueezingLevel[] = Object.freeze([0, 1, 2]);

export interface P2PResilienceCapabilityOffer {
  /** Peer's advertised adaptive FEC version (`P2P_ADAPTIVE_FEC_VERSION` = 1). */
  readonly adaptiveFec?: number;
  /** Optional list of Q51 squeezing profiles supported (`0`, `1`, `2`). Omitted => legacy `[1]`. */
  readonly supportedSqueezingProfiles?: readonly number[];
  /** Opt-in support for invertible Q51 two-mode burst-loss mixing across adjacent chunks. */
  readonly twoModeMixing?: boolean;
}

export interface P2PNegotiatedResilienceProfile {
  /** True only when both peers support `adaptiveFec === P2P_ADAPTIVE_FEC_VERSION`. */
  readonly adaptiveFec: boolean;
  /** True when either peer lacks adaptive FEC -> clean fallback to frozen 16 KiB chunk framing. */
  readonly fallbackToLegacy16KiB: boolean;
  /** Active baseline squeezing level (always `1` on legacy fallback). */
  readonly squeezingLevel: P2PSqueezingLevel;
  /** Sorted intersection of mutually supported squeezing levels (always includes `1`). */
  readonly supportedSqueezingProfiles: readonly P2PSqueezingLevel[];
  /** True only when adaptive FEC is active AND both peers explicitly opt into two-mode mixing. */
  readonly twoModeMixing: boolean;
}

function normalizeSqueezingOfferList(raw: readonly number[] | undefined): Set<P2PSqueezingLevel> {
  const out = new Set<P2PSqueezingLevel>([P2P_DEFAULT_SQUEEZING_LEVEL]);
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (item === 0 || item === 1 || item === 2) {
      out.add(item);
    }
  }
  return out;
}

/**
 * Negotiates opt-in Q51 variable squeezing profiles (`r = 0, 1, 2`) and two-mode
 * burst mixing between two peers. Any peer that does not advertise
 * `adaptiveFec === P2P_ADAPTIVE_FEC_VERSION` falls back cleanly to the frozen
 * `16 KiB` chunk wire format and `r = 1` behavior.
 */
export function negotiateP2PResilienceProfile(
  local: P2PResilienceCapabilityOffer,
  remote: P2PResilienceCapabilityOffer | null | undefined,
): P2PNegotiatedResilienceProfile {
  const bothAdaptive =
    local?.adaptiveFec === P2P_ADAPTIVE_FEC_VERSION &&
    remote?.adaptiveFec === P2P_ADAPTIVE_FEC_VERSION;

  if (!bothAdaptive) {
    return Object.freeze({
      adaptiveFec: false,
      fallbackToLegacy16KiB: true,
      squeezingLevel: P2P_DEFAULT_SQUEEZING_LEVEL,
      supportedSqueezingProfiles: Object.freeze([P2P_DEFAULT_SQUEEZING_LEVEL]),
      twoModeMixing: false,
    });
  }

  const localSet = normalizeSqueezingOfferList(local.supportedSqueezingProfiles);
  const remoteSet = normalizeSqueezingOfferList(remote?.supportedSqueezingProfiles);
  const shared: P2PSqueezingLevel[] = [];
  for (const level of P2P_SUPPORTED_SQUEEZING_PROFILES) {
    if (localSet.has(level) && remoteSet.has(level)) {
      shared.push(level);
    }
  }
  if (shared.length === 0) shared.push(P2P_DEFAULT_SQUEEZING_LEVEL);

  return Object.freeze({
    adaptiveFec: true,
    fallbackToLegacy16KiB: false,
    squeezingLevel: P2P_DEFAULT_SQUEEZING_LEVEL,
    supportedSqueezingProfiles: Object.freeze(shared),
    twoModeMixing: Boolean(local.twoModeMixing && remote?.twoModeMixing),
  });
}

/**
 * Selects the optimal negotiated Q51 squeezing profile (`r = 0, 1, 2`) from live
 * WebRTC telemetry while always falling back cleanly to `r = 1` if the preferred
 * profile was not mutually negotiated.
 */
export function recommendSqueezingLevelForTelemetry(
  telemetry: WebRtcLinkTelemetry,
  negotiatedProfiles?: readonly P2PSqueezingLevel[],
): P2PSqueezingLevel {
  const allowed = new Set<P2PSqueezingLevel>(
    negotiatedProfiles && negotiatedProfiles.length > 0
      ? negotiatedProfiles
      : [P2P_DEFAULT_SQUEEZING_LEVEL],
  );
  const { policy } = recommendP2PAdaptiveTelemetry(telemetry);
  if (policy.mode === "expanded" && !telemetry.relayUsed && allowed.has(0)) {
    return 0;
  }
  if (policy.mode === "contracted" && allowed.has(2)) {
    return 2;
  }
  return P2P_DEFAULT_SQUEEZING_LEVEL;
}

// ── Phase 5: Session Coherence Bound (#26), Anti-Herd Spacing (#30) & ────
// ── Parametric Retry-Storm Circuit Breaker (#37) ─────────────────────────
// Pure deterministic software stability invariants — no claim of physical
// Bloch spin relaxation, cosmology, or Dynamical Casimir vacuum photons.

export const COHERENCE_BOUND_PROFILE = "WLS_COHERENCE_BOUND/1" as const;
/** Upper coherence ratio bound: T2 <= 2 * T1 (Claim #26 software TTL invariant). */
export const COHERENCE_T2_T1_MAX_RATIO = 2 as const;
export const COHERENCE_DEFAULT_FUTURE_SKEW_MS = 5_000;
export const COHERENCE_MAX_TTL_MS = 86_400_000;

export interface PeerTelemetryCoherenceWindow {
  /** Session creation / anchor timestamp in Unix milliseconds (>= 0). */
  readonly sessionStartedAtMs: number;
  /** Session lifetime T1 in milliseconds (1..86,400,000). */
  readonly sessionTtlMs: number;
  /** Telemetry / route coherence TTL T2 in milliseconds (1..86,400,000). */
  readonly telemetryTtlMs: number;
  /**
   * Optional tightened ratio cap in (0, 2]. Defaults to 2 (strict T2 <= 2*T1).
   * Values > 2 are rejected fail-closed so the T2 <= 2*T1 invariant cannot be bypassed.
   */
  readonly maxRatio?: number;
}

export type CoherenceRejectionReason =
  | "INVALID_WINDOW"
  | "T2_EXCEEDS_2T1"
  | "SESSION_EXPIRED"
  | "TELEMETRY_EXPIRED"
  | "FUTURE_SKEW";

export interface PeerTelemetryFreshnessResult {
  readonly profile: typeof COHERENCE_BOUND_PROFILE;
  readonly fresh: boolean;
  readonly reason?: CoherenceRejectionReason;
  readonly sessionExpiresAtMs: number;
  readonly telemetryExpiresAtMs: number;
  readonly effectiveExpiresAtMs: number;
  readonly remainingMs: number;
  readonly coherenceRatio: number;
}

/**
 * Enforces the deterministic `T2 <= 2*T1` session coherence bound (Claim #26)
 * on peer telemetry and route records. Rejects any sample whose TTL exceeds
 * `maxRatio * sessionTtlMs` (with `maxRatio <= 2`), whose session has expired,
 * whose telemetry TTL has elapsed, or whose timestamp exceeds future skew.
 */
export function checkPeerTelemetryCoherence(
  telemetry: Pick<WebRtcLinkTelemetry, "sampledAtMs">,
  window: PeerTelemetryCoherenceWindow,
  nowMs: number,
  options?: {
    readonly maxFutureSkewMs?: number;
    readonly enforceSessionExpiry?: boolean;
  },
): PeerTelemetryFreshnessResult {
  const maxFutureSkewMs = options?.maxFutureSkewMs ?? COHERENCE_DEFAULT_FUTURE_SKEW_MS;
  const enforceSessionExpiry = options?.enforceSessionExpiry !== false;
  const maxRatio = window?.maxRatio ?? COHERENCE_T2_T1_MAX_RATIO;

  const invalidResult = (reason: CoherenceRejectionReason, coherenceRatio = Number.NaN): PeerTelemetryFreshnessResult =>
    Object.freeze({
      profile: COHERENCE_BOUND_PROFILE,
      fresh: false,
      reason,
      sessionExpiresAtMs: 0,
      telemetryExpiresAtMs: 0,
      effectiveExpiresAtMs: 0,
      remainingMs: 0,
      coherenceRatio,
    });

  if (
    !telemetry ||
    typeof telemetry.sampledAtMs !== "number" ||
    !Number.isFinite(telemetry.sampledAtMs) ||
    telemetry.sampledAtMs < 0 ||
    !window ||
    typeof window.sessionStartedAtMs !== "number" ||
    !Number.isFinite(window.sessionStartedAtMs) ||
    window.sessionStartedAtMs < 0 ||
    !Number.isSafeInteger(window.sessionTtlMs) ||
    window.sessionTtlMs < 1 ||
    window.sessionTtlMs > COHERENCE_MAX_TTL_MS ||
    !Number.isSafeInteger(window.telemetryTtlMs) ||
    window.telemetryTtlMs < 1 ||
    window.telemetryTtlMs > COHERENCE_MAX_TTL_MS ||
    typeof maxRatio !== "number" ||
    !Number.isFinite(maxRatio) ||
    maxRatio <= 0 ||
    maxRatio > COHERENCE_T2_T1_MAX_RATIO ||
    typeof nowMs !== "number" ||
    !Number.isFinite(nowMs) ||
    nowMs < 0 ||
    typeof maxFutureSkewMs !== "number" ||
    !Number.isFinite(maxFutureSkewMs) ||
    maxFutureSkewMs < 0
  ) {
    return invalidResult("INVALID_WINDOW");
  }

  const coherenceRatio = Number((window.telemetryTtlMs / window.sessionTtlMs).toFixed(6));
  const sessionExpiresAtMs = window.sessionStartedAtMs + window.sessionTtlMs;
  const telemetryExpiresAtMs = telemetry.sampledAtMs + window.telemetryTtlMs;
  const maxCoherentExpiresAtMs = window.sessionStartedAtMs + Math.floor(window.sessionTtlMs * maxRatio);
  const effectiveExpiresAtMs = enforceSessionExpiry
    ? Math.min(sessionExpiresAtMs, telemetryExpiresAtMs)
    : Math.min(maxCoherentExpiresAtMs, telemetryExpiresAtMs);

  if (window.telemetryTtlMs > window.sessionTtlMs * maxRatio) {
    return Object.freeze({
      profile: COHERENCE_BOUND_PROFILE,
      fresh: false,
      reason: "T2_EXCEEDS_2T1",
      sessionExpiresAtMs,
      telemetryExpiresAtMs,
      effectiveExpiresAtMs,
      remainingMs: 0,
      coherenceRatio,
    });
  }

  if (telemetry.sampledAtMs - nowMs > maxFutureSkewMs) {
    return Object.freeze({
      profile: COHERENCE_BOUND_PROFILE,
      fresh: false,
      reason: "FUTURE_SKEW",
      sessionExpiresAtMs,
      telemetryExpiresAtMs,
      effectiveExpiresAtMs,
      remainingMs: 0,
      coherenceRatio,
    });
  }

  if (enforceSessionExpiry && nowMs > sessionExpiresAtMs) {
    return Object.freeze({
      profile: COHERENCE_BOUND_PROFILE,
      fresh: false,
      reason: "SESSION_EXPIRED",
      sessionExpiresAtMs,
      telemetryExpiresAtMs,
      effectiveExpiresAtMs,
      remainingMs: 0,
      coherenceRatio,
    });
  }

  if (nowMs > telemetryExpiresAtMs || nowMs > effectiveExpiresAtMs) {
    return Object.freeze({
      profile: COHERENCE_BOUND_PROFILE,
      fresh: false,
      reason: "TELEMETRY_EXPIRED",
      sessionExpiresAtMs,
      telemetryExpiresAtMs,
      effectiveExpiresAtMs,
      remainingMs: 0,
      coherenceRatio,
    });
  }

  return Object.freeze({
    profile: COHERENCE_BOUND_PROFILE,
    fresh: true,
    sessionExpiresAtMs,
    telemetryExpiresAtMs,
    effectiveExpiresAtMs,
    remainingMs: Math.max(0, effectiveExpiresAtMs - nowMs),
    coherenceRatio,
  });
}

/** Fail-closed assertion that peer telemetry satisfies the `T2 <= 2*T1` session coherence bound. */
export function assertFreshPeerTelemetry(
  telemetry: Pick<WebRtcLinkTelemetry, "sampledAtMs">,
  window: PeerTelemetryCoherenceWindow,
  nowMs: number,
  options?: {
    readonly maxFutureSkewMs?: number;
    readonly enforceSessionExpiry?: boolean;
  },
): PeerTelemetryFreshnessResult {
  const result = checkPeerTelemetryCoherence(telemetry, window, nowMs, options);
  if (!result.fresh) {
    throw new Error(
      `Peer telemetry rejected (${result.reason ?? "STALE"}): T2/T1 ratio=${result.coherenceRatio}.`,
    );
  }
  return result;
}

// ── Anti-Thundering-Herd Repulsive Retry Spacing (Claim #30) ─────────────

export const ANTI_HERD_SPACING_PROFILE = "WLS_ANTI_HERD_SPACING/1" as const;

export interface RepulsiveRetryDelayInput {
  readonly peerId: string;
  readonly attempt: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly minSeparationMs: number;
  readonly nowMs: number;
  readonly existingScheduledAtMs?: readonly number[];
}

export interface RepulsiveRetryDelayResult {
  readonly profile: typeof ANTI_HERD_SPACING_PROFILE;
  readonly peerId: string;
  readonly attempt: number;
  readonly delayMs: number;
  readonly scheduledAtMs: number;
  readonly repulsed: boolean;
  readonly repulsionShifts: number;
}

function deterministicHashUnit(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 0x100000000;
}

/**
 * Computes a deterministic, repulsive reconnect/retry timer (Claim #30) so
 * simultaneously reconnecting peers spread apart by at least `minSeparationMs`
 * instead of colliding in a thundering herd. Software scheduler only — not cosmology.
 */
export function computeRepulsiveRetryDelayMs(
  input: RepulsiveRetryDelayInput,
): RepulsiveRetryDelayResult {
  if (typeof input.peerId !== "string" || input.peerId.trim().length === 0) {
    throw new Error("Repulsive retry spacing requires a non-empty peerId.");
  }
  if (!Number.isSafeInteger(input.attempt) || input.attempt < 0 || input.attempt > 30) {
    throw new Error("attempt must be an integer in 0..30.");
  }
  if (!Number.isFinite(input.baseDelayMs) || input.baseDelayMs < 1) {
    throw new Error("baseDelayMs must be >= 1.");
  }
  if (!Number.isFinite(input.maxDelayMs) || input.maxDelayMs < input.baseDelayMs) {
    throw new Error("maxDelayMs must be >= baseDelayMs.");
  }
  if (!Number.isFinite(input.minSeparationMs) || input.minSeparationMs < 0) {
    throw new Error("minSeparationMs must be >= 0.");
  }
  if (!Number.isFinite(input.nowMs) || input.nowMs < 0) {
    throw new Error("nowMs must be a non-negative finite number.");
  }

  const expDelay = Math.min(input.maxDelayMs, input.baseDelayMs * Math.pow(2, input.attempt));
  // Deterministic jitter in [0.75, 1.25] of exponential target, clamped to [baseDelayMs, maxDelayMs].
  const unit = deterministicHashUnit(`${input.peerId}|${input.attempt}`);
  const jitterFactor = 0.75 + unit * 0.5;
  const initialDelayMs = Math.round(
    Math.min(input.maxDelayMs, Math.max(input.baseDelayMs, expDelay * jitterFactor)),
  );

  let scheduledAtMs = Math.round(input.nowMs) + initialDelayMs;
  let repulsionShifts = 0;

  if (input.minSeparationMs > 0 && input.existingScheduledAtMs && input.existingScheduledAtMs.length > 0) {
    const sorted = input.existingScheduledAtMs
      .filter((t) => typeof t === "number" && Number.isFinite(t))
      .slice()
      .sort((a, b) => a - b);

    const maxIterations = sorted.length + 2;
    for (let iter = 0; iter < maxIterations; iter++) {
      let collided = false;
      for (const existing of sorted) {
        if (Math.abs(scheduledAtMs - existing) < input.minSeparationMs) {
          scheduledAtMs = Math.ceil(existing + input.minSeparationMs);
          repulsionShifts++;
          collided = true;
          break;
        }
      }
      if (!collided) break;
    }
  }

  const delayMs = Math.max(0, scheduledAtMs - Math.round(input.nowMs));
  return Object.freeze({
    profile: ANTI_HERD_SPACING_PROFILE,
    peerId: input.peerId,
    attempt: input.attempt,
    delayMs,
    scheduledAtMs,
    repulsed: repulsionShifts > 0,
    repulsionShifts,
  });
}

/**
 * Schedules a batch of simultaneously reconnecting peers with deterministic
 * repulsive separation, guaranteeing every adjacent scheduled pair is separated
 * by at least `minSeparationMs`.
 */
export function scheduleAntiHerdReconnectBatch(params: {
  readonly peerIds: readonly string[];
  readonly attempt?: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly minSeparationMs: number;
  readonly nowMs: number;
}): readonly RepulsiveRetryDelayResult[] {
  const attempt = params.attempt ?? 0;
  const scheduled: number[] = [];
  const results: RepulsiveRetryDelayResult[] = [];

  for (const peerId of params.peerIds) {
    const item = computeRepulsiveRetryDelayMs({
      peerId,
      attempt,
      baseDelayMs: params.baseDelayMs,
      maxDelayMs: params.maxDelayMs,
      minSeparationMs: params.minSeparationMs,
      nowMs: params.nowMs,
      existingScheduledAtMs: scheduled,
    });
    scheduled.push(item.scheduledAtMs);
    results.push(item);
  }

  return Object.freeze(results);
}

// ── Fail-Closed Parametric Retry-Storm Circuit Breaker (Claim #37) ───────
// Models retry amplification via `sinh²(couplingGain * retryRate * burstDepth / 2)`
// and trips fail-closed before exponential retry storms overwhelm peers or servers.
// Strictly a software rate-limit circuit breaker — not Dynamical Casimir physics.

export const STORM_BREAKER_PROFILE = "WLS_RETRY_STORM_BREAKER/1" as const;
export const STORM_BREAKER_DEFAULT_AMPLIFICATION_CEILING = 4.0;
export const STORM_BREAKER_DEFAULT_WINDOW_MS = 10_000;
export const STORM_BREAKER_DEFAULT_COOLDOWN_MS = 15_000;
export const STORM_BREAKER_DEFAULT_COUPLING_GAIN = 0.5;
const STORM_BREAKER_MAX_SINH_ARG = 20;

export type RetryStormBreakerState = "closed" | "open" | "half_open";

export interface RetryStormBreakerOptions {
  /** Fail-closed ceiling on `sinh²(gain * retryRate * burstDepth / 2)`. Defaults to 4.0. */
  readonly amplificationCeiling?: number;
  /** Sliding retry-rate observation window in milliseconds. Defaults to 10,000 ms. */
  readonly windowMs?: number;
  /** Fail-closed cooldown duration after tripping in milliseconds. Defaults to 15,000 ms. */
  readonly cooldownMs?: number;
  /** Dimensionless parametric coupling gain `ε` (> 0). Defaults to 0.5. */
  readonly couplingGain?: number;
  /** Optional hard cap on consecutive retry burst depth. */
  readonly maxBurstDepth?: number;
}

export interface RetryStormDecision {
  readonly profile: typeof STORM_BREAKER_PROFILE;
  readonly allowed: boolean;
  readonly state: RetryStormBreakerState;
  readonly tripped: boolean;
  readonly amplification: number;
  readonly amplificationCeiling: number;
  readonly retryRatePerSec: number;
  readonly burstDepth: number;
  readonly cooldownRemainingMs: number;
  readonly reason?: "CIRCUIT_OPEN" | "AMPLIFICATION_CEILING_EXCEEDED" | "MAX_BURST_DEPTH_EXCEEDED";
}

export interface RetryStormSnapshot {
  readonly profile: typeof STORM_BREAKER_PROFILE;
  readonly state: RetryStormBreakerState;
  readonly retriesInWindow: number;
  readonly retryRatePerSec: number;
  readonly consecutiveBurstDepth: number;
  readonly amplification: number;
  readonly amplificationCeiling: number;
  readonly totalTrips: number;
  readonly cooldownRemainingMs: number;
}

/**
 * Pure parametric retry-storm amplification metric (Claim #37):
 *   amplification = sinh²((couplingGain * retryRatePerSec * burstDepth) / 2)
 * Zero when idle (`retryRatePerSec = 0` or `burstDepth = 0`), strictly increasing
 * with both retry rate and burst depth, and clamped before IEEE-754 overflow.
 */
export function computeRetryStormAmplification(params: {
  readonly retryRatePerSec: number;
  readonly burstDepth: number;
  readonly couplingGain?: number;
}): number {
  const couplingGain = params.couplingGain ?? STORM_BREAKER_DEFAULT_COUPLING_GAIN;
  if (
    typeof params.retryRatePerSec !== "number" ||
    !Number.isFinite(params.retryRatePerSec) ||
    params.retryRatePerSec < 0
  ) {
    throw new Error("retryRatePerSec must be a non-negative finite number.");
  }
  if (
    typeof params.burstDepth !== "number" ||
    !Number.isFinite(params.burstDepth) ||
    params.burstDepth < 0
  ) {
    throw new Error("burstDepth must be a non-negative finite number.");
  }
  if (typeof couplingGain !== "number" || !Number.isFinite(couplingGain) || couplingGain <= 0) {
    throw new Error("couplingGain must be a positive finite number.");
  }
  if (params.retryRatePerSec === 0 || params.burstDepth === 0) return 0;
  const arg = Math.min(
    STORM_BREAKER_MAX_SINH_ARG,
    (couplingGain * params.retryRatePerSec * params.burstDepth) / 2,
  );
  const s = Math.sinh(arg);
  return Number((s * s).toFixed(6));
}

/**
 * Fail-closed parametric retry-storm circuit breaker for P2P retry loops,
 * lane queues, and coordinator workers (Claim #37).
 */
export class RetryStormCircuitBreaker {
  private readonly amplificationCeiling: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly couplingGain: number;
  private readonly maxBurstDepth?: number;

  private state: RetryStormBreakerState = "closed";
  private readonly retryTimestamps: number[] = [];
  private consecutiveBurstDepth = 0;
  private openedAtMs: number | null = null;
  private totalTrips = 0;

  constructor(options?: RetryStormBreakerOptions) {
    const amplificationCeiling = options?.amplificationCeiling ?? STORM_BREAKER_DEFAULT_AMPLIFICATION_CEILING;
    const windowMs = options?.windowMs ?? STORM_BREAKER_DEFAULT_WINDOW_MS;
    const cooldownMs = options?.cooldownMs ?? STORM_BREAKER_DEFAULT_COOLDOWN_MS;
    const couplingGain = options?.couplingGain ?? STORM_BREAKER_DEFAULT_COUPLING_GAIN;
    const maxBurstDepth = options?.maxBurstDepth;

    if (!Number.isFinite(amplificationCeiling) || amplificationCeiling <= 0) {
      throw new Error("amplificationCeiling must be a positive finite number.");
    }
    if (!Number.isSafeInteger(windowMs) || windowMs < 100) {
      throw new Error("windowMs must be a safe integer >= 100.");
    }
    if (!Number.isSafeInteger(cooldownMs) || cooldownMs < 1) {
      throw new Error("cooldownMs must be a positive safe integer.");
    }
    if (!Number.isFinite(couplingGain) || couplingGain <= 0) {
      throw new Error("couplingGain must be a positive finite number.");
    }
    if (maxBurstDepth !== undefined && (!Number.isSafeInteger(maxBurstDepth) || maxBurstDepth < 1)) {
      throw new Error("maxBurstDepth must be a positive safe integer when specified.");
    }

    this.amplificationCeiling = amplificationCeiling;
    this.windowMs = windowMs;
    this.cooldownMs = cooldownMs;
    this.couplingGain = couplingGain;
    this.maxBurstDepth = maxBurstDepth;
  }

  private pruneWindow(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    let firstKeep = 0;
    while (firstKeep < this.retryTimestamps.length && this.retryTimestamps[firstKeep] < cutoff) {
      firstKeep++;
    }
    if (firstKeep > 0) {
      this.retryTimestamps.splice(0, firstKeep);
    }
  }

  private currentRatePerSec(): number {
    return Number((this.retryTimestamps.length / (this.windowMs / 1000)).toFixed(6));
  }

  private currentCooldownRemainingMs(nowMs: number): number {
    if (this.state !== "open" || this.openedAtMs === null) return 0;
    return Math.max(0, this.openedAtMs + this.cooldownMs - nowMs);
  }

  /**
   * Evaluates and records a send/retry attempt. Trips fail-closed as soon as
   * parametric retry amplification meets or exceeds `amplificationCeiling`
   * (or `maxBurstDepth` when configured).
   */
  recordAttempt(params: {
    readonly nowMs: number;
    readonly isRetry: boolean;
    readonly burstDepth?: number;
  }): Readonly<RetryStormDecision> {
    if (typeof params.nowMs !== "number" || !Number.isFinite(params.nowMs) || params.nowMs < 0) {
      throw new Error("nowMs must be a non-negative finite number.");
    }
    if (
      params.burstDepth !== undefined &&
      (!Number.isSafeInteger(params.burstDepth) || params.burstDepth < 0)
    ) {
      throw new Error("burstDepth must be a non-negative safe integer.");
    }

    this.pruneWindow(params.nowMs);

    if (this.state === "open") {
      const remaining = this.currentCooldownRemainingMs(params.nowMs);
      if (remaining > 0) {
        const retryRatePerSec = this.currentRatePerSec();
        const amplification = computeRetryStormAmplification({
          retryRatePerSec,
          burstDepth: this.consecutiveBurstDepth,
          couplingGain: this.couplingGain,
        });
        return Object.freeze({
          profile: STORM_BREAKER_PROFILE,
          allowed: false,
          state: "open",
          tripped: false,
          amplification,
          amplificationCeiling: this.amplificationCeiling,
          retryRatePerSec,
          burstDepth: this.consecutiveBurstDepth,
          cooldownRemainingMs: remaining,
          reason: "CIRCUIT_OPEN",
        });
      }
      this.state = "half_open";
      this.openedAtMs = null;
    }

    if (!params.isRetry) {
      this.consecutiveBurstDepth = 0;
      if (this.state === "half_open") {
        this.state = "closed";
      }
      const retryRatePerSec = this.currentRatePerSec();
      return Object.freeze({
        profile: STORM_BREAKER_PROFILE,
        allowed: true,
        state: this.state,
        tripped: false,
        amplification: 0,
        amplificationCeiling: this.amplificationCeiling,
        retryRatePerSec,
        burstDepth: 0,
        cooldownRemainingMs: 0,
      });
    }

    this.retryTimestamps.push(params.nowMs);
    this.consecutiveBurstDepth =
      params.burstDepth !== undefined ? params.burstDepth : this.consecutiveBurstDepth + 1;

    const retryRatePerSec = this.currentRatePerSec();
    const amplification = computeRetryStormAmplification({
      retryRatePerSec,
      burstDepth: this.consecutiveBurstDepth,
      couplingGain: this.couplingGain,
    });

    const hitBurstCap =
      this.maxBurstDepth !== undefined && this.consecutiveBurstDepth >= this.maxBurstDepth;
    const hitAmplificationCap = amplification >= this.amplificationCeiling;

    if (hitAmplificationCap || hitBurstCap) {
      this.state = "open";
      this.openedAtMs = params.nowMs;
      this.totalTrips++;
      return Object.freeze({
        profile: STORM_BREAKER_PROFILE,
        allowed: false,
        state: "open",
        tripped: true,
        amplification,
        amplificationCeiling: this.amplificationCeiling,
        retryRatePerSec,
        burstDepth: this.consecutiveBurstDepth,
        cooldownRemainingMs: this.cooldownMs,
        reason: hitAmplificationCap ? "AMPLIFICATION_CEILING_EXCEEDED" : "MAX_BURST_DEPTH_EXCEEDED",
      });
    }

    return Object.freeze({
      profile: STORM_BREAKER_PROFILE,
      allowed: true,
      state: this.state,
      tripped: false,
      amplification,
      amplificationCeiling: this.amplificationCeiling,
      retryRatePerSec,
      burstDepth: this.consecutiveBurstDepth,
      cooldownRemainingMs: 0,
    });
  }

  /** Fail-closed variant of `recordAttempt` that throws when the breaker is open or trips. */
  assertAllowed(params: {
    readonly nowMs: number;
    readonly isRetry: boolean;
    readonly burstDepth?: number;
  }): Readonly<RetryStormDecision> {
    const decision = this.recordAttempt(params);
    if (!decision.allowed) {
      throw new Error(
        `Retry storm circuit breaker tripped/open (${decision.reason ?? "CIRCUIT_OPEN"}): amplification=${decision.amplification}, ceiling=${decision.amplificationCeiling}, cooldownRemainingMs=${decision.cooldownRemainingMs}.`,
      );
    }
    return decision;
  }

  /** Records a clean delivery/success, resetting consecutive burst depth and closing a half-open probe. */
  recordSuccess(nowMs: number): Readonly<RetryStormSnapshot> {
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
      throw new Error("nowMs must be a non-negative finite number.");
    }
    this.pruneWindow(nowMs);
    this.consecutiveBurstDepth = 0;
    if (this.state === "half_open") {
      this.state = "closed";
      this.openedAtMs = null;
    }
    return this.snapshot(nowMs);
  }

  snapshot(nowMs: number): Readonly<RetryStormSnapshot> {
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
      throw new Error("nowMs must be a non-negative finite number.");
    }
    this.pruneWindow(nowMs);
    const retryRatePerSec = this.currentRatePerSec();
    const amplification = computeRetryStormAmplification({
      retryRatePerSec,
      burstDepth: this.consecutiveBurstDepth,
      couplingGain: this.couplingGain,
    });
    return Object.freeze({
      profile: STORM_BREAKER_PROFILE,
      state: this.state,
      retriesInWindow: this.retryTimestamps.length,
      retryRatePerSec,
      consecutiveBurstDepth: this.consecutiveBurstDepth,
      amplification,
      amplificationCeiling: this.amplificationCeiling,
      totalTrips: this.totalTrips,
      cooldownRemainingMs: this.currentCooldownRemainingMs(nowMs),
    });
  }

  reset(): void {
    this.state = "closed";
    this.retryTimestamps.length = 0;
    this.consecutiveBurstDepth = 0;
    this.openedAtMs = null;
    this.totalTrips = 0;
  }
}
