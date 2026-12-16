// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WavelengthScript Multi-Lane Hub Profile, version 2 (`WLS_SPECTRAL_GAP/2`).
 *
 * Extends the frozen 51-bit IEEE-754 binary64 spectral-gap coordinate space
 * (`WLS_SPECTRAL_GAP/1`) into a self-describing Multi-Lane Wave Hub:
 *
 *   bits 50..47 (4 bits)  -> Orthogonal Lane Header (16 lanes: 0..15)
 *   bits 46..0  (47 bits) -> Hamming(47, 41) SEC codeword (41 data bits + 6 parity bits)
 *
 * Total: 4 + 47 = 51 exact IEEE-754 binary64 bits per wavelength (zero rounding loss).
 *
 * Security and compatibility boundaries:
 * - Encoding, routing, and typo-resilient verification layer ONLY — NEVER a cipher.
 * - Real confidentiality, authenticity, and integrity remain 100% owned by
 *   X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.
 * - Lane 5 (Financial Receipts / Intents) is strictly structural and non-executing;
 *   it never bypasses ledger atomicity, replay protection, explicit user approval,
 *   or active financial holds.
 * - `WLS_SPECTRAL_GAP/1` (`shared/wls-spectral-gap.ts`) remains frozen and unchanged.
 */
import {
  pack51BitsToWavelength,
  unpackWavelengthTo51Bits,
  SPECTRAL_GAP_TOTAL_BITS,
} from "./wls-spectral-gap";
import {
  swatchesForWavelengths,
  type PerceptualSpectralSwatch,
} from "./wls-spectral-swatches";

export const SPECTRAL_GAP_V2_PROFILE = "WLS_SPECTRAL_GAP/2" as const;
export const HUB_LANE_HEADER_BITS = 4;
export const HUB_CODEWORD_BITS = 47;
export const HUB_DATA_BITS = 41;
export const HUB_PARITY_BITS = 6; // 41 + 6 = 47; 4 + 47 = 51
export const HUB_EXTENDED_SUBLANE_BITS = 12; // 4,096 extended sub-lanes under Lane 15
export const HUB_EXTENDED_MAX_SUBLANE = (1 << HUB_EXTENDED_SUBLANE_BITS) - 1; // 4095
export const HUB_EXTENDED_PAYLOAD_BITS = HUB_DATA_BITS - HUB_EXTENDED_SUBLANE_BITS; // 29 bits

const CODEWORD_MASK = (1n << 47n) - 1n;
const DATA_41_MASK = (1n << 41n) - 1n;
const UNICODE_MASK = (1n << 21n) - 1n;
const SEQ_19_MASK = (1n << 19n) - 1n;
const SUBLANE_12_MASK = (1n << 12n) - 1n;
const EXT_PAYLOAD_29_MASK = (1n << 29n) - 1n;

export const HUB_LANE_IDS = {
  KEY_CONTROL: 0,
  DIRECT_MESSAGING: 1,
  P2P_FILE_SHARING: 2,
  PRIVATE_CALL_STREAM: 3,
  WAVE_VAULT: 4,
  FINANCIAL_RECEIPT: 5,
  EXTENDED_LANE: 15,
} as const;

export type HubActiveLaneId = (typeof HUB_LANE_IDS)[keyof typeof HUB_LANE_IDS];
export type HubVisibility = "private" | "public";

export interface HubLaneDescriptor {
  id: HubActiveLaneId;
  headerBits: string;
  key: keyof typeof HUB_LANE_IDS;
  label: string;
  purpose: string;
  href: string;
  defaultVisibility: HubVisibility;
  cryptographyRule: string;
  allowAutoExecute: boolean;
}

