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
  decodeHubWavelengthInto,
  isActiveHubLaneId,
  packHubWavelengthFromParts,
  tryDecodeHubWavelengthForLane,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";
import {
  Q51_CHECKPOINT_BYTES_PER_WORD,
  assertLaneFrame,
  computeLaneFrameAnchor,
  fromFloat64Array,
  type LaneFrame,
  type Q51CheckpointLatch,
  type Q51CheckpointRecord,
} from "./wls-spectral-gap-frames";
import {
  StandingWaveAckLatch,
  deriveChunkHilbertTuple,
  isStandingWavePair,
  mirrorHilbertTuple,
  type HilbertTuple,
  type StandingWaveAckResult,
  type StandingWaveLatchStats,
} from "./wls-spectral-gap-tuples";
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
  | "LANE_MISMATCH"
  | "TWO_MODE_INVALID_PARAMS"
  | "HERALD_INVALID"
  | "HERALD_MISMATCH"
  | "HERALD_EXPIRED"
  | "RELAY_CODING_INVALID"
  | "RELAY_CODING_MISMATCH";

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
const TWO_POW_32 = 4294967296;

// Module-level reusable scratch buffers for zero-allocation GF(2^41) RS encode/decode.
// Safe because all RS operations are synchronous and non-reentrant.
const RS_UNPACK_SCRATCH = new Uint32Array(4);
const RS_WORK_LO = new Uint32Array(RS_MAX_CODEWORD_LENGTH);
const RS_WORK_HI = new Uint32Array(RS_MAX_CODEWORD_LENGTH);
const RS_REM_LO = new Uint32Array(RS_MAX_PARITY_SYMBOLS);
const RS_REM_HI = new Uint32Array(RS_MAX_PARITY_SYMBOLS);
const RS_SYN_LO = new Uint32Array(RS_MAX_PARITY_SYMBOLS);
const RS_SYN_HI = new Uint32Array(RS_MAX_PARITY_SYMBOLS);
const RS_ERR_POLY_LO = new Uint32Array(RS_MAX_PARITY_SYMBOLS + 1);
const RS_ERR_POLY_HI = new Uint32Array(RS_MAX_PARITY_SYMBOLS + 1);
const RS_ERASURE_MASK = new Uint8Array(RS_MAX_CODEWORD_LENGTH);
const GF_MUL_OUT = new Uint32Array(2);

/**
 * Multiplies two 41-bit GF(2^41) elements split into 32-bit `(lo, hi)` parts
 * modulo `x^41 + x^3 + 1`, storing the result in `GF_MUL_OUT[0..1]`.
 */
function gfMulParts(aLo: number, aHi: number, bLo: number, bHi: number): void {
  let xLo = aLo >>> 0;
  let xHi = aHi & 0x1ff;
  let rLo = 0;
  let rHi = 0;
  let yLo = bLo >>> 0;
  let yHi = bHi & 0x1ff;

  if (yHi === 0) {
    while (yLo !== 0) {
      if ((yLo & 1) !== 0) {
        rLo ^= xLo;
        rHi ^= xHi;
      }
      const overflow = xHi >>> 8;
      xHi = ((xHi << 1) | (xLo >>> 31)) & 0x1ff;
      xLo = ((xLo << 1) ^ (overflow ? 0x9 : 0)) >>> 0;
      yLo >>>= 1;
    }
  } else {
    for (let bit = 0; bit < 32; bit++) {
      if ((yLo & 1) !== 0) {
        rLo ^= xLo;
        rHi ^= xHi;
      }
      const overflow = xHi >>> 8;
      xHi = ((xHi << 1) | (xLo >>> 31)) & 0x1ff;
      xLo = ((xLo << 1) ^ (overflow ? 0x9 : 0)) >>> 0;
      yLo >>>= 1;
    }
    while (yHi !== 0) {
      if ((yHi & 1) !== 0) {
        rLo ^= xLo;
        rHi ^= xHi;
      }
      const overflow = xHi >>> 8;
      xHi = ((xHi << 1) | (xLo >>> 31)) & 0x1ff;
      xLo = ((xLo << 1) ^ (overflow ? 0x9 : 0)) >>> 0;
      yHi >>>= 1;
    }
  }

  GF_MUL_OUT[0] = rLo >>> 0;
  GF_MUL_OUT[1] = rHi & 0x1ff;
}

