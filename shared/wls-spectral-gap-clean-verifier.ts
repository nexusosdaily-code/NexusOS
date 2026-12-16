// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Independent Clean-Room Verifier for `WLS_SPECTRAL_GAP/1` and
 * `WLS_SPECTRAL_GAP_TUPLES/1`.
 *
 * ZERO IMPORTS from the main encoder (`wls-spectral-gap.ts`,
 * `wls-spectral-gap-v2.ts`, `wls-spectral-gap-frames.ts`,
 * `wls-spectral-gap-tuples.ts`, `wnsp-model.ts`, or any external library).
 *
 * Independent verification method:
 * Rather than repeating floating-point arithmetic `(nm - 380) / 3.125`, this
 * clean-room verifier extracts the raw 64-bit IEEE-754 binary64 bit pattern
 * `(sign, biasedExponent, mantissa)` via `DataView.getBigUint64` and performs
 * 100% exact `BigInt` rational arithmetic in units of `2^-43 nm`:
 *
 *   - For `x ∈ [380, 512)`: IEEE-754 exponent `e = 8` (`biased = 1031`),
 *     `ulp(x) = 2^-44 nm`. Exact divisibility by `2^-43 nm` holds iff
 *     `(mantissa & 1n) === 0n`. Scaled integer: `((1n << 52n) | mantissa) >> 1n`.
 *   - For `x ∈ [512, 780)`: IEEE-754 exponent `e = 9` (`biased = 1032`),
 *     `ulp(x) = 2^-43 nm`. Every binary64 in this range is an exact integer
 *     multiple of `2^-43 nm`: `((1n << 52n) | mantissa)`.
 *   - Any other sign or exponent fails closed immediately.
 *   - Exact Euclidean division by `CE_STEP_SCALED = 25 * 2^40` (`3.125 * 2^43`)
 *     yields `bin` and `gapValue`, checked against `0 <= bin < 128` and
 *     `0 <= gapValue < 2^44`.
 *
 * Security boundary:
 * - Verifies deterministic mathematical bijection and coordinate range bounds
 *   ONLY — never a cryptographic primitive.
 */

const CLEAN_NM_MIN_SCALED = 380n << 43n; // 380 * 2^43
const CLEAN_NM_MAX_SCALED = 780n << 43n; // 780 * 2^43
const CLEAN_CE_STEP_SCALED = 25n << 40n; // 3.125 * 2^43 = (25/8) * 2^43
const CLEAN_CE_BINS = 128n;
const CLEAN_GAP_SUB_STATES = 1n << 44n;
const CLEAN_IMPLICIT_BIT = 1n << 52n;
const CLEAN_MANTISSA_MASK = CLEAN_IMPLICIT_BIT - 1n;

const CLEAN_OAM_MAX = 49;
const CLEAN_AUX_MAX = 199;
const CLEAN_TUPLE_BYTES = 9;
const CLEAN_TUPLE_STRIDE = 4;
const CLEAN_HEADER_BYTES = 16;
const CLEAN_MAX_FRAME_TUPLES = 65_536;
const CLEAN_MAGIC = [0x57, 0x4c, 0x53, 0x48, 0x54, 0x30, 0x30, 0x31] as const; // "WLSHT001"

export type CleanPolarisation = "H" | "V";
export type CleanDirection = "+k" | "-k";

export class CleanRoomVerifierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CleanRoomVerifierError";
  }
}

export interface CleanDecodedWavelength {
  readonly bin: number;
  readonly gapValue: bigint;
  readonly wavelength51: bigint;
  readonly ieee754Hex: string;
  readonly exponent: 8 | 9;
}

export interface CleanDecodedTuple {
  readonly lambdaNm: number;
  readonly ieee754Hex: string;
  readonly bin: number;
  readonly gapValue: bigint;
  readonly wavelength51: bigint;
  readonly oam: number;
  readonly pol: CleanPolarisation;
  readonly polBit: 0 | 1;
  readonly dir: CleanDirection;
  readonly dirBit: 0 | 1;
  readonly auxByte: number;
  readonly packed59: bigint;
}

