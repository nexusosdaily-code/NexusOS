// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Append-Only Merkle Key Transparency Log (`WLS_KEY_TRANSPARENCY/1`).
 *
 * Implements RFC 6962-style domain-separated SHA-256 Merkle trees for
 * public-key directory transparency with:
 * - Exact binding between each 256-bit `kemKeyId` and its 6-wavelength
 *   `WLS_SPECTRAL_GAP/1` key-check encoding (`encodeKeyCheckToSpectralGap`).
 * - O(log N) Merkle inclusion proofs (`buildInclusionProof` / `verifyInclusionProof`).
 * - O(log N) append-only consistency proofs (`buildConsistencyProof` / `verifyConsistencyProof`)
 *   proving a newer Tree Head strictly extends an older Tree Head without
 *   rewriting, deleting, or backdating prior key records.
 * - Zero Node-only dependencies (pure Web Crypto SHA-256), so identical logic
 *   runs offline inside `wls-verify.live` with zero cookies and zero network calls.
 *
 * Honest security boundary:
 * - Offline verification proves cryptographic inclusion and append-only
 *   consistency between two observed tree heads.
 * - Detecting split-view equivocation across different users still requires
 *   comparing signed tree heads out of band or via independent peer witnesses.
 */

import {
  decodeKeyCheckFromSpectralGap,
  encodeKeyCheckToSpectralGap,
} from "./wls-spectral-gap";

export const KEY_TRANSPARENCY_PROFILE = "WLS_KEY_TRANSPARENCY/1" as const;
export const KEY_TRANSPARENCY_STH_PROFILE = "WLS_KEY_TRANSPARENCY_STH/1" as const;
export const KEY_TRANSPARENCY_BUNDLE_PROFILE = "WLS_KEY_TRANSPARENCY_BUNDLE/1" as const;

const UTF8 = new TextEncoder();
const HEX_64 = /^[0-9a-f]{64}$/;
const LEAF_PREFIX = new Uint8Array([0x00]);
const NODE_PREFIX = new Uint8Array([0x01]);

export interface KeyTransparencyEntry {
  readonly profile: typeof KEY_TRANSPARENCY_PROFILE;
  readonly sequence: number;
  readonly accountAddress: string;
  readonly kemKeyId: string;
  readonly signerKeyId: string;
  readonly publishedAt: string;
  readonly spectralKeyCheck: readonly number[];
}

export interface KeyTransparencyTreeHead {
  readonly profile: typeof KEY_TRANSPARENCY_STH_PROFILE;
  readonly treeSize: number;
  readonly rootHash: string;
  readonly issuedAt: string;
}

export interface KeyTransparencyInclusionProof {
  readonly leafIndex: number;
  readonly treeSize: number;
  readonly leafHash: string;
  readonly auditPath: readonly string[];
}

export interface KeyTransparencyConsistencyProof {
  readonly firstSize: number;
  readonly secondSize: number;
  readonly proofNodes: readonly string[];
}

export interface KeyTransparencyBundle {
  readonly profile: typeof KEY_TRANSPARENCY_BUNDLE_PROFILE;
  readonly entry: KeyTransparencyEntry;
  readonly inclusionProof: KeyTransparencyInclusionProof;
  readonly previousHead?: KeyTransparencyTreeHead;
  readonly currentHead: KeyTransparencyTreeHead;
  readonly consistencyProof?: KeyTransparencyConsistencyProof;
  readonly synthetic?: boolean;
}

