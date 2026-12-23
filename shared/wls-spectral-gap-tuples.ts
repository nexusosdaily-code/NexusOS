// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WavelengthScript Exact Multi-Coordinate Hilbert Tuples (`WLS_SPECTRAL_GAP_TUPLES/1`).
 *
 * Pairs the frozen uniform 51-bit IEEE-754 binary64 wavelength scalar
 * (`WLS_SPECTRAL_GAP/1`, 380–780 nm at uniform sub-step 2^-43 nm) with exact
 * fixed-width optical mode coordinates:
 *
 *   (λ, m, p, ±k̂)  ∈  [380, 780)_51bit  ×  {0..49}  ×  {"H", "V"}  ×  {"+k", "-k"}
 *
 * Canonical fixed-width layouts:
 * - Auxiliary mode byte (`auxByte`, 8 bits):
 *     bits 7..2 (6 bits): OAM mode `m` (0..49; 50..63 reserved and fail-closed)
 *     bit  1    (1 bit) : Polarisation `p` (0 = "H", 1 = "V")
 *     bit  0    (1 bit) : Propagation direction `±k̂` (0 = "+k", 1 = "-k")
 *   Total valid auxiliary states: 50 × 2 × 2 = 200 (auxByte 0..199; 200..255 fail-closed).
 * - Canonical 59-bit integer (`packed59: bigint`):
 *     bits 58..8 (51 bits): uniform 51-bit wavelength integer (bin << 44 | gapValue)
 *     bits  7..0 ( 8 bits): auxByte (0..199)
 *   Total exact states: 2^51 × 200 = 450,359,962,737,049,600.
 * - Canonical 9-byte binary tuple:
 *     bytes 0..7: IEEE-754 binary64 little-endian `lambdaNm`
 *     byte  8   : `auxByte` (uint8)
 * - Typed zero-copy `Float64Array` frame (`HilbertTupleFrame`, stride = 4):
 *     [lambdaNm, oam, polBit, dirBit] per tuple, packed into an 8-byte-aligned
 *     `WLSHT001` binary buffer for zero-copy deserialization.
 *
 * Security and compatibility boundaries:
 * - Software encoding and coordinate representation ONLY — NEVER a cipher.
 *   Confidentiality, authenticity, forward secrecy, and integrity remain 100%
 *   owned by X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.
 * - Never modifies frozen `WLS_SPECTRAL_GAP/1` or `WLS_SPECTRAL_GAP/2` formats,
 *   legacy CE128 addresses, saved ledger anchors, or `WLS_PQ_ENVELOPE/1` & `/2`.
 * - Not a claim of physical optical hardware capacity or 2^-43 nm laser resolution.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import { N_DIR, OAM_MODES, POLARISATIONS } from "./wnsp-model";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_BITS,
  SPECTRAL_GAP_MAX_51BIT_VALUE,
  SPECTRAL_GAP_MAX_GAP_VALUE,
  SPECTRAL_GAP_TOTAL_BITS,
  SPECTRAL_GAP_TOTAL_STATES,
  pack51BitsToWavelength,
  packSpectralGap,
  unpackSpectralGap,
  unpackWavelengthTo51Bits,
} from "./wls-spectral-gap";
import {
  WLS_POLARISATIONS,
  WLS_PROPAGATION_DIRS,
  type WlsPolarisation,
  type WlsPropagationDir,
} from "./wls-pq-envelope";

export const SPECTRAL_GAP_TUPLE_PROFILE = "WLS_SPECTRAL_GAP_TUPLES/1" as const;

export const HILBERT_OAM_BITS = 6;
export const HILBERT_POL_BITS = 1;
export const HILBERT_DIR_BITS = 1;
export const HILBERT_AUX_BITS = HILBERT_OAM_BITS + HILBERT_POL_BITS + HILBERT_DIR_BITS; // 8
export const HILBERT_TUPLE_TOTAL_BITS = SPECTRAL_GAP_TOTAL_BITS + HILBERT_AUX_BITS; // 59

export const HILBERT_OAM_COUNT = OAM_MODES; // 50 (0..49)
export const HILBERT_OAM_MAX = HILBERT_OAM_COUNT - 1; // 49
export const HILBERT_POL_COUNT = POLARISATIONS; // 2
export const HILBERT_DIR_COUNT = N_DIR; // 2
export const HILBERT_AUX_VALID_STATES = HILBERT_OAM_COUNT * HILBERT_POL_COUNT * HILBERT_DIR_COUNT; // 200
export const HILBERT_AUX_MAX_BYTE = HILBERT_AUX_VALID_STATES - 1; // 199
export const HILBERT_TUPLE_TOTAL_STATES = SPECTRAL_GAP_TOTAL_STATES * BigInt(HILBERT_AUX_VALID_STATES); // 450,359,962,737,049,600n
export const HILBERT_TUPLE_MAX_59BIT_VALUE =
  (SPECTRAL_GAP_MAX_51BIT_VALUE << BigInt(HILBERT_AUX_BITS)) | BigInt(HILBERT_AUX_MAX_BYTE);

/** Fixed-width binary tuple record size: 8-byte IEEE-754 binary64 LE + 1-byte auxByte. */
export const HILBERT_TUPLE_BYTES = 9;

/** Typed Float64Array stride per tuple: [lambdaNm, oam, polBit, dirBit]. */
export const HILBERT_TUPLE_STRIDE = 4;

/** Maximum tuples in a single HilbertTupleFrame. */
export const HILBERT_TUPLE_FRAME_MAX_LENGTH = 65_536;

// 8-byte ASCII magic "WLSHT001" (naturally 8-byte aligned for Float64Array views).
const TUPLE_BUFFER_MAGIC = Uint8Array.of(0x57, 0x4c, 0x53, 0x48, 0x54, 0x30, 0x30, 0x31);
const TUPLE_BUFFER_HEADER_BYTES = 16; // 8-byte magic + 4-byte tupleCount + 4-byte reserved(0)

const UTF8 = new TextEncoder();
const TUPLE_FRAME_ANCHOR_DOMAIN = UTF8.encode("WLS_SPECTRAL_GAP_TUPLE_FRAME_ANCHOR/1\0");

const HILBERT_TUPLE_FRAME_RUNTIME_TAG = Symbol.for("nexus.wls.spectral-gap.hilbert-tuple-frame.v1");
declare const HILBERT_TUPLE_FRAME_BRAND: unique symbol;

