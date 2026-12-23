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
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_SUB_STEP_NM,
  SPECTRAL_GAP_TOTAL_BITS,
  SpectralGapError,
} from "./wls-spectral-gap";
import { CE_STEP_NM, CE_TABLE, NM_MAX, NM_MIN } from "./wnsp-model";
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

export const Q51_SQUEEZING_PROFILE = "WLS_Q51_SQUEEZING/1" as const;
export const HUB_COHERENT_DATA_BITS = 47; // r = 0: 47 payload / 0 local parity
export const HUB_DEEP_SQUEEZED_DATA_BITS = 35; // r = 2: 35 payload / 12 BCH(47,35,t=2) parity
export const HUB_DEEP_SQUEEZED_PARITY_BITS = 12;

const CODEWORD_MASK = (1n << 47n) - 1n;
const DATA_41_MASK = (1n << 41n) - 1n;
const DATA_35_MASK = (1n << 35n) - 1n;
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

const LANE_BY_ID: readonly (HubLaneDescriptor | undefined)[] = (() => {
  const table: (HubLaneDescriptor | undefined)[] = new Array(16).fill(undefined);
  for (const lane of HUB_LANES) {
    table[lane.id] = lane;
  }
  return table;
})();

export class SpectralGapV2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpectralGapV2Error";
  }
}

export function isActiveHubLaneId(laneId: number): laneId is HubActiveLaneId {
  return Number.isInteger(laneId) && laneId >= 0 && laneId < 16 && LANE_BY_ID[laneId] !== undefined;
}

export function getHubLaneDescriptor(laneId: number): HubLaneDescriptor {
  const found = Number.isInteger(laneId) && laneId >= 0 && laneId < 16 ? LANE_BY_ID[laneId] : undefined;
  if (!found) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  return found;
}

// ── Q51 Sub-Manifold Period/Group Capability Registry (Bridge #3) ────────
// Deterministic 8-period × 16-group matrix across all 128 CE bins and 16 lanes:
//   period = bin >>> 4 (0..7, aligns 1:1 with the 8 Russell harmonic tones)
//   group  = bin & 15  (0..15, 16 groups per period; 8 × 16 = 128 CE bins)
//   laneId = bin >>> 3 (0..15, 8 CE bins per lane)
//   subBin = bin & 7   (0..7, sub-bin within the lane)
// Discrete software type/capability table only — not nuclear physics.

export const Q51_SUBMANIFOLD_PERIODS = 8;
export const Q51_SUBMANIFOLD_GROUPS = 16;
export const Q51_BINS_PER_LANE = 8;
export const Q51_LANE_COUNT = 16;

export const Q51_CAPABILITY_BITS = Object.freeze({
  /** Lane is active and not in the fail-closed reserved quarantine band (lanes 0..5, 15). */
  ACTIVE: 1 << 0,
  /** Lane accepts text frames (`encode_text` / `decode_text`, lanes 1..5). */
  TEXT_PAYLOAD: 1 << 1,
  /** Lane carries 7-wavelength SHA-256 key fingerprint checks (lane 0). */
  KEY_CONTROL: 1 << 2,
  /** Lane supports adaptive Reed-Solomon channel framing (active lanes 0..5, 15). */
  ADAPTIVE_CHANNEL: 1 << 3,
  /** Lane supports fixed zero-gap (`gapValue = 0`) vacuum liveness heartbeats (active lanes 0..5, 15). */
  HEARTBEAT_VACUUM: 1 << 4,
  /** Lane carries 12-bit extended sub-lane escape headers (lane 15). */
  EXTENDED_ESCAPE: 1 << 5,
  /** Lane is strictly non-executing and ledger-gated (lane 5). */
  LEDGER_GATED: 1 << 6,
  /** Lane sits in the fail-closed reserved quarantine band (lanes 6..14). */
  QUARANTINE_RESERVED: 1 << 7,
} as const);

export type Q51CapabilityBit = (typeof Q51_CAPABILITY_BITS)[keyof typeof Q51_CAPABILITY_BITS];

export interface Q51SubManifoldCell {
  readonly bin: number;
  readonly period: number; // 0..7
  readonly group: number; // 0..15
  readonly laneId: number; // 0..15
  readonly subBin: number; // 0..7
  readonly capabilityMask: number;
  readonly isReserved: boolean;
}

export interface Q51LaneManifoldEntry {
  readonly laneId: number; // 0..15
  readonly period: number; // 0..7 (2 lanes per period)
  readonly laneParity: number; // 0 | 1 (position within period)
  readonly binStart: number; // laneId * 8
  readonly binEnd: number; // laneId * 8 + 7
  readonly capabilityMask: number;
  readonly isReserved: boolean;
}

function computeLaneCapabilityMask(laneId: number): number {
  if (!isActiveHubLaneId(laneId)) {
    return Q51_CAPABILITY_BITS.QUARANTINE_RESERVED;
  }
  let mask: number =
    Q51_CAPABILITY_BITS.ACTIVE |
    Q51_CAPABILITY_BITS.ADAPTIVE_CHANNEL |
    Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM;
  if (laneId === HUB_LANE_IDS.KEY_CONTROL) {
    mask |= Q51_CAPABILITY_BITS.KEY_CONTROL;
  } else if (laneId === HUB_LANE_IDS.EXTENDED_LANE) {
    mask |= Q51_CAPABILITY_BITS.EXTENDED_ESCAPE;
  } else {
    mask |= Q51_CAPABILITY_BITS.TEXT_PAYLOAD;
    if (laneId === HUB_LANE_IDS.FINANCIAL_RECEIPT) {
      mask |= Q51_CAPABILITY_BITS.LEDGER_GATED;
    }
  }
  return mask;
}

