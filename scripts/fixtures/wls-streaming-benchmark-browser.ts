import { BoundedSha256 } from "../../shared/wls-binary-hash-host";
import { createStreamingBinaryExecution } from "../../shared/wls-binary-stream-vm";
import {
  BROWSER_LANES, BENCHMARK_LIMITS, STREAM_SOURCE, benchmarkBrowserStreamingHash,
  executeBrowserHash, measureBrowserHash, requireEvidence as check, type Disposal,
} from "../wls-streaming-browser-benchmark";

declare const BENCHMARK_ORACLES: { bytes: number; rounds: number; expected: string; warm: string; probe: string };

async function rejection(action: () => unknown, message: string) {
  try { await action(); } catch (error) {
    check(String(error).includes(message), `Wrong rejection: ${String(error)}`);
    return String(error);
  }
  throw new Error(`Expected rejection: ${message}`);
}

async function audit(button: HTMLButtonElement) {
  // Enough ordinary tasks to observe native timer clamping in every engine.
  const probe = Uint8Array.from({ length: 1_048_576 }, (_, i) => i % 251);
  const controls: { name: string; evidence: unknown }[] = [];
  for (const lane of BROWSER_LANES) {
    controls.push({ name: `${lane}:wrong-oracle`, evidence: await rejection(
      () => measureBrowserHash(lane, probe, "0".repeat(64), button), "exact independent SHA-256") });
    const finish = BoundedSha256.prototype.finish;
    try {
      BoundedSha256.prototype.finish = function() { this.destroy(); return "0".repeat(64); };
      controls.push({ name: `${lane}:wrong-digest`, evidence: await rejection(
        () => measureBrowserHash(lane, probe, BENCHMARK_ORACLES.probe, button), "exact independent SHA-256") });
    } finally { BoundedSha256.prototype.finish = finish; }
    const nativeTimer = window.setTimeout;
    try {
      // Deliberately remove ordinary-task yields, but leave the independent
      // native setInterval observer intact. This must NOT produce valid evidence.
      window.setTimeout = ((callback: () => void, delay: number, ...args: unknown[]) => {
        check(delay === 0 && !args.length, "Unexpected timer in no-yield control");
        queueMicrotask(callback);
        return 0;
      }) as typeof window.setTimeout;
      controls.push({ name: `${lane}:microtask-only`, evidence: await rejection(
        () => measureBrowserHash(lane, probe, BENCHMARK_ORACLES.probe, button), "ordinary-task/control progress") });
    } finally { window.setTimeout = nativeTimer; }

    for (const phase of ["pre", "pending", "after-chunk"] as const) {
      const controller = new AbortController();
      const reason = new Error(`cancel:${phase}`);
      let disposal: Disposal | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const update = BoundedSha256.prototype.update;
      if (phase === "pre") controller.abort(reason);
      else if (phase === "pending") timer = setTimeout(() => controller.abort(reason), 0);
      else BoundedSha256.prototype.update = function(bytes) {
        update.call(this, bytes);
        // The next pending snapshot must be cleared without being hashed.
        timer = setTimeout(() => controller.abort(reason), 0);
      };
      const seen: Uint8Array[] = [];
      const destroy = BoundedSha256.prototype.destroy;
      let destroyed = 0;
      const hookedUpdate = BoundedSha256.prototype.update;
      BoundedSha256.prototype.update = function(bytes) {
        seen.push(bytes); return hookedUpdate.call(this, bytes);
      };
      BoundedSha256.prototype.destroy = function() { destroyed++; return destroy.call(this); };
      try {
        const evidence = await rejection(() => executeBrowserHash(lane, probe, {
          signal: controller.signal, onDisposed: status => { disposal = status; },
        }), `cancel:${phase}`);
        if (phase !== "pre") check(disposal?.state === "failed" && disposal.ownedBytes === 0 &&
          !disposal.activeHash, "Cancelled execution disposal");
        if (phase === "after-chunk") check(destroyed > 0 && seen.length === 1, "Cancelled live hash destroyed");
        check(seen.every(bytes => bytes.every(byte => byte === 0)), "Cancelled owned bytes cleared");
        check(probe.every((byte, i) => byte === i % 251), "Caller bytes preserved");
        controls.push({ name: `${lane}:cancel-${phase}`, evidence });
      } finally {
        clearTimeout(timer);
        BoundedSha256.prototype.update = update;
        BoundedSha256.prototype.destroy = destroy;
      }
    }
    const update = BoundedSha256.prototype.update, destroy = BoundedSha256.prototype.destroy;
    const seen: Uint8Array[] = [];
    let destroyed = 0;
    BoundedSha256.prototype.update = function(bytes) { seen.push(bytes); return update.call(this, bytes); };
    BoundedSha256.prototype.destroy = function() { destroyed++; return destroy.call(this); };
    try {
      await measureBrowserHash(lane, probe, BENCHMARK_ORACLES.probe, button);
      check(destroyed > 0 && seen.length === 16 && seen.every(bytes => bytes.every(byte => byte === 0)),
        "Recovery and success disposal");
      controls.push({ name: `${lane}:recovery-clearing`, evidence: true });
    } finally {
      BoundedSha256.prototype.update = update; BoundedSha256.prototype.destroy = destroy;
    }
  }
  const idle = createStreamingBinaryExecution(STREAM_SOURCE, { input: 2 });
  try {
    await idle.write("input", new Uint8Array([1]));
    idle.cancel();
    check(idle.status.state === "failed" && !idle.status.activeHash && idle.status.ownedBytes === 0,
      "Explicit abandoned idle execution disposal");
    controls.push({ name: "wls:idle-disposal", evidence: true });
  } finally { idle.cancel(); }
  for (const [bytes, rounds, name] of [
    [BENCHMARK_LIMITS.bytes + 1, 1, "bytes"], [1, BENCHMARK_LIMITS.rounds + 1, "rounds"],
  ] as const) controls.push({ name: `bounds:${name}`, evidence: await rejection(
    () => benchmarkBrowserStreamingHash(bytes, rounds, "", "", button), `Invalid benchmark ${name}`) });
  probe.fill(0);
  return controls;
}

