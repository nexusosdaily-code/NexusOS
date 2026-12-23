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
  SPECTRAL_GAP_BINS,
  pack51BitsToWavelength,
  packSpectralGap,
  unpackSpectralGap,
  unpackWavelengthTo51Bits,
  type UnpackedSpectralGap,
} from "./wls-spectral-gap";
import { CE_STEP_NM, CE_TABLE, NM_MAX, NM_MIN } from "./wnsp-model";
import {
  HUB_KEY_CHECK_WAVELENGTH_COUNT,
  HUB_LANE_IDS,
  SPECTRAL_GAP_V2_PROFILE,
  decodeHubKeyCheck,
  decodeHubTextFrame,
  decodeHubWavelengthInto,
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
import {
  deriveChunkHilbertTuple,
  unpackHilbertTuple59,
  type HilbertTuple,
} from "./wls-spectral-gap-tuples";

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
const TWO_POW_32 = 4294967296;
const SUB_STEP_INV = 2 ** 43;
const SUB_STATES_NUM = 2 ** 44;

// Detect host endianness once at load time so little-endian CPUs can hash
// Float64Array buffers directly with zero copying while big-endian hosts fall
// back to canonical little-endian byte-swapping in a reusable 512-byte scratch.
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

// Module-level reusable scratch buffers (safe: all frame/hash routines are synchronous & non-reentrant).
const UNPACK_SCRATCH = new Uint32Array(4);
const MERKLE_PREFIX_LEAF = Uint8Array.of(0);
const FRAME_META_BUF = new ArrayBuffer(5);
const FRAME_META_VIEW = new DataView(FRAME_META_BUF);
const FRAME_META_BYTES = new Uint8Array(FRAME_META_BUF);
const SEQ_LEAF_FLOAT_OFFSET = 1 + SEQUENCE_LEAF_DOMAIN.length;
const SEQ_LEAF_MSG = new Uint8Array(SEQ_LEAF_FLOAT_OFFSET + 8);
SEQ_LEAF_MSG[0] = 0;
SEQ_LEAF_MSG.set(SEQUENCE_LEAF_DOMAIN, 1);
const SEQ_LEAF_VIEW = new DataView(SEQ_LEAF_MSG.buffer, SEQ_LEAF_FLOAT_OFFSET, 8);
const MERKLE_NODE_LEFT_OFFSET = 1 + MERKLE_NODE_DOMAIN.length;
const MERKLE_NODE_RIGHT_OFFSET = MERKLE_NODE_LEFT_OFFSET + 32;
const MERKLE_NODE_MSG = new Uint8Array(MERKLE_NODE_RIGHT_OFFSET + 32);
MERKLE_NODE_MSG[0] = 1;
MERKLE_NODE_MSG.set(MERKLE_NODE_DOMAIN, 1);
const LE_CHUNK_FLOATS = 64;
const LE_SCRATCH_BUF = new ArrayBuffer(LE_CHUNK_FLOATS * Float64Array.BYTES_PER_ELEMENT);
const LE_SCRATCH_VIEW = new DataView(LE_SCRATCH_BUF);
const LE_SCRATCH_BYTES = new Uint8Array(LE_SCRATCH_BUF);
const VERIFY_SIBLING_SCRATCH = new Uint8Array(32);

const HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, "0"),
);

function isValidSpectralGapNumber(nm: number): boolean {
  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    return false;
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) return false;
  const scaled = (nm - CE_TABLE[bin]) * SUB_STEP_INV;
  return Number.isFinite(scaled) && Number.isInteger(scaled) && scaled >= 0 && scaled < SUB_STATES_NUM;
}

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
  return typeof value === "number" && isValidSpectralGapNumber(value);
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
    decodeHubWavelengthInto(value, UNPACK_SCRATCH, 0);
    return UNPACK_SCRATCH[0] === expectedLaneId;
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
    try {
      decodeHubWavelengthInto(view[i], UNPACK_SCRATCH, 0);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid wavelength in LaneFrame.";
      const code: SpectralGapFrameErrorCode = message.includes("reserved")
        ? "RESERVED_LANE"
        : "OFF_GRID_WAVELENGTH";
      throw new SpectralGapFrameError(code, `Index ${i}: ${message}`);
    }
    const decodedLaneId = UNPACK_SCRATCH[0];
    if (decodedLaneId !== expectedLaneId) {
      throw new SpectralGapFrameError(
        "LANE_MISMATCH",
        `Cross-lane mismatch at index ${i}: expected lane ${expectedLaneId}, received lane ${decodedLaneId}.`,
      );
    }
    if (UNPACK_SCRATCH[3] !== 0) correctedErrors++;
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
  const lane = assertActiveLane(expectedLaneId);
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
  const view = candidate.wavelengths;
  if (view.length === 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "LaneFrame requires at least one wavelength.");
  }
  if (view.length > SPECTRAL_GAP_FRAME_MAX_LENGTH) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      `LaneFrame length ${view.length} exceeds maximum (${SPECTRAL_GAP_FRAME_MAX_LENGTH}).`,
    );
  }

  const data41: bigint[] = new Array(view.length);
  const correctedPositions: (number | null)[] = new Array(view.length);
  let correctedErrors = 0;
  for (let i = 0; i < view.length; i++) {
    try {
      decodeHubWavelengthInto(view[i], UNPACK_SCRATCH, 0);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid wavelength in LaneFrame.";
      const code: SpectralGapFrameErrorCode = message.includes("reserved")
        ? "RESERVED_LANE"
        : "OFF_GRID_WAVELENGTH";
      throw new SpectralGapFrameError(code, `Index ${i}: ${message}`);
    }
    const decodedLaneId = UNPACK_SCRATCH[0];
    if (decodedLaneId !== expectedLaneId) {
      throw new SpectralGapFrameError(
        "LANE_MISMATCH",
        `Cross-lane mismatch at index ${i}: expected lane ${expectedLaneId}, received lane ${decodedLaneId}.`,
      );
    }
    data41[i] = BigInt(UNPACK_SCRATCH[2] * TWO_POW_32 + UNPACK_SCRATCH[1]);
    const corrected = UNPACK_SCRATCH[3];
    if (corrected !== 0) {
      correctedPositions[i] = corrected;
      correctedErrors++;
    } else {
      correctedPositions[i] = null;
    }
  }
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId: expectedLaneId,
    lane,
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
    const decoded = decodeHubTextFrame(frame.wavelengths, expectedLaneId);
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
    return decodeHubKeyCheck(frame.wavelengths);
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

