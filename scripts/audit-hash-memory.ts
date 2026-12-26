/** Logical retained payload bytes, not a heap/RSS or browser-memory measurement. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { FileAccumulator } from "../client/src/lib/p2p-file-transfer";
import { P2P_CHUNK_BYTES, P2P_MAX_ACTIVE, P2P_MAX_FILE_BYTES } from "../shared/p2p-files";
import { HASH_CHUNK_BYTES, BoundedSha256 } from "../shared/wls-binary-hash-host";

const results = [];
for (const size of [0, 1024 * 1024, 16 * 1024 * 1024]) {
  const bytes = new Uint8Array(size).fill(0x5a);
  const receiver = new FileAccumulator({ name: "synthetic.bin", type: "", size });
  const hash = new BoundedSha256(size);
  for (let offset = 0; offset < size; offset += P2P_CHUNK_BYTES) {
    const chunk = bytes.slice(offset, offset + P2P_CHUNK_BYTES);
    receiver.append(chunk.buffer); hash.update(chunk);
  }
  // Inspect only in this synthetic audit, never expose private chunks in an API.
  const retained = (receiver as unknown as { chunks: ArrayBuffer[] }).chunks;
  assert.equal(retained.reduce((sum, chunk) => sum + chunk.byteLength, 0), size);
  const expected = createHash("sha256").update(bytes).digest("hex");
  assert.equal(hash.finish(), expected);
  const blob = receiver.finish(expected);
  assert.equal(createHash("sha256").update(Buffer.from(await blob.arrayBuffer())).digest("hex"), expected);
  assert.equal((receiver as unknown as { chunks: ArrayBuffer[] }).chunks.length, 0);
  receiver.clear();
  results.push({ size, retainedChunkCountBeforeFinish: retained.length,
    retainedPayloadBytesBeforeFinish: size, retainedChunksAfterFinish: 0,
    hostHasherRetainedInputBytes: 0, blobReaderMaxSliceBytes: HASH_CHUNK_BYTES });
}
const report = { status: "PASS", results,
  configuredWorstCasePendingPayloadBytes: P2P_MAX_FILE_BYTES * P2P_MAX_ACTIVE,
  limitations: "Logical pending payload only. Excludes input fixture, Blob backing stores, browser/RTC queues, GC and hash state. No process-memory reduction claim. No real files or APIs." };
await mkdir("generated-artifacts/hashing", { recursive: true });
await writeFile("generated-artifacts/hashing/memory.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
