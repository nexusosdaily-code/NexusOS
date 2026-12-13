// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).
/**
 * WavelengthScript Spectral-Gap Profile, version 1 (`WLS_SPECTRAL_GAP/1`).
 *
 * Opt-in software representation that uses the 44 exact IEEE-754 binary64 bits
 * available inside each of the 128 CE128 wavelength gaps (3.125 nm wide across
 * 380–780 nm), yielding 128 × 2^44 = 2^51 = 2,251,799,813,685,248 exact states
 * with zero floating-point rounding overlap.
 *
 * Security and compatibility boundaries:
 * - This is a software encoding and keyed spectral carrier, NOT an encryption
 *   cipher. Real confidentiality, authenticity and integrity remain 100% owned
 *   by X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65 and SHA-256.
 * - Never substitute this profile for existing CE128 account addresses, saved
 *   ledger anchors, saved proofs, or frozen WLS_PQ_ENVELOPE/1 and /2 formats.
 * - Not a claim about physical optical channel spacing or hardware capacity.
 */
import { CE_ENTRIES, CE_STEP_NM, CE_TABLE, NM_MAX, NM_MIN } from "./wnsp-model";
async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string | Uint8Array,
  lengthBytes: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(lengthBytes) || lengthBytes < 1 || lengthBytes > 255 * 32) {
    throw new RangeError("HKDF output length must be between 1 and 8160 bytes.");
  }
  const asBuf = (b: Uint8Array): ArrayBuffer =>
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const baseKey = await crypto.subtle.importKey("raw", asBuf(ikm), "HKDF", false, ["deriveBits"]);
  const infoBytes = typeof info === "string" ? new TextEncoder().encode(info) : info;
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: asBuf(salt), info: asBuf(infoBytes) },
    baseKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

export const SPECTRAL_GAP_PROFILE = "WLS_SPECTRAL_GAP/1" as const;
export const SPECTRAL_GAP_BINS = CE_ENTRIES; // 128 (7 bits)
export const SPECTRAL_GAP_BITS = 44;
export const SPECTRAL_GAP_TOTAL_BITS = 51; // 7 + 44
export const SPECTRAL_GAP_SUB_STATES = 1n << 44n; // 17,592,186,044,416
export const SPECTRAL_GAP_TOTAL_STATES = BigInt(SPECTRAL_GAP_BINS) * SPECTRAL_GAP_SUB_STATES; // 2,251,799,813,685,248
export const SPECTRAL_GAP_MAX_GAP_VALUE = SPECTRAL_GAP_SUB_STATES - 1n;
export const SPECTRAL_GAP_MAX_51BIT_VALUE = SPECTRAL_GAP_TOTAL_STATES - 1n;

/**
 * Exact binary64 sub-step inside every 3.125 nm gap: 2^-43 nm.
 * At the tightest end of [380, 780) (512 <= nm < 780), one ULP is 2^-43 nm,
 * and (2^44 - 1) * 2^-43 = 2 - 2^-43 < 3.125 nm, so every (bin, gapValue) pair
 * lands strictly inside [CE_TABLE[bin], CE_TABLE[bin] + 2) with zero rounding.
 */
export const SPECTRAL_GAP_SUB_STEP_NM = 2 ** -43;
const SUB_STEP_INV = 2 ** 43;

export const SPECTRAL_GAP_UNICODE_BITS = 21;
export const SPECTRAL_GAP_LANE_BITS = 4;
export const SPECTRAL_GAP_SEQ_BITS = 19; // 21 + 4 + 19 = 44 bits
export const SPECTRAL_GAP_MAX_LANE_ID = (1 << SPECTRAL_GAP_LANE_BITS) - 1; // 15
export const SPECTRAL_GAP_MAX_SEQ_TAG = (1 << SPECTRAL_GAP_SEQ_BITS) - 1; // 524,287
export const SPECTRAL_GAP_MAX_BYTES = 65_536;
export const SPECTRAL_GAP_CARRIER_KEY_BYTES = 32;

