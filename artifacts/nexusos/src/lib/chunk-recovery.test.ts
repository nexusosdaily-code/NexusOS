import { describe, expect, it, vi } from "vitest";
import {
  attemptStaleChunkRecovery,
  clearStaleChunkRecoveryMark,
  installChunkRecoveryListeners,
  isStaleChunkError,
  type ChunkRecoveryWindow,
} from "./chunk-recovery";

function createMockWindow(pathname = "/spectral-ide", search = ""): {
  win: ChunkRecoveryWindow;
  reload: ReturnType<typeof vi.fn>;
  dispatchPreloadError: (detail?: unknown) => Event;
} {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<EventListener>>();
  const reload = vi.fn();
  const win: ChunkRecoveryWindow = {
    location: { pathname, search, reload },
    sessionStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v); },
      removeItem: (k) => { store.delete(k); },
    },
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      if (typeof fn !== "function") return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      if (typeof fn !== "function") return;
      listeners.get(type)?.delete(fn);
    },
  };
  return {
    win,
    reload,
    dispatchPreloadError: (detail?: unknown) => {
      const ev = new CustomEvent("vite:preloadError", { cancelable: true, detail });
      for (const fn of listeners.get("vite:preloadError") ?? []) fn(ev);
      return ev;
    },
  };
}

describe("chunk-recovery", () => {
  it("recognises dynamic module fetch errors and ignores ordinary runtime errors", () => {
    expect(isStaleChunkError(new TypeError("Failed to fetch dynamically imported module: https://wnsp.io/assets/spectral-ide-abc.js"))).toBe(true);
    expect(isStaleChunkError(new Error("Importing a module script failed."))).toBe(true);
    expect(isStaleChunkError(new Error("Loading chunk 42 failed"))).toBe(true);
    expect(isStaleChunkError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isStaleChunkError(null)).toBe(false);
  });

  it("reloads deterministically at most once per route unless cleared", () => {
    const { win, reload } = createMockWindow("/spectral-ide", "?tab=asm");
    expect(attemptStaleChunkRecovery(win)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(attemptStaleChunkRecovery(win)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    clearStaleChunkRecoveryMark(win);
    expect(attemptStaleChunkRecovery(win)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("recovers once on vite:preloadError and cleans up listener on dispose", () => {
    const { win, reload, dispatchPreloadError } = createMockWindow("/spectral-ide");
    const dispose = installChunkRecoveryListeners(win);
    const ev1 = dispatchPreloadError(new TypeError("Failed to fetch dynamically imported module"));
    expect(ev1.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    const ev2 = dispatchPreloadError(new TypeError("Failed to fetch dynamically imported module"));
    expect(ev2.defaultPrevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    dispose();
    clearStaleChunkRecoveryMark(win);
    const ev3 = dispatchPreloadError(new TypeError("Failed to fetch dynamically imported module"));
    expect(ev3.defaultPrevented).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
