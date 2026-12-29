import assert from "node:assert/strict";
import { BROWSER_LANES, CHUNK_BYTES } from "./wls-streaming-browser-benchmark";

export const BROWSER_CONTROL_NAMES = [
  ...BROWSER_LANES.flatMap(lane => [`${lane}:wrong-oracle`, `${lane}:wrong-digest`, `${lane}:microtask-only`,
    ...["pre", "pending", "after-chunk"].map(phase => `${lane}:cancel-${phase}`),
    `${lane}:recovery-clearing`]),
  "wls:idle-disposal", "bounds:bytes", "bounds:rounds",
];

/** Independent parent-side acceptance gate: never trust a page's PASS alone. */
export function assertBrowserBenchmark(report: any, bytes: number, rounds: number, expected: string) {
  assert.equal(report.status, "PASS", JSON.stringify(report));
  assert.equal(report.bytes, bytes); assert.equal(report.rounds, rounds);
  assert.equal(report.chunkBytes, CHUNK_BYTES); assert.equal(report.expectedSha256, expected);
  assert.deepEqual(report.order, Array.from({ length: rounds }, (_, i) =>
    [...BROWSER_LANES.slice(i % 2), ...BROWSER_LANES.slice(0, i % 2)]));
  assert.deepEqual(report.results.map((row: any) => row.lane), BROWSER_LANES);
  assert.deepEqual(report.controls.map((row: any) => row.name), BROWSER_CONTROL_NAMES);
  assert.ok(report.controls.every((row: any) => row.evidence === true || typeof row.evidence === "string"));
  assert.equal(report.policy.rejected, 3);
  for (const directive of ["script-src", "connect-src", "worker-src"]) {
    assert.ok(report.policy.violations.some((value: string) => value.startsWith(directive)));
  }
  const timing = (sample: any, progress: boolean) => {
    for (const key of ["milliseconds", "maxTaskGapMs", "p95TaskGapMs", "terminalGapMs"]) {
      assert.ok(Number.isFinite(sample[key]) && sample[key] >= 0, key);
    }
    assert.ok(sample.maxTaskGapMs >= sample.p95TaskGapMs);
    assert.ok(Number.isSafeInteger(sample.timerTasks) && sample.timerTasks >= (progress ? 1 : 0));
    assert.equal(sample.controlEvents, sample.timerTasks);
  };
  timing(report.idle, true);
  for (const row of report.results) {
    assert.equal(row.samples.length, rounds);
    for (const sample of row.samples) {
      assert.equal(sample.digest, expected, "Independent Node/OpenSSL oracle");
      assert.equal(sample.chunks, Math.ceil(bytes / CHUNK_BYTES));
      assert.equal(sample.peakOwnedBytes, Math.min(bytes, CHUNK_BYTES));
      timing(sample, Math.ceil(bytes / CHUNK_BYTES) >= 16);
    }
    const times = row.samples.map((sample: any) => sample.milliseconds).sort((a: number, b: number) => a - b);
    assert.equal(row.minMs, times[0]); assert.equal(row.maxMs, times.at(-1));
    const middle = Math.floor(rounds / 2);
    assert.equal(row.medianMs, rounds % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2);
  }
}

export function assertEngineInventory(results: { engine: string }[], selected: string[]) {
  assert.deepEqual(results.map(result => result.engine), selected, "Every requested native engine must pass in order");
}