export const Q51_LANE_CAPABILITY_MASKS: Readonly<Uint32Array> = (() => {
  const masks = new Uint32Array(Q51_LANE_COUNT);
  for (let laneId = 0; laneId < Q51_LANE_COUNT; laneId++) {
    masks[laneId] = computeLaneCapabilityMask(laneId);
  }
  return masks;
})();

export const Q51_BIN_CAPABILITY_MASKS: Readonly<Uint32Array> = (() => {
  const masks = new Uint32Array(SPECTRAL_GAP_BINS);
  for (let bin = 0; bin < SPECTRAL_GAP_BINS; bin++) {
    masks[bin] = Q51_LANE_CAPABILITY_MASKS[bin >>> 3];
  }
  return masks;
})();

export const Q51_LANE_MANIFOLD_TABLE: readonly Q51LaneManifoldEntry[] = Object.freeze(
  Array.from({ length: Q51_LANE_COUNT }, (_, laneId) => {
    const capabilityMask = Q51_LANE_CAPABILITY_MASKS[laneId];
    return Object.freeze({
      laneId,
      period: laneId >>> 1,
      laneParity: laneId & 1,
      binStart: laneId << 3,
      binEnd: (laneId << 3) + (Q51_BINS_PER_LANE - 1),
      capabilityMask,
      isReserved: (capabilityMask & Q51_CAPABILITY_BITS.QUARANTINE_RESERVED) !== 0,
    });
  }),
);

export const Q51_SUBMANIFOLD_TABLE: readonly Q51SubManifoldCell[] = Object.freeze(
  Array.from({ length: SPECTRAL_GAP_BINS }, (_, bin) => {
    const laneId = bin >>> 3;
    const capabilityMask = Q51_BIN_CAPABILITY_MASKS[bin];
    return Object.freeze({
      bin,
      period: bin >>> 4,
      group: bin & 15,
      laneId,
      subBin: bin & 7,
      capabilityMask,
      isReserved: (capabilityMask & Q51_CAPABILITY_BITS.QUARANTINE_RESERVED) !== 0,
    });
  }),
);

/** O(1) capability bitmask lookup for a 4-bit lane ID (0..15). Returns 0 if invalid. */
export function getQ51LaneCapabilityMask(laneId: number): number {
  if (!Number.isInteger(laneId) || laneId < 0 || laneId >= Q51_LANE_COUNT) return 0;
  return Q51_LANE_CAPABILITY_MASKS[laneId];
}

/** O(1) capability bitmask lookup for a 7-bit CE bin (0..127). Returns 0 if invalid. */
export function getQ51BinCapabilityMask(bin: number): number {
  if (!Number.isInteger(bin) || bin < 0 || bin >= SPECTRAL_GAP_BINS) return 0;
  return Q51_BIN_CAPABILITY_MASKS[bin];
}

/** O(1) bitmask capability check for a lane ID. Fails closed on invalid lane or non-positive mask. */
export function hasQ51LaneCapability(laneId: number, requiredMask: number): boolean {
  if (!Number.isInteger(laneId) || laneId < 0 || laneId >= Q51_LANE_COUNT) return false;
  if (!Number.isInteger(requiredMask) || requiredMask <= 0) return false;
  return (Q51_LANE_CAPABILITY_MASKS[laneId] & requiredMask) === requiredMask;
}

/** O(1) bitmask capability check for a CE bin (0..127). Fails closed on invalid bin or non-positive mask. */
export function hasQ51BinCapability(bin: number, requiredMask: number): boolean {
  if (!Number.isInteger(bin) || bin < 0 || bin >= SPECTRAL_GAP_BINS) return false;
  if (!Number.isInteger(requiredMask) || requiredMask <= 0) return false;
  return (Q51_BIN_CAPABILITY_MASKS[bin] & requiredMask) === requiredMask;
}

/** Returns the frozen Q51 period/group cell for CE bin 0..127. Fails closed on invalid bin. */
export function getQ51SubManifoldCell(bin: number): Q51SubManifoldCell {
  if (!Number.isInteger(bin) || bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralGapV2Error(`CE bin must be an integer 0–${SPECTRAL_GAP_BINS - 1}.`);
  }
  return Q51_SUBMANIFOLD_TABLE[bin];
}

/** Returns the frozen Q51 manifold descriptor for lane 0..15. Fails closed on invalid lane. */
export function getQ51LaneManifoldEntry(laneId: number): Q51LaneManifoldEntry {
  if (!Number.isInteger(laneId) || laneId < 0 || laneId >= Q51_LANE_COUNT) {
    throw new SpectralGapV2Error(`Lane ID must be an integer 0–${Q51_LANE_COUNT - 1}.`);
  }
  return Q51_LANE_MANIFOLD_TABLE[laneId];
}

// ── Fixed Zero-Gap Vacuum Heartbeat (Bridge #2) ──────────────────────────
// In WLS_SPECTRAL_GAP/2, `data41 = 0n` produces Hamming(47,41) codeword 0
// (syndrome = 0), landing at `bin = laneId * 8` with exact `gapValue = 0n`.
// Software resource-gating liveness marker only — not physical ZPE.

export const VACUUM_HEARTBEAT_GAP_VALUE = 0n;

const VACUUM_HEARTBEAT_BY_LANE: Readonly<Float64Array> = (() => {
  const table = new Float64Array(Q51_LANE_COUNT);
  for (let laneId = 0; laneId < Q51_LANE_COUNT; laneId++) {
    table[laneId] = isActiveHubLaneId(laneId) ? CE_TABLE[laneId << 3] : Number.NaN;
  }
  return table;
})();

/**
 * Returns the fixed `gapValue = 0` vacuum heartbeat wavelength for an active lane
 * with zero heap or parity allocation. Fails closed on reserved/invalid lanes.
 */
export function createVacuumHeartbeatWavelength(laneId: HubActiveLaneId): number {
  if (!hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM)) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  return VACUUM_HEARTBEAT_BY_LANE[laneId];
}

