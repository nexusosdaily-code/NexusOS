// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Live WebRTC Telemetry → Adaptive GF(2^41) Reed-Solomon & Backpressure Bridge
 * (`WLS_P2P_ADAPTIVE_TELEMETRY/1`).
 *
 * Re-exports the zero-dependency telemetry core and provides end-to-end
 * `WLS_SPECTRAL_CHANNEL/1` Reed-Solomon frame encoding/decoding driven directly
 * by live WebRTC link telemetry.
 */

import {
  decodeAdaptiveChannelFrame,
  encodeAdaptiveChannelFrame,
  type AdaptiveChannelPacket,
  type DecodedAdaptiveChannelPacket,
  type TemporalSlot,
  type TemporalWindowGuard,
} from "./wls-spectral-channel";
import { fromFloat64Array, type LaneFrame } from "./wls-spectral-gap-frames";
import {
  HUB_LANE_IDS,
  decodeHubWavelengthInto,
  packHubWavelengthFromParts,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";
import {
  RS_MAX_PARITY_SYMBOLS,
  TWO_MODE_DEFAULT_ROTATION_41,
  decodeReedSolomonFrame,
  decodeTwoModeBurstProtectedFrames,
  encodeReedSolomonFrame,
  encodeTwoModeBurstProtectedFrames,
} from "./wls-spectral-resilience";
import { LANE_CHECK_SYMBOLS, applyLanePattern, laneCheckParts } from "./wls-lane-hardening";
import {
  P2P_FEC_HARDENED_FRAME_VERSION,
  P2P_FEC_BYTES_PER_SYMBOL,
  P2P_FEC_FRAME_VERSION,
  P2P_FEC_HEADER_BYTES,
  P2P_FEC_MAX_STRIPES,
  P2P_FEC_STRIPE_MAX_BYTES,
  telemetryToChannelCondition,
  type P2PFecFrameKind,
  type PathHistoryPhaseInput,
  type WebRtcLinkTelemetry,
} from "./p2p-adaptive-telemetry-core";

export {
  BLIND_RELAY_BYTES_PER_SYMBOL,
  BLIND_RELAY_CODING_PROFILE,
  BLIND_RELAY_DEFAULT_CACHE_LIMIT,
  BLIND_RELAY_MAX_HOPS,
  BLIND_RELAY_MAX_OPAQUE_BYTES,
  BlindXorRelayNode,
  HERALD_COMMIT_PROFILE,
  HERALD_DEFAULT_TTL_MS,
  HERALD_MAX_FUTURE_SKEW_MS,
  HERALD_MAX_TTL_MS,
  HERALD_MIN_TTL_MS,
  LOSSLESS_SLIDING_WINDOW_PROFILE,
  LOSSLESS_WINDOW_DEFAULT_SIZE,
  LOSSLESS_WINDOW_MAX_SIZE,
  LosslessWindowReceiver,
  LosslessWindowSender,
  combineBlindRelayChunks,
  createQ51HeraldCommit,
  decodeStandingWaveProtectedChunk,
  encodeStandingWaveProtectedChunk,
  packBlindRelayChunkFrame,
  recoverBlindRelayPeerChunk,
  respondToQ51HeraldCommit,
  unpackBlindRelayChunkFrame,
  verifyQ51HeraldAck,
  verifyQ51HeraldCommit,
  type BlindRelayChunkFrame,
  type BlindRelayCodedFrame,
  type BlindRelayConstituentMeta,
  type BlindRelayRecoveryResult,
  type BlindXorRelayNodeOptions,
  type BlindXorRelayNodeStats,
  type DecodedStandingWaveChunk,
  type LosslessWindowReceiveResult,
  type LosslessWindowReceiveStatus,
  type LosslessWindowReceiverOptions,
  type LosslessWindowSenderOptions,
  type Q51HeraldAck,
  type Q51HeraldCommit,
  type Q51HeraldSessionParams,
  type Q51HeraldedSessionCommitResult,
  type StandingWaveProtectedChunk,
} from "./wls-spectral-resilience";
export {
  STANDING_WAVE_LATCH_PROFILE,
  StandingWaveAckLatch,
  deriveChunkHilbertTuple,
  isStandingWavePair,
  mirrorHilbertTuple,
  type StandingWaveAckResult,
  type StandingWaveLatchEntry,
  type StandingWaveLatchOptions,
  type StandingWaveLatchResult,
  type StandingWaveLatchStats,
} from "./wls-spectral-gap-tuples";
export {
  BrowserStorageQ51CheckpointStore,
  MemoryQ51CheckpointStore,
  Q51CheckpointLatch,
  Q51_CHECKPOINT_BYTES_PER_WORD,
  Q51_CHECKPOINT_INITIAL_ANCHOR,
  Q51_CHECKPOINT_PROFILE,
  WaveVaultQ51ResumeController,
  advanceQ51CheckpointMerkleAnchor,
  computeQ51CheckpointDigest,
  createQ51Checkpoint,
  deserializeQ51Checkpoint,
  serializeQ51Checkpoint,
  verifyQ51Checkpoint,
  type Q51CheckpointLatchConfig,
  type Q51CheckpointParityState,
  type Q51CheckpointRecord,
  type Q51CheckpointStore,
  type Q51CheckpointSubsystem,
} from "./wls-spectral-gap-frames";

export {
  COMB_BUFFER_BUDGET_PROFILE,
  COMB_DEFAULT_SLICE_BYTES,
  CombLaneBufferBudget,
  ConservedLaneQueue,
  QUARANTINE_DEFAULT_CAPACITY,
  QUARANTINE_LANE_IDS,
  QUARANTINE_LANE_MAX,
  QUARANTINE_LANE_MIN,
  QUARANTINE_LANE_PROFILE,
  QUEUE_CONSERVATION_PROFILE,
  QuarantineBandRouter,
  assertSessionCoherenceBound,
  computeCombBufferCapacity,
  isQuarantineLaneId,
  selectQuarantineLane,
  validateSessionCoherenceBound,
  verifyQueueConservation,
  type CoherenceValidationResult,
  type CombAllocationResult,
  type CombBufferSnapshot,
  type CombLaneUsage,
  type QuarantineEntryInput,
  type QuarantineLaneId,
  type QuarantineReason,
  type QuarantineRecord,
  type QueueConservationCheckResult,
  type QueueConservationSnapshot,
  type SessionCoherenceWindow,
} from "./wls-spectral-channel";

export {
  ANTI_HERD_SPACING_PROFILE,
  COHERENCE_BOUND_PROFILE,
  COHERENCE_DEFAULT_FUTURE_SKEW_MS,
  COHERENCE_MAX_TTL_MS,
  COHERENCE_T2_T1_MAX_RATIO,
  P2P_ADAPTIVE_FEC_VERSION,
  P2P_ADAPTIVE_TELEMETRY_PROFILE,
  P2P_BLIND_RELAY_CODING_VERSION,
  P2P_DEFAULT_SQUEEZING_LEVEL,
  P2P_DISPERSION_INTERACTION_COUPLING,
  P2P_FEC_BYTES_PER_SYMBOL,
  P2P_FEC_FRAME_VERSION,
  P2P_FEC_HEADER_BYTES,
  P2P_FEC_MAX_STRIPES,
  P2P_FEC_PROFILE,
  P2P_FEC_STRIPE_MAX_BYTES,
  P2P_HERALD_COMMIT_VERSION,
  P2P_HERALD_DEFAULT_TIMEOUT_MS,
  P2P_HYPERBOLIC_BASE_R_SCALE,
  P2P_HYPERBOLIC_MAX_R,
  P2P_HYPERBOLIC_RETRANSMIT_R_SCALE,
  P2P_PACING_HIGH_WATER_MAX_BYTES,
  P2P_PACING_HIGH_WATER_MIN_BYTES,
  P2P_PACING_LOW_WATER_MAX_BYTES,
  P2P_PACING_LOW_WATER_MIN_BYTES,
  P2P_SUPPORTED_SQUEEZING_PROFILES,
  P2P_UNIFIED_COST_WEIGHTS,
  PATH_PHASE_CONSTANTS,
  STORM_BREAKER_DEFAULT_AMPLIFICATION_CEILING,
  STORM_BREAKER_DEFAULT_COOLDOWN_MS,
  STORM_BREAKER_DEFAULT_COUPLING_GAIN,
  STORM_BREAKER_DEFAULT_WINDOW_MS,
  STORM_BREAKER_PROFILE,
  RetryStormCircuitBreaker,
  advancePathHistoryPhase,
  assertFreshPeerTelemetry,
  checkPeerTelemetryCoherence,
  computeBogoliubovDispersionThrottle,
  computeHyperbolicStressWeight,
  computePathHistoryPhase,
  computeRepulsiveRetryDelayMs,
  computeRetryStormAmplification,
  computeSmoothDispersionPacing,
  computeUnifiedRoutingPotential,
  extractWebRtcTelemetry,
  isP2PFecFrame,
  negotiateP2PResilienceProfile,
  recommendP2PAdaptiveTelemetry,
  recommendSqueezingLevelForTelemetry,
  recommendTurnRelayAction,
  scheduleAntiHerdReconnectBatch,
  telemetryToChannelCondition,
  type AdaptiveDensityMode,
  type AdaptiveResiliencePolicy,
  type ChannelCondition,
  type ChannelHopKind,
  type CoherenceRejectionReason,
  type P2PAdaptiveFecState,
  type P2PAdaptiveTelemetrySnapshot,
  type P2PFecFrameKind,
  type P2PNegotiatedResilienceProfile,
  type P2PResilienceCapabilityOffer,
  type P2PSqueezingLevel,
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
  type SmoothDispersionPacing,
  type TurnRelayRecommendation,
  type UnifiedRoutingPotential,
  type WebRtcLinkTelemetry,
} from "./p2p-adaptive-telemetry-core";

const FEC_LANE = HUB_LANE_IDS.P2P_FILE_SHARING;
const FEC_UNPACK_SCRATCH = new Uint32Array(4);
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export interface DecodedP2PFecStripe {
  readonly kind: P2PFecFrameKind;
  readonly chunkIndex: number;
  readonly stripeIndex: number;
  readonly stripeCount: number;
  readonly parityCount: number;
  readonly bytes: Uint8Array;
  readonly correctedSymbolErrors: number;
  readonly correctedErasures: number;
  readonly hammingCorrectedBits: number;
}

/**
 * Encodes a P2P chunk (raw 16 KiB binary chunk or already PQ-encrypted wire frame)
 * into one or more bounded `WLSF` binary stripes protected by systematic GF(2^41)
 * Reed-Solomon parity wavelengths on `HUB_LANE_IDS.P2P_FILE_SHARING` (Lane 2).
 */
export function encodeP2PFecStripes(params: {
  readonly kind: P2PFecFrameKind;
  readonly chunkIndex: number;
  readonly payload: Uint8Array;
  readonly paritySymbols: number;
  /** Both peers negotiated lane hardening: lane-bound symbols plus whole-stripe checks. */
  readonly hardened?: boolean;
}): ArrayBuffer[] {
  const { kind, chunkIndex, payload, paritySymbols, hardened = false } = params;
  if (kind !== 0 && kind !== 1) throw new Error("Invalid P2P FEC frame kind");
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 0xffffffff) {
    throw new Error("Invalid P2P FEC chunk index");
  }
  if (!Number.isInteger(paritySymbols) || paritySymbols < 1 || paritySymbols > RS_MAX_PARITY_SYMBOLS) {
    throw new Error(`Invalid P2P FEC parity count: ${paritySymbols}`);
  }
  if (payload.byteLength === 0) throw new Error("P2P FEC payload must be non-empty");
  const stripeCount = Math.ceil(payload.byteLength / P2P_FEC_STRIPE_MAX_BYTES);
  if (stripeCount > P2P_FEC_MAX_STRIPES) {
    throw new Error(`P2P FEC payload exceeds maximum stripe count (${P2P_FEC_MAX_STRIPES})`);
  }

  const out: ArrayBuffer[] = [];
  for (let stripeIndex = 0; stripeIndex < stripeCount; stripeIndex++) {
    const start = stripeIndex * P2P_FEC_STRIPE_MAX_BYTES;
    const end = Math.min(payload.byteLength, start + P2P_FEC_STRIPE_MAX_BYTES);
    const slice = payload.subarray(start, end);
    const stripeByteLength = slice.byteLength;
    const dataSymbols = Math.ceil(stripeByteLength / P2P_FEC_BYTES_PER_SYMBOL);

    const checkSymbols = hardened ? LANE_CHECK_SYMBOLS : 0;
    const dataView = new Float64Array(dataSymbols + checkSymbols);
    for (let sym = 0; sym < dataSymbols; sym++) {
      const off = sym * P2P_FEC_BYTES_PER_SYMBOL;
      const b0 = slice[off] ?? 0;
      const b1 = slice[off + 1] ?? 0;
      const b2 = slice[off + 2] ?? 0;
      const b3 = slice[off + 3] ?? 0;
      const b4 = slice[off + 4] ?? 0;
      const dLo = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
      const dHi = b4 & 0xff;
      dataView[sym] = packHubWavelengthFromParts(FEC_LANE, dLo, dHi);
    }

    if (hardened) {
      laneCheckParts(FEC_LANE, `fec|${kind}|${chunkIndex}|${stripeIndex}|${stripeCount}`, slice)
        .forEach(([lo, hi], i) => { dataView[dataSymbols + i] = packHubWavelengthFromParts(FEC_LANE, lo, hi); });
    }

    const laneFrame = fromFloat64Array(FEC_LANE, dataView);
    const protectedRs = encodeReedSolomonFrame(laneFrame, paritySymbols);
    const protectedWavelengths = protectedRs.frame.wavelengths;
    const totalSymbols = dataSymbols + checkSymbols + paritySymbols;
    // The frame's own array may be shared; bind a private copy to the lane.
    const wire = hardened ? Float64Array.from(protectedWavelengths) : protectedWavelengths;
    if (hardened) applyLanePattern(FEC_LANE, wire as Float64Array);

    const buf = new ArrayBuffer(P2P_FEC_HEADER_BYTES + totalSymbols * Float64Array.BYTES_PER_ELEMENT);
    const headerBytes = new Uint8Array(buf, 0, 8);
    headerBytes[0] = 0x57; // 'W'
    headerBytes[1] = 0x4c; // 'L'
    headerBytes[2] = 0x53; // 'S'
    headerBytes[3] = 0x46; // 'F'
    headerBytes[4] = hardened ? P2P_FEC_HARDENED_FRAME_VERSION : P2P_FEC_FRAME_VERSION;
    headerBytes[5] = kind;
    headerBytes[6] = FEC_LANE;
    headerBytes[7] = paritySymbols;

    const dv = new DataView(buf);
    dv.setUint32(8, chunkIndex, true);
    dv.setUint16(12, stripeIndex, true);
    dv.setUint16(14, stripeCount, true);
    dv.setUint32(16, stripeByteLength, true);
    dv.setUint16(20, dataSymbols, true);
    dv.setUint16(22, 0, true);

    if (IS_LITTLE_ENDIAN) {
      new Float64Array(buf, P2P_FEC_HEADER_BYTES, totalSymbols).set(wire);
    } else {
      for (let i = 0; i < totalSymbols; i++) {
        dv.setFloat64(P2P_FEC_HEADER_BYTES + i * 8, wire[i], true);
      }
    }
    out.push(buf);
  }
  return out;
}

