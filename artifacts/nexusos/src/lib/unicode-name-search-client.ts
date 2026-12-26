import type { UnicodeNameSearchRequest, UnicodeNameSearchResponse } from "./unicode-name-search-protocol";

/** One worker per mounted search. IDs guard even already-queued old responses. */
export function createUnicodeNameSearchClient(
  version: string,
  createWorker = () => new Worker(new URL("../workers/unicode-name-search.worker.ts", import.meta.url), { type: "module" }),
) {
  let worker: Worker | undefined;
  let serial = 0;
  let pending: { id: number; resolve: (page: { points: number[]; total: number }) => void; reject: (error: Error) => void } | undefined;
  const stop = () => {
    worker?.terminate();
    worker = undefined;
  };
  const cancel = () => {
    serial++;
    pending?.reject(new DOMException("Search cancelled", "AbortError"));
    pending = undefined;
    stop(); // Interrupt active scans, not merely their presentation.
  };
  return {
    cancel,
    dispose: cancel,
    search(query: string, offset: number) {
      // Completed-query paging reuses the worker cache. Superseding an active
      // scan terminates it so a new query does not wait behind obsolete work.
      if (pending) cancel();
      const id = ++serial;
      return new Promise<{ points: number[]; total: number }>((resolve, reject) => {
        pending = { id, resolve, reject };
        try {
          worker ??= createWorker();
          const active = worker;
          worker.onmessage = (event: MessageEvent<UnicodeNameSearchResponse>) => {
            const response = event.data;
            if (!pending || response.id !== pending.id || response.id !== serial) return;
            const current = pending;
            pending = undefined;
            if ("error" in response) {
              stop();
              current.reject(new Error(response.error));
            } else if (response.version !== version) {
              stop();
              current.reject(new Error("Unicode catalogue version mismatch. Reload and retry."));
            } else current.resolve(response.page);
          };
          worker.onerror = event => {
            event.preventDefault();
            if (worker !== active) return;
            const current = pending;
            pending = undefined;
            stop();
            current?.reject(new Error("Unicode search worker unavailable. Please retry."));
          };
          worker.onmessageerror = () => {
            if (worker !== active) return;
            const current = pending;
            pending = undefined;
            stop();
            current?.reject(new Error("Unicode search response could not be read. Please retry."));
          };
          const request: UnicodeNameSearchRequest = { id, query, offset };
          worker.postMessage(request);
        } catch {
          pending = undefined;
          stop();
          reject(new Error("Unicode search worker unavailable. Please retry."));
        }
      });
    },
  };
}