function bytesToHex(bytes: Uint8Array, offset = 0, length = bytes.length - offset): string {
  let out = "";
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    out += HEX_TABLE[bytes[i]];
  }
  return out;
}

function hexToBytesInto(hex: string, out: Uint8Array): void {
  if (!SHA256_HEX_RE.test(hex)) {
    throw new SpectralGapFrameError("MERKLE_INVALID", "Expected a 64-character lowercase SHA-256 hex digest.");
  }
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
}

function updateFloat64CanonicalLE(
  hash: ReturnType<typeof sha256.create>,
  wavelengths: Float64Array,
): void {
  // Validated wavelengths are strictly finite normal binary64 values in [380, 780) nm.
  // On little-endian hosts, the Float64Array backing bytes are already canonical IEEE-754 LE,
  // enabling a true zero-copy view straight into SHA-256. Big-endian hosts stream through
  // a reusable 512-byte canonical LE scratch buffer.
  if (IS_LITTLE_ENDIAN) {
    hash.update(new Uint8Array(wavelengths.buffer, wavelengths.byteOffset, wavelengths.byteLength));
    return;
  }

  let idx = 0;
  while (idx < wavelengths.length) {
    const take = Math.min(LE_CHUNK_FLOATS, wavelengths.length - idx);
    for (let j = 0; j < take; j++) {
      LE_SCRATCH_VIEW.setFloat64(j * 8, wavelengths[idx + j], true);
    }
    hash.update(LE_SCRATCH_BYTES.subarray(0, take * 8));
    idx += take;
  }
}

function hashFrameWithDomainInto(
  domain: Uint8Array,
  prefixBytes: Uint8Array | null,
  frame: LaneFrame,
  out: Uint8Array,
): void {
  assertLaneFrame(frame, frame.laneId);
  FRAME_META_VIEW.setUint8(0, frame.laneId);
  FRAME_META_VIEW.setUint32(1, frame.length, true);

  const hash = sha256.create();
  try {
    if (prefixBytes !== null) hash.update(prefixBytes);
    hash.update(domain);
    hash.update(FRAME_META_BYTES);
    updateFloat64CanonicalLE(hash, frame.wavelengths);
    hash.digestInto(out);
  } finally {
    hash.destroy();
  }
}

function hashMerkleParentInto(
  left: Uint8Array,
  right: Uint8Array,
  out: Uint8Array,
): void {
  MERKLE_NODE_MSG.set(left, MERKLE_NODE_LEFT_OFFSET);
  MERKLE_NODE_MSG.set(right, MERKLE_NODE_RIGHT_OFFSET);
  const hash = sha256.create();
  try {
    hash.update(MERKLE_NODE_MSG);
    hash.digestInto(out);
  } finally {
    hash.destroy();
  }
}

/**
 * Computes a deterministic, domain-separated SHA-256 spectral anchor directly
 * over a validated `LaneFrame`'s canonical IEEE-754 binary64 LE bytes (no JSON).
 */