/**
 * Decodes and recovers one inbound `WLSF` binary stripe using GF(2^41) Reed-Solomon
 * error/erasure recovery and per-wavelength Hamming(47,41) recovery. Fails closed if
 * header bounds are violated or combined errors + erasures exceed `2*e + s <= parityCount`.
 */
export function decodeP2PFecStripe(
  frame: ArrayBuffer,
  options: { readonly hardened?: boolean } = {},
): DecodedP2PFecStripe {
  const hardened = options.hardened === true;
  if (!(frame instanceof ArrayBuffer) || frame.byteLength < P2P_FEC_HEADER_BYTES) {
    throw new Error("Malformed P2P FEC stripe: truncated header");
  }
  const header = new Uint8Array(frame, 0, 8);
  if (header[0] !== 0x57 || header[1] !== 0x4c || header[2] !== 0x53 || header[3] !== 0x46) {
    throw new Error("Malformed P2P FEC stripe: invalid magic");
  }
  // Exactly the negotiated version: a hardened session never accepts an unbound stripe.
  if (header[4] !== (hardened ? P2P_FEC_HARDENED_FRAME_VERSION : P2P_FEC_FRAME_VERSION)) {
    throw new Error(`Unsupported P2P FEC stripe version: ${header[4]}`);
  }
  const kind = header[5];
  if (kind !== 0 && kind !== 1) {
    throw new Error(`Invalid P2P FEC stripe kind: ${kind}`);
  }
  const laneId = header[6];
  if (laneId !== FEC_LANE) {
    throw new Error(`Invalid P2P FEC lane: ${laneId}`);
  }
  const parityCount = header[7];
  if (parityCount < 1 || parityCount > RS_MAX_PARITY_SYMBOLS) {
    throw new Error(`Invalid P2P FEC parity count: ${parityCount}`);
  }

  const dv = new DataView(frame);
  const chunkIndex = dv.getUint32(8, true);
  const stripeIndex = dv.getUint16(12, true);
  const stripeCount = dv.getUint16(14, true);
  const stripeByteLength = dv.getUint32(16, true);
  const dataSymbols = dv.getUint16(20, true);
  const reserved = dv.getUint16(22, true);

  if (reserved !== 0) {
    throw new Error("Malformed P2P FEC stripe: non-zero reserved field");
  }
  if (stripeCount < 1 || stripeCount > P2P_FEC_MAX_STRIPES || stripeIndex >= stripeCount) {
    throw new Error("Malformed P2P FEC stripe: invalid stripe bounds");
  }
  if (stripeByteLength < 1 || stripeByteLength > P2P_FEC_STRIPE_MAX_BYTES) {
    throw new Error("Malformed P2P FEC stripe: invalid byte length");
  }
  const expectedDataSymbols = Math.ceil(stripeByteLength / P2P_FEC_BYTES_PER_SYMBOL);
  if (dataSymbols !== expectedDataSymbols) {
    throw new Error("Malformed P2P FEC stripe: symbol count mismatch");
  }

  const protectedSymbols = dataSymbols + (hardened ? LANE_CHECK_SYMBOLS : 0);
  const totalSymbols = protectedSymbols + parityCount;
  const expectedBytes = P2P_FEC_HEADER_BYTES + totalSymbols * Float64Array.BYTES_PER_ELEMENT;
  if (frame.byteLength !== expectedBytes) {
    throw new Error("Malformed P2P FEC stripe: unexpected buffer length");
  }

  let wavelengths: Float64Array;
  if (IS_LITTLE_ENDIAN) {
    wavelengths = new Float64Array(frame, P2P_FEC_HEADER_BYTES, totalSymbols);
  } else {
    wavelengths = new Float64Array(totalSymbols);
    for (let i = 0; i < totalSymbols; i++) {
      wavelengths[i] = dv.getFloat64(P2P_FEC_HEADER_BYTES + i * 8, true);
    }
  }

  let unboundBitRepairs = 0;
  if (hardened) {
    // Never rewrite the caller's buffer.
    wavelengths = Float64Array.from(wavelengths);
    unboundBitRepairs = applyLanePattern(FEC_LANE, wavelengths);
  }

  const recovery = decodeReedSolomonFrame({
    laneId: FEC_LANE,
    dataLength: protectedSymbols,
    parityCount,
    wavelengths,
  });

  const recoveredWavelengths = recovery.frame.wavelengths;
  const bytes = new Uint8Array(stripeByteLength);
  for (let sym = 0; sym < dataSymbols; sym++) {
    decodeHubWavelengthInto(recoveredWavelengths[sym], FEC_UNPACK_SCRATCH, 0);
    const dLo = FEC_UNPACK_SCRATCH[1];
    const dHi = FEC_UNPACK_SCRATCH[2];
    const off = sym * P2P_FEC_BYTES_PER_SYMBOL;
    if (off < stripeByteLength) bytes[off] = dLo & 0xff;
    if (off + 1 < stripeByteLength) bytes[off + 1] = (dLo >>> 8) & 0xff;
    if (off + 2 < stripeByteLength) bytes[off + 2] = (dLo >>> 16) & 0xff;
    if (off + 3 < stripeByteLength) bytes[off + 3] = (dLo >>> 24) & 0xff;
    if (off + 4 < stripeByteLength) bytes[off + 4] = dHi & 0xff;
  }

  if (hardened) {
    const expected = laneCheckParts(FEC_LANE, `fec|${kind}|${chunkIndex}|${stripeIndex}|${stripeCount}`, bytes);
    expected.forEach(([lo, hi], i) => {
      decodeHubWavelengthInto(recoveredWavelengths[dataSymbols + i], FEC_UNPACK_SCRATCH, 0);
      if (FEC_UNPACK_SCRATCH[1] !== lo || FEC_UNPACK_SCRATCH[2] !== hi) {
        throw new Error("P2P FEC stripe failed its lane check");
      }
    });
  }

  return Object.freeze({
    kind,
    chunkIndex,
    stripeIndex,
    stripeCount,
    parityCount,
    bytes,
    correctedSymbolErrors: recovery.correctedSymbolErrors,
    correctedErasures: recovery.correctedErasures,
    hammingCorrectedBits: recovery.hammingCorrectedBits + unboundBitRepairs,
  });
}

