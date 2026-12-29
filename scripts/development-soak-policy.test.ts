import { describe, expect, it } from "vitest";
import { memoryTrend, MiB, smallReport, soakOptions } from "./development-soak-policy";

describe("bounded development soak", () => {
  it("is opt-in with bounded multi-hour duration and sample count", () => {
    expect(soakOptions([]).soak).toBe(false);
    expect(soakOptions(["--soak"])).toMatchObject({ ticks: 180, durationMs: 10_800_000 });
    expect(soakOptions(["--soak", "--duration-minutes=360"]).ticks).toBe(360);
    expect(soakOptions(["--soak-smoke"]).ticks).toBe(20);
    for (const args of [["--duration-minutes=180"], ["--soak", "--duration-minutes=NaN"],
      ["--soak", "--duration-minutes=119"], ["--soak", "--duration-minutes=361"],
      ["--soak", "--soak-smoke"], ["--soak-smoke", "--duration-minutes=120"], ["--unknown"]]) {
      expect(() => soakOptions(args)).toThrow();
    }
  });
  const points = (leak: number, count = 180) => Array.from({ length: count }, (_, i) => ({
    elapsedMs: i * 60_000, heapUsed: (100 + i * leak + (i % 2 ? 0.3 : -0.3)) * MiB,
    rss: 300 * MiB, modules: 1000,
  }));
  it("reports plateau despite bounded noise and early warmup", () => {
    const samples = points(0);
    samples[0].heapUsed = 500 * MiB;
    expect(memoryTrend(samples).plateau).toBe(true);
    expect(Math.abs(memoryTrend(samples).heap.perHour)).toBeLessThan(MiB);
  });
  it("detects slow growth below the short-test heap budget", () => {
    const result = memoryTrend(points(0.4, 60));
    expect(result.plateau).toBe(false);
    expect(result.heap.perHour / MiB).toBeCloseTo(24, 0);
    expect(result.heap.delta).toBeLessThan(32 * MiB);
  });
  it("detects module-only or RSS-only retention", () => {
    expect(memoryTrend(points(0).map((p, i) => ({ ...p, modules: 1000 + i }))).plateau).toBe(false);
    expect(memoryTrend(points(0).map((p, i) => ({ ...p, rss: (300 + i * 3) * MiB }))).plateau).toBe(false);
  });
  it("rejects missing, oversized, unordered and non-finite evidence", () => {
    expect(() => memoryTrend(points(0, 7))).toThrow();
    expect(() => memoryTrend(points(0, 401))).toThrow();
    expect(() => memoryTrend(points(0).map(p => ({ ...p, elapsedMs: 1 })))).toThrow();
    expect(() => memoryTrend(points(0).map(p => ({ ...p, heapUsed: NaN })))).toThrow();
    expect(() => smallReport("x".repeat(256 * 1024))).toThrow();
    expect(Buffer.byteLength(smallReport(points(0, 360)))).toBeLessThan(64 * 1024);
    const samples = Array.from({ length: 363 }, (_, i) => ({
      type: "sample", phase: `soak-${i}`, elapsedMs: 123456789, rss: 1024000000,
      heapTotal: 512000000, heapUsed: 256000000, external: 12345678, arrayBuffers: 12345678,
      nativeToolEvents: 99999, toolWrites: 99999, viteToolEvents: 0, modules: 99999,
      cssVariants: 1, retainedTransformBytes: 12345678, watchedDirectories: 9999,
      transforms: { css: 1, fixture: 999, style: 999 },
    }));
    expect(Buffer.byteLength(smallReport({ samples }))).toBeLessThan(256 * 1024);
  });
});