export function computeLaneFrameAnchor(frame: LaneFrame<HubActiveLaneId>): string {
  const digest = new Uint8Array(32);
  hashFrameWithDomainInto(FRAME_ANCHOR_DOMAIN, null, frame, digest);
  return bytesToHex(digest);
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

  const count = frames.length;
  const leafBuf = new Uint8Array(count * 32);
  const leafHashes: string[] = new Array(count);
  const laneIds: HubActiveLaneId[] = new Array(count);
  let totalWavelengths = 0;

  for (let i = 0; i < count; i++) {
    const frame = frames[i];
    const slot = leafBuf.subarray(i * 32, (i + 1) * 32);
    hashFrameWithDomainInto(MERKLE_LEAF_DOMAIN, MERKLE_PREFIX_LEAF, frame, slot);
    leafHashes[i] = bytesToHex(leafBuf, i * 32, 32);
    laneIds[i] = frame.laneId;
    totalWavelengths += frame.length;
  }

  const levelBufs: Uint8Array[] = [leafBuf];
  const levelCounts: number[] = [count];
  let curBuf = leafBuf;
  let curCount = count;

  while (curCount > 1) {
    const nextCount = Math.ceil(curCount / 2);
    const nextBuf = new Uint8Array(nextCount * 32);
    for (let i = 0; i < nextCount; i++) {
      const leftOff = (i * 2) * 32;
      const rightIdx = i * 2 + 1 < curCount ? i * 2 + 1 : i * 2;
      const rightOff = rightIdx * 32;
      hashMerkleParentInto(
        curBuf.subarray(leftOff, leftOff + 32),
        curBuf.subarray(rightOff, rightOff + 32),
        nextBuf.subarray(i * 32, (i + 1) * 32),
      );
    }
    levelBufs.push(nextBuf);
    levelCounts.push(nextCount);
    curBuf = nextBuf;
    curCount = nextCount;
  }

  const frozenLeafHashes = Object.freeze(leafHashes);
  const frozenLaneIds = Object.freeze(laneIds);
  const root = bytesToHex(curBuf, 0, 32);

  return Object.freeze({
    profile: SPECTRAL_GAP_MERKLE_PROFILE,
    root,
    leafCount: count,
    leafHashes: frozenLeafHashes,
    totalWavelengths,
    laneIds: frozenLaneIds,
    proof(index: number): string[] {
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new SpectralGapFrameError(
          "MERKLE_INVALID",
          `Merkle proof leaf index ${index} out of range (0..${count - 1}).`,
        );
      }
      const siblings: string[] = new Array(levelBufs.length - 1);
      let cursor = index;
      for (let level = 0; level < levelBufs.length - 1; level++) {
        const rowBuf = levelBufs[level];
        const rowCount = levelCounts[level];
        const sibIdx = (cursor ^ 1) < rowCount ? cursor ^ 1 : cursor;
        siblings[level] = bytesToHex(rowBuf, sibIdx * 32, 32);
        cursor >>>= 1;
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

    const current = new Uint8Array(32);
    hashFrameWithDomainInto(MERKLE_LEAF_DOMAIN, MERKLE_PREFIX_LEAF, frame, current);
    let cursor = index;
    let width = leafCount;

    for (let i = 0; i < proof.length; i++) {
      const sibling = proof[i];
      if (!SHA256_HEX_RE.test(sibling)) return false;
      hexToBytesInto(sibling, VERIFY_SIBLING_SCRATCH);
      if ((cursor & 1) === 0 && cursor + 1 >= width) {
        let same = true;
        for (let b = 0; b < 32; b++) {
          if (VERIFY_SIBLING_SCRATCH[b] !== current[b]) {
            same = false;
            break;
          }
        }
        if (!same) return false;
      }
      if ((cursor & 1) === 1) {
        hashMerkleParentInto(VERIFY_SIBLING_SCRATCH, current, current);
      } else {
        hashMerkleParentInto(current, VERIFY_SIBLING_SCRATCH, current);
      }
      cursor >>>= 1;
      width = Math.ceil(width / 2);
    }

    return bytesToHex(current) === expectedRoot;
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

  // Hash all leaves directly into one contiguous 32-byte-per-leaf buffer, then
  // fold Merkle tree levels in-place (zero hex string round-trips).
  const rowBuf = new Uint8Array(length * 32);

  for (let i = 0; i < length; i++) {
    const nm = wavelengths[i];
    if (!isValidSpectralGapNumber(nm)) {
      // Throw the exact same SpectralGapFrameError message as asSpectralGapValue.
      asSpectralGapValue(nm);
    }
    SEQ_LEAF_VIEW.setFloat64(0, nm, true);
    const hash = sha256.create();
    try {
      hash.update(SEQ_LEAF_MSG);
      hash.digestInto(rowBuf.subarray(i * 32, (i + 1) * 32));
    } finally {
      hash.destroy();
    }
  }

  let rowCount = length;
  while (rowCount > 1) {
    const nextCount = Math.ceil(rowCount / 2);
    for (let i = 0; i < nextCount; i++) {
      const leftOff = (i * 2) * 32;
      const rightIdx = i * 2 + 1 < rowCount ? i * 2 + 1 : i * 2;
      const rightOff = rightIdx * 32;
      // Safe in-place write: i <= i * 2, and hashMerkleParentInto finishes reading
      // both left and right before writing the 32-byte digest to i * 32.
      hashMerkleParentInto(
        rowBuf.subarray(leftOff, leftOff + 32),
        rowBuf.subarray(rightOff, rightOff + 32),
        rowBuf.subarray(i * 32, (i + 1) * 32),
      );
    }
    rowCount = nextCount;
  }

  return bytesToHex(rowBuf, 0, 32);
}

// ── Resumable Q51 Checkpoint Latch (Claim #29, WLS_Q51_CHECKPOINT_LATCH/1) ──

export const Q51_CHECKPOINT_PROFILE = "WLS_Q51_CHECKPOINT_LATCH/1" as const;
export const Q51_CHECKPOINT_MAX_SERIALIZED_BYTES = 4_096;
export const Q51_CHECKPOINT_BYTES_PER_WORD = 5; // 40 payload bits inside each 41-bit Q51 word

const Q51_CHECKPOINT_GENESIS_DOMAIN = UTF8.encode("WLS_Q51_CHECKPOINT_GENESIS/1\0");
const Q51_CHECKPOINT_CHUNK_DOMAIN = UTF8.encode("WLS_Q51_CHECKPOINT_CHUNK/1\0");
const Q51_CHECKPOINT_STEP_DOMAIN = UTF8.encode("WLS_Q51_CHECKPOINT_STEP/1\0");
const Q51_CHECKPOINT_SEAL_DOMAIN = UTF8.encode("WLS_Q51_CHECKPOINT_SEAL/1\0");

export const Q51_CHECKPOINT_INITIAL_ANCHOR = bytesToHex(sha256(Q51_CHECKPOINT_GENESIS_DOMAIN));

export type Q51CheckpointSubsystem = "p2p_file_transfer" | "wave_vault_upload";

export interface Q51CheckpointParityState {
  /** Active GF(2^41) Reed-Solomon parity symbol count (0 = legacy/unprotected, 1..16 = active RS). */
  readonly paritySymbols: number;
  /** Active Q51 squeezing profile level (0, 1, or 2). */
  readonly squeezingLevel: 0 | 1 | 2;
  /** Bounded sliding window size (1..256). */
  readonly windowSize: number;
  /** Cumulative recovered GF(2^41) symbol errors up to this checkpoint. */
  readonly recoveredErrors: number;
  /** Cumulative recovered GF(2^41) erasures up to this checkpoint. */
  readonly recoveredErasures: number;
}

export interface Q51CheckpointRecord {
  readonly profile: typeof Q51_CHECKPOINT_PROFILE;
  readonly sessionId: string;
  readonly subsystem: Q51CheckpointSubsystem;
  readonly laneId: HubActiveLaneId;
  readonly verifiedWordIndex: number;
  readonly verifiedChunkIndex: number;
  readonly verifiedBytes: number;
  readonly totalBytes: number;
  readonly merkleAnchor: string;
  /** Canonical lowercase hex of the last verified +k 59-bit Hilbert tuple, or "0" at index 0. */
  readonly lastForwardTuple59: string;
  readonly parityState: Readonly<Q51CheckpointParityState>;
  readonly updatedAtMs: number;
  /** Domain-separated SHA-256 integrity seal over all canonical checkpoint fields. */
  readonly checkpointDigest: string;
}

export interface Q51CheckpointStore {
  get(sessionKey: string): string | null;
  set(sessionKey: string, serialized: string): void;
  delete(sessionKey: string): void;
}

const CHECKPOINT_ROOT_KEYS = [
  "checkpointDigest",
  "laneId",
  "lastForwardTuple59",
  "merkleAnchor",
  "parityState",
  "profile",
  "sessionId",
  "subsystem",
  "totalBytes",
  "updatedAtMs",
  "verifiedBytes",
  "verifiedChunkIndex",
  "verifiedWordIndex",
].join(",");

const CHECKPOINT_PARITY_KEYS = [
  "paritySymbols",
  "recoveredErasures",
  "recoveredErrors",
  "squeezingLevel",
  "windowSize",
].join(",");

const HEX_BIGINT_RE = /^[0-9a-f]{1,15}$/;

function validateCheckpointSessionId(sessionId: unknown): string {
  if (
    typeof sessionId !== "string" ||
    sessionId.length === 0 ||
    sessionId.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(sessionId)
  ) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      "Q51 checkpoint sessionId must be a non-empty printable string (1..128 chars).",
    );
  }
  return sessionId;
}

function validateCheckpointParityState(raw: unknown): Readonly<Q51CheckpointParityState> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint parityState must be an object.");
  }
  const obj = raw as Record<string, unknown>;
  if (Object.keys(obj).sort().join(",") !== CHECKPOINT_PARITY_KEYS) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint parityState has invalid or unexpected fields.");
  }
  const { paritySymbols, squeezingLevel, windowSize, recoveredErrors, recoveredErasures } = obj;
  if (typeof paritySymbols !== "number" || !Number.isInteger(paritySymbols) || paritySymbols < 0 || paritySymbols > 16) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint paritySymbols must be an integer 0..16.");
  }
  if (squeezingLevel !== 0 && squeezingLevel !== 1 && squeezingLevel !== 2) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint squeezingLevel must be 0, 1, or 2.");
  }
  if (typeof windowSize !== "number" || !Number.isInteger(windowSize) || windowSize < 1 || windowSize > 256) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint windowSize must be an integer 1..256.");
  }
  if (typeof recoveredErrors !== "number" || !Number.isSafeInteger(recoveredErrors) || recoveredErrors < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint recoveredErrors must be a non-negative integer.");
  }
  if (typeof recoveredErasures !== "number" || !Number.isSafeInteger(recoveredErasures) || recoveredErasures < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint recoveredErasures must be a non-negative integer.");
  }
  return Object.freeze({
    paritySymbols,
    squeezingLevel,
    windowSize,
    recoveredErrors,
    recoveredErasures,
  });
}

