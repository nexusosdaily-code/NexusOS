// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Human-Resilient Spectral Verification Layer (`WLS_SPECTRAL_RESILIENCE/1`).
 *
 * Adds three strictly non-cryptographic verification & transport resilience
 * primitives over frozen `WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, and
 * `WLS_SPECTRAL_GAP_FRAMES/1`:
 *
 * 1. Perceptually spaced CIELAB ΔE display swatches (16-color palette with
 *    verified minimum pairwise CIEDE2000 ΔE00 >= 15), strictly decoupled from
 *    the exact 51-bit IEEE-754 binary64 carrier.
 * 2. Systematic cross-symbol Reed-Solomon recovery over GF(2^41) (primitive
 *    polynomial x^41 + x^3 + 1), where every parity symbol packs natively into
 *    one exact `WLS_SPECTRAL_GAP/2` wavelength on the same lane and excess
 *    corruption fails closed.
 * 3. Canonical, non-rounding ASCII text serialization (`WLS2:L<lane>:P<parity>:...:<chk8>`)
 *    encoding exact 51-bit integer coordinates with a 32-bit SHA-256 checksum
 *    so copy/paste, SMS, chat, and QR transport never introduce binary64
 *    decimal rounding drift.
 *
 * Security boundary:
 * - Strictly a verification and transport resilience encoding — NEVER a cipher.
 * - Confidentiality, authenticity, and integrity remain 100% owned by X-Wing
 *   (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.
 */

import { sha256 } from "@noble/hashes/sha2.js";
import {
  SPECTRAL_GAP_MAX_51BIT_VALUE,
  pack51BitsToWavelength,
  unpackWavelengthTo51Bits,
} from "./wls-spectral-gap";
import {
  HUB_DATA_BITS,
  isActiveHubLaneId,
  packHubWavelength,
  unpackHubWavelength,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";
import {
  assertLaneFrame,
  createLaneFrame,
  fromFloat64Array,
  unpackLaneFrame,
  type LaneFrame,
} from "./wls-spectral-gap-frames";
import {
  MIN_PERCEPTUAL_DELTA_E_2000,
  PERCEPTUAL_SWATCH_PALETTE,
  deltaE2000,
  deltaE76,
  srgbToLab,
  swatchForSpectralBin,
  swatchForWavelength,
  swatchesForWavelengths,
  type LabColor,
  type PerceptualSpectralSwatch,
} from "./wls-spectral-swatches";

export {
  MIN_PERCEPTUAL_DELTA_E_2000,
  PERCEPTUAL_SWATCH_PALETTE,
  deltaE2000,
  deltaE76,
  srgbToLab,
  swatchForSpectralBin,
  swatchForWavelength,
  swatchesForWavelengths,
  type LabColor,
  type PerceptualSpectralSwatch,
};

export const SPECTRAL_RESILIENCE_PROFILE = "WLS_SPECTRAL_RESILIENCE/1" as const;
export const SPECTRAL_RS_PROFILE = "WLS_SPECTRAL_GAP_RS/1" as const;
export const SPECTRAL_TEXT_PREFIX = "WLS2" as const;

export const RS_DEFAULT_PARITY_SYMBOLS = 2;
export const RS_MAX_PARITY_SYMBOLS = 16;
export const RS_MAX_CODEWORD_LENGTH = 2048;

const UTF8 = new TextEncoder();
const TEXT_CHECKSUM_DOMAIN = UTF8.encode("WLS_SPECTRAL_TEXT/1\0");
const HEX13_RE = /^[0-7][0-9a-f]{12}$/;
const CHK8_RE = /^[0-9a-f]{8}$/;

export type SpectralResilienceErrorCode =
  | "INVALID_BIN"
  | "INVALID_WAVELENGTH"
  | "RS_INVALID_PARAMS"
  | "RS_UNCORRECTABLE"
  | "TEXT_MALFORMED"
  | "TEXT_CHECKSUM_MISMATCH"
  | "LANE_MISMATCH";

export class SpectralResilienceError extends Error {
  readonly code: SpectralResilienceErrorCode;

  constructor(code: SpectralResilienceErrorCode, message: string) {
    super(message);
    this.name = "SpectralResilienceError";
    this.code = code;
  }
}

// ── 1. Perceptual CIELAB ΔE Swatch Mapping (re-exported from ./wls-spectral-swatches) ──

// ── 2. Systematic Reed-Solomon over GF(2^41) ─────────────────────────────
// Primitive trinomial: P(x) = x^41 + x^3 + 1 over GF(2), generator alpha = x (2n).
// Every 41-bit `WLS_SPECTRAL_GAP/2` data payload is natively an element of GF(2^41),
// so every parity symbol packs directly into ONE valid wavelength on the same lane.

const GF_DEGREE = BigInt(HUB_DATA_BITS); // 41n
const GF_TOP_BIT = 1n << GF_DEGREE; // 2^41
const GF_MASK = GF_TOP_BIT - 1n;
const GF_POLY = GF_TOP_BIT | (1n << 3n) | 1n; // x^41 + x^3 + 1
const GF_ALPHA = 2n;

function gfMul(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  let res = 0n;
  while (y !== 0n) {
    if ((y & 1n) !== 0n) res ^= x;
    x <<= 1n;
    if ((x & GF_TOP_BIT) !== 0n) x ^= GF_POLY;
    y >>= 1n;
  }
  return res;
}

function gfBitLength(v: bigint): number {
  let bits = 0;
  let cur = v;
  while (cur > 0n) {
    bits++;
    cur >>= 1n;
  }
  return bits;
}

/** Multiplicative inverse in GF(2^41) via binary extended Euclidean algorithm. */
function gfInv(a: bigint): bigint {
  if (a === 0n) {
    throw new SpectralResilienceError("RS_UNCORRECTABLE", "Division by zero in GF(2^41).");
  }
  let u = a;
  let v = GF_POLY;
  let g1 = 1n;
  let g2 = 0n;
  while (u !== 1n) {
    let j = gfBitLength(u) - gfBitLength(v);
    if (j < 0) {
      [u, v] = [v, u];
      [g1, g2] = [g2, g1];
      j = -j;
    }
    const shift = BigInt(j);
    u ^= v << shift;
    g1 ^= g2 << shift;
  }
  return g1 & GF_MASK;
}

function gfPow(base: bigint, exp: number): bigint {
  let res = 1n;
  let b = base;
  let e = exp;
  while (e > 0) {
    if ((e & 1) !== 0) res = gfMul(res, b);
    b = gfMul(b, b);
    e >>>= 1;
  }
  return res;
}

/**
 * Generator polynomial g(x) = prod_{j=0}^{p-1} (x + alpha^j)
 * stored highest-degree first: [1, g_{p-1}, ..., g_0] (length p + 1).
 */
const GENERATOR_CACHE = new Map<number, readonly bigint[]>();

function getGeneratorPoly(parityCount: number): readonly bigint[] {
  const cached = GENERATOR_CACHE.get(parityCount);
  if (cached) return cached;
  let poly: bigint[] = [1n];
  let root = 1n; // alpha^0
  for (let j = 0; j < parityCount; j++) {
    const next = new Array<bigint>(poly.length + 1).fill(0n);
    for (let i = 0; i < poly.length; i++) {
      next[i] ^= poly[i];
      next[i + 1] ^= gfMul(poly[i], root);
    }
    poly = next;
    root = gfMul(root, GF_ALPHA);
  }
  const frozen = Object.freeze(poly);
  GENERATOR_CACHE.set(parityCount, frozen);
  return frozen;
}

/** Evaluates a polynomial stored lowest-degree first: p[0] + p[1]*z + p[2]*z^2 + ... */
function polyEvalAsc(poly: readonly bigint[], z: bigint): bigint {
  let acc = 0n;
  for (let i = poly.length - 1; i >= 0; i--) {
    acc = gfMul(acc, z) ^ poly[i];
  }
  return acc;
}

/** Evaluates a codeword stored highest-degree first: c[0]*x^{n-1} + ... + c[n-1] at x = z. */
function polyEvalDesc(codeword: readonly bigint[], z: bigint): bigint {
  let acc = 0n;
  for (let i = 0; i < codeword.length; i++) {
    acc = gfMul(acc, z) ^ codeword[i];
  }
  return acc;
}

/** Multiplies two ascending-degree polynomials, optionally truncated modulo z^maxLen. */
function polyMulAsc(a: readonly bigint[], b: readonly bigint[], maxLen?: number): bigint[] {
  const len = maxLen !== undefined ? Math.min(a.length + b.length - 1, maxLen) : a.length + b.length - 1;
  const out = new Array<bigint>(len).fill(0n);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0n) continue;
    for (let j = 0; j < b.length && i + j < len; j++) {
      if (b[j] === 0n) continue;
      out[i + j] ^= gfMul(a[i], b[j]);
    }
  }
  return out;
}

function trimAsc(poly: bigint[]): bigint[] {
  let end = poly.length;
  while (end > 1 && poly[end - 1] === 0n) end--;
  return poly.slice(0, end);
}

/** Systematic RS parity computation over GF(2^41): returns `parityCount` symbols. */
function rsComputeParity(data: readonly bigint[], parityCount: number): bigint[] {
  const gen = getGeneratorPoly(parityCount);
  const rem = new Array<bigint>(parityCount).fill(0n);
  for (let i = 0; i < data.length; i++) {
    const feedback = data[i] ^ rem[0];
    for (let j = 0; j < parityCount - 1; j++) {
      rem[j] = rem[j + 1] ^ (feedback !== 0n ? gfMul(gen[j + 1], feedback) : 0n);
    }
    rem[parityCount - 1] = feedback !== 0n ? gfMul(gen[parityCount], feedback) : 0n;
  }
  return rem;
}

function rsComputeSyndromes(codeword: readonly bigint[], parityCount: number): bigint[] {
  const syndromes = new Array<bigint>(parityCount);
  let root = 1n; // alpha^0
  for (let j = 0; j < parityCount; j++) {
    syndromes[j] = polyEvalDesc(codeword, root);
    root = gfMul(root, GF_ALPHA);
  }
  return syndromes;
}

/**
 * Berlekamp-Massey over GF(2^41) on syndrome slice `seq` to find the
 * shortest linear feedback shift register polynomial Lambda_err(z) (ascending degree).
 */
function berlekampMassey(seq: readonly bigint[]): bigint[] {
  let C: bigint[] = [1n];
  let B: bigint[] = [1n];
  let L = 0;
  let m = 1;
  let b = 1n;

  for (let n = 0; n < seq.length; n++) {
    let d = seq[n];
    for (let i = 1; i <= L; i++) {
      if (i < C.length && C[i] !== 0n && seq[n - i] !== 0n) {
        d ^= gfMul(C[i], seq[n - i]);
      }
    }
    if (d === 0n) {
      m++;
      continue;
    }
    const T = [...C];
    const coef = gfMul(d, gfInv(b));
    const needed = B.length + m;
    while (C.length < needed) C.push(0n);
    for (let i = 0; i < B.length; i++) {
      if (B[i] !== 0n) {
        C[i + m] ^= gfMul(coef, B[i]);
      }
    }
    if (2 * L <= n) {
      L = n + 1 - L;
      B = T;
      b = d;
      m = 1;
    } else {
      m++;
    }
  }

  return trimAsc(C);
}

/**
 * Decodes a GF(2^41) Reed-Solomon codeword of length `n = dataLength + parityCount`
 * with known `erasurePositions` and unknown whole-symbol errors.
 * Fails closed whenever `2*e + s > parityCount` or any post-correction syndrome != 0.
 */
function rsDecodeCodeword(
  received: readonly bigint[],
  parityCount: number,
  erasurePositions: readonly number[],
): {
  readonly codeword: bigint[];
  readonly correctedErasures: number;
  readonly correctedSymbolErrors: number;
  readonly recoveredIndices: readonly number[];
} {
  const n = received.length;
  const s = erasurePositions.length;
  if (s > parityCount) {
    throw new SpectralResilienceError(
      "RS_UNCORRECTABLE",
      `Too many erased wavelengths (${s}) for ${parityCount} Reed-Solomon parity symbols.`,
    );
  }

  const work = [...received];
  const erasureSet = new Set<number>(erasurePositions);
  for (const pos of erasurePositions) {
    work[pos] = 0n;
  }

  const syndromes = rsComputeSyndromes(work, parityCount);
  const hasNonZeroSyndrome = syndromes.some((val) => val !== 0n);

  if (!hasNonZeroSyndrome && s === 0) {
    return {
      codeword: work,
      correctedErasures: 0,
      correctedSymbolErrors: 0,
      recoveredIndices: [],
    };
  }

  // Error/erasure locator X_i = alpha^(n - 1 - i) for position i in 0..n-1.
  const locatorForPos = (pos: number): bigint => gfPow(GF_ALPHA, n - 1 - pos);

  // Build erasure locator polynomial Lambda_eras(z) = prod_{i in S} (1 + X_i * z)
  let lambdaEras: bigint[] = [1n];
  for (const pos of erasurePositions) {
    const Xi = locatorForPos(pos);
    lambdaEras = polyMulAsc(lambdaEras, [1n, Xi]);
  }

  // Forney modified syndromes T(z) = S(z) * Lambda_eras(z) mod z^p
  const forney = polyMulAsc(syndromes, lambdaEras, parityCount);
  while (forney.length < parityCount) forney.push(0n);

  // Find unknown error locator Lambda_err(z) from T[s .. p-1]
  let lambdaErr: bigint[] = [1n];
  const unknownErrorPositions: number[] = [];
  const maxUnknownErrors = Math.floor((parityCount - s) / 2);

  if (s < parityCount) {
    const tail = forney.slice(s);
    if (tail.some((v) => v !== 0n)) {
      if (maxUnknownErrors === 0) {
        throw new SpectralResilienceError(
          "RS_UNCORRECTABLE",
          "Uncorrectable symbol corruption detected beyond Reed-Solomon capacity.",
        );
      }
      lambdaErr = berlekampMassey(tail);
      const errDegree = lambdaErr.length - 1;
      if (errDegree > maxUnknownErrors) {
        throw new SpectralResilienceError(
          "RS_UNCORRECTABLE",
          `Detected ${errDegree} unknown symbol errors, exceeding capacity (${maxUnknownErrors}).`,
        );
      }
      // Chien search across positions 0..n-1: root at z = X_i^{-1}
      for (let pos = 0; pos < n; pos++) {
        const invX = gfInv(locatorForPos(pos));
        if (polyEvalAsc(lambdaErr, invX) === 0n) {
          if (erasureSet.has(pos)) {
            throw new SpectralResilienceError(
              "RS_UNCORRECTABLE",
              "Reed-Solomon error locator collided with a known erasure position.",
            );
          }
          unknownErrorPositions.push(pos);
        }
      }
      if (unknownErrorPositions.length !== errDegree) {
        throw new SpectralResilienceError(
          "RS_UNCORRECTABLE",
          `Reed-Solomon locator roots (${unknownErrorPositions.length}) did not match degree (${errDegree}); corruption exceeds capacity.`,
        );
      }
    }
  }

  // Combined locator Lambda(z) = Lambda_eras(z) * Lambda_err(z)
  const lambda = trimAsc(polyMulAsc(lambdaEras, lambdaErr));
  // Error evaluator Omega(z) = S(z) * Lambda(z) mod z^p
  const omega = polyMulAsc(syndromes, lambda, parityCount);

  // Formal derivative Lambda'(z) in characteristic 2: odd-power terms shifted down by 1
  const lambdaDeriv: bigint[] = [];
  for (let i = 1; i < lambda.length; i += 2) {
    lambdaDeriv[i - 1] = lambda[i];
    if (i < lambda.length - 1) lambdaDeriv[i] = 0n;
  }
  if (lambdaDeriv.length === 0) lambdaDeriv.push(0n);

  const allPositions = [...erasurePositions, ...unknownErrorPositions].sort((a, b) => a - b);

  for (const pos of allPositions) {
    const Xi = locatorForPos(pos);
    const invX = gfInv(Xi);
    const num = gfMul(Xi, polyEvalAsc(omega, invX));
    const den = polyEvalAsc(lambdaDeriv, invX);
    if (den === 0n) {
      throw new SpectralResilienceError(
        "RS_UNCORRECTABLE",
        "Degenerate Reed-Solomon locator derivative; failing closed.",
      );
    }
    const magnitude = gfMul(num, gfInv(den));
    work[pos] ^= magnitude;
  }

  // Final fail-closed check: EVERY syndrome must now be strictly zero.
  const verify = rsComputeSyndromes(work, parityCount);
  if (verify.some((val) => val !== 0n)) {
    throw new SpectralResilienceError(
      "RS_UNCORRECTABLE",
      "Post-correction Reed-Solomon syndrome verification failed; corruption exceeds capacity.",
    );
  }

  return {
    codeword: work,
    correctedErasures: erasurePositions.length,
    correctedSymbolErrors: unknownErrorPositions.length,
    recoveredIndices: allPositions,
  };
}

export interface ReedSolomonProtectedFrame<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof SPECTRAL_RS_PROFILE;
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly frame: LaneFrame<L>;
  readonly swatches: readonly PerceptualSpectralSwatch[];
}

export interface ReedSolomonRecoveryResult<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof SPECTRAL_RS_PROFILE;
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly frame: LaneFrame<L>;
  readonly fullProtectedFrame: LaneFrame<L>;
  readonly correctedErasures: number;
  readonly correctedSymbolErrors: number;
  readonly hammingCorrectedBits: number;
  readonly recoveredIndices: readonly number[];
  readonly swatches: readonly PerceptualSpectralSwatch[];
}

function validateRsParams(dataLength: number, parityCount: number): void {
  if (!Number.isInteger(dataLength) || dataLength < 1) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "Reed-Solomon dataLength must be >= 1.");
  }
  if (!Number.isInteger(parityCount) || parityCount < 1 || parityCount > RS_MAX_PARITY_SYMBOLS) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      `Reed-Solomon parityCount must be an integer 1..${RS_MAX_PARITY_SYMBOLS}.`,
    );
  }
  if (dataLength + parityCount > RS_MAX_CODEWORD_LENGTH) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      `Reed-Solomon codeword length (${dataLength + parityCount}) exceeds maximum (${RS_MAX_CODEWORD_LENGTH}).`,
    );
  }
}

/**
 * Appends `parityCount` systematic GF(2^41) Reed-Solomon parity wavelengths to
 * a typed `LaneFrame<L>` on the same lane `L`.
 *
 * The first `frame.length` wavelengths are preserved bit-for-bit; the trailing
 * `parityCount` wavelengths are valid Hamming(47,41)-protected wavelengths on `L`.
 */
export function encodeReedSolomonFrame<L extends HubActiveLaneId>(
  frame: LaneFrame<L>,
  parityCount: number = RS_DEFAULT_PARITY_SYMBOLS,
): ReedSolomonProtectedFrame<L> {
  assertLaneFrame(frame, frame.laneId);
  validateRsParams(frame.length, parityCount);

  const unpacked = unpackLaneFrame(frame, frame.laneId);
  const parityData = rsComputeParity(unpacked.data41, parityCount);

  const totalLen = frame.length + parityCount;
  const view = new Float64Array(totalLen);
  // Systematic: copy original wavelengths untouched (or canonicalized if Hamming corrected).
  for (let i = 0; i < frame.length; i++) {
    view[i] =
      unpacked.correctedPositions[i] === null
        ? frame.wavelengths[i]
        : packHubWavelength(frame.laneId, unpacked.data41[i]);
  }
  for (let j = 0; j < parityCount; j++) {
    view[frame.length + j] = packHubWavelength(frame.laneId, parityData[j]);
  }

  const protectedFrame = fromFloat64Array(frame.laneId, view);
  return Object.freeze({
    profile: SPECTRAL_RS_PROFILE,
    laneId: frame.laneId,
    dataLength: frame.length,
    parityCount,
    frame: protectedFrame,
    swatches: Object.freeze(swatchesForWavelengths(view.subarray(0, frame.length))),
  });
}

/**
 * Recovers a typed `LaneFrame<L>` from a systematic Reed-Solomon protected
 * sequence of `dataLength + parityCount` wavelengths.
 *
 * - Missing (`null`/`undefined`/`NaN`), off-grid, wrong-lane, or uncorrectable
 *   Hamming slots are automatically treated as known erasures (up to `parityCount`).
 * - Valid-looking wavelengths silently replaced with another valid wavelength
 *   are detected and corrected as unknown symbol errors (up to `floor((p - s) / 2)`).
 * - Per-wavelength Hamming(47,41) single-bit recovery runs first on valid slots.
 * - Fails closed when combined errors + erasures exceed capacity (`2*e + s > p`).
 */
export function decodeReedSolomonFrame<L extends HubActiveLaneId>(input: {
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly wavelengths: ArrayLike<number | null | undefined>;
}): ReedSolomonRecoveryResult<L> {
  if (!isActiveHubLaneId(input.laneId)) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      `Lane ${String(input.laneId)} is reserved and fail-closed.`,
    );
  }
  validateRsParams(input.dataLength, input.parityCount);
  const expectedTotal = input.dataLength + input.parityCount;
  if (!input.wavelengths || input.wavelengths.length !== expectedTotal) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      `Expected ${expectedTotal} wavelengths (${input.dataLength} data + ${input.parityCount} parity), received ${input.wavelengths?.length ?? 0}.`,
    );
  }

  const receivedData41 = new Array<bigint>(expectedTotal).fill(0n);
  const erasurePositions: number[] = [];
  let hammingCorrectedBits = 0;

  for (let i = 0; i < expectedTotal; i++) {
    const raw = input.wavelengths[i];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      erasurePositions.push(i);
      continue;
    }
    try {
      const unpacked = unpackHubWavelength(raw);
      if (unpacked.laneId !== input.laneId) {
        erasurePositions.push(i);
        continue;
      }
      receivedData41[i] = unpacked.data41;
      if (unpacked.correctedBitPosition !== null) {
        hammingCorrectedBits++;
      }
    } catch {
      erasurePositions.push(i);
    }
  }

  const decoded = rsDecodeCodeword(receivedData41, input.parityCount, erasurePositions);
  const recoveredData = decoded.codeword.slice(0, input.dataLength);
  const recoveredDataFrame = createLaneFrame(input.laneId, recoveredData);
  const fullProtectedFrame = createLaneFrame(input.laneId, decoded.codeword);

  return Object.freeze({
    profile: SPECTRAL_RS_PROFILE,
    laneId: input.laneId,
    dataLength: input.dataLength,
    parityCount: input.parityCount,
    frame: recoveredDataFrame,
    fullProtectedFrame,
    correctedErasures: decoded.correctedErasures,
    correctedSymbolErrors: decoded.correctedSymbolErrors,
    hammingCorrectedBits,
    recoveredIndices: Object.freeze([...decoded.recoveredIndices]),
    swatches: Object.freeze(swatchesForWavelengths(recoveredDataFrame.wavelengths)),
  });
}

// ── 3. Canonical Non-Rounding Text Serialization ─────────────────────────
// Format: WLS2:L<laneId>:P<parityCount>:<hex13_0>-<hex13_1>-...-<hex13_N>:<chk8>
// Every token is an exact 51-bit unsigned integer encoded as 13 lowercase hex digits
// (top bit strictly 0), eliminating IEEE-754 binary64 decimal rounding completely.

function computeCanonicalChecksum8(body: string): string {
  const hash = sha256.create();
  try {
    hash.update(TEXT_CHECKSUM_DOMAIN);
    hash.update(UTF8.encode(body));
    const digest = hash.digest();
    let hex = "";
    for (let i = 0; i < 4; i++) {
      hex += digest[i].toString(16).padStart(2, "0");
    }
    return hex;
  } finally {
    hash.destroy();
  }
}

function encodeWavelengthToken(nm: number): string {
  const bits51 = unpackWavelengthTo51Bits(nm);
  return bits51.toString(16).padStart(13, "0");
}

function buildCanonicalTextFromWavelengths(
  laneId: HubActiveLaneId,
  parityCount: number,
  wavelengths: Float64Array,
): string {
  const tokens: string[] = new Array(wavelengths.length);
  for (let i = 0; i < wavelengths.length; i++) {
    tokens[i] = encodeWavelengthToken(wavelengths[i]);
  }
  const body = `${SPECTRAL_TEXT_PREFIX}:L${laneId}:P${parityCount}:${tokens.join("-")}`;
  const chk8 = computeCanonicalChecksum8(body);
  return `${body}:${chk8}`;
}

function isReedSolomonProtectedFrame(
  value: LaneFrame<HubActiveLaneId> | ReedSolomonProtectedFrame<HubActiveLaneId>,
): value is ReedSolomonProtectedFrame<HubActiveLaneId> {
  return (
    typeof value === "object" &&
    value !== null &&
    "profile" in value &&
    value.profile === SPECTRAL_RS_PROFILE &&
    "parityCount" in value
  );
}

/**
 * Serializes a `LaneFrame<L>` or `ReedSolomonProtectedFrame<L>` into a compact,
 * exact, copy/paste- and SMS-safe ASCII string with zero decimal rounding and a
 * 32-bit SHA-256 integrity checksum.
 */
export function serializeCanonicalSpectralText<L extends HubActiveLaneId>(
  input: LaneFrame<L> | ReedSolomonProtectedFrame<L>,
): string {
  if (isReedSolomonProtectedFrame(input)) {
    assertLaneFrame(input.frame, input.laneId);
    validateRsParams(input.dataLength, input.parityCount);
    if (input.frame.length !== input.dataLength + input.parityCount) {
      throw new SpectralResilienceError(
        "RS_INVALID_PARAMS",
        "Protected frame length does not match dataLength + parityCount.",
      );
    }
    return buildCanonicalTextFromWavelengths(input.laneId, input.parityCount, input.frame.wavelengths);
  }
  assertLaneFrame(input, input.laneId);
  return buildCanonicalTextFromWavelengths(input.laneId, 0, input.wavelengths);
}

export interface DecodedCanonicalSpectralText<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof SPECTRAL_RESILIENCE_PROFILE;
  readonly laneId: L;
  readonly parityCount: number;
  readonly frame: LaneFrame<L>;
  readonly canonicalText: string;
  readonly recoveredErasures: number;
  readonly recoveredSymbolErrors: number;
  readonly hammingCorrectedBits: number;
  readonly swatches: readonly PerceptualSpectralSwatch[];
}

/**
 * Parses and verifies a canonical non-rounding `WLS2:...` spectral text frame.
 *
 * - Strips accidental outer whitespace or line-wrapping newlines from chat/SMS.
 * - Strictly verifies the 32-bit SHA-256 checksum on unprotected (`P0`) frames
 *   or when `allowRecovery` is `false`.
 * - For Reed-Solomon protected (`P > 0`) frames when `allowRecovery` is not
 *   `false`, recovers dropped/smudged/corrupted tokens via GF(2^41) RS and then
 *   re-verifies the repaired canonical frame against the original 32-bit checksum
 *   (failing closed on any unrecoverable corruption or checksum tampering).
 */
export function decodeCanonicalSpectralText<L extends HubActiveLaneId = HubActiveLaneId>(
  text: string,
  options?: {
    readonly expectedLaneId?: L;
    readonly allowRecovery?: boolean;
  },
): DecodedCanonicalSpectralText<L> {
  if (typeof text !== "string") {
    throw new SpectralResilienceError("TEXT_MALFORMED", "Canonical spectral text must be a string.");
  }
  // Remove whitespace/newlines introduced by SMS or chat wrapping.
  const compact = text.replace(/\s+/g, "");
  const parts = compact.split(":");
  if (parts.length !== 5 || parts[0] !== SPECTRAL_TEXT_PREFIX) {
    throw new SpectralResilienceError(
      "TEXT_MALFORMED",
      `Expected ${SPECTRAL_TEXT_PREFIX}:L<lane>:P<parity>:<tokens>:<chk8> format.`,
    );
  }

  const laneMatch = /^L(\d+)$/.exec(parts[1]);
  const parityMatch = /^P(\d+)$/.exec(parts[2]);
  if (!laneMatch || !parityMatch) {
    throw new SpectralResilienceError("TEXT_MALFORMED", "Invalid lane or parity header in spectral text.");
  }

  const laneIdNum = Number.parseInt(laneMatch[1], 10);
  const parityCount = Number.parseInt(parityMatch[1], 10);
  if (!isActiveHubLaneId(laneIdNum)) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      `Lane ${laneIdNum} is reserved and fail-closed.`,
    );
  }
  if (options?.expectedLaneId !== undefined && laneIdNum !== options.expectedLaneId) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      `Cross-lane mismatch: expected lane ${options.expectedLaneId}, received lane ${laneIdNum}.`,
    );
  }
  if (parityCount < 0 || parityCount > RS_MAX_PARITY_SYMBOLS) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      `Parity count ${parityCount} out of range (0..${RS_MAX_PARITY_SYMBOLS}).`,
    );
  }

  const rawTokens = parts[3].split("-");
  const declaredChecksum = parts[4].toLowerCase();
  if (!CHK8_RE.test(declaredChecksum)) {
    throw new SpectralResilienceError("TEXT_MALFORMED", "Invalid 8-hex checksum suffix.");
  }
  if (rawTokens.length === 0 || (rawTokens.length === 1 && rawTokens[0] === "")) {
    throw new SpectralResilienceError("TEXT_MALFORMED", "Spectral text contains no wavelength tokens.");
  }
  if (parityCount > 0 && rawTokens.length <= parityCount) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      "Spectral text has fewer tokens than declared Reed-Solomon parity symbols.",
    );
  }

  const laneId = laneIdNum as L;
  const allowRecovery = options?.allowRecovery ?? parityCount > 0;
  const normalizedBody = `${SPECTRAL_TEXT_PREFIX}:L${laneId}:P${parityCount}:${rawTokens
    .map((t) => t.toLowerCase())
    .join("-")}`;
  const computedChecksum = computeCanonicalChecksum8(normalizedBody);

  // Fast path: checksum matches and all tokens are valid canonical 13-hex values.
  const allTokensValidHex = rawTokens.every((t) => HEX13_RE.test(t.toLowerCase()));
  if (computedChecksum === declaredChecksum && allTokensValidHex) {
    const view = new Float64Array(rawTokens.length);
    for (let i = 0; i < rawTokens.length; i++) {
      const bits51 = BigInt(`0x${rawTokens[i].toLowerCase()}`);
      if (bits51 > SPECTRAL_GAP_MAX_51BIT_VALUE) {
        throw new SpectralResilienceError("TEXT_MALFORMED", `Token ${i} exceeds 51-bit range.`);
      }
      view[i] = pack51BitsToWavelength(bits51);
    }

    if (parityCount === 0) {
      const frame = fromFloat64Array(laneId, view);
      return Object.freeze({
        profile: SPECTRAL_RESILIENCE_PROFILE,
        laneId,
        parityCount: 0,
        frame,
        canonicalText: `${normalizedBody}:${declaredChecksum}`,
        recoveredErasures: 0,
        recoveredSymbolErrors: 0,
        hammingCorrectedBits: frame.correctedErrors,
        swatches: Object.freeze(swatchesForWavelengths(frame.wavelengths)),
      });
    }

    const dataLength = rawTokens.length - parityCount;
    const rsResult = decodeReedSolomonFrame({
      laneId,
      dataLength,
      parityCount,
      wavelengths: view,
    });
    return Object.freeze({
      profile: SPECTRAL_RESILIENCE_PROFILE,
      laneId,
      parityCount,
      frame: rsResult.frame,
      canonicalText: `${normalizedBody}:${declaredChecksum}`,
      recoveredErasures: rsResult.correctedErasures,
      recoveredSymbolErrors: rsResult.correctedSymbolErrors,
      hammingCorrectedBits: rsResult.hammingCorrectedBits,
      swatches: rsResult.swatches,
    });
  }

  // Unprotected or recovery disabled: fail closed on any checksum or token error.
  if (parityCount === 0 || !allowRecovery) {
    throw new SpectralResilienceError(
      computedChecksum !== declaredChecksum ? "TEXT_CHECKSUM_MISMATCH" : "TEXT_MALFORMED",
      "Canonical spectral text failed integrity verification.",
    );
  }

  // Resilient RS recovery path for P > 0 frames: parse valid tokens, mark
  // smudged/dropped tokens as null erasures, recover, and re-verify checksum.
  const dataLength = rawTokens.length - parityCount;
  const parsed: (number | null)[] = rawTokens.map((tok) => {
    const clean = tok.toLowerCase();
    if (!HEX13_RE.test(clean)) return null;
    try {
      const bits51 = BigInt(`0x${clean}`);
      if (bits51 > SPECTRAL_GAP_MAX_51BIT_VALUE) return null;
      return pack51BitsToWavelength(bits51);
    } catch {
      return null;
    }
  });

  const recovered = decodeReedSolomonFrame({
    laneId,
    dataLength,
    parityCount,
    wavelengths: parsed,
  });

  const rebuiltCanonical = buildCanonicalTextFromWavelengths(
    laneId,
    parityCount,
    recovered.fullProtectedFrame.wavelengths,
  );
  const rebuiltChecksum = rebuiltCanonical.slice(-8);
  if (rebuiltChecksum !== declaredChecksum) {
    throw new SpectralResilienceError(
      "TEXT_CHECKSUM_MISMATCH",
      "Recovered Reed-Solomon frame did not match declared 32-bit SHA-256 checksum; failing closed.",
    );
  }

  return Object.freeze({
    profile: SPECTRAL_RESILIENCE_PROFILE,
    laneId,
    parityCount,
    frame: recovered.frame,
    canonicalText: rebuiltCanonical,
    recoveredErasures: recovered.correctedErasures,
    recoveredSymbolErrors: recovered.correctedSymbolErrors,
    hammingCorrectedBits: recovered.hammingCorrectedBits,
    swatches: recovered.swatches,
  });
}
