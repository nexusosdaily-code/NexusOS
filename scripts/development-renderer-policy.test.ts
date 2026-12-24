import { expect, it } from "vitest";
import { MiB } from "./development-soak-policy";
import { rendererOptions, rendererTrend } from "./development-renderer-policy";

const points = (growth = 0) => Array.from({ length: 20 }, (_, i) => ({
  elapsedMs: i * 1000, heapUsed: (30 + i * growth) * MiB,
  rendererRss: 100 * MiB, ownedRss: 200 * MiB, rendererCount: 1,
}));
it("requires explicit opt-in and keeps the existing bounded duration policy", () => {
  expect(() => rendererOptions([])).toThrow("opt-in");
  expect(rendererOptions(["--renderer-smoke"]).ticks).toBe(20);
  expect(rendererOptions(["--renderer"]).durationMs).toBe(180 * 60_000);
  for (const args of [["--renderer", "--duration-minutes=361"], ["--renderer", "--renderer-smoke"],
    ["--renderer-smoke", "--duration-minutes=120"], ["--renderer", "--unknown"]])
    expect(() => rendererOptions(args)).toThrow();
});
it("distinguishes a stable window and a slow renderer-only leak below 32 MiB", () => {
  expect(rendererTrend(points()).verdict).toBe("BOUNDED_WINDOW");
  expect(rendererTrend(points(1))).toMatchObject({ verdict: "GROWTH", heapSupported: true });
});
it("never treats unsupported post-GC measurements as a proved heap plateau", () => {
  expect(rendererTrend(points().map(p => ({ ...p, heapUsed: null })))).toMatchObject({
    verdict: "INCONCLUSIVE", heapSupported: false, heap: null,
  });
});
it("detects RSS growth even with a stable heap and rejects missing evidence", () => {
  expect(rendererTrend(points().map((p, i) => ({ ...p, rendererRss: (100 + i * 8) * MiB,
    ownedRss: (200 + i * 8) * MiB }))).verdict).toBe("GROWTH");
  expect(rendererTrend(points().map((p, i) => ({ ...p, ownedRss: (200 + i * 8) * MiB }))).verdict).toBe("GROWTH");
  for (const patch of [{ rendererCount: 0 }, { rendererRss: 0 }, { heapUsed: NaN }, { ownedRss: 1 }])
    expect(() => rendererTrend(points().map(p => ({ ...p, ...patch })))).toThrow();
  expect(() => rendererTrend(points().slice(0, 7))).toThrow();
});