function hashDomainStrings(domain: Uint8Array, body: string): string {
  const encoded = UTF8.encode(body);
  const msg = new Uint8Array(domain.length + encoded.length);
  msg.set(domain, 0);
  msg.set(encoded, domain.length);
  return bytesToHex(sha256(msg));
}

/**
 * Advances the rolling deterministic SHA-256 Merkle anchor for a resumable Q51
 * checkpoint latch over each contiguous verified chunk / Q51 word boundary.
 */
export function advanceQ51CheckpointMerkleAnchor(
  previousAnchor: string,
  chunkIndex: number,
  verifiedWordIndex: number,
  chunkPayloadOrDigestHex: Uint8Array | string,
): string {
  if (!SHA256_HEX_RE.test(previousAnchor)) {
    throw new SpectralGapFrameError("MERKLE_INVALID", "previousAnchor must be a 64-character lowercase SHA-256 hex digest.");
  }
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "chunkIndex must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(verifiedWordIndex) || verifiedWordIndex < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "verifiedWordIndex must be a non-negative safe integer.");
  }

  let chunkDigestHex: string;
  if (typeof chunkPayloadOrDigestHex === "string") {
    if (!SHA256_HEX_RE.test(chunkPayloadOrDigestHex)) {
      throw new SpectralGapFrameError("MERKLE_INVALID", "chunkDigestHex must be a 64-character lowercase SHA-256 hex digest.");
    }
    chunkDigestHex = chunkPayloadOrDigestHex;
  } else if (chunkPayloadOrDigestHex instanceof Uint8Array) {
    const hash = sha256.create();
    try {
      hash.update(Q51_CHECKPOINT_CHUNK_DOMAIN);
      hash.update(chunkPayloadOrDigestHex);
      chunkDigestHex = bytesToHex(hash.digest());
    } finally {
      hash.destroy();
    }
  } else {
    throw new SpectralGapFrameError("INVALID_FRAME", "Expected Uint8Array payload or 64-hex SHA-256 digest.");
  }

  return hashDomainStrings(
    Q51_CHECKPOINT_STEP_DOMAIN,
    `${previousAnchor}|${chunkIndex}|${verifiedWordIndex}|${chunkDigestHex}`,
  );
}

