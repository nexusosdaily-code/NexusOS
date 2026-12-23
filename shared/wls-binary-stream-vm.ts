import { boundedBinaryView, BoundedSha256 } from "./wls-binary-hash-host";
import { compileStreamingBinary, STREAM_BINARY_LIMITS, streamFail } from "./wls-binary-stream-compiler";
export { compileStreamingBinary, STREAM_BINARY_PROFILE, STREAM_BINARY_LIMITS } from "./wls-binary-stream-compiler";

/** Borrowed views (possibly into much larger buffers) never cross a yield. */
function snapshot(input: unknown, remaining: number) {
  const view = boundedBinaryView(input);
  if (!view.byteLength || view.byteLength > STREAM_BINARY_LIMITS.chunkBytes ||
      view.byteLength > remaining) streamFail("Invalid streaming chunk or byte count");
  return new Uint8Array(view);
}

/**
 * Trusted embedder push interface, not an I/O capability. No producers, files,
 * chunk queues or whole-input values are accepted/retained by the interpreter.
 * State and terminal cleanup belong only to this execution. Separate calls
 * represent independently admitted jobs; this interface supplies no admission policy.
 */
export function createStreamingBinaryExecution(
  source: string, declarations: Readonly<Record<string, number>>, options: { signal?: AbortSignal } = {},
) {
  const code = compileStreamingBinary(source);
  const operations = code.slice(0, -1);
  if (!declarations || typeof declarations !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(declarations))) streamFail("Expected plain streaming declarations");
  const keys = Reflect.ownKeys(declarations);
  if (keys.length !== operations.length) streamFail("Exact streaming declarations required");
  const sizes = new Map<string, number>();
  let declaredBytes = 0;
  for (const op of operations) {
    const name = op.args[1];
    const descriptor = Object.getOwnPropertyDescriptor(declarations, name);
    if (!descriptor || !("value" in descriptor)) streamFail("Streaming declarations must be data");
    const size: unknown = descriptor.value;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 ||
        size > STREAM_BINARY_LIMITS.totalBytes) streamFail("Invalid declared byte count");
    declaredBytes += size;
    if (declaredBytes > STREAM_BINARY_LIMITS.totalBytes) streamFail("Streaming cumulative work limit exceeded");
    sizes.set(name, size);
  }
  let state: "open" | "failed" | "completed" = "open";
  let failure: unknown, busy = false, index = 0, received = 0, hashedBytes = 0;
  let chunks = 0;
  let hash: BoundedSha256 | undefined, owned: Uint8Array | undefined, peakOwnedBytes = 0;
  const digests = new Map<string, string>();
  const trace: { op: string; line: number }[] = [];
  const signal = options.signal;
  const clearOwned = () => { owned?.fill(0); owned = undefined; };
  const cleanup = () => {
    clearOwned(); hash?.destroy(); hash = undefined;
    digests.clear(); sizes.clear(); trace.length = 0;
    signal?.removeEventListener("abort", onAbort);
  };
  const fail = (error: unknown): never => {
    if (state === "open") { state = "failed"; failure = error; cleanup(); }
    throw state === "failed" ? failure : new Error("Streaming execution is closed");
  };
  const check = () => {
    if (state === "failed") throw failure;
    if (state !== "open") throw new Error("Streaming execution is closed");
  };
  const onAbort = () => {
    if (state === "open") {
      state = "failed"; failure = signal!.reason; cleanup();
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const current = (name: string) => {
    check();
    if (busy) streamFail("Overlapping streaming operation");
    const op = operations[index];
    if (!op || op.args[1] !== name) streamFail("Stream supplied out of source order");
    return op;
  };
  return Object.freeze({
    /** Snapshots immediately, before yielding. Caller bytes are never erased. */
    async write(name: string, input: unknown): Promise<void> {
      try {
        current(name);
        if (chunks >= STREAM_BINARY_LIMITS.chunks) streamFail("Streaming chunk work limit exceeded");
        owned = snapshot(input, sizes.get(name)! - received);
        input = undefined; // Do not retain a caller subview/backing buffer across the await.
        chunks++;
        peakOwnedBytes = Math.max(peakOwnedBytes, owned.byteLength);
        busy = true;
        // A normal task, not a microtask: timer-driven cancellation can run.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        check();
        hash ??= new BoundedSha256(sizes.get(name)!);
        hash.update(owned!);
        received += owned!.byteLength; hashedBytes += owned!.byteLength;
        clearOwned();
      } catch (error) { fail(error); }
      finally { busy = false; }
    },
    /** Required even for zero bytes; exact length alone is not an EOF marker. */
    end(name: string): void {
      try {
        const op = current(name);
        if (received !== sizes.get(name)) streamFail("Incomplete streaming input");
        hash ??= new BoundedSha256(sizes.get(name)!);
        digests.set(op.args[0], hash.finish());
        hash = undefined; received = 0; index++;
        trace.push({ op: op.op, line: op.line });
      } catch (error) { fail(error); }
    },
    finish() {
      try {
        check();
        if (busy || index !== operations.length) streamFail("Unfinished streaming execution");
        const last = code.at(-1)!;
        const value = digests.get(last.args[0])!;
        const result = { value, hashedBytes, declaredBytes,
          trace: [...trace, { op: last.op, line: last.line }] };
        state = "completed"; cleanup();
        return result;
      } catch (error) { return fail(error); }
    },
    /** Caller must dispose abandoned jobs, including jobs waiting for input. */
    cancel(reason: unknown = new Error("Streaming execution cancelled")) {
      if (state === "open") { state = "failed"; failure = reason; cleanup(); }
    },
    get status() {
      return Object.freeze({ state, hashedBytes, chunks, ownedBytes: owned?.byteLength ?? 0,
        peakOwnedBytes, activeHash: hash !== undefined });
    },
  });
}
