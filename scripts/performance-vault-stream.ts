/** Pure local integrity/backpressure benchmark; never accesses private storage. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { VaultByteStream } from "../server/wave-vault-streams";

const chunk = Buffer.alloc(65536, 0x5a);
const results = [];
for (const sizeMiB of [1, 16]) {
  const chunks = sizeMiB * 16;
  const hash = createHash("sha256");
  for (let i = 0; i < chunks; i++) hash.update(chunk);
  const expectedHash = hash.digest("hex");
  for (const backpressure of [false, true]) {
    const elapsed = [];
    let maximumQueuedBytes = 0;
    for (let sample = 0; sample < 4; sample++) {
      let bytes = 0;
      const source = Readable.from((function* () {
        for (let i = 0; i < chunks; i++) yield chunk;
      })(), { objectMode: false, highWaterMark: 65536 });
      const verifier = new VaultByteStream(sizeMiB * 1024 * 1024, expectedHash);
      const destination = new Writable({
        highWaterMark: 65536,
        write(data, _encoding, done) {
          bytes += data.length;
          maximumQueuedBytes = Math.max(maximumQueuedBytes,
            source.readableLength + verifier.readableLength +
            verifier.writableLength + destination.writableLength);
          if (backpressure) setImmediate(done); else done();
        },
      });
      const start = performance.now();
      await pipeline(source, verifier, destination);
      const ms = performance.now() - start;
      assert.equal(bytes, sizeMiB * 1024 * 1024);
      assert.equal(verifier.digest, expectedHash);
      if (sample) elapsed.push(ms);
    }
    elapsed.sort((a, b) => a - b);
    // Observe only stream queues; this is not total heap/RSS or cloud throughput.
    assert.ok(maximumQueuedBytes <= 4 * 65536);
    results.push({ sizeMiB, backpressure, medianMs: elapsed[1],
      medianMiBPerSecond: sizeMiB * 1000 / elapsed[1], maximumQueuedBytes });
  }
}
console.log(JSON.stringify({
  scope: "local synthetic stream, one warmup + three samples; actual integrity transform, no cloud or database",
  limitations: "queue lengths exclude internal retained tail and runtime overhead; not a total-memory measurement",
  results,
}, null, 2));