/**
 * Computes the canonical domain-separated SHA-256 seal over a Q51 checkpoint's
 * fields so any single-bit corruption or tampering fails closed on restore.
 */
export function computeQ51CheckpointDigest(
  fields: Omit<Q51CheckpointRecord, "checkpointDigest">,
): string {
  const p = fields.parityState;
  const canonical = [
    fields.profile,
    fields.sessionId,
    fields.subsystem,
    String(fields.laneId),
    String(fields.verifiedWordIndex),
    String(fields.verifiedChunkIndex),
    String(fields.verifiedBytes),
    String(fields.totalBytes),
    fields.merkleAnchor,
    fields.lastForwardTuple59,
    String(p.paritySymbols),
    String(p.squeezingLevel),
    String(p.windowSize),
    String(p.recoveredErrors),
    String(p.recoveredErasures),
    String(fields.updatedAtMs),
  ].join("|");
  return hashDomainStrings(Q51_CHECKPOINT_SEAL_DOMAIN, canonical);
}

/**
 * Creates a sealed, immutable `Q51CheckpointRecord` after validating every field
 * fail-closed (active lane, valid 59-bit +k tuple, exact byte/word bounds, Merkle anchor).
 */
export function createQ51Checkpoint(
  input: Omit<Q51CheckpointRecord, "profile" | "checkpointDigest">,
): Q51CheckpointRecord {
  const sessionId = validateCheckpointSessionId(input.sessionId);
  if (input.subsystem !== "p2p_file_transfer" && input.subsystem !== "wave_vault_upload") {
    throw new SpectralGapFrameError("INVALID_FRAME", `Unsupported Q51 checkpoint subsystem: ${String(input.subsystem)}.`);
  }
  assertActiveLane(input.laneId);
  if (!Number.isSafeInteger(input.verifiedWordIndex) || input.verifiedWordIndex < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "verifiedWordIndex must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(input.verifiedChunkIndex) || input.verifiedChunkIndex < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "verifiedChunkIndex must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(input.totalBytes) || input.totalBytes < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "totalBytes must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(input.verifiedBytes) || input.verifiedBytes < 0 || input.verifiedBytes > input.totalBytes) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "verifiedBytes must be in [0, totalBytes].");
  }
  if (input.verifiedChunkIndex === 0 && (input.verifiedBytes !== 0 || input.verifiedWordIndex !== 0)) {
    throw new SpectralGapFrameError(
      "INVALID_FRAME",
      "Chunk index 0 checkpoint must have verifiedBytes === 0 and verifiedWordIndex === 0.",
    );
  }
  if (!SHA256_HEX_RE.test(input.merkleAnchor)) {
    throw new SpectralGapFrameError("MERKLE_INVALID", "merkleAnchor must be a 64-character lowercase SHA-256 hex digest.");
  }
  if (typeof input.lastForwardTuple59 !== "string" || !HEX_BIGINT_RE.test(input.lastForwardTuple59)) {
    throw new SpectralGapFrameError("INVALID_FRAME", "lastForwardTuple59 must be a lowercase hex string.");
  }
  if (input.verifiedChunkIndex === 0) {
    if (input.lastForwardTuple59 !== "0") {
      throw new SpectralGapFrameError("INVALID_FRAME", 'Initial checkpoint must use lastForwardTuple59 = "0".');
    }
  } else {
    const packed = BigInt(`0x${input.lastForwardTuple59}`);
    let unpacked: HilbertTuple;
    try {
      unpacked = unpackHilbertTuple59(packed);
    } catch (err) {
      throw new SpectralGapFrameError(
        "INVALID_FRAME",
        err instanceof Error ? err.message : "Invalid 59-bit Hilbert tuple in Q51 checkpoint.",
      );
    }
    if (unpacked.dir !== "+k") {
      throw new SpectralGapFrameError(
        "INVALID_FRAME",
        'Q51 checkpoint lastForwardTuple59 must encode a "+k" forward tuple.',
      );
    }
    if (packed.toString(16) !== input.lastForwardTuple59) {
      throw new SpectralGapFrameError("INVALID_FRAME", "lastForwardTuple59 must be canonical lowercase hex without leading zeros.");
    }
  }

  const parityState = validateCheckpointParityState(input.parityState);
  if (!Number.isSafeInteger(input.updatedAtMs) || input.updatedAtMs < 0) {
    throw new SpectralGapFrameError("INVALID_FRAME", "updatedAtMs must be a non-negative safe integer.");
  }

  const unsigned: Omit<Q51CheckpointRecord, "checkpointDigest"> = {
    profile: Q51_CHECKPOINT_PROFILE,
    sessionId,
    subsystem: input.subsystem,
    laneId: input.laneId,
    verifiedWordIndex: input.verifiedWordIndex,
    verifiedChunkIndex: input.verifiedChunkIndex,
    verifiedBytes: input.verifiedBytes,
    totalBytes: input.totalBytes,
    merkleAnchor: input.merkleAnchor,
    lastForwardTuple59: input.lastForwardTuple59,
    parityState,
    updatedAtMs: input.updatedAtMs,
  };
  const checkpointDigest = computeQ51CheckpointDigest(unsigned);

  return Object.freeze({
    ...unsigned,
    checkpointDigest,
  });
}

/**
 * Verifies an untrusted Q51 checkpoint record fail-closed, rejecting any missing,
 * extra, out-of-range, reserved-lane, or digest-mismatched checkpoint.
 */
