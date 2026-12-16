// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Typed Zero-Copy Spectral-Gap Frames (`WLS_SPECTRAL_GAP_FRAMES/1`).
 *
 * Promotes the frozen 51-bit spectral-gap coordinate space (`WLS_SPECTRAL_GAP/1`)
 * and 16-lane Hamming-protected Multi-Lane Hub (`WLS_SPECTRAL_GAP/2`) into
 * compile-time lane-enforced, zero-copy `Float64Array` primitives with
 * deterministic SHA-256 Merkle anchors.
 *
 * Security and compatibility boundaries:
 * - Strictly built over the frozen `WLS_SPECTRAL_GAP/1` and `WLS_SPECTRAL_GAP/2`
 *   codecs without altering any wire encoding, CE128 address, or PQ envelope.
 * - Encoding, lane isolation, and structural anchoring ONLY — NEVER a cipher.
 *   Confidentiality, authenticity, and integrity remain 100% owned by X-Wing
 *   (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.
 * - Lane 5 (FINANCIAL_RECEIPT) remains strictly non-executing and ledger-gated.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import {
  pack51BitsToWavelength,
  packSpectralGap,
  unpackSpectralGap,
  unpackWavelengthTo51Bits,
  type UnpackedSpectralGap,
} from "./wls-spectral-gap";
import {
  HUB_KEY_CHECK_WAVELENGTH_COUNT,
  HUB_LANE_IDS,
  SPECTRAL_GAP_V2_PROFILE,
  decodeHubKeyCheck,
  decodeHubTextFrame,
  encodeHubKeyCheck,
  encodeHubTextFrame,
  getHubLaneDescriptor,
  isActiveHubLaneId,
  packHubWavelength,
  unpackHubWavelength,
  type HubActiveLaneId,
  type HubLaneDescriptor,
  type HubVisibility,
  type UnpackedHubWavelength,
} from "./wls-spectral-gap-v2";

export const SPECTRAL_GAP_FRAME_PROFILE = "WLS_SPECTRAL_GAP_FRAMES/1" as const;
export const SPECTRAL_GAP_MERKLE_PROFILE = "WLS_SPECTRAL_GAP_MERKLE/1" as const;
export const SPECTRAL_GAP_FRAME_MAX_LENGTH = 65_536;
export const SPECTRAL_GAP_BUFFER_MAX_FRAMES = 4_096;

// 8-byte ASCII magic "WLSGF001" (naturally 8-byte aligned for Float64Array views).
const BUFFER_MAGIC = Uint8Array.of(0x57, 0x4c, 0x53, 0x47, 0x46, 0x30, 0x30, 0x31);
const BUFFER_HEADER_BYTES = 16; // 8-byte magic + 4-byte frameCount + 4-byte reserved(0)
const BUFFER_ENTRY_BYTES = 8; // 4-byte laneId + 4-byte wavelengthCount

const UTF8 = new TextEncoder();
const FRAME_ANCHOR_DOMAIN = UTF8.encode("WLS_SPECTRAL_GAP_FRAME_ANCHOR/1\0");
const MERKLE_LEAF_DOMAIN = UTF8.encode("WLS_SPECTRAL_GAP_LEAF/1\0");
const MERKLE_NODE_DOMAIN = UTF8.encode("WLS_SPECTRAL_GAP_NODE/1\0");
const SEQUENCE_LEAF_DOMAIN = UTF8.encode("WLS_SPECTRAL_GAP_SEQ_LEAF/1\0");

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export type SpectralGapFrameErrorCode =
  | "OFF_GRID_WAVELENGTH"
  | "RESERVED_LANE"
  | "LANE_MISMATCH"
  | "INVALID_FRAME"
  | "BUFFER_BOUNDS"
  | "MERKLE_INVALID";

export class SpectralGapFrameError extends Error {
  readonly code: SpectralGapFrameErrorCode;

  constructor(code: SpectralGapFrameErrorCode, message: string) {
    super(message);
    this.name = "SpectralGapFrameError";
    this.code = code;
  }
}

// ── Branded Primitives ───────────────────────────────────────────────────

declare const SPECTRAL_GAP_VALUE_BRAND: unique symbol;
declare const LANE_WAVELENGTH_BRAND: unique symbol;
declare const LANE_FRAME_BRAND: unique symbol;

/** Runtime marker symbol used alongside full lane verification so plain objects cannot spoof a LaneFrame. */
const LANE_FRAME_RUNTIME_TAG = Symbol.for("nexus.wls.spectral-gap.lane-frame.v1");

/**
 * Branded 51-bit exact IEEE-754 binary64 spectral-gap coordinate in [380, 780) nm.
 * Guaranteed to sit on an exact `WLS_SPECTRAL_GAP/1` grid point.
 */
export type SpectralGapValue = number & {
  readonly [SPECTRAL_GAP_VALUE_BRAND]: "WLS_SPECTRAL_GAP/1";
};

/**
 * Branded `WLS_SPECTRAL_GAP/2` wavelength coordinate statically bound to active lane `L`.
 */
export type LaneWavelength<L extends HubActiveLaneId = HubActiveLaneId> = SpectralGapValue & {
  readonly [LANE_WAVELENGTH_BRAND]: L;
};

/** Text-capable Hub lanes (excludes Key Control lane 0 and Extended Escape lane 15). */
export type HubTextLaneId = Exclude<
  HubActiveLaneId,
  typeof HUB_LANE_IDS.KEY_CONTROL | typeof HUB_LANE_IDS.EXTENDED_LANE
>;

/**
 * Contiguous zero-copy `Float64Array` frame statically and dynamically bound to lane `L`.
 */
export interface LaneFrame<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly [LANE_FRAME_BRAND]: L;
  readonly [LANE_FRAME_RUNTIME_TAG]: true;
  readonly profile: typeof SPECTRAL_GAP_V2_PROFILE;
  readonly laneId: L;
  readonly lane: HubLaneDescriptor;
  readonly wavelengths: Float64Array;
  readonly length: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly correctedErrors: number;
}