export type HilbertTupleErrorCode =
  | "OFF_GRID_WAVELENGTH"
  | "INVALID_OAM"
  | "INVALID_POLARISATION"
  | "INVALID_DIRECTION"
  | "INVALID_AUX_BYTE"
  | "INVALID_PACKED_59"
  | "INVALID_TUPLE_BYTES"
  | "INVALID_FRAME"
  | "BUFFER_BOUNDS"
  | "STANDING_WAVE_MISMATCH";

export class HilbertTupleError extends Error {
  readonly code: HilbertTupleErrorCode;

  constructor(code: HilbertTupleErrorCode, message: string) {
    super(message);
    this.name = "HilbertTupleError";
    this.code = code;
  }
}

export interface HilbertCoordinateInput {
  /** Exact 51-bit spectral-gap wavelength in [380, 780) nm. */
  lambdaNm: number;
  /** Orbital Angular Momentum mode index (integer 0..49). */
  oam: number;
  /** Polarisation state ("H" | "V"). */
  pol: WlsPolarisation;
  /** Propagation direction ("+k" | "-k"). */
  dir: WlsPropagationDir;
}

export interface HilbertBinCoordinateInput {
  /** CE128 bin index (integer 0..127). */
  bin: number;
  /** Exact 44-bit sub-grid offset (0n..2^44-1n). */
  gapValue: bigint;
  /** Orbital Angular Momentum mode index (integer 0..49). */
  oam: number;
  /** Polarisation state ("H" | "V"). */
  pol: WlsPolarisation;
  /** Propagation direction ("+k" | "-k"). */
  dir: WlsPropagationDir;
}

export interface HilbertTuple {
  readonly profile: typeof SPECTRAL_GAP_TUPLE_PROFILE;
  readonly lambdaNm: number;
  readonly bin: number;
  readonly gapValue: bigint;
  readonly wavelength51: bigint;
  readonly oam: number;
  readonly pol: WlsPolarisation;
  readonly polBit: 0 | 1;
  readonly dir: WlsPropagationDir;
  readonly dirBit: 0 | 1;
  readonly auxByte: number;
  readonly packed59: bigint;
  readonly psiLabel: string;
}

export interface HilbertTupleFrame {
  readonly [HILBERT_TUPLE_FRAME_BRAND]: "WLS_SPECTRAL_GAP_TUPLES/1";
  readonly [HILBERT_TUPLE_FRAME_RUNTIME_TAG]: true;
  readonly profile: typeof SPECTRAL_GAP_TUPLE_PROFILE;
  readonly data: Float64Array;
  readonly length: number;
  readonly stride: typeof HILBERT_TUPLE_STRIDE;
  readonly byteOffset: number;
  readonly byteLength: number;
}

// ── Strict Fail-Closed Coordinate Validators ─────────────────────────────

function rejectNegativeZero(value: number, code: HilbertTupleErrorCode, label: string): void {
  if (Object.is(value, -0)) {
    throw new HilbertTupleError(code, `${label} must not be -0.`);
  }
}

export function validateOam(oam: number): number {
  if (typeof oam !== "number" || !Number.isInteger(oam) || oam < 0 || oam > HILBERT_OAM_MAX) {
    throw new HilbertTupleError(
      "INVALID_OAM",
      `OAM mode must be an integer 0–${HILBERT_OAM_MAX} (received ${String(oam)}).`,
    );
  }
  rejectNegativeZero(oam, "INVALID_OAM", "OAM mode");
  return oam;
}

export function encodePolarisationBit(pol: WlsPolarisation): 0 | 1 {
  if (pol === "H") return 0;
  if (pol === "V") return 1;
  throw new HilbertTupleError(
    "INVALID_POLARISATION",
    `Polarisation must be "H" or "V" (received ${String(pol)}).`,
  );
}

export function decodePolarisationBit(bit: number): WlsPolarisation {
  rejectNegativeZero(bit, "INVALID_POLARISATION", "Polarisation bit");
  if (bit === 0) return WLS_POLARISATIONS[0];
  if (bit === 1) return WLS_POLARISATIONS[1];
  throw new HilbertTupleError(
    "INVALID_POLARISATION",
    `Polarisation bit must be 0 or 1 (received ${String(bit)}).`,
  );
}

export function encodeDirectionBit(dir: WlsPropagationDir): 0 | 1 {
  if (dir === "+k") return 0;
  if (dir === "-k") return 1;
  throw new HilbertTupleError(
    "INVALID_DIRECTION",
    `Propagation direction must be "+k" or "-k" (received ${String(dir)}).`,
  );
}

export function decodeDirectionBit(bit: number): WlsPropagationDir {
  rejectNegativeZero(bit, "INVALID_DIRECTION", "Propagation direction bit");
  if (bit === 0) return WLS_PROPAGATION_DIRS[0];
  if (bit === 1) return WLS_PROPAGATION_DIRS[1];
  throw new HilbertTupleError(
    "INVALID_DIRECTION",
    `Propagation direction bit must be 0 or 1 (received ${String(bit)}).`,
  );
}

/**
 * Packs `(oam, pol, dir)` into the canonical 8-bit auxiliary mode byte:
 *   bits 7..2 = oam (0..49)
 *   bit  1    = polBit (0 = H, 1 = V)
 *   bit  0    = dirBit (0 = +k, 1 = -k)
 */
export function packHilbertAuxByte(
  oam: number,
  pol: WlsPolarisation,
  dir: WlsPropagationDir,
): number {
  const validOam = validateOam(oam);
  const polBit = encodePolarisationBit(pol);
  const dirBit = encodeDirectionBit(dir);
  return (validOam << 2) | (polBit << 1) | dirBit;
}

/**
 * Unpacks an 8-bit auxiliary mode byte into `(oam, pol, dir)`.
 * Fails closed on any non-integer, negative, `-0`, or reserved value `>= 200` (OAM 50..63).
 */
export function unpackHilbertAuxByte(auxByte: number): {
  oam: number;
  pol: WlsPolarisation;
  polBit: 0 | 1;
  dir: WlsPropagationDir;
  dirBit: 0 | 1;
} {
  if (typeof auxByte !== "number" || !Number.isInteger(auxByte) || auxByte < 0 || auxByte > 255) {
    throw new HilbertTupleError(
      "INVALID_AUX_BYTE",
      `Auxiliary mode byte must be an integer 0–255 (received ${String(auxByte)}).`,
    );
  }
  rejectNegativeZero(auxByte, "INVALID_AUX_BYTE", "Auxiliary mode byte");
  const oam = auxByte >>> 2;
  if (oam > HILBERT_OAM_MAX) {
    throw new HilbertTupleError(
      "INVALID_OAM",
      `Auxiliary mode byte ${auxByte} encodes reserved OAM mode ${oam} (valid 0–${HILBERT_OAM_MAX}).`,
    );
  }
  const polBit = ((auxByte >>> 1) & 1) as 0 | 1;
  const dirBit = (auxByte & 1) as 0 | 1;
  return {
    oam,
    pol: polBit === 0 ? "H" : "V",
    polBit,
    dir: dirBit === 0 ? "+k" : "-k",
    dirBit,
  };
}