export const HUB_LANES: readonly HubLaneDescriptor[] = [
  {
    id: HUB_LANE_IDS.KEY_CONTROL,
    headerBits: "0000",
    key: "KEY_CONTROL",
    label: "Key Check & Control",
    purpose: "7-wavelength SHA-256 encryption key checks with Hamming single-bit typo recovery.",
    href: "/wave-vault",
    defaultVisibility: "private",
    cryptographyRule: "SHA-256 fingerprint over X-Wing + ML-DSA-65 public keys",
    allowAutoExecute: false,
  },
  {
    id: HUB_LANE_IDS.DIRECT_MESSAGING,
    headerBits: "0001",
    key: "DIRECT_MESSAGING",
    label: "Direct Messaging & Notes",
    purpose: "Private or public direct messages and shared notes in their own isolated lane.",
    href: "/inbox",
    defaultVisibility: "private",
    cryptographyRule: "X-Wing + AES-256-GCM + ML-DSA-65 (private) or ML-DSA-65 signed (public)",
    allowAutoExecute: false,
  },
  {
    id: HUB_LANE_IDS.P2P_FILE_SHARING,
    headerBits: "0010",
    key: "P2P_FILE_SHARING",
    label: "P2P File Sharing",
    purpose: "File offers, acceptances, and SHA-256 receipts (file bytes stream in raw AES-256-GCM).",
    href: "/workspace/transmission",
    defaultVisibility: "private",
    cryptographyRule: "WebRTC DTLS + AES-256-GCM file lock + SHA-256 integrity",
    allowAutoExecute: false,
  },
  {
    id: HUB_LANE_IDS.PRIVATE_CALL_STREAM,
    headerBits: "0011",
    key: "PRIVATE_CALL_STREAM",
    label: "Private Calls & Livestreams",
    purpose: "Call invitations, private room joins, and public stream links (media stays WebRTC).",
    href: "/streaming",
    defaultVisibility: "private",
    cryptographyRule: "WebRTC DTLS-SRTP media encryption + invitation-only access control",
    allowAutoExecute: false,
  },
  {
    id: HUB_LANE_IDS.WAVE_VAULT,
    headerBits: "0100",
    key: "WAVE_VAULT",
    label: "Wave Vault",
    purpose: "Locked personal and shared-recipient storage metadata and device-key checks.",
    href: "/wave-vault",
    defaultVisibility: "private",
    cryptographyRule: "X-Wing (ML-KEM-768 + X25519) + AES-256-GCM + ML-DSA-65",
    allowAutoExecute: false,
  },
  {
    id: HUB_LANE_IDS.FINANCIAL_RECEIPT,
    headerBits: "0101",
    key: "FINANCIAL_RECEIPT",
    label: "Financial Receipts & Intents",
    purpose: "Address-public .wlsproof receipt links and signed intents (strictly ledger-gated).",
    href: "/lightning",
    defaultVisibility: "private",
    cryptographyRule: "ML-DSA-65 signed intents + ledger atomicity + active financial holds (never auto-debited)",
    allowAutoExecute: false,
  },
  {
    id: HUB_LANE_IDS.EXTENDED_LANE,
    headerBits: "1111",
    key: "EXTENDED_LANE",
    label: "Extended Escape Lane",
    purpose: "Opens 4,096 future sub-lanes (12-bit sub-lane ID) without shrinking Lanes 0–14.",
    href: "/hub",
    defaultVisibility: "private",
    cryptographyRule: "Inherits outer X-Wing + AES-256-GCM + ML-DSA-65 envelope",
    allowAutoExecute: false,
  },
] as const;

const ACTIVE_LANE_SET = new Set<number>(HUB_LANES.map((l) => l.id));

export class SpectralGapV2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpectralGapV2Error";
  }
}

export function isActiveHubLaneId(laneId: number): laneId is HubActiveLaneId {
  return Number.isInteger(laneId) && ACTIVE_LANE_SET.has(laneId);
}

export function getHubLaneDescriptor(laneId: number): HubLaneDescriptor {
  const found = HUB_LANES.find((l) => l.id === laneId);
  if (!found) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  return found;
}