function gfMul(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 0n;
  const an = Number(a);
  const bn = Number(b);
  gfMulParts(an >>> 0, Math.floor(an / TWO_POW_32), bn >>> 0, Math.floor(bn / TWO_POW_32));
  return BigInt(GF_MUL_OUT[1] * TWO_POW_32 + GF_MUL_OUT[0]);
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
 * stored highest-degree first: [1, g_{p-1}, ..., g_0] (length p + 1),
 * paired with precomputed 8-bit multiplication tables for g[1..p] so systematic
 * parity computation runs in 5 byte lookups per symbol with zero BigInt allocations.
 */
interface GeneratorTables {
  readonly poly: readonly bigint[];
  readonly tabLo: Uint32Array; // parityCount * 256
  readonly tabHi: Uint32Array; // parityCount * 256
}

const GENERATOR_CACHE = new Map<number, GeneratorTables>();

function getGeneratorTables(parityCount: number): GeneratorTables {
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

  const tabLo = new Uint32Array(parityCount * 256);
  const tabHi = new Uint32Array(parityCount * 256);
  for (let k = 0; k < parityCount; k++) {
    const off = k << 8;
    const gn = Number(poly[k + 1]);
    let bLo = gn >>> 0;
    let bHi = Math.floor(gn / TWO_POW_32);
    for (let bit = 0; bit < 8; bit++) {
      const step = 1 << bit;
      for (let m = 0; m < step; m++) {
        tabLo[off + step + m] = (tabLo[off + m] ^ bLo) >>> 0;
        tabHi[off + step + m] = tabHi[off + m] ^ bHi;
      }
      const overflow = bHi >>> 8;
      bHi = ((bHi << 1) | (bLo >>> 31)) & 0x1ff;
      bLo = ((bLo << 1) ^ (overflow ? 0x9 : 0)) >>> 0;
    }
  }

  const entry: GeneratorTables = {
    poly: Object.freeze(poly),
    tabLo,
    tabHi,
  };
  GENERATOR_CACHE.set(parityCount, entry);
  return entry;
}

/** Evaluates a polynomial stored lowest-degree first: p[0] + p[1]*z + p[2]*z^2 + ... */
function polyEvalAsc(poly: readonly bigint[], z: bigint): bigint {
  let acc = 0n;
  for (let i = poly.length - 1; i >= 0; i--) {
    acc = gfMul(acc, z) ^ poly[i];
  }
  return acc;
}

/** Zero-allocation ascending polynomial evaluation over 32-bit `(lo, hi)` parts. */
function polyEvalAscIsZeroParts(
  polyLo: Uint32Array,
  polyHi: Uint32Array,
  polyLen: number,
  zLo: number,
  zHi: number,
): boolean {
  let accLo = polyLo[polyLen - 1];
  let accHi = polyHi[polyLen - 1];
  for (let i = polyLen - 2; i >= 0; i--) {
    if ((accLo | accHi) !== 0) {
      gfMulParts(accLo, accHi, zLo, zHi);
      accLo = (GF_MUL_OUT[0] ^ polyLo[i]) >>> 0;
      accHi = GF_MUL_OUT[1] ^ polyHi[i];
    } else {
      accLo = polyLo[i];
      accHi = polyHi[i];
    }
  }
  return (accLo | accHi) === 0;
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

/**
 * Systematic RS parity computation over GF(2^41) operating directly on 32-bit
 * `(dataLo, dataHi)` scratch buffers and writing `parityCount` symbols into
 * `(RS_REM_LO, RS_REM_HI)` with zero BigInt or array allocations.
 */
function rsComputeParityParts(
  dataLo: Uint32Array,
  dataHi: Uint32Array,
  dataLen: number,
  parityCount: number,
): void {
  const { tabLo, tabHi } = getGeneratorTables(parityCount);
  for (let j = 0; j < parityCount; j++) {
    RS_REM_LO[j] = 0;
    RS_REM_HI[j] = 0;
  }

  for (let i = 0; i < dataLen; i++) {
    const fbLo = (dataLo[i] ^ RS_REM_LO[0]) >>> 0;
    const fbHi = (dataHi[i] ^ RS_REM_HI[0]) & 0x1ff;
    if ((fbLo | fbHi) === 0) {
      for (let j = 0; j < parityCount - 1; j++) {
        RS_REM_LO[j] = RS_REM_LO[j + 1];
        RS_REM_HI[j] = RS_REM_HI[j + 1];
      }
      RS_REM_LO[parityCount - 1] = 0;
      RS_REM_HI[parityCount - 1] = 0;
      continue;
    }

    const b5 = fbHi >>> 8; // bit 40 (0 or 1)
    const b4 = fbHi & 0xff;
    const b3 = fbLo >>> 24;
    const b2 = (fbLo >>> 16) & 0xff;
    const b1 = (fbLo >>> 8) & 0xff;
    const b0 = fbLo & 0xff;

    for (let j = 0; j < parityCount; j++) {
      const off = j << 8;
      let rLo = b5 !== 0 ? tabLo[off + 1] : 0;
      let rHi = b5 !== 0 ? tabHi[off + 1] : 0;

      // Horner fold across 5 bytes: each step multiplies by x^8 mod (x^41 + x^3 + 1)
      let top = rHi >>> 1;
      rHi = (((rHi & 1) << 8) | (rLo >>> 24)) ^ tabHi[off + b4];
      rLo = (((rLo << 8) ^ (top << 3) ^ top) ^ tabLo[off + b4]) >>> 0;

      top = rHi >>> 1;
      rHi = (((rHi & 1) << 8) | (rLo >>> 24)) ^ tabHi[off + b3];
      rLo = (((rLo << 8) ^ (top << 3) ^ top) ^ tabLo[off + b3]) >>> 0;

      top = rHi >>> 1;
      rHi = (((rHi & 1) << 8) | (rLo >>> 24)) ^ tabHi[off + b2];
      rLo = (((rLo << 8) ^ (top << 3) ^ top) ^ tabLo[off + b2]) >>> 0;

      top = rHi >>> 1;
      rHi = (((rHi & 1) << 8) | (rLo >>> 24)) ^ tabHi[off + b1];
      rLo = (((rLo << 8) ^ (top << 3) ^ top) ^ tabLo[off + b1]) >>> 0;

      top = rHi >>> 1;
      rHi = (((rHi & 1) << 8) | (rLo >>> 24)) ^ tabHi[off + b0];
      rLo = (((rLo << 8) ^ (top << 3) ^ top) ^ tabLo[off + b0]) >>> 0;

      if (j < parityCount - 1) {
        RS_REM_LO[j] = (RS_REM_LO[j + 1] ^ rLo) >>> 0;
        RS_REM_HI[j] = RS_REM_HI[j + 1] ^ rHi;
      } else {
        RS_REM_LO[j] = rLo;
        RS_REM_HI[j] = rHi;
      }
    }
  }
}

/**
 * Evaluates syndromes S_j = C(alpha^j) for j = 0..parityCount-1 directly over
 * `(codeLo, codeHi)` using exact single-step shifts (since alpha^j = x^j with
 * j <= 15 < 41 and x^41 = x^3 + 1). Returns `true` if any syndrome is non-zero.
 */
function rsComputeSyndromesParts(
  codeLo: Uint32Array,
  codeHi: Uint32Array,
  n: number,
  parityCount: number,
  outLo: Uint32Array,
  outHi: Uint32Array,
): boolean {
  // j = 0: alpha^0 = 1 -> pure XOR across all symbols
  let s0Lo = 0;
  let s0Hi = 0;
  for (let i = 0; i < n; i++) {
    s0Lo ^= codeLo[i];
    s0Hi ^= codeHi[i];
  }
  outLo[0] = s0Lo >>> 0;
  outHi[0] = s0Hi & 0x1ff;
  let hasNonZero = (s0Lo | s0Hi) !== 0;

  // j = 1..parityCount-1 (max 15): alpha^j = x^j
  for (let j = 1; j < parityCount; j++) {
    let accLo = 0;
    let accHi = 0;
    if (j < 9) {
      const hiDropShift = 9 - j;
      const loToHiShift = 32 - j;
      for (let i = 0; i < n; i++) {
        const overflow = accHi >>> hiDropShift;
        const nextHi = (((accHi << j) | (accLo >>> loToHiShift)) & 0x1ff) ^ codeHi[i];
        const nextLo = (((accLo << j) ^ (overflow << 3) ^ overflow) ^ codeLo[i]) >>> 0;
        accLo = nextLo;
        accHi = nextHi;
      }
    } else if (j === 9) {
      for (let i = 0; i < n; i++) {
        const overflow = accHi;
        const nextHi = ((accLo >>> 23) & 0x1ff) ^ codeHi[i];
        const nextLo = (((accLo << 9) ^ (overflow << 3) ^ overflow) ^ codeLo[i]) >>> 0;
        accLo = nextLo;
        accHi = nextHi;
      }
    } else {
      const hiShift = j - 9;
      const loOverflowShift = 41 - j;
      const loToHiShift = 32 - j;
      for (let i = 0; i < n; i++) {
        const overflow = (accHi << hiShift) | (accLo >>> loOverflowShift);
        const nextHi = ((accLo >>> loToHiShift) & 0x1ff) ^ codeHi[i];
        const nextLo = (((accLo << j) ^ (overflow << 3) ^ overflow) ^ codeLo[i]) >>> 0;
        accLo = nextLo;
        accHi = nextHi;
      }
    }
    outLo[j] = accLo >>> 0;
    outHi[j] = accHi & 0x1ff;
    if ((accLo | accHi) !== 0) hasNonZero = true;
  }

  return hasNonZero;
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
 * Decodes a GF(2^41) Reed-Solomon codeword stored in `(RS_WORK_LO, RS_WORK_HI)[0..n-1]`
 * in place with known `erasurePositions` and unknown whole-symbol errors.
 * Fails closed whenever `2*e + s > parityCount` or any post-correction syndrome != 0.
 */
function rsDecodeWorkInPlace(
  n: number,
  parityCount: number,
  erasurePositions: readonly number[],
): {
  readonly correctedErasures: number;
  readonly correctedSymbolErrors: number;
  readonly recoveredIndices: readonly number[];
} {
  const s = erasurePositions.length;
  if (s > parityCount) {
    throw new SpectralResilienceError(
      "RS_UNCORRECTABLE",
      `Too many erased wavelengths (${s}) for ${parityCount} Reed-Solomon parity symbols.`,
    );
  }

  for (let k = 0; k < s; k++) {
    const pos = erasurePositions[k];
    RS_WORK_LO[pos] = 0;
    RS_WORK_HI[pos] = 0;
    RS_ERASURE_MASK[pos] = 1;
  }

  try {
    const hasNonZeroSyndrome = rsComputeSyndromesParts(
      RS_WORK_LO,
      RS_WORK_HI,
      n,
      parityCount,
      RS_SYN_LO,
      RS_SYN_HI,
    );

    if (!hasNonZeroSyndrome && s === 0) {
      return {
        correctedErasures: 0,
        correctedSymbolErrors: 0,
        recoveredIndices: [],
      };
    }

    const syndromes = new Array<bigint>(parityCount);
    for (let j = 0; j < parityCount; j++) {
      syndromes[j] = BigInt(RS_SYN_HI[j] * TWO_POW_32 + RS_SYN_LO[j]);
    }

    // Error/erasure locator X_i = alpha^(n - 1 - i) for position i in 0..n-1.
    const locatorForPos = (pos: number): bigint => gfPow(GF_ALPHA, n - 1 - pos);

    // Build erasure locator polynomial Lambda_eras(z) = prod_{i in S} (1 + X_i * z)
    let lambdaEras: bigint[] = [1n];
    for (let k = 0; k < s; k++) {
      const Xi = locatorForPos(erasurePositions[k]);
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

        // Incremental Chien search across positions 0..n-1:
        // X_pos = alpha^(n - 1 - pos) => X_pos^{-1} = alpha^{-(n - 1 - pos)},
        // so X_{pos + 1}^{-1} = X_pos^{-1} * alpha (1 shift-XOR per position, 1 gfInv total).
        const leLen = lambdaErr.length;
        for (let k = 0; k < leLen; k++) {
          const kn = Number(lambdaErr[k]);
          RS_ERR_POLY_LO[k] = kn >>> 0;
          RS_ERR_POLY_HI[k] = Math.floor(kn / TWO_POW_32);
        }
        const invX0 = Number(gfInv(gfPow(GF_ALPHA, n - 1)));
        let invXLo = invX0 >>> 0;
        let invXHi = Math.floor(invX0 / TWO_POW_32);

        for (let pos = 0; pos < n; pos++) {
          if (polyEvalAscIsZeroParts(RS_ERR_POLY_LO, RS_ERR_POLY_HI, leLen, invXLo, invXHi)) {
            if (RS_ERASURE_MASK[pos] !== 0) {
              throw new SpectralResilienceError(
                "RS_UNCORRECTABLE",
                "Reed-Solomon error locator collided with a known erasure position.",
              );
            }
            unknownErrorPositions.push(pos);
          }
          const overflow = invXHi >>> 8;
          invXHi = ((invXHi << 1) | (invXLo >>> 31)) & 0x1ff;
          invXLo = ((invXLo << 1) ^ (overflow ? 0x9 : 0)) >>> 0;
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

    for (let k = 0; k < allPositions.length; k++) {
      const pos = allPositions[k];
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
      const mag = Number(gfMul(num, gfInv(den)));
      RS_WORK_LO[pos] = (RS_WORK_LO[pos] ^ (mag >>> 0)) >>> 0;
      RS_WORK_HI[pos] = (RS_WORK_HI[pos] ^ Math.floor(mag / TWO_POW_32)) & 0x1ff;
    }

    // Final fail-closed check: EVERY syndrome must now be strictly zero.
    if (rsComputeSyndromesParts(RS_WORK_LO, RS_WORK_HI, n, parityCount, RS_SYN_LO, RS_SYN_HI)) {
      throw new SpectralResilienceError(
        "RS_UNCORRECTABLE",
        "Post-correction Reed-Solomon syndrome verification failed; corruption exceeds capacity.",
      );
    }

    return {
      correctedErasures: s,
      correctedSymbolErrors: unknownErrorPositions.length,
      recoveredIndices: allPositions,
    };
  } finally {
    for (let k = 0; k < s; k++) {
      RS_ERASURE_MASK[erasurePositions[k]] = 0;
    }
  }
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
 * Swatches are display metadata that per-chunk transfer encoding never reads, so
 * they are derived only on first access, from a snapshot of the wavelengths.
 */
function lazySwatches(wavelengths: Float64Array): () => readonly PerceptualSpectralSwatch[] {
  const snapshot = wavelengths.slice();
  let cached: readonly PerceptualSpectralSwatch[] | undefined;
  return () => (cached ??= Object.freeze(swatchesForWavelengths(snapshot)));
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

  const dataLen = frame.length;
  const totalLen = dataLen + parityCount;
  const view = new Float64Array(totalLen);
  const src = frame.wavelengths;

  // Systematic single-pass extraction: unpack 41-bit payloads directly into
  // reusable 32-bit scratch buffers while preserving untouched wavelengths bit-for-bit
  // (or canonicalizing any Hamming-repaired wavelength).
  for (let i = 0; i < dataLen; i++) {
    const raw = src[i];
    decodeHubWavelengthInto(raw, RS_UNPACK_SCRATCH, 0);
    const dLo = RS_UNPACK_SCRATCH[1];
    const dHi = RS_UNPACK_SCRATCH[2];
    RS_WORK_LO[i] = dLo;
    RS_WORK_HI[i] = dHi;
    view[i] =
      RS_UNPACK_SCRATCH[3] === 0
        ? raw
        : packHubWavelengthFromParts(frame.laneId, dLo, dHi);
  }

  rsComputeParityParts(RS_WORK_LO, RS_WORK_HI, dataLen, parityCount);

  for (let j = 0; j < parityCount; j++) {
    view[dataLen + j] = packHubWavelengthFromParts(frame.laneId, RS_REM_LO[j], RS_REM_HI[j]);
  }

  const protectedFrame = fromFloat64Array(frame.laneId, view);
  const swatches = lazySwatches(view.subarray(0, dataLen));
  return Object.freeze({
    profile: SPECTRAL_RS_PROFILE,
    laneId: frame.laneId,
    dataLength: dataLen,
    parityCount,
    frame: protectedFrame,
    get swatches() {
      return swatches();
    },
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

  const erasurePositions: number[] = [];
  let hammingCorrectedBits = 0;

  for (let i = 0; i < expectedTotal; i++) {
    const status = tryDecodeHubWavelengthForLane(
      input.wavelengths[i],
      input.laneId,
      RS_WORK_LO,
      RS_WORK_HI,
      i,
    );
    if (status === -1) {
      RS_WORK_LO[i] = 0;
      RS_WORK_HI[i] = 0;
      erasurePositions.push(i);
    } else if (status === 1) {
      hammingCorrectedBits++;
    }
  }

  const decoded = rsDecodeWorkInPlace(expectedTotal, input.parityCount, erasurePositions);

  const fullView = new Float64Array(expectedTotal);
  for (let i = 0; i < expectedTotal; i++) {
    fullView[i] = packHubWavelengthFromParts(input.laneId, RS_WORK_LO[i], RS_WORK_HI[i]);
  }
  const dataView = new Float64Array(fullView.subarray(0, input.dataLength));
  const recoveredDataFrame = fromFloat64Array(input.laneId, dataView);
  const fullProtectedFrame = fromFloat64Array(input.laneId, fullView);
  const swatches = lazySwatches(recoveredDataFrame.wavelengths);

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
    get swatches() {
      return swatches();
    },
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

// ── 4. Invertible Boolean Two-Mode Mixing over Q51 × Q51 (Bridge #39) ────
// Classical deterministic unimodular Feistel shear over GF(2)^W (det = 1):
//   Forward: u = a XOR b,            v = b XOR rotl_W(u, k)
//   Inverse: b = v XOR rotl_W(u, k), a = u XOR b
//
// Matrix M = [[I, 0], [R_k, I]] * [[I, I], [0, I]] has det(M) = 1 * 1 = 1
// over GF(2) for every rotation k in 1..W-1, guaranteeing a strict bijection
// with zero bit loss on all 2^(2W) input pairs.
// Classical software burst-loss mixing only — NOT physical EPR entanglement.

export const TWO_MODE_MIX_PROFILE = "WLS_Q51_TWO_MODE_MIX/1" as const;
export const TWO_MODE_DEFAULT_ROTATION_51 = 19; // gcd(19, 51) = 1
export const TWO_MODE_DEFAULT_ROTATION_41 = 17; // gcd(17, 41) = 1

const Q51_WIDTH = 51;
const Q51_WIDTH_BIG = 51n;
const Q51_MASK = SPECTRAL_GAP_MAX_51BIT_VALUE;
const Q41_WIDTH = HUB_DATA_BITS; // 41
const Q41_WIDTH_BIG = 41n;
const Q41_MASK = (1n << Q41_WIDTH_BIG) - 1n;

function validateTwoModeRotation(rotation: number, width: number): number {
  if (!Number.isInteger(rotation) || rotation < 1 || rotation >= width) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      `Two-mode rotation must be an integer in 1..${width - 1}, received ${String(rotation)}.`,
    );
  }
  return rotation;
}

function rotlWidth(value: bigint, shift: number, widthBig: bigint, mask: bigint): bigint {
  const s = BigInt(shift);
  return ((value << s) | (value >> (widthBig - s))) & mask;
}

function mixFeistelWord(
  a: bigint,
  b: bigint,
  rotation: number,
  widthBig: bigint,
  mask: bigint,
): { readonly u: bigint; readonly v: bigint } {
  const u = a ^ b;
  const v = b ^ rotlWidth(u, rotation, widthBig, mask);
  return { u, v };
}

function unmixFeistelWord(
  u: bigint,
  v: bigint,
  rotation: number,
  widthBig: bigint,
  mask: bigint,
): { readonly a: bigint; readonly b: bigint } {
  const b = v ^ rotlWidth(u, rotation, widthBig, mask);
  const a = u ^ b;
  return { a, b };
}

/**
 * Strictly invertible `det = 1` over `GF(2)^51` two-mode Boolean mix of two
 * 51-bit Q51 words `(a51, b51) -> (u51, v51)`. Zero bit loss.
 */
export function mixTwoModeQ51Word(
  a51: bigint,
  b51: bigint,
  rotation: number = TWO_MODE_DEFAULT_ROTATION_51,
): { readonly u51: bigint; readonly v51: bigint } {
  validateTwoModeRotation(rotation, Q51_WIDTH);
  if (typeof a51 !== "bigint" || a51 < 0n || a51 > Q51_MASK) {
    throw new SpectralResilienceError("TWO_MODE_INVALID_PARAMS", "a51 must be a 51-bit unsigned bigint.");
  }
  if (typeof b51 !== "bigint" || b51 < 0n || b51 > Q51_MASK) {
    throw new SpectralResilienceError("TWO_MODE_INVALID_PARAMS", "b51 must be a 51-bit unsigned bigint.");
  }
  const { u, v } = mixFeistelWord(a51, b51, rotation, Q51_WIDTH_BIG, Q51_MASK);
  return Object.freeze({ u51: u, v51: v });
}

/**
 * Exact inverse of `mixTwoModeQ51Word`: recovers `(a51, b51)` from `(u51, v51)`
 * with zero bit loss.
 */
export function unmixTwoModeQ51Word(
  u51: bigint,
  v51: bigint,
  rotation: number = TWO_MODE_DEFAULT_ROTATION_51,
): { readonly a51: bigint; readonly b51: bigint } {
  validateTwoModeRotation(rotation, Q51_WIDTH);
  if (typeof u51 !== "bigint" || u51 < 0n || u51 > Q51_MASK) {
    throw new SpectralResilienceError("TWO_MODE_INVALID_PARAMS", "u51 must be a 51-bit unsigned bigint.");
  }
  if (typeof v51 !== "bigint" || v51 < 0n || v51 > Q51_MASK) {
    throw new SpectralResilienceError("TWO_MODE_INVALID_PARAMS", "v51 must be a 51-bit unsigned bigint.");
  }
  const { a, b } = unmixFeistelWord(u51, v51, rotation, Q51_WIDTH_BIG, Q51_MASK);
  return Object.freeze({ a51: a, b51: b });
}

/**
 * Strictly invertible `det = 1` over `GF(2)^51` two-mode Boolean mix of two
 * exact on-grid Q51 wavelengths `(nmA, nmB) -> (uNm, vNm)`.
 */
export function mixTwoModeWavelengthPair(
  nmA: number,
  nmB: number,
  rotation: number = TWO_MODE_DEFAULT_ROTATION_51,
): { readonly uNm: number; readonly vNm: number } {
  validateTwoModeRotation(rotation, Q51_WIDTH);
  const a51 = unpackWavelengthTo51Bits(nmA);
  const b51 = unpackWavelengthTo51Bits(nmB);
  const { u51, v51 } = mixTwoModeQ51Word(a51, b51, rotation);
  return Object.freeze({
    uNm: pack51BitsToWavelength(u51),
    vNm: pack51BitsToWavelength(v51),
  });
}

/**
 * Exact inverse of `mixTwoModeWavelengthPair`: recovers `(aNm, bNm)` bit-for-bit.
 */
export function unmixTwoModeWavelengthPair(
  uNm: number,
  vNm: number,
  rotation: number = TWO_MODE_DEFAULT_ROTATION_51,
): { readonly aNm: number; readonly bNm: number } {
  validateTwoModeRotation(rotation, Q51_WIDTH);
  const u51 = unpackWavelengthTo51Bits(uNm);
  const v51 = unpackWavelengthTo51Bits(vNm);
  const { a51, b51 } = unmixTwoModeQ51Word(u51, v51, rotation);
  return Object.freeze({
    aNm: pack51BitsToWavelength(a51),
    bNm: pack51BitsToWavelength(b51),
  });
}

export interface TwoModeMixedWavelengthStreams {
  readonly profile: typeof TWO_MODE_MIX_PROFILE;
  readonly rotation: number;
  readonly length: number;
  readonly streamU: Float64Array;
  readonly streamV: Float64Array;
  /** Interleaved wire order `[u0, v0, u1, v1, ...]` so bursts split across both modes. */
  readonly interleaved: Float64Array;
}

export interface TwoModeUnmixedWavelengthStreams {
  readonly profile: typeof TWO_MODE_MIX_PROFILE;
  readonly rotation: number;
  readonly length: number;
  readonly streamA: Float64Array;
  readonly streamB: Float64Array;
}

/**
 * Mixes two equal-length Q51 wavelength streams via `det = 1` over `GF(2)^51`
 * two-mode mixing and returns both coupled streams plus their interleaved wire order.
 */
export function mixTwoModeWavelengthStreams(
  streamA: ArrayLike<number>,
  streamB: ArrayLike<number>,
  options?: { readonly rotation?: number },
): TwoModeMixedWavelengthStreams {
  const rotation = validateTwoModeRotation(options?.rotation ?? TWO_MODE_DEFAULT_ROTATION_51, Q51_WIDTH);
  if (!streamA || !streamB || streamA.length === 0 || streamA.length !== streamB.length) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      "Two-mode wavelength streams must be non-empty and have equal length.",
    );
  }
  if (streamA.length > RS_MAX_CODEWORD_LENGTH) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      `Two-mode stream length (${streamA.length}) exceeds maximum (${RS_MAX_CODEWORD_LENGTH}).`,
    );
  }

  const len = streamA.length;
  const streamU = new Float64Array(len);
  const streamV = new Float64Array(len);
  const interleaved = new Float64Array(len * 2);
  for (let i = 0; i < len; i++) {
    const { uNm, vNm } = mixTwoModeWavelengthPair(streamA[i], streamB[i], rotation);
    streamU[i] = uNm;
    streamV[i] = vNm;
    interleaved[i * 2] = uNm;
    interleaved[i * 2 + 1] = vNm;
  }

  return Object.freeze({
    profile: TWO_MODE_MIX_PROFILE,
    rotation,
    length: len,
    streamU,
    streamV,
    interleaved,
  });
}

/**
 * Reverses `mixTwoModeWavelengthStreams`, recovering `(streamA, streamB)` bit-for-bit.
 */
export function unmixTwoModeWavelengthStreams(
  streamU: ArrayLike<number>,
  streamV: ArrayLike<number>,
  options?: { readonly rotation?: number },
): TwoModeUnmixedWavelengthStreams {
  const rotation = validateTwoModeRotation(options?.rotation ?? TWO_MODE_DEFAULT_ROTATION_51, Q51_WIDTH);
  if (!streamU || !streamV || streamU.length === 0 || streamU.length !== streamV.length) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      "Two-mode wavelength streams must be non-empty and have equal length.",
    );
  }
  if (streamU.length > RS_MAX_CODEWORD_LENGTH) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      `Two-mode stream length (${streamU.length}) exceeds maximum (${RS_MAX_CODEWORD_LENGTH}).`,
    );
  }

  const len = streamU.length;
  const streamA = new Float64Array(len);
  const streamB = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const { aNm, bNm } = unmixTwoModeWavelengthPair(streamU[i], streamV[i], rotation);
    streamA[i] = aNm;
    streamB[i] = bNm;
  }

  return Object.freeze({
    profile: TWO_MODE_MIX_PROFILE,
    rotation,
    length: len,
    streamA,
    streamB,
  });
}

