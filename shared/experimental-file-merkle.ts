import { sha256 } from "@noble/hashes/sha2.js";
import { boundedBinaryView } from "./wls-binary-hash-host";

/** Synthetic-only format: not a transfer protocol and not an authentication scheme. */
export const MERKLE_CHUNK_BYTES = 64 * 1024;
export const MERKLE_MAX_BYTES = 8 * 1024 * 1024;
const validHash = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const unhex = (text: string) => Uint8Array.from(text.match(/../g)!, b => Number.parseInt(b, 16));
function digest(prefix: number, ...parts: Uint8Array[]) {
  const hash = sha256.create();
  try {
    hash.update(Uint8Array.of(prefix));
    for (const part of parts) hash.update(part);
    return hex(hash.digest());
  } finally { hash.destroy(); }
}
function count(size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MERKLE_MAX_BYTES) {
    throw new Error("Invalid experimental Merkle size");
  }
  return Math.max(1, Math.ceil(size / MERKLE_CHUNK_BYTES));
}
const parent = (left: string, right: string) => digest(1, unhex(left), unhex(right));

export function buildExperimentalMerkle(bytes: Uint8Array) {
  bytes = boundedBinaryView(bytes);
  const leaves = count(bytes.byteLength);
  const levels: string[][] = [Array.from({ length: leaves }, (_, i) =>
    digest(0, bytes.subarray(i * MERKLE_CHUNK_BYTES, (i + 1) * MERKLE_CHUNK_BYTES)))];
  while (levels.at(-1)!.length > 1) {
    const previous = levels.at(-1)!;
    levels.push(Array.from({ length: Math.ceil(previous.length / 2) }, (_, i) =>
      parent(previous[i * 2], previous[i * 2 + 1] ?? previous[i * 2])));
  }
  return {
    root: levels.at(-1)![0], size: bytes.byteLength,
    proof(index: number): string[] {
      if (!Number.isInteger(index) || index < 0 || index >= leaves) throw new Error("Invalid leaf");
      const siblings: string[] = [];
      for (let level = 0; level < levels.length - 1; level++) {
        siblings.push(levels[level][index ^ 1] ?? levels[level][index]);
        index = Math.floor(index / 2);
      }
      return siblings;
    },
  };
}

/** Caller must independently trust BOTH expectedRoot and file size. */
export function verifyExperimentalChunk(
  chunk: Uint8Array, index: number, size: number, proof: readonly string[], expectedRoot: string,
) {
  try {
    chunk = boundedBinaryView(chunk);
    let width = count(size);
    if (!Number.isInteger(index) || index < 0 || index >= width || !validHash(expectedRoot) ||
        !(chunk instanceof Uint8Array) || !(chunk.buffer instanceof ArrayBuffer) ||
        chunk.byteLength !== Math.min(MERKLE_CHUNK_BYTES, size - index * MERKLE_CHUNK_BYTES) ||
        !Array.isArray(proof) || proof.length !== Math.ceil(Math.log2(width))) return false;
    let hash = digest(0, chunk);
    for (const sibling of proof) {
      if (!validHash(sibling)) return false;
      if (index % 2 === 0 && index + 1 >= width && sibling !== hash) return false;
      hash = index % 2 ? parent(sibling, hash) : parent(hash, sibling);
      index = Math.floor(index / 2);
      width = Math.ceil(width / 2);
    }
    return hash === expectedRoot;
  } catch { return false; }
}
