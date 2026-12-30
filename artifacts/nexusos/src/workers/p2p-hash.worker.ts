import { BoundedSha256 } from "@shared/wls-binary-hash-host";

// One job, one acknowledged transferable chunk at a time. Blob reads stay in
// their originating realm: cross-worker Blob reads fail in some WebKit hosts.
let hash: BoundedSha256 | undefined;
let started = false, ended = false, received = 0;
self.onmessage = (event: MessageEvent) => {
  try {
    if (ended) throw new Error("Closed");
    const data = event.data;
    if (!data || typeof data !== "object") throw new Error("Invalid message");
    if (data.type === "start" && !started && Object.keys(data).length === 2) {
      hash = new BoundedSha256(data.size); started = true;
      self.postMessage({ type: "ready" });
    } else if (data.type === "chunk" && hash && data.bytes instanceof ArrayBuffer &&
        Object.keys(data).length === 2) {
      hash.update(new Uint8Array(data.bytes)); received += data.bytes.byteLength;
      self.postMessage({ type: "chunk", received });
    } else if (data.type === "finish" && hash && Object.keys(data).length === 1) {
      const digest = hash.finish(); ended = true;
      self.postMessage({ type: "done", digest });
    } else throw new Error("Invalid message");
  } catch {
    ended = true; hash?.destroy();
    self.postMessage({ error: "Bounded file hashing failed" });
  }
};
