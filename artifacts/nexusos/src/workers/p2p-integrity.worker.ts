import { createLockedStreamingPackageExecution } from "@shared/wls-package-lock";
import { P2P_WLS_LOCK, P2P_WLS_MANIFEST } from "@shared/p2p-wls-release";
import { IncrementalFileMerkle } from "@shared/p2p-integrity";

const port = self as unknown as { onmessage: (event: MessageEvent) => void; postMessage(data: unknown, transfer?: Transferable[]): void };
let job: Awaited<ReturnType<typeof createLockedStreamingPackageExecution>> | undefined;
let merkle: IncrementalFileMerkle | undefined;
let busy = false, ended = false, received = 0;
const abort = new AbortController();
function fail() {
  if (ended) return;
  ended = true; abort.abort(); job?.cancel(); merkle?.clear();
  port.postMessage({ type: "error" });
}
async function handle(data: any) {
  if (!data || typeof data !== "object") throw new Error("Invalid message");
  if (data.type === "start" && !job && Object.keys(data).length === 3 && typeof data.merkle === "boolean") {
    job = await createLockedStreamingPackageExecution(P2P_WLS_MANIFEST, P2P_WLS_LOCK, "stream.sha256", { input: data.size }, { signal: abort.signal });
    if (data.merkle) merkle = new IncrementalFileMerkle(data.size);
    port.postMessage({ type: "ready" });
  } else if (data.type === "chunk" && job && Object.keys(data).length === 2 && data.bytes instanceof ArrayBuffer) {
    const bytes = new Uint8Array(data.bytes);
    merkle?.update(bytes);
    await job.write("input", bytes);
    received += bytes.byteLength;
    // Return ownership to the sender for the existing wire chunks; no second Blob read.
    port.postMessage({ type: "chunk", received, bytes: data.bytes }, [data.bytes]);
  } else if (data.type === "finish" && job && Object.keys(data).length === 1) {
    await job.end("input");
    const result = job.finish();
    const receipt = merkle?.finish();
    ended = true;
    port.postMessage({ type: "done", digest: result.value, hashedBytes: result.hashedBytes,
      trace: result.trace.map(op => op.op), merkle: receipt ?? null });
  } else throw new Error("Invalid message");
}
port.onmessage = event => {
  if (busy || ended) { fail(); return; }
  busy = true;
  void handle(event.data).then(() => { busy = false; }, fail);
};