/**
 * Encodes a typed `LaneFrame<L>` with live WebRTC-telemetry-driven GF(2^41)
 * Reed-Solomon parity, Layer 2 temporal framing, and deterministic hop/retry
 * path-history phase metadata (Claim #14) without mutating the 51-bit payload.
 */
export function encodeAdaptiveTelemetryFrame<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  slot: TemporalSlot,
  telemetry: WebRtcLinkTelemetry,
  options?: {
    readonly minParity?: number;
    readonly maxParity?: number;
    readonly pathPhase?: PathHistoryPhaseInput;
  },
): AdaptiveChannelPacket<L> {
  const condition = telemetryToChannelCondition(telemetry);
  const pathPhase = options?.pathPhase ?? {
    directHops: telemetry.relayUsed ? 0 : 1,
    turnRelayHops: telemetry.relayUsed ? 1 : 0,
    retryCount: 0,
  };
  return encodeAdaptiveChannelFrame(frame, slot, condition, {
    ...options,
    pathPhase,
  });
}

/**
 * Decodes and recovers a WebRTC-telemetry-driven adaptive Reed-Solomon frame,
 * verifying temporal freshness/replay and SHA-256 packet anchor.
 */
export function decodeAdaptiveTelemetryFrame<L extends HubActiveLaneId>(
  packet: AdaptiveChannelPacket<L>,
  nowMs: number,
  options?: { readonly guard?: TemporalWindowGuard; readonly maxFutureSkewMs?: number },
): DecodedAdaptiveChannelPacket<L> {
  return decodeAdaptiveChannelFrame(packet, nowMs, options);
}

