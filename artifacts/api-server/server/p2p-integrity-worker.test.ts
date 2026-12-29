import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { openP2PIntegrityWorker } from "../../nexusos/src/lib/p2p-integrity-worker";
import { IncrementalFileMerkle } from "@shared/p2p-integrity";

/** Synthetic port faults only. Native audits execute the real emitted WLS worker. */
class Port {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = 0;
  hash = sha256.create();
  tree?: IncrementalFileMerkle;
  count = 0;
  stalled = false;
  mutate: (data: any) => any = data => data;
  emit(data: any, transfer: Transferable[] = []) {
    const snapshot = structuredClone(data, { transfer });
    this.onmessage?.({ data: this.mutate(snapshot) } as MessageEvent);
  }
  postMessage(data: any, transfer: Transferable[] = []) {
    if (this.stalled) return;
    data = structuredClone(data, { transfer });
    if (data.type === "start") {
      if (data.merkle) this.tree = new IncrementalFileMerkle(data.size);
      this.emit({ type: "ready" });
    } else if (data.type === "chunk") {
      this.hash.update(new Uint8Array(data.bytes)); this.tree?.update(new Uint8Array(data.bytes));
      this.count += data.bytes.byteLength;
      this.emit({ type: "chunk", bytes: data.bytes, received: this.count }, [data.bytes]);
    } else if (data.type === "finish") this.emit({
      type: "done", digest: Array.from(this.hash.digest(), b => b.toString(16).padStart(2, "0")).join(""),
      hashedBytes: this.count, trace: ["SHA256_STREAM", "RETURN"], merkle: this.tree?.finish() ?? null,
    });
  }
  terminate() { this.terminated++; this.hash.destroy(); this.tree?.clear(); }
  options() { return { createWorker: () => this as unknown as Worker }; }
}
describe("live integrity worker owner", () => {
  it("returns transferred input ownership for the wire path and terminates on completion", async () => {
    const port = new Port(), job = await openP2PIntegrityWorker(3, true, port.options());
    const input = new Uint8Array([1, 2, 3]);
    const returned = await job.write(input.buffer);
    expect(input.byteLength).toBe(0);
    expect([...returned]).toEqual([1, 2, 3]);
    const result = await job.finish();
    expect(result.digest).toBe(Array.from(sha256(returned), b => b.toString(16).padStart(2, "0")).join(""));
    expect(result.merkle?.leaves).toHaveLength(1);
    expect(port.terminated).toBe(1);
    job.close(); expect(port.terminated).toBe(1);
  });
  it.each(["digest", "count", "trace", "merkle", "extra"])("rejects corrupt %s terminal metadata", async kind => {
    const port = new Port(), job = await openP2PIntegrityWorker(0, false, port.options());
    port.mutate = data => {
      if (kind === "digest") data.digest = "bad";
      if (kind === "count") data.hashedBytes = 1;
      if (kind === "trace") data.trace = ["SHA256"];
      if (kind === "merkle") data.merkle = {};
      if (kind === "extra") data.extra = true;
      return data;
    };
    await expect(job.finish()).rejects.toThrow("Invalid");
    expect(port.terminated).toBe(1);
  });
  it.each(["wrong-type", "empty", "oversize", "undeclared"])("disposes a job on %s input", async kind => {
    const port = new Port(), job = await openP2PIntegrityWorker(kind === "oversize" ? 65537 : 1, false, port.options());
    const input = kind === "wrong-type" ? undefined : new ArrayBuffer(kind === "empty" ? 0 : kind === "oversize" ? 65537 : 2);
    await expect(job.write(input as ArrayBuffer)).rejects.toThrow();
    expect(port.terminated).toBe(1);
  });
  it("rejects incorrect acknowledgements and truncated input", async () => {
    const port = new Port(), job = await openP2PIntegrityWorker(1, false, port.options());
    port.mutate = data => ({ ...data, received: 2 });
    await expect(job.write(new ArrayBuffer(1))).rejects.toThrow("acknowledgement");
    expect(port.terminated).toBe(1);
    const second = new Port(), short = await openP2PIntegrityWorker(1, false, second.options());
    await expect(short.finish()).rejects.toThrow("Incomplete"); expect(second.terminated).toBe(1);
  });
  it("terminates on a real pending-request timeout and permits an independent recovery job", async () => {
    const port = new Port(); port.stalled = true;
    await expect(openP2PIntegrityWorker(1, false, { ...port.options(), timeoutMs: 10 })).rejects.toThrow("closed");
    expect(port.terminated).toBe(1);
    const second = new Port(), recovered = await openP2PIntegrityWorker(0, false, second.options());
    expect((await recovered.finish()).digest).toHaveLength(64);
  });
  it("aborts during startup and an in-flight chunk, without creating a pre-aborted worker", async () => {
    const pre = new AbortController(); pre.abort();
    const unused = new Port();
    await expect(openP2PIntegrityWorker(1, false, { ...unused.options(), signal: pre.signal })).rejects.toThrow();
    expect(unused.terminated).toBe(0);
    const waiting = new Port(); waiting.stalled = true;
    const controller = new AbortController();
    const opening = openP2PIntegrityWorker(1, false, { ...waiting.options(), signal: controller.signal });
    const rejected = expect(opening).rejects.toThrow("closed"); controller.abort(); await rejected;
    expect(waiting.terminated).toBe(1);
    const port = new Port(), abort = new AbortController();
    const job = await openP2PIntegrityWorker(1, false, { ...port.options(), signal: abort.signal });
    port.stalled = true;
    const writing = expect(job.write(new ArrayBuffer(1))).rejects.toThrow("closed");
    abort.abort(); await writing; expect(port.terminated).toBe(1);
  });
  it("rejects overlapping requests rather than accepting unbounded queued payloads", async () => {
    const port = new Port(), job = await openP2PIntegrityWorker(2, false, port.options());
    port.stalled = true;
    const first = expect(job.write(new ArrayBuffer(1))).rejects.toThrow();
    const second = expect(job.write(new ArrayBuffer(1))).rejects.toThrow();
    await Promise.all([first, second]); expect(port.terminated).toBe(1);
  });
});