// ── Core Multi-Coordinate Tuple Packing & Unpacking ──────────────────────

function buildHilbertTuple(
  lambdaNm: number,
  bin: number,
  gapValue: bigint,
  oam: number,
  pol: WlsPolarisation,
  dir: WlsPropagationDir,
): HilbertTuple {
  const polBit = encodePolarisationBit(pol);
  const dirBit = encodeDirectionBit(dir);
  const auxByte = packHilbertAuxByte(oam, pol, dir);
  const wavelength51 = (BigInt(bin) << BigInt(SPECTRAL_GAP_BITS)) | gapValue;
  const packed59 = (wavelength51 << BigInt(HILBERT_AUX_BITS)) | BigInt(auxByte);
  const psiLabel = `Ψ(${lambdaNm.toFixed(6)}nm, m=${oam}, ${pol}, ${dir})`;

  return Object.freeze({
    profile: SPECTRAL_GAP_TUPLE_PROFILE,
    lambdaNm,
    bin,
    gapValue,
    wavelength51,
    oam,
    pol,
    polBit,
    dir,
    dirBit,
    auxByte,
    packed59,
    psiLabel,
  });
}

/**
 * Validates and constructs a canonical multi-coordinate Hilbert tuple `(λ, m, p, ±k̂)`
 * from an exact 51-bit wavelength scalar and mode coordinates. Fails closed on any
 * off-grid wavelength or out-of-range coordinate.
 */
export function packHilbertTuple(input: HilbertCoordinateInput): HilbertTuple {
  if (!input || typeof input !== "object") {
    throw new HilbertTupleError("INVALID_FRAME", "Hilbert tuple input must be an object.");
  }
  let bin: number;
  let gapValue: bigint;
  try {
    const unpacked = unpackSpectralGap(input.lambdaNm);
    bin = unpacked.bin;
    gapValue = unpacked.gapValue;
  } catch (err) {
    throw new HilbertTupleError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Wavelength does not sit on the exact 51-bit spectral-gap grid.",
    );
  }
  const oam = validateOam(input.oam);
  encodePolarisationBit(input.pol);
  encodeDirectionBit(input.dir);
  return buildHilbertTuple(input.lambdaNm, bin, gapValue, oam, input.pol, input.dir);
}

/**
 * Constructs a canonical multi-coordinate Hilbert tuple directly from `(bin, gapValue, oam, pol, dir)`.
 */
export function packHilbertTupleFromBin(input: HilbertBinCoordinateInput): HilbertTuple {
  if (!input || typeof input !== "object") {
    throw new HilbertTupleError("INVALID_FRAME", "Hilbert tuple input must be an object.");
  }
  let lambdaNm: number;
  try {
    lambdaNm = packSpectralGap(input.bin, input.gapValue);
  } catch (err) {
    throw new HilbertTupleError(
      "OFF_GRID_WAVELENGTH",
      err instanceof Error ? err.message : "Invalid (bin, gapValue) wavelength coordinates.",
    );
  }
  const oam = validateOam(input.oam);
  encodePolarisationBit(input.pol);
  encodeDirectionBit(input.dir);
  return buildHilbertTuple(lambdaNm, input.bin, input.gapValue, oam, input.pol, input.dir);
}

/**
 * Packs a Hilbert coordinate input into its canonical 59-bit unsigned integer:
 *   bits 58..8 = 51-bit wavelength integer
 *   bits  7..0 = 8-bit auxiliary mode byte (0..199)
 */
export function packHilbertTuple59(input: HilbertCoordinateInput): bigint {
  return packHilbertTuple(input).packed59;
}

/**
 * Unpacks a canonical 59-bit unsigned integer back into its exact `HilbertTuple`.
 * Fails closed on negative values, non-zero upper bits (>= 2^59), or reserved OAM (50..63).
 */
export function unpackHilbertTuple59(packed59: bigint): HilbertTuple {
  if (typeof packed59 !== "bigint" || packed59 < 0n || packed59 >= (1n << BigInt(HILBERT_TUPLE_TOTAL_BITS))) {
    throw new HilbertTupleError(
      "INVALID_PACKED_59",
      `Packed Hilbert tuple must be a 59-bit unsigned bigint (0..${(1n << 59n) - 1n}).`,
    );
  }
  const auxByte = Number(packed59 & 0xffn);
  const { oam, pol, dir } = unpackHilbertAuxByte(auxByte);
  const wavelength51 = packed59 >> BigInt(HILBERT_AUX_BITS);
  if (wavelength51 > SPECTRAL_GAP_MAX_51BIT_VALUE) {
    throw new HilbertTupleError("OFF_GRID_WAVELENGTH", "51-bit wavelength component exceeds maximum.");
  }
  const lambdaNm = pack51BitsToWavelength(wavelength51);
  const bin = Number(wavelength51 >> BigInt(SPECTRAL_GAP_BITS));
  const gapValue = wavelength51 & SPECTRAL_GAP_MAX_GAP_VALUE;
  return buildHilbertTuple(lambdaNm, bin, gapValue, oam, pol, dir);
}

/**
 * Packs a Hilbert coordinate input into its canonical fixed-width 9-byte binary record:
 *   bytes 0..7: IEEE-754 binary64 little-endian `lambdaNm`
 *   byte  8   : `auxByte` (uint8, 0..199)
 */
export function packHilbertTupleBytes(input: HilbertCoordinateInput): Uint8Array {
  const tuple = packHilbertTuple(input);
  const bytes = new Uint8Array(HILBERT_TUPLE_BYTES);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setFloat64(0, tuple.lambdaNm, true);
  bytes[8] = tuple.auxByte;
  return bytes;
}

/**
 * Unpacks a canonical fixed-width 9-byte binary record into its exact `HilbertTuple`.
 * Fails closed on wrong byte length, off-grid IEEE-754 wavelength, or reserved auxByte.
 */
export function unpackHilbertTupleBytes(bytes: Uint8Array): HilbertTuple {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== HILBERT_TUPLE_BYTES) {
    throw new HilbertTupleError(
      "INVALID_TUPLE_BYTES",
      `Canonical Hilbert tuple requires exactly ${HILBERT_TUPLE_BYTES} bytes.`,
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lambdaNm = view.getFloat64(0, true);
  const auxByte = bytes[8];
  const { oam, pol, dir } = unpackHilbertAuxByte(auxByte);
  return packHilbertTuple({ lambdaNm, oam, pol, dir });
}

/** Returns the exact 16-character lowercase hex representation of a binary64 number's IEEE-754 bits. */
export function float64ToIeee754Hex(value: number): string {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, value, false);
  return view.getBigUint64(0, false).toString(16).padStart(16, "0");
}