export interface P2PTwoModeChunkPair {
  readonly kind: P2PFecFrameKind;
  readonly chunkIndexA: number;
  readonly chunkIndexB: number;
  readonly byteLengthA: number;
  readonly byteLengthB: number;
  readonly dataSymbols: number;
  readonly paritySymbols: number;
  readonly rotation: number;
  readonly interleavedWavelengths: Float64Array;
}

export interface DecodedP2PTwoModeChunkPair {
  readonly kind: P2PFecFrameKind;
  readonly chunkIndexA: number;
  readonly chunkIndexB: number;
  readonly chunkA: Uint8Array;
  readonly chunkB: Uint8Array;
  readonly correctedErasures: number;
  readonly correctedSymbolErrors: number;
  readonly hammingCorrectedBits: number;
}

function packBytesToLane2Frame(bytes: Uint8Array, dataSymbols: number): LaneFrame<typeof FEC_LANE> {
  const view = new Float64Array(dataSymbols);
  for (let sym = 0; sym < dataSymbols; sym++) {
    const off = sym * P2P_FEC_BYTES_PER_SYMBOL;
    const b0 = bytes[off] ?? 0;
    const b1 = bytes[off + 1] ?? 0;
    const b2 = bytes[off + 2] ?? 0;
    const b3 = bytes[off + 3] ?? 0;
    const b4 = bytes[off + 4] ?? 0;
    const dLo = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    const dHi = b4 & 0xff;
    view[sym] = packHubWavelengthFromParts(FEC_LANE, dLo, dHi);
  }
  return fromFloat64Array(FEC_LANE, view);
}