// ── Hamming(47, 41) single-error-correcting (SEC) codec ──────────────────
// Positions 1..47 (1-based). Parity bits sit at 1, 2, 4, 8, 16, 32 (6 bits).
// Remaining 41 positions hold exact payload bits 0..40.
const PARITY_POSITIONS = [1, 2, 4, 8, 16, 32] as const;
const PARITY_SET = new Set<number>(PARITY_POSITIONS);
const DATA_POSITIONS: number[] = [];
for (let pos = 1; pos <= HUB_CODEWORD_BITS; pos++) {
  if (!PARITY_SET.has(pos)) DATA_POSITIONS.push(pos);
}

export function hammingEncode41(data41: bigint): bigint {
  if (typeof data41 !== "bigint" || data41 < 0n || data41 > DATA_41_MASK) {
    throw new SpectralGapV2Error("Hamming(47,41) input must be a 41-bit unsigned bigint.");
  }
  let codeword = 0n;
  for (let i = 0; i < DATA_POSITIONS.length; i++) {
    if ((data41 >> BigInt(i)) & 1n) {
      codeword |= 1n << BigInt(DATA_POSITIONS[i] - 1);
    }
  }
  for (const p of PARITY_POSITIONS) {
    let parity = 0n;
    for (let pos = 1; pos <= HUB_CODEWORD_BITS; pos++) {
      if ((pos & p) !== 0 && ((codeword >> BigInt(pos - 1)) & 1n) !== 0n) {
        parity ^= 1n;
      }
    }
    if (parity) codeword |= 1n << BigInt(p - 1);
  }
  return codeword;
}

export interface HammingDecodeResult {
  data41: bigint;
  correctedBitPosition: number | null;
}

export function hammingDecode47(codeword47: bigint): HammingDecodeResult {
  if (typeof codeword47 !== "bigint" || codeword47 < 0n || codeword47 > CODEWORD_MASK) {
    throw new SpectralGapV2Error("Hamming(47,41) codeword must be a 47-bit unsigned bigint.");
  }
  let syndrome = 0;
  for (const p of PARITY_POSITIONS) {
    let parity = 0;
    for (let pos = 1; pos <= HUB_CODEWORD_BITS; pos++) {
      if ((pos & p) !== 0 && ((codeword47 >> BigInt(pos - 1)) & 1n) !== 0n) {
        parity ^= 1;
      }
    }
    if (parity) syndrome |= p;
  }
  let repaired = codeword47;
  let correctedBitPosition: number | null = null;
  if (syndrome > HUB_CODEWORD_BITS) {
    throw new SpectralGapV2Error(`Uncorrectable multi-bit error detected in Hamming(47,41) codeword (syndrome ${syndrome}).`);
  }
  if (syndrome > 0) {
    repaired ^= 1n << BigInt(syndrome - 1);
    correctedBitPosition = syndrome;
  }
  let data41 = 0n;
  for (let i = 0; i < DATA_POSITIONS.length; i++) {
    if ((repaired >> BigInt(DATA_POSITIONS[i] - 1)) & 1n) {
      data41 |= 1n << BigInt(i);
    }
  }
  return { data41, correctedBitPosition };
}

// ── Core 51-bit Multi-Lane Hub wavelength pack / unpack ──────────────────

export interface UnpackedHubWavelength {
  profile: typeof SPECTRAL_GAP_V2_PROFILE;
  laneId: HubActiveLaneId;
  lane: HubLaneDescriptor;
  data41: bigint;
  correctedBitPosition: number | null;
  rawCodeword47: bigint;
  nm: number;
}

/**
 * Packs a 4-bit active lane ID and a 41-bit payload (protected by Hamming(47,41))
 * into one exact 51-bit IEEE-754 binary64 wavelength coordinate.
 * Reserved lanes 6..14 fail closed immediately.
 */
export function packHubWavelength(laneId: HubActiveLaneId, data41: bigint): number {
  if (!isActiveHubLaneId(laneId)) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  const codeword47 = hammingEncode41(data41);
  const packed51 = (BigInt(laneId) << BigInt(HUB_CODEWORD_BITS)) | codeword47;
  return pack51BitsToWavelength(packed51);
}

