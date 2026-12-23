import { boundedBinaryView, checkHashSize, HASH_CHUNK_BYTES } from "@shared/wls-binary-hash-host";
import { validateMerkleReceipt, type MerkleReceipt } from "@shared/p2p-integrity";

export type IntegrityResult = { digest: string; merkle: MerkleReceipt | null };
type WorkerPort = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror">;
type Options = { signal?: AbortSignal; createWorker?: () => WorkerPort; timeoutMs?: number };
/** One in-flight chunk, real pinned WLS execution, no silent fallback or prehash. */
export async function openP2PIntegrityWorker(size: number, merkle: boolean, options: Options = {}) {
  checkHashSize(size); options.signal?.throwIfAborted();
  const timeout = options.timeoutMs ?? 60_000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60_000) throw new Error("Invalid integrity timeout");
  const worker = options.createWorker?.() ??
    new Worker(new URL("../workers/p2p-integrity.worker.ts", import.meta.url), { type: "module" });
  let closed = false, written = 0;
  let pending: { type: string; resolve: (data: any) => void; reject: (error: Error) => void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    if (closed) return;
    closed = true; clearTimeout(timer);
    options.signal?.removeEventListener("abort", close);
    worker.onmessage = worker.onerror = worker.onmessageerror = null; worker.terminate();
    const current = pending; pending = undefined; current?.reject(new Error("Integrity worker closed"));
  };
  worker.onerror = worker.onmessageerror = close;
  worker.onmessage = event => {
    const current = pending, data = event.data;
    if (!current || data?.type !== current.type) { close(); return; }
    pending = undefined; clearTimeout(timer); current.resolve(data);
  };
  const request = (type: string, message: unknown, transfer: Transferable[] = []) => new Promise<any>((resolve, reject) => {
    if (closed || pending) { reject(new Error("Integrity worker unavailable")); return; }
    pending = { type, resolve, reject };
    timer = setTimeout(close, timeout);
    try { worker.postMessage(message, transfer); } catch { close(); }
  });
  options.signal?.addEventListener("abort", close, { once: true });
  try {
    if (options.signal?.aborted) throw new Error("Integrity job cancelled");
    const ready = await request("ready", { type: "start", size, merkle });
    if (Object.keys(ready).length !== 1) throw new Error("Invalid integrity readiness");
  } catch (error) { close(); throw error; }
  return {
    async write(bytes: ArrayBuffer): Promise<Uint8Array> {
      let length: number;
      try {
        if (!(bytes instanceof ArrayBuffer)) throw new Error("Invalid buffer");
        length = boundedBinaryView(new Uint8Array(bytes)).byteLength;
      } catch { close(); throw new Error("Invalid integrity chunk"); }
      if (length < 1 || length > HASH_CHUNK_BYTES || written + length > size) {
        close(); throw new Error("Invalid integrity chunk");
      }
      try {
        const data = await request("chunk", { type: "chunk", bytes }, [bytes]);
        if (Object.keys(data).length !== 3 || data.received !== written + length ||
            !(data.bytes instanceof ArrayBuffer) || data.bytes.byteLength !== length) throw new Error("Invalid integrity acknowledgement");
        written += length;
        return new Uint8Array(data.bytes);
      } catch (error) { close(); throw error; }
    },
    async finish(): Promise<IntegrityResult> {
      try {
        if (written !== size) throw new Error("Incomplete integrity input");
        const data = await request("done", { type: "finish" });
        if (Object.keys(data).length !== 5 || typeof data.digest !== "string" ||
            !/^[a-f0-9]{64}$/.test(data.digest) || data.hashedBytes !== size ||
            !Array.isArray(data.trace) || data.trace.join(",") !== "SHA256_STREAM,RETURN" ||
            (!merkle && data.merkle !== null)) throw new Error("Invalid integrity result");
        return { digest: data.digest, merkle: merkle ? validateMerkleReceipt(data.merkle, size) : null };
      } finally { close(); }
    },
    close,
  };
}