export interface KeyTransparencyVerificationResult {
  readonly ok: boolean;
  readonly spectralKeyCheckOk: boolean;
  readonly inclusionOk: boolean;
  readonly consistencyOk: boolean | null;
  readonly leafHash: string | null;
  readonly errors: readonly string[];
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.toLowerCase();
  if (!HEX_64.test(normalized)) {
    throw new Error("Expected a 64-character lowercase hex SHA-256 hash.");
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function sha256Hex(parts: readonly Uint8Array[]): Promise<string> {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    buf.set(part, offset);
    offset += part.byteLength;
  }
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return bytesToHex(new Uint8Array(digest));
}

function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/** Validates entry shape and exact `kemKeyId` ↔ 6-wavelength `WLS_SPECTRAL_GAP/1` binding. */
export function validateKeyTransparencyEntry(entry: KeyTransparencyEntry): string[] {
  const errors: string[] = [];
  if (!entry || typeof entry !== "object") {
    return ["Entry must be an object."];
  }
  if (entry.profile !== KEY_TRANSPARENCY_PROFILE) {
    errors.push(`Unexpected entry profile: ${String((entry as { profile?: unknown }).profile)}.`);
  }
  if (!Number.isInteger(entry.sequence) || entry.sequence < 0) {
    errors.push("Entry sequence must be a non-negative integer.");
  }
  if (typeof entry.accountAddress !== "string" || entry.accountAddress.trim().length === 0) {
    errors.push("Entry accountAddress must be a non-empty string.");
  }
  if (typeof entry.kemKeyId !== "string" || !HEX_64.test(entry.kemKeyId)) {
    errors.push("Entry kemKeyId must be a 64-character lowercase hex SHA-256 digest.");
  }
  if (typeof entry.signerKeyId !== "string" || !HEX_64.test(entry.signerKeyId)) {
    errors.push("Entry signerKeyId must be a 64-character lowercase hex SHA-256 digest.");
  }
  if (typeof entry.publishedAt !== "string" || Number.isNaN(Date.parse(entry.publishedAt))) {
    errors.push("Entry publishedAt must be a valid ISO-8601 timestamp.");
  }
  if (!Array.isArray(entry.spectralKeyCheck) || entry.spectralKeyCheck.length !== 6) {
    errors.push("Entry spectralKeyCheck must contain exactly 6 wavelengths.");
  } else if (HEX_64.test(entry.kemKeyId)) {
    try {
      const decoded = decodeKeyCheckFromSpectralGap(entry.spectralKeyCheck);
      if (decoded !== entry.kemKeyId) {
        errors.push("Entry spectralKeyCheck wavelengths do not decode to entry.kemKeyId.");
      }
    } catch (err) {
      errors.push(
        `Entry spectralKeyCheck failed fail-closed decoding: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return errors;
}

/** Canonical deterministic JSON serialization for leaf hashing (fixed key order). */
export function canonicalizeKeyTransparencyEntry(entry: KeyTransparencyEntry): Uint8Array {
  const canonical = JSON.stringify({
    profile: entry.profile,
    sequence: entry.sequence,
    accountAddress: entry.accountAddress,
    kemKeyId: entry.kemKeyId,
    signerKeyId: entry.signerKeyId,
    publishedAt: entry.publishedAt,
    spectralKeyCheck: entry.spectralKeyCheck,
  });
  return UTF8.encode(canonical);
}

/** Creates a validated entry with its deterministic 6-wavelength spectral key check. */
export function createKeyTransparencyEntry(input: {
  sequence: number;
  accountAddress: string;
  kemKeyId: string;
  signerKeyId: string;
  publishedAt: string;
}): KeyTransparencyEntry {
  const kemKeyId = input.kemKeyId.trim().toLowerCase();
  const signerKeyId = input.signerKeyId.trim().toLowerCase();
  const check = encodeKeyCheckToSpectralGap(kemKeyId);
  const entry: KeyTransparencyEntry = {
    profile: KEY_TRANSPARENCY_PROFILE,
    sequence: input.sequence,
    accountAddress: input.accountAddress.trim(),
    kemKeyId,
    signerKeyId,
    publishedAt: input.publishedAt,
    spectralKeyCheck: check.wavelengths,
  };
  const errs = validateKeyTransparencyEntry(entry);
  if (errs.length > 0) {
    throw new Error(errs.join(" "));
  }
  return entry;
}

/** RFC 6962 domain-separated leaf hash: `SHA-256(0x00 || canonicalEntryBytes)`. */
export async function hashTransparencyLeaf(entry: KeyTransparencyEntry): Promise<string> {
  return sha256Hex([LEAF_PREFIX, canonicalizeKeyTransparencyEntry(entry)]);
}

/** RFC 6962 domain-separated interior node hash: `SHA-256(0x01 || left || right)`. */
export async function hashTransparencyNode(leftHex: string, rightHex: string): Promise<string> {
  return sha256Hex([NODE_PREFIX, hexToBytes(leftHex), hexToBytes(rightHex)]);
}

/** Computes the RFC 6962 Merkle Tree Hash (MTH) over a slice of leaf hashes. */
export async function computeMerkleRootFromLeafHashes(leafHashes: readonly string[]): Promise<string> {
  if (leafHashes.length === 0) {
    return sha256Hex([]);
  }
  if (leafHashes.length === 1) {
    // Validate single leaf hash format
    hexToBytes(leafHashes[0]);
    return leafHashes[0].toLowerCase();
  }
  const k = largestPowerOfTwoLessThan(leafHashes.length);
  const [left, right] = await Promise.all([
    computeMerkleRootFromLeafHashes(leafHashes.slice(0, k)),
    computeMerkleRootFromLeafHashes(leafHashes.slice(k)),
  ]);
  return hashTransparencyNode(left, right);
}

/** Builds a Tree Head (`WLS_KEY_TRANSPARENCY_STH/1`) for a sequence of entries. */
export async function buildTreeHead(
  entries: readonly KeyTransparencyEntry[],
  issuedAt: string,
): Promise<{ treeHead: KeyTransparencyTreeHead; leafHashes: string[] }> {
  const leafHashes: string[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].sequence !== i) {
      throw new Error(`Entry at index ${i} has sequence ${entries[i].sequence}; expected ${i}.`);
    }
    const errs = validateKeyTransparencyEntry(entries[i]);
    if (errs.length > 0) {
      throw new Error(`Entry ${i} invalid: ${errs.join(" ")}`);
    }
    leafHashes.push(await hashTransparencyLeaf(entries[i]));
  }
  const rootHash = await computeMerkleRootFromLeafHashes(leafHashes);
  return {
    leafHashes,
    treeHead: {
      profile: KEY_TRANSPARENCY_STH_PROFILE,
      treeSize: entries.length,
      rootHash,
      issuedAt,
    },
  };
}

/** RFC 6962 Section 2.1.1 Merkle audit (inclusion) path for `leafIndex` in `leafHashes`. */
async function buildAuditPathSlice(leafIndex: number, leafHashes: readonly string[]): Promise<string[]> {
  const n = leafHashes.length;
  if (n <= 1) return [];
  const k = largestPowerOfTwoLessThan(n);
  if (leafIndex < k) {
    const sub = await buildAuditPathSlice(leafIndex, leafHashes.slice(0, k));
    const rightRoot = await computeMerkleRootFromLeafHashes(leafHashes.slice(k));
    return [...sub, rightRoot];
  }
  const sub = await buildAuditPathSlice(leafIndex - k, leafHashes.slice(k));
  const leftRoot = await computeMerkleRootFromLeafHashes(leafHashes.slice(0, k));
  return [...sub, leftRoot];
}

export async function buildInclusionProof(
  entries: readonly KeyTransparencyEntry[],
  leafIndex: number,
): Promise<KeyTransparencyInclusionProof> {
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= entries.length) {
    throw new Error(`leafIndex ${leafIndex} is out of bounds for tree size ${entries.length}.`);
  }
  const leafHashes = await Promise.all(entries.map((e) => hashTransparencyLeaf(e)));
  const auditPath = await buildAuditPathSlice(leafIndex, leafHashes);
  return {
    leafIndex,
    treeSize: entries.length,
    leafHash: leafHashes[leafIndex],
    auditPath,
  };
}

/** Verifies an RFC 6962 inclusion proof against a `KeyTransparencyTreeHead`. Fails closed on any mismatch. */
export async function verifyInclusionProof(
  entry: KeyTransparencyEntry,
  proof: KeyTransparencyInclusionProof,
  treeHead: KeyTransparencyTreeHead,
): Promise<{ ok: boolean; computedRoot: string | null; error?: string }> {
  const entryErrors = validateKeyTransparencyEntry(entry);
  if (entryErrors.length > 0) {
    return { ok: false, computedRoot: null, error: entryErrors.join(" ") };
  }
  if (!treeHead || treeHead.profile !== KEY_TRANSPARENCY_STH_PROFILE || !HEX_64.test(treeHead.rootHash)) {
    return { ok: false, computedRoot: null, error: "Invalid tree head." };
  }
  if (
    !proof ||
    !Number.isInteger(proof.leafIndex) ||
    !Number.isInteger(proof.treeSize) ||
    proof.treeSize <= 0 ||
    proof.leafIndex < 0 ||
    proof.leafIndex >= proof.treeSize ||
    proof.treeSize !== treeHead.treeSize ||
    !Array.isArray(proof.auditPath)
  ) {
    return { ok: false, computedRoot: null, error: "Inclusion proof bounds do not match tree head." };
  }
  if (entry.sequence !== proof.leafIndex) {
    return { ok: false, computedRoot: null, error: "Entry sequence does not match proof leafIndex." };
  }

  const computedLeafHash = await hashTransparencyLeaf(entry);
  if (computedLeafHash !== proof.leafHash) {
    return { ok: false, computedRoot: null, error: "Computed leaf hash does not match proof.leafHash." };
  }

  let fn = proof.leafIndex;
  let sn = proof.treeSize - 1;
  let r = computedLeafHash;

  for (const sibling of proof.auditPath) {
    if (typeof sibling !== "string" || !HEX_64.test(sibling)) {
      return { ok: false, computedRoot: null, error: "Malformed sibling hash in auditPath." };
    }
    if (sn === 0) {
      return { ok: false, computedRoot: null, error: "Extra sibling nodes in auditPath." };
    }
    if ((fn & 1) === 1 || fn === sn) {
      r = await hashTransparencyNode(sibling, r);
      while (fn !== 0 && (fn & 1) === 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      r = await hashTransparencyNode(r, sibling);
    }
    fn >>= 1;
    sn >>= 1;
  }

  if (sn !== 0) {
    return { ok: false, computedRoot: r, error: "Incomplete auditPath for tree size." };
  }
  if (r !== treeHead.rootHash.toLowerCase()) {
    return { ok: false, computedRoot: r, error: "Computed Merkle root does not match treeHead.rootHash." };
  }
  return { ok: true, computedRoot: r };
}

/** RFC 6962 Section 2.1.2 SUBPROOF(m, D_n, b) for append-only consistency proofs. */
async function buildConsistencySubproof(
  m: number,
  leafHashes: readonly string[],
  completeSubtree: boolean,
): Promise<string[]> {
  const n = leafHashes.length;
  if (m === n) {
    if (completeSubtree) return [];
    return [await computeMerkleRootFromLeafHashes(leafHashes)];
  }
  const k = largestPowerOfTwoLessThan(n);
  if (m <= k) {
    const sub = await buildConsistencySubproof(m, leafHashes.slice(0, k), completeSubtree);
    const right = await computeMerkleRootFromLeafHashes(leafHashes.slice(k));
    return [...sub, right];
  }
  const sub = await buildConsistencySubproof(m - k, leafHashes.slice(k), false);
  const left = await computeMerkleRootFromLeafHashes(leafHashes.slice(0, k));
  return [...sub, left];
}

/** Builds an RFC 6962 append-only consistency proof from `firstSize` to `entries.length`. */
export async function buildConsistencyProof(
  entries: readonly KeyTransparencyEntry[],
  firstSize: number,
): Promise<KeyTransparencyConsistencyProof> {
  const secondSize = entries.length;
  if (!Number.isInteger(firstSize) || firstSize <= 0 || firstSize > secondSize) {
    throw new Error(`Invalid consistency range ${firstSize} -> ${secondSize}.`);
  }
  if (firstSize === secondSize) {
    return { firstSize, secondSize, proofNodes: [] };
  }
  const leafHashes = await Promise.all(entries.map((e) => hashTransparencyLeaf(e)));
  const proofNodes = await buildConsistencySubproof(firstSize, leafHashes, true);
  return { firstSize, secondSize, proofNodes };
}

/**
 * Verifies an RFC 6962 append-only consistency proof between `firstHead` and `secondHead`.
 * Proves that `secondHead` strictly appends to `firstHead` without mutating or deleting history.
 */
export async function verifyConsistencyProof(
  firstHead: KeyTransparencyTreeHead,
  secondHead: KeyTransparencyTreeHead,
  proof: KeyTransparencyConsistencyProof,
): Promise<{ ok: boolean; error?: string }> {
  if (
    !firstHead ||
    !secondHead ||
    firstHead.profile !== KEY_TRANSPARENCY_STH_PROFILE ||
    secondHead.profile !== KEY_TRANSPARENCY_STH_PROFILE ||
    !HEX_64.test(firstHead.rootHash) ||
    !HEX_64.test(secondHead.rootHash)
  ) {
    return { ok: false, error: "Invalid tree head format." };
  }
  if (
    !proof ||
    proof.firstSize !== firstHead.treeSize ||
    proof.secondSize !== secondHead.treeSize ||
    !Number.isInteger(proof.firstSize) ||
    !Number.isInteger(proof.secondSize) ||
    proof.firstSize <= 0 ||
    proof.firstSize > proof.secondSize ||
    !Array.isArray(proof.proofNodes)
  ) {
    return { ok: false, error: "Consistency proof sizes do not match tree heads." };
  }

  const firstRoot = firstHead.rootHash.toLowerCase();
  const secondRoot = secondHead.rootHash.toLowerCase();

  if (proof.firstSize === proof.secondSize) {
    if (proof.proofNodes.length !== 0) {
      return { ok: false, error: "Same-size consistency proof must have empty proofNodes." };
    }
    return firstRoot === secondRoot
      ? { ok: true }
      : { ok: false, error: "Split-view detected: identical treeSize with different rootHash." };
  }

  if (proof.proofNodes.length === 0) {
    return { ok: false, error: "Non-empty consistency proof required when secondSize > firstSize." };
  }
  for (const node of proof.proofNodes) {
    if (typeof node !== "string" || !HEX_64.test(node)) {
      return { ok: false, error: "Malformed hash inside consistency proofNodes." };
    }
  }

  // RFC 9162 Section 2.1.4.2 exact verification algorithm
  const isFirstPowerOfTwo = (proof.firstSize & (proof.firstSize - 1)) === 0;
  const nodes = isFirstPowerOfTwo ? [firstRoot, ...proof.proofNodes] : [...proof.proofNodes];

  let fn = proof.firstSize - 1;
  let sn = proof.secondSize - 1;
  while ((fn & 1) === 1) {
    fn >>= 1;
    sn >>= 1;
  }

  let fr = nodes[0].toLowerCase();
  let sr = nodes[0].toLowerCase();

  for (let i = 1; i < nodes.length; i += 1) {
    const c = nodes[i].toLowerCase();
    if (sn === 0) {
      return { ok: false, error: "Extra proof nodes in consistency proof." };
    }
    if ((fn & 1) === 1 || fn === sn) {
      fr = await hashTransparencyNode(c, fr);
      sr = await hashTransparencyNode(c, sr);
      while (fn !== 0 && (fn & 1) === 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      sr = await hashTransparencyNode(sr, c);
    }
    fn >>= 1;
    sn >>= 1;
  }

  if (sn !== 0) {
    return { ok: false, error: "Incomplete consistency proof." };
  }
  if (fr !== firstRoot) {
    return { ok: false, error: "History mismatch: reconstructed firstRoot does not match previousHead." };
  }
  if (sr !== secondRoot) {
    return { ok: false, error: "History mismatch: reconstructed secondRoot does not match currentHead." };
  }
  return { ok: true };
}

/** Verifies a complete portable `KeyTransparencyBundle` offline. */
export async function verifyKeyTransparencyBundle(
  bundle: KeyTransparencyBundle,
): Promise<KeyTransparencyVerificationResult> {
  const errors: string[] = [];
  if (!bundle || typeof bundle !== "object" || bundle.profile !== KEY_TRANSPARENCY_BUNDLE_PROFILE) {
    return {
      ok: false,
      spectralKeyCheckOk: false,
      inclusionOk: false,
      consistencyOk: null,
      leafHash: null,
      errors: ["Expected a WLS_KEY_TRANSPARENCY_BUNDLE/1 JSON bundle."],
    };
  }

  const entryErrors = validateKeyTransparencyEntry(bundle.entry);
  const spectralKeyCheckOk = entryErrors.length === 0;
  if (!spectralKeyCheckOk) errors.push(...entryErrors);

  const leafHash = spectralKeyCheckOk ? await hashTransparencyLeaf(bundle.entry) : null;
  const inc = await verifyInclusionProof(bundle.entry, bundle.inclusionProof, bundle.currentHead);
  if (!inc.ok && inc.error) errors.push(inc.error);

  let consistencyOk: boolean | null = null;
  if (bundle.previousHead || bundle.consistencyProof) {
    if (!bundle.previousHead || !bundle.consistencyProof) {
      consistencyOk = false;
      errors.push("Both previousHead and consistencyProof are required when checking append-only history.");
    } else {
      const cons = await verifyConsistencyProof(
        bundle.previousHead,
        bundle.currentHead,
        bundle.consistencyProof,
      );
      consistencyOk = cons.ok;
      if (!cons.ok && cons.error) errors.push(cons.error);
    }
  }

  return {
    ok: spectralKeyCheckOk && inc.ok && (consistencyOk === null || consistencyOk),
    spectralKeyCheckOk,
    inclusionOk: inc.ok,
    consistencyOk,
    leafHash,
    errors,
  };
}

/** Builds a deterministic synthetic sample bundle for offline self-testing inside `wls-verify.live`. */
export async function buildSyntheticKeyTransparencyBundle(
  options: { tamperHistory?: boolean } = {},
): Promise<KeyTransparencyBundle> {
  const entries: KeyTransparencyEntry[] = [
    createKeyTransparencyEntry({
      sequence: 0,
      accountAddress: "wnsp://Ψ(12,4,H)/sample-alice",
      kemKeyId: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      signerKeyId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      publishedAt: "2026-12-18T00:00:00.000Z",
    }),
    createKeyTransparencyEntry({
      sequence: 1,
      accountAddress: "wnsp://Ψ(48,9,V)/sample-bob",
      kemKeyId: "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
      signerKeyId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      publishedAt: "2026-12-18T01:00:00.000Z",
    }),
    createKeyTransparencyEntry({
      sequence: 2,
      accountAddress: "wnsp://Ψ(88,2,H)/sample-carol",
      kemKeyId: "89abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567",
      signerKeyId: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      publishedAt: "2026-12-18T02:00:00.000Z",
    }),
    createKeyTransparencyEntry({
      sequence: 3,
      accountAddress: "wnsp://Ψ(104,7,V)/sample-dave",
      kemKeyId: "3141592653589793238462643383279502884197169399375105820974944592",
      signerKeyId: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      publishedAt: "2026-12-18T03:00:00.000Z",
    }),
    createKeyTransparencyEntry({
      sequence: 4,
      accountAddress: "wnsp://Ψ(64,5,H)/sample-erin",
      kemKeyId: "2718281828459045235360287471352662497757247093699959574966967627",
      signerKeyId: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      publishedAt: "2026-12-18T04:00:00.000Z",
    }),
  ];

  const { treeHead: previousHead } = await buildTreeHead(
    entries.slice(0, 3),
    "2026-12-18T02:05:00.000Z",
  );

  // If simulating a silent historical key substitution, alter entry 1 in the newer tree!
  const newerEntries = options.tamperHistory
    ? entries.map((e, idx) =>
        idx === 1
          ? createKeyTransparencyEntry({
              sequence: 1,
              accountAddress: e.accountAddress,
              kemKeyId: "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
              signerKeyId: e.signerKeyId,
              publishedAt: e.publishedAt,
            })
          : e,
      )
    : entries;

  const { treeHead: currentHead } = await buildTreeHead(
    newerEntries,
    "2026-12-18T04:05:00.000Z",
  );
  const inclusionProof = await buildInclusionProof(newerEntries, 3);
  const consistencyProof = await buildConsistencyProof(newerEntries, 3);

  return {
    profile: KEY_TRANSPARENCY_BUNDLE_PROFILE,
    entry: newerEntries[3],
    inclusionProof,
    previousHead,
    currentHead,
    consistencyProof,
    synthetic: true,
  };
}