/**
 * O(1) non-throwing check for whether `nm` is an exact `gapValue = 0` vacuum
 * heartbeat wavelength (optionally restricted to `expectedLaneId`).
 */
export function isVacuumHeartbeatWavelength(
  nm: unknown,
  expectedLaneId?: HubActiveLaneId,
): boolean {
  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    return false;
  }
  if (expectedLaneId !== undefined) {
    if (!hasQ51LaneCapability(expectedLaneId, Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM)) {
      return false;
    }
    return nm === VACUUM_HEARTBEAT_BY_LANE[expectedLaneId];
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS || (bin & 7) !== 0) return false;
  const laneId = bin >>> 3;
  return (
    (Q51_LANE_CAPABILITY_MASKS[laneId] & Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM) !== 0 &&
    nm === VACUUM_HEARTBEAT_BY_LANE[laneId]
  );
}

// ── Hamming(47, 41) single-error-correcting (SEC) codec ──────────────────
// Positions 1..47 (1-based). Parity bits sit at 1, 2, 4, 8, 16, 32 (6 bits).
// Remaining 41 positions hold exact payload bits 0..40.
// Bit-parallel 32-bit (lo, hi) implementation eliminates per-bit BigInt
// allocations while preserving 100% bit-identical parity and syndrome semantics.
const PARITY_POSITIONS = [1, 2, 4, 8, 16, 32] as const;
const PARITY_MASK_LO = new Uint32Array(6);
const PARITY_MASK_HI = new Uint32Array(6);
for (let k = 0; k < 6; k++) {
  const p = PARITY_POSITIONS[k];
  let maskLo = 0;
  let maskHi = 0;
  for (let pos = 1; pos <= HUB_CODEWORD_BITS; pos++) {
    if ((pos & p) !== 0) {
      const bit = pos - 1;
      if (bit < 32) maskLo |= 1 << bit;
      else maskHi |= 1 << (bit - 32);
    }
  }
  PARITY_MASK_LO[k] = maskLo >>> 0;
  PARITY_MASK_HI[k] = maskHi >>> 0;
}

const P0_LO = PARITY_MASK_LO[0];
const P0_HI = PARITY_MASK_HI[0];
const P1_LO = PARITY_MASK_LO[1];
const P1_HI = PARITY_MASK_HI[1];
const P2_LO = PARITY_MASK_LO[2];
const P2_HI = PARITY_MASK_HI[2];
const P3_LO = PARITY_MASK_LO[3];
const P3_HI = PARITY_MASK_HI[3];
const P4_LO = PARITY_MASK_LO[4];
const P4_HI = PARITY_MASK_HI[4];
const P5_LO = PARITY_MASK_LO[5];
const P5_HI = PARITY_MASK_HI[5];

const TWO_POW_32 = 4294967296;
const SUB_STEP_INV = 2 ** 43;
const SUB_STATES_NUM = 2 ** 44;

function parity32(v: number): number {
  v ^= v >>> 16;
  v ^= v >>> 8;
  v ^= v >>> 4;
  return (0x6996 >>> (v & 0xf)) & 1;
}

export function hammingEncode41(data41: bigint): bigint {
  if (typeof data41 !== "bigint" || data41 < 0n || data41 > DATA_41_MASK) {
    throw new SpectralGapV2Error("Hamming(47,41) input must be a 41-bit unsigned bigint.");
  }
  const n = Number(data41);
  const dLo = n >>> 0;
  const dHi = Math.floor(n / TWO_POW_32);

  let cwLo =
    (((dLo & 0x1) << 2) |
      ((dLo & 0xe) << 3) |
      ((dLo & 0x7f0) << 4) |
      ((dLo & 0x3fff800) << 5)) >>>
    0;
  const cwHi = ((dLo >>> 26) | (dHi << 6)) & 0x7fff;

  const p0 = parity32((cwLo & P0_LO) ^ (cwHi & P0_HI));
  const p1 = parity32((cwLo & P1_LO) ^ (cwHi & P1_HI));
  const p2 = parity32((cwLo & P2_LO) ^ (cwHi & P2_HI));
  const p3 = parity32((cwLo & P3_LO) ^ (cwHi & P3_HI));
  const p4 = parity32((cwLo & P4_LO) ^ (cwHi & P4_HI));
  const p5 = parity32((cwLo & P5_LO) ^ (cwHi & P5_HI));

  cwLo = (cwLo | p0 | (p1 << 1) | (p2 << 3) | (p3 << 7) | (p4 << 15) | (p5 << 31)) >>> 0;
  return BigInt(cwHi * TWO_POW_32 + cwLo);
}

export interface HammingDecodeResult {
  data41: bigint;
  correctedBitPosition: number | null;
}

export function hammingDecode47(codeword47: bigint): HammingDecodeResult {
  if (typeof codeword47 !== "bigint" || codeword47 < 0n || codeword47 > CODEWORD_MASK) {
    throw new SpectralGapV2Error("Hamming(47,41) codeword must be a 47-bit unsigned bigint.");
  }
  const n = Number(codeword47);
  let cwLo = n >>> 0;
  let cwHi = Math.floor(n / TWO_POW_32);

  const syndrome =
    parity32((cwLo & P0_LO) ^ (cwHi & P0_HI)) |
    (parity32((cwLo & P1_LO) ^ (cwHi & P1_HI)) << 1) |
    (parity32((cwLo & P2_LO) ^ (cwHi & P2_HI)) << 2) |
    (parity32((cwLo & P3_LO) ^ (cwHi & P3_HI)) << 3) |
    (parity32((cwLo & P4_LO) ^ (cwHi & P4_HI)) << 4) |
    (parity32((cwLo & P5_LO) ^ (cwHi & P5_HI)) << 5);

  if (syndrome > HUB_CODEWORD_BITS) {
    throw new SpectralGapV2Error(`Uncorrectable multi-bit error detected in Hamming(47,41) codeword (syndrome ${syndrome}).`);
  }
  if (syndrome > 0) {
    const bit = syndrome - 1;
    if (bit < 32) cwLo = (cwLo ^ (1 << bit)) >>> 0;
    else cwHi = (cwHi ^ (1 << (bit - 32))) >>> 0;
  }

  const dLo =
    (((cwLo >>> 2) & 0x1) |
      ((cwLo >>> 3) & 0xe) |
      ((cwLo >>> 4) & 0x7f0) |
      ((cwLo >>> 5) & 0x3fff800) |
      ((cwHi & 0x3f) << 26)) >>>
    0;
  const dHi = (cwHi >>> 6) & 0x1ff;
  return {
    data41: BigInt(dHi * TWO_POW_32 + dLo),
    correctedBitPosition: syndrome > 0 ? syndrome : null,
  };
}