/**
 * Splits an interleaved two-mode wire sequence `[u0, v0, u1, v1, ...]` back
 * into `(streamU, streamV)`, preserving `null` / `undefined` erasures.
 */
export function deinterleaveTwoModeWavelengths(
  interleaved: ArrayLike<number | null | undefined>,
): { readonly streamU: (number | null)[]; readonly streamV: (number | null)[] } {
  if (!interleaved || interleaved.length === 0 || (interleaved.length & 1) !== 0) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      "Interleaved two-mode wavelength sequence must have a non-zero even length.",
    );
  }
  const half = interleaved.length >>> 1;
  const streamU = new Array<number | null>(half);
  const streamV = new Array<number | null>(half);
  for (let i = 0; i < half; i++) {
    const u = interleaved[i * 2];
    const v = interleaved[i * 2 + 1];
    streamU[i] = u === undefined ? null : u;
    streamV[i] = v === undefined ? null : v;
  }
  return Object.freeze({ streamU, streamV });
}

export interface TwoModeBurstProtectedPair<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof TWO_MODE_MIX_PROFILE;
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly rotation: number;
  readonly protectedU: ReedSolomonProtectedFrame<L>;
  readonly protectedV: ReedSolomonProtectedFrame<L>;
  /** Interleaved `[u_0, v_0, u_1, v_1, ...]` surviving bursts up to `2 * parityCount` symbols. */
  readonly interleavedWavelengths: Float64Array;
}

export interface TwoModeBurstRecoveryResult<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof TWO_MODE_MIX_PROFILE;
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly rotation: number;
  readonly frameA: LaneFrame<L>;
  readonly frameB: LaneFrame<L>;
  readonly correctedErasures: number;
  readonly correctedSymbolErrors: number;
  readonly hammingCorrectedBits: number;
}

/**
 * Combines lane-preserving `det = 1` over `GF(2)^41` two-mode mixing with
 * systematic `GF(2^41)` Reed-Solomon parity on two adjacent same-lane frames
 * and interleaves the resulting wire stream `[u_0, v_0, u_1, v_1, ...]`.
 *
 * A contiguous wire burst erasing up to `2 * parityCount` symbols splits evenly
 * into `<= parityCount` erasures per coupled mode, preventing single-chunk wipeouts.
 */
export function encodeTwoModeBurstProtectedFrames<L extends HubActiveLaneId>(
  frameA: LaneFrame<L>,
  frameB: LaneFrame<L>,
  parityCount: number = RS_DEFAULT_PARITY_SYMBOLS,
  options?: { readonly rotation?: number },
): TwoModeBurstProtectedPair<L> {
  assertLaneFrame(frameA, frameA.laneId);
  assertLaneFrame(frameB, frameB.laneId);
  if (frameA.laneId !== frameB.laneId) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      `Two-mode burst protection requires same-lane frames (got lane ${frameA.laneId} and lane ${frameB.laneId}).`,
    );
  }
  if (frameA.length !== frameB.length) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      `Two-mode burst protection requires equal-length frames (${frameA.length} vs ${frameB.length}).`,
    );
  }
  validateRsParams(frameA.length, parityCount);
  const rotation = validateTwoModeRotation(options?.rotation ?? TWO_MODE_DEFAULT_ROTATION_41, Q41_WIDTH);

  const laneId = frameA.laneId;
  const dataLength = frameA.length;
  const viewU = new Float64Array(dataLength);
  const viewV = new Float64Array(dataLength);

  for (let i = 0; i < dataLength; i++) {
    decodeHubWavelengthInto(frameA.wavelengths[i], RS_UNPACK_SCRATCH, 0);
    const a41 = BigInt(RS_UNPACK_SCRATCH[2] * TWO_POW_32 + RS_UNPACK_SCRATCH[1]);
    decodeHubWavelengthInto(frameB.wavelengths[i], RS_UNPACK_SCRATCH, 0);
    const b41 = BigInt(RS_UNPACK_SCRATCH[2] * TWO_POW_32 + RS_UNPACK_SCRATCH[1]);
    const { u, v } = mixFeistelWord(a41, b41, rotation, Q41_WIDTH_BIG, Q41_MASK);
    const un = Number(u);
    const vn = Number(v);
    viewU[i] = packHubWavelengthFromParts(laneId, un >>> 0, Math.floor(un / TWO_POW_32));
    viewV[i] = packHubWavelengthFromParts(laneId, vn >>> 0, Math.floor(vn / TWO_POW_32));
  }

  const protectedU = encodeReedSolomonFrame(fromFloat64Array(laneId, viewU), parityCount);
  const protectedV = encodeReedSolomonFrame(fromFloat64Array(laneId, viewV), parityCount);
  const totalPerMode = dataLength + parityCount;
  const interleavedWavelengths = new Float64Array(totalPerMode * 2);
  for (let i = 0; i < totalPerMode; i++) {
    interleavedWavelengths[i * 2] = protectedU.frame.wavelengths[i];
    interleavedWavelengths[i * 2 + 1] = protectedV.frame.wavelengths[i];
  }

  return Object.freeze({
    profile: TWO_MODE_MIX_PROFILE,
    laneId,
    dataLength,
    parityCount,
    rotation,
    protectedU,
    protectedV,
    interleavedWavelengths,
  });
}

/**
 * Recovers two adjacent same-lane `LaneFrame<L>` frames from an interleaved
 * two-mode burst-protected wire sequence. Fails closed if either coupled mode
 * exceeds Reed-Solomon capacity (`2*e + s > parityCount`).
 */
export function decodeTwoModeBurstProtectedFrames<L extends HubActiveLaneId>(input: {
  readonly laneId: L;
  readonly dataLength: number;
  readonly parityCount: number;
  readonly interleavedWavelengths: ArrayLike<number | null | undefined>;
  readonly rotation?: number;
}): TwoModeBurstRecoveryResult<L> {
  if (!isActiveHubLaneId(input.laneId)) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      `Lane ${String(input.laneId)} is reserved and fail-closed.`,
    );
  }
  validateRsParams(input.dataLength, input.parityCount);
  const rotation = validateTwoModeRotation(input.rotation ?? TWO_MODE_DEFAULT_ROTATION_41, Q41_WIDTH);
  const expectedTotal = (input.dataLength + input.parityCount) * 2;
  if (!input.interleavedWavelengths || input.interleavedWavelengths.length !== expectedTotal) {
    throw new SpectralResilienceError(
      "TWO_MODE_INVALID_PARAMS",
      `Expected ${expectedTotal} interleaved wavelengths, received ${input.interleavedWavelengths?.length ?? 0}.`,
    );
  }

  const { streamU, streamV } = deinterleaveTwoModeWavelengths(input.interleavedWavelengths);
  const recU = decodeReedSolomonFrame({
    laneId: input.laneId,
    dataLength: input.dataLength,
    parityCount: input.parityCount,
    wavelengths: streamU,
  });
  const recV = decodeReedSolomonFrame({
    laneId: input.laneId,
    dataLength: input.dataLength,
    parityCount: input.parityCount,
    wavelengths: streamV,
  });

  const viewA = new Float64Array(input.dataLength);
  const viewB = new Float64Array(input.dataLength);
  for (let i = 0; i < input.dataLength; i++) {
    decodeHubWavelengthInto(recU.frame.wavelengths[i], RS_UNPACK_SCRATCH, 0);
    const u41 = BigInt(RS_UNPACK_SCRATCH[2] * TWO_POW_32 + RS_UNPACK_SCRATCH[1]);
    decodeHubWavelengthInto(recV.frame.wavelengths[i], RS_UNPACK_SCRATCH, 0);
    const v41 = BigInt(RS_UNPACK_SCRATCH[2] * TWO_POW_32 + RS_UNPACK_SCRATCH[1]);
    const { a, b } = unmixFeistelWord(u41, v41, rotation, Q41_WIDTH_BIG, Q41_MASK);
    const an = Number(a);
    const bn = Number(b);
    viewA[i] = packHubWavelengthFromParts(input.laneId, an >>> 0, Math.floor(an / TWO_POW_32));
    viewB[i] = packHubWavelengthFromParts(input.laneId, bn >>> 0, Math.floor(bn / TWO_POW_32));
  }

  return Object.freeze({
    profile: TWO_MODE_MIX_PROFILE,
    laneId: input.laneId,
    dataLength: input.dataLength,
    parityCount: input.parityCount,
    rotation,
    frameA: fromFloat64Array(input.laneId, viewA),
    frameB: fromFloat64Array(input.laneId, viewB),
    correctedErasures: recU.correctedErasures + recV.correctedErasures,
    correctedSymbolErrors: recU.correctedSymbolErrors + recV.correctedSymbolErrors,
    hammingCorrectedBits: recU.hammingCorrectedBits + recV.hammingCorrectedBits,
  });
}

// ── Ordered Lossless Sliding Window (Claim #12, WLS_LOSSLESS_WINDOW/1) ──────

export const LOSSLESS_SLIDING_WINDOW_PROFILE = "WLS_LOSSLESS_WINDOW/1" as const;
export const LOSSLESS_WINDOW_DEFAULT_SIZE = 16;
export const LOSSLESS_WINDOW_MAX_SIZE = 128;

const LOSSLESS_BYTES_PER_SYMBOL = Q51_CHECKPOINT_BYTES_PER_WORD; // 5 bytes per 41-bit symbol

/** Maximum single-chunk payload fitting inside one GF(2^41) RS codeword at max parity (16). */
export const LOSSLESS_WINDOW_MAX_CHUNK_BYTES =
  (RS_MAX_CODEWORD_LENGTH - RS_MAX_PARITY_SYMBOLS) * LOSSLESS_BYTES_PER_SYMBOL; // 10,160 bytes

export interface StandingWaveProtectedChunk<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof LOSSLESS_SLIDING_WINDOW_PROFILE;
  readonly sessionId: string;
  readonly laneId: L;
  readonly chunkIndex: number;
  readonly byteLength: number;
  readonly dataSymbols: number;
  readonly paritySymbols: number;
  readonly forwardTuple: HilbertTuple;
  readonly payloadAnchor: string;
  readonly protectedWavelengths: Float64Array;
}

export interface DecodedStandingWaveChunk<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof LOSSLESS_SLIDING_WINDOW_PROFILE;
  readonly sessionId: string;
  readonly laneId: L;
  readonly chunkIndex: number;
  readonly payload: Uint8Array;
  readonly wordCount: number;
  readonly forwardTuple: HilbertTuple;
  readonly reverseAckTuple: HilbertTuple;
  readonly payloadAnchor: string;
  readonly paritySymbols: number;
  readonly correctedSymbolErrors: number;
  readonly correctedErasures: number;
  readonly hammingCorrectedBits: number;
}

function packBytesIntoLaneFrame<L extends HubActiveLaneId>(laneId: L, payload: Uint8Array): LaneFrame<L> {
  const dataSymbols = Math.ceil(payload.byteLength / LOSSLESS_BYTES_PER_SYMBOL);
  const view = new Float64Array(dataSymbols);
  for (let sym = 0; sym < dataSymbols; sym++) {
    const off = sym * LOSSLESS_BYTES_PER_SYMBOL;
    const b0 = payload[off] ?? 0;
    const b1 = payload[off + 1] ?? 0;
    const b2 = payload[off + 2] ?? 0;
    const b3 = payload[off + 3] ?? 0;
    const b4 = payload[off + 4] ?? 0;
    const dLo = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    const dHi = b4 & 0xff;
    view[sym] = packHubWavelengthFromParts(laneId, dLo, dHi);
  }
  return fromFloat64Array(laneId, view);
}

function unpackLaneFrameIntoBytes<L extends HubActiveLaneId>(frame: LaneFrame<L>, byteLength: number): Uint8Array {
  const out = new Uint8Array(byteLength);
  for (let sym = 0; sym < frame.length; sym++) {
    decodeHubWavelengthInto(frame.wavelengths[sym], RS_UNPACK_SCRATCH, 0);
    const dLo = RS_UNPACK_SCRATCH[1];
    const dHi = RS_UNPACK_SCRATCH[2];
    const off = sym * LOSSLESS_BYTES_PER_SYMBOL;
    if (off < byteLength) out[off] = dLo & 0xff;
    if (off + 1 < byteLength) out[off + 1] = (dLo >>> 8) & 0xff;
    if (off + 2 < byteLength) out[off + 2] = (dLo >>> 16) & 0xff;
    if (off + 3 < byteLength) out[off + 3] = (dLo >>> 24) & 0xff;
    if (off + 4 < byteLength) out[off + 4] = dHi & 0xff;
  }
  return out;
}

/**
 * Encodes one logical chunk into a GF(2^41) Reed-Solomon-protected frame on
 * active lane `L` and binds it to its deterministic `+k` 59-bit Hilbert tuple.
 */