export function verifyQ51Checkpoint(value: unknown): Q51CheckpointRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint must be a plain object.");
  }
  const candidate = value as Record<string, unknown>;
  if (Object.keys(candidate).sort().join(",") !== CHECKPOINT_ROOT_KEYS) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Q51 checkpoint contains missing or unexpected fields.");
  }
  if (candidate.profile !== Q51_CHECKPOINT_PROFILE) {
    throw new SpectralGapFrameError("INVALID_FRAME", `Unsupported Q51 checkpoint profile: ${String(candidate.profile)}.`);
  }
  if (typeof candidate.checkpointDigest !== "string" || !SHA256_HEX_RE.test(candidate.checkpointDigest)) {
    throw new SpectralGapFrameError("MERKLE_INVALID", "Q51 checkpointDigest must be a 64-character lowercase SHA-256 hex digest.");
  }

  const rebuilt = createQ51Checkpoint({
    sessionId: candidate.sessionId as string,
    subsystem: candidate.subsystem as Q51CheckpointSubsystem,
    laneId: candidate.laneId as HubActiveLaneId,
    verifiedWordIndex: candidate.verifiedWordIndex as number,
    verifiedChunkIndex: candidate.verifiedChunkIndex as number,
    verifiedBytes: candidate.verifiedBytes as number,
    totalBytes: candidate.totalBytes as number,
    merkleAnchor: candidate.merkleAnchor as string,
    lastForwardTuple59: candidate.lastForwardTuple59 as string,
    parityState: candidate.parityState as Q51CheckpointParityState,
    updatedAtMs: candidate.updatedAtMs as number,
  });

  if (rebuilt.checkpointDigest !== candidate.checkpointDigest) {
    throw new SpectralGapFrameError(
      "MERKLE_INVALID",
      "Q51 checkpoint integrity digest mismatch (corrupted or tampered checkpoint rejected).",
    );
  }
  return rebuilt;
}

/** Serializes a verified Q51 checkpoint into compact canonical JSON. */
export function serializeQ51Checkpoint(checkpoint: Q51CheckpointRecord): string {
  const verified = verifyQ51Checkpoint(checkpoint);
  const text = JSON.stringify(verified);
  if (text.length > Q51_CHECKPOINT_MAX_SERIALIZED_BYTES) {
    throw new SpectralGapFrameError("BUFFER_BOUNDS", "Serialized Q51 checkpoint exceeds maximum byte budget.");
  }
  return text;
}

/** Parses and strictly verifies a serialized Q51 checkpoint, failing closed on any corruption. */
export function deserializeQ51Checkpoint(serialized: string): Q51CheckpointRecord {
  if (typeof serialized !== "string" || serialized.length === 0 || serialized.length > Q51_CHECKPOINT_MAX_SERIALIZED_BYTES) {
    throw new SpectralGapFrameError("INVALID_FRAME", "Serialized Q51 checkpoint is empty or exceeds maximum length.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new SpectralGapFrameError("INVALID_FRAME", "Corrupted Q51 checkpoint JSON.");
  }
  return verifyQ51Checkpoint(parsed);
}

/** Bounded in-memory checkpoint store for tests and non-browser environments. */
export class MemoryQ51CheckpointStore implements Q51CheckpointStore {
  private readonly map = new Map<string, string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 256) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new SpectralGapFrameError("INVALID_FRAME", "maxEntries must be a positive integer.");
    }
    this.maxEntries = maxEntries;
  }

  get(sessionKey: string): string | null {
    return this.map.get(sessionKey) ?? null;
  }

  set(sessionKey: string, serialized: string): void {
    if (!this.map.has(sessionKey) && this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(sessionKey, serialized);
  }

  delete(sessionKey: string): void {
    this.map.delete(sessionKey);
  }

  get size(): number {
    return this.map.size;
  }
}

/** Browser Web Storage adapter (`localStorage` / `sessionStorage`) for Q51 checkpoints. */
export class BrowserStorageQ51CheckpointStore implements Q51CheckpointStore {
  private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  private readonly prefix: string;

  constructor(
    storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null,
    prefix = "wls_q51_cp:",
  ) {
    this.storage = storage !== undefined
      ? storage
      : typeof globalThis !== "undefined" && "localStorage" in globalThis
        ? (globalThis.localStorage ?? null)
        : null;
    this.prefix = prefix;
  }

  get(sessionKey: string): string | null {
    if (!this.storage) return null;
    try {
      return this.storage.getItem(`${this.prefix}${sessionKey}`);
    } catch {
      return null;
    }
  }

  set(sessionKey: string, serialized: string): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(`${this.prefix}${sessionKey}`, serialized);
    } catch {
      // Best-effort browser persistence (e.g., private browsing quota); caller still holds in-memory checkpoint.
    }
  }

  delete(sessionKey: string): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(`${this.prefix}${sessionKey}`);
    } catch {
      // Best-effort cleanup.
    }
  }
}

export interface Q51CheckpointLatchConfig {
  readonly sessionId: string;
  readonly subsystem: Q51CheckpointSubsystem;
  readonly laneId: HubActiveLaneId;
  readonly totalBytes: number;
  readonly store?: Q51CheckpointStore;
  readonly initialCheckpoint?: Q51CheckpointRecord;
  readonly parityState?: Partial<Q51CheckpointParityState>;
  readonly nowMs?: number;
}

/**
 * Resumable Q51 Checkpoint Latch (Claim #29).
 *
 * Persists and restores compact `(Q51 word index, Merkle anchor, parity state)`
 * checkpoints so interrupted P2P file transfers and Wave Vault uploads resume
 * cleanly from the exact last verified word boundary instead of restarting from zero.
 *
 * Classical persistent software checkpoint — not atomic spin-wave memory.
 */