/** Converts a 16-character hex IEEE-754 binary64 bit pattern into a JavaScript number. */
export function ieee754HexToFloat64(hex: string): number {
  if (typeof hex !== "string" || !/^[0-9a-fA-F]{16}$/.test(hex)) {
    throw new HilbertTupleError("INVALID_TUPLE_BYTES", "IEEE-754 hex pattern must be 16 hex characters.");
  }
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setBigUint64(0, BigInt(`0x${hex}`), false);
  return view.getFloat64(0, false);
}

// ── Zero-Copy Typed Float64Array HilbertTupleFrame ───────────────────────

function validateTupleFloat64View(view: Float64Array): number {
  if (!(view instanceof Float64Array)) {
    throw new HilbertTupleError("INVALID_FRAME", "HilbertTupleFrame backing store must be a Float64Array.");
  }
  if (view.length === 0 || view.length % HILBERT_TUPLE_STRIDE !== 0) {
    throw new HilbertTupleError(
      "INVALID_FRAME",
      `HilbertTupleFrame Float64Array length must be a positive multiple of ${HILBERT_TUPLE_STRIDE} (received ${view.length}).`,
    );
  }
  const tupleCount = view.length / HILBERT_TUPLE_STRIDE;
  if (tupleCount > HILBERT_TUPLE_FRAME_MAX_LENGTH) {
    throw new HilbertTupleError(
      "INVALID_FRAME",
      `HilbertTupleFrame tuple count ${tupleCount} exceeds maximum (${HILBERT_TUPLE_FRAME_MAX_LENGTH}).`,
    );
  }
  for (let i = 0; i < tupleCount; i++) {
    const base = i * HILBERT_TUPLE_STRIDE;
    const lambdaNm = view[base];
    const oam = view[base + 1];
    const polBit = view[base + 2];
    const dirBit = view[base + 3];
    try {
      unpackWavelengthTo51Bits(lambdaNm);
    } catch (err) {
      throw new HilbertTupleError(
        "OFF_GRID_WAVELENGTH",
        `Tuple ${i}: ${err instanceof Error ? err.message : "off-grid wavelength."}`,
      );
    }
    validateOam(oam);
    decodePolarisationBit(polBit);
    decodeDirectionBit(dirBit);
  }
  return tupleCount;
}

function buildHilbertTupleFrame(view: Float64Array, tupleCount: number): HilbertTupleFrame {
  return Object.freeze({
    [HILBERT_TUPLE_FRAME_RUNTIME_TAG]: true as const,
    profile: SPECTRAL_GAP_TUPLE_PROFILE,
    data: view,
    length: tupleCount,
    stride: HILBERT_TUPLE_STRIDE,
    byteOffset: view.byteOffset,
    byteLength: view.byteLength,
  }) as HilbertTupleFrame;
}

/**
 * Packs a sequence of `(λ, m, p, ±k̂)` coordinates into a contiguous typed
 * `Float64Array` frame with stride 4: `[lambdaNm, oam, polBit, dirBit]`.
 */
export function createHilbertTupleFrame(tuples: readonly HilbertCoordinateInput[]): HilbertTupleFrame {
  if (!Array.isArray(tuples) || tuples.length === 0) {
    throw new HilbertTupleError("INVALID_FRAME", "HilbertTupleFrame requires at least one tuple.");
  }
  if (tuples.length > HILBERT_TUPLE_FRAME_MAX_LENGTH) {
    throw new HilbertTupleError(
      "INVALID_FRAME",
      `HilbertTupleFrame length ${tuples.length} exceeds maximum (${HILBERT_TUPLE_FRAME_MAX_LENGTH}).`,
    );
  }
  const view = new Float64Array(tuples.length * HILBERT_TUPLE_STRIDE);
  for (let i = 0; i < tuples.length; i++) {
    const packed = packHilbertTuple(tuples[i]);
    const base = i * HILBERT_TUPLE_STRIDE;
    view[base] = packed.lambdaNm;
    view[base + 1] = packed.oam;
    view[base + 2] = packed.polBit;
    view[base + 3] = packed.dirBit;
  }
  return buildHilbertTupleFrame(view, tuples.length);
}

/**
 * Wraps an existing `Float64Array` into a validated `HilbertTupleFrame` WITHOUT
 * copying the underlying `ArrayBuffer`. Every tuple is validated fail-closed.
 */
export function fromHilbertTupleFloat64Array(view: Float64Array): HilbertTupleFrame {
  const tupleCount = validateTupleFloat64View(view);
  return buildHilbertTupleFrame(view, tupleCount);
}

/** Runtime type guard for `HilbertTupleFrame` that re-verifies all elements fail-closed. */
export function isHilbertTupleFrame(value: unknown): value is HilbertTupleFrame {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Partial<HilbertTupleFrame>;
  if (candidate[HILBERT_TUPLE_FRAME_RUNTIME_TAG] !== true) return false;
  if (candidate.profile !== SPECTRAL_GAP_TUPLE_PROFILE) return false;
  if (candidate.stride !== HILBERT_TUPLE_STRIDE) return false;
  if (!(candidate.data instanceof Float64Array)) return false;
  if (
    candidate.length !== candidate.data.length / HILBERT_TUPLE_STRIDE ||
    candidate.byteOffset !== candidate.data.byteOffset ||
    candidate.byteLength !== candidate.data.byteLength
  ) {
    return false;
  }
  try {
    validateTupleFloat64View(candidate.data);
    return true;
  } catch {
    return false;
  }
}

/** Fail-closed runtime assertion for `HilbertTupleFrame`. */
export function assertHilbertTupleFrame(frame: unknown): asserts frame is HilbertTupleFrame {
  if (frame === null || typeof frame !== "object") {
    throw new HilbertTupleError("INVALID_FRAME", "Expected a HilbertTupleFrame object.");
  }
  const candidate = frame as Partial<HilbertTupleFrame>;
  if (
    candidate[HILBERT_TUPLE_FRAME_RUNTIME_TAG] !== true ||
    candidate.profile !== SPECTRAL_GAP_TUPLE_PROFILE ||
    candidate.stride !== HILBERT_TUPLE_STRIDE ||
    !(candidate.data instanceof Float64Array)
  ) {
    throw new HilbertTupleError("INVALID_FRAME", "Value is not a valid HilbertTupleFrame.");
  }
  const count = validateTupleFloat64View(candidate.data);
  if (
    candidate.length !== count ||
    candidate.byteOffset !== candidate.data.byteOffset ||
    candidate.byteLength !== candidate.data.byteLength
  ) {
    throw new HilbertTupleError("INVALID_FRAME", "HilbertTupleFrame metadata does not match backing Float64Array.");
  }
}