// Run through a normal page task, not debugger evaluation (which can bypass CSP).
setTimeout(() => {
  (window as any).benchmarkResult = (async () => {
    const button = document.querySelector("button")!;
    const violations: string[] = [];
    document.addEventListener("securitypolicyviolation", event => { violations.push(event.violatedDirective); });
    const policy = [];
    policy.push(await rejection(() => { (0, eval)("1+1"); }, ""));
    policy.push(await rejection(() => fetch("/blocked"), ""));
    policy.push(await new Promise<string>((resolve, reject) => {
      let worker: Worker | undefined;
      const deadline = setTimeout(() => {
        worker?.terminate();
        reject(new Error("Native worker CSP error was not observed"));
      }, 1000);
      try {
        worker = new Worker("/blocked-worker.js");
        worker.onerror = event => {
          event.preventDefault(); clearTimeout(deadline); worker!.terminate();
          resolve("Native worker error event");
        };
        worker.onmessage = () => {
          clearTimeout(deadline); worker!.terminate(); reject(new Error("Forbidden worker executed"));
        };
      } catch (error) { clearTimeout(deadline); resolve(String(error)); }
    }));
    await new Promise(resolve => setTimeout(resolve, 50));
    check(["script-src", "connect-src", "worker-src"].every(prefix =>
      violations.some(value => value.startsWith(prefix))), "Native CSP negative controls");
    const controls = await audit(button);
    const report = await benchmarkBrowserStreamingHash(BENCHMARK_ORACLES.bytes, BENCHMARK_ORACLES.rounds,
      BENCHMARK_ORACLES.expected, BENCHMARK_ORACLES.warm, button);
    document.querySelector("output")!.textContent = JSON.stringify(report, null, 2);
    return { ...report, controls, policy: { rejected: policy.length, violations } };
  })().catch(error => ({ status: "FAIL", error: String(error), stack: error.stack }));
}, 0);