function numberToBits64(nm: number): bigint {
  if (typeof nm !== "number") {
    throw new CleanRoomVerifierError("Wavelength must be a JavaScript number.");
  }
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, nm, false);
  return view.getBigUint64(0, false);
}

function bits64ToNumber(bits: bigint): number {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setBigUint64(0, bits, false);
  return view.getFloat64(0, false);
}

function bits64ToHex(bits: bigint): string {
  return bits.toString(16).padStart(16, "0");
}

function hexToBits64(hex: string): bigint {
  if (typeof hex !== "string" || !/^[0-9a-fA-F]{16}$/.test(hex)) {
    throw new CleanRoomVerifierError("IEEE-754 hex string must be exactly 16 hex characters.");
  }
  return BigInt(`0x${hex}`);
}

/**
 * Clean-room bit-exact decoder from raw 64-bit IEEE-754 binary64 bits.
 * Uses zero floating-point arithmetic.
 */
export function cleanDecodeWavelengthBits64(bits: bigint): CleanDecodedWavelength {
  if (typeof bits !== "bigint" || bits < 0n || bits > 0xffff_ffff_ffff_ffffn) {
    throw new CleanRoomVerifierError("IEEE-754 bit pattern must be an unsigned 64-bit bigint.");
  }
  const sign = bits >> 63n;
  if (sign !== 0n) {
    throw new CleanRoomVerifierError("Negative or -0 wavelength rejected.");
  }
  const biasedExp = Number((bits >> 52n) & 0x7ffn);
  if (biasedExp === 0x7ff) {
    throw new CleanRoomVerifierError("Non-finite (NaN or Infinity) wavelength rejected.");
  }
  const mantissa = bits & CLEAN_MANTISSA_MASK;
  const significand = CLEAN_IMPLICIT_BIT | mantissa;

  // Value = significand * 2^(unbiasedExp - 52).
  // We want exact integer multiple of 2^-43 nm:
  //   unbiasedExp = 8 (biased 1031): [256, 512), value = significand * 2^-44 => even significand required.
  //   unbiasedExp = 9 (biased 1032): [512, 1024), value = significand * 2^-43 => always exact.
  let scaledNm: bigint;
  let exponent: 8 | 9;
  if (biasedExp === 1031) {
    if ((significand & 1n) !== 0n) {
      throw new CleanRoomVerifierError(
        "Off-grid half-ULP (2^-44 nm) wavelength in [380, 512) nm rejected.",
      );
    }
    scaledNm = significand >> 1n;
    exponent = 8;
  } else if (biasedExp === 1032) {
    scaledNm = significand;
    exponent = 9;
  } else {
    throw new CleanRoomVerifierError(
      `Wavelength exponent ${biasedExp - 1023} falls outside [380, 780) nm.`,
    );
  }

  if (scaledNm < CLEAN_NM_MIN_SCALED || scaledNm >= CLEAN_NM_MAX_SCALED) {
    throw new CleanRoomVerifierError("Wavelength falls outside [380, 780) nm.");
  }

  const offsetFromMin = scaledNm - CLEAN_NM_MIN_SCALED;
  const binBig = offsetFromMin / CLEAN_CE_STEP_SCALED;
  const gapValue = offsetFromMin % CLEAN_CE_STEP_SCALED;

  if (binBig < 0n || binBig >= CLEAN_CE_BINS) {
    throw new CleanRoomVerifierError("Wavelength falls outside the 128 CE128 bins.");
  }
  if (gapValue < 0n || gapValue >= CLEAN_GAP_SUB_STATES) {
    throw new CleanRoomVerifierError(
      "Wavelength offset inside CE128 bin is >= 2.0 nm (outside exact 44-bit sub-grid).",
    );
  }

  const bin = Number(binBig);
  const wavelength51 = (binBig << 44n) | gapValue;
  return {
    bin,
    gapValue,
    wavelength51,
    ieee754Hex: bits64ToHex(bits),
    exponent,
  };
}