export class Q51CheckpointLatch {
  readonly profile = Q51_CHECKPOINT_PROFILE;
  private readonly store?: Q51CheckpointStore;
  private readonly storeKey: string;
  private current: Q51CheckpointRecord;

  constructor(config: Q51CheckpointLatchConfig) {
    this.store = config.store;
    const sessionId = validateCheckpointSessionId(config.sessionId);
    assertActiveLane(config.laneId);
    this.storeKey = `${config.subsystem}:${config.laneId}:${sessionId}`;

    if (config.initialCheckpoint) {
      const verified = verifyQ51Checkpoint(config.initialCheckpoint);
      if (
        verified.sessionId !== sessionId ||
        verified.subsystem !== config.subsystem ||
        verified.laneId !== config.laneId ||
        verified.totalBytes !== config.totalBytes
      ) {
        throw new SpectralGapFrameError(
          "MERKLE_INVALID",
          "Q51 checkpoint metadata does not match the target transfer session.",
        );
      }
      this.current = verified;
    } else {
      const parityState: Q51CheckpointParityState = {
        paritySymbols: config.parityState?.paritySymbols ?? 2,
        squeezingLevel: config.parityState?.squeezingLevel ?? 1,
        windowSize: config.parityState?.windowSize ?? 16,
        recoveredErrors: config.parityState?.recoveredErrors ?? 0,
        recoveredErasures: config.parityState?.recoveredErasures ?? 0,
      };
      this.current = createQ51Checkpoint({
        sessionId,
        subsystem: config.subsystem,
        laneId: config.laneId,
        verifiedWordIndex: 0,
        verifiedChunkIndex: 0,
        verifiedBytes: 0,
        totalBytes: config.totalBytes,
        merkleAnchor: Q51_CHECKPOINT_INITIAL_ANCHOR,
        lastForwardTuple59: "0",
        parityState,
        updatedAtMs: config.nowMs ?? Date.now(),
      });
    }
  }

  /**
   * Restores a previously persisted Q51 checkpoint from `store`, validating its
   * cryptographic seal and session binding fail-closed. Returns `null` only when
   * no checkpoint exists for this session; throws on any corruption or mismatch.
   */
  static restore(
    store: Q51CheckpointStore,
    expected: {
      readonly sessionId: string;
      readonly subsystem: Q51CheckpointSubsystem;
      readonly laneId: HubActiveLaneId;
      readonly totalBytes: number;
      readonly expectedMerkleAnchor?: string;
    },
  ): Q51CheckpointRecord | null {
    const sessionId = validateCheckpointSessionId(expected.sessionId);
    assertActiveLane(expected.laneId);
    const key = `${expected.subsystem}:${expected.laneId}:${sessionId}`;
    const raw = store.get(key);
    if (raw === null) return null;
    const verified = deserializeQ51Checkpoint(raw);
    if (
      verified.sessionId !== sessionId ||
      verified.subsystem !== expected.subsystem ||
      verified.laneId !== expected.laneId ||
      verified.totalBytes !== expected.totalBytes
    ) {
      throw new SpectralGapFrameError(
        "MERKLE_INVALID",
        "Persisted Q51 checkpoint does not match the requested session or file size.",
      );
    }
    if (expected.expectedMerkleAnchor !== undefined && verified.merkleAnchor !== expected.expectedMerkleAnchor) {
      throw new SpectralGapFrameError(
        "MERKLE_INVALID",
        "Persisted Q51 checkpoint Merkle anchor does not match expected anchor.",
      );
    }
    return verified;
  }

  /**
   * Advances the checkpoint latch by one contiguous verified chunk and persists
   * the newly sealed compact checkpoint to the configured store.
   */
  recordVerifiedChunk(params: {
    readonly chunkIndex: number;
    readonly wordCount: number;
    readonly byteLength: number;
    readonly payloadOrDigestHex: Uint8Array | string;
    readonly forwardTuple: HilbertTuple;
    readonly paritySymbols?: number;
    readonly squeezingLevel?: 0 | 1 | 2;
    readonly windowSize?: number;
    readonly deltaRecoveredErrors?: number;
    readonly deltaRecoveredErasures?: number;
    readonly updatedAtMs?: number;
  }): Q51CheckpointRecord {
    if (params.chunkIndex !== this.current.verifiedChunkIndex) {
      throw new SpectralGapFrameError(
        "INVALID_FRAME",
        `Q51 checkpoint requires contiguous chunk ${this.current.verifiedChunkIndex} (received ${params.chunkIndex}).`,
      );
    }
    if (!Number.isSafeInteger(params.wordCount) || params.wordCount < 1) {
      throw new SpectralGapFrameError("INVALID_FRAME", "wordCount must be a positive safe integer.");
    }
    if (!Number.isSafeInteger(params.byteLength) || params.byteLength < 1) {
      throw new SpectralGapFrameError("INVALID_FRAME", "byteLength must be a positive safe integer.");
    }
    const nextBytes = this.current.verifiedBytes + params.byteLength;
    if (nextBytes > this.current.totalBytes) {
      throw new SpectralGapFrameError(
        "BUFFER_BOUNDS",
        `Verified bytes (${nextBytes}) exceed totalBytes (${this.current.totalBytes}).`,
      );
    }
    if (params.forwardTuple.dir !== "+k") {
      throw new SpectralGapFrameError("INVALID_FRAME", 'Q51 checkpoint requires a "+k" forward Hilbert tuple.');
    }

    const nextWordIndex = this.current.verifiedWordIndex + params.wordCount;
    const nextMerkleAnchor = advanceQ51CheckpointMerkleAnchor(
      this.current.merkleAnchor,
      params.chunkIndex,
      nextWordIndex,
      params.payloadOrDigestHex,
    );

    const prevParity = this.current.parityState;
    const nextRecord = createQ51Checkpoint({
      sessionId: this.current.sessionId,
      subsystem: this.current.subsystem,
      laneId: this.current.laneId,
      verifiedWordIndex: nextWordIndex,
      verifiedChunkIndex: this.current.verifiedChunkIndex + 1,
      verifiedBytes: nextBytes,
      totalBytes: this.current.totalBytes,
      merkleAnchor: nextMerkleAnchor,
      lastForwardTuple59: params.forwardTuple.packed59.toString(16),
      parityState: {
        paritySymbols: params.paritySymbols ?? prevParity.paritySymbols,
        squeezingLevel: params.squeezingLevel ?? prevParity.squeezingLevel,
        windowSize: params.windowSize ?? prevParity.windowSize,
        recoveredErrors: prevParity.recoveredErrors + (params.deltaRecoveredErrors ?? 0),
        recoveredErasures: prevParity.recoveredErasures + (params.deltaRecoveredErasures ?? 0),
      },
      updatedAtMs: params.updatedAtMs ?? Date.now(),
    });

    this.current = nextRecord;
    if (this.store) {
      this.store.set(this.storeKey, serializeQ51Checkpoint(nextRecord));
    }
    return nextRecord;
  }

