import type { PortablePin } from "../../../shared/wls-portable-proof";
import type { AnyProofView as ProofView } from "../../../shared/wls-contract-signature";

// Includes worker startup, file reading, pin lookup, verification and final trust readback.
// This bounds elapsed work, not browser/process memory. Replay retains its separate 3s limit.
export const VERIFICATION_DEADLINE_MS = 10_000;
export type VerificationReply =
  | { type: "pin"; keyId: string }
  | { type: "verified"; view: ProofView; previewText?: string }
  | { type: "error"; message: string };

/** One disposable worker per attempt; never retry or fall back to main-page verification. */
export function verificationJob(
  createWorker: () => Worker,
  file: File,
  resolvePin: (keyId: string) => PortablePin | undefined | Promise<PortablePin | undefined>,
  accept: (reply: Extract<VerificationReply, {type: "verified"}>) => Promise<ProofView>,
  signal?: AbortSignal,
): Promise<ProofView> {
  return new Promise((resolve, reject) => {
    let worker: Worker | undefined;
    let settled = false;
    let phase: "pin" | "lookup" | "result" | "accept" = "pin";
    const stop = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker?.terminate();
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      stop();
      reject(error instanceof Error ? error : new Error("Local verification could not run safely."));
    };
    const abort = () => fail(new Error("Local verification was cancelled."));
    const timer = setTimeout(() => fail(new Error("Local verification exceeded its time limit.")), VERIFICATION_DEADLINE_MS);
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, {once: true});
    try {
      worker = createWorker();
      worker.onerror = () => fail(new Error("Local verification could not run safely."));
      worker.onmessageerror = () => fail(new Error("Could not read the local verification result."));
      worker.onmessage = async ({data}: MessageEvent<VerificationReply>) => {
        if (settled) return;
        try {
          if (data?.type === "error" && typeof data.message === "string") throw new Error(data.message);
          if (data?.type === "pin" && phase === "pin" && /^[a-f0-9]{64}$/.test(data.keyId)) {
            phase = "lookup";
            const pin = await resolvePin(data.keyId);
            if (!settled) {
              phase = "result";
              worker!.postMessage({type: "pin", pin});
            }
          } else if (data?.type === "verified" && phase === "result" && data.view) {
            phase = "accept";
            // Crypto work is finished, but cancellation/deadline still cover final trust readback.
            worker!.terminate();
            const view = await accept(data);
            if (settled) return;
            settled = true;
            stop();
            resolve(view);
          } else throw new Error("The local verifier returned an invalid response.");
        } catch (error) { fail(error); }
      };
      // Clone a bounded File handle, not a main-page decoded/parsed copy.
      worker.postMessage({type: "verify", file});
    } catch { fail(new Error("Could not start local verification.")); }
  });
}
