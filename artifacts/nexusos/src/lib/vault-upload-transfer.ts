/**
 * Sends a Wave Vault payload (sealed container or original bytes) to its
 * same-origin private storage destination with live bytes-sent progress.
 *
 * fetch() cannot report request-body progress in every browser, so the PUT
 * uses XMLHttpRequest, whose upload events report bytes sent. The caller's
 * AbortSignal aborts the in-flight transfer and rejects with an AbortError,
 * matching fetch() cancellation.
 */
export interface VaultUploadTransferProgress {
  bytesSent: number;
  totalBytes: number;
}

export interface VaultUploadTransferResult {
  ok: boolean;
  status: number;
  body: unknown;
}

export function putVaultUploadWithProgress(
  url: string,
  body: Blob,
  options: { signal?: AbortSignal; onProgress?: (progress: VaultUploadTransferProgress) => void } = {},
): Promise<VaultUploadTransferResult> {
  const { signal, onProgress } = options;
  const totalBytes = body.size;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Upload cancelled", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      action();
    };
    function onAbort() {
      finish(() => reject(new DOMException("Upload cancelled", "AbortError")));
      xhr.abort();
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    xhr.open("PUT", url);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = event => {
      if (settled || !onProgress) return;
      const total = event.lengthComputable && event.total > 0 ? event.total : totalBytes;
      onProgress({ bytesSent: Math.min(event.loaded, total), totalBytes: total });
    };
    xhr.onload = () => {
      let parsed: unknown = {};
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        parsed = {};
      }
      finish(() => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body: parsed }));
    };
    xhr.onerror = () => finish(() => reject(new TypeError("The connection dropped before the upload finished.")));
    xhr.ontimeout = () => finish(() => reject(new TypeError("The upload timed out before it finished.")));
    xhr.onabort = () => finish(() => reject(new DOMException("Upload cancelled", "AbortError")));
    if (onProgress) onProgress({ bytesSent: 0, totalBytes });
    xhr.send(body);
  });
}