/** Clean-room decoder from a JavaScript binary64 number. */
export function cleanDecodeWavelength51(nm: number): CleanDecodedWavelength {
  return cleanDecodeWavelengthBits64(numberToBits64(nm));
}

/** Clean-room decoder from a 16-character IEEE-754 hex bit pattern. */
export function cleanDecodeIeee754Hex(hex: string): CleanDecodedWavelength {
  return cleanDecodeWavelengthBits64(hexToBits64(hex));
}

/**
 * Clean-room bit-exact encoder from `(bin, gapValue)` directly to raw IEEE-754
 * 64-bit bits and JavaScript number, using zero floating-point arithmetic.
 */
export function cleanEncodeWavelength51(
  bin: number,
  gapValue: bigint,
): { lambdaNm: number; ieee754Hex: string; bits64: bigint } {
  if (!Number.isInteger(bin) || bin < 0 || bin >= 128 || Object.is(bin, -0)) {
    throw new CleanRoomVerifierError("Bin must be an integer 0–127.");
  }
  if (typeof gapValue !== "bigint" || gapValue < 0n || gapValue >= CLEAN_GAP_SUB_STATES) {
    throw new CleanRoomVerifierError("gapValue must be an unsigned 44-bit bigint.");
  }
  const scaledNm = CLEAN_NM_MIN_SCALED + BigInt(bin) * CLEAN_CE_STEP_SCALED + gapValue;
  const threshold512Scaled = 512n << 43n; // 2^52

  let bits64: bigint;
  if (scaledNm < threshold512Scaled) {
    // [380, 512): exponent 8 (biased 1031), significand = scaledNm << 1
    const significand = scaledNm << 1n;
    const mantissa = significand & CLEAN_MANTISSA_MASK;
    bits64 = (1031n << 52n) | mantissa;
  } else {
    // [512, 780): exponent 9 (biased 1032), significand = scaledNm
    const mantissa = scaledNm & CLEAN_MANTISSA_MASK;
    bits64 = (1032n << 52n) | mantissa;
  }

  return {
    lambdaNm: bits64ToNumber(bits64),
    ieee754Hex: bits64ToHex(bits64),
    bits64,
  };
}