export interface UnpackedLaneFrame<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof SPECTRAL_GAP_V2_PROFILE;
  readonly laneId: L;
  readonly lane: HubLaneDescriptor;
  readonly data41: readonly bigint[];
  readonly correctedErrors: number;
  readonly correctedPositions: readonly (number | null)[];
}

export interface SpectralMerkleAnchor {
  readonly profile: typeof SPECTRAL_GAP_MERKLE_PROFILE;
  readonly root: string;
  readonly leafCount: number;
  readonly leafHashes: readonly string[];
  readonly totalWavelengths: number;
  readonly laneIds: readonly HubActiveLaneId[];
  proof(index: number): string[];
}

// ── SpectralGapValue Constructors & Guards ───────────────────────────────

/**
 * Validates that `nm` sits on an exact 51-bit `WLS_SPECTRAL_GAP/1` grid point
 * and returns it branded as `SpectralGapValue`. Fails closed on any off-grid,
 * non-finite, or out-of-range number.
 */
export function asSpectralGapValue(nm: number): SpectralGapValue {
  try {
    unpackSpectralGap(nm);
  } catch (err) {
    throw new SpectralGapFrameError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Wavelength is not on the 51-bit spectral-gap grid.",
    );
  }
  return nm as SpectralGapValue;
}

/** Non-throwing runtime guard for `SpectralGapValue`. */
export function isSpectralGapValue(value: unknown): value is SpectralGapValue {
  if (typeof value !== "number") return false;
  try {
    unpackSpectralGap(value);
    return true;
  } catch {
    return false;
  }
}

export function packSpectralGapValue(bin: number, gapValue: bigint): SpectralGapValue {
  try {
    return packSpectralGap(bin, gapValue) as SpectralGapValue;
  } catch (err) {
    throw new SpectralGapFrameError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Invalid spectral-gap coordinates.",
    );
  }
}

export function pack51BitsToSpectralGapValue(value: bigint): SpectralGapValue {
  try {
    return pack51BitsToWavelength(value) as SpectralGapValue;
  } catch (err) {
    throw new SpectralGapFrameError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Invalid 51-bit spectral-gap value.",
    );
  }
}

export function unpackSpectralGapValue(value: SpectralGapValue): UnpackedSpectralGap {
  try {
    return unpackSpectralGap(value);
  } catch (err) {
    throw new SpectralGapFrameError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Wavelength is not on the 51-bit spectral-gap grid.",
    );
  }
}

export function unpackSpectralGapValueTo51Bits(value: SpectralGapValue): bigint {
  try {
    return unpackWavelengthTo51Bits(value);
  } catch (err) {
    throw new SpectralGapFrameError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Wavelength is not on the 51-bit spectral-gap grid.",
    );
  }
}

// ── LaneWavelength<L> Constructors & Guards ──────────────────────────────

function assertActiveLane<L extends HubActiveLaneId>(laneId: L): HubLaneDescriptor {
  if (!isActiveHubLaneId(laneId)) {
    throw new SpectralGapFrameError(
      "RESERVED_LANE",
      `Lane ${String(laneId)} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`,
    );
  }
  return getHubLaneDescriptor(laneId);
}

/**
 * Packs a 41-bit payload into a Hamming(47,41)-protected wavelength branded to lane `L`.
 */
export function packLaneWavelength<L extends HubActiveLaneId>(
  laneId: L,
  data41: bigint,
): LaneWavelength<L> {
  assertActiveLane(laneId);
  try {
    return packHubWavelength(laneId, data41) as LaneWavelength<L>;
  } catch (err) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      err instanceof Error ? err.message : "Failed to pack lane wavelength.",
    );
  }
}

/**
 * Validates that `nm` is an exact on-grid `WLS_SPECTRAL_GAP/2` wavelength
 * belonging strictly to `expectedLaneId`. Fails closed on mismatched lanes,
 * reserved lanes, uncorrectable Hamming errors, or off-grid numbers.
 */
export function asLaneWavelength<L extends HubActiveLaneId>(
  nm: number,
  expectedLaneId: L,
): LaneWavelength<L> {
  assertActiveLane(expectedLaneId);
  let unpacked: UnpackedHubWavelength;
  try {
    unpacked = unpackHubWavelength(nm);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid Hub wavelength.";
    const code: SpectralGapFrameErrorCode = message.includes("reserved")
      ? "RESERVED_LANE"
      : "OFF_GRID_WAVELENGTH";
    throw new SpectralGapFrameError(code, message);
  }
  if (unpacked.laneId !== expectedLaneId) {
    throw new SpectralGapFrameError(
      "LANE_MISMATCH",
      `Cross-lane mismatch: expected lane ${expectedLaneId}, received lane ${unpacked.laneId}.`,
    );
  }
  return nm as LaneWavelength<L>;
}

