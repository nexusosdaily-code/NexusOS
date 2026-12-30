import type { ModuleRunOptions, ModuleResult } from "@shared/wls-python-module-runtime";
/** Hard deadline + actual worker termination: cancellation never waits for VM cooperation. */
export function runModuleInWorker(source: string, options: Omit<ModuleRunOptions, "signal">): { promise: Promise<ModuleResult>; cancel: () => void } {
  const worker = new Worker(new URL("../workers/wls-python-module.worker.ts", import.meta.url), { type: "module" });
  let cancel = () => {};
  const promise = new Promise<ModuleResult>((resolve, reject) => {
    let finished = false;
    const finish = (error?: Error, result?: ModuleResult) => {
      if (finished) return;
      finished = true; clearTimeout(timer); worker.terminate();
      if (error) reject(error); else resolve(result!);
    };
    const timer = setTimeout(() => finish(new Error("Module worker exceeded its 5-second deadline")), 5000);
    cancel = () => finish(new Error("Module execution cancelled"));
    worker.onerror = event => finish(new Error(event.message || "Module worker failed"));
    worker.onmessageerror = () => finish(new Error("Unreadable module worker result"));
    worker.onmessage = event => {
      if (event.data?.ok === true && event.data.result?.profile === "WLS-PY/2") finish(undefined, event.data.result);
      else finish(new Error(typeof event.data?.error === "string" ? event.data.error : "Invalid module worker result"));
    };
    try { worker.postMessage({ source, options }); }
    catch (error) { finish(error instanceof Error ? error : new Error("Module worker input failed")); }
  });
  return { promise, cancel: () => cancel() };
}
