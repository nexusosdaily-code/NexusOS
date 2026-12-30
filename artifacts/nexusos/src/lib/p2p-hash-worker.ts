import { HASH_CHUNK_BYTES, checkHashSize } from "@shared/wls-binary-hash-host";

type HashWorker = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror">;
type Options = { signal?: AbortSignal; timeoutMs?: number; createWorker?: () => HashWorker };

/** Experimental adapter. Live P2P retains its existing single-pass transfer hash. */
export function hashBlobInWorker(blob: Blob, options: Options = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    checkHashSize(blob.size);
    options.signal?.throwIfAborted();
    const timeoutMs = options.timeoutMs ?? 60_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
      throw new Error("Invalid hash timeout");
    }
    const worker = options.createWorker?.() ??
      new Worker(new URL("../workers/p2p-hash.worker.ts", import.meta.url), { type: "module" });
    let ended = false;
    let offset = 0;
    let phase: "starting" | "reading" | "chunk" | "finishing" = "starting";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error?: unknown, digest?: string) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      if (error !== undefined) reject(error); else resolve(digest!);
    };
    const abort = () => finish(options.signal?.reason ?? new Error("Hash cancelled"));
    const sendNext = async () => {
      if (offset === blob.size) {
        phase = "finishing"; worker.postMessage({ type: "finish" }); return;
      }
      phase = "reading";
      const expected = Math.min(HASH_CHUNK_BYTES, blob.size - offset);
      const bytes = await blob.slice(offset, offset + HASH_CHUNK_BYTES).arrayBuffer();
      if (ended) return;
      if (bytes.byteLength !== expected) throw new Error("Incomplete hash slice");
      offset += bytes.byteLength;
      phase = "chunk";
      worker.postMessage({ type: "chunk", bytes }, [bytes]);
    };
    worker.onmessage = event => {
      const data = event.data;
      if (data?.type === "ready" && phase === "starting" && Object.keys(data).length === 1) {
        void sendNext().catch(() => finish(new Error("Unable to read or dispatch hash chunk")));
      } else if (data?.type === "chunk" && phase === "chunk" && data.received === offset &&
          Object.keys(data).length === 2) {
        void sendNext().catch(() => finish(new Error("Unable to read or dispatch hash chunk")));
      } else if (data?.type === "done" && phase === "finishing" &&
          typeof data.digest === "string" && /^[a-f0-9]{64}$/.test(data.digest) &&
          Object.keys(data).length === 2) finish(undefined, data.digest);
      else finish(new Error("Invalid hash worker response"));
    };
    worker.onerror = () => finish(new Error("Hash worker failed"));
    worker.onmessageerror = () => finish(new Error("Hash worker message failed"));
    options.signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => finish(new Error("Hash worker timed out")), timeoutMs);
    if (options.signal?.aborted) { abort(); return; }
    try { worker.postMessage({ type: "start", size: blob.size }); } catch (error) { finish(error); }
  });
}