/**
 * Unpacks one 51-bit Hub wavelength, verifies the 4-bit lane header is active
 * (fail-closed on reserved lanes 6..14), and runs Hamming(47,41) verification/recovery.
 */
export function unpackHubWavelength(nm: number): UnpackedHubWavelength {
  const packed51 = unpackWavelengthTo51Bits(nm);
  const laneId = Number(packed51 >> BigInt(HUB_CODEWORD_BITS));
  if (!isActiveHubLaneId(laneId)) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  const rawCodeword47 = packed51 & CODEWORD_MASK;
  const { data41, correctedBitPosition } = hammingDecode47(rawCodeword47);
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId,
    lane: getHubLaneDescriptor(laneId),
    data41,
    correctedBitPosition,
    rawCodeword47,
    nm,
  };
}

// ── Lane 15 Extended Escape (4,096 sub-lanes) ────────────────────────────

export function packExtendedLaneWavelength(subLaneId: number, payload29: bigint): number {
  if (!Number.isInteger(subLaneId) || subLaneId < 0 || subLaneId > HUB_EXTENDED_MAX_SUBLANE) {
    throw new SpectralGapV2Error(`Extended sub-lane ID must be 0–${HUB_EXTENDED_MAX_SUBLANE}.`);
  }
  if (typeof payload29 !== "bigint" || payload29 < 0n || payload29 > EXT_PAYLOAD_29_MASK) {
    throw new SpectralGapV2Error("Extended lane payload must be a 29-bit unsigned bigint.");
  }
  const data41 = (BigInt(subLaneId) << 29n) | payload29;
  return packHubWavelength(HUB_LANE_IDS.EXTENDED_LANE, data41);
}

export function unpackExtendedLaneWavelength(nm: number): {
  subLaneId: number;
  payload29: bigint;
  correctedBitPosition: number | null;
} {
  const unpacked = unpackHubWavelength(nm);
  if (unpacked.laneId !== HUB_LANE_IDS.EXTENDED_LANE) {
    throw new SpectralGapV2Error(`Expected Extended Lane (15), got lane ${unpacked.laneId}.`);
  }
  const subLaneId = Number((unpacked.data41 >> 29n) & SUBLANE_12_MASK);
  const payload29 = unpacked.data41 & EXT_PAYLOAD_29_MASK;
  return { subLaneId, payload29, correctedBitPosition: unpacked.correctedBitPosition };
}

// ── Multi-Lane Text / Note / Control Frame Codec ─────────────────────────
// 41 data bits = [1-bit visibility: 0=private, 1=public] [21-bit Unicode] [19-bit sequence]

export interface HubMessageFrame {
  profile: typeof SPECTRAL_GAP_V2_PROFILE;
  laneId: HubActiveLaneId;
  lane: HubLaneDescriptor;
  visibility: HubVisibility;
  text: string;
  wavelengths: number[];
  correctedErrors: number;
  swatches: readonly PerceptualSpectralSwatch[];
}

export function encodeHubTextFrame(input: {
  laneId: Exclude<HubActiveLaneId, typeof HUB_LANE_IDS.KEY_CONTROL | typeof HUB_LANE_IDS.EXTENDED_LANE>;
  visibility?: HubVisibility;
  text: string;
}): HubMessageFrame {
  const lane = getHubLaneDescriptor(input.laneId);
  const rawLaneId: number = input.laneId;
  if (rawLaneId === HUB_LANE_IDS.KEY_CONTROL || rawLaneId === HUB_LANE_IDS.EXTENDED_LANE) {
    throw new SpectralGapV2Error(`Lane ${rawLaneId} does not accept text frames.`);
  }
  const visibility: HubVisibility = input.visibility ?? lane.defaultVisibility;
  const visBit = visibility === "public" ? 1n : 0n;
  const codePoints = Array.from(input.text).map((ch) => ch.codePointAt(0)!);
  if (codePoints.length > 524_287) {
    throw new SpectralGapV2Error("Hub text frame exceeds 19-bit sequence capacity.");
  }
  const wavelengths = codePoints.map((cp, idx) => {
    const data41 = (visBit << 40n) | ((BigInt(cp) & UNICODE_MASK) << 19n) | (BigInt(idx) & SEQ_19_MASK);
    return packHubWavelength(input.laneId, data41);
  });
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId: input.laneId,
    lane,
    visibility,
    text: input.text,
    wavelengths,
    correctedErrors: 0,
    swatches: swatchesForWavelengths(wavelengths),
  };
}