function unpackLane2FrameToBytes(
  frame: LaneFrame<typeof FEC_LANE>,
  byteLength: number,
): Uint8Array {
  const out = new Uint8Array(byteLength);
  for (let sym = 0; sym < frame.length; sym++) {
    decodeHubWavelengthInto(frame.wavelengths[sym], FEC_UNPACK_SCRATCH, 0);
    const dLo = FEC_UNPACK_SCRATCH[1];
    const dHi = FEC_UNPACK_SCRATCH[2];
    const off = sym * P2P_FEC_BYTES_PER_SYMBOL;
    if (off < byteLength) out[off] = dLo & 0xff;
    if (off + 1 < byteLength) out[off + 1] = (dLo >>> 8) & 0xff;
    if (off + 2 < byteLength) out[off + 2] = (dLo >>> 16) & 0xff;
    if (off + 3 < byteLength) out[off + 3] = (dLo >>> 24) & 0xff;
    if (off + 4 < byteLength) out[off + 4] = dHi & 0xff;
  }
  return out;
}

/**
 * Mixes two adjacent P2P chunks (up to `P2P_FEC_STRIPE_MAX_BYTES` each) via
 * invertible two-mode Boolean mixing + systematic `GF(2^41)` Reed-Solomon
 * parity on Lane 2, interleaved so a single contiguous burst up to
 * `2 * paritySymbols` symbols splits across the coupled pair instead of wiping
 * out either chunk.
 */
