import {
  SOCIAL_BROADCAST_DRAFT_FOLDER,
  SOCIAL_BROADCAST_DRAFT_LIMITS,
  type VaultFile,
} from "@shared/wave-vault";

export function ownsBroadcastDraft(file: VaultFile, ownerId: string) {
  return file.isOwner && file.ownerId === ownerId && file.folder === SOCIAL_BROADCAST_DRAFT_FOLDER;
}

export function isReadyBroadcastDraft(file: VaultFile) {
  return file.status === "ready" && Number.isSafeInteger(file.size) && file.size >= 0 &&
    file.size <= SOCIAL_BROADCAST_DRAFT_LIMITS.maxBytes && typeof file.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(file.sha256);
}

export function draftContentPath(id: string) {
  return `/api/wave-vault/${encodeURIComponent(id)}/content`;
}

export function uploadBroadcastDraft(
  draft: VaultFile,
  file: File,
  signal: AbortSignal,
  progress: (value: number) => void,
): Promise<VaultFile> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const failed = (message: string) => reject(new Error(message));
    request.open("PUT", draftContentPath(draft.id));
    request.responseType = "json";
    request.timeout = 10 * 60_000;
    request.setRequestHeader("Content-Type", "application/octet-stream");
    request.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) progress(Math.min(100, Math.floor(event.loaded * 100 / event.total)));
    };
    request.onabort = () => failed("Upload cancelled. Check Saved drafts before trying again.");
    request.onerror = () => failed("Upload connection lost. Check Saved drafts before trying again.");
    request.ontimeout = () => failed("The draft upload timed out. Check Saved drafts before trying again.");
    request.onloadend = () => signal.removeEventListener("abort", abort);
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        failed(typeof request.response?.error === "string" ? request.response.error : "The draft upload could not be confirmed.");
        return;
      }
      const saved: VaultFile | undefined = request.response?.file;
      if (!saved || !ownsBroadcastDraft(saved, draft.ownerId) || saved.id !== draft.id ||
        saved.name !== draft.name || saved.size !== file.size || saved.mediaType !== draft.mediaType ||
        !isReadyBroadcastDraft(saved)) {
        failed("The server did not confirm the exact saved draft. Refresh Saved drafts.");
        return;
      }
      resolve(saved);
    };
    signal.addEventListener("abort", abort, { once: true });
    try { request.send(file); }
    catch (error) { signal.removeEventListener("abort", abort); reject(error); }
  });
}

/** Fetch only to the signed-in sender. The recipient never gets a draft URL. */
export async function readBroadcastDraft(draft: VaultFile, signal: AbortSignal): Promise<File> {
  if (!isReadyBroadcastDraft(draft)) throw new Error("This draft is not ready to read.");
  const response = await fetch(draftContentPath(draft.id), {
    credentials: "include", cache: "no-store", redirect: "error", signal,
  });
  if (!response.ok || !response.body) throw new Error("Could not open this private draft. Refresh Saved drafts.");
  const reader = response.body.getReader();
  const bytes = new Uint8Array(draft.size);
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      if (length + next.value.byteLength > bytes.length) {
        await reader.cancel();
        throw new Error("Stored draft size changed. Nothing was sent.");
      }
      bytes.set(next.value, length);
      length += next.value.byteLength;
    }
  } finally { reader.releaseLock(); }
  if (length !== draft.size) throw new Error("Stored draft size changed. Nothing was sent.");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  signal.throwIfAborted();
  if (sha256 !== draft.sha256) throw new Error("Stored draft verification failed. Nothing was sent.");
  return new File([bytes], draft.name, { type: draft.mediaType });
}

export function previewKind(type: string): "image" | "audio" | "video" | null {
  // Do not embed active document formats, or pass storage URLs to media elements.
  if (/^image\/(?:png|jpeg|gif|webp|avif|bmp)$/.test(type)) return "image";
  if (/^audio\/(?:aac|mp4|mpeg|ogg|wav|x-wav|webm|flac)$/.test(type)) return "audio";
  if (/^video\/(?:mp4|webm|ogg|quicktime)$/.test(type)) return "video";
  return null;
}