const UNICODE_MASK = (1n << 21n) - 1n;
const LANE_MASK = (1n << 4n) - 1n;
const SEQ_MASK = (1n << 19n) - 1n;
const GAP_MASK = SPECTRAL_GAP_MAX_GAP_VALUE;
const CARRIER_SALT = new TextEncoder().encode("NEXUS-WLS-SPECTRAL-GAP/1 carrier-salt");
const CARRIER_MASK_BLOCK_BYTES = 4096;

export class SpectralGapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpectralGapError";
  }
}

export interface UnpackedSpectralGap {
  bin: number;
  gapValue: bigint;
  baseNm: number;
}

export interface UnicodeSpectralGapEntry {
  codePoint: number;
  laneId: number;
  sequenceTag: number;
  bin: number;
  nm: number;
}

export interface UnicodeSpectralGapResult {
  profile: typeof SPECTRAL_GAP_PROFILE;
  text: string;
  entries: UnicodeSpectralGapEntry[];
}

export interface SpectralCarrierPayload {
  profile: typeof SPECTRAL_GAP_PROFILE;
  byteLength: number;
  keyed: boolean;
  wavelengths: number[];
}

/**
 * Packs a 7-bit CE128 bin (0–127) and a 44-bit unsigned integer into one exact
 * 64-bit wavelength in [380, 780).
 */
export function packSpectralGap(bin: number, gapValue: bigint): number {
  if (!Number.isInteger(bin) || bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralGapError(`Spectral gap bin must be an integer 0–${SPECTRAL_GAP_BINS - 1}.`);
  }
  if (typeof gapValue !== "bigint" || gapValue < 0n || gapValue > SPECTRAL_GAP_MAX_GAP_VALUE) {
    throw new SpectralGapError("Spectral gap value must be a 44-bit unsigned bigint.");
  }
  return CE_TABLE[bin] + Number(gapValue) * SPECTRAL_GAP_SUB_STEP_NM;
}

/**
 * Unpacks an exact spectral-gap wavelength into its 7-bit CE128 bin and 44-bit
 * gap value. Fails closed on out-of-range, non-finite, or off-grid numbers.
 */
export function unpackSpectralGap(nm: number): UnpackedSpectralGap {
  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    throw new SpectralGapError("Wavelength must be a finite number in [380, 780) nm.");
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralGapError("Wavelength falls outside the 128 CE bins.");
  }
  const baseNm = CE_TABLE[bin];
  const diff = nm - baseNm;
  const scaled = diff * SUB_STEP_INV;
  if (!Number.isFinite(scaled) || !Number.isInteger(scaled) || scaled < 0 || scaled >= Number(SPECTRAL_GAP_SUB_STATES)) {
    throw new SpectralGapError("Wavelength does not sit on an exact 44-bit spectral-gap grid point.");
  }
  return { bin, gapValue: BigInt(scaled), baseNm };
}

/** Packs a 51-bit unsigned integer into one exact wavelength in [380, 780). */
export function pack51BitsToWavelength(value: bigint): number {
  if (typeof value !== "bigint" || value < 0n || value > SPECTRAL_GAP_MAX_51BIT_VALUE) {
    throw new SpectralGapError("Value must be a 51-bit unsigned bigint.");
  }
  const bin = Number(value >> BigInt(SPECTRAL_GAP_BITS));
  const gapValue = value & GAP_MASK;
  return packSpectralGap(bin, gapValue);
}

/** Unpacks one exact spectral-gap wavelength into its 51-bit unsigned integer. */
export function unpackWavelengthTo51Bits(nm: number): bigint {
  const { bin, gapValue } = unpackSpectralGap(nm);
  return (BigInt(bin) << BigInt(SPECTRAL_GAP_BITS)) | gapValue;
}

