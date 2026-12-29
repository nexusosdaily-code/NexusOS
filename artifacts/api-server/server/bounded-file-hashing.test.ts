import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BoundedSha256, HASH_CHUNK_BYTES, HASH_MAX_BYTES, hashBlobHost } from "@shared/wls-binary-hash-host";
import { hashBlobInWorker } from "../../nexusos/src/lib/p2p-hash-worker";
import { buildExperimentalMerkle, MERKLE_CHUNK_BYTES, MERKLE_MAX_BYTES, verifyExperimentalChunk } from "@shared/experimental-file-merkle";

const reference = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
describe("bounded binary SHA-256 host adapter", () => {
  it.each([0, 1, 55, 56, 63, 64, 65, 65535, 65536, 65537, 200000])(
    "matches independent Node SHA-256 for %i bytes and offset views", async size => {
      const backing = Uint8Array.from({ length: size + 7 }, (_, i) => i % 251);
      const bytes = backing.subarray(7);
      const hash = new BoundedSha256(size);
      for (let i = 0; i < size; i += HASH_CHUNK_BYTES) hash.update(bytes.subarray(i, i + HASH_CHUNK_BYTES));
      expect(hash.finish()).toBe(reference(bytes));
      expect(await hashBlobHost(new Blob([bytes]))).toBe(reference(bytes));
      expect(() => hash.finish()).toThrow("closed");
      expect(() => hash.update(Uint8Array.of(1))).toThrow("closed");
    });
  it("matches the published abc vector", async () => {
    expect(await hashBlobHost(new Blob(["abc"]))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("rejects invalid bounds, chunks and truncated input without reuse", () => {
    for (const size of [-1, 0.1, NaN, Infinity, HASH_MAX_BYTES + 1]) expect(() => new BoundedSha256(size)).toThrow();
    for (const bytes of [new Uint8Array(0), new Uint8Array(HASH_CHUNK_BYTES + 1), Uint8Array.of(1, 2),
      new Uint8Array(new SharedArrayBuffer(1))]) {
      const hash = new BoundedSha256(1);
      expect(() => hash.update(bytes)).toThrow();
      expect(() => hash.finish()).toThrow("closed");
    }
    const hash = new BoundedSha256(1);
    expect(() => hash.finish()).toThrow("Incomplete");
    expect(() => hash.finish()).toThrow("closed");
  });
  it("cancels before and after reading without producing a digest", async () => {
    const before = new AbortController(); before.abort();
    await expect(hashBlobHost(new Blob(["abc"]), before.signal)).rejects.toThrow();
    const during = new AbortController();
    const blob = new Blob(["abc"]);
    const slice = blob.slice.bind(blob);
    vi.spyOn(blob, "slice").mockImplementation((...args) => {
      during.abort(); return slice(...args);
    });
    await expect(hashBlobHost(blob, during.signal)).rejects.toThrow();
  });
  it("reads only bounded slices without a whole-blob arrayBuffer call", async () => {
    const blob = new Blob([new Uint8Array(HASH_CHUNK_BYTES * 2 + 1)]);
    const wholeRead = vi.spyOn(blob, "arrayBuffer").mockRejectedValue(new Error("Whole file read"));
    const slices = vi.spyOn(blob, "slice");
    await expect(hashBlobHost(blob)).resolves.toBe(reference(new Uint8Array(blob.size)));
    expect(wholeRead).not.toHaveBeenCalled();
    expect(slices.mock.calls).toEqual([[0,65536],[65536,131072],[131072,196608]]);
  });
  it("ignores shadowed binary metadata rather than invoking input accessors", () => {
    const bytes = Uint8Array.of(97,98,99), getter = vi.fn(() => { throw new Error("Do not invoke"); });
    for (const key of ["buffer","byteLength","byteOffset"]) Object.defineProperty(bytes, key, { get: getter });
    const hash = new BoundedSha256(3); hash.update(bytes);
    expect(hash.finish()).toBe(reference(Uint8Array.of(97,98,99)));
    expect(getter).not.toHaveBeenCalled();
    const oversize = new Uint8Array(HASH_CHUNK_BYTES+1);
    Object.defineProperty(oversize, "byteLength", { value: 1 });
    expect(() => new BoundedSha256(1).update(oversize)).toThrow();
  });
});

function fakeWorker() {
  return { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null } as
    Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror">;
}
describe("worker ownership and failure paths", () => {
  it("terminates after success and removes handlers", async () => {
    const worker = fakeWorker();
    const promise = hashBlobInWorker(new Blob([]), { createWorker: () => worker });
    worker.onmessage!({ data: { type: "ready" } } as MessageEvent);
    worker.onmessage!({ data: { type: "done", digest: reference(new Uint8Array()) } } as MessageEvent);
    await expect(promise).resolves.toBe(reference(new Uint8Array()));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(worker.onmessage).toBeNull();
  });
  it.each(["malformed", "error", "messageerror", "cancel", "post"])("fails closed and terminates on %s", async kind => {
    const worker = fakeWorker(), controller = new AbortController();
    if (kind === "post") worker.postMessage = () => { throw new Error("Synthetic dispatch failure"); };
    const promise = hashBlobInWorker(new Blob([]), { signal: controller.signal, createWorker: () => worker });
    if (kind === "malformed") worker.onmessage!({ data: { digest: "x" } } as MessageEvent);
    if (kind === "error") worker.onerror!({} as ErrorEvent);
    if (kind === "messageerror") worker.onmessageerror!({} as MessageEvent);
    if (kind === "cancel") controller.abort();
    await expect(promise).rejects.toThrow();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("enforces the watchdog and refuses pre-aborted or invalid jobs before creating workers", async () => {
    vi.useFakeTimers();
    try {
      const worker = fakeWorker();
      const pending = expect(hashBlobInWorker(new Blob([]), { timeoutMs: 10, createWorker: () => worker })).rejects.toThrow("timed out");
      await vi.advanceTimersByTimeAsync(10); await pending;
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      const factory = vi.fn(() => fakeWorker()), controller = new AbortController(); controller.abort();
      await expect(hashBlobInWorker(new Blob([]), { signal: controller.signal, createWorker: factory })).rejects.toThrow();
      for (const timeoutMs of [0, 60001, NaN]) {
        await expect(hashBlobInWorker(new Blob([]), { timeoutMs, createWorker: factory })).rejects.toThrow();
      }
      expect(factory).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it("handles cancellation during worker construction without dispatching private input", async () => {
    const worker = fakeWorker(), controller = new AbortController();
    await expect(hashBlobInWorker(new Blob(["synthetic"]), { signal: controller.signal,
      createWorker: () => { controller.abort(); return worker; } })).rejects.toThrow();
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("sends only an acknowledged bounded chunk and refuses out-of-order completion", async () => {
    const worker = fakeWorker(), bytes = new Uint8Array(HASH_CHUNK_BYTES + 1), blob = new Blob([bytes]);
    const pending = hashBlobInWorker(blob, { createWorker: () => worker });
    worker.onmessage!({ data: { type: "ready" } } as MessageEvent);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(worker.postMessage).mock.calls;
    const message = calls[1][0];
    expect(message.type).toBe("chunk");
    expect(message.bytes.byteLength).toBe(HASH_CHUNK_BYTES);
    expect(calls[1][1]).toEqual([message.bytes]);
    // The final slice must not be read/dispatched without an acknowledgement.
    expect(calls).toHaveLength(2);
    worker.onmessage!({ data: { type: "done", digest: reference(bytes) } } as MessageEvent);
    await expect(pending).rejects.toThrow("Invalid");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

describe("experimental domain-separated Merkle verification", () => {
  it.each([0, 1, MERKLE_CHUNK_BYTES, MERKLE_CHUNK_BYTES * 2 + 3, MERKLE_CHUNK_BYTES * 4 + 1])(
    "verifies every leaf and rejects changed chunks/proofs for %i bytes", size => {
      const data = Uint8Array.from({ length: size }, (_, i) => i % 251), tree = buildExperimentalMerkle(data);
      for (let i = 0; i < Math.max(1, Math.ceil(size / MERKLE_CHUNK_BYTES)); i++) {
        const chunk = data.slice(i * MERKLE_CHUNK_BYTES, (i + 1) * MERKLE_CHUNK_BYTES);
        expect(verifyExperimentalChunk(chunk, i, size, tree.proof(i), tree.root)).toBe(true);
        expect(verifyExperimentalChunk(chunk, i, size, [...tree.proof(i), "0".repeat(64)], tree.root)).toBe(false);
        expect(verifyExperimentalChunk(chunk, i, size, tree.proof(i), "0".repeat(64))).toBe(false);
        if (chunk.length) {
          chunk[0] ^= 1;
          expect(verifyExperimentalChunk(chunk, i, size, tree.proof(i), tree.root)).toBe(false);
        }
      }
    });
  it("matches an independently constructed odd-leaf tree using Node SHA-256", () => {
    const data = new Uint8Array(MERKLE_CHUNK_BYTES * 2 + 3);
    const leaf = (bytes: Uint8Array) => createHash("sha256").update(Buffer.from([0])).update(bytes).digest();
    const parent = (a: Buffer, b: Buffer) => createHash("sha256").update(Buffer.from([1])).update(a).update(b).digest();
    const a = leaf(data.subarray(0,MERKLE_CHUNK_BYTES)), b = leaf(data.subarray(MERKLE_CHUNK_BYTES,2*MERKLE_CHUNK_BYTES));
    const c = leaf(data.subarray(2*MERKLE_CHUNK_BYTES));
    expect(buildExperimentalMerkle(data).root).toBe(parent(parent(a,b),parent(c,c)).toString("hex"));
  });
  it("rejects bounds, nonbinary inputs, invalid indices and noncanonical odd siblings", () => {
    expect(() => buildExperimentalMerkle(new Uint8Array(MERKLE_MAX_BYTES+1))).toThrow();
    expect(() => buildExperimentalMerkle(new Uint8Array(new SharedArrayBuffer(1)))).toThrow();
    const bytes = new Uint8Array(MERKLE_CHUNK_BYTES * 2 + 1), tree = buildExperimentalMerkle(bytes);
    expect(() => tree.proof(-1)).toThrow();
    expect(() => tree.proof(3)).toThrow();
    expect(verifyExperimentalChunk(Uint8Array.of(0), 2, bytes.length, ["f".repeat(64), tree.proof(2)[1]], tree.root)).toBe(false);
    expect(verifyExperimentalChunk(Uint8Array.of(0), 2, bytes.length, [], tree.root)).toBe(false);
    expect(verifyExperimentalChunk(Uint8Array.of(0), NaN, bytes.length, [], tree.root)).toBe(false);
  });
});