/**
 * Zero-copy `Float64Array.subarray` slice of a `HilbertTupleFrame` over tuple indices `[start, end)`.
 */
export function sliceHilbertTupleFrame(
  frame: HilbertTupleFrame,
  start: number,
  end: number = frame.length,
): HilbertTupleFrame {
  assertHilbertTupleFrame(frame);
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    throw new HilbertTupleError("BUFFER_BOUNDS", "Slice indices must be integers.");
  }
  if (start < 0 || end > frame.length || start >= end) {
    throw new HilbertTupleError(
      "BUFFER_BOUNDS",
      `Invalid slice range [${start}, ${end}) for HilbertTupleFrame of length ${frame.length}.`,
    );
  }
  const sub = frame.data.subarray(start * HILBERT_TUPLE_STRIDE, end * HILBERT_TUPLE_STRIDE);
  return fromHilbertTupleFloat64Array(sub);
}

/** Unpacks all tuples in a `HilbertTupleFrame` into frozen `HilbertTuple` objects. */
export function unpackHilbertTupleFrame(frame: HilbertTupleFrame): readonly HilbertTuple[] {
  assertHilbertTupleFrame(frame);
  const out: HilbertTuple[] = new Array(frame.length);
  for (let i = 0; i < frame.length; i++) {
    const base = i * HILBERT_TUPLE_STRIDE;
    out[i] = packHilbertTuple({
      lambdaNm: frame.data[base],
      oam: frame.data[base + 1],
      pol: decodePolarisationBit(frame.data[base + 2]),
      dir: decodeDirectionBit(frame.data[base + 3]),
    });
  }
  return out;
}

// ── Contiguous Zero-Copy Binary Buffer Serialization (`WLSHT001`) ────────

/**
 * Serializes a `HilbertTupleFrame` into an 8-byte-aligned binary `ArrayBuffer`:
 *   [0..7]   ASCII magic "WLSHT001"
 *   [8..11]  tupleCount (uint32 LE)
 *   [12..15] reserved flags = 0 (uint32 LE)
 *   [16..]   contiguous IEEE-754 Float64Array payload (`tupleCount * 4` float64s)
 */
export function packHilbertTupleFrameToBuffer(frame: HilbertTupleFrame): ArrayBuffer {
  assertHilbertTupleFrame(frame);
  const payloadBytes = frame.length * HILBERT_TUPLE_STRIDE * Float64Array.BYTES_PER_ELEMENT;
  const buffer = new ArrayBuffer(TUPLE_BUFFER_HEADER_BYTES + payloadBytes);
  new Uint8Array(buffer, 0, TUPLE_BUFFER_MAGIC.length).set(TUPLE_BUFFER_MAGIC);
  const view = new DataView(buffer);
  view.setUint32(8, frame.length, true);
  view.setUint32(12, 0, true);
  const payload = new Float64Array(buffer, TUPLE_BUFFER_HEADER_BYTES, frame.length * HILBERT_TUPLE_STRIDE);
  payload.set(frame.data);
  return buffer;
}

/**
 * Unpacks a `WLSHT001` binary buffer into a `HilbertTupleFrame` WITHOUT copying
 * the `Float64Array` payload. Fails closed on bad magic, non-zero reserved flags,
 * trailing bytes, or any invalid tuple coordinate.
 */
export function unpackHilbertTupleFrameFromBuffer(buffer: ArrayBuffer): HilbertTupleFrame {
  if (!(buffer instanceof ArrayBuffer)) {
    throw new HilbertTupleError("BUFFER_BOUNDS", "Expected an ArrayBuffer.");
  }
  if (buffer.byteLength < TUPLE_BUFFER_HEADER_BYTES) {
    throw new HilbertTupleError("BUFFER_BOUNDS", "Buffer is shorter than the 16-byte tuple frame header.");
  }
  const magic = new Uint8Array(buffer, 0, TUPLE_BUFFER_MAGIC.length);
  for (let i = 0; i < TUPLE_BUFFER_MAGIC.length; i++) {
    if (magic[i] !== TUPLE_BUFFER_MAGIC[i]) {
      throw new HilbertTupleError("BUFFER_BOUNDS", "Invalid Hilbert tuple frame buffer magic.");
    }
  }
  const view = new DataView(buffer);
  const tupleCount = view.getUint32(8, true);
  const reserved = view.getUint32(12, true);
  if (reserved !== 0) {
    throw new HilbertTupleError("BUFFER_BOUNDS", "Non-zero reserved flags in Hilbert tuple frame header.");
  }
  if (tupleCount === 0 || tupleCount > HILBERT_TUPLE_FRAME_MAX_LENGTH) {
    throw new HilbertTupleError("BUFFER_BOUNDS", `Invalid tuple count ${tupleCount} in buffer header.`);
  }
  const expectedBytes =
    TUPLE_BUFFER_HEADER_BYTES + tupleCount * HILBERT_TUPLE_STRIDE * Float64Array.BYTES_PER_ELEMENT;
  if (buffer.byteLength !== expectedBytes) {
    throw new HilbertTupleError(
      "BUFFER_BOUNDS",
      `Buffer byteLength ${buffer.byteLength} does not match expected ${expectedBytes} bytes.`,
    );
  }
  const payload = new Float64Array(buffer, TUPLE_BUFFER_HEADER_BYTES, tupleCount * HILBERT_TUPLE_STRIDE);
  return fromHilbertTupleFloat64Array(payload);
}

// ── Deterministic Domain-Separated SHA-256 Frame Anchor ──────────────────

/**
 * Computes a deterministic, endian-independent SHA-256 structural anchor over
 * all canonical 9-byte tuple records in a `HilbertTupleFrame`.
 */