export function encodeStandingWaveProtectedChunk<L extends HubActiveLaneId>(params: {
  readonly sessionId: string;
  readonly laneId: L;
  readonly chunkIndex: number;
  readonly payload: Uint8Array;
  readonly paritySymbols?: number;
}): StandingWaveProtectedChunk<L> {
  if (!isActiveHubLaneId(params.laneId)) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Lane ${String(params.laneId)} is reserved and fail-closed.`);
  }
  if (!Number.isSafeInteger(params.chunkIndex) || params.chunkIndex < 0) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "chunkIndex must be a non-negative safe integer.");
  }
  if (!(params.payload instanceof Uint8Array) || params.payload.byteLength === 0 || params.payload.byteLength > LOSSLESS_WINDOW_MAX_CHUNK_BYTES) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      `Standing-wave chunk payload must be 1..${LOSSLESS_WINDOW_MAX_CHUNK_BYTES} bytes.`,
    );
  }
  const paritySymbols = params.paritySymbols ?? RS_DEFAULT_PARITY_SYMBOLS;
  const dataFrame = packBytesIntoLaneFrame(params.laneId, params.payload);
  validateRsParams(dataFrame.length, paritySymbols);
  const payloadAnchor = computeLaneFrameAnchor(dataFrame);
  const protectedRs = encodeReedSolomonFrame(dataFrame, paritySymbols);
  const forwardTuple = deriveChunkHilbertTuple({
    sessionId: params.sessionId,
    laneId: params.laneId,
    chunkIndex: params.chunkIndex,
    payloadAnchorHex: payloadAnchor,
    dir: "+k",
  });

  return Object.freeze({
    profile: LOSSLESS_SLIDING_WINDOW_PROFILE,
    sessionId: params.sessionId,
    laneId: params.laneId,
    chunkIndex: params.chunkIndex,
    byteLength: params.payload.byteLength,
    dataSymbols: dataFrame.length,
    paritySymbols,
    forwardTuple,
    payloadAnchor,
    protectedWavelengths: protectedRs.frame.wavelengths,
  });
}

/**
 * Decodes and recovers a `StandingWaveProtectedChunk` using GF(2^41) Reed-Solomon
 * error/erasure recovery, verifies its deterministic `+k` tuple binding and
 * frame anchor fail-closed, and produces the exact `-k` mirror ack tuple.
 */
export function decodeStandingWaveProtectedChunk<L extends HubActiveLaneId>(
  chunk: Omit<StandingWaveProtectedChunk<L>, "protectedWavelengths"> & {
    readonly protectedWavelengths: ArrayLike<number | null | undefined>;
  },
  expected?: { readonly sessionId?: string; readonly laneId?: L },
): DecodedStandingWaveChunk<L> {
  if (!chunk || typeof chunk !== "object" || chunk.profile !== LOSSLESS_SLIDING_WINDOW_PROFILE) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "Invalid standing-wave protected chunk profile.");
  }
  if (!isActiveHubLaneId(chunk.laneId)) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Lane ${String(chunk.laneId)} is reserved and fail-closed.`);
  }
  if (expected?.laneId !== undefined && chunk.laneId !== expected.laneId) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Expected lane ${expected.laneId}, received lane ${chunk.laneId}.`);
  }
  if (expected?.sessionId !== undefined && chunk.sessionId !== expected.sessionId) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "Standing-wave chunk sessionId mismatch.");
  }
  if (!Number.isSafeInteger(chunk.chunkIndex) || chunk.chunkIndex < 0) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "Invalid standing-wave chunkIndex.");
  }
  if (!Number.isSafeInteger(chunk.byteLength) || chunk.byteLength < 1 || chunk.byteLength > LOSSLESS_WINDOW_MAX_CHUNK_BYTES) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "Invalid standing-wave chunk byteLength.");
  }
  const expectedDataSymbols = Math.ceil(chunk.byteLength / LOSSLESS_BYTES_PER_SYMBOL);
  if (chunk.dataSymbols !== expectedDataSymbols) {
    throw new SpectralResilienceError("RS_INVALID_PARAMS", "Standing-wave chunk dataSymbols mismatch.");
  }

  const recovery = decodeReedSolomonFrame({
    laneId: chunk.laneId,
    dataLength: chunk.dataSymbols,
    parityCount: chunk.paritySymbols,
    wavelengths: chunk.protectedWavelengths,
  });

  const actualAnchor = computeLaneFrameAnchor(recovery.frame);
  if (actualAnchor !== chunk.payloadAnchor) {
    throw new SpectralResilienceError("RS_UNCORRECTABLE", "Recovered chunk anchor does not match payloadAnchor.");
  }

  const expectedForward = deriveChunkHilbertTuple({
    sessionId: chunk.sessionId,
    laneId: chunk.laneId,
    chunkIndex: chunk.chunkIndex,
    payloadAnchorHex: actualAnchor,
    dir: "+k",
  });
  if (chunk.forwardTuple.dir !== "+k" || chunk.forwardTuple.packed59 !== expectedForward.packed59) {
    throw new SpectralResilienceError(
      "RS_UNCORRECTABLE",
      "Standing-wave +k forward tuple does not match verified chunk payload anchor.",
    );
  }

  const reverseAckTuple = mirrorHilbertTuple(expectedForward);
  if (!isStandingWavePair(expectedForward, reverseAckTuple)) {
    throw new SpectralResilienceError("RS_UNCORRECTABLE", "Failed to construct standing-wave -k mirror ack tuple.");
  }

  return Object.freeze({
    profile: LOSSLESS_SLIDING_WINDOW_PROFILE,
    sessionId: chunk.sessionId,
    laneId: chunk.laneId,
    chunkIndex: chunk.chunkIndex,
    payload: unpackLaneFrameIntoBytes(recovery.frame, chunk.byteLength),
    wordCount: recovery.frame.length,
    forwardTuple: expectedForward,
    reverseAckTuple,
    payloadAnchor: actualAnchor,
    paritySymbols: chunk.paritySymbols,
    correctedSymbolErrors: recovery.correctedSymbolErrors,
    correctedErasures: recovery.correctedErasures,
    hammingCorrectedBits: recovery.hammingCorrectedBits,
  });
}

function validateWindowSize(windowSize: number): number {
  if (!Number.isSafeInteger(windowSize) || windowSize < 1 || windowSize > LOSSLESS_WINDOW_MAX_SIZE) {
    throw new SpectralResilienceError(
      "RS_INVALID_PARAMS",
      `Sliding window size must be an integer in 1..${LOSSLESS_WINDOW_MAX_SIZE}.`,
    );
  }
  return windowSize;
}

export interface LosslessWindowSenderOptions<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly sessionId: string;
  readonly laneId: L;
  readonly windowSize?: number;
  readonly defaultParitySymbols?: number;
  readonly initialChunkIndex?: number;
  readonly checkpointLatch?: Q51CheckpointLatch;
}

/**
 * Sender half of the Ordered Lossless Sliding Window (Claim #12).
 *
 * Chains bounded standing-wave `+k / -k` ack-latches (#11) with adaptive
 * GF(2^41) Reed-Solomon parity and optional Q51 checkpoint persistence (#29).
 */
export class LosslessWindowSender<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile = LOSSLESS_SLIDING_WINDOW_PROFILE;
  readonly sessionId: string;
  readonly laneId: L;
  readonly windowSize: number;
  private defaultParitySymbols: number;
  private nextChunkIndex: number;
  private readonly latch: StandingWaveAckLatch;
  private readonly retained = new Map<
    number,
    { readonly packet: StandingWaveProtectedChunk<L>; readonly payload: Uint8Array }
  >();
  private readonly settledAwaitingCheckpoint = new Map<
    number,
    { readonly packet: StandingWaveProtectedChunk<L>; readonly payload: Uint8Array }
  >();
  private readonly checkpointLatch?: Q51CheckpointLatch;

  constructor(options: LosslessWindowSenderOptions<L>) {
    if (!isActiveHubLaneId(options.laneId)) {
      throw new SpectralResilienceError("LANE_MISMATCH", `Lane ${String(options.laneId)} is reserved and fail-closed.`);
    }
    this.sessionId = options.sessionId;
    this.laneId = options.laneId;
    this.windowSize = validateWindowSize(options.windowSize ?? LOSSLESS_WINDOW_DEFAULT_SIZE);
    this.defaultParitySymbols = options.defaultParitySymbols ?? RS_DEFAULT_PARITY_SYMBOLS;
    this.checkpointLatch = options.checkpointLatch;
    const startIndex =
      options.initialChunkIndex ??
      (options.checkpointLatch ? options.checkpointLatch.snapshot().verifiedChunkIndex : 0);
    if (!Number.isSafeInteger(startIndex) || startIndex < 0) {
      throw new SpectralResilienceError("RS_INVALID_PARAMS", "initialChunkIndex must be a non-negative integer.");
    }
    this.nextChunkIndex = startIndex;
    this.latch = new StandingWaveAckLatch({
      initialSettledIndex: startIndex,
      maxInFlight: this.windowSize,
    });
  }

  setParitySymbols(paritySymbols: number): void {
    if (!Number.isInteger(paritySymbols) || paritySymbols < 1 || paritySymbols > RS_MAX_PARITY_SYMBOLS) {
      throw new SpectralResilienceError("RS_INVALID_PARAMS", `Invalid paritySymbols: ${paritySymbols}.`);
    }
    this.defaultParitySymbols = paritySymbols;
  }

  canSend(): boolean {
    return (
      this.nextChunkIndex < this.latch.getContiguousSettledIndex() + this.windowSize &&
      this.retained.size < this.windowSize
    );
  }

  getNextChunkIndex(): number {
    return this.nextChunkIndex;
  }

  /**
   * Encodes the next chunk with GF(2^41) parity and latches its `+k` tuple.
   * Fails closed if the bounded sliding window is full.
   */
  sendNextChunk(
    payload: Uint8Array,
    options?: { readonly paritySymbols?: number; readonly nowMs?: number },
  ): StandingWaveProtectedChunk<L> {
    if (!this.canSend()) {
      throw new SpectralResilienceError(
        "RS_INVALID_PARAMS",
        `Lossless sliding window is full (${this.windowSize} chunks in flight).`,
      );
    }
    const chunkIndex = this.nextChunkIndex;
    const paritySymbols = options?.paritySymbols ?? this.defaultParitySymbols;
    const packet = encodeStandingWaveProtectedChunk({
      sessionId: this.sessionId,
      laneId: this.laneId,
      chunkIndex,
      payload,
      paritySymbols,
    });
    this.latch.latchOutgoing(chunkIndex, packet.forwardTuple, options?.nowMs);
    this.retained.set(chunkIndex, { packet, payload: new Uint8Array(payload) });
    this.nextChunkIndex += 1;
    return packet;
  }

  /**
   * Accepts an inbound `-k` mirror acknowledgement tuple. Releases the matched
   * chunk, suppresses duplicate acks cleanly, and advances the attached Q51
   * checkpoint latch across any newly contiguous settled boundary.
   */
  receiveAck(
    chunkIndex: number,
    reverseTuple: HilbertTuple | bigint,
    nowMs?: number,
  ): {
    readonly ack: StandingWaveAckResult;
    readonly checkpoint: Q51CheckpointRecord | null;
  } {
    const ack = this.latch.acknowledge(chunkIndex, reverseTuple);
    let latestCheckpoint: Q51CheckpointRecord | null = null;

    if (ack.status === "acked") {
      const entry = this.retained.get(chunkIndex);
      this.retained.delete(chunkIndex);
      if (entry && this.checkpointLatch) {
        this.settledAwaitingCheckpoint.set(chunkIndex, entry);
        let expected = this.checkpointLatch.snapshot().verifiedChunkIndex;
        while (this.settledAwaitingCheckpoint.has(expected)) {
          const ready = this.settledAwaitingCheckpoint.get(expected)!;
          this.settledAwaitingCheckpoint.delete(expected);
          latestCheckpoint = this.checkpointLatch.recordVerifiedChunk({
            chunkIndex: ready.packet.chunkIndex,
            wordCount: ready.packet.dataSymbols,
            byteLength: ready.packet.byteLength,
            payloadOrDigestHex: ready.payload,
            forwardTuple: ready.packet.forwardTuple,
            paritySymbols: ready.packet.paritySymbols,
            windowSize: this.windowSize,
            updatedAtMs: nowMs,
          });
          expected += 1;
        }
      }
    }

    return Object.freeze({ ack, checkpoint: latestCheckpoint });
  }

  /** Returns all currently unacknowledged packets in ascending order for retransmission. */
  getPendingRetransmits(): StandingWaveProtectedChunk<L>[] {
    return this.latch
      .inFlightIndices()
      .map((idx) => this.retained.get(idx)?.packet)
      .filter((p): p is StandingWaveProtectedChunk<L> => p !== undefined);
  }

  getLatchStats(): StandingWaveLatchStats {
    return this.latch.getStats();
  }
}

export interface LosslessWindowReceiverOptions<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly sessionId: string;
  readonly laneId: L;
  readonly windowSize?: number;
  readonly initialChunkIndex?: number;
  readonly checkpointLatch?: Q51CheckpointLatch;
}

export type LosslessWindowReceiveStatus =
  | "delivered"
  | "buffered"
  | "duplicate_delivered"
  | "duplicate_buffered";

export interface LosslessWindowReceiveResult<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly status: LosslessWindowReceiveStatus;
  readonly chunkIndex: number;
  readonly reverseAckTuple: HilbertTuple;
  readonly delivered: readonly DecodedStandingWaveChunk<L>[];
  readonly nextDeliverIndex: number;
  readonly bufferedCount: number;
  readonly latestCheckpoint: Q51CheckpointRecord | null;
}

/**
 * Receiver half of the Ordered Lossless Sliding Window (Claim #12).
 *
 * Recovers corrupted/erased chunks via GF(2^41) Reed-Solomon parity, buffers
 * out-of-order arrivals within the bounded window, suppresses duplicate
 * delivery, emits exact `-k` mirror ack tuples, and delivers a strictly ordered
 * zero-drop logical stream while advancing any attached Q51 checkpoint latch (#29).
 */
export class LosslessWindowReceiver<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile = LOSSLESS_SLIDING_WINDOW_PROFILE;
  readonly sessionId: string;
  readonly laneId: L;
  readonly windowSize: number;
  private nextDeliverIndex: number;
  private readonly reorderBuffer = new Map<number, DecodedStandingWaveChunk<L>>();
  private readonly checkpointLatch?: Q51CheckpointLatch;
  private duplicateCount = 0;
  private deliveredCount = 0;
  private totalCorrectedSymbolErrors = 0;
  private totalCorrectedErasures = 0;
  private totalHammingCorrectedBits = 0;

  constructor(options: LosslessWindowReceiverOptions<L>) {
    if (!isActiveHubLaneId(options.laneId)) {
      throw new SpectralResilienceError("LANE_MISMATCH", `Lane ${String(options.laneId)} is reserved and fail-closed.`);
    }
    this.sessionId = options.sessionId;
    this.laneId = options.laneId;
    this.windowSize = validateWindowSize(options.windowSize ?? LOSSLESS_WINDOW_DEFAULT_SIZE);
    this.checkpointLatch = options.checkpointLatch;
    const startIndex =
      options.initialChunkIndex ??
      (options.checkpointLatch ? options.checkpointLatch.snapshot().verifiedChunkIndex : 0);
    if (!Number.isSafeInteger(startIndex) || startIndex < 0) {
      throw new SpectralResilienceError("RS_INVALID_PARAMS", "initialChunkIndex must be a non-negative integer.");
    }
    this.nextDeliverIndex = startIndex;
  }

  receiveChunk(
    packet: Omit<StandingWaveProtectedChunk<L>, "protectedWavelengths"> & {
      readonly protectedWavelengths: ArrayLike<number | null | undefined>;
    },
    nowMs?: number,
  ): LosslessWindowReceiveResult<L> {
    const decoded = decodeStandingWaveProtectedChunk(packet, {
      sessionId: this.sessionId,
      laneId: this.laneId,
    });
    const idx = decoded.chunkIndex;

    // Duplicate of an already-delivered chunk: suppress delivery, still return exact -k mirror ack.
    if (idx < this.nextDeliverIndex) {
      this.duplicateCount += 1;
      return Object.freeze({
        status: "duplicate_delivered" as const,
        chunkIndex: idx,
        reverseAckTuple: decoded.reverseAckTuple,
        delivered: Object.freeze([]),
        nextDeliverIndex: this.nextDeliverIndex,
        bufferedCount: this.reorderBuffer.size,
        latestCheckpoint: this.checkpointLatch ? this.checkpointLatch.snapshot() : null,
      });
    }

    // Enforce bounded sliding window upper edge fail-closed.
    if (idx >= this.nextDeliverIndex + this.windowSize) {
      throw new SpectralResilienceError(
        "RS_INVALID_PARAMS",
        `Chunk ${idx} exceeds bounded sliding window [${this.nextDeliverIndex}, ${this.nextDeliverIndex + this.windowSize}).`,
      );
    }

    // Duplicate of an already-buffered out-of-order chunk: suppress duplicate buffering.
    if (this.reorderBuffer.has(idx)) {
      this.duplicateCount += 1;
      return Object.freeze({
        status: "duplicate_buffered" as const,
        chunkIndex: idx,
        reverseAckTuple: decoded.reverseAckTuple,
        delivered: Object.freeze([]),
        nextDeliverIndex: this.nextDeliverIndex,
        bufferedCount: this.reorderBuffer.size,
        latestCheckpoint: this.checkpointLatch ? this.checkpointLatch.snapshot() : null,
      });
    }

    this.reorderBuffer.set(idx, decoded);
    this.totalCorrectedSymbolErrors += decoded.correctedSymbolErrors;
    this.totalCorrectedErasures += decoded.correctedErasures;
    this.totalHammingCorrectedBits += decoded.hammingCorrectedBits;

    const delivered: DecodedStandingWaveChunk<L>[] = [];
    let latestCheckpoint: Q51CheckpointRecord | null = null;

    while (this.reorderBuffer.has(this.nextDeliverIndex)) {
      const next = this.reorderBuffer.get(this.nextDeliverIndex)!;
      this.reorderBuffer.delete(this.nextDeliverIndex);
      delivered.push(next);
      this.nextDeliverIndex += 1;
      this.deliveredCount += 1;
      if (this.checkpointLatch) {
        latestCheckpoint = this.checkpointLatch.recordVerifiedChunk({
          chunkIndex: next.chunkIndex,
          wordCount: next.wordCount,
          byteLength: next.payload.byteLength,
          payloadOrDigestHex: next.payload,
          forwardTuple: next.forwardTuple,
          paritySymbols: next.paritySymbols,
          windowSize: this.windowSize,
          deltaRecoveredErrors: next.correctedSymbolErrors,
          deltaRecoveredErasures: next.correctedErasures,
          updatedAtMs: nowMs,
        });
      }
    }

    return Object.freeze({
      status: delivered.length > 0 ? ("delivered" as const) : ("buffered" as const),
      chunkIndex: idx,
      reverseAckTuple: decoded.reverseAckTuple,
      delivered: Object.freeze(delivered),
      nextDeliverIndex: this.nextDeliverIndex,
      bufferedCount: this.reorderBuffer.size,
      latestCheckpoint,
    });
  }

  /** Returns missing chunk indices between `nextDeliverIndex` and the highest buffered chunk. */
  missingIndices(): number[] {
    if (this.reorderBuffer.size === 0) return [];
    let maxIdx = this.nextDeliverIndex;
    for (const key of this.reorderBuffer.keys()) {
      if (key > maxIdx) maxIdx = key;
    }
    const missing: number[] = [];
    for (let i = this.nextDeliverIndex; i < maxIdx; i++) {
      if (!this.reorderBuffer.has(i)) missing.push(i);
    }
    return missing;
  }

  getNextDeliverIndex(): number {
    return this.nextDeliverIndex;
  }

  getStats() {
    return Object.freeze({
      profile: LOSSLESS_SLIDING_WINDOW_PROFILE,
      nextDeliverIndex: this.nextDeliverIndex,
      bufferedCount: this.reorderBuffer.size,
      deliveredCount: this.deliveredCount,
      duplicateCount: this.duplicateCount,
      totalCorrectedSymbolErrors: this.totalCorrectedSymbolErrors,
      totalCorrectedErasures: this.totalCorrectedErasures,
      totalHammingCorrectedBits: this.totalHammingCorrectedBits,
    });
  }
}

// ── 6. Heralded Q51 Session Commit (Bridge #28) ──────────────────────────
// Lightweight two-step classical handshake binding both peers' Q51 session
// parameters into an on-grid WLS_SPECTRAL_GAP/2 herald wavelength + SHA-256
// joint commitment BEFORE bulk transfer buffers or relay bandwidth are allocated.
// Strictly a classical commitment handshake — NOT physical photon entanglement.
// Never replaces WLS_PQ_ENVELOPE/1 or /2 cryptography.

export const HERALD_COMMIT_PROFILE = "WLS_Q51_HERALD_COMMIT/1" as const;
export const HERALD_DEFAULT_TTL_MS = 5_000;
export const HERALD_MIN_TTL_MS = 100;
export const HERALD_MAX_TTL_MS = 60_000;
export const HERALD_MAX_FUTURE_SKEW_MS = 5_000;

const HERALD_INITIATOR_DOMAIN = UTF8.encode("WLS_Q51_HERALD_COMMIT/1\0initiator\0");
const HERALD_RESPONDER_DOMAIN = UTF8.encode("WLS_Q51_HERALD_COMMIT/1\0responder\0");
const HERALD_NONCE_RE = /^[0-9a-f]{16,64}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface Q51HeraldSessionParams {
  readonly sessionId: string;
  readonly laneId?: HubActiveLaneId;
  readonly fileSizeBytes: number;
  readonly chunkBytes: number;
  readonly adaptiveFec: boolean;
  readonly squeezingLevel: 0 | 1 | 2;
  readonly blindRelayCoding: boolean;
  readonly pqVersion: 0 | 1 | 2;
}

export interface Q51HeraldCommit {
  readonly profile: typeof HERALD_COMMIT_PROFILE;
  readonly role: "initiator";
  readonly sessionId: string;
  readonly laneId: HubActiveLaneId;
  readonly fileSizeBytes: number;
  readonly chunkBytes: number;
  readonly adaptiveFec: boolean;
  readonly squeezingLevel: 0 | 1 | 2;
  readonly blindRelayCoding: boolean;
  readonly pqVersion: 0 | 1 | 2;
  readonly nonceHex: string;
  readonly emittedAtMs: number;
  readonly ttlMs: number;
  /** On-grid Lane wavelength carrying the top 41 bits of `commitmentDigestHex` for O(1) pre-filtering. */
  readonly heraldWavelengthNm: number;
  /** Domain-separated SHA-256 commitment over all session parameters, nonce, and timing window. */
  readonly commitmentDigestHex: string;
}

export interface Q51HeraldAck {
  readonly profile: typeof HERALD_COMMIT_PROFILE;
  readonly role: "responder";
  readonly sessionId: string;
  readonly laneId: HubActiveLaneId;
  readonly fileSizeBytes: number;
  readonly chunkBytes: number;
  readonly adaptiveFec: boolean;
  readonly squeezingLevel: 0 | 1 | 2;
  readonly blindRelayCoding: boolean;
  readonly pqVersion: 0 | 1 | 2;
  readonly initiatorCommitmentHex: string;
  readonly responderNonceHex: string;
  readonly emittedAtMs: number;
  readonly ttlMs: number;
  /** On-grid Lane wavelength carrying the top 41 bits of `jointSessionCommitHex`. */
  readonly heraldWavelengthNm: number;
  /** Domain-separated SHA-256 joint commitment binding both peers' parameters and nonces. */
  readonly jointSessionCommitHex: string;
}

export interface Q51HeraldedSessionCommitResult {
  readonly profile: typeof HERALD_COMMIT_PROFILE;
  readonly verified: true;
  readonly sessionId: string;
  readonly laneId: HubActiveLaneId;
  readonly initiatorCommitmentHex: string;
  readonly jointSessionCommitHex: string;
  readonly heraldWavelengthNm: number;
  readonly rttMs: number;
  readonly committedAtMs: number;
  readonly hammingCorrectedBits: number;
}

function bytesToHexLower(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function generateHeraldNonceHex(): string {
  const buf = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(buf);
  } else {
    throw new SpectralResilienceError(
      "HERALD_INVALID",
      "Web Crypto getRandomValues is required to generate a Q51 herald nonce.",
    );
  }
  return bytesToHexLower(buf);
}

function normalizeHeraldSessionParams(params: Q51HeraldSessionParams): Required<Q51HeraldSessionParams> {
  if (!params || typeof params !== "object") {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald session parameters are required.");
  }
  const sessionId = typeof params.sessionId === "string" ? params.sessionId.trim() : "";
  if (sessionId.length === 0 || sessionId.length > 128) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald sessionId must be 1..128 characters.");
  }
  const laneId: HubActiveLaneId = params.laneId ?? 2;
  if (!isActiveHubLaneId(laneId)) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Q51 herald lane ${String(laneId)} is reserved and fail-closed.`);
  }
  if (!Number.isSafeInteger(params.fileSizeBytes) || params.fileSizeBytes < 0) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald fileSizeBytes must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(params.chunkBytes) || params.chunkBytes < 1 || params.chunkBytes > 1024 * 1024) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald chunkBytes must be a positive integer <= 1 MiB.");
  }
  if (typeof params.adaptiveFec !== "boolean") {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald adaptiveFec must be a boolean.");
  }
  if (params.squeezingLevel !== 0 && params.squeezingLevel !== 1 && params.squeezingLevel !== 2) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald squeezingLevel must be 0, 1, or 2.");
  }
  if (typeof params.blindRelayCoding !== "boolean") {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald blindRelayCoding must be a boolean.");
  }
  if (params.pqVersion !== 0 && params.pqVersion !== 1 && params.pqVersion !== 2) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald pqVersion must be 0, 1, or 2.");
  }
  return {
    sessionId,
    laneId,
    fileSizeBytes: params.fileSizeBytes,
    chunkBytes: params.chunkBytes,
    adaptiveFec: params.adaptiveFec,
    squeezingLevel: params.squeezingLevel,
    blindRelayCoding: params.blindRelayCoding,
    pqVersion: params.pqVersion,
  };
}