export function decodeHubTextFrame(
  wavelengths: readonly number[],
  expectedLaneId?: HubActiveLaneId,
): HubMessageFrame {
  if (wavelengths.length === 0) {
    throw new SpectralGapV2Error("Hub text frame requires at least one wavelength.");
  }
  let laneId: HubActiveLaneId | null = null;
  let visibility: HubVisibility | null = null;
  let correctedErrors = 0;
  const chars: string[] = [];
  const canonicalWavelengths: number[] = [];

  for (let i = 0; i < wavelengths.length; i++) {
    const unpacked = unpackHubWavelength(wavelengths[i]);
    if (expectedLaneId !== undefined && unpacked.laneId !== expectedLaneId) {
      throw new SpectralGapV2Error(
        `Cross-lane mismatch: expected lane ${expectedLaneId}, received lane ${unpacked.laneId}.`,
      );
    }
    if (laneId === null) laneId = unpacked.laneId;
    else if (unpacked.laneId !== laneId) {
      throw new SpectralGapV2Error(`Mixed lanes inside one frame (${laneId} vs ${unpacked.laneId}).`);
    }
    if (unpacked.correctedBitPosition !== null) correctedErrors++;
    canonicalWavelengths.push(
      unpacked.correctedBitPosition === null
        ? wavelengths[i]
        : packHubWavelength(unpacked.laneId, unpacked.data41),
    );

    const frameVis: HubVisibility = ((unpacked.data41 >> 40n) & 1n) === 1n ? "public" : "private";
    if (visibility === null) visibility = frameVis;
    else if (frameVis !== visibility) {
      throw new SpectralGapV2Error("Mixed private/public visibility bits inside one frame.");
    }

    const cp = Number((unpacked.data41 >> 19n) & UNICODE_MASK);
    const seq = Number(unpacked.data41 & SEQ_19_MASK);
    if (seq !== i) {
      throw new SpectralGapV2Error(`Sequence mismatch at index ${i} (got ${seq}).`);
    }
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      throw new SpectralGapV2Error(`Invalid Unicode scalar value U+${cp.toString(16)}.`);
    }
    chars.push(String.fromCodePoint(cp));
  }

  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId: laneId!,
    lane: getHubLaneDescriptor(laneId!),
    visibility: visibility!,
    text: chars.join(""),
    wavelengths: [...wavelengths],
    correctedErrors,
    swatches: swatchesForWavelengths(canonicalWavelengths),
  };
}

// ── Lane 0: 7-Wavelength Hamming-Protected SHA-256 Key Check ─────────────
// 7 * 41 = 287 data bits -> 256 bits SHA-256 fingerprint + 31 zero pad bits.

export const HUB_KEY_CHECK_WAVELENGTH_COUNT = 7;

export function encodeHubKeyCheck(fingerprintHex: string): {
  profile: typeof SPECTRAL_GAP_V2_PROFILE;
  laneId: typeof HUB_LANE_IDS.KEY_CONTROL;
  fingerprintHex: string;
  wavelengths: number[];
  formattedNm: string[];
  swatches: readonly PerceptualSpectralSwatch[];
} {
  const clean = fingerprintHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new SpectralGapV2Error("SHA-256 key fingerprint must be 64 hex characters.");
  }
  const value256 = BigInt(`0x${clean}`);
  const wavelengths: number[] = [];
  for (let i = 0; i < HUB_KEY_CHECK_WAVELENGTH_COUNT; i++) {
    const shift = BigInt((HUB_KEY_CHECK_WAVELENGTH_COUNT - 1 - i) * HUB_DATA_BITS);
    const chunk41 = (value256 >> shift) & DATA_41_MASK;
    wavelengths.push(packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, chunk41));
  }
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId: HUB_LANE_IDS.KEY_CONTROL,
    fingerprintHex: clean,
    wavelengths,
    formattedNm: wavelengths.map((nm) => `${nm.toFixed(6)} nm`),
    swatches: swatchesForWavelengths(wavelengths),
  };
}

