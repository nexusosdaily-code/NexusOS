// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

/**
 * Q51 lane hardening (`WLS_LANE_BOUND/1`).
 *
 * Binds every symbol of an item to its lane with a public per-lane, per-position
 * pattern, and adds two whole-item check symbols. Data from another lane, or with
 * only its lane label rewritten, then fails to decode.
 *
 * This is not encryption or authentication: the pattern is public, so a sender who
 * follows it is accepted. Stopping a deliberate forger needs a secret key.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import {
  decodeHubWavelengthInto,
  packHubWavelengthFromParts,
  type HubActiveLaneId,
} from "./wls-spectral-gap-v2";

export const LANE_CHECK_SYMBOLS = 2;

const UTF8 = new TextEncoder();
const patterns = new Map<number, [number, number]>();
const scratch = new Uint32Array(4);

/** The low 41 bits of eight digest bytes, as [low 32, high 9]. */
function parts41(digest: Uint8Array, at: number): [number, number] {
  const view = new DataView(digest.buffer, digest.byteOffset + at, 8);
  return [view.getUint32(0, true), view.getUint32(4, true) & 0x1ff];
}

function pattern(laneId: number, index: number): [number, number] {
  const key = index * 16 + laneId;
  let found = patterns.get(key);
  if (!found) {
    found = parts41(sha256(UTF8.encode(`WLS_LANE_BOUND/1|${laneId}:${index}`)), 0);
    patterns.set(key, found);
  }
  return found;
}

/**
 * Applies (or, run again, removes) the lane pattern in place. A symbol that cannot
 * be read on this lane becomes NaN, which Reed-Solomon recovery treats as missing.
 * Returns the number of single-bit repairs made while reading.
 */
export function applyLanePattern(laneId: HubActiveLaneId, symbols: Float64Array): number {
  let repaired = 0;
  for (let i = 0; i < symbols.length; i++) {
    try {
      decodeHubWavelengthInto(symbols[i], scratch, 0);
    } catch {
      symbols[i] = NaN;
      continue;
    }
    if (scratch[0] !== laneId) {
      symbols[i] = NaN;
      continue;
    }
    if (scratch[3] !== 0) repaired++;
    const [lo, hi] = pattern(laneId, i);
    symbols[i] = packHubWavelengthFromParts(laneId, (scratch[1] ^ lo) >>> 0, scratch[2] ^ hi);
  }
  return repaired;
}

/** Lane numbers for items that carry a short check instead of hardened stripes. */
export const LANE_TAG_LANES = Object.freeze({ MESSAGING: 1, WAVE_VAULT: 4, RECEIPT: 5, CALL: 3, LIVESTREAM: 6 } as const);

/**
 * A short lane check: a fingerprint bound to the lane number, the item kind and its
 * bytes. It detects a mismatch but cannot repair one. Public method, not a signature.
 */
export function laneTag(laneId: number, kind: string, content: string): string {
  const digest = sha256(UTF8.encode(`WLS_LANE_TAG/1|${laneId}|${kind}|${content}`));
  return Array.from(digest.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * False only when a check is present and does not match. An item without one comes
 * from an older sender and is accepted as before.
 */
export function passesLane(laneId: number, kind: string, content: string, tag: unknown): boolean {
  return tag === undefined || tag === null || tag === laneTag(laneId, kind, content);
}

/** The two check values for one item: lane, its framing fields and its bytes. */
export function laneCheckParts(laneId: HubActiveLaneId, context: string, bytes: Uint8Array): [number, number][] {
  const hash = sha256.create();
  hash.update(UTF8.encode(`WLS_LANE_ITEM/1|${laneId}|${context}|${bytes.byteLength}|`));
  hash.update(bytes);
  const digest = hash.digest();
  return [parts41(digest, 0), parts41(digest, 8)];
}
