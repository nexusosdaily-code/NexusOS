// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

/**
 * Hardened in-memory storage of a strong (r = 2) Q51 word.
 *
 * A Q51 wavelength keeps its bits in a binary64 float, where one damaged bit can
 * change several Q51 bits. This layout stores the 51-bit word itself, so one
 * damaged stored bit stays one damaged bit. Layout of the 64-bit word:
 *
 *   bits  0..50  Q51 word (4-bit lane, 47-bit BCH codeword)
 *   bits 51..54  lane copy
 *   bits 55..58  second lane copy
 *   bit  59      parity of the 47-bit codeword
 *   bits 60..63  zero
 *
 * With one or two damaged bits the original is returned or the word is refused.
 * Three or more damaged bits are NOT covered. This is error detection for
 * accidental damage, not encryption or authentication.
 */

import { pack51BitsToWavelength, unpackWavelengthTo51Bits } from "./wls-spectral-gap";
import {
  SpectralGapV2Error,
  packSqueezedHubWavelength,
  unpackSqueezedHubWavelength,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";

export const Q51_HARDENED_STORE_PROFILE = "WLS_Q51_HARDENED_STORE/1" as const;

const WORD_MASK = (1n << 51n) - 1n;
const CODEWORD_MASK = (1n << 47n) - 1n;

function parity(value: bigint): bigint {
  let bit = 0n;
  for (let rest = value; rest > 0n; rest >>= 1n) bit ^= rest & 1n;
  return bit;
}

/** Seals an active lane and a 35-bit payload into one hardened 64-bit word. */
export function sealQ51Hardened(laneId: HubActiveLaneId, payload35: bigint): bigint {
  const word = unpackWavelengthTo51Bits(packSqueezedHubWavelength(laneId, payload35, 2));
  const lane = word >> 47n;
  return word | (lane << 51n) | (lane << 55n) | (parity(word & CODEWORD_MASK) << 59n);
}

/** Opens a hardened word, repairing what it safely can and refusing otherwise. */
export function openQ51Hardened(stored: bigint): {
  readonly laneId: HubActiveLaneId;
  readonly payload: bigint;
  readonly correctedBits: number;
} {
  if (typeof stored !== "bigint" || stored < 0n || stored >> 64n !== 0n) {
    throw new SpectralGapV2Error("A hardened Q51 word is an unsigned 64-bit bigint.");
  }
  const word = stored & WORD_MASK;
  const lane = word >> 47n;
  if (((stored >> 51n) & 15n) !== lane || ((stored >> 55n) & 15n) !== lane || stored >> 60n !== 0n) {
    throw new SpectralGapV2Error("Hardened Q51 word refused: lane copy or reserved bit differs.");
  }
  const decoded = unpackSqueezedHubWavelength(pack51BitsToWavelength(word), 2);
  // Each repaired bit flips the parity once; any other difference means more damage.
  if ((parity(word & CODEWORD_MASK) ^ ((stored >> 59n) & 1n)) !== BigInt(decoded.correctedBits & 1)) {
    throw new SpectralGapV2Error("Hardened Q51 word refused: parity check failed.");
  }
  return Object.freeze({ laneId: decoded.laneId, payload: decoded.payload, correctedBits: decoded.correctedBits });
}
