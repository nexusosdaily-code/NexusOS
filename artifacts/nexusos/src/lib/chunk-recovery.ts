const RECOVERY_STORAGE_KEY = "nexusos:chunk-recovery:path";

const STALE_CHUNK_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /chunkloaderror/i,
  /loading chunk [\w-]+ failed/i,
];

export function isStaleChunkError(error: unknown): boolean {
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? `${error.name}: ${error.message}`
        : error && typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string"
          ? (error as { message: string }).message
          : "";
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(message));
}

export interface ChunkRecoveryWindow {
  location: { pathname: string; search: string; reload: () => void };
  sessionStorage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  addEventListener?: Window["addEventListener"];
  removeEventListener?: Window["removeEventListener"];
}

export function attemptStaleChunkRecovery(win: ChunkRecoveryWindow): boolean {
  const target = `${win.location.pathname}${win.location.search}`;
  try {
    const previous = win.sessionStorage?.getItem(RECOVERY_STORAGE_KEY);
    if (previous === target) {
      return false;
    }
    win.sessionStorage?.setItem(RECOVERY_STORAGE_KEY, target);
  } catch {
    return false;
  }
  win.location.reload();
  return true;
}

export function clearStaleChunkRecoveryMark(win: Pick<ChunkRecoveryWindow, "sessionStorage">): void {
  try {
    win.sessionStorage?.removeItem(RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore restricted storage environments.
  }
}

export function installChunkRecoveryListeners(win: ChunkRecoveryWindow): () => void {
  const onPreloadError = (event: Event) => {
    const payload = (event as CustomEvent)?.detail ?? (event as { payload?: unknown }).payload;
    if (payload && !isStaleChunkError(payload) && !(payload instanceof Error)) {
      return;
    }
    event.preventDefault?.();
    attemptStaleChunkRecovery(win);
  };
  win.addEventListener?.("vite:preloadError", onPreloadError);
  return () => {
    win.removeEventListener?.("vite:preloadError", onPreloadError);
  };
}