/** Non-throwing runtime guard for `LaneWavelength<L>`. */
export function isLaneWavelength<L extends HubActiveLaneId>(
  value: unknown,
  expectedLaneId: L,
): value is LaneWavelength<L> {
  if (typeof value !== "number" || !isActiveHubLaneId(expectedLaneId)) return false;
  try {
    return unpackHubWavelength(value).laneId === expectedLaneId;
  } catch {
    return false;
  }
}

/** Unpacks a `LaneWavelength<L>` while re-verifying lane ownership at runtime. */
export function unpackLaneWavelength<L extends HubActiveLaneId>(
  nm: LaneWavelength<L>,
  expectedLaneId: L,
): UnpackedHubWavelength & { readonly laneId: L } {
  asLaneWavelength(nm, expectedLaneId);
  return unpackHubWavelength(nm) as UnpackedHubWavelength & { readonly laneId: L };
}

// ── LaneFrame<L> Zero-Copy Float64Array Primitives ───────────────────────

function validateFloat64ViewForLane<L extends HubActiveLaneId>(
  expectedLaneId: L,
  view: Float64Array,
): { lane: HubLaneDescriptor; correctedErrors: number } {
  const lane = assertActiveLane(expectedLaneId);
  if (!(view instanceof Float64Array)) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Frame buffer must be a Float64Array.");
  }
  if (view.length === 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "LaneFrame requires at least one wavelength.");
  }
  if (view.length > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      `LaneFrame length ${view.length} exceeds maximum (${SPECTRAL_GAP_FRAME_MAX_LENGTH}).`,
    );
  }

  let correctedErrors = 0;
  for (let i = 0; i < view.length; i++) {
    let unpacked: UnpackedHubWavelength;
    try {
      unpacked = unpackHubWavelength(view[i]);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid wavelength in LaneFrame.";
      const code: SpectralGapFrameErrorCode = message.includes("reserved")
        ? "RESERVED_LANE"
        : "OFF_GRID_WAVELENGTH";
      throw new SpectralGapFrameError(code, `Index ${i}: ${message}`);
    }
    if (unpacked.laneId !== expectedLaneId) {
      throw new SpectralGapFrameError(
        "LANE_MISMATCH",
        `Cross-lane mismatch at index ${i}: expected lane ${expectedLaneId}, received lane ${unpacked.laneId}.`,
      );
    }
    if (unpacked.correctedBitPosition !== null) correctedErrors++;
  }

  return { lane, correctedErrors };
}

function buildLaneFrame<L extends HubActiveLaneId>(
  laneId: L,
  lane: HubLaneDescriptor,
  view: Float64Array,
  correctedErrors: number,
): LaneFrame<L> {
  return Object.freeze({
    [LANE_FRAME_RUNTIME_TAG]: true as const,
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId,
    lane,
    wavelengths: view,
    length: view.length,
    byteOffset: view.byteOffset,
    byteLength: view.byteLength,
    correctedErrors,
  }) as LaneFrame<L>;
}

/**
 * Packs a sequence of 41-bit payloads directly into a contiguous `Float64Array`
 * bound to active lane `L`.
 */
export function createLaneFrame<L extends HubActiveLaneId>(
  laneId: L,
  data41List: readonly bigint[],
): LaneFrame<L> {
  const lane = assertActiveLane(laneId);
  if (!Array.isArray(data41List) || data41List.length === 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "LaneFrame requires at least one 41-bit payload.");
  }
  if (data41List.length > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      `LaneFrame length ${data41List.length} exceeds maximum (${SPECTRAL_GAP_FRAME_MAX_LENGTH}).`,
    );
  }
  const view = new Float64Array(data41List.length);
  for (let i = 0; i < data41List.length; i++) {
    view[i] = packLaneWavelength(laneId, data41List[i]);
  }
  return buildLaneFrame(laneId, lane, view, 0);
}

/**
 * Wraps an existing `Float64Array` into a lane-branded `LaneFrame<L>` WITHOUT
 * copying the underlying `ArrayBuffer`. Every element is verified against
 * `expectedLaneId` and the exact 51-bit grid; any mismatch fails closed.
 */
export function fromFloat64Array<L extends HubActiveLaneId>(
  expectedLaneId: L,
  view: Float64Array,
): LaneFrame<L> {
  const { lane, correctedErrors } = validateFloat64ViewForLane(expectedLaneId, view);
  return buildLaneFrame(expectedLaneId, lane, view, correctedErrors);
}

/**
 * Converts a `Float64Array` (zero-copy) or plain `number[]` into a validated `LaneFrame<L>`.
 */
