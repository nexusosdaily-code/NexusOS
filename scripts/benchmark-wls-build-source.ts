import { performance } from "node:perf_hooks";
import { prepareBuild } from "../shared/wls-build-launch";
import { EXTENDED_BUILD_PROFILE } from "../shared/wls-build-contract";
import { maximumBuildSource } from "../tests/browser/wls-build-input-fixture";

// Controlled fixture, no auth, storage, or network. Heap excludes the host/browser.
const source = maximumBuildSource();
const measured = [];
for (let i=0;i<40;i++) {
  globalThis.gc?.();
  const before = process.memoryUsage();
  const started = performance.now();
  const review = prepareBuild(EXTENDED_BUILD_PROFILE,source);
  const compiled = performance.now();
  const afterCompile = process.memoryUsage();
  const result = review.run();
  const elapsed = performance.now();
  const afterRun = process.memoryUsage();
  if (result.result.output.join() !== "42" || result.cycles !== 965) throw new Error("Unexpected benchmark result");
  if (i >= 5) measured.push({
    compileMs:compiled-started, vmMs:elapsed-compiled,
    sampledHeapDelta:Math.max(afterCompile.heapUsed,afterRun.heapUsed)-before.heapUsed,
    instructions:review.core!.code.length, cycles:result.cycles, programBytes:Buffer.byteLength(review.program),
    outputBytes:Buffer.byteLength(result.result.output.join("\n")),
  });
}
const stats = (key:"compileMs"|"vmMs"|"sampledHeapDelta") => measured.map(run => run[key]).sort((a,b) => a-b);
const p95 = (key:Parameters<typeof stats>[0]) => Number(stats(key)[Math.ceil(measured.length*.95)-1].toFixed(2));
const { instructions, cycles, programBytes, outputBytes } = measured[0];
console.log(JSON.stringify({ profile:EXTENDED_BUILD_PROFILE, sourceBytes:Buffer.byteLength(source), programBytes,instructions,cycles,outputBytes,
  measuredRuns:measured.length, compileMsP95:p95("compileMs"), vmMsP95:p95("vmMs"),
  sampledHeapMiBP95:Number((p95("sampledHeapDelta")/2**20).toFixed(2)),
  maxRssMiB:Number((process.resourceUsage().maxRSS/1024).toFixed(2)),
},null,2));
