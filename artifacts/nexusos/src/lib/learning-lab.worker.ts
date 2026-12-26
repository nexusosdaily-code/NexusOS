import { runLab, runLabSource } from "./learning-lab-core";

// Dedicated module worker: only pure bounded VM execution, no storage or network APIs.
self.onmessage = (event: MessageEvent) => {
  try {
    const { kind, input } = event.data;
    if (kind !== "lab" && kind !== "source") throw new Error("Unknown Learning Lab operation.");
    const result = kind === "lab" ? runLab(input) : runLabSource(input);
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : "WLS execution failed." });
  }
};