function assertValidUnicodeText(text: string): void {
  if (typeof text !== "string") {
    throw new SpectralGapError("Unicode input must be a string.");
  }
  if (text.length > SPECTRAL_GAP_MAX_BYTES) {
    throw new SpectralGapError(`Unicode input exceeds maximum length (${SPECTRAL_GAP_MAX_BYTES}).`);
  }
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new SpectralGapError("Unpaired Unicode high surrogate.");
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new SpectralGapError("Unpaired Unicode low surrogate.");
    }
  }
}

/**
 * Encodes each Unicode scalar value into ONE exact 64-bit wavelength:
 * - base 7-bit bin = codePoint % 128 (ASCII keeps its exact CE128 wavelength bin)
 * - gap bits 0..20 = exact 21-bit Unicode scalar value
 * - gap bits 21..24 = 4-bit laneId (0–15)
 * - gap bits 25..43 = 19-bit sequenceTag (character index when includePosition is true, else 0)
 */
export function encodeUnicodeSpectralGap(
  text: string,
  options?: { laneId?: number; includePosition?: boolean },
): number[] {
  assertValidUnicodeText(text);
  const laneId = options?.laneId ?? 0;
  if (!Number.isInteger(laneId) || laneId < 0 || laneId > SPECTRAL_GAP_MAX_LANE_ID) {
    throw new SpectralGapError(`laneId must be an integer 0–${SPECTRAL_GAP_MAX_LANE_ID}.`);
  }
  const includePosition = options?.includePosition ?? false;
  const out: number[] = [];
  let index = 0;
  for (const ch of text) {
    const codePoint = ch.codePointAt(0)!;
    const seq = includePosition ? index : 0;
    if (seq > SPECTRAL_GAP_MAX_SEQ_TAG) {
      throw new SpectralGapError("Input exceeds maximum 19-bit sequence tag.");
    }
    const bin = codePoint % SPECTRAL_GAP_BINS;
    const gapValue =
      BigInt(codePoint) |
      (BigInt(laneId) << 21n) |
      (BigInt(seq) << 25n);
    out.push(packSpectralGap(bin, gapValue));
    index++;
  }
  return out;
}

/**
 * Decodes a sequence of single-wavelength Unicode spectral-gap values back to
 * exact text and per-character metadata. Fails closed on invalid code points or
 * bin mismatches.
 */
export function decodeUnicodeSpectralGap(wavelengths: readonly number[]): UnicodeSpectralGapResult {
  if (!Array.isArray(wavelengths) || wavelengths.length > SPECTRAL_GAP_MAX_BYTES) {
    throw new SpectralGapError("Invalid or oversized wavelength sequence.");
  }
  const chars: string[] = [];
  const entries: UnicodeSpectralGapEntry[] = [];
  for (const nm of wavelengths) {
    const { bin, gapValue } = unpackSpectralGap(nm);
    const codePoint = Number(gapValue & UNICODE_MASK);
    if (codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      throw new SpectralGapError("Decoded value is not a valid Unicode scalar value.");
    }
    if (bin !== codePoint % SPECTRAL_GAP_BINS) {
      throw new SpectralGapError("CE128 bin does not match decoded Unicode code point.");
    }
    const laneId = Number((gapValue >> 21n) & LANE_MASK);
    const sequenceTag = Number((gapValue >> 25n) & SEQ_MASK);
    chars.push(String.fromCodePoint(codePoint));
    entries.push({ codePoint, laneId, sequenceTag, bin, nm });
  }
  return {
    profile: SPECTRAL_GAP_PROFILE,
    text: chars.join(""),
    entries,
  };
}

function validateCarrierKey(carrierKey: Uint8Array | undefined): Uint8Array | undefined {
  if (carrierKey === undefined) return undefined;
  if (!(carrierKey instanceof Uint8Array) || carrierKey.length !== SPECTRAL_GAP_CARRIER_KEY_BYTES) {
    throw new SpectralGapError(`carrierKey must be a ${SPECTRAL_GAP_CARRIER_KEY_BYTES}-byte Uint8Array.`);
  }
  return carrierKey;
}