/** Clean-room auxiliary mode byte decoder. */
export function cleanDecodeAuxByte(auxByte: number): {
  oam: number;
  pol: CleanPolarisation;
  polBit: 0 | 1;
  dir: CleanDirection;
  dirBit: 0 | 1;
} {
  if (
    typeof auxByte !== "number" ||
    !Number.isInteger(auxByte) ||
    Object.is(auxByte, -0) ||
    auxByte < 0 ||
    auxByte > 255
  ) {
    throw new CleanRoomVerifierError("auxByte must be an integer 0–255.");
  }
  const oam = auxByte >>> 2;
  if (oam > CLEAN_OAM_MAX) {
    throw new CleanRoomVerifierError(`Reserved OAM mode ${oam} in auxByte ${auxByte}.`);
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

/** Clean-room 59-bit packed tuple decoder. */
export function cleanDecodeTuple59(packed59: bigint): CleanDecodedTuple {
  if (typeof packed59 !== "bigint" || packed59 < 0n || packed59 >= (1n << 59n)) {
    throw new CleanRoomVerifierError("packed59 must be a 59-bit unsigned bigint.");
  }
  const auxByte = Number(packed59 & 0xffn);
  const { oam, pol, polBit, dir, dirBit } = cleanDecodeAuxByte(auxByte);
  const wavelength51 = packed59 >> 8n;
  const bin = Number(wavelength51 >> 44n);
  const gapValue = wavelength51 & ((1n << 44n) - 1n);
  const encoded = cleanEncodeWavelength51(bin, gapValue);
  return {
    lambdaNm: encoded.lambdaNm,
    ieee754Hex: encoded.ieee754Hex,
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
  };
}

/** Clean-room 9-byte canonical binary tuple decoder. */
export function cleanDecodeTupleBytes(bytes: Uint8Array): CleanDecodedTuple {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== CLEAN_TUPLE_BYTES) {
    throw new CleanRoomVerifierError(`Expected exactly ${CLEAN_TUPLE_BYTES} bytes.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bits64 = view.getBigUint64(0, true);
  const decodedWavelength = cleanDecodeWavelengthBits64(bits64);
  const auxByte = bytes[8];
  const { oam, pol, polBit, dir, dirBit } = cleanDecodeAuxByte(auxByte);
  const packed59 = (decodedWavelength.wavelength51 << 8n) | BigInt(auxByte);
  return {
    lambdaNm: bits64ToNumber(bits64),
    ieee754Hex: decodedWavelength.ieee754Hex,
    bin: decodedWavelength.bin,
    gapValue: decodedWavelength.gapValue,
    wavelength51: decodedWavelength.wavelength51,
    oam,
    pol,
    polBit,
    dir,
    dirBit,
    auxByte,
    packed59,
  };
}

/** Clean-room `WLSHT001` binary buffer decoder. */
export function cleanDecodeTupleFrameBuffer(buffer: ArrayBuffer): CleanDecodedTuple[] {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < CLEAN_HEADER_BYTES) {
    throw new CleanRoomVerifierError("Invalid or truncated WLSHT001 buffer.");
  }
  const header = new Uint8Array(buffer, 0, 8);
  for (let i = 0; i < 8; i++) {
    if (header[i] !== CLEAN_MAGIC[i]) {
      throw new CleanRoomVerifierError("Invalid WLSHT001 buffer magic.");
    }
  }
  const dv = new DataView(buffer);
  const tupleCount = dv.getUint32(8, true);
  const reserved = dv.getUint32(12, true);
  if (reserved !== 0) {
    throw new CleanRoomVerifierError("Non-zero reserved flags in WLSHT001 header.");
  }
  if (tupleCount === 0 || tupleCount > CLEAN_MAX_FRAME_TUPLES) {
    throw new CleanRoomVerifierError(`Invalid tupleCount ${tupleCount}.`);
  }
  const expectedBytes = CLEAN_HEADER_BYTES + tupleCount * CLEAN_TUPLE_STRIDE * 8;
  if (buffer.byteLength !== expectedBytes) {
    throw new CleanRoomVerifierError("WLSHT001 buffer length mismatch.");
  }

  const tuples: CleanDecodedTuple[] = [];
  for (let i = 0; i < tupleCount; i++) {
    const baseByte = CLEAN_HEADER_BYTES + i * CLEAN_TUPLE_STRIDE * 8;
    const lambdaBits = dv.getBigUint64(baseByte, true);
    const decodedWavelength = cleanDecodeWavelengthBits64(lambdaBits);

    const oamVal = dv.getFloat64(baseByte + 8, true);
    const polVal = dv.getFloat64(baseByte + 16, true);
    const dirVal = dv.getFloat64(baseByte + 24, true);

    if (
      !Number.isInteger(oamVal) ||
      Object.is(oamVal, -0) ||
      oamVal < 0 ||
      oamVal > CLEAN_OAM_MAX
    ) {
      throw new CleanRoomVerifierError(`Tuple ${i}: invalid OAM coordinate ${String(oamVal)}.`);
    }
    if ((polVal !== 0 && polVal !== 1) || Object.is(polVal, -0)) {
      throw new CleanRoomVerifierError(`Tuple ${i}: invalid polarisation bit ${String(polVal)}.`);
    }
    if ((dirVal !== 0 && dirVal !== 1) || Object.is(dirVal, -0)) {
      throw new CleanRoomVerifierError(`Tuple ${i}: invalid direction bit ${String(dirVal)}.`);
    }

    const auxByte = (oamVal << 2) | (polVal << 1) | dirVal;
    if (auxByte > CLEAN_AUX_MAX) {
      throw new CleanRoomVerifierError(`Tuple ${i}: reserved auxByte ${auxByte}.`);
    }
    const packed59 = (decodedWavelength.wavelength51 << 8n) | BigInt(auxByte);
    tuples.push({
      lambdaNm: bits64ToNumber(lambdaBits),
      ieee754Hex: decodedWavelength.ieee754Hex,
      bin: decodedWavelength.bin,
      gapValue: decodedWavelength.gapValue,
      wavelength51: decodedWavelength.wavelength51,
      oam: oamVal,
      pol: polVal === 0 ? "H" : "V",
      polBit: polVal as 0 | 1,
      dir: dirVal === 0 ? "+k" : "-k",
      dirBit: dirVal as 0 | 1,
      auxByte,
      packed59,
    });
  }
  return tuples;
}

// ── Golden Vector Suite Clean-Room Verification ──────────────────────────

function hexToBytes(hex: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new CleanRoomVerifierError("Invalid hex byte string.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface CleanRoomVectorReport {
  readonly passed: boolean;
  readonly binBoundaryCount: number;
  readonly ulp512TransitionCount: number;
  readonly tupleVectorCount: number;
  readonly frameTupleCount: number;
  readonly negativeRejectionCount: number;
}

/**
 * Independently verifies a full golden bijection vector document produced for
 * `WLS_SPECTRAL_GAP/1` and `WLS_SPECTRAL_GAP_TUPLES/1`, checking 100% of
 * positive vectors and confirming 100% of negative vectors fail closed.
 */
export function verifyGoldenBijectionVectors(doc: unknown): CleanRoomVectorReport {
  if (!doc || typeof doc !== "object") {
    throw new CleanRoomVerifierError("Golden vector document must be an object.");
  }
  const v = doc as Record<string, unknown>;
  if (v.format !== "WLS_SPECTRAL_GAP_BIJECTION-KAT/1") {
    throw new CleanRoomVerifierError(`Unsupported golden vector format: ${String(v.format)}`);
  }

  const binVectors = v.binBoundaryVectors;
  const ulpVectors = v.ulp512TransitionVectors;
  const tupleVectors = v.tupleVectors;
  const frameVector = v.frameVector as Record<string, unknown> | undefined;
  const negativeVectors = v.negativeVectors;

  if (
    !Array.isArray(binVectors) ||
    !Array.isArray(ulpVectors) ||
    !Array.isArray(tupleVectors) ||
    !frameVector ||
    !Array.isArray(negativeVectors)
  ) {
    throw new CleanRoomVerifierError("Golden vector document is missing required vector sections.");
  }

  const checkWavelengthEntry = (entry: Record<string, unknown>, label: string): void => {
    const bin = entry.bin as number;
    const gapValue = BigInt(entry.gapValueDec as string);
    const expectedHex = (entry.ieee754Hex as string).toLowerCase();
    const expected51 = BigInt(`0x${entry.wavelength51Hex as string}`);
    const expectedNm = entry.lambdaNm as number;

    const encoded = cleanEncodeWavelength51(bin, gapValue);
    if (encoded.ieee754Hex !== expectedHex) {
      throw new CleanRoomVerifierError(`${label}: encoded IEEE-754 hex mismatch (${encoded.ieee754Hex} !== ${expectedHex}).`);
    }
    if (encoded.lambdaNm !== expectedNm) {
      throw new CleanRoomVerifierError(`${label}: encoded lambdaNm mismatch.`);
    }

    const decoded = cleanDecodeIeee754Hex(expectedHex);
    if (decoded.bin !== bin || decoded.gapValue !== gapValue || decoded.wavelength51 !== expected51) {
      throw new CleanRoomVerifierError(`${label}: decoded coordinates disagree with vector.`);
    }
    if (typeof entry.exponent === "number" && decoded.exponent !== entry.exponent) {
      throw new CleanRoomVerifierError(`${label}: exponent mismatch (${decoded.exponent} !== ${entry.exponent}).`);
    }
  };

  for (let i = 0; i < binVectors.length; i++) {
    checkWavelengthEntry(binVectors[i] as Record<string, unknown>, `binBoundaryVectors[${i}]`);
  }
  for (let i = 0; i < ulpVectors.length; i++) {
    checkWavelengthEntry(ulpVectors[i] as Record<string, unknown>, `ulp512TransitionVectors[${i}]`);
  }

  for (let i = 0; i < tupleVectors.length; i++) {
    const entry = tupleVectors[i] as Record<string, unknown>;
    const bytes = hexToBytes(entry.tupleBytesHex as string);
    const fromBytes = cleanDecodeTupleBytes(bytes);
    const packed59 = BigInt(`0x${entry.packed59Hex as string}`);
    const from59 = cleanDecodeTuple59(packed59);

    if (
      fromBytes.bin !== entry.bin ||
      fromBytes.gapValue !== BigInt(entry.gapValueDec as string) ||
      fromBytes.oam !== entry.oam ||
      fromBytes.pol !== entry.pol ||
      fromBytes.dir !== entry.dir ||
      fromBytes.auxByte !== entry.auxByte ||
      fromBytes.ieee754Hex !== (entry.ieee754Hex as string).toLowerCase() ||
      fromBytes.packed59 !== packed59
    ) {
      throw new CleanRoomVerifierError(`tupleVectors[${i}]: 9-byte decode mismatch.`);
    }
    if (
      from59.ieee754Hex !== fromBytes.ieee754Hex ||
      from59.auxByte !== fromBytes.auxByte ||
      from59.packed59 !== fromBytes.packed59
    ) {
      throw new CleanRoomVerifierError(`tupleVectors[${i}]: 59-bit decode mismatch.`);
    }
  }

  const frameBytes = hexToBytes(frameVector.bufferHex as string);
  const frameBuf = frameBytes.buffer.slice(frameBytes.byteOffset, frameBytes.byteOffset + frameBytes.byteLength);
  const decodedFrame = cleanDecodeTupleFrameBuffer(frameBuf);
  const expectedFrameTuples = frameVector.tuples as Record<string, unknown>[];
  if (!Array.isArray(expectedFrameTuples) || decodedFrame.length !== expectedFrameTuples.length) {
    throw new CleanRoomVerifierError("frameVector: decoded tuple count mismatch.");
  }
  for (let i = 0; i < decodedFrame.length; i++) {
    const exp = expectedFrameTuples[i];
    const got = decodedFrame[i];
    if (
      got.ieee754Hex !== (exp.ieee754Hex as string).toLowerCase() ||
      got.oam !== exp.oam ||
      got.pol !== exp.pol ||
      got.dir !== exp.dir ||
      got.auxByte !== exp.auxByte
    ) {
      throw new CleanRoomVerifierError(`frameVector.tuples[${i}]: mismatch.`);
    }
  }

  for (let i = 0; i < negativeVectors.length; i++) {
    const neg = negativeVectors[i] as Record<string, unknown>;
    const kind = neg.kind as string;
    let rejected = false;
    try {
      if (kind === "ieee754Hex") {
        cleanDecodeIeee754Hex(neg.value as string);
      } else if (kind === "auxByte") {
        cleanDecodeAuxByte(neg.value as number);
      } else if (kind === "packed59Hex") {
        cleanDecodeTuple59(BigInt(`0x${neg.value as string}`));
      } else if (kind === "tupleBytesHex") {
        cleanDecodeTupleBytes(hexToBytes(neg.value as string));
      } else if (kind === "frameBufferHex") {
        const raw = hexToBytes(neg.value as string);
        const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
        cleanDecodeTupleFrameBuffer(ab);
      } else {
        throw new CleanRoomVerifierError(`Unknown negative vector kind: ${kind}`);
      }
    } catch (err) {
      if (err instanceof CleanRoomVerifierError && !err.message.startsWith("Unknown negative vector kind")) {
        rejected = true;
      } else {
        throw err;
      }
    }
    if (!rejected) {
      throw new CleanRoomVerifierError(
        `negativeVectors[${i}] (${String(neg.label)}) was unexpectedly accepted.`,
      );
    }
  }

  return {
    passed: true,
    binBoundaryCount: binVectors.length,
    ulp512TransitionCount: ulpVectors.length,
    tupleVectorCount: tupleVectors.length,
    frameTupleCount: decodedFrame.length,
    negativeRejectionCount: negativeVectors.length,
  };
}