function validateHeraldTtlMs(ttlMs: number): number {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < HERALD_MIN_TTL_MS || ttlMs > HERALD_MAX_TTL_MS) {
    throw new SpectralResilienceError(
      "HERALD_INVALID",
      `Q51 herald ttlMs must be an integer in ${HERALD_MIN_TTL_MS}..${HERALD_MAX_TTL_MS}.`,
    );
  }
  return ttlMs;
}

function validateHeraldTimestamp(emittedAtMs: number): number {
  if (typeof emittedAtMs !== "number" || !Number.isFinite(emittedAtMs) || emittedAtMs < 0) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald emittedAtMs must be a non-negative finite number.");
  }
  return Math.floor(emittedAtMs);
}

function extractDigestTop41Parts(digest: Uint8Array): { readonly dLo: number; readonly dHi: number } {
  const dLo = ((digest[0] | (digest[1] << 8) | (digest[2] << 16) | (digest[3] << 24)) >>> 0);
  const dHi = (((digest[4] & 0xff) | ((digest[5] & 0x01) << 8)) & 0x1ff);
  return { dLo, dHi };
}

function computeHeraldInitiatorDigest(
  params: Required<Q51HeraldSessionParams>,
  nonceHex: string,
  emittedAtMs: number,
  ttlMs: number,
): Uint8Array {
  const canonical = JSON.stringify([
    params.sessionId,
    params.laneId,
    params.fileSizeBytes,
    params.chunkBytes,
    params.adaptiveFec,
    params.squeezingLevel,
    params.blindRelayCoding,
    params.pqVersion,
    nonceHex,
    emittedAtMs,
    ttlMs,
  ]);
  const hash = sha256.create();
  try {
    hash.update(HERALD_INITIATOR_DOMAIN);
    hash.update(UTF8.encode(canonical));
    return hash.digest();
  } finally {
    hash.destroy();
  }
}

function computeHeraldResponderDigest(
  params: Required<Q51HeraldSessionParams>,
  initiatorCommitmentHex: string,
  responderNonceHex: string,
  emittedAtMs: number,
  ttlMs: number,
): Uint8Array {
  const canonical = JSON.stringify([
    params.sessionId,
    params.laneId,
    params.fileSizeBytes,
    params.chunkBytes,
    params.adaptiveFec,
    params.squeezingLevel,
    params.blindRelayCoding,
    params.pqVersion,
    initiatorCommitmentHex,
    responderNonceHex,
    emittedAtMs,
    ttlMs,
  ]);
  const hash = sha256.create();
  try {
    hash.update(HERALD_RESPONDER_DOMAIN);
    hash.update(UTF8.encode(canonical));
    return hash.digest();
  } finally {
    hash.destroy();
  }
}