export function fromWavelengthArray<L extends HubActiveLaneId>(
  expectedLaneId: L,
  wavelengths: ArrayLike<number>,
): LaneFrame<L> {
  if (wavelengths instanceof Float64Array) {
    return fromFloat64Array(expectedLaneId, wavelengths);
  }
  if (!wavelengths || typeof wavelengths.length !== "number") {
    throw new SpectralGapFrameError("INVALID_FRAME", "Expected a Float64Array or array-like wavelength sequence.");
  }
  if (wavelengths.length === 0 || wavelengths.length > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      `Wavelength sequence length ${wavelengths.length} is out of bounds (1..${SPECTRAL_GAP_FRAME_MAX_LENGTH}).`,
    );
  }
  const view = new Float64Array(wavelengths.length);
  for (let i = 0; i < wavelengths.length; i++) {
    view[i] = wavelengths[i];
  }
  return fromFloat64Array(expectedLaneId, view);
}

/**
 * Structural + runtime lane check for any `LaneFrame` regardless of lane.
 * Verifies every wavelength in the backing `Float64Array` belongs to `value.laneId`.
 */
export function isAnyLaneFrame(value: unknown): value is LaneFrame<HubActiveLaneId> {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Partial<LaneFrame<HubActiveLaneId>>;
  if (candidate[LANE_FRAME_RUNTIME_TAG] !== true) return false;
  if (candidate.profile !== SPECTRAL_GAP_V2_PROFILE) return false;
  if (typeof candidate.laneId !== "number" || !isActiveHubLaneId(candidate.laneId)) return false;
  if (!(candidate.wavelengths instanceof Float64Array)) return false;
  if (
    candidate.length !== candidate.wavelengths.length ||
    candidate.byteOffset !== candidate.wavelengths.byteOffset ||
    candidate.byteLength !== candidate.wavelengths.byteLength
  ) {
    return false;
  }
  try {
    validateFloat64ViewForLane(candidate.laneId, candidate.wavelengths);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runtime type guard for `LaneFrame<L>` bound to `expectedLaneId`.
 * Fails closed on forged plain objects, mismatched lanes, or mutated buffer elements.
 */
export function isLaneFrame<L extends HubActiveLaneId>(
  value: unknown,
  expectedLaneId: L,
): value is LaneFrame<L> {
  if (!isActiveHubLaneId(expectedLaneId)) return false;
  if (!isAnyLaneFrame(value)) return false;
  return value.laneId === expectedLaneId;
}

/**
 * Fail-closed runtime assertion verifying that `frame` is a valid `LaneFrame<L>`
 * and that every element in its `Float64Array` belongs to `expectedLaneId`.
 */
export function assertLaneFrame<L extends HubActiveLaneId>(
  frame: unknown,
  expectedLaneId: L,
): asserts frame is LaneFrame<L> {
  assertActiveLane(expectedLaneId);
  if (frame === null || typeof frame !== "object") {
    throw new SpectralGapFrameError("INVALID_FRAME", "Expected a LaneFrame object.");
  }
  const candidate = frame as Partial<LaneFrame<HubActiveLaneId>>;
  if (candidate[LANE_FRAME_RUNTIME_TAG] !== true || !(candidate.wavelengths instanceof Float64Array)) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Value is not a valid LaneFrame.");
  }
  if (candidate.laneId !== expectedLaneId) {
    throw new SpectralGapFrameError(
      "LANE_MISMATCH",
      `Cross-lane mismatch: expected lane ${expectedLaneId}, received lane ${String(candidate.laneId)}.`,
    );
  }
  validateFloat64ViewForLane(expectedLaneId, candidate.wavelengths);
}

/**
 * Creates a zero-copy `Float64Array.subarray` slice of `frame` sharing the
 * exact same underlying `ArrayBuffer`.
 */
export function sliceLaneFrame<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  start: number,
  end: number = frame.length,
): LaneFrame<L> {
  assertLaneFrame(frame, frame.laneId);
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Slice indices must be integers.");
  }
  if (start < 0 || end > frame.length || start >= end) {
    throw new SpectralGapFrameError(
      "BUFFER_BOUNDS",
      `Invalid slice range [${start}, ${end}) for LaneFrame of length ${frame.length}.`,
    );
  }
  const sub = frame.wavelengths.subarray(start, end);
  return fromFloat64Array(frame.laneId, sub);
}

/**
 * Unpacks all 41-bit payloads from a `LaneFrame<L>`, verifying lane ownership
 * at runtime and applying Hamming(47,41) single-bit recovery where needed.
 */
export function unpackLaneFrame<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  expectedLaneId: L,
): UnpackedLaneFrame<L> {
  assertLaneFrame(frame, expectedLaneId);
  const data41: bigint[] = new Array(frame.length);
  const correctedPositions: (number | null)[] = new Array(frame.length);
  let correctedErrors = 0;
  for (let i = 0; i < frame.length; i++) {
    const unpacked = unpackHubWavelength(frame.wavelengths[i]);
    if (unpacked.laneId !== expectedLaneId) {
      throw new SpectralGapFrameError(
        "LANE_MISMATCH",
        `Cross-lane mismatch at index ${i}: expected lane ${expectedLaneId}, received lane ${unpacked.laneId}.`,
      );
    }
    data41[i] = unpacked.data41;
    correctedPositions[i] = unpacked.correctedBitPosition;
    if (unpacked.correctedBitPosition !== null) correctedErrors++;
  }
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId: expectedLaneId,
    lane: getHubLaneDescriptor(expectedLaneId),
    data41,
    correctedErrors,
    correctedPositions,
  };
}

/**
 * Concatenates multiple same-lane `LaneFrame<L>` instances into one contiguous `Float64Array` frame.
 */
