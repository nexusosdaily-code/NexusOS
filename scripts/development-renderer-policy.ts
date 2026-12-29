/** Renderer evidence is independent of the Vite/server plateau. */
import assert from "node:assert/strict";
import { memoryTrend, MiB, soakOptions } from "./development-soak-policy";

export function rendererOptions(args: string[]) {
  assert(args.includes("--renderer") || args.includes("--renderer-smoke"),
    "explicit --renderer or --renderer-smoke opt-in required");
  return soakOptions(args.map(a => a === "--renderer" ? "--soak" :
    a === "--renderer-smoke" ? "--soak-smoke" : a));
}

export type RendererPoint = {
  elapsedMs: number;
  heapUsed: number | null;
  rendererRss: number;
  ownedRss: number;
  rendererCount: number;
};

export function rendererTrend(points: RendererPoint[]) {
  assert(points.every(p => Number.isFinite(p.rendererRss) && p.rendererRss > 0 &&
    Number.isFinite(p.ownedRss) && p.ownedRss >= p.rendererRss &&
    Number.isInteger(p.rendererCount) && p.rendererCount > 0), "missing owned renderer RSS");
  const heapSupported = points.every(p => p.heapUsed !== null);
  assert(points.every(p => p.heapUsed === null || Number.isFinite(p.heapUsed) && p.heapUsed > 0),
    "invalid post-GC heap");
  const trend = memoryTrend(points.map(p => ({
    elapsedMs: p.elapsedMs, heapUsed: p.heapUsed ?? 0, rss: p.rendererRss, modules: 0,
  })));
  const owned = memoryTrend(points.map(p => ({
    elapsedMs: p.elapsedMs, heapUsed: 0, rss: p.ownedRss, modules: 0,
  })));
  return {
    verdict: !trend.plateau || !owned.plateau ? "GROWTH" :
      heapSupported ? "BOUNDED_WINDOW" : "INCONCLUSIVE",
    heapSupported, heap: heapSupported ? trend.heap : null,
    rendererRss: trend.rss, ownedRss: owned.rss,
    // This is deliberately not an assertion of indefinitely bounded memory.
    samples: trend.samples,
  };
}

export const rendererLimits = { heapGrowth: 32 * MiB, rssGrowth: 128 * MiB };
