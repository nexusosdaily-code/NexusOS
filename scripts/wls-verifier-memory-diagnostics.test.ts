import { describe, expect, it } from "vitest";
import { assessRetainedMemory, type MemorySample } from "./wls-verifier-memory-diagnostics";

const MiB = 1024 * 1024;
const samples = (growth: (cycle: number) => number): MemorySample[] =>
  Array.from({ length: 7 }, (_, index) => ({
    cycle: index * 4, phase: "retained", usedJSHeapBytes: 2 * MiB + growth(index * 4),
    totalJSHeapBytes: 64 * MiB, documents: 1, nodes: 150,
  }));

describe("local verifier retained-memory verdict", () => {
  it("ignores transient peaks and reserved heap capacity when retained use plateaus", () => {
    const input = samples(cycle => cycle === 0 ? 0 : MiB);
    input.push({ ...input[0], phase: "peak", usedJSHeapBytes: 80 * MiB });
    expect(assessRetainedMemory(input).sampledTransientPeakBytes).toBe(80 * MiB);
  });
  it("rejects accumulated retained memory", () => {
    expect(() => assessRetainedMemory(samples(cycle => cycle * MiB))).toThrow(/above warm baseline/);
  });
  it("rejects late growth even before it exceeds the absolute budget", () => {
    expect(() => assessRetainedMemory(samples(cycle => Math.max(0, cycle - 12) * 192 * 1024)))
      .toThrow(/bytes\/cycle/);
  });
  it("does not hide a final retained spike behind a tail median", () => {
    const input = samples(() => 0);
    input[6].usedJSHeapBytes += 5 * MiB;
    expect(() => assessRetainedMemory(input)).toThrow(/Final retained/);
  });
  it("rejects invalid or out-of-order measurements rather than passing NaN comparisons", () => {
    const input = samples(() => 0); input[3].usedJSHeapBytes = NaN;
    expect(() => assessRetainedMemory(input)).toThrow(/Invalid retained/);
    const order = samples(() => 0); order[3].cycle = 0;
    expect(() => assessRetainedMemory(order)).toThrow(/must advance/);
  });
  it("rejects document and DOM retention independently of JS heap", () => {
    const docs = samples(() => 0); docs[6].documents = 2;
    expect(() => assessRetainedMemory(docs)).toThrow(/document count/);
    const nodes = samples(() => 0); nodes[6].nodes = 1200;
    expect(() => assessRetainedMemory(nodes)).toThrow(/node count/);
  });
  it("refuses a short functional run as memory evidence", () => {
    expect(() => assessRetainedMemory(samples(() => 0).slice(0, 3))).toThrow(/six retained/);
  });
});