export function concatLaneFrames<L extends HubActiveLaneId>(
  expectedLaneId: L,
  frames: readonly LaneFrame<L>[],
): LaneFrame<L> {
  const lane = assertActiveLane(expectedLaneId);
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "At least one LaneFrame is required to concatenate.");
  }
  let totalLength = 0;
  for (const frame of frames) {
    assertLaneFrame(frame, expectedLaneId);
    totalLength += frame.length;
    if (totalLength > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
      throw new SpectralGapFrameError(
        "INVALID_FRAME",
        `Concatenated LaneFrame exceeds maximum length (${SPECTRAL_GAP_FRAME_MAX_LENGTH}).`,
      );
    }
  }
  const merged = new Float64Array(totalLength);
  let offset = 0;
  let correctedErrors = 0;
  for (const frame of frames) {
    merged.set(frame.wavelengths, offset);
    offset += frame.length;
    correctedErrors += frame.correctedErrors;
  }
  return buildLaneFrame(expectedLaneId, lane, merged, correctedErrors);
}

// ── Text & Key-Control LaneFrame Helpers (built over frozen v2) ──────────

export function encodeLaneTextFrame<L extends HubTextLaneId>(
  laneId: L,
  text: string,
  visibility?: HubVisibility,
): LaneFrame<L> {
  assertActiveLane(laneId);
  let encoded: ReturnType<typeof encodeHubTextFrame>;
  try {
    encoded = encodeHubTextFrame({ laneId, text, visibility });
  } catch (err) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      err instanceof Error ? err.message : "Failed to encode lane text frame.",
    );
  }
  return fromWavelengthArray(laneId, encoded.wavelengths);
}

export function decodeLaneTextFrame<L extends HubTextLaneId>(
  frame: LaneFrame<L>,
  expectedLaneId: L,
): {
  readonly profile: typeof SPECTRAL_GAP_V2_PROFILE;
  readonly laneId: L;
  readonly lane: HubLaneDescriptor;
  readonly visibility: HubVisibility;
  readonly text: string;
  readonly correctedErrors: number;
} {
  assertLaneFrame(frame, expectedLaneId);
  const rawLaneId: number = expectedLaneId;
  if (rawLaneId === HUB_LANE_IDS.KEY_CONTROL || rawLaneId === HUB_LANE_IDS.EXTENDED_LANE) {
    throw new SpectralGapFrameError("LANE_MISMATCH", `Lane ${rawLaneId} does not accept text frames.`);
  }
  try {
    const decoded = decodeHubTextFrame(Array.from(frame.wavelengths), expectedLaneId);
    return {
      profile: decoded.profile,
      laneId: expectedLaneId,
      lane: decoded.lane,
      visibility: decoded.visibility,
      text: decoded.text,
      correctedErrors: decoded.correctedErrors,
    };
  } catch (err) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      err instanceof Error ? err.message : "Failed to decode lane text frame.",
    );
  }
}

export function encodeKeyControlFrame(
  fingerprintHex: string,
): LaneFrame<typeof HUB_LANE_IDS.KEY_CONTROL> {
  try {
    const encoded = encodeHubKeyCheck(fingerprintHex);
    return fromWavelengthArray(HUB_LANE_IDS.KEY_CONTROL, encoded.wavelengths);
  } catch (err) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      err instanceof Error ? err.message : "Failed to encode key control frame.",
    );
  }
}

export function decodeKeyControlFrame(
  frame: LaneFrame<typeof HUB_LANE_IDS.KEY_CONTROL>,
): {
  readonly profile: typeof SPECTRAL_GAP_V2_PROFILE;
  readonly fingerprintHex: string;
  readonly correctedErrors: number;
} {
  assertLaneFrame(frame, HUB_LANE_IDS.KEY_CONTROL);
  if (frame.length !== HUB_KEY_CHECK_WAVELENGTH_COUNT) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      `Key control frame requires exactly ${HUB_KEY_CHECK_WAVELENGTH_COUNT} wavelengths.`,
    );
  }
  try {
    return decodeHubKeyCheck(Array.from(frame.wavelengths));
  } catch (err) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      err instanceof Error ? err.message : "Failed to decode key control frame.",
    );
  }
}

// ── Contiguous Multi-Frame Binary Buffer Packing (Zero-Copy Unpack) ──────

/**
 * Packs a sequence of `LaneFrame`s into a single 8-byte-aligned binary `ArrayBuffer`
 * with zero JSON overhead:
 *   [0..7]     ASCII magic "WLSGF001"
 *   [8..11]    frameCount (uint32 LE)
 *   [12..15]   reserved flags = 0 (uint32 LE)
 *   [16..16+8N) frame directory: N entries of (laneId: uint32 LE, count: uint32 LE)
 *   [16+8N..]  contiguous IEEE-754 Float64Array payload (8-byte aligned)
 */
