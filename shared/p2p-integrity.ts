import { sha256 } from "@noble/hashes/sha2.js";
import { boundedBinaryView } from "./wls-binary-hash-host";
import { MERKLE_CHUNK_BYTES, MERKLE_MAX_BYTES } from "./experimental-file-merkle";

export const P2P_MERKLE_PROFILE = "WNSP-MERKLE/1";
export const P2P_INTEGRITY_ATTRIBUTE = "a=x-wnsp-file-integrity:merkle-sha256-v1";
export type MerkleReceipt = { profile: typeof P2P_MERKLE_PROFILE; root: string; leaves: string[] };
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const validHash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function supportsMerkle(sdp: string | undefined) {
  return typeof sdp === "string" && sdp.split(/\r?\n/).includes(P2P_INTEGRITY_ATTRIBUTE);
}
/** Unknown SDP attributes are ignored by older peers; no unsolicited data-channel messages. */
export function advertiseMerkle(sdp: string | undefined) {
  if (!sdp || supportsMerkle(sdp)) return sdp;
  const lines = sdp.split(/\r?\n/);
  const media = lines.findIndex(line => line.startsWith("m="));
  lines.splice(media < 0 ? lines.length : media, 0, P2P_INTEGRITY_ATTRIBUTE);
  return lines.join("\r\n");
}
function levelsFor(leaves: readonly string[]) {
  const levels = [[...leaves]];
  while (levels.at(-1)!.length > 1) {
    const previous = levels.at(-1)!;
    const next: string[] = [];
    for (let i = 0; i < previous.length; i += 2) {
      const hash = sha256.create();
      try {
        const decode = (s: string) => Uint8Array.from(s.match(/../g)!, b => parseInt(b, 16));
        hash.update(Uint8Array.of(1));
        hash.update(decode(previous[i]));
        hash.update(decode(previous[i + 1] ?? previous[i]));
        next.push(hex(hash.digest()));
      } finally { hash.destroy(); }
    }
    levels.push(next);
  }
  return levels;
}
export function validateMerkleReceipt(value: unknown, size: number): MerkleReceipt {
  if (!Number.isSafeInteger(size) || size < 0 || size > MERKLE_MAX_BYTES ||
      !value || typeof value !== "object") throw new Error("Invalid Merkle receipt");
  const receipt = value as MerkleReceipt;
  if (Object.keys(receipt).sort().join(",") !== "leaves,profile,root" ||
      receipt.profile !== P2P_MERKLE_PROFILE || !validHash(receipt.root) ||
      !Array.isArray(receipt.leaves) ||
      receipt.leaves.length !== Math.max(1, Math.ceil(size / MERKLE_CHUNK_BYTES)) ||
      !receipt.leaves.every(validHash)) throw new Error("Invalid Merkle receipt");
  const leaves = [...receipt.leaves];
  if (levelsFor(leaves).at(-1)![0] !== receipt.root) throw new Error("Invalid Merkle root");
  return { profile: P2P_MERKLE_PROFILE, root: receipt.root, leaves };
}
export function merkleProof(receipt: MerkleReceipt, size: number, index: number) {
  const checked = validateMerkleReceipt(receipt, size);
  if (!Number.isInteger(index) || index < 0 || index >= checked.leaves.length) throw new Error("Invalid chunk index");
  const levels = levelsFor(checked.leaves), proof: string[] = [];
  for (let level = 0; level < levels.length - 1; level++) {
    proof.push(levels[level][index ^ 1] ?? levels[level][index]);
    index = Math.floor(index / 2);
  }
  return proof;
}
/** One pass, no retained payload; at most 128 leaf digests and one active leaf hash. */
export class IncrementalFileMerkle {
  private hash = sha256.create().update(Uint8Array.of(0));
  private leaves: string[] = [];
  private bytes = 0;
  private inLeaf = 0;
  private closed = false;
  constructor(readonly size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > MERKLE_MAX_BYTES) throw new Error("Invalid Merkle size");
  }
  update(input: Uint8Array) {
    if (this.closed) throw new Error("Merkle job closed");
    try { input = boundedBinaryView(input); }
    catch (error) { this.clear(); throw error; }
    if (input.byteLength > MERKLE_CHUNK_BYTES || this.bytes + input.byteLength > this.size) {
      this.clear(); throw new Error("Invalid Merkle chunk");
    }
    for (let offset = 0; offset < input.byteLength;) {
      const length = Math.min(MERKLE_CHUNK_BYTES - this.inLeaf, input.byteLength - offset);
      this.hash.update(input.subarray(offset, offset + length));
      this.bytes += length; this.inLeaf += length; offset += length;
      if (this.inLeaf === MERKLE_CHUNK_BYTES) {
        this.leaves.push(hex(this.hash.digest())); this.hash.destroy();
        this.hash = sha256.create().update(Uint8Array.of(0)); this.inLeaf = 0;
      }
    }
  }
  finish(): MerkleReceipt {
    if (this.closed || this.bytes !== this.size) { this.clear(); throw new Error("Incomplete Merkle job"); }
    if (this.inLeaf || !this.bytes) this.leaves.push(hex(this.hash.digest()));
    const leaves = [...this.leaves];
    this.clear();
    return { profile: P2P_MERKLE_PROFILE, root: levelsFor(leaves).at(-1)![0], leaves };
  }
  clear() { this.closed = true; this.hash.destroy(); this.leaves = []; }
}