// ── Variable Squeezing Profiles (r = 0, 1, 2) & BCH(47, 35, t = 2) ───────
// Classical deterministic bit-budget reallocation inside the 47 interior bits
// of Q51 (Bridge #33, #34, #35) — NOT physical quantum squeezing:
//   r = 0 (Coherent):      47 payload bits,  0 local parity bits (0-bit correction)
//   r = 1 (Standard):      41 payload bits,  6 Hamming(47,41) parity bits (1-bit SEC, legacy WLS_SPECTRAL_GAP/2)
//   r = 2 (Deep Squeezed): 35 payload bits, 12 BCH(47,35,t=2) parity bits (2-bit DEC, fail-closed on uncorrectable)

export type Q51SqueezingLevel = 0 | 1 | 2;

export interface Q51SqueezingDescriptor {
  readonly r: Q51SqueezingLevel;
  readonly name: "coherent" | "standard" | "deep_squeezed";
  readonly payloadBits: 47 | 41 | 35;
  readonly parityBits: 0 | 6 | 12;
  readonly codewordBits: typeof HUB_CODEWORD_BITS;
  readonly correctableBits: 0 | 1 | 2;
  readonly maxPayload: bigint;
  readonly legacyCompatible: boolean;
}

export const Q51_SQUEEZING_PROFILES: Readonly<Record<Q51SqueezingLevel, Q51SqueezingDescriptor>> = Object.freeze({
  0: Object.freeze({
    r: 0,
    name: "coherent",
    payloadBits: 47,
    parityBits: 0,
    codewordBits: HUB_CODEWORD_BITS,
    correctableBits: 0,
    maxPayload: CODEWORD_MASK,
    legacyCompatible: false,
  }),
  1: Object.freeze({
    r: 1,
    name: "standard",
    payloadBits: 41,
    parityBits: 6,
    codewordBits: HUB_CODEWORD_BITS,
    correctableBits: 1,
    maxPayload: DATA_41_MASK,
    legacyCompatible: true,
  }),
  2: Object.freeze({
    r: 2,
    name: "deep_squeezed",
    payloadBits: 35,
    parityBits: 12,
    codewordBits: HUB_CODEWORD_BITS,
    correctableBits: 2,
    maxPayload: DATA_35_MASK,
    legacyCompatible: false,
  }),
});

export function isQ51SqueezingLevel(r: unknown): r is Q51SqueezingLevel {
  return r === 0 || r === 1 || r === 2;
}

export function getQ51SqueezingDescriptor(r: number): Q51SqueezingDescriptor {
  if (!isQ51SqueezingLevel(r)) {
    throw new SpectralGapV2Error(
      `Unsupported Q51 squeezing profile r=${String(r)}; expected 0, 1, or 2.`,
    );
  }
  return Q51_SQUEEZING_PROFILES[r];
}

// Shortened binary BCH(47, 35, t = 2) derived from primitive narrow-sense BCH(63, 51, t = 2)
// over GF(2^6) with m_1(x) = x^6 + x + 1 (0x43) and m_3(x) = x^6 + x^4 + x^2 + x + 1 (0x57).
// Generator polynomial g(x) = m_1(x) * m_3(x) = x^12 + x^10 + x^8 + x^5 + x^4 + x^3 + 1 (0x1539).
// Systematic 47-bit layout: bits 46..12 = data35, bits 11..0 = parity12 = (data35 * x^12) mod g(x).
// Guaranteed d_min >= 5: all 1 + 47 + 1081 = 1129 error patterns of weight <= 2 have unique syndromes;
// the remaining 2967 of 4096 syndromes are marked 0xffff and fail closed immediately.
const BCH47_GENERATOR = 0x1539;
const BCH47_UNCORRECTABLE = 0xffff;
const BCH47_H_LO = new Uint32Array(HUB_DEEP_SQUEEZED_PARITY_BITS);
const BCH47_H_HI = new Uint32Array(HUB_DEEP_SQUEEZED_PARITY_BITS);
const BCH47_SYNDROME_TABLE = new Uint16Array(1 << HUB_DEEP_SQUEEZED_PARITY_BITS);

(() => {
  const bitSyndrome = new Uint16Array(HUB_CODEWORD_BITS);
  let rem = 1;
  for (let bit = 0; bit < HUB_CODEWORD_BITS; bit++) {
    bitSyndrome[bit] = rem;
    for (let s = 0; s < HUB_DEEP_SQUEEZED_PARITY_BITS; s++) {
      if (((rem >>> s) & 1) !== 0) {
        if (bit < 32) BCH47_H_LO[s] = (BCH47_H_LO[s] | (1 << bit)) >>> 0;
        else BCH47_H_HI[s] = (BCH47_H_HI[s] | (1 << (bit - 32))) >>> 0;
      }
    }
    rem <<= 1;
    if ((rem & 0x1000) !== 0) rem ^= BCH47_GENERATOR;
  }

  BCH47_SYNDROME_TABLE.fill(BCH47_UNCORRECTABLE);
  BCH47_SYNDROME_TABLE[0] = 0;
  for (let i = 0; i < HUB_CODEWORD_BITS; i++) {
    BCH47_SYNDROME_TABLE[bitSyndrome[i]] = (1 << 12) | i;
  }
  for (let i = 0; i < HUB_CODEWORD_BITS; i++) {
    const si = bitSyndrome[i];
    for (let j = i + 1; j < HUB_CODEWORD_BITS; j++) {
      BCH47_SYNDROME_TABLE[si ^ bitSyndrome[j]] = (2 << 12) | (j << 6) | i;
    }
  }
})();