export function packFramesToBuffer(frames: readonly LaneFrame<HubActiveLaneId>[]): ArrayBuffer {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "packFramesToBuffer requires at least one LaneFrame.");
  }
  if (frames.length > SPECTRAL_GAP_BUFFER_MAX_FRAMES) {
    throw new SpectralGapFrameError(
      "BUFFER_BOUNDS",
      `Frame count ${frames.length} exceeds maximum (${SPECTRAL_GAP_BUFFER_MAX_FRAMES}).`,
    );
  }

  let totalWavelengths = 0;
  for (const frame of frames) {
    assertLaneFrame(frame, frame.laneId);
    totalWavelengths += frame.length;
  }

  const payloadByteOffset = BUFFER_HEADER_BYTES + frames.length * BUFFER_ENTRY_BYTES;
  const totalBytes = payloadByteOffset + totalWavelengths * Float64Array.BYTES_PER_ELEMENT;
  const buffer = new ArrayBuffer(totalBytes);
  const headerBytes = new Uint8Array(buffer, 0, BUFFER_MAGIC.length);
  headerBytes.set(BUFFER_MAGIC);

  const view = new DataView(buffer);
  view.setUint32(8, frames.length, true);
  view.setUint32(12, 0, true);

  let entryOffset = BUFFER_HEADER_BYTES;
  let floatOffset = 0;
  const payload = new Float64Array(buffer, payloadByteOffset, totalWavelengths);
  for (const frame of frames) {
    view.setUint32(entryOffset, frame.laneId, true);
    view.setUint32(entryOffset + 4, frame.length, true);
    entryOffset += BUFFER_ENTRY_BYTES;
    payload.set(frame.wavelengths, floatOffset);
    floatOffset += frame.length;
  }

  return buffer;
}

interface ParsedBufferDirectory {
  readonly frameCount: number;
  readonly entries: readonly { readonly laneId: HubActiveLaneId; readonly byteOffset: number; readonly length: number }[];
}

function parseBufferDirectory(buffer: ArrayBuffer): ParsedBufferDirectory {
  if (!(buffer instanceof ArrayBuffer)) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Expected an ArrayBuffer.");
  }
  if (buffer.byteLength < BUFFER_HEADER_BYTES) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Buffer is shorter than the 16-byte frame header.");
  }
  const magic = new Uint8Array(buffer, 0, BUFFER_MAGIC.length);
  for (let i = 0; i < BUFFER_MAGIC.length; i++) {
    if (magic[i] !== BUFFER_MAGIC[i]) {
      throw new SpectralGapFrameError("BUFFER_BOUNDS", "Invalid spectral-gap frame buffer magic.");
    }
  }
  const view = new DataView(buffer);
  const frameCount = view.getUint32(8, true);
  const reserved = view.getUint32(12, true);
  if (reserved !== 0) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Non-zero reserved flags in frame buffer header.");
  }
  if (frameCount === 0 || frameCount > SPECTRAL_GAP_BUFFER_MAX_FRAMES) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", `Invalid frame count ${frameCount} in buffer header.`);
  }

  const payloadByteOffset = BUFFER_HEADER_BYTES + frameCount * BUFFER_ENTRY_BYTES;
  if (buffer.byteLength < payloadByteOffset) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Buffer truncated inside frame directory.");
  }

  const entries: { laneId: HubActiveLaneId; byteOffset: number; length: number }[] = [];
  let cursorByteOffset = payloadByteOffset;
  for (let i = 0; i < frameCount; i++) {
    const entryPos = BUFFER_HEADER_BYTES + i * BUFFER_ENTRY_BYTES;
    const laneId = view.getUint32(entryPos, true);
    const length = view.getUint32(entryPos + 4, true);
    if (!isActiveHubLaneId(laneId)) {
      throw new SpectralGapFrameError("RESERVED_LANE", `Frame ${i} declares reserved lane ${laneId}.`);
    }
    if (length === 0 || length > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
      throw new SpectralGapFrameError("BUFFER_BOUNDS", `Frame ${i} has invalid length ${length}.`);
    }
    const byteLength = length * Float64Array.BYTES_PER_ELEMENT;
    if (cursorByteOffset + byteLength > buffer.byteLength) {
      throw new SpectralGapFrameError("BUFFER_BOUNDS", `Frame ${i} payload exceeds buffer bounds.`);
    }
    entries.push({ laneId, byteOffset: cursorByteOffset, length });
    cursorByteOffset += byteLength;
  }

  if (cursorByteOffset !== buffer.byteLength) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Trailing unframed bytes in spectral-gap frame buffer.");
  }

  return { frameCount, entries };
}

/**
 * Unpacks all frames from a contiguous binary `ArrayBuffer` as ZERO-COPY
 * `Float64Array` views sharing `buffer`. Every frame is lane-verified.
 */
export function unpackFramesFromBuffer(buffer: ArrayBuffer): LaneFrame<HubActiveLaneId>[] {
  const { entries } = parseBufferDirectory(buffer);
  return entries.map((entry) => {
    const view = new Float64Array(buffer, entry.byteOffset, entry.length);
    return fromFloat64Array(entry.laneId, view);
  });
}

/**
 * Unpacks a single frame at `frameIndex` from a contiguous `ArrayBuffer` as a
 * zero-copy `LaneFrame<L>`, failing closed if the stored lane does not match `expectedLaneId`.
 */