export function decodeHubKeyCheck(wavelengths: readonly number[]): {
  profile: typeof SPECTRAL_GAP_V2_PROFILE;
  fingerprintHex: string;
  correctedErrors: number;
  swatches: readonly PerceptualSpectralSwatch[];
} {
  if (wavelengths.length !== HUB_KEY_CHECK_WAVELENGTH_COUNT) {
    throw new SpectralGapV2Error(
      `Hub key check requires exactly ${HUB_KEY_CHECK_WAVELENGTH_COUNT} wavelengths.`,
    );
  }
  let acc = 0n;
  let correctedErrors = 0;
  const canonicalWavelengths: number[] = [];
  for (let i = 0; i < HUB_KEY_CHECK_WAVELENGTH_COUNT; i++) {
    const unpacked = unpackHubWavelength(wavelengths[i]);
    if (unpacked.laneId !== HUB_LANE_IDS.KEY_CONTROL) {
      throw new SpectralGapV2Error(
        `Key check requires Lane 0 (KEY_CONTROL), got lane ${unpacked.laneId}.`,
      );
    }
    if (unpacked.correctedBitPosition !== null) correctedErrors++;
    canonicalWavelengths.push(
      unpacked.correctedBitPosition === null
        ? wavelengths[i]
        : packHubWavelength(unpacked.laneId, unpacked.data41),
    );
    acc = (acc << BigInt(HUB_DATA_BITS)) | unpacked.data41;
  }
  if (acc >> 256n !== 0n) {
    throw new SpectralGapV2Error("Non-zero padding bits in 7-wavelength SHA-256 key check.");
  }
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    fingerprintHex: acc.toString(16).padStart(64, "0"),
    correctedErrors,
    swatches: swatchesForWavelengths(canonicalWavelengths),
  };
}

// ── User Multi-Lane Wave Hub Manifest ────────────────────────────────────

export interface WaveHubManifest {
  profile: typeof SPECTRAL_GAP_V2_PROFILE;
  bitsPerWavelength: typeof SPECTRAL_GAP_TOTAL_BITS;
  laneHeaderBits: typeof HUB_LANE_HEADER_BITS;
  hammingCodewordBits: typeof HUB_CODEWORD_BITS;
  hammingDataBits: typeof HUB_DATA_BITS;
  directLanes: number;
  extendedSubLanes: number;
  waveAddress: string | null;
  walletAddress: string | null;
  p2pReady: boolean;
  lanes: readonly HubLaneDescriptor[];
  cryptographyBoundary: string;
}

export function createWaveHubManifest(input: {
  waveAddress?: string | null;
  walletAddress?: string | null;
}): WaveHubManifest {
  const waveAddress = input.waveAddress?.trim() || null;
  const walletAddress = input.walletAddress?.trim() || null;
  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    bitsPerWavelength: SPECTRAL_GAP_TOTAL_BITS,
    laneHeaderBits: HUB_LANE_HEADER_BITS,
    hammingCodewordBits: HUB_CODEWORD_BITS,
    hammingDataBits: HUB_DATA_BITS,
    directLanes: 16,
    extendedSubLanes: HUB_EXTENDED_MAX_SUBLANE + 1,
    waveAddress,
    walletAddress,
    p2pReady: Boolean(waveAddress && walletAddress),
    lanes: HUB_LANES,
    cryptographyBoundary:
      "WLS_SPECTRAL_GAP/2 provides orthogonal lane framing and Hamming(47,41) typo recovery only. X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256 perform 100% of the cryptography.",
  };
}
