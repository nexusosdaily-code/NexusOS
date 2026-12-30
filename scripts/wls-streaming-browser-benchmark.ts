import { BoundedSha256 } from "../shared/wls-binary-hash-host";
import { createStreamingBinaryExecution } from "../shared/wls-binary-stream-vm";

export const BENCHMARK_LIMITS = Object.freeze({ bytes: 8 * 1024 * 1024, rounds: 5 });
export const CHUNK_BYTES = 65_536;
export const STREAM_SOURCE = 'WLS-BINARY-STREAM/1\nSHA256_STREAM ["digest","input"]\nRETURN ["digest"]';
export const BROWSER_LANES = ["bounded-host", "compiled-wls"] as const;
export type BrowserLane = typeof BROWSER_LANES[number];
export function requireEvidence(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function benchmarkInteger(value: unknown, min: number, max: number, name: string) {
  requireEvidence(typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max,
    `Invalid benchmark ${name}`);
  return value;
}

export type Disposal = { ownedBytes: number; activeHash: boolean; state: string };

/**
 * Scheduling-inclusive, one acknowledged snapshot at a time. No files or I/O.
 * Disposal reporting is also used by the isolated native cancellation audit.
 */
export async function executeBrowserHash(lane: BrowserLane, input: Uint8Array,
  options: { signal?: AbortSignal; onDisposed?: (status: Disposal) => void } = {}) {
  benchmarkInteger(input.byteLength, 0, BENCHMARK_LIMITS.bytes, "bytes");
  requireEvidence(BROWSER_LANES.includes(lane), "Invalid browser lane");
  options.signal?.throwIfAborted();
  let peakOwnedBytes = 0, chunks = 0, owned: Uint8Array | undefined;
  let host: BoundedSha256 | undefined;
  let job: ReturnType<typeof createStreamingBinaryExecution> | undefined;
  let completed = false;
  try {
    if (lane === "compiled-wls") {
      job = createStreamingBinaryExecution(STREAM_SOURCE, { input: input.byteLength }, { signal: options.signal });
      for (let offset = 0; offset < input.byteLength; offset += CHUNK_BYTES) {
        await job.write("input", input.subarray(offset, offset + CHUNK_BYTES));
      }
      job.end("input");
      const result = job.finish(), status = job.status;
      requireEvidence(result.hashedBytes === input.byteLength && result.declaredBytes === input.byteLength &&
        JSON.stringify(result.trace) === JSON.stringify([
          { op: "SHA256_STREAM", line: 2 }, { op: "RETURN", line: 3 },
        ]) && status.state === "completed" && !status.activeHash && status.ownedBytes === 0 &&
        status.chunks === Math.ceil(input.byteLength / CHUNK_BYTES) &&
        status.peakOwnedBytes === Math.min(input.byteLength, CHUNK_BYTES), "WLS execution evidence");
      completed = true;
      return { digest: result.value, peakOwnedBytes: status.peakOwnedBytes, chunks: status.chunks };
    }
    host = new BoundedSha256(input.byteLength);
    for (let offset = 0; offset < input.byteLength; offset += CHUNK_BYTES) {
      options.signal?.throwIfAborted();
      owned = input.slice(offset, offset + CHUNK_BYTES);
      peakOwnedBytes = Math.max(peakOwnedBytes, owned.byteLength);
      try {
        // Never replace with a microtask to improve a timing score.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        options.signal?.throwIfAborted();
        host.update(owned);
        chunks++;
      } finally { owned.fill(0); owned = undefined; }
    }
    const digest = host.finish();
    completed = true;
    return { digest, peakOwnedBytes, chunks };
  } finally {
    owned?.fill(0); owned = undefined;
    host?.destroy(); host = undefined;
    job?.cancel();
    options.onDisposed?.(job ? job.status : {
      state: completed ? "completed" : "failed", ownedBytes: 0, activeHash: false,
    });
  }
}

/** Timer-driven control activation is not physical input or a frame-rate test. */
export function observeBrowserControls(button: HTMLButtonElement) {
  const started = performance.now();
  let last = started, clicks = 0;
  const gaps: number[] = [];
  const clicked = () => { clicks++; };
  button.addEventListener("click", clicked);
  const timer = setInterval(() => {
    const now = performance.now();
    gaps.push(now - last); last = now;
    button.click();
  }, 1);
  return () => {
    clearInterval(timer);
    button.removeEventListener("click", clicked);
    const milliseconds = performance.now() - started;
    const tail = performance.now() - last;
    const sorted = [...gaps, tail].sort((a, b) => a - b);
    return { milliseconds, timerTasks: gaps.length, controlEvents: clicks,
      maxTaskGapMs: sorted.at(-1)!, p95TaskGapMs: sorted[Math.ceil(sorted.length * 0.95) - 1],
      terminalGapMs: tail };
  };
}

export async function measureBrowserHash(lane: BrowserLane, input: Uint8Array, expected: string,
  button: HTMLButtonElement) {
  const stop = observeBrowserControls(button);
  let responsiveness: ReturnType<typeof stop>;
  let result: Awaited<ReturnType<typeof executeBrowserHash>>;
  try { result = await executeBrowserHash(lane, input); }
  finally { responsiveness = stop(); }
  requireEvidence(result.digest === expected, `${lane}: exact independent SHA-256`);
  // Very short samples may finish before a separately clamped native timer.
  requireEvidence(result.chunks < 16 || (responsiveness.timerTasks > 0 && responsiveness.controlEvents > 0),
    `${lane}: ordinary-task/control progress required`);
  return { ...result, ...responsiveness };
}

export async function benchmarkBrowserStreamingHash(bytes: number, rounds: number,
  expected: string, warmExpected: string, button: HTMLButtonElement) {
  bytes = benchmarkInteger(bytes, 0, BENCHMARK_LIMITS.bytes, "bytes");
  rounds = benchmarkInteger(rounds, 1, BENCHMARK_LIMITS.rounds, "rounds");
  const input = Uint8Array.from({ length: bytes }, (_, index) => index % 251);
  try {
    const warm = input.subarray(0, CHUNK_BYTES);
    for (const lane of BROWSER_LANES) await measureBrowserHash(lane, warm, warmExpected, button);
    const stopIdle = observeBrowserControls(button);
    await new Promise<void>(resolve => setTimeout(resolve, 100));
    const idle = stopIdle();
    requireEvidence(idle.timerTasks > 0 && idle.controlEvents === idle.timerTasks, "Idle control progress");
    const samples = new Map<BrowserLane, Awaited<ReturnType<typeof measureBrowserHash>>[]>(
      BROWSER_LANES.map(lane => [lane, []]));
    const order: BrowserLane[][] = [];
    for (let round = 0; round < rounds; round++) {
      const rotated = [...BROWSER_LANES.slice(round % 2), ...BROWSER_LANES.slice(0, round % 2)];
      order.push(rotated);
      // Samples are strictly serial; never Promise.all measured lanes.
      for (const lane of rotated) samples.get(lane)!.push(await measureBrowserHash(lane, input, expected, button));
    }
    return { status: "PASS", bytes, rounds, chunkBytes: CHUNK_BYTES, order, idle,
      expectedSha256: expected,
      scope: "Synthetic desktop browser main-thread scheduling-inclusive experiment, not physical-phone or production throughput.",
      implementation: "Both lanes use existing TypeScript SHA-256 host code; compiled WLS adds admission/interpreter overhead, not WLS-written cryptography.",
      memoryBoundary: "Logical owned chunk only, excluding synthetic caller input, crypto state, runtime/GC heap and concurrent jobs.",
      results: BROWSER_LANES.map(lane => {
        const runs = samples.get(lane)!;
        const times = runs.map(run => run.milliseconds).sort((a, b) => a - b);
        const middle = Math.floor(times.length / 2);
        return { lane, samples: runs, medianMs: times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2,
          minMs: times[0], maxMs: times.at(-1)! };
      }),
    };
  } finally { input.fill(0); }
}