export function unpackLaneFrameFromBuffer<L extends HubActiveLaneId>(
  buffer: ArrayBuffer,
  frameIndex: number,
  expectedLaneId: L,
): LaneFrame<L> {
  assertActiveLane(expectedLaneId);
  const { entries } = parseBufferDirectory(buffer);
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= entries.length) {
    throw new SpectralGapFrameError(
      "BUFFER_BOUNDS",
      `Frame index ${frameIndex} out of range (0..${entries.length - 1}).`,
    );
  }
  const entry = entries[frameIndex];
  if (entry.laneId !== expectedLaneId) {
    throw new SpectralGapFrameError(
      "LANE_MISMATCH",
      `Frame ${frameIndex} belongs to lane ${entry.laneId}, expected lane ${expectedLaneId}.`,
    );
  }
  const view = new Float64Array(buffer, entry.byteOffset, entry.length);
  return fromFloat64Array(expectedLaneId, view);
}

// ── Order-Preserving Comparisons ─────────────────────────────────────────

/**
 * Order-preserving comparison for two exact 51-bit `SpectralGapValue` coordinates.
 * Because `CE_TABLE[bin]` increases by 3.125 nm per bin and every 44-bit gap offset
 * lies in `[0, 2)`, IEEE-754 `<` / `===` / `>` strictly preserves 51-bit unsigned order.
 */
export function compareSpectralGapValues(a: SpectralGapValue, b: SpectralGapValue): -1 | 0 | 1 {
  asSpectralGapValue(a);
  asSpectralGapValue(b);
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Lexicographic order-preserving comparison over two `LaneFrame<L>` buffers.
 * Fails closed if the two frames do not belong to the same active lane.
 */
export function compareLaneFrames<L extends HubActiveLaneId>(
  a: LaneFrame<L>,
  b: LaneFrame<L>,
): -1 | 0 | 1 {
  assertLaneFrame(a, a.laneId);
  assertLaneFrame(b, a.laneId);
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    const va = a.wavelengths[i];
    const vb = b.wavelengths[i];
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  if (a.length < b.length) return -1;
  if (a.length > b.length) return 1;
  return 0;
}

/** Exact element-wise equality check for two same-lane `LaneFrame<L>` buffers. */
export function equalLaneFrames<L extends HubActiveLaneId>(
  a: LaneFrame<L>,
  b: LaneFrame<L>,
): boolean {
  return compareLaneFrames(a, b) === 0;
}

// ── Deterministic Merkle-Friendly SHA-256 Spectral Anchors ───────────────

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  if (!SHA256_HEX_RE.test(hex)) {
    throw new SpectralGapFrameError("MERKLE_INVALID", "Expected a 64-character lowercase SHA-256 hex digest.");
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function updateFloat64CanonicalLE(
  hash: ReturnType<typeof sha256.create>,
  wavelengths: Float64Array,
): void {
  // Stream canonical IEEE-754 binary64 little-endian bytes in 512-byte chunks
  // (platform-endianness independent, zero JSON overhead).
  const chunkFloats = 64;
  const scratchBuf = new ArrayBuffer(chunkFloats * Float64Array.BYTES_PER_ELEMENT);
  const scratchView = new DataView(scratchBuf);
  const scratchBytes = new Uint8Array(scratchBuf);

  let idx = 0;
  while (idx < wavelengths.length) {
    const take = Math.min(chunkFloats, wavelengths.length - idx);
    for (let j = 0; j < take; j++) {
      scratchView.setFloat64(j * 8, wavelengths[idx + j], true);
    }
    hash.update(scratchBytes.subarray(0, take * 8));
    idx += take;
  }
}

function hashFrameWithDomain(domain: Uint8Array, prefixByte: number | null, frame: LaneFrame): string {
  assertLaneFrame(frame, frame.laneId);
  const metaBuf = new ArrayBuffer(5);
  const metaView = new DataView(metaBuf);
  metaView.setUint8(0, frame.laneId);
  metaView.setUint32(1, frame.length, true);

  const hash = sha256.create();
  try {
    if (prefixByte !== null) hash.update(Uint8Array.of(prefixByte));
    hash.update(domain);
    hash.update(new Uint8Array(metaBuf));
    updateFloat64CanonicalLE(hash, frame.wavelengths);
    return bytesToHex(hash.digest());
  } finally {
    hash.destroy();
  }
}

function hashMerkleParent(leftHex: string, rightHex: string): string {
  const hash = sha256.create();
  try {
    hash.update(Uint8Array.of(1));
    hash.update(MERKLE_NODE_DOMAIN);
    hash.update(hexToBytes(leftHex));
    hash.update(hexToBytes(rightHex));
    return bytesToHex(hash.digest());
  } finally {
    hash.destroy();
  }
}

/**
 * Computes a deterministic, domain-separated SHA-256 spectral anchor directly
 * over a validated `LaneFrame`'s canonical IEEE-754 binary64 LE bytes (no JSON).
 */
export function computeLaneFrameAnchor(frame: LaneFrame<HubActiveLaneId>): string {
  return hashFrameWithDomain(FRAME_ANCHOR_DOMAIN, null, frame);
}

/**
 * Computes a deterministic binary SHA-256 Merkle tree over a sequence of
 * `LaneFrame`s directly from their canonical IEEE-754 binary64 LE bytes.
 * Leaf nodes use `0x00 || MERKLE_LEAF_DOMAIN`, internal nodes use `0x01 || MERKLE_NODE_DOMAIN`.
 */
export function computeSpectralMerkleAnchor(
  frames: readonly LaneFrame<HubActiveLaneId>[],
): SpectralMerkleAnchor {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new SpectralGapFrameError("MERKLE_INVALID", "Merkle anchor requires at least one LaneFrame.");
  }
  if (frames.length > SPECTRAL_GAP_BUFFER_MAX_FRAMES) {
    throw new SpectralGapFrameError(
      "MERKLE_INVALID",
      `Merkle leaf count ${frames.length} exceeds maximum (${SPECTRAL_GAP_BUFFER_MAX_FRAMES}).`,
    );
  }

  const leafHashes: string[] = new Array(frames.length);
  const laneIds: HubActiveLaneId[] = new Array(frames.length);
  let totalWavelengths = 0;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    leafHashes[i] = hashFrameWithDomain(MERKLE_LEAF_DOMAIN, 0, frame);
    laneIds[i] = frame.laneId;
    totalWavelengths += frame.length;
  }

  const levels: string[][] = [leafHashes];
  while (levels[levels.length - 1].length > 1) {
    const prev = levels[levels.length - 1];
    const next: string[] = new Array(Math.ceil(prev.length / 2));
    for (let i = 0; i < next.length; i++) {
      const left = prev[i * 2];
      const right = prev[i * 2 + 1] ?? left;
      next[i] = hashMerkleParent(left, right);
    }
    levels.push(next);
  }

  const frozenLeafHashes = Object.freeze([...leafHashes]);
  const frozenLaneIds = Object.freeze([...laneIds]);
  const root = levels[levels.length - 1][0];

  return Object.freeze({
    profile: SPECTRAL_GAP_MERKLE_PROFILE,
    root,
    leafCount: frames.length,
    leafHashes: frozenLeafHashes,
    totalWavelengths,
    laneIds: frozenLaneIds,
    proof(index: number): string[] {
      if (!Number.isInteger(index) || index < 0 || index >= frames.length) {
        throw new SpectralGapFrameError(
          "MERKLE_INVALID",
          `Merkle proof leaf index ${index} out of range (0..${frames.length - 1}).`,
        );
      }
      const siblings: string[] = [];
      let cursor = index;
      for (let level = 0; level < levels.length - 1; level++) {
        const row = levels[level];
        siblings.push(row[cursor ^ 1] ?? row[cursor]);
        cursor = Math.floor(cursor / 2);
      }
      return siblings;
    },
  });
}