async function deriveCarrierMasks(
  carrierKey: Uint8Array,
  slotCount: number,
  context: string,
): Promise<bigint[]> {
  if (slotCount === 0) return [];
  // 7 bytes (56 bits) per slot, masked down to 51 bits.
  const totalBytes = slotCount * 7;
  const raw = new Uint8Array(totalBytes);
  let written = 0;
  let block = 0;
  while (written < totalBytes) {
    const take = Math.min(CARRIER_MASK_BLOCK_BYTES, totalBytes - written);
    const info = `NEXUS-WLS-SPECTRAL-GAP/1 carrier-mask|${context}|${block}`;
    const derived = await hkdfSha256(carrierKey, CARRIER_SALT, info, take);
    raw.set(derived, written);
    written += take;
    block++;
  }
  const masks: bigint[] = new Array(slotCount);
  for (let i = 0; i < slotCount; i++) {
    const base = i * 7;
    let v = 0n;
    for (let j = 0; j < 7; j++) {
      v = (v << 8n) | BigInt(raw[base + j]);
    }
    masks[i] = v & SPECTRAL_GAP_MAX_51BIT_VALUE;
  }
  return masks;
}

/**
 * Packs arbitrary bytes (for example, already-encrypted X-Wing + AES-256-GCM
 * ciphertext) into exact 51-bit wavelength values across the 128 CE gaps.
 * When `carrierKey` is supplied, each 51-bit slot is XOR-masked with an
 * HKDF-SHA256 stream bound to `context` and slot index.
 *
 * This carrier never replaces X-Wing, AES-256-GCM, ML-DSA-65, or SHA-256.
 */
export async function encodeBytesToSpectralCarrier(
  bytes: Uint8Array,
  options?: { carrierKey?: Uint8Array; context?: string },
): Promise<SpectralCarrierPayload> {
  if (!(bytes instanceof Uint8Array)) {
    throw new SpectralGapError("Carrier input must be a Uint8Array.");
  }
  if (bytes.length > SPECTRAL_GAP_MAX_BYTES) {
    throw new SpectralGapError(`Carrier input exceeds ${SPECTRAL_GAP_MAX_BYTES} bytes.`);
  }
  const carrierKey = validateCarrierKey(options?.carrierKey);
  const context = options?.context ?? "";
  if (typeof context !== "string" || context.length > 256) {
    throw new SpectralGapError("Carrier context must be a string up to 256 characters.");
  }

  const totalBits = bytes.length * 8;
  const slotCount = Math.ceil(totalBits / SPECTRAL_GAP_TOTAL_BITS);
  const slots: bigint[] = new Array(slotCount);

  let bitCursor = 0;
  for (let s = 0; s < slotCount; s++) {
    let val = 0n;
    const takeBits = Math.min(SPECTRAL_GAP_TOTAL_BITS, totalBits - bitCursor);
    for (let b = 0; b < takeBits; b++) {
      const byteIndex = (bitCursor + b) >>> 3;
      const bitOffset = 7 - ((bitCursor + b) & 7);
      const bit = (bytes[byteIndex] >>> bitOffset) & 1;
      val = (val << 1n) | BigInt(bit);
    }
    if (takeBits < SPECTRAL_GAP_TOTAL_BITS) {
      val <<= BigInt(SPECTRAL_GAP_TOTAL_BITS - takeBits);
    }
    slots[s] = val;
    bitCursor += takeBits;
  }

  const masks = carrierKey ? await deriveCarrierMasks(carrierKey, slotCount, context) : null;
  const wavelengths = slots.map((slot, i) => pack51BitsToWavelength(masks ? slot ^ masks[i] : slot));

  return {
    profile: SPECTRAL_GAP_PROFILE,
    byteLength: bytes.length,
    keyed: Boolean(carrierKey),
    wavelengths,
  };
}