function bch47SyndromeParts(cwLo: number, cwHi: number): number {
  let syn = 0;
  for (let s = 0; s < HUB_DEEP_SQUEEZED_PARITY_BITS; s++) {
    if (parity32((cwLo & BCH47_H_LO[s]) ^ (cwHi & BCH47_H_HI[s])) !== 0) {
      syn |= 1 << s;
    }
  }
  return syn;
}

/**
 * Encodes a 35-bit unsigned payload into a systematic 47-bit `BCH(47, 35, t = 2)`
 * double-error-correcting codeword (`r = 2` deep-squeezed profile).
 */
export function bchEncode35(data35: bigint): bigint {
  if (typeof data35 !== "bigint" || data35 < 0n || data35 > DATA_35_MASK) {
    throw new SpectralGapV2Error("BCH(47,35) input must be a 35-bit unsigned bigint.");
  }
  const n = Number(data35);
  const dLo = n >>> 0;
  const dHi = Math.floor(n / TWO_POW_32);
  const shiftedLo = (dLo << 12) >>> 0;
  const shiftedHi = ((dLo >>> 20) | (dHi << 12)) & 0x7fff;
  const parity12 = bch47SyndromeParts(shiftedLo, shiftedHi);
  const cwLo = (shiftedLo | parity12) >>> 0;
  return BigInt(shiftedHi * TWO_POW_32 + cwLo);
}

export interface BchDecodeResult {
  readonly data35: bigint;
  /** 1-based bit positions (1..47) repaired by BCH(47,35,t=2), sorted ascending. */
  readonly correctedBitPositions: readonly number[];
}

/**
 * Decodes a 47-bit `BCH(47, 35, t = 2)` codeword, repairing 0, 1, or 2 bit flips
 * across all 47 bits and failing closed on any uncorrectable multi-bit syndrome.
 */
export function bchDecode47(codeword47: bigint): BchDecodeResult {
  if (typeof codeword47 !== "bigint" || codeword47 < 0n || codeword47 > CODEWORD_MASK) {
    throw new SpectralGapV2Error("BCH(47,35) codeword must be a 47-bit unsigned bigint.");
  }
  const n = Number(codeword47);
  let cwLo = n >>> 0;
  let cwHi = Math.floor(n / TWO_POW_32);

  const syndrome = bch47SyndromeParts(cwLo, cwHi);
  const entry = BCH47_SYNDROME_TABLE[syndrome];
  if (entry === BCH47_UNCORRECTABLE) {
    throw new SpectralGapV2Error(
      `Uncorrectable multi-bit error detected in BCH(47,35) codeword (syndrome 0x${syndrome.toString(16)}).`,
    );
  }

  const errCount = entry >>> 12;
  const correctedBitPositions: number[] = [];
  if (errCount >= 1) {
    const bit0 = entry & 0x3f;
    if (bit0 < 32) cwLo = (cwLo ^ (1 << bit0)) >>> 0;
    else cwHi = (cwHi ^ (1 << (bit0 - 32))) >>> 0;
    correctedBitPositions.push(bit0 + 1);
  }
  if (errCount === 2) {
    const bit1 = (entry >>> 6) & 0x3f;
    if (bit1 < 32) cwLo = (cwLo ^ (1 << bit1)) >>> 0;
    else cwHi = (cwHi ^ (1 << (bit1 - 32))) >>> 0;
    correctedBitPositions.push(bit1 + 1);
  }

  const dLo = ((cwLo >>> 12) | ((cwHi & 0xfff) << 20)) >>> 0;
  const dHi = (cwHi >>> 12) & 0x7;
  return {
    data35: BigInt(dHi * TWO_POW_32 + dLo),
    correctedBitPositions: Object.freeze(correctedBitPositions),
  };
}

export interface UnpackedSqueezedHubWavelength {
  readonly profile: typeof Q51_SQUEEZING_PROFILE;
  readonly r: Q51SqueezingLevel;
  readonly laneId: HubActiveLaneId;
  readonly lane: HubLaneDescriptor;
  readonly payload: bigint;
  readonly payloadBits: 47 | 41 | 35;
  readonly parityBits: 0 | 6 | 12;
  readonly correctedBitPositions: readonly number[];
  readonly correctedBits: number;
  readonly rawCodeword47: bigint;
  readonly nm: number;
}

/**
 * Packs a 4-bit active lane ID and a variable-squeezing payload (`r = 0, 1, 2`)
 * into one exact 51-bit IEEE-754 binary64 Q51 wavelength:
 *   - `r = 0`: 47-bit payload,  0 parity bits (coherent / high-density)
 *   - `r = 1`: 41-bit payload,  6 Hamming(47,41) parity bits (bit-identical to `packHubWavelength`)
 *   - `r = 2`: 35-bit payload, 12 BCH(47,35,t=2) parity bits (2-bit error correction)
 *
 * Fails closed on reserved/invalid lanes, unsupported `r`, or out-of-range payloads.
 */