function assertHeraldParamsMatch(
  actual: Required<Q51HeraldSessionParams>,
  expected: Required<Q51HeraldSessionParams>,
): void {
  const mismatches: string[] = [];
  if (actual.sessionId !== expected.sessionId) mismatches.push("sessionId");
  if (actual.laneId !== expected.laneId) mismatches.push("laneId");
  if (actual.fileSizeBytes !== expected.fileSizeBytes) mismatches.push("fileSizeBytes");
  if (actual.chunkBytes !== expected.chunkBytes) mismatches.push("chunkBytes");
  if (actual.adaptiveFec !== expected.adaptiveFec) mismatches.push("adaptiveFec");
  if (actual.squeezingLevel !== expected.squeezingLevel) mismatches.push("squeezingLevel");
  if (actual.blindRelayCoding !== expected.blindRelayCoding) mismatches.push("blindRelayCoding");
  if (actual.pqVersion !== expected.pqVersion) mismatches.push("pqVersion");
  if (mismatches.length > 0) {
    throw new SpectralResilienceError(
      "HERALD_MISMATCH",
      `Q51 herald session parameter mismatch on: ${mismatches.join(", ")}.`,
    );
  }
}

function verifyHeraldWavelengthPrecheck(
  wavelengthNm: number,
  laneId: HubActiveLaneId,
  expectedDigest: Uint8Array,
): number {
  const loBuf = new Uint32Array(1);
  const hiBuf = new Uint32Array(1);
  const status = tryDecodeHubWavelengthForLane(wavelengthNm, laneId, loBuf, hiBuf, 0);
  if (status === -1) {
    throw new SpectralResilienceError(
      "HERALD_INVALID",
      `Q51 herald wavelength failed O(1) structural/Hamming check on lane ${laneId}.`,
    );
  }
  const { dLo, dHi } = extractDigestTop41Parts(expectedDigest);
  if (loBuf[0] !== dLo || hiBuf[0] !== dHi) {
    throw new SpectralResilienceError(
      "HERALD_MISMATCH",
      "Q51 herald wavelength 41-bit prefix does not match commitment digest.",
    );
  }
  return status === 1 ? 1 : 0;
}

/**
 * Step 1 (Initiator -> Responder): Creates a compact Q51 heralded session commit
 * binding the peer's session parameters into an on-grid lane wavelength and
 * SHA-256 commitment before any bulk transfer buffers are allocated (#28).
 */
export function createQ51HeraldCommit(
  params: Q51HeraldSessionParams,
  options?: {
    readonly nonceHex?: string;
    readonly emittedAtMs?: number;
    readonly ttlMs?: number;
  },
): Q51HeraldCommit {
  const normalized = normalizeHeraldSessionParams(params);
  const nonceHex = (options?.nonceHex ?? generateHeraldNonceHex()).toLowerCase();
  if (!HERALD_NONCE_RE.test(nonceHex)) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald nonceHex must be 16..64 lowercase hex characters.");
  }
  const emittedAtMs = validateHeraldTimestamp(options?.emittedAtMs ?? Date.now());
  const ttlMs = validateHeraldTtlMs(options?.ttlMs ?? HERALD_DEFAULT_TTL_MS);

  const digest = computeHeraldInitiatorDigest(normalized, nonceHex, emittedAtMs, ttlMs);
  const commitmentDigestHex = bytesToHexLower(digest);
  const { dLo, dHi } = extractDigestTop41Parts(digest);
  const heraldWavelengthNm = packHubWavelengthFromParts(normalized.laneId, dLo, dHi);

  return Object.freeze({
    profile: HERALD_COMMIT_PROFILE,
    role: "initiator",
    ...normalized,
    nonceHex,
    emittedAtMs,
    ttlMs,
    heraldWavelengthNm,
    commitmentDigestHex,
  });
}

/**
 * Verifies an inbound initiator Q51 herald commitment against local expected
 * session parameters, freshness TTL, O(1) Q51 wavelength structure, and SHA-256 digest.
 * Fails closed on any mismatch, tampering, or expiration.
 */
export function verifyQ51HeraldCommit(
  herald: Q51HeraldCommit,
  localExpected: Q51HeraldSessionParams,
  nowMs: number = Date.now(),
): { readonly valid: true; readonly hammingCorrectedBits: number } {
  if (!herald || typeof herald !== "object" || herald.profile !== HERALD_COMMIT_PROFILE || herald.role !== "initiator") {
    throw new SpectralResilienceError("HERALD_INVALID", "Malformed Q51 initiator herald commitment.");
  }
  const expectedNorm = normalizeHeraldSessionParams(localExpected);
  const actualNorm = normalizeHeraldSessionParams(herald);
  const nonceHex = typeof herald.nonceHex === "string" ? herald.nonceHex.toLowerCase() : "";
  if (!HERALD_NONCE_RE.test(nonceHex)) {
    throw new SpectralResilienceError("HERALD_INVALID", "Invalid Q51 herald initiator nonce.");
  }
  if (typeof herald.commitmentDigestHex !== "string" || !SHA256_HEX_RE.test(herald.commitmentDigestHex)) {
    throw new SpectralResilienceError("HERALD_INVALID", "Invalid Q51 herald commitment digest format.");
  }
  const emittedAtMs = validateHeraldTimestamp(herald.emittedAtMs);
  const ttlMs = validateHeraldTtlMs(herald.ttlMs);
  const now = validateHeraldTimestamp(nowMs);

  if (emittedAtMs > now + HERALD_MAX_FUTURE_SKEW_MS) {
    throw new SpectralResilienceError("HERALD_EXPIRED", "Q51 herald commitment timestamp exceeds future skew bound.");
  }
  if (now > emittedAtMs + ttlMs) {
    throw new SpectralResilienceError("HERALD_EXPIRED", "Q51 herald commitment expired before peer response.");
  }

  // O(1) structural pre-filter + full SHA-256 digest verification
  const digest = computeHeraldInitiatorDigest(actualNorm, nonceHex, emittedAtMs, ttlMs);
  const hammingCorrectedBits = verifyHeraldWavelengthPrecheck(
    herald.heraldWavelengthNm,
    actualNorm.laneId,
    digest,
  );
  const expectedDigestHex = bytesToHexLower(digest);
  if (herald.commitmentDigestHex !== expectedDigestHex) {
    throw new SpectralResilienceError("HERALD_MISMATCH", "Q51 herald commitment digest mismatch.");
  }

  // Parameter agreement check
  assertHeraldParamsMatch(actualNorm, expectedNorm);

  return Object.freeze({ valid: true, hammingCorrectedBits });
}

/**
 * Step 2 (Responder -> Initiator): Verifies the initiator's Q51 herald commit
 * against local session parameters and returns a bound `Q51HeraldAck` committing
 * both peers' parameters and nonces into a joint session digest (#28).
 */
export function respondToQ51HeraldCommit(
  initiatorHerald: Q51HeraldCommit,
  localExpected: Q51HeraldSessionParams,
  options?: {
    readonly responderNonceHex?: string;
    readonly nowMs?: number;
    readonly ttlMs?: number;
  },
): Q51HeraldAck {
  const now = validateHeraldTimestamp(options?.nowMs ?? Date.now());
  verifyQ51HeraldCommit(initiatorHerald, localExpected, now);

  const normalized = normalizeHeraldSessionParams(localExpected);
  const responderNonceHex = (options?.responderNonceHex ?? generateHeraldNonceHex()).toLowerCase();
  if (!HERALD_NONCE_RE.test(responderNonceHex)) {
    throw new SpectralResilienceError("HERALD_INVALID", "Q51 herald responderNonceHex must be 16..64 lowercase hex characters.");
  }
  const ttlMs = validateHeraldTtlMs(options?.ttlMs ?? initiatorHerald.ttlMs);

  const jointDigest = computeHeraldResponderDigest(
    normalized,
    initiatorHerald.commitmentDigestHex,
    responderNonceHex,
    now,
    ttlMs,
  );
  const jointSessionCommitHex = bytesToHexLower(jointDigest);
  const { dLo, dHi } = extractDigestTop41Parts(jointDigest);
  const heraldWavelengthNm = packHubWavelengthFromParts(normalized.laneId, dLo, dHi);

  return Object.freeze({
    profile: HERALD_COMMIT_PROFILE,
    role: "responder",
    ...normalized,
    initiatorCommitmentHex: initiatorHerald.commitmentDigestHex,
    responderNonceHex,
    emittedAtMs: now,
    ttlMs,
    heraldWavelengthNm,
    jointSessionCommitHex,
  });
}

/**
 * Step 3 (Initiator final verification): Verifies the responder's `Q51HeraldAck`
 * against the initiator's original `Q51HeraldCommit` before authorizing bulk
 * buffer allocation or transfer bandwidth (#28). Fails closed on any mismatch.
 */
export function verifyQ51HeraldAck(
  initiatorHerald: Q51HeraldCommit,
  responderAck: Q51HeraldAck,
  nowMs: number = Date.now(),
): Q51HeraldedSessionCommitResult {
  if (!responderAck || typeof responderAck !== "object" || responderAck.profile !== HERALD_COMMIT_PROFILE || responderAck.role !== "responder") {
    throw new SpectralResilienceError("HERALD_INVALID", "Malformed Q51 responder herald acknowledgement.");
  }
  const initNorm = normalizeHeraldSessionParams(initiatorHerald);
  const ackNorm = normalizeHeraldSessionParams(responderAck);
  const now = validateHeraldTimestamp(nowMs);
  const ackEmittedAtMs = validateHeraldTimestamp(responderAck.emittedAtMs);
  const ackTtlMs = validateHeraldTtlMs(responderAck.ttlMs);

  if (now > initiatorHerald.emittedAtMs + initiatorHerald.ttlMs) {
    throw new SpectralResilienceError("HERALD_EXPIRED", "Initiator Q51 herald commitment timed out awaiting responder ack.");
  }
  if (ackEmittedAtMs > now + HERALD_MAX_FUTURE_SKEW_MS) {
    throw new SpectralResilienceError("HERALD_EXPIRED", "Responder Q51 herald ack timestamp exceeds future skew bound.");
  }
  if (now > ackEmittedAtMs + ackTtlMs) {
    throw new SpectralResilienceError("HERALD_EXPIRED", "Responder Q51 herald ack expired before verification.");
  }

  if (responderAck.initiatorCommitmentHex !== initiatorHerald.commitmentDigestHex) {
    throw new SpectralResilienceError(
      "HERALD_MISMATCH",
      "Responder Q51 herald ack does not bind to initiator commitment digest.",
    );
  }
  const responderNonceHex = typeof responderAck.responderNonceHex === "string" ? responderAck.responderNonceHex.toLowerCase() : "";
  if (!HERALD_NONCE_RE.test(responderNonceHex)) {
    throw new SpectralResilienceError("HERALD_INVALID", "Invalid Q51 herald responder nonce.");
  }
  if (typeof responderAck.jointSessionCommitHex !== "string" || !SHA256_HEX_RE.test(responderAck.jointSessionCommitHex)) {
    throw new SpectralResilienceError("HERALD_INVALID", "Invalid Q51 herald joint commitment digest format.");
  }

  assertHeraldParamsMatch(ackNorm, initNorm);

  const expectedJointDigest = computeHeraldResponderDigest(
    ackNorm,
    responderAck.initiatorCommitmentHex,
    responderNonceHex,
    ackEmittedAtMs,
    ackTtlMs,
  );
  const hammingCorrectedBits = verifyHeraldWavelengthPrecheck(
    responderAck.heraldWavelengthNm,
    ackNorm.laneId,
    expectedJointDigest,
  );
  const expectedJointHex = bytesToHexLower(expectedJointDigest);
  if (responderAck.jointSessionCommitHex !== expectedJointHex) {
    throw new SpectralResilienceError("HERALD_MISMATCH", "Responder Q51 herald joint session commitment digest mismatch.");
  }

  return Object.freeze({
    profile: HERALD_COMMIT_PROFILE,
    verified: true,
    sessionId: initNorm.sessionId,
    laneId: initNorm.laneId,
    initiatorCommitmentHex: initiatorHerald.commitmentDigestHex,
    jointSessionCommitHex: responderAck.jointSessionCommitHex,
    heraldWavelengthNm: responderAck.heraldWavelengthNm,
    rttMs: Math.max(0, now - initiatorHerald.emittedAtMs),
    committedAtMs: now,
    hammingCorrectedBits,
  });
}

// ── 7. Blind XOR Relay Network Coding over GF(2^41) (Bridge #31) ─────────
// Pure-TS linear network coding (`A XOR B`, or general `alpha*A XOR beta*B`
// over GF(2^41)) operating strictly on opaque encrypted chunk frames (such as
// serialized `WLS_PQ_ENVELOPE/2` ciphertext frames). Relays never receive keys,
// never decrypt envelopes, and verify frame anchors + Q51 Hamming structure
// before combining. Classical XOR network coding — NOT quantum teleportation.

export const BLIND_RELAY_CODING_PROFILE = "WLS_BLIND_RELAY_XOR/1" as const;
export const BLIND_RELAY_BYTES_PER_SYMBOL = 5;
export const BLIND_RELAY_MAX_OPAQUE_BYTES = 131_072; // 128 KiB (P2P_PQ_MAX_FRAME_BYTES)
export const BLIND_RELAY_MAX_HOPS = 8;
export const BLIND_RELAY_DEFAULT_CACHE_LIMIT = 256;

const BLIND_RELAY_CHUNK_DOMAIN = UTF8.encode("WLS_BLIND_RELAY_XOR/1\0chunk\0");
const BLIND_RELAY_CODED_DOMAIN = UTF8.encode("WLS_BLIND_RELAY_XOR/1\0coded\0");

export interface BlindRelayChunkFrame<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof BLIND_RELAY_CODING_PROFILE;
  readonly sessionId: string;
  readonly laneId: L;
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly opaqueByteLength: number;
  readonly symbolCount: number;
  /** On-grid Lane `L` wavelengths packing opaque encrypted bytes (5 bytes per 41-bit GF(2^41) symbol). */
  readonly wavelengths: Float64Array;
  /** SHA-256 anchor over canonical metadata + exact 51-bit wavelength words. */
  readonly frameAnchorHex: string;
}

export interface BlindRelayConstituentMeta {
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly opaqueByteLength: number;
  readonly symbolCount: number;
  readonly frameAnchorHex: string;
  /** Non-zero GF(2^41) scalar coefficient in lowercase hex ("1" for pure XOR). */
  readonly coefficientHex: string;
}

export interface BlindRelayCodedFrame<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof BLIND_RELAY_CODING_PROFILE;
  readonly sessionId: string;
  readonly laneId: L;
  readonly constituentA: BlindRelayConstituentMeta;
  readonly constituentB: BlindRelayConstituentMeta;
  readonly symbolCount: number;
  /** Combined GF(2^41) wavelengths: `coeffA * A XOR coeffB * B` packed on Lane `L`. */
  readonly codedWavelengths: Float64Array;
  /** SHA-256 anchor over canonical constituent metadata, hopCount, and coded wavelengths. */
  readonly codedAnchorHex: string;
  /** Relay hop count (1 at first combining relay; increments on multi-hop forward). */
  readonly hopCount: number;
}

