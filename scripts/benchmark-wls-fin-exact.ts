import { performance } from "node:perf_hooks";
import { compareExactFinancialJson } from "../shared/transaction-integration";
import { FIN_EXACT_LIMITS, WLS_FIN_EXACT_PROFILE as profile } from "../shared/wls-fin-exact";

// All 12 slots use the largest operand/product, not just a small happy path.
const instruction = {
  op: "floor_ratio", a: "9223372036854775807", b: "9223372036854775807",
  denominator: "9223372036854775807",
};
const raw = JSON.stringify({ profile, instructions: Array(12).fill(instruction) });
const input = raw.padEnd(FIN_EXACT_LIMITS.bytes, " ");
const expected = JSON.stringify({ profile, results: Array(12).fill("9223372036854775807") });
for (let i = 0; i < 20; i++) compareExactFinancialJson(input, expected);
const initial = process.memoryUsage().heapUsed, times: number[] = [];
let sampledHeapGrowth = 0;
for (let i = 0; i < 100; i++) {
  const start = performance.now();
  const result = compareExactFinancialJson(input, expected);
  times.push(performance.now() - start);
  if (result.writesPerformed !== 0 || result.financialCapabilities !== false)
    throw new Error("Unexpected financial capability");
  sampledHeapGrowth = Math.max(sampledHeapGrowth, process.memoryUsage().heapUsed - initial);
}
times.sort((a, b) => a - b);
const p95 = times[94];
console.log(JSON.stringify({
  profile, runtime: process.version, comparisons: 100, instructionsPerComparison: 12,
  inputBytes: Buffer.byteLength(input), expectedBytes: Buffer.byteLength(expected),
  p95Ms: +p95.toFixed(3), sampledHeapGrowthBytes: sampledHeapGrowth,
  scope: "Synthetic isolated Node arithmetic only; sampled heap, not peak memory or browser/device evidence",
}, null, 2));
if (p95 > 50 || sampledHeapGrowth > 16 * 1024 * 1024)
  throw new Error("Exact numeric reference budget exceeded");
