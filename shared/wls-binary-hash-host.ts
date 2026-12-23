import { sha256 } from "@noble/hashes/sha2.js";

/** Explicit SHA-256 host adapter. Both WLS binary profiles call this; the algorithm is not WLS-written. */
export const WLS_BINARY_HASH_PROFILE = "WLS-BINARY-HOST/1";
export const HASH_MAX_BYTES = 256 * 1024 * 1024;
export const HASH_CHUNK_BYTES = 64 * 1024;
const viewPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const viewBuffer = Object.getOwnPropertyDescriptor(viewPrototype, "buffer")!.get!;
const viewLength = Object.getOwnPropertyDescriptor(viewPrototype, "byteLength")!.get!;
const viewOffset = Object.getOwnPropertyDescriptor(viewPrototype, "byteOffset")!.get!;

/** Ignore shadowed accessors; pass a plain, borrowed view to the synchronous hash. */
export function boundedBinaryView(input: unknown): Uint8Array {
  if (!(input instanceof Uint8Array) || !ArrayBuffer.isView(input)) throw new Error("Expected binary bytes");
  const buffer = viewBuffer.call(input);
  const length = viewLength.call(input);
  if (!(buffer instanceof ArrayBuffer) || length > HASH_MAX_BYTES) throw new Error("Invalid binary buffer");
  return new Uint8Array(buffer, viewOffset.call(input), length);
}

export function checkHashSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > HASH_MAX_BYTES) {
    throw new Error("Invalid bounded hash size");
  }
}

/** Incremental SHA-256, exact declared size, no retained input chunks. */
export class BoundedSha256 {
  private hash: ReturnType<typeof sha256.create>;
  private received = 0;
  private ended = false;
  constructor(readonly size: number) { checkHashSize(size); this.hash = sha256.create(); }
  update(bytes: Uint8Array) {
    if (this.ended) throw new Error("Hash is closed");
    try {
      bytes = boundedBinaryView(bytes);
      if (bytes.byteLength === 0 || bytes.byteLength > HASH_CHUNK_BYTES ||
          this.received + bytes.byteLength > this.size) throw new Error("Invalid chunk");
      this.hash.update(bytes);
      this.received += bytes.byteLength;
    } catch {
      this.destroy();
      throw new Error("Invalid bounded hash chunk");
    }
  }
  finish() {
    if (this.ended) throw new Error("Hash is closed");
    try {
      if (this.received !== this.size) throw new Error("Incomplete hash input");
      return Array.from(this.hash.digest(), byte => byte.toString(16).padStart(2, "0")).join("");
    } finally { this.destroy(); }
  }
  destroy() { this.ended = true; this.hash.destroy(); }
}

/** Reads at most one 64 KiB slice at a time; does not buffer a complete file. */
export async function hashBlobHost(blob: Blob, signal?: AbortSignal): Promise<string> {
  checkHashSize(blob.size);
  const hash = new BoundedSha256(blob.size);
  try {
    signal?.throwIfAborted();
    for (let offset = 0; offset < blob.size; offset += HASH_CHUNK_BYTES) {
      signal?.throwIfAborted();
      const chunk = await blob.slice(offset, offset + HASH_CHUNK_BYTES).arrayBuffer();
      signal?.throwIfAborted();
      hash.update(new Uint8Array(chunk));
    }
    return hash.finish();
  } finally { hash.destroy(); }
}
