import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { BoundedSha256 } from "../shared/wls-binary-hash-host";
import { createStreamingBinaryExecution } from "../shared/wls-binary-stream-vm";

import { BENCHMARK_LIMITS, CHUNK_BYTES } from "./wls-streaming-browser-benchmark";
export { BENCHMARK_LIMITS, benchmarkBrowserStreamingHash } from "./wls-streaming-browser-benchmark";
const SOURCE = 'WLS-BINARY-STREAM/1\nSHA256_STREAM ["digest","input"]\nRETURN ["digest"]';
const lanes = ["node-openssl", "bounded-host", "compiled-wls"] as const;
type Lane = typeof lanes[number];

function boundedInteger(value: unknown, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid benchmark ${name}`);
  }
  return value;
}

async function measure(lane: Lane, input: Uint8Array, expected: string) {
  const started = performance.now();
  let value: string;
  let peakOwnedBytes = 0;
  let evidence: {
    hashedBytes: number; declaredBytes: number; trace: { op: string }[];
    state: string; chunks: number; ownedBytes: number; activeHash: boolean;
  } | undefined;
  if (lane === "compiled-wls") {
    const job = createStreamingBinaryExecution(SOURCE, { input: input.byteLength });
    try {
      for (let offset = 0; offset < input.byteLength; offset += CHUNK_BYTES) {
        // The WLS interpreter takes its own snapshot before yielding.
        await job.write("input", input.subarray(offset, offset + CHUNK_BYTES));
      }
      job.end("input");
      const result = job.finish();
      value = result.value;
      const status = job.status;
      peakOwnedBytes = status.peakOwnedBytes;
      evidence = { ...result, ...status };
    } finally {
      job.cancel();
    }
  } else {
    const native = lane === "node-openssl" ? createHash("sha256") : undefined;
    const bounded = lane === "bounded-host" ? new BoundedSha256(input.byteLength) : undefined;
    try {
      for (let offset = 0; offset < input.byteLength; offset += CHUNK_BYTES) {
        const chunk = input.slice(offset, offset + CHUNK_BYTES);
        peakOwnedBytes = Math.max(peakOwnedBytes, chunk.byteLength);
        try {
          // Match the WLS write's owned snapshot and ordinary task yield.
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (native) native.update(chunk);
          else bounded!.update(chunk);
        } finally {
          chunk.fill(0);
        }
      }
      value = native ? native.digest("hex") : bounded!.finish();
    } finally {
      native?.destroy();
      bounded?.destroy();
    }
  }
  const milliseconds = performance.now() - started;
  if (evidence) {
    assert.equal(evidence.hashedBytes, input.byteLength);
    assert.equal(evidence.declaredBytes, input.byteLength);
    assert.deepEqual(evidence.trace.map(item => item.op), ["SHA256_STREAM", "RETURN"]);
    assert.equal(evidence.state, "completed");
    assert.equal(evidence.chunks, Math.ceil(input.byteLength / CHUNK_BYTES));
    assert.equal(evidence.ownedBytes, 0);
    assert.equal(evidence.activeHash, false);
    assert.ok(peakOwnedBytes <= CHUNK_BYTES);
  }
  assert.equal(value, expected, `${lane}: exact independent SHA-256`);
  return { milliseconds, peakOwnedBytes };
}

/** Synthetic, bounded CPU experiment; never reads files, accounts or networks. */
export async function benchmarkStreamingHash(bytes: number = 4 * 1024 * 1024, rounds: number = 3) {
  bytes = boundedInteger(bytes, 0, BENCHMARK_LIMITS.bytes, "bytes");
  rounds = boundedInteger(rounds, 1, BENCHMARK_LIMITS.rounds, "rounds");
  const input = Uint8Array.from({ length: bytes }, (_, index) => index % 251);
  const expected = createHash("sha256").update(input).digest("hex");
  const samples = new Map<Lane, { milliseconds: number; peakOwnedBytes: number }[]>(
    lanes.map(lane => [lane, []]),
  );
  const order: Lane[][] = [];
  // Warm each implementation equally; exclude input generation/oracle/warm-up.
  const warm = input.subarray(0, CHUNK_BYTES);
  const warmDigest = createHash("sha256").update(warm).digest("hex");
  for (const lane of lanes) await measure(lane, warm, warmDigest);
  for (let round = 0; round < rounds; round++) {
    const rotated = [...lanes.slice(round % lanes.length), ...lanes.slice(0, round % lanes.length)];
    order.push(rotated);
    for (const lane of rotated) samples.get(lane)!.push(await measure(lane, input, expected));
  }
  return {
    status: "PASS" as const,
    scope: "Synthetic Node scheduling-inclusive comparison; not browser, network or production throughput.",
    implementation: "SHA-256 uses existing Node/OpenSSL or TypeScript host code, not WLS-written cryptography.",
    bytes, rounds, chunkBytes: CHUNK_BYTES, chunksPerRun: Math.ceil(bytes / CHUNK_BYTES),
    expectedSha256: expected, order,
    memoryBoundary: "Logical owned chunk only; excludes caller input, crypto state, runtime heap and other jobs.",
    results: lanes.map(lane => {
      const runs = samples.get(lane)!;
      const sorted = runs.map(run => run.milliseconds).sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      const medianMs = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      return { lane, samplesMs: runs.map(run => run.milliseconds), medianMs,
        minMs: sorted[0], maxMs: sorted.at(-1)!,
        peakOwnedBytes: Math.max(...runs.map(run => run.peakOwnedBytes)) };
    }),
  };
}
