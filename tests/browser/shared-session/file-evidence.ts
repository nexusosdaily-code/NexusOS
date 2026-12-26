// Pace only reads of this fixture's source File. Transport, hashing, native
// message delivery, acknowledgements and receiver progress remain untouched.
export function pacedSource(file: File, batchBytes: number) {
  const nativeSlice = file.slice.bind(file);
  let allowedThrough = batchBytes;
  let pendingOffset: number | null = null;
  let wake: (() => void) | undefined;
  file.slice = (start = 0, end = file.size, type = "") => {
    const blob = nativeSlice(start, end, type);
    const nativeRead = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = async () => {
      if (end > allowedThrough) {
        if (wake) throw new Error("Only one source read may be pending");
        pendingOffset = start;
        await new Promise<void>(resolve => { wake = resolve; });
        pendingOffset = null;
      }
      return nativeRead();
    };
    return blob;
  };
  return {
    pendingOffset: () => pendingOffset,
    advance() {
      if (!wake) throw new Error("No paced source read is pending");
      allowedThrough += batchBytes;
      const resolve = wake;
      wake = undefined;
      resolve();
    },
  };
}

// Passive listeners on the actual native receiver. Never dispatch messages or
// substitute counters/results for the component's own transport callbacks.
export function observeFileChannel(channel: RTCDataChannel) {
  const evidence = { channel, bytes: 0, chunks: 0, endMessages: 0 };
  channel.addEventListener("message", event => {
    if (typeof event.data === "string") {
      evidence.endMessages++;
    } else {
      const bytes = event.data instanceof ArrayBuffer ? event.data.byteLength :
        event.data instanceof Blob ? event.data.size : 0;
      if (!bytes) throw new Error("Expected a native binary file message");
      evidence.bytes += bytes;
      evidence.chunks++;
    }
  });
  return evidence;
}