/**
 * Verifies a Merkle inclusion proof for a specific `LaneFrame` at `index`
 * against an expected root and leaf count. Fails closed on any invalid input.
 */
export function verifySpectralMerkleProof(
  frame: LaneFrame<HubActiveLaneId>,
  index: number,
  leafCount: number,
  proof: readonly string[],
  expectedRoot: string,
): boolean {
  try {
    if (
      !Number.isInteger(leafCount) ||
      leafCount <= 0 ||
      leafCount > SPECTRAL_GAP_BUFFER_MAX_FRAMES ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= leafCount ||
      !SHA256_HEX_RE.test(expectedRoot) ||
      !Array.isArray(proof)
    ) {
      return false;
    }
    const expectedDepth = leafCount === 1 ? 0 : Math.ceil(Math.log2(leafCount));
    if (proof.length !== expectedDepth) return false;

    let current = hashFrameWithDomain(MERKLE_LEAF_DOMAIN, 0, frame);
    let cursor = index;
    let width = leafCount;

    for (const sibling of proof) {
      if (!SHA256_HEX_RE.test(sibling)) return false;
      if (cursor % 2 === 0 && cursor + 1 >= width && sibling !== current) return false;
      current = cursor % 2 === 1 ? hashMerkleParent(sibling, current) : hashMerkleParent(current, sibling);
      cursor = Math.floor(cursor / 2);
      width = Math.ceil(width / 2);
    }

    return current === expectedRoot;
  } catch {
    return false;
  }
}

/**
 * Computes a deterministic SHA-256 Merkle root directly over a flat sequence
 * of exact 51-bit `SpectralGapValue` coordinates (either `Float64Array` or array).
 */
export function computeWavelengthSequenceMerkleRoot(
  wavelengths: Float64Array | readonly SpectralGapValue[],
): string {
  const length = wavelengths.length;
  if (length === 0 || length > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
    throw new SpectralGapFrameError(
      "MERKLE_INVALID",
      `Wavelength sequence length ${length} is out of bounds (1..${SPECTRAL_GAP_FRAME_MAX_LENGTH}).`,
    );
  }

  const leafBuf = new ArrayBuffer(8);
  const leafView = new DataView(leafBuf);
  const leafBytes = new Uint8Array(leafBuf);
  let row: string[] = new Array(length);

  for (let i = 0; i < length; i++) {
    const nm = asSpectralGapValue(wavelengths[i]);
    leafView.setFloat64(0, nm, true);
    const hash = sha256.create();
    try {
      hash.update(Uint8Array.of(0));
      hash.update(SEQUENCE_LEAF_DOMAIN);
      hash.update(leafBytes);
      row[i] = bytesToHex(hash.digest());
    } finally {
      hash.destroy();
    }
  }

  while (row.length > 1) {
    const next: string[] = new Array(Math.ceil(row.length / 2));
    for (let i = 0; i < next.length; i++) {
      next[i] = hashMerkleParent(row[i * 2], row[i * 2 + 1] ?? row[i * 2]);
    }
    row = next;
  }

  return row[0];
}