/**
 * Unpacks a spectral-carrier payload back into its exact original bytes.
 * Fails closed on wrong profile, wrong slot count, non-zero trailing padding,
 * or missing/unexpected carrierKey.
 */
export async function decodeBytesFromSpectralCarrier(
  payload: SpectralCarrierPayload,
  options?: { carrierKey?: Uint8Array; context?: string },
): Promise<Uint8Array> {
  if (!payload || typeof payload !== "object" || payload.profile !== SPECTRAL_GAP_PROFILE) {
    throw new SpectralGapError("Unsupported or missing spectral-gap carrier profile.");
  }
  if (!Number.isInteger(payload.byteLength) || payload.byteLength < 0 || payload.byteLength > SPECTRAL_GAP_MAX_BYTES) {
    throw new SpectralGapError("Invalid spectral-gap carrier byteLength.");
  }
  if (!Array.isArray(payload.wavelengths)) {
    throw new SpectralGapError("Invalid spectral-gap carrier wavelengths array.");
  }
  const carrierKey = validateCarrierKey(options?.carrierKey);
  if (payload.keyed && !carrierKey) {
    throw new SpectralGapError("Keyed spectral carrier requires a 32-byte carrierKey.");
  }
  if (!payload.keyed && carrierKey) {
    throw new SpectralGapError("Unkeyed spectral carrier cannot be decoded with a carrierKey.");
  }
  const context = options?.context ?? "";
  if (typeof context !== "string" || context.length > 256) {
    throw new SpectralGapError("Carrier context must be a string up to 256 characters.");
  }

  const totalBits = payload.byteLength * 8;
  const expectedSlots = Math.ceil(totalBits / SPECTRAL_GAP_TOTAL_BITS);
  if (payload.wavelengths.length !== expectedSlots) {
    throw new SpectralGapError("Spectral-gap carrier wavelength count does not match byteLength.");
  }
  if (payload.byteLength === 0) return new Uint8Array(0);

  const masks = carrierKey ? await deriveCarrierMasks(carrierKey, expectedSlots, context) : null;
  const out = new Uint8Array(payload.byteLength);

  let bitCursor = 0;
  for (let s = 0; s < expectedSlots; s++) {
    const rawSlot = unpackWavelengthTo51Bits(payload.wavelengths[s]);
    const slot = masks ? rawSlot ^ masks[s] : rawSlot;
    const takeBits = Math.min(SPECTRAL_GAP_TOTAL_BITS, totalBits - bitCursor);
    const padBits = SPECTRAL_GAP_TOTAL_BITS - takeBits;

    if (padBits > 0) {
      const padMask = (1n << BigInt(padBits)) - 1n;
      if ((slot & padMask) !== 0n) {
        throw new SpectralGapError("Non-zero trailing padding bits in spectral-gap carrier.");
      }
    }

    const dataBits = slot >> BigInt(padBits);
    for (let b = 0; b < takeBits; b++) {
      const bit = Number((dataBits >> BigInt(takeBits - 1 - b)) & 1n);
      if (bit) {
        const idx = bitCursor + b;
        out[idx >>> 3] |= 1 << (7 - (idx & 7));
      }
    }
    bitCursor += takeBits;
  }

  return out;
}

export const SPECTRAL_GAP_KEY_CHECK_SLOTS = 6; // 6 × 51 = 306 bits (256-bit SHA-256 + 50 zero pad bits)
const SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;

export interface SpectralGapKeyCheck {
  profile: typeof SPECTRAL_GAP_PROFILE;
  hexDigest: string;
  wavelengths: number[];
  bins: number[];
  compactLabel: string;
}

/**
 * Deterministically maps a 256-bit SHA-256 hex key fingerprint (such as a
 * published X-Wing kemKeyId) into 6 exact 51-bit spectral-gap wavelengths.
 * Pure visual/representation layer on top of SHA-256 — never replaces crypto.
 */
