import { performance } from "node:perf_hooks";
import { compareTransactionJson } from "../shared/transaction-integration";
import { integrationFixture } from "./transaction-integration-fixtures";

const fixtures=await Promise.all((["transfer","bundle","stake"] as const).map(integrationFixture));
for (const f of fixtures) await compareTransactionJson(JSON.stringify(f.proposal),f.context);
const initial=process.memoryUsage().heapUsed, times:number[]=[];
for(let i=0;i<100;i++){
  const f=fixtures[i%fixtures.length],start=performance.now();
  const result=await compareTransactionJson(JSON.stringify(f.proposal),f.context);
  if(result.writesPerformed!==0)throw new Error("Unexpected effect");
  times.push(performance.now()-start);
}
times.sort((a,b)=>a-b);
const p95=times[94],heapDelta=Math.max(0,process.memoryUsage().heapUsed-initial);
console.log(JSON.stringify({runtime:process.version,fixtures:100,p95Ms:+p95.toFixed(3),
  observedHeapDeltaBytes:heapDelta,largestEvidenceBytes:Math.max(...fixtures.map(f=>Buffer.byteLength(JSON.stringify(f.proposal)))),
  scope:"Warmed Node synthetic-only comparison; not peak memory, browser/device performance or financial execution"},null,2));
if(p95>100 || heapDelta>32*1024*1024)throw new Error("Proposed Node comparison budget exceeded");