  snapshot(): Q51CheckpointRecord {
    return this.current;
  }

  clear(): void {
    this.store?.delete(this.storeKey);
  }
}

/**
 * Resumable Q51 checkpoint controller for Wave Vault uploads (`HUB_LANE_IDS.WAVE_VAULT`, Lane 3).
 *
 * Tracks each verified upload part's exact Q51 word boundary, rolling SHA-256
 * Merkle anchor, and parity state so interrupted uploads resume from the exact
 * last verified byte/word offset instead of restarting from zero.
 */
export class WaveVaultQ51ResumeController {
  private readonly latch: Q51CheckpointLatch;

  private constructor(latch: Q51CheckpointLatch) {
    this.latch = latch;
  }

  static beginOrResume(params: {
    readonly uploadId: string;
    readonly totalBytes: number;
    readonly store: Q51CheckpointStore;
    readonly expectedMerkleAnchor?: string;
    readonly parityState?: Partial<Q51CheckpointParityState>;
    readonly nowMs?: number;
  }): {
    readonly resumed: boolean;
    readonly nextByteOffset: number;
    readonly nextChunkIndex: number;
    readonly nextWordIndex: number;
    readonly checkpoint: Q51CheckpointRecord;
    readonly controller: WaveVaultQ51ResumeController;
  } {
    const existing = Q51CheckpointLatch.restore(params.store, {
      sessionId: params.uploadId,
      subsystem: "wave_vault_upload",
      laneId: HUB_LANE_IDS.WAVE_VAULT,
      totalBytes: params.totalBytes,
      expectedMerkleAnchor: params.expectedMerkleAnchor,
    });
    const latch = new Q51CheckpointLatch({
      sessionId: params.uploadId,
      subsystem: "wave_vault_upload",
      laneId: HUB_LANE_IDS.WAVE_VAULT,
      totalBytes: params.totalBytes,
      store: params.store,
      initialCheckpoint: existing ?? undefined,
      parityState: params.parityState,
      nowMs: params.nowMs,
    });
    const checkpoint = latch.snapshot();
    return Object.freeze({
      resumed: existing !== null && checkpoint.verifiedChunkIndex > 0,
      nextByteOffset: checkpoint.verifiedBytes,
      nextChunkIndex: checkpoint.verifiedChunkIndex,
      nextWordIndex: checkpoint.verifiedWordIndex,
      checkpoint,
      controller: new WaveVaultQ51ResumeController(latch),
    });
  }

  commitVerifiedPart(params: {
    readonly partIndex: number;
    readonly bytes: Uint8Array;
    readonly forwardTuple?: HilbertTuple;
    readonly paritySymbols?: number;
    readonly squeezingLevel?: 0 | 1 | 2;
    readonly updatedAtMs?: number;
  }): Q51CheckpointRecord {
    const snapshot = this.latch.snapshot();
    const wordCount = Math.max(1, Math.ceil(params.bytes.byteLength / Q51_CHECKPOINT_BYTES_PER_WORD));
    const partDigest = bytesToHex(sha256(params.bytes));
    const forwardTuple =
      params.forwardTuple ??
      deriveChunkHilbertTuple({
        sessionId: snapshot.sessionId,
        laneId: HUB_LANE_IDS.WAVE_VAULT,
        chunkIndex: params.partIndex,
        payloadAnchorHex: partDigest,
        dir: "+k",
      });
    return this.latch.recordVerifiedChunk({
      chunkIndex: params.partIndex,
      wordCount,
      byteLength: params.bytes.byteLength,
      payloadOrDigestHex: partDigest,
      forwardTuple,
      paritySymbols: params.paritySymbols,
      squeezingLevel: params.squeezingLevel,
      updatedAtMs: params.updatedAtMs,
    });
  }

  snapshot(): Q51CheckpointRecord {
    return this.latch.snapshot();
  }

  complete(): Q51CheckpointRecord {
    const final = this.latch.snapshot();
    if (final.verifiedBytes !== final.totalBytes) {
      throw new SpectralGapFrameError(
        "BUFFER_BOUNDS",
        `Cannot complete Wave Vault upload: verified ${final.verifiedBytes} of ${final.totalBytes} bytes.`,
      );
    }
    this.latch.clear();
    return final;
  }
}