export interface BlindRelayRecoveryResult<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile: typeof BLIND_RELAY_CODING_PROFILE;
  readonly recoveredFrame: BlindRelayChunkFrame<L>;
  readonly opaqueBytes: Uint8Array;
  readonly recoveredChunkId: string;
  readonly recoveredChunkIndex: number;
  readonly hopCount: number;
  readonly hammingCorrectedBits: number;
}

function validateBlindRelayIds(sessionId: string, chunkId: string, chunkIndex: number): void {
  if (typeof sessionId !== "string" || sessionId.trim().length === 0 || sessionId.length > 128) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Blind relay sessionId must be 1..128 characters.");
  }
  if (typeof chunkId !== "string" || chunkId.trim().length === 0 || chunkId.length > 128) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Blind relay chunkId must be 1..128 characters.");
  }
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 0xffffffff) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Blind relay chunkIndex must be a uint32 integer.");
  }
}

function validateGf41Coeff(coeff: bigint, label: string): bigint {
  if (typeof coeff !== "bigint" || coeff < 1n || coeff > GF_MASK) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      `Blind relay GF(2^41) coefficient ${label} must be in 1..2^41-1.`,
    );
  }
  return coeff;
}

function parseGf41CoeffHex(hex: string, label: string): bigint {
  if (typeof hex !== "string" || !/^[0-9a-f]{1,11}$/.test(hex)) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", `Invalid GF(2^41) coefficient hex for ${label}.`);
  }
  return validateGf41Coeff(BigInt(`0x${hex}`), label);
}

function computeBlindRelayChunkAnchor(
  sessionId: string,
  laneId: HubActiveLaneId,
  chunkId: string,
  chunkIndex: number,
  opaqueByteLength: number,
  wavelengths: Float64Array,
): string {
  const hash = sha256.create();
  try {
    hash.update(BLIND_RELAY_CHUNK_DOMAIN);
    hash.update(
      UTF8.encode(JSON.stringify([sessionId, laneId, chunkId, chunkIndex, opaqueByteLength, wavelengths.length])),
    );
    const wordBuf = new Uint8Array(8);
    const dv = new DataView(wordBuf.buffer);
    for (let i = 0; i < wavelengths.length; i++) {
      const bits51 = unpackWavelengthTo51Bits(wavelengths[i]);
      dv.setBigUint64(0, bits51, true);
      hash.update(wordBuf);
    }
    return bytesToHexLower(hash.digest());
  } finally {
    hash.destroy();
  }
}

function computeBlindRelayCodedAnchor(
  sessionId: string,
  laneId: HubActiveLaneId,
  constituentA: BlindRelayConstituentMeta,
  constituentB: BlindRelayConstituentMeta,
  hopCount: number,
  codedWavelengths: Float64Array,
): string {
  const hash = sha256.create();
  try {
    hash.update(BLIND_RELAY_CODED_DOMAIN);
    hash.update(
      UTF8.encode(
        JSON.stringify([
          sessionId,
          laneId,
          constituentA,
          constituentB,
          hopCount,
          codedWavelengths.length,
        ]),
      ),
    );
    const wordBuf = new Uint8Array(8);
    const dv = new DataView(wordBuf.buffer);
    for (let i = 0; i < codedWavelengths.length; i++) {
      const bits51 = unpackWavelengthTo51Bits(codedWavelengths[i]);
      dv.setBigUint64(0, bits51, true);
      hash.update(wordBuf);
    }
    return bytesToHexLower(hash.digest());
  } finally {
    hash.destroy();
  }
}

function decodeBlindRelayWavelengths(
  wavelengths: Float64Array,
  laneId: HubActiveLaneId,
  expectedLength: number,
): {
  readonly lo: Uint32Array;
  readonly hi: Uint32Array;
  readonly canonicalWavelengths: Float64Array;
  readonly hammingCorrectedBits: number;
} {
  if (!(wavelengths instanceof Float64Array) || wavelengths.length !== expectedLength) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      `Expected Float64Array of ${expectedLength} wavelengths, received ${wavelengths?.length ?? 0}.`,
    );
  }
  const lo = new Uint32Array(expectedLength);
  const hi = new Uint32Array(expectedLength);
  const canonicalWavelengths = new Float64Array(expectedLength);
  let hammingCorrectedBits = 0;
  for (let i = 0; i < expectedLength; i++) {
    const status = tryDecodeHubWavelengthForLane(wavelengths[i], laneId, lo, hi, i);
    if (status === -1) {
      throw new SpectralResilienceError(
        "RELAY_CODING_INVALID",
        `Blind relay wavelength at symbol ${i} failed O(1) Q51 lane/Hamming validation.`,
      );
    }
    if (status === 1) hammingCorrectedBits += 1;
    canonicalWavelengths[i] = packHubWavelengthFromParts(laneId, lo[i], hi[i]);
  }
  return { lo, hi, canonicalWavelengths, hammingCorrectedBits };
}

function verifyBlindRelayChunkFrame<L extends HubActiveLaneId>(
  frame: BlindRelayChunkFrame<L>,
): {
  readonly lo: Uint32Array;
  readonly hi: Uint32Array;
  readonly canonicalWavelengths: Float64Array;
  readonly hammingCorrectedBits: number;
} {
  if (!frame || typeof frame !== "object" || frame.profile !== BLIND_RELAY_CODING_PROFILE) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Malformed blind relay chunk frame.");
  }
  if (!isActiveHubLaneId(frame.laneId)) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Blind relay lane ${String(frame.laneId)} is reserved.`);
  }
  validateBlindRelayIds(frame.sessionId, frame.chunkId, frame.chunkIndex);
  if (
    !Number.isSafeInteger(frame.opaqueByteLength) ||
    frame.opaqueByteLength < 1 ||
    frame.opaqueByteLength > BLIND_RELAY_MAX_OPAQUE_BYTES
  ) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      `Blind relay opaqueByteLength must be 1..${BLIND_RELAY_MAX_OPAQUE_BYTES}.`,
    );
  }
  const expectedSymbols = Math.ceil(frame.opaqueByteLength / BLIND_RELAY_BYTES_PER_SYMBOL);
  if (frame.symbolCount !== expectedSymbols) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Blind relay symbolCount does not match opaqueByteLength.");
  }
  if (typeof frame.frameAnchorHex !== "string" || !SHA256_HEX_RE.test(frame.frameAnchorHex)) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Invalid blind relay frameAnchorHex.");
  }

  const decoded = decodeBlindRelayWavelengths(frame.wavelengths, frame.laneId, expectedSymbols);
  const actualAnchor = computeBlindRelayChunkAnchor(
    frame.sessionId,
    frame.laneId,
    frame.chunkId,
    frame.chunkIndex,
    frame.opaqueByteLength,
    decoded.canonicalWavelengths,
  );
  if (actualAnchor !== frame.frameAnchorHex) {
    throw new SpectralResilienceError(
      "RELAY_CODING_MISMATCH",
      `Blind relay chunk ${frame.chunkId} failed SHA-256 frame anchor verification.`,
    );
  }
  return decoded;
}

/**
 * Packs an opaque encrypted chunk frame (for example, serialized
 * `WLS_PQ_ENVELOPE/2` ciphertext bytes) into verified on-grid `GF(2^41)`
 * wavelengths on Lane `L` for blind relay XOR network coding (#31).
 */
export function packBlindRelayChunkFrame<L extends HubActiveLaneId>(params: {
  readonly sessionId: string;
  readonly laneId: L;
  readonly chunkId: string;
  readonly chunkIndex: number;
  readonly opaqueBytes: Uint8Array;
}): BlindRelayChunkFrame<L> {
  if (!isActiveHubLaneId(params.laneId)) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Blind relay lane ${String(params.laneId)} is reserved.`);
  }
  validateBlindRelayIds(params.sessionId, params.chunkId, params.chunkIndex);
  if (!(params.opaqueBytes instanceof Uint8Array)) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "opaqueBytes must be a Uint8Array.");
  }
  const byteLen = params.opaqueBytes.byteLength;
  if (byteLen < 1 || byteLen > BLIND_RELAY_MAX_OPAQUE_BYTES) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      `opaqueBytes length (${byteLen}) must be in 1..${BLIND_RELAY_MAX_OPAQUE_BYTES}.`,
    );
  }

  const symbolCount = Math.ceil(byteLen / BLIND_RELAY_BYTES_PER_SYMBOL);
  const wavelengths = new Float64Array(symbolCount);
  for (let sym = 0; sym < symbolCount; sym++) {
    const off = sym * BLIND_RELAY_BYTES_PER_SYMBOL;
    const b0 = params.opaqueBytes[off] ?? 0;
    const b1 = params.opaqueBytes[off + 1] ?? 0;
    const b2 = params.opaqueBytes[off + 2] ?? 0;
    const b3 = params.opaqueBytes[off + 3] ?? 0;
    const b4 = params.opaqueBytes[off + 4] ?? 0;
    const dLo = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
    const dHi = b4 & 0xff;
    wavelengths[sym] = packHubWavelengthFromParts(params.laneId, dLo, dHi);
  }

  const frameAnchorHex = computeBlindRelayChunkAnchor(
    params.sessionId,
    params.laneId,
    params.chunkId,
    params.chunkIndex,
    byteLen,
    wavelengths,
  );

  return Object.freeze({
    profile: BLIND_RELAY_CODING_PROFILE,
    sessionId: params.sessionId,
    laneId: params.laneId,
    chunkId: params.chunkId,
    chunkIndex: params.chunkIndex,
    opaqueByteLength: byteLen,
    symbolCount,
    wavelengths,
    frameAnchorHex,
  });
}

/**
 * Verifies and unpacks an opaque encrypted chunk frame from a `BlindRelayChunkFrame`.
 */
export function unpackBlindRelayChunkFrame<L extends HubActiveLaneId>(
  frame: BlindRelayChunkFrame<L>,
): { readonly opaqueBytes: Uint8Array; readonly hammingCorrectedBits: number } {
  const { lo, hi, hammingCorrectedBits } = verifyBlindRelayChunkFrame(frame);
  const byteLen = frame.opaqueByteLength;
  const out = new Uint8Array(byteLen);
  for (let sym = 0; sym < frame.symbolCount; sym++) {
    const off = sym * BLIND_RELAY_BYTES_PER_SYMBOL;
    const dLo = lo[sym];
    const dHi = hi[sym];
    if (off < byteLen) out[off] = dLo & 0xff;
    if (off + 1 < byteLen) out[off + 1] = (dLo >>> 8) & 0xff;
    if (off + 2 < byteLen) out[off + 2] = (dLo >>> 16) & 0xff;
    if (off + 3 < byteLen) out[off + 3] = (dLo >>> 24) & 0xff;
    if (off + 4 < byteLen) out[off + 4] = dHi & 0xff;
  }
  return Object.freeze({ opaqueBytes: out, hammingCorrectedBits });
}

/**
 * Blindly combines two verified encrypted chunk frames `A` and `B` over `GF(2^41)`
 * (`coeffA * A XOR coeffB * B`, defaulting to pure `A XOR B` with `coeffA = coeffB = 1n`)
 * without ever accessing plaintext or decryption keys (#31).
 */
export function combineBlindRelayChunks<L extends HubActiveLaneId>(
  frameA: BlindRelayChunkFrame<L>,
  frameB: BlindRelayChunkFrame<L>,
  options?: {
    readonly coeffA?: bigint;
    readonly coeffB?: bigint;
    readonly hopCount?: number;
  },
): BlindRelayCodedFrame<L> {
  const decA = verifyBlindRelayChunkFrame(frameA);
  const decB = verifyBlindRelayChunkFrame(frameB);

  if (frameA.sessionId !== frameB.sessionId) {
    throw new SpectralResilienceError(
      "RELAY_CODING_MISMATCH",
      "Cannot combine blind relay frames from different sessions.",
    );
  }
  if (frameA.laneId !== frameB.laneId) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      "Cannot combine blind relay frames from different lanes.",
    );
  }
  if (frameA.chunkId === frameB.chunkId) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      "Cannot combine a blind relay chunk with itself (would self-cancel under XOR).",
    );
  }

  const coeffA = validateGf41Coeff(options?.coeffA ?? 1n, "coeffA");
  const coeffB = validateGf41Coeff(options?.coeffB ?? 1n, "coeffB");
  const hopCount = options?.hopCount ?? 1;
  if (!Number.isSafeInteger(hopCount) || hopCount < 1 || hopCount > BLIND_RELAY_MAX_HOPS) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      `Blind relay hopCount must be an integer in 1..${BLIND_RELAY_MAX_HOPS}.`,
    );
  }

  const symbolCount = Math.max(frameA.symbolCount, frameB.symbolCount);
  const codedWavelengths = new Float64Array(symbolCount);
  const cANum = Number(coeffA);
  const cALo = cANum >>> 0;
  const cAHi = Math.floor(cANum / TWO_POW_32);
  const cBNum = Number(coeffB);
  const cBLo = cBNum >>> 0;
  const cBHi = Math.floor(cBNum / TWO_POW_32);

  for (let i = 0; i < symbolCount; i++) {
    let aLo = i < frameA.symbolCount ? decA.lo[i] : 0;
    let aHi = i < frameA.symbolCount ? decA.hi[i] : 0;
    if (coeffA !== 1n && (aLo | aHi) !== 0) {
      gfMulParts(aLo, aHi, cALo, cAHi);
      aLo = GF_MUL_OUT[0];
      aHi = GF_MUL_OUT[1];
    }

    let bLo = i < frameB.symbolCount ? decB.lo[i] : 0;
    let bHi = i < frameB.symbolCount ? decB.hi[i] : 0;
    if (coeffB !== 1n && (bLo | bHi) !== 0) {
      gfMulParts(bLo, bHi, cBLo, cBHi);
      bLo = GF_MUL_OUT[0];
      bHi = GF_MUL_OUT[1];
    }

    const rLo = (aLo ^ bLo) >>> 0;
    const rHi = (aHi ^ bHi) & 0x1ff;
    codedWavelengths[i] = packHubWavelengthFromParts(frameA.laneId, rLo, rHi);
  }

  const constituentA: BlindRelayConstituentMeta = Object.freeze({
    chunkId: frameA.chunkId,
    chunkIndex: frameA.chunkIndex,
    opaqueByteLength: frameA.opaqueByteLength,
    symbolCount: frameA.symbolCount,
    frameAnchorHex: frameA.frameAnchorHex,
    coefficientHex: coeffA.toString(16),
  });
  const constituentB: BlindRelayConstituentMeta = Object.freeze({
    chunkId: frameB.chunkId,
    chunkIndex: frameB.chunkIndex,
    opaqueByteLength: frameB.opaqueByteLength,
    symbolCount: frameB.symbolCount,
    frameAnchorHex: frameB.frameAnchorHex,
    coefficientHex: coeffB.toString(16),
  });

  const codedAnchorHex = computeBlindRelayCodedAnchor(
    frameA.sessionId,
    frameA.laneId,
    constituentA,
    constituentB,
    hopCount,
    codedWavelengths,
  );

  return Object.freeze({
    profile: BLIND_RELAY_CODING_PROFILE,
    sessionId: frameA.sessionId,
    laneId: frameA.laneId,
    constituentA,
    constituentB,
    symbolCount,
    codedWavelengths,
    codedAnchorHex,
    hopCount,
  });
}

