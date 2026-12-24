import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useSpectralMirror } from "./use-spectral-mirror";

let client: QueryClient;
let fetchMock: ReturnType<typeof vi.fn>;
const stats = { total: 7, bands: {}, avgNm: 520, dominantBand: "USER",
  dominantNm: 520, uniqueChannels: 1, recordingSince: "2026-10-28" };
const feed = { records: [] };
const blocksPage = {
  items: [{
    id: "11111111-1111-4111-8111-111111111111",
    blockNumber: 42,
    recordedAt: "2026-12-15T00:00:00.000Z",
    kind: "monetary" as const,
    version: 1 as const,
    hash: "a".repeat(64),
    previousHash: "b".repeat(64),
    receiptId: "22222222-2222-4222-8222-222222222222",
    commitment: "c".repeat(64),
    transactionCount: 1,
    integrity: "public_linkage_checked" as const,
  }],
  total: 1,
  limit: 15,
  offset: 0,
  observedAt: "2026-12-15T00:00:01.000Z",
};
function responseFor(url: string) {
  const payload = url.includes("public-stats")
    ? stats
    : url.includes("/api/explorer/blocks")
      ? blocksPage
      : feed;
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(1); });
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fetchMock = vi.fn(async (url: string) => responseFor(url));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  client.clear();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  delete (document as unknown as { visibilityState?: string }).visibilityState;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("public mirror refresh lifecycle", () => {
  it("shares requests across observers and polls once per endpoint", async () => {
    const { result } = renderHook(() => [useSpectralMirror(), useSpectralMirror()], { wrapper });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current[0].stats.data?.total).toBe(7);
    expect(result.current[0].blocks.data?.items[0]?.blockNumber).toBe(42);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("does not poll while hidden and refreshes immediately on return", async () => {
    renderHook(useSpectralMirror, { wrapper });
    await flush();
    act(() => focusManager.setFocused(false));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    act(() => focusManager.setFocused(true));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("pauses offline and resumes without a burst of missed requests", async () => {
    renderHook(useSpectralMirror, { wrapper });
    await flush();
    act(() => onlineManager.setOnline(false));
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    act(() => onlineManager.setOnline(true));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("refreshes a Safari pageshow restore but ignores a hidden restore", async () => {
    renderHook(useSpectralMirror, { wrapper });
    await flush();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => window.dispatchEvent(new Event("pageshow")));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    act(() => window.dispatchEvent(new Event("pageshow")));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("does not overlap slow fetches and aborts them on final unmount", async () => {
    const signals: AbortSignal[] = [];
    fetchMock.mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      signals.push(options.signal);
      options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    }));
    const { unmount } = renderHook(useSpectralMirror, { wrapper });
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
    act(() => window.dispatchEvent(new Event("pageshow")));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    unmount();
    expect(signals).toHaveLength(3);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reports failed refreshes, retains good data, and recovers on the next poll", async () => {
    const { result } = renderHook(useSpectralMirror, { wrapper });
    await flush();
    fetchMock.mockResolvedValue(new Response("temporarily unavailable", { status: 503 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(result.current.stats.isError).toBe(true);
    expect(result.current.blocks.isError).toBe(true);
    expect(result.current.stats.data?.total).toBe(7);
    expect(result.current.blocks.data?.items[0]?.blockNumber).toBe(42);
    fetchMock.mockImplementation(async (url: string) => responseFor(url));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(result.current.stats.isError).toBe(false);
    expect(result.current.blocks.isError).toBe(false);
    expect(result.current.stats.data?.total).toBe(7);
    expect(result.current.blocks.data?.items[0]?.blockNumber).toBe(42);
  });
});