export function packSqueezedHubWavelength(
  laneId: HubActiveLaneId,
  payload: bigint,
  r: Q51SqueezingLevel = 1,
): number {
  if (!isActiveHubLaneId(laneId)) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  const desc = getQ51SqueezingDescriptor(r);
  if (typeof payload !== "bigint" || payload < 0n || payload > desc.maxPayload) {
    throw new SpectralGapV2Error(
      `Q51 squeezing profile r=${r} requires a ${desc.payloadBits}-bit unsigned bigint payload.`,
    );
  }
  if (r === 1) {
    return packHubWavelength(laneId, payload);
  }
  const codeword47 = r === 0 ? payload : bchEncode35(payload);
  return pack51BitsToWavelength((BigInt(laneId) << BigInt(HUB_CODEWORD_BITS)) | codeword47);
}

/**
 * Unpacks one 51-bit Q51 wavelength under negotiated squeezing profile `r = 0, 1, 2`.
 * Fails closed on off-grid wavelengths, reserved lanes, invalid `r`, or uncorrectable
 * multi-bit syndromes. `r = 1` delegates directly to `unpackHubWavelength` for exact
 * legacy compatibility.
 */
export function unpackSqueezedHubWavelength(
  nm: number,
  r: Q51SqueezingLevel = 1,
): UnpackedSqueezedHubWavelength {
  const desc = getQ51SqueezingDescriptor(r);
  if (r === 1) {
    const legacy = unpackHubWavelength(nm);
    const correctedBitPositions =
      legacy.correctedBitPosition !== null ? Object.freeze([legacy.correctedBitPosition]) : Object.freeze([]);
    return Object.freeze({
      profile: Q51_SQUEEZING_PROFILE,
      r: 1,
      laneId: legacy.laneId,
      lane: legacy.lane,
      payload: legacy.data41,
      payloadBits: 41,
      parityBits: 6,
      correctedBitPositions,
      correctedBits: correctedBitPositions.length,
      rawCodeword47: legacy.rawCodeword47,
      nm,
    });
  }

  const bits51 = unpackWavelengthTo51Bits(nm);
  const laneId = Number(bits51 >> BigInt(HUB_CODEWORD_BITS));
  const lane = LANE_BY_ID[laneId];
  if (!lane) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  const rawCodeword47 = bits51 & CODEWORD_MASK;

  if (r === 0) {
    return Object.freeze({
      profile: Q51_SQUEEZING_PROFILE,
      r: 0,
      laneId: lane.id,
      lane,
      payload: rawCodeword47,
      payloadBits: desc.payloadBits,
      parityBits: desc.parityBits,
      correctedBitPositions: Object.freeze([]),
      correctedBits: 0,
      rawCodeword47,
      nm,
    });
  }

  const decoded = bchDecode47(rawCodeword47);
  return Object.freeze({
    profile: Q51_SQUEEZING_PROFILE,
    r: 2,
    laneId: lane.id,
    lane,
    payload: decoded.data35,
    payloadBits: desc.payloadBits,
    parityBits: desc.parityBits,
    correctedBitPositions: decoded.correctedBitPositions,
    correctedBits: decoded.correctedBitPositions.length,
    rawCodeword47,
    nm,
  });
}

// ── Zero-Allocation 32-bit (lo, hi) Pack / Unpack Primitives ─────────────

/**
 * Packs a 4-bit active lane ID and a 41-bit payload split into 32-bit `(dLo, dHi)`
 * directly into an exact 51-bit IEEE-754 binary64 wavelength with zero BigInt allocations.
 */
export function packHubWavelengthFromParts(
  laneId: HubActiveLaneId,
  dLo: number,
  dHi: number,
): number {
  if (!isActiveHubLaneId(laneId)) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }
  const uLo = dLo >>> 0;
  const uHi = dHi & 0x1ff;
  let cwLo =
    (((uLo & 0x1) << 2) |
      ((uLo & 0xe) << 3) |
      ((uLo & 0x7f0) << 4) |
      ((uLo & 0x3fff800) << 5)) >>>
    0;
  const cwHi = ((uLo >>> 26) | (uHi << 6)) & 0x7fff;

  const p0 = parity32((cwLo & P0_LO) ^ (cwHi & P0_HI));
  const p1 = parity32((cwLo & P1_LO) ^ (cwHi & P1_HI));
  const p2 = parity32((cwLo & P2_LO) ^ (cwHi & P2_HI));
  const p3 = parity32((cwLo & P3_LO) ^ (cwHi & P3_HI));
  const p4 = parity32((cwLo & P4_LO) ^ (cwHi & P4_HI));
  const p5 = parity32((cwLo & P5_LO) ^ (cwHi & P5_HI));

  cwLo = (cwLo | p0 | (p1 << 1) | (p2 << 3) | (p3 << 7) | (p4 << 15) | (p5 << 31)) >>> 0;

  const bin = (laneId << 3) | (cwHi >>> 12);
  const gapValue = (cwHi & 0xfff) * TWO_POW_32 + cwLo;
  return CE_TABLE[bin] + gapValue * SPECTRAL_GAP_SUB_STEP_NM;
}

/**
 * Unpacks and validates one 51-bit Hub wavelength into 4 consecutive `Uint32Array`
 * slots at `out[offset..offset+3]` with zero heap or BigInt allocations:
 *   out[offset + 0] = laneId (active lane 0..5 or 15)
 *   out[offset + 1] = data41Lo (bits 0..31)
 *   out[offset + 2] = data41Hi (bits 32..40)
 *   out[offset + 3] = correctedBitPosition (0 if clean, 1..47 if single-bit repaired)
 */
