import { BoundedSha256, HASH_CHUNK_BYTES, hashBlobHost } from "../../shared/wls-binary-hash-host";
import { hashBlobInWorker } from "../../client/src/lib/p2p-hash-worker";
import { buildExperimentalMerkle, MERKLE_CHUNK_BYTES, verifyExperimentalChunk } from "../../shared/experimental-file-merkle";
import { BINARY_HASH_SOURCE } from "../../shared/wls-binary-hashing";
import { executeLibraryProgram } from "../../shared/wls-execution";

const worker = () => new Worker("/hash-worker.js", { type: "module" });
let cancellation: AbortController | undefined;
Object.assign(window, {
  wlsBinaryProbe() {
    const inputs = [new Uint8Array(), new TextEncoder().encode("abc"), new Uint8Array(65537).fill(255)];
    const results = inputs.map(input => {
      const result = executeLibraryProgram(BINARY_HASH_SOURCE, { input });
      return { digest: result.value, size: input.length, trace: result.trace };
    });
    let rejected = false;
    try { executeLibraryProgram(BINARY_HASH_SOURCE, { input: "abc" }); } catch { rejected = true; }
    if (!rejected) throw new Error("WLS binary negative control failed");
    return results;
  },
  async hashProbe(mode: string, size: number) {
    const bytes = new Uint8Array(size).fill(0x5a);
    let delayMs = 0;
    let maxTaskGapMs = 0;
    const start = performance.now();
    let previous = start;
    const heartbeat = setInterval(() => {
      const now = performance.now();
      maxTaskGapMs = Math.max(maxTaskGapMs, now - previous);
      previous = now;
    }, 1);
    const tick = new Promise<void>(resolve => setTimeout(() => { delayMs = performance.now() - start; resolve(); }, 0));
    let digest: string;
    if (mode === "worker") digest = await hashBlobInWorker(new Blob([bytes]), { createWorker: worker });
    else if (mode === "blob-main") digest = await hashBlobHost(new Blob([bytes]));
    else if (mode === "blob-main-p2p") {
      const blob = new Blob([bytes]), hash = new BoundedSha256(size);
      for (let offset = 0; offset < size; offset += 16384) {
        hash.update(new Uint8Array(await blob.slice(offset, offset + 16384).arrayBuffer()));
      }
      digest = hash.finish();
    }
    else {
      const hash = new BoundedSha256(size);
      for (let offset = 0; offset < size; offset += HASH_CHUNK_BYTES) hash.update(bytes.subarray(offset, offset + HASH_CHUNK_BYTES));
      digest = hash.finish();
    }
    const elapsedMs = performance.now() - start;
    await tick;
    await new Promise(resolve => setTimeout(resolve, 0));
    clearInterval(heartbeat);
    return { digest, elapsedMs, delayMs, maxTaskGapMs };
  },
  async cancelProbe() {
    const controller = new AbortController();
    cancellation = controller;
    const result = hashBlobInWorker(new Blob([new Uint8Array(64 * 1024 * 1024)]),
      { createWorker: worker, signal: controller.signal });
    try { await result; return false; } catch (error) { return (error as Error).name === "AbortError"; }
    finally { cancellation = undefined; }
  },
  cancelActiveHash() { cancellation?.abort(); },
  async workerProtocolProbe() {
    const outcomes: string[] = [];
    for (const kind of ["negative-size", "oversize", "chunk-before-start", "truncated", "transfer"]) {
      outcomes.push(await new Promise<string>((resolve, reject) => {
        const target = worker();
        const timer = setTimeout(() => { target.terminate(); reject(new Error("Protocol probe timed out")); }, 10000);
        const done = (result: string) => { clearTimeout(timer); target.terminate(); resolve(result); };
        target.onerror = () => { clearTimeout(timer); target.terminate(); reject(new Error("Protocol worker fault")); };
        target.onmessage = event => {
          const data = event.data;
          if (kind !== "transfer" && data.error === "Bounded file hashing failed") { done(kind); return; }
          if (data.type === "ready" && kind === "truncated") target.postMessage({ type: "finish" });
          else if (data.type === "ready" && kind === "transfer") {
            const bytes = new Uint8Array([97,98,99]).buffer;
            target.postMessage({ type: "chunk", bytes }, [bytes]);
            if (bytes.byteLength !== 0) { clearTimeout(timer); target.terminate(); reject(new Error("Chunk was not transferred")); }
          } else if (data.type === "chunk" && data.received === 3 && kind === "transfer") target.postMessage({ type: "finish" });
          else if (data.type === "done" && data.digest === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" &&
              kind === "transfer") done(kind);
          else { clearTimeout(timer); target.terminate(); reject(new Error("Unexpected protocol response")); }
        };
        target.postMessage(kind === "chunk-before-start" ? { type: "chunk", bytes: new ArrayBuffer(1) } :
          { type: "start", size: kind === "negative-size" ? -1 : kind === "oversize" ? 256 * 1024 * 1024 + 1 : 3 });
      }));
    }
    return outcomes;
  },
  merkleProbe() {
    const bytes = new Uint8Array(4 * 1024 * 1024).fill(0x5a);
    const start = performance.now(), tree = buildExperimentalMerkle(bytes);
    const buildMs = performance.now() - start;
    const chunk = bytes.subarray(0, MERKLE_CHUNK_BYTES), proof = tree.proof(0), verifyStart = performance.now();
    if (!verifyExperimentalChunk(chunk, 0, bytes.length, proof, tree.root)) throw new Error("Merkle verification failed");
    return { root: tree.root, buildMs, verifyChunkMs: performance.now() - verifyStart, proofBytes: proof.length * 32 };
  },
});
document.body.textContent = "Isolated synthetic hashing audit. No accounts, files, storage or application APIs.";
