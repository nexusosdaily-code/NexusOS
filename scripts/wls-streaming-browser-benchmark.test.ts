import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BoundedSha256 } from "../shared/wls-binary-hash-host";
import { assertBrowserBenchmark, assertEngineInventory, BROWSER_CONTROL_NAMES } from "./wls-streaming-browser-evidence";
import {
  BENCHMARK_LIMITS, BROWSER_LANES, benchmarkBrowserStreamingHash, executeBrowserHash, measureBrowserHash,
  type Disposal,
} from "./wls-streaming-browser-benchmark";

function button() {
  const events = new EventTarget();
  return Object.assign(events, { click() { events.dispatchEvent(new Event("click")); } }) as unknown as HTMLButtonElement;
}
const inputOf = (bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => i % 251);
const digest = (input: Uint8Array) => createHash("sha256").update(input).digest("hex");

describe("browser benchmark contract (native engines audited by separate command)", () => {
  it.each([0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537])("preserves SHA-256 and disposal at %i bytes", async bytes => {
    const input = inputOf(bytes);
    for (const lane of BROWSER_LANES) {
      let disposed: Disposal | undefined;
      const result = await executeBrowserHash(lane, input, { onDisposed: status => { disposed = status; } });
      expect(result).toEqual({ digest: digest(input), chunks: Math.ceil(bytes / 65536),
        peakOwnedBytes: Math.min(bytes, 65536) });
      expect(disposed).toMatchObject({ state: "completed", ownedBytes: 0, activeHash: false });
      expect(input).toEqual(inputOf(bytes));
    }
  });
  it.each(BROWSER_LANES)("clears and destroys %s on a hash error", async lane => {
    let captured: Uint8Array | undefined, disposed: Disposal | undefined;
    const destroy = vi.spyOn(BoundedSha256.prototype, "destroy");
    const update = vi.spyOn(BoundedSha256.prototype, "update").mockImplementation(bytes => {
      captured = bytes; throw new Error("injected hash failure");
    });
    try {
      await expect(executeBrowserHash(lane, inputOf(65537), {
        onDisposed: status => { disposed = status; },
      })).rejects.toThrow("injected hash failure");
      expect(captured?.every(byte => byte === 0)).toBe(true);
      expect(disposed).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
      expect(destroy).toHaveBeenCalled();
    } finally { update.mockRestore(); destroy.mockRestore(); }
  });
  it.each(BROWSER_LANES)("does not publish a wrong %s digest", async lane => {
    const finish = vi.spyOn(BoundedSha256.prototype, "finish").mockReturnValue("0".repeat(64));
    try {
      await expect(measureBrowserHash(lane, inputOf(1), digest(inputOf(1)), button()))
        .rejects.toThrow("exact independent SHA-256");
    } finally { finish.mockRestore(); }
  });
  it.each(BROWSER_LANES)("observes task cancellation in %s and recovers independently", async lane => {
    const signal = new AbortController(), bytes = inputOf(65537);
    let disposal: Disposal | undefined;
    const timer = setTimeout(() => signal.abort(new Error("timer cancellation")), 0);
    try {
      await expect(executeBrowserHash(lane, bytes, { signal: signal.signal, onDisposed: status => { disposal = status; } }))
        .rejects.toThrow("timer cancellation");
      expect(disposal).toMatchObject({ state: "failed", ownedBytes: 0, activeHash: false });
    } finally { clearTimeout(timer); }
    expect((await executeBrowserHash(lane, bytes)).digest).toBe(digest(bytes));
  });
  it("rotates serial samples and keeps finite task-gap and control measurements", async () => {
    const bytes = inputOf(65537);
    const report = await benchmarkBrowserStreamingHash(bytes.length, 2, digest(bytes), digest(bytes.subarray(0, 65536)), button());
    expect(report.order).toEqual([["bounded-host", "compiled-wls"], ["compiled-wls", "bounded-host"]]);
    expect(report.idle.timerTasks).toBeGreaterThan(0);
    for (const row of report.results) {
      expect(row.samples).toHaveLength(2);
      expect(row.medianMs).toBe((row.samples[0].milliseconds + row.samples[1].milliseconds) / 2);
      for (const sample of row.samples) {
        expect(sample.maxTaskGapMs).toBeGreaterThanOrEqual(sample.p95TaskGapMs);
        expect(sample.controlEvents).toBe(sample.timerTasks);
      }
    }
  });
  it.each([-1, 0.5, NaN, Infinity, BENCHMARK_LIMITS.bytes + 1, "1", null])("rejects bytes %s before allocation", async value => {
    await expect(benchmarkBrowserStreamingHash(value as number, 1, "", "", button())).rejects.toThrow("Invalid benchmark bytes");
  });
  it.each([0, -1, 1.5, NaN, Infinity, BENCHMARK_LIMITS.rounds + 1, "3", null])("rejects rounds %s before allocation", async value => {
    await expect(benchmarkBrowserStreamingHash(0, value as number, "", "", button())).rejects.toThrow("Invalid benchmark rounds");
  });
});

describe("parent-side native evidence rejection", () => {
  function report() {
    const timing = { milliseconds: 10, timerTasks: 2, controlEvents: 2,
      maxTaskGapMs: 6, p95TaskGapMs: 6, terminalGapMs: 2 };
    return {
      status: "PASS", bytes: 1048576, rounds: 1, chunkBytes: 65536, expectedSha256: "oracle",
      idle: { ...timing }, order: [["bounded-host", "compiled-wls"]],
      controls: BROWSER_CONTROL_NAMES.map(name => ({ name, evidence: true })),
      policy: { rejected: 3, violations: ["script-src", "connect-src", "worker-src"] },
      results: BROWSER_LANES.map(lane => ({ lane, medianMs: 10, minMs: 10, maxMs: 10,
        samples: [{ ...timing, digest: "oracle", chunks: 16, peakOwnedBytes: 65536 }] })),
    };
  }
  it("accepts a complete contract and rejects missing or reordered engines", () => {
    expect(() => assertBrowserBenchmark(report(), 1048576, 1, "oracle")).not.toThrow();
    const engines = ["chromium", "firefox", "webkit"];
    expect(() => assertEngineInventory(engines.map(engine => ({ engine })), engines)).not.toThrow();
    expect(() => assertEngineInventory([{ engine: "chromium" }], engines)).toThrow();
    expect(() => assertEngineInventory([...engines].reverse().map(engine => ({ engine })), engines)).toThrow();
  });
  it.each([
    ["wrong digest", (r: any) => { r.results[1].samples[0].digest = "wrong"; }],
    ["missing round", (r: any) => { r.results[0].samples = []; }],
    ["missing negative control", (r: any) => { r.controls.pop(); }],
    ["missing CSP evidence", (r: any) => { r.policy.violations = []; }],
    ["blocked controls", (r: any) => { r.results[0].samples[0].timerTasks = 0; r.results[0].samples[0].controlEvents = 0; }],
    ["invalid latency", (r: any) => { r.results[0].samples[0].maxTaskGapMs = NaN; }],
    ["incorrect chunk bound", (r: any) => { r.results[0].samples[0].peakOwnedBytes++; }],
    ["fabricated median", (r: any) => { r.results[0].medianMs = 0; }],
  ] as const)("rejects page PASS with %s", (_name, mutate) => {
    const candidate = report(); mutate(candidate);
    expect(() => assertBrowserBenchmark(candidate, 1048576, 1, "oracle")).toThrow();
  });
});
