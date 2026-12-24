import assert from "node:assert/strict";
import type { CDPSession, Page } from "playwright-core";

export const MEMORY_SOAK_CYCLES = 120;
export const MEMORY_CHECKPOINT_CYCLES = 20;
const MiB = 1024 * 1024;

export type MemorySample = {
  cycle: number;
  phase: "peak" | "retained";
  usedJSHeapBytes: number;
  totalJSHeapBytes: number;
  documents: number | null;
  nodes: number | null;
};

/** Fixed budgets, not a limit derived from the observed run (which could hide a leak).
 * This measures page JS after native worker closure, not worker peaks or process RAM.
 */
export function assessRetainedMemory(samples: MemorySample[]) {
  const retained = samples.filter(sample => sample.phase === "retained");
  assert(retained.length >= 7, "Need a warm baseline and six retained-memory checkpoints");
  for (let index = 0; index < retained.length; index++) {
    assert(Number.isFinite(retained[index].usedJSHeapBytes) && retained[index].usedJSHeapBytes > 0,
      "Invalid retained heap measurement");
    if (index > 0) assert(retained[index].cycle > retained[index - 1].cycle, "Checkpoints must advance");
  }
  const baseline = retained[0];
  const tail = retained.slice(-3);
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const tailGrowthBytes = median(tail.map(sample => sample.usedJSHeapBytes)) - baseline.usedJSHeapBytes;
  const last = retained.at(-1)!;
  const finalGrowthBytes = last.usedJSHeapBytes - baseline.usedJSHeapBytes;
  const mid = retained[Math.floor(retained.length / 2)];
  const lateGrowthBytesPerCycle = (last.usedJSHeapBytes - mid.usedJSHeapBytes) / (last.cycle - mid.cycle);
  const budgets = { tailGrowthBytes: 4 * MiB, lateGrowthBytesPerCycle: 128 * 1024, nodeGrowth: 1000 };
  assert(tailGrowthBytes <= budgets.tailGrowthBytes, `Retained page JS grew ${tailGrowthBytes} bytes above warm baseline`);
  assert(finalGrowthBytes <= budgets.tailGrowthBytes, `Final retained page JS grew ${finalGrowthBytes} bytes`);
  assert(lateGrowthBytesPerCycle <= budgets.lateGrowthBytesPerCycle,
    `Late retained page JS grew ${lateGrowthBytesPerCycle} bytes/cycle`);
  for (const sample of retained) {
    if (sample.documents !== null && baseline.documents !== null)
      assert(sample.documents <= baseline.documents, "Retained document count grew");
    if (sample.nodes !== null && baseline.nodes !== null)
      assert(sample.nodes - baseline.nodes <= budgets.nodeGrowth, "Retained DOM node count grew");
  }
  return { budgets, tailGrowthBytes, finalGrowthBytes, lateGrowthBytesPerCycle,
    sampledTransientPeakBytes: Math.max(...samples.map(sample => sample.usedJSHeapBytes)),
    finalRetainedBytes: last.usedJSHeapBytes };
}

export async function openMemoryDiagnostics(page: Page, engine: string) {
  let session: CDPSession | undefined;
  if (engine === "chromium") {
    session = await page.context().newCDPSession(page);
    await session.send("Performance.enable");
  }
  // Do not invent measurements for engines without a supported precise diagnostic.
  // performance.memory is non-standard/quantized; it is not a retained-memory gate.
  const browserAPIs = await page.evaluate(() => ({
    performanceMemory: "memory" in performance,
    measureUserAgentSpecificMemory: "measureUserAgentSpecificMemory" in performance,
    crossOriginIsolated,
  }));
  return {
    support: { browserAPIs, retainedGate: session ? "CDP Performance + HeapProfiler + Memory" : null,
      scope: "page JS heap and DOM after native worker close; excludes process RAM and worker transient heaps",
      unavailableReason: session ? null : "No precise heap/collection diagnostic exposed by this runner for WebKit" },
    async sample(cycle: number, phase: MemorySample["phase"]): Promise<MemorySample | null> {
      if (!session) return null;
      if (phase === "retained") await session.send("HeapProfiler.collectGarbage");
      const { metrics } = await session.send("Performance.getMetrics");
      const metric = (name: string) => {
        const value = metrics.find(entry => entry.name === name)?.value;
        assert(value !== undefined && Number.isFinite(value) && value > 0, `Missing native metric ${name}`);
        return value;
      };
      const dom = await session.send("Memory.getDOMCounters");
      return { cycle, phase, usedJSHeapBytes: metric("JSHeapUsedSize"),
        totalJSHeapBytes: metric("JSHeapTotalSize"), documents: dom.documents, nodes: dom.nodes };
    },
    async close() { await session?.detach(); },
  };
}