export function decodeHubWavelengthInto(nm: number, out: Uint32Array, offset = 0): void {
  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    throw new SpectralGapError("Wavelength must be a finite number in [380, 780) nm.");
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralGapError("Wavelength falls outside the 128 CE bins.");
  }
  const scaled = (nm - CE_TABLE[bin]) * SUB_STEP_INV;
  if (!Number.isFinite(scaled) || !Number.isInteger(scaled) || scaled < 0 || scaled >= SUB_STATES_NUM) {
    throw new SpectralGapError("Wavelength does not sit on an exact 44-bit spectral-gap grid point.");
  }

  const laneId = bin >>> 3;
  if (LANE_BY_ID[laneId] === undefined) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }

  let cwLo = scaled >>> 0;
  let cwHi = ((bin & 7) << 12) | Math.floor(scaled / TWO_POW_32);

  const syndrome =
    parity32((cwLo & P0_LO) ^ (cwHi & P0_HI)) |
    (parity32((cwLo & P1_LO) ^ (cwHi & P1_HI)) << 1) |
    (parity32((cwLo & P2_LO) ^ (cwHi & P2_HI)) << 2) |
    (parity32((cwLo & P3_LO) ^ (cwHi & P3_HI)) << 3) |
    (parity32((cwLo & P4_LO) ^ (cwHi & P4_HI)) << 4) |
    (parity32((cwLo & P5_LO) ^ (cwHi & P5_HI)) << 5);

  if (syndrome > HUB_CODEWORD_BITS) {
    throw new SpectralGapV2Error(`Uncorrectable multi-bit error detected in Hamming(47,41) codeword (syndrome ${syndrome}).`);
  }
  if (syndrome > 0) {
    const bit = syndrome - 1;
    if (bit < 32) cwLo = (cwLo ^ (1 << bit)) >>> 0;
    else cwHi = (cwHi ^ (1 << (bit - 32))) >>> 0;
  }

  out[offset] = laneId;
  out[offset + 1] =
    (((cwLo >>> 2) & 0x1) |
      ((cwLo >>> 3) & 0xe) |
      ((cwLo >>> 4) & 0x7f0) |
      ((cwLo >>> 5) & 0x3fff800) |
      ((cwHi & 0x3f) << 26)) >>>
    0;
  out[offset + 2] = (cwHi >>> 6) & 0x1ff;
  out[offset + 3] = syndrome;
}

/**
 * Non-throwing fast path for Reed-Solomon decoding: validates `nm` against
 * `expectedLaneId` and writes `(dLo, dHi)` into `outLo[index]` / `outHi[index]`.
 * Returns `0` if clean, `1` if Hamming(47,41) repaired 1 bit, or `-1` if erased/invalid.
 */
export function tryDecodeHubWavelengthForLane(
  nm: unknown,
  expectedLaneId: HubActiveLaneId,
  outLo: Uint32Array,
  outHi: Uint32Array,
  index: number,
): -1 | 0 | 1 {
  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    return -1;
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) return -1;
  if ((bin >>> 3) !== expectedLaneId) return -1;
  const scaled = (nm - CE_TABLE[bin]) * SUB_STEP_INV;
  if (!Number.isFinite(scaled) || !Number.isInteger(scaled) || scaled < 0 || scaled >= SUB_STATES_NUM) {
    return -1;
  }

  let cwLo = scaled >>> 0;
  let cwHi = ((bin & 7) << 12) | Math.floor(scaled / TWO_POW_32);

  const syndrome =
    parity32((cwLo & P0_LO) ^ (cwHi & P0_HI)) |
    (parity32((cwLo & P1_LO) ^ (cwHi & P1_HI)) << 1) |
    (parity32((cwLo & P2_LO) ^ (cwHi & P2_HI)) << 2) |
    (parity32((cwLo & P3_LO) ^ (cwHi & P3_HI)) << 3) |
    (parity32((cwLo & P4_LO) ^ (cwHi & P4_HI)) << 4) |
    (parity32((cwLo & P5_LO) ^ (cwHi & P5_HI)) << 5);

  if (syndrome > HUB_CODEWORD_BITS) return -1;
  if (syndrome > 0) {
    const bit = syndrome - 1;
    if (bit < 32) cwLo = (cwLo ^ (1 << bit)) >>> 0;
    else cwHi = (cwHi ^ (1 << (bit - 32))) >>> 0;
  }

  outLo[index] =
    (((cwLo >>> 2) & 0x1) |
      ((cwLo >>> 3) & 0xe) |
      ((cwLo >>> 4) & 0x7f0) |
      ((cwLo >>> 5) & 0x3fff800) |
      ((cwHi & 0x3f) << 26)) >>>
    0;
  outHi[index] = (cwHi >>> 6) & 0x1ff;
  return syndrome > 0 ? 1 : 0;
}

export const HUB_STRUCTURAL_STATUS = Object.freeze({
  OK: 0,
  NON_FINITE_OR_OUT_OF_RANGE: 1,
  OFF_GRID: 2,
  RESERVED_LANE: 3,
  BAD_SYNDROME: 4,
} as const);

export type HubStructuralStatus =
  (typeof HUB_STRUCTURAL_STATUS)[keyof typeof HUB_STRUCTURAL_STATUS];

/**
 * O(1) zero-allocation structural probe for Claim #18 pre-filtering.
 * Validates Q51 grid membership, active lane bitmask, and Hamming(47,41)
 * syndrome without throwing or allocating BigInts, writing 4 `Int32Array` slots:
 *   out[offset + 0] = bin (0..127, or -1 if out of range)
 *   out[offset + 1] = laneId (0..15, or -1 if out of range)
 *   out[offset + 2] = syndrome (0..63, or -1 if not reached)
 *   out[offset + 3] = isVacuumHeartbeat (1 if exact gapValue=0 heartbeat, else 0)
 *
 * Returns a `HUB_STRUCTURAL_STATUS` code (`0` when structurally valid).
 * Strictly a pre-filter — NEVER replaces SHA-256, ML-DSA-65, X-Wing, or AES-256-GCM.
 */
