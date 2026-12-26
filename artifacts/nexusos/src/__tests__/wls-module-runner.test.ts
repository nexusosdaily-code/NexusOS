import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runModuleInWorker } from "../lib/wls-module-runner";

class TestWorker {
  static all: TestWorker[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string }) => void;
  onmessageerror?: () => void;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor(public url: URL, public options: unknown) { TestWorker.all.push(this); }
}
beforeEach(() => { vi.useFakeTimers(); TestWorker.all = []; vi.stubGlobal("Worker", TestWorker); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it("uses the native worker-aware module URL and terminates after a validated result", async () => {
  const job = runModuleInWorker("// WLS-PY/2 module", {});
  const worker = TestWorker.all[0];
  expect(worker.url.pathname).toMatch(/workers\/wls-python-module.worker.ts$/);
  expect(worker.options).toEqual({ type: "module" });
  const value = { profile: "WLS-PY/2", result: 7 };
  worker.onmessage!({ data: { ok: true, result: value } });
  await expect(job.promise).resolves.toBe(value);
  job.cancel();
  vi.advanceTimersByTime(6000);
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});
it("cancels immediately, terminates once and refuses a late success", async () => {
  const job = runModuleInWorker("source", {}), rejection = expect(job.promise).rejects.toThrow(/cancelled/);
  const worker = TestWorker.all[0];
  job.cancel();
  worker.onmessage!({ data: { ok: true, result: { profile: "WLS-PY/2" } } });
  await rejection;
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});
it("hard-terminates an unresponsive worker at exactly five seconds", async () => {
  const job = runModuleInWorker("source", {}), rejection = expect(job.promise).rejects.toThrow(/5-second deadline/);
  const worker = TestWorker.all[0];
  vi.advanceTimersByTime(4999); expect(worker.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1); await rejection;
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});
it.each(["wrong-profile", "runtime-error", "unreadable", "worker-error"])("rejects %s and terminates", async kind => {
  const job = runModuleInWorker("source", {}), rejection = expect(job.promise).rejects.toThrow();
  const worker = TestWorker.all[0];
  if (kind === "unreadable") worker.onmessageerror!();
  else if (kind === "worker-error") worker.onerror!({ message: "load failed" });
  else worker.onmessage!({ data: kind === "runtime-error" ? { ok: false, error: "Line 8: rejected" } : { ok: true, result: { profile: "WLS-PY/1" } } });
  await rejection;
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});