function verifyBlindRelayCodedFrame<L extends HubActiveLaneId>(
  codedFrame: BlindRelayCodedFrame<L>,
): {
  readonly lo: Uint32Array;
  readonly hi: Uint32Array;
  readonly canonicalWavelengths: Float64Array;
  readonly hammingCorrectedBits: number;
  readonly coeffA: bigint;
  readonly coeffB: bigint;
} {
  if (!codedFrame || typeof codedFrame !== "object" || codedFrame.profile !== BLIND_RELAY_CODING_PROFILE) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Malformed blind relay coded frame.");
  }
  if (!isActiveHubLaneId(codedFrame.laneId)) {
    throw new SpectralResilienceError("LANE_MISMATCH", `Blind relay lane ${String(codedFrame.laneId)} is reserved.`);
  }
  if (
    !Number.isSafeInteger(codedFrame.hopCount) ||
    codedFrame.hopCount < 1 ||
    codedFrame.hopCount > BLIND_RELAY_MAX_HOPS
  ) {
    throw new SpectralResilienceError(
      "RELAY_CODING_INVALID",
      `Blind relay hopCount (${String(codedFrame.hopCount)}) exceeds limit ${BLIND_RELAY_MAX_HOPS}.`,
    );
  }
  const cA = codedFrame.constituentA;
  const cB = codedFrame.constituentB;
  if (!cA || !cB || cA.chunkId === cB.chunkId) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Invalid blind relay constituent metadata.");
  }
  validateBlindRelayIds(codedFrame.sessionId, cA.chunkId, cA.chunkIndex);
  validateBlindRelayIds(codedFrame.sessionId, cB.chunkId, cB.chunkIndex);
  const coeffA = parseGf41CoeffHex(cA.coefficientHex, "constituentA");
  const coeffB = parseGf41CoeffHex(cB.coefficientHex, "constituentB");

  const expectedSymA = Math.ceil(cA.opaqueByteLength / BLIND_RELAY_BYTES_PER_SYMBOL);
  const expectedSymB = Math.ceil(cB.opaqueByteLength / BLIND_RELAY_BYTES_PER_SYMBOL);
  if (
    cA.symbolCount !== expectedSymA ||
    cB.symbolCount !== expectedSymB ||
    codedFrame.symbolCount !== Math.max(expectedSymA, expectedSymB)
  ) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Blind relay coded frame symbol counts are inconsistent.");
  }
  if (typeof codedFrame.codedAnchorHex !== "string" || !SHA256_HEX_RE.test(codedFrame.codedAnchorHex)) {
    throw new SpectralResilienceError("RELAY_CODING_INVALID", "Invalid blind relay codedAnchorHex.");
  }

  const decoded = decodeBlindRelayWavelengths(
    codedFrame.codedWavelengths,
    codedFrame.laneId,
    codedFrame.symbolCount,
  );
  const expectedAnchor = computeBlindRelayCodedAnchor(
    codedFrame.sessionId,
    codedFrame.laneId,
    cA,
    cB,
    codedFrame.hopCount,
    decoded.canonicalWavelengths,
  );
  if (expectedAnchor !== codedFrame.codedAnchorHex) {
    throw new SpectralResilienceError(
      "RELAY_CODING_MISMATCH",
      "Blind relay coded frame failed SHA-256 anchor verification.",
    );
  }
  return { ...decoded, coeffA, coeffB };
}

/**
 * Peer-side recovery from a blind relay coded frame (`coeffA * A XOR coeffB * B`)
 * using one locally held verified encrypted chunk frame (`A` or `B`).
 * Recovers the missing opaque encrypted chunk bytes over `GF(2^41)` and verifies
 * its exact SHA-256 `frameAnchorHex` before returning (fail-closed on mismatch).
 */
export function recoverBlindRelayPeerChunk<L extends HubActiveLaneId>(
  codedFrame: BlindRelayCodedFrame<L>,
  knownFrame: BlindRelayChunkFrame<L>,
): BlindRelayRecoveryResult<L> {
  const coded = verifyBlindRelayCodedFrame(codedFrame);
  const known = verifyBlindRelayChunkFrame(knownFrame);

  if (codedFrame.sessionId !== knownFrame.sessionId) {
    throw new SpectralResilienceError(
      "RELAY_CODING_MISMATCH",
      "Known chunk frame sessionId does not match coded relay frame.",
    );
  }
  if (codedFrame.laneId !== knownFrame.laneId) {
    throw new SpectralResilienceError(
      "LANE_MISMATCH",
      "Known chunk frame laneId does not match coded relay frame.",
    );
  }

  const matchesA =
    knownFrame.chunkId === codedFrame.constituentA.chunkId &&
    knownFrame.chunkIndex === codedFrame.constituentA.chunkIndex &&
    knownFrame.opaqueByteLength === codedFrame.constituentA.opaqueByteLength &&
    knownFrame.frameAnchorHex === codedFrame.constituentA.frameAnchorHex;

  const matchesB =
    knownFrame.chunkId === codedFrame.constituentB.chunkId &&
    knownFrame.chunkIndex === codedFrame.constituentB.chunkIndex &&
    knownFrame.opaqueByteLength === codedFrame.constituentB.opaqueByteLength &&
    knownFrame.frameAnchorHex === codedFrame.constituentB.frameAnchorHex;

  if (!matchesA && !matchesB) {
    throw new SpectralResilienceError(
      "RELAY_CODING_MISMATCH",
      "Known chunk frame does not match either constituent of the blind relay coded frame.",
    );
  }

  const knownCoeff = matchesA ? coded.coeffA : coded.coeffB;
  const missingCoeff = matchesA ? coded.coeffB : coded.coeffA;
  const missingMeta = matchesA ? codedFrame.constituentB : codedFrame.constituentA;

  const invMissing = missingCoeff === 1n ? 1n : gfInv(missingCoeff);
  const kNum = Number(knownCoeff);
  const kLo = kNum >>> 0;
  const kHi = Math.floor(kNum / TWO_POW_32);
  const invNum = Number(invMissing);
  const invLo = invNum >>> 0;
  const invHi = Math.floor(invNum / TWO_POW_32);

  const missingBytes = new Uint8Array(missingMeta.opaqueByteLength);
  for (let i = 0; i < missingMeta.symbolCount; i++) {
    let knownSymLo = i < knownFrame.symbolCount ? known.lo[i] : 0;
    let knownSymHi = i < knownFrame.symbolCount ? known.hi[i] : 0;
    if (knownCoeff !== 1n && (knownSymLo | knownSymHi) !== 0) {
      gfMulParts(knownSymLo, knownSymHi, kLo, kHi);
      knownSymLo = GF_MUL_OUT[0];
      knownSymHi = GF_MUL_OUT[1];
    }

    let recLo = (coded.lo[i] ^ knownSymLo) >>> 0;
    let recHi = (coded.hi[i] ^ knownSymHi) & 0x1ff;
    if (invMissing !== 1n && (recLo | recHi) !== 0) {
      gfMulParts(recLo, recHi, invLo, invHi);
      recLo = GF_MUL_OUT[0];
      recHi = GF_MUL_OUT[1];
    }

    const off = i * BLIND_RELAY_BYTES_PER_SYMBOL;
    if (off < missingMeta.opaqueByteLength) missingBytes[off] = recLo & 0xff;
    if (off + 1 < missingMeta.opaqueByteLength) missingBytes[off + 1] = (recLo >>> 8) & 0xff;
    if (off + 2 < missingMeta.opaqueByteLength) missingBytes[off + 2] = (recLo >>> 16) & 0xff;
    if (off + 3 < missingMeta.opaqueByteLength) missingBytes[off + 3] = (recLo >>> 24) & 0xff;
    if (off + 4 < missingMeta.opaqueByteLength) missingBytes[off + 4] = recHi & 0xff;
  }

  const recoveredFrame = packBlindRelayChunkFrame({
    sessionId: codedFrame.sessionId,
    laneId: codedFrame.laneId,
    chunkId: missingMeta.chunkId,
    chunkIndex: missingMeta.chunkIndex,
    opaqueBytes: missingBytes,
  });

  if (recoveredFrame.frameAnchorHex !== missingMeta.frameAnchorHex) {
    throw new SpectralResilienceError(
      "RELAY_CODING_MISMATCH",
      `Recovered chunk ${missingMeta.chunkId} failed SHA-256 frame anchor verification; failing closed.`,
    );
  }

  return Object.freeze({
    profile: BLIND_RELAY_CODING_PROFILE,
    recoveredFrame,
    opaqueBytes: missingBytes,
    recoveredChunkId: missingMeta.chunkId,
    recoveredChunkIndex: missingMeta.chunkIndex,
    hopCount: codedFrame.hopCount,
    hammingCorrectedBits: coded.hammingCorrectedBits + known.hammingCorrectedBits,
  });
}

export interface BlindXorRelayNodeOptions {
  readonly maxBufferedFrames?: number;
  readonly maxHops?: number;
}

export interface BlindXorRelayNodeStats {
  readonly profile: typeof BLIND_RELAY_CODING_PROFILE;
  readonly ingestedFrames: number;
  readonly combinedFrames: number;
  readonly forwardedFrames: number;
  readonly rejectedFrames: number;
  readonly activeBufferedFrames: number;
}

/**
 * Bounded, strictly blind relay node performing `A XOR B` (or general `GF(2^41)`)
 * linear network coding over verified opaque encrypted chunk frames (#31).
 *
 * Security boundary: holds zero encryption keys, zero KEM secrets, and never
 * parses or decrypts `WLS_PQ_ENVELOPE/1` or `/2` envelopes.
 */
export class BlindXorRelayNode<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly profile = BLIND_RELAY_CODING_PROFILE;
  readonly maxBufferedFrames: number;
  readonly maxHops: number;
  private readonly buffer = new Map<string, BlindRelayChunkFrame<L>>();
  private ingestedFrames = 0;
  private combinedFrames = 0;
  private forwardedFrames = 0;
  private rejectedFrames = 0;

  constructor(options?: BlindXorRelayNodeOptions) {
    const maxBuf = options?.maxBufferedFrames ?? BLIND_RELAY_DEFAULT_CACHE_LIMIT;
    if (!Number.isSafeInteger(maxBuf) || maxBuf < 2 || maxBuf > 4096) {
      throw new SpectralResilienceError("RELAY_CODING_INVALID", "maxBufferedFrames must be an integer in 2..4096.");
    }
    const maxHops = options?.maxHops ?? BLIND_RELAY_MAX_HOPS;
    if (!Number.isSafeInteger(maxHops) || maxHops < 1 || maxHops > BLIND_RELAY_MAX_HOPS) {
      throw new SpectralResilienceError("RELAY_CODING_INVALID", `maxHops must be an integer in 1..${BLIND_RELAY_MAX_HOPS}.`);
    }
    this.maxBufferedFrames = maxBuf;
    this.maxHops = maxHops;
  }

  private keyFor(sessionId: string, chunkId: string): string {
    return `${sessionId}\0${chunkId}`;
  }

  /** Verifies and buffers an opaque encrypted chunk frame without inspecting plaintext. */
  ingestChunk(frame: BlindRelayChunkFrame<L>): void {
    try {
      verifyBlindRelayChunkFrame(frame);
    } catch (err) {
      this.rejectedFrames += 1;
      throw err;
    }
    const key = this.keyFor(frame.sessionId, frame.chunkId);
    if (!this.buffer.has(key) && this.buffer.size >= this.maxBufferedFrames) {
      const oldestKey = this.buffer.keys().next().value;
      if (oldestKey !== undefined) this.buffer.delete(oldestKey);
    }
    this.buffer.set(key, frame);
    this.ingestedFrames += 1;
  }

  /** Combines two buffered verified opaque chunks via blind GF(2^41) linear coding. */
  combineBufferedPair(
    sessionId: string,
    chunkIdA: string,
    chunkIdB: string,
    options?: { readonly coeffA?: bigint; readonly coeffB?: bigint },
  ): BlindRelayCodedFrame<L> {
    const frameA = this.buffer.get(this.keyFor(sessionId, chunkIdA));
    const frameB = this.buffer.get(this.keyFor(sessionId, chunkIdB));
    if (!frameA || !frameB) {
      this.rejectedFrames += 1;
      throw new SpectralResilienceError(
        "RELAY_CODING_INVALID",
        `Both chunks (${chunkIdA}, ${chunkIdB}) must be ingested before blind relay combination.`,
      );
    }
    try {
      const coded = combineBlindRelayChunks(frameA, frameB, {
        coeffA: options?.coeffA,
        coeffB: options?.coeffB,
        hopCount: 1,
      });
      this.combinedFrames += 1;
      return coded;
    } catch (err) {
      this.rejectedFrames += 1;
      throw err;
    }
  }

  /** Verifies and forwards an already-coded frame across an additional relay hop (multi-hop). */
  forwardCodedFrame(codedFrame: BlindRelayCodedFrame<L>): BlindRelayCodedFrame<L> {
    let verified: ReturnType<typeof verifyBlindRelayCodedFrame>;
    try {
      verified = verifyBlindRelayCodedFrame(codedFrame);
    } catch (err) {
      this.rejectedFrames += 1;
      throw err;
    }
    const nextHop = codedFrame.hopCount + 1;
    if (nextHop > this.maxHops) {
      this.rejectedFrames += 1;
      throw new SpectralResilienceError(
        "RELAY_CODING_INVALID",
        `Blind relay hop limit (${this.maxHops}) exceeded.`,
      );
    }
    const nextAnchor = computeBlindRelayCodedAnchor(
      codedFrame.sessionId,
      codedFrame.laneId,
      codedFrame.constituentA,
      codedFrame.constituentB,
      nextHop,
      verified.canonicalWavelengths,
    );
    this.forwardedFrames += 1;
    return Object.freeze({
      ...codedFrame,
      codedWavelengths: verified.canonicalWavelengths,
      hopCount: nextHop,
      codedAnchorHex: nextAnchor,
    });
  }

  evictSession(sessionId: string): number {
    const prefix = `${sessionId}\0`;
    let removed = 0;
    for (const key of [...this.buffer.keys()]) {
      if (key.startsWith(prefix)) {
        this.buffer.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  getStats(): BlindXorRelayNodeStats {
    return Object.freeze({
      profile: BLIND_RELAY_CODING_PROFILE,
      ingestedFrames: this.ingestedFrames,
      combinedFrames: this.combinedFrames,
      forwardedFrames: this.forwardedFrames,
      rejectedFrames: this.rejectedFrames,
      activeBufferedFrames: this.buffer.size,
    });
  }
}