export function computeHilbertTupleFrameAnchor(frame: HilbertTupleFrame): string {
  assertHilbertTupleFrame(frame);
  const totalBytes = TUPLE_FRAME_ANCHOR_DOMAIN.length + 4 + frame.length * HILBERT_TUPLE_BYTES;
  const buf = new Uint8Array(totalBytes);
  buf.set(TUPLE_FRAME_ANCHOR_DOMAIN, 0);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setUint32(TUPLE_FRAME_ANCHOR_DOMAIN.length, frame.length, true);
  let cursor = TUPLE_FRAME_ANCHOR_DOMAIN.length + 4;
  for (let i = 0; i < frame.length; i++) {
    const base = i * HILBERT_TUPLE_STRIDE;
    const lambdaNm = frame.data[base];
    const oam = frame.data[base + 1];
    const polBit = frame.data[base + 2];
    const dirBit = frame.data[base + 3];
    dv.setFloat64(cursor, lambdaNm, true);
    buf[cursor + 8] = (oam << 2) | (polBit << 1) | dirBit;
    cursor += HILBERT_TUPLE_BYTES;
  }
  const digest = sha256(buf);
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Total CE128 bins re-exported for tuple callers. */
export const HILBERT_WAVELENGTH_BINS = SPECTRAL_GAP_BINS;

// ── Standing-Wave Bidirectional Ack-Latch (Claim #11, WLS_STANDING_WAVE_LATCH/1) ──

export const STANDING_WAVE_LATCH_PROFILE = "WLS_STANDING_WAVE_LATCH/1" as const;
export const STANDING_WAVE_DEFAULT_MAX_IN_FLIGHT = 256;
export const STANDING_WAVE_MAX_IN_FLIGHT = 4_096;
export const STANDING_WAVE_DEFAULT_MAX_SETTLED_HISTORY = 4_096;

const STANDING_WAVE_CHUNK_TUPLE_DOMAIN = UTF8.encode("WLS_STANDING_WAVE_CHUNK_TUPLE/1\0");

function normalizeHilbertTupleInput(input: HilbertTuple | bigint): HilbertTuple {
  if (typeof input === "bigint") {
    return unpackHilbertTuple59(input);
  }
  if (!input || typeof input !== "object") {
    throw new HilbertTupleError("INVALID_FRAME", "Expected a HilbertTuple or 59-bit packed bigint.");
  }
  const verified = packHilbertTuple({
    lambdaNm: input.lambdaNm,
    oam: input.oam,
    pol: input.pol,
    dir: input.dir,
  });
  if (typeof input.packed59 === "bigint" && input.packed59 !== verified.packed59) {
    throw new HilbertTupleError(
      "STANDING_WAVE_MISMATCH",
      "HilbertTuple packed59 does not match its coordinate fields.",
    );
  }
  return verified;
}

/**
 * Produces the exact bidirectional standing-wave mirror of a 59-bit Hilbert tuple
 * by inverting only the propagation direction coordinate (`+k` <-> `-k`) while
 * keeping `(λ, m, p)` bit-for-bit identical (`packed59 ^ 1n`).
 *
 * Strictly a classical protocol state primitive — not physical optical trapping.
 */
export function mirrorHilbertTuple(tupleOrPacked: HilbertTuple | bigint): HilbertTuple {
  const verified = normalizeHilbertTupleInput(tupleOrPacked);
  return unpackHilbertTuple59(verified.packed59 ^ 1n);
}

/**
 * Returns true iff `forward` is a valid `+k` tuple, `reverse` is a valid `-k`
 * tuple, and their `(λ, m, p)` coordinates are bit-for-bit identical.
 * Never throws on malformed inputs; returns `false` fail-closed.
 */
export function isStandingWavePair(
  forward: HilbertTuple | bigint,
  reverse: HilbertTuple | bigint,
): boolean {
  try {
    const f = normalizeHilbertTupleInput(forward);
    const r = normalizeHilbertTupleInput(reverse);
    return f.dir === "+k" && r.dir === "-k" && (f.packed59 ^ 1n) === r.packed59;
  } catch {
    return false;
  }
}

export interface DeriveChunkHilbertTupleParams {
  /** Non-negative chunk sequence index. */
  readonly chunkIndex: number;
  /** Optional active Hub lane identifier (0..15, defaults to 2 = P2P_FILE_SHARING). */
  readonly laneId?: number;
  /** Optional transfer/upload session identifier. */
  readonly sessionId?: string;
  /** Optional SHA-256 hex digest or anchor of the chunk payload. */
  readonly payloadAnchorHex?: string;
  /** Optional explicit OAM mode (0..49); derived deterministically if omitted. */
  readonly oam?: number;
  /** Optional polarisation ("H" | "V", defaults to "H"). */
  readonly pol?: WlsPolarisation;
  /** Optional propagation direction ("+k" | "-k", defaults to "+k"). */
  readonly dir?: WlsPropagationDir;
}

/**
 * Deterministically maps chunk metadata onto an exact on-grid 59-bit Hilbert
 * tuple `(λ, m, p, ±k̂)` so outgoing `+k` chunks and their `-k` mirror acks are
 * uniquely paired without altering any encrypted payload or wire format.
 */
export function deriveChunkHilbertTuple(params: DeriveChunkHilbertTupleParams): HilbertTuple {
  if (!params || typeof params !== "object") {
    throw new HilbertTupleError("INVALID_FRAME", "deriveChunkHilbertTuple requires a parameter object.");
  }
  const { chunkIndex } = params;
  if (typeof chunkIndex !== "number" || !Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
    throw new HilbertTupleError("INVALID_FRAME", `chunkIndex must be a non-negative safe integer (received ${String(chunkIndex)}).`);
  }
  const laneId = params.laneId ?? 2;
  if (typeof laneId !== "number" || !Number.isInteger(laneId) || laneId < 0 || laneId > 15) {
    throw new HilbertTupleError("INVALID_FRAME", `laneId must be an integer 0..15 (received ${String(laneId)}).`);
  }
  const sessionId = params.sessionId ?? "";
  if (typeof sessionId !== "string" || sessionId.length > 256) {
    throw new HilbertTupleError("INVALID_FRAME", "sessionId must be a string up to 256 characters.");
  }
  const payloadAnchorHex = params.payloadAnchorHex ?? "";
  if (typeof payloadAnchorHex !== "string" || payloadAnchorHex.length > 128) {
    throw new HilbertTupleError("INVALID_FRAME", "payloadAnchorHex must be a string up to 128 characters.");
  }
  const pol: WlsPolarisation = params.pol ?? "H";
  const dir: WlsPropagationDir = params.dir ?? "+k";
  encodePolarisationBit(pol);
  encodeDirectionBit(dir);

  const descriptor = UTF8.encode(`${laneId}|${sessionId}|${chunkIndex}|${payloadAnchorHex}`);
  const msg = new Uint8Array(STANDING_WAVE_CHUNK_TUPLE_DOMAIN.length + descriptor.length);
  msg.set(STANDING_WAVE_CHUNK_TUPLE_DOMAIN, 0);
  msg.set(descriptor, STANDING_WAVE_CHUNK_TUPLE_DOMAIN.length);
  const digest = sha256(msg);

  // Pack 51 bits deterministically from digest[0..6] (masked to SPECTRAL_GAP_MAX_51BIT_VALUE).
  let bits51 = 0n;
  for (let i = 0; i < 7; i++) {
    bits51 = (bits51 << 8n) | BigInt(digest[i]);
  }
  bits51 &= SPECTRAL_GAP_MAX_51BIT_VALUE;
  const lambdaNm = pack51BitsToWavelength(bits51);
  const oam = params.oam !== undefined ? validateOam(params.oam) : digest[7] % HILBERT_OAM_COUNT;
  return packHilbertTuple({ lambdaNm, oam, pol, dir });
}

export interface StandingWaveLatchEntry {
  readonly chunkIndex: number;
  readonly forwardTuple: HilbertTuple;
  readonly expectedAckTuple: HilbertTuple;
  readonly latchedAtMs: number;
  readonly retransmitCount: number;
}

export interface StandingWaveLatchOptions {
  /** Contiguous already-verified chunk index watermark (for resumed sessions). Defaults to 0. */
  readonly initialSettledIndex?: number;
  /** Maximum concurrent in-flight latched chunks (1..4096). Defaults to 256. */
  readonly maxInFlight?: number;
  /** Maximum retained settled tuple records for duplicate suppression. Defaults to 4096. */
  readonly maxSettledHistory?: number;
}

export type StandingWaveLatchResult =
  | {
      readonly status: "latched";
      readonly chunkIndex: number;
      readonly forwardTuple: HilbertTuple;
      readonly expectedAckTuple: HilbertTuple;
      readonly inFlightCount: number;
    }
  | {
      readonly status: "duplicate_in_flight";
      readonly chunkIndex: number;
      readonly forwardTuple: HilbertTuple;
      readonly expectedAckTuple: HilbertTuple;
      readonly retransmitCount: number;
      readonly inFlightCount: number;
    }
  | {
      readonly status: "already_settled";
      readonly chunkIndex: number;
      readonly forwardTuple: HilbertTuple;
      readonly inFlightCount: number;
    };

export type StandingWaveAckResult =
  | {
      readonly status: "acked";
      readonly chunkIndex: number;
      readonly forwardTuple: HilbertTuple;
      readonly reverseTuple: HilbertTuple;
      readonly inFlightCount: number;
      readonly contiguousSettledIndex: number;
    }
  | {
      readonly status: "duplicate_ack";
      readonly chunkIndex: number;
      readonly reverseTuple: HilbertTuple;
      readonly duplicateAckCount: number;
      readonly inFlightCount: number;
      readonly contiguousSettledIndex: number;
    };

export interface StandingWaveLatchStats {
  readonly profile: typeof STANDING_WAVE_LATCH_PROFILE;
  readonly latchedCount: number;
  readonly ackedCount: number;
  readonly duplicateLatchCount: number;
  readonly duplicateAckCount: number;
  readonly inFlightCount: number;
  readonly contiguousSettledIndex: number;
}

/**
 * Standing-Wave Bidirectional Ack-Latch (Claim #11).
 *
 * Pairs each outgoing `+k` Hilbert tuple with its exact `-k` mirror
 * acknowledgement tuple. A chunk remains latched in-flight until its exact
 * mirror `-k` tuple arrives, while duplicate transmissions and duplicate acks
 * are cleanly suppressed and mismatched tuples fail closed.
 *
 * Classical protocol state machine — makes no claim of physical optical trapping.
 */
export class StandingWaveAckLatch {
  readonly profile = STANDING_WAVE_LATCH_PROFILE;
  private readonly inFlight = new Map<
    number,
    {
      forwardTuple: HilbertTuple;
      expectedAckTuple: HilbertTuple;
      latchedAtMs: number;
      retransmitCount: number;
    }
  >();
  private readonly settled = new Map<number, bigint>();
  private readonly maxInFlight: number;
  private readonly maxSettledHistory: number;
  private contiguousSettledIndex: number;
  private latchedCount = 0;
  private ackedCount = 0;
  private duplicateLatchCount = 0;
  private duplicateAckCount = 0;

  constructor(options?: StandingWaveLatchOptions) {
    const initialSettledIndex = options?.initialSettledIndex ?? 0;
    const maxInFlight = options?.maxInFlight ?? STANDING_WAVE_DEFAULT_MAX_IN_FLIGHT;
    const maxSettledHistory = options?.maxSettledHistory ?? STANDING_WAVE_DEFAULT_MAX_SETTLED_HISTORY;
    if (!Number.isSafeInteger(initialSettledIndex) || initialSettledIndex < 0) {
      throw new HilbertTupleError("INVALID_FRAME", "initialSettledIndex must be a non-negative safe integer.");
    }
    if (!Number.isSafeInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > STANDING_WAVE_MAX_IN_FLIGHT) {
      throw new HilbertTupleError(
        "INVALID_FRAME",
        `maxInFlight must be an integer in 1..${STANDING_WAVE_MAX_IN_FLIGHT}.`,
      );
    }
    if (!Number.isSafeInteger(maxSettledHistory) || maxSettledHistory < 1) {
      throw new HilbertTupleError("INVALID_FRAME", "maxSettledHistory must be a positive safe integer.");
    }
    this.contiguousSettledIndex = initialSettledIndex;
    this.maxInFlight = maxInFlight;
    this.maxSettledHistory = maxSettledHistory;
  }

  /**
   * Latches an outgoing `+k` chunk tuple. Fails closed if `forward` is not `+k`
   * or if `chunkIndex` is bound to a conflicting tuple. Suppresses duplicate
   * latches of the exact same `(chunkIndex, forwardTuple)`.
   */
  latchOutgoing(
    chunkIndex: number,
    forward: HilbertTuple | bigint,
    nowMs = Date.now(),
  ): StandingWaveLatchResult {
    if (typeof chunkIndex !== "number" || !Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
      throw new HilbertTupleError("INVALID_FRAME", "chunkIndex must be a non-negative safe integer.");
    }
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0) {
      throw new HilbertTupleError("INVALID_FRAME", "nowMs must be a non-negative finite number.");
    }
    const forwardTuple = normalizeHilbertTupleInput(forward);
    if (forwardTuple.dir !== "+k") {
      throw new HilbertTupleError(
        "STANDING_WAVE_MISMATCH",
        `Outgoing standing-wave latch requires "+k" direction (received "${forwardTuple.dir}").`,
      );
    }

    const settledPacked = this.settled.get(chunkIndex);
    if (settledPacked !== undefined) {
      if (settledPacked !== forwardTuple.packed59) {
        throw new HilbertTupleError(
          "STANDING_WAVE_MISMATCH",
          `Chunk ${chunkIndex} was already settled with a different +k tuple.`,
        );
      }
      this.duplicateLatchCount += 1;
      return Object.freeze({
        status: "already_settled" as const,
        chunkIndex,
        forwardTuple,
        inFlightCount: this.inFlight.size,
      });
    }
    if (chunkIndex < this.contiguousSettledIndex) {
      this.duplicateLatchCount += 1;
      return Object.freeze({
        status: "already_settled" as const,
        chunkIndex,
        forwardTuple,
        inFlightCount: this.inFlight.size,
      });
    }

    const existing = this.inFlight.get(chunkIndex);
    if (existing) {
      if (existing.forwardTuple.packed59 !== forwardTuple.packed59) {
        throw new HilbertTupleError(
          "STANDING_WAVE_MISMATCH",
          `Chunk ${chunkIndex} is already latched in-flight with a different +k tuple.`,
        );
      }
      existing.retransmitCount += 1;
      this.duplicateLatchCount += 1;
      return Object.freeze({
        status: "duplicate_in_flight" as const,
        chunkIndex,
        forwardTuple: existing.forwardTuple,
        expectedAckTuple: existing.expectedAckTuple,
        retransmitCount: existing.retransmitCount,
        inFlightCount: this.inFlight.size,
      });
    }

    if (this.inFlight.size >= this.maxInFlight) {
      throw new HilbertTupleError(
        "BUFFER_BOUNDS",
        `Standing-wave latch capacity reached (${this.maxInFlight} in-flight chunks).`,
      );
    }

    const expectedAckTuple = mirrorHilbertTuple(forwardTuple);
    this.inFlight.set(chunkIndex, {
      forwardTuple,
      expectedAckTuple,
      latchedAtMs: nowMs,
      retransmitCount: 0,
    });
    this.latchedCount += 1;

    return Object.freeze({
      status: "latched" as const,
      chunkIndex,
      forwardTuple,
      expectedAckTuple,
      inFlightCount: this.inFlight.size,
    });
  }

  /**
   * Matches an inbound `-k` mirror acknowledgement tuple against the latched
   * `+k` chunk tuple. Releases the chunk on exact match, suppresses duplicate
   * acks for already-settled chunks, and fails closed on any mismatch.
   */
  acknowledge(chunkIndex: number, reverse: HilbertTuple | bigint): StandingWaveAckResult {
    if (typeof chunkIndex !== "number" || !Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
      throw new HilbertTupleError("INVALID_FRAME", "chunkIndex must be a non-negative safe integer.");
    }
    const reverseTuple = normalizeHilbertTupleInput(reverse);
    if (reverseTuple.dir !== "-k") {
      throw new HilbertTupleError(
        "STANDING_WAVE_MISMATCH",
        `Standing-wave acknowledgement requires "-k" direction (received "${reverseTuple.dir}").`,
      );
    }

    const pending = this.inFlight.get(chunkIndex);
    if (pending) {
      if (!isStandingWavePair(pending.forwardTuple, reverseTuple)) {
        throw new HilbertTupleError(
          "STANDING_WAVE_MISMATCH",
          `Inbound -k ack tuple does not mirror latched +k tuple for chunk ${chunkIndex}.`,
        );
      }
      this.inFlight.delete(chunkIndex);
      this.settled.set(chunkIndex, pending.forwardTuple.packed59);
      this.ackedCount += 1;

      while (this.settled.has(this.contiguousSettledIndex)) {
        this.contiguousSettledIndex += 1;
      }
      if (this.settled.size > this.maxSettledHistory) {
        for (const key of this.settled.keys()) {
          if (key < this.contiguousSettledIndex) {
            this.settled.delete(key);
            if (this.settled.size <= this.maxSettledHistory) break;
          }
        }
      }

      return Object.freeze({
        status: "acked" as const,
        chunkIndex,
        forwardTuple: pending.forwardTuple,
        reverseTuple,
        inFlightCount: this.inFlight.size,
        contiguousSettledIndex: this.contiguousSettledIndex,
      });
    }

    const settledPacked = this.settled.get(chunkIndex);
    if (settledPacked !== undefined) {
      if (!isStandingWavePair(settledPacked, reverseTuple)) {
        throw new HilbertTupleError(
          "STANDING_WAVE_MISMATCH",
          `Duplicate -k ack tuple does not match settled +k tuple for chunk ${chunkIndex}.`,
        );
      }
      this.duplicateAckCount += 1;
      return Object.freeze({
        status: "duplicate_ack" as const,
        chunkIndex,
        reverseTuple,
        duplicateAckCount: this.duplicateAckCount,
        inFlightCount: this.inFlight.size,
        contiguousSettledIndex: this.contiguousSettledIndex,
      });
    }

    if (chunkIndex < this.contiguousSettledIndex) {
      this.duplicateAckCount += 1;
      return Object.freeze({
        status: "duplicate_ack" as const,
        chunkIndex,
        reverseTuple,
        duplicateAckCount: this.duplicateAckCount,
        inFlightCount: this.inFlight.size,
        contiguousSettledIndex: this.contiguousSettledIndex,
      });
    }

    throw new HilbertTupleError(
      "STANDING_WAVE_MISMATCH",
      `Received -k ack for unlatched chunk ${chunkIndex}.`,
    );
  }

  isInFlight(chunkIndex: number): boolean {
    return this.inFlight.has(chunkIndex);
  }

  isSettled(chunkIndex: number): boolean {
    return chunkIndex < this.contiguousSettledIndex || this.settled.has(chunkIndex);
  }

  getInFlight(chunkIndex: number): StandingWaveLatchEntry | null {
    const entry = this.inFlight.get(chunkIndex);
    if (!entry) return null;
    return Object.freeze({
      chunkIndex,
      forwardTuple: entry.forwardTuple,
      expectedAckTuple: entry.expectedAckTuple,
      latchedAtMs: entry.latchedAtMs,
      retransmitCount: entry.retransmitCount,
    });
  }

  inFlightIndices(): number[] {
    return Array.from(this.inFlight.keys()).sort((a, b) => a - b);
  }

  getContiguousSettledIndex(): number {
    return this.contiguousSettledIndex;
  }

  getStats(): StandingWaveLatchStats {
    return Object.freeze({
      profile: STANDING_WAVE_LATCH_PROFILE,
      latchedCount: this.latchedCount,
      ackedCount: this.ackedCount,
      duplicateLatchCount: this.duplicateLatchCount,
      duplicateAckCount: this.duplicateAckCount,
      inFlightCount: this.inFlight.size,
      contiguousSettledIndex: this.contiguousSettledIndex,
    });
  }
}
