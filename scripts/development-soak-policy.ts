/** Numeric-only, bounded soak configuration and trend analysis. No app imports. */
import assert from "node:assert/strict";

export const MiB = 1024 * 1024;
export type MemoryPoint = { elapsedMs: number; heapUsed: number; rss: number; modules: number };
export function soakOptions(args: string[]) {
  const soak = args.includes("--soak") || args.includes("--soak-smoke");
  const smoke = args.includes("--soak-smoke");
  const durationArg = args.find(a => a.startsWith("--duration-minutes="));
  assert(args.every(a => ["--soak", "--soak-smoke"].includes(a) || a === durationArg),
    "unknown soak argument");
  assert(!(args.includes("--soak") && smoke), "choose soak or smoke");
  assert(!durationArg || soak && !smoke, "duration requires --soak");
  const minutes = Number(durationArg?.split("=")[1] ?? 180);
  assert(Number.isInteger(minutes) && minutes >= 120 && minutes <= 360,
    "soak duration must be 120–360 whole minutes");
  return { soak, smoke, ticks: soak ? (smoke ? 20 : minutes) : 5,
    intervalMs: soak ? (smoke ? 1000 : 60_000) : 0,
    durationMs: soak ? (smoke ? 20_000 : minutes * 60_000) : 0 };
}

/** Ignore warmup; use OLS plus end-window delta so isolated spikes aren't leaks. */
export function memoryTrend(points: MemoryPoint[]) {
  assert(points.length >= 8 && points.length <= 400, "bounded trend needs 8–400 samples");
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    assert([p.elapsedMs, p.heapUsed, p.rss, p.modules].every(Number.isFinite));
    assert(i === 0 || p.elapsedMs > points[i - 1].elapsedMs, "sample clock must advance");
  }
  const tail = points.slice(Math.floor(points.length / 3));
  const width = Math.max(2, Math.floor(tail.length / 4));
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const trend = (key: "heapUsed" | "rss" | "modules") => {
    const xs = tail.map(p => (p.elapsedMs - tail[0].elapsedMs) / 3_600_000);
    const ys = tail.map(p => p[key]);
    const x = mean(xs), y = mean(ys);
    const perHour = xs.reduce((n, v, i) => n + (v - x) * (ys[i] - y), 0) /
      xs.reduce((n, v) => n + (v - x) ** 2, 0);
    const delta = mean(ys.slice(-width)) - mean(ys.slice(0, width));
    return { perHour, delta };
  };
  const heap = trend("heapUsed"), rss = trend("rss"), modules = trend("modules");
  const plateau = !(heap.perHour > 16 * MiB && heap.delta > 4 * MiB) &&
    !(rss.perHour > 96 * MiB && rss.delta > 64 * MiB) && modules.delta <= 2;
  return { plateau, samples: tail.length, heap, rss, modules };
}

export function smallReport(value: unknown) {
  const text = JSON.stringify(value);
  assert(Buffer.byteLength(text) <= 256 * 1024, "numeric soak report exceeded 256 KiB");
  return text;
}
