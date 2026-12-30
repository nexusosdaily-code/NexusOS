import type { LabInput, LabResult } from "./learning-lab-core";
export { DEFAULT_LAB_INPUT, type LabInput, type LabResult } from "./learning-lab-core";

function job<T>(kind: "lab" | "source", input: unknown) {
  let cancel = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    let worker: Worker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (error?: Error, result?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
      }
      if (error) reject(error); else resolve(result!);
    };
    cancel = () => finish(new Error("Execution cancelled. No result was retained."));
    try {
      worker = new Worker(new URL("./learning-lab.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event) => {
        if (event.data?.ok === true && event.data.result != null) finish(undefined, event.data.result);
        else finish(new Error(typeof event.data?.error === "string" ? event.data.error : "Invalid worker result."));
      };
      worker.onerror = (event) => { event.preventDefault(); finish(new Error("Learning worker failed. You can retry.")); };
      worker.onmessageerror = () => finish(new Error("Learning worker returned unreadable data."));
      timer = setTimeout(() => finish(new Error("Execution exceeded the 10-second deadline.")), 10_000);
      worker.postMessage({ kind, input });
    } catch (error) {
      finish(error instanceof Error ? error : new Error("Browser workers are unavailable."));
    }
  });
  return { promise, cancel: () => cancel() };
}

export const createLabJob = (input: LabInput) => job<LabResult>("lab", input);
export const createSourceJob = (source: string) => job<{ output: string[]; cycles: number }>("source", source);