export function encodeP2PTwoModeChunkPair(params: {
  readonly kind: P2PFecFrameKind;
  readonly chunkIndexA: number;
  readonly chunkA: Uint8Array;
  readonly chunkIndexB: number;
  readonly chunkB: Uint8Array;
  readonly paritySymbols: number;
  readonly rotation?: number;
}): P2PTwoModeChunkPair {
  const { kind, chunkIndexA, chunkA, chunkIndexB, chunkB, paritySymbols } = params;
  if (kind !== 0 && kind !== 1) throw new Error("Invalid P2P two-mode frame kind");
  if (
    !Number.isInteger(chunkIndexA) ||
    chunkIndexA < 0 ||
    chunkIndexA > 0xffffffff ||
    !Number.isInteger(chunkIndexB) ||
    chunkIndexB < 0 ||
    chunkIndexB > 0xffffffff
  ) {
    throw new Error("Invalid P2P two-mode chunk index");
  }
  if (!Number.isInteger(paritySymbols) || paritySymbols < 1 || paritySymbols > RS_MAX_PARITY_SYMBOLS) {
    throw new Error(`Invalid P2P two-mode parity count: ${paritySymbols}`);
  }
  if (
    chunkA.byteLength === 0 ||
    chunkB.byteLength === 0 ||
    chunkA.byteLength > P2P_FEC_STRIPE_MAX_BYTES ||
    chunkB.byteLength > P2P_FEC_STRIPE_MAX_BYTES
  ) {
    throw new Error(`P2P two-mode chunks must be 1..${P2P_FEC_STRIPE_MAX_BYTES} bytes each`);
  }

  const maxBytes = Math.max(chunkA.byteLength, chunkB.byteLength);
  const dataSymbols = Math.ceil(maxBytes / P2P_FEC_BYTES_PER_SYMBOL);
  const frameA = packBytesToLane2Frame(chunkA, dataSymbols);
  const frameB = packBytesToLane2Frame(chunkB, dataSymbols);
  const rotation = params.rotation ?? TWO_MODE_DEFAULT_ROTATION_41;
  const paired = encodeTwoModeBurstProtectedFrames(frameA, frameB, paritySymbols, { rotation });

  return Object.freeze({
    kind,
    chunkIndexA,
    chunkIndexB,
    byteLengthA: chunkA.byteLength,
    byteLengthB: chunkB.byteLength,
    dataSymbols,
    paritySymbols,
    rotation: paired.rotation,
    interleavedWavelengths: paired.interleavedWavelengths,
  });
}

