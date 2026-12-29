import { performance } from "node:perf_hooks";
import { compareReconciliationJson } from "../shared/transaction-reconciliation";
import { preparedReconciliationExample } from "../shared/transaction-reconciliation-example";
const json=await preparedReconciliationExample();
for(let i=0;i<10;i++) await compareReconciliationJson(json);
const before=process.memoryUsage().heapUsed,times:number[]=[];
for(let i=0;i<100;i++){
  const start=performance.now(),r=await compareReconciliationJson(json);
  if(r.status!=="matched"||r.writesPerformed!==0)throw new Error("Benchmark comparison failed");
  times.push(performance.now()-start);
}
times.sort((a,b)=>a-b);
console.log(JSON.stringify({runtime:process.version,count:times.length,bytes:Buffer.byteLength(json),
  p95Milliseconds:times[94],endMinusStartHeapBytes:process.memoryUsage().heapUsed-before,
  limitation:"Small warmed synthetic host-receipt comparisons; not peak heap, maximum input, independent checking or device evidence."},null,2));
