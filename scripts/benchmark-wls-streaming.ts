import { mkdir, writeFile } from "node:fs/promises";
import { benchmarkStreamingHash } from "./wls-streaming-benchmark";

// Fixed, bounded workload. No environment, file-input or executable parameters.
const directory = "generated-artifacts/wls-streaming-benchmark";
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/result.json`, JSON.stringify({ status: "RUNNING" }));
try {
  const result = await benchmarkStreamingHash();
  await writeFile(`${directory}/result.json`, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await writeFile(`${directory}/result.json`, JSON.stringify({ status: "FAIL", error: String(error) }) + "\n");
  throw error;
}