/**
 * Recovers and unmixes two adjacent P2P chunks from an interleaved two-mode
 * burst-protected pair, failing closed on invalid bounds or excess corruption.
 */
export function decodeP2PTwoModeChunkPair(
  pair: Omit<P2PTwoModeChunkPair, "interleavedWavelengths"> & {
    readonly interleavedWavelengths: ArrayLike<number | null | undefined>;
  },
): DecodedP2PTwoModeChunkPair {
  if (pair.kind !== 0 && pair.kind !== 1) throw new Error("Invalid P2P two-mode frame kind");
  if (
    pair.byteLengthA < 1 ||
    pair.byteLengthA > P2P_FEC_STRIPE_MAX_BYTES ||
    pair.byteLengthB < 1 ||
    pair.byteLengthB > P2P_FEC_STRIPE_MAX_BYTES
  ) {
    throw new Error("Invalid P2P two-mode chunk byte lengths");
  }
  const expectedSymbols = Math.ceil(Math.max(pair.byteLengthA, pair.byteLengthB) / P2P_FEC_BYTES_PER_SYMBOL);
  if (pair.dataSymbols !== expectedSymbols) {
    throw new Error("P2P two-mode symbol count mismatch");
  }

  const recovered = decodeTwoModeBurstProtectedFrames({
    laneId: FEC_LANE,
    dataLength: pair.dataSymbols,
    parityCount: pair.paritySymbols,
    interleavedWavelengths: pair.interleavedWavelengths,
    rotation: pair.rotation,
  });

  return Object.freeze({
    kind: pair.kind,
    chunkIndexA: pair.chunkIndexA,
    chunkIndexB: pair.chunkIndexB,
    chunkA: unpackLane2FrameToBytes(recovered.frameA, pair.byteLengthA),
    chunkB: unpackLane2FrameToBytes(recovered.frameB, pair.byteLengthB),
    correctedErasures: recovered.correctedErasures,
    correctedSymbolErrors: recovered.correctedSymbolErrors,
    hammingCorrectedBits: recovered.hammingCorrectedBits,
  });
}