export function encodeKeyCheckToSpectralGap(hexDigest: string): SpectralGapKeyCheck {
  if (typeof hexDigest !== "string" || !SHA256_HEX_RE.test(hexDigest)) {
    throw new SpectralGapError("Key check input must be a 64-character hex SHA-256 digest.");
  }
  const normalized = hexDigest.toLowerCase();
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  const totalBits = 256;
  const wavelengths: number[] = new Array(SPECTRAL_GAP_KEY_CHECK_SLOTS);
  const bins: number[] = new Array(SPECTRAL_GAP_KEY_CHECK_SLOTS);

  let bitCursor = 0;
  for (let s = 0; s < SPECTRAL_GAP_KEY_CHECK_SLOTS; s++) {
    let val = 0n;
    const takeBits = Math.min(SPECTRAL_GAP_TOTAL_BITS, totalBits - bitCursor);
    for (let b = 0; b < takeBits; b++) {
      const byteIndex = (bitCursor + b) >>> 3;
      const bitOffset = 7 - ((bitCursor + b) & 7);
      const bit = (bytes[byteIndex] >>> bitOffset) & 1;
      val = (val << 1n) | BigInt(bit);
    }
    if (takeBits < SPECTRAL_GAP_TOTAL_BITS) {
      val <<= BigInt(SPECTRAL_GAP_TOTAL_BITS - takeBits);
    }
    const nm = pack51BitsToWavelength(val);
    wavelengths[s] = nm;
    bins[s] = Number(val >> BigInt(SPECTRAL_GAP_BITS));
    bitCursor += takeBits;
  }

  return {
    profile: SPECTRAL_GAP_PROFILE,
    hexDigest: normalized,
    wavelengths,
    bins,
    compactLabel: wavelengths.map((nm) => `${nm.toFixed(1)} nm`).join(" · "),
  };
}

/**
 * Unpacks 6 exact spectral-gap key-check wavelengths back to the original
 * 64-character lowercase hex SHA-256 digest. Fails closed on wrong length,
 * off-grid wavelengths, or non-zero trailing padding bits.
 */
export function decodeKeyCheckFromSpectralGap(wavelengths: readonly number[]): string {
  if (!Array.isArray(wavelengths) || wavelengths.length !== SPECTRAL_GAP_KEY_CHECK_SLOTS) {
    throw new SpectralGapError(`Key check requires exactly ${SPECTRAL_GAP_KEY_CHECK_SLOTS} wavelengths.`);
  }
  const totalBits = 256;
  const out = new Uint8Array(32);
  let bitCursor = 0;

  for (let s = 0; s < SPECTRAL_GAP_KEY_CHECK_SLOTS; s++) {
    const slot = unpackWavelengthTo51Bits(wavelengths[s]);
    const takeBits = Math.min(SPECTRAL_GAP_TOTAL_BITS, totalBits - bitCursor);
    const padBits = SPECTRAL_GAP_TOTAL_BITS - takeBits;
    if (padBits > 0) {
      const padMask = (1n << BigInt(padBits)) - 1n;
      if ((slot & padMask) !== 0n) {
        throw new SpectralGapError("Non-zero trailing padding bits in spectral-gap key check.");
      }
    }
    const dataBits = slot >> BigInt(padBits);
    for (let b = 0; b < takeBits; b++) {
      const bit = Number((dataBits >> BigInt(takeBits - 1 - b)) & 1n);
      if (bit) {
        const idx = bitCursor + b;
        out[idx >>> 3] |= 1 << (7 - (idx & 7));
      }
    }
    bitCursor += takeBits;
  }

  return Array.from(out, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Safe UI helper: returns null if the key ID is absent or not a 64-char SHA-256 hex digest. */
export function tryEncodeKeyCheckToSpectralGap(hexDigest: string | null | undefined): SpectralGapKeyCheck | null {
  if (!hexDigest || !SHA256_HEX_RE.test(hexDigest)) return null;
  return encodeKeyCheckToSpectralGap(hexDigest);
}
