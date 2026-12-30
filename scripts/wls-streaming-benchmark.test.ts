import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BoundedSha256 } from "../shared/wls-binary-hash-host";
import { BENCHMARK_LIMITS, benchmarkStreamingHash } from "./wls-streaming-benchmark";

describe("bounded compiled-WLS streaming benchmark", () => {
  it.each([0, 1, 55, 56, 63, 64, 65, 65_535, 65_536, 65_537])(
    "requires the exact digest, byte count, cleanup and matched chunk budget at %i bytes", async bytes => {
      const report = await benchmarkStreamingHash(bytes, 1);
      const input = Uint8Array.from({ length: bytes }, (_, index) => index % 251);
      expect(report.status).toBe("PASS");
      expect(report.expectedSha256).toBe(createHash("sha256").update(input).digest("hex"));
      expect(report.bytes).toBe(bytes);
      expect(report.chunksPerRun).toBe(Math.ceil(bytes / 65_536));
      expect(report.results.map(row => row.lane)).toEqual(["node-openssl", "bounded-host", "compiled-wls"]);
      for (const row of report.results) {
        expect(row.samplesMs).toHaveLength(1);
        expect(Number.isFinite(row.medianMs)).toBe(true);
        expect(row.medianMs).toBeGreaterThanOrEqual(0);
        expect(row.peakOwnedBytes).toBe(Math.min(bytes, 65_536));
      }
    },
  );
  it("rotates the measured order instead of always timing WLS last", async () => {
    const report = await benchmarkStreamingHash(1, 3);
    expect(report.order).toEqual([
      ["node-openssl", "bounded-host", "compiled-wls"],
      ["bounded-host", "compiled-wls", "node-openssl"],
      ["compiled-wls", "node-openssl", "bounded-host"],
    ]);
    for (const row of report.results) {
      const sorted = [...row.samplesMs].sort((a, b) => a - b);
      expect(row.medianMs).toBe(sorted[1]);
      expect(row.minMs).toBe(sorted[0]);
      expect(row.maxMs).toBe(sorted[2]);
    }
  });
  it("accepts the inclusive byte maximum and calculates even-sample medians", async () => {
    const maximum = await benchmarkStreamingHash(BENCHMARK_LIMITS.bytes, 1);
    expect(maximum.bytes).toBe(BENCHMARK_LIMITS.bytes);
    expect(maximum.chunksPerRun).toBe(128);
    for (const row of maximum.results) expect(row.peakOwnedBytes).toBe(65_536);
    const even = await benchmarkStreamingHash(1, 2);
    for (const row of even.results) {
      expect(row.medianMs).toBe((row.samplesMs[0] + row.samplesMs[1]) / 2);
    }
  });
  it("fails rather than measuring a host digest that disagrees with the independent oracle", async () => {
    const finish = vi.spyOn(BoundedSha256.prototype, "finish").mockReturnValue("0".repeat(64));
    try {
      await expect(benchmarkStreamingHash(1, 1)).rejects.toThrow(/exact independent SHA-256/);
    } finally {
      finish.mockRestore();
    }
  });
  it.each([-1, 0.5, NaN, Infinity, BENCHMARK_LIMITS.bytes + 1, "1", null])(
    "rejects invalid bytes before allocation: %s", async value => {
      await expect(benchmarkStreamingHash(value as number, 1)).rejects.toThrow("Invalid benchmark bytes");
    },
  );
  it.each([0, -1, 1.5, NaN, Infinity, BENCHMARK_LIMITS.rounds + 1, "3", null])(
    "rejects invalid rounds: %s", async value => {
      await expect(benchmarkStreamingHash(0, value as number)).rejects.toThrow("Invalid benchmark rounds");
    },
  );
});