export function inspectHubWavelengthStructuralInto(
  nm: unknown,
  out: Int32Array,
  offset = 0,
): HubStructuralStatus {
  out[offset] = -1;
  out[offset + 1] = -1;
  out[offset + 2] = -1;
  out[offset + 3] = 0;

  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    return HUB_STRUCTURAL_STATUS.NON_FINITE_OR_OUT_OF_RANGE;
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    return HUB_STRUCTURAL_STATUS.NON_FINITE_OR_OUT_OF_RANGE;
  }
  const laneId = bin >>> 3;
  out[offset] = bin;
  out[offset + 1] = laneId;

  const scaled = (nm - CE_TABLE[bin]) * SUB_STEP_INV;
  if (!Number.isFinite(scaled) || !Number.isInteger(scaled) || scaled < 0 || scaled >= SUB_STATES_NUM) {
    return HUB_STRUCTURAL_STATUS.OFF_GRID;
  }

  if ((Q51_LANE_CAPABILITY_MASKS[laneId] & Q51_CAPABILITY_BITS.ACTIVE) === 0) {
    return HUB_STRUCTURAL_STATUS.RESERVED_LANE;
  }

  const cwLo = scaled >>> 0;
  const cwHi = ((bin & 7) << 12) | Math.floor(scaled / TWO_POW_32);

  const syndrome =
    parity32((cwLo & P0_LO) ^ (cwHi & P0_HI)) |
    (parity32((cwLo & P1_LO) ^ (cwHi & P1_HI)) << 1) |
    (parity32((cwLo & P2_LO) ^ (cwHi & P2_HI)) << 2) |
    (parity32((cwLo & P3_LO) ^ (cwHi & P3_HI)) << 3) |
    (parity32((cwLo & P4_LO) ^ (cwHi & P4_HI)) << 4) |
    (parity32((cwLo & P5_LO) ^ (cwHi & P5_HI)) << 5);

  out[offset + 2] = syndrome;
  if (syndrome > HUB_CODEWORD_BITS) {
    return HUB_STRUCTURAL_STATUS.BAD_SYNDROME;
  }

  out[offset + 3] = (bin & 7) === 0 && scaled === 0 ? 1 : 0;
  return HUB_STRUCTURAL_STATUS.OK;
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
  if (typeof data41 !== "bigint" || data41 < 0n || data41 > DATA_41_MASK) {
    throw new SpectralGapV2Error("Hamming(47,41) input must be a 41-bit unsigned bigint.");
  }
  const n = Number(data41);
  return packHubWavelengthFromParts(laneId, n >>> 0, Math.floor(n / TWO_POW_32));
}

/**
 * Unpacks one 51-bit Hub wavelength, verifies the 4-bit lane header is active
 * (fail-closed on reserved lanes 6..14), and runs Hamming(47,41) verification/recovery.
 */
export function unpackHubWavelength(nm: number): UnpackedHubWavelength {
  if (typeof nm !== "number" || !Number.isFinite(nm) || nm < NM_MIN || nm >= NM_MAX) {
    throw new SpectralGapError("Wavelength must be a finite number in [380, 780) nm.");
  }
  const bin = Math.floor((nm - NM_MIN) / CE_STEP_NM);
  if (bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new SpectralGapError("Wavelength falls outside the 128 CE bins.");
  }
  const scaled = (nm - CE_TABLE[bin]) * SUB_STEP_INV;
  if (!Number.isFinite(scaled) || !Number.isInteger(scaled) || scaled < 0 || scaled >= SUB_STATES_NUM) {
    throw new SpectralGapError("Wavelength does not sit on an exact 44-bit spectral-gap grid point.");
  }

  const laneId = bin >>> 3;
  const lane = LANE_BY_ID[laneId];
  if (!lane) {
    throw new SpectralGapV2Error(`Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`);
  }

  const origLo = scaled >>> 0;
  const origHi = ((bin & 7) << 12) | Math.floor(scaled / TWO_POW_32);
  let cwLo = origLo;
  let cwHi = origHi;

  const syndrome =
    parity32((cwLo & P0_LO) ^ (cwHi & P0_HI)) |
    (parity32((cwLo & P1_LO) ^ (cwHi & P1_HI)) << 1) |
    (parity32((cwLo & P2_LO) ^ (cwHi & P2_HI)) << 2) |
    (parity32((cwLo & P3_LO) ^ (cwHi & P3_HI)) << 3) |
    (parity32((cwLo & P4_LO) ^ (cwHi & P4_HI)) << 4) |
    (parity32((cwLo & P5_LO) ^ (cwHi & P5_HI)) << 5);

  if (syndrome > HUB_CODEWORD_BITS) {
    throw new SpectralGapV2Error(`Uncorrectable multi-bit error detected in Hamming(47,41) codeword (syndrome ${syndrome}).`);
  }
  if (syndrome > 0) {
    const bit = syndrome - 1;
    if (bit < 32) cwLo = (cwLo ^ (1 << bit)) >>> 0;
    else cwHi = (cwHi ^ (1 << (bit - 32))) >>> 0;
  }

  const dLo =
    (((cwLo >>> 2) & 0x1) |
      ((cwLo >>> 3) & 0xe) |
      ((cwLo >>> 4) & 0x7f0) |
      ((cwLo >>> 5) & 0x3fff800) |
      ((cwHi & 0x3f) << 26)) >>>
    0;
  const dHi = (cwHi >>> 6) & 0x1ff;

  return {
    profile: SPECTRAL_GAP_V2_PROFILE,
    laneId: lane.id,
    lane,
    data41: BigInt(dHi * TWO_POW_32 + dLo),
    correctedBitPosition: syndrome > 0 ? syndrome : null,
    rawCodeword47: BigInt(origHi * TWO_POW_32 + origLo),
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
  wavelengths: readonly number[] | Float64Array,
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
    wavelengths: Array.from(wavelengths),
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

export function decodeHubKeyCheck(wavelengths: readonly number[] | Float64Array): {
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
