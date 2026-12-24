import { afterEach, expect, it, vi } from "vitest";
import { focusManager, QueryObserver } from "@tanstack/react-query";
import { publicChainQueryOptions, queryClient } from "./queryClient";

afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  focusManager.setFocused(undefined);
});

it("keeps the legacy chain total on a finite foreground refresh policy", () => {
  expect(queryClient.getQueryDefaults(["/api/blockchain/chain"])).toMatchObject({
    staleTime: 15_000, refetchInterval: 30_000, refetchIntervalInBackground: false,
    refetchOnMount: "always", refetchOnWindowFocus: "always", refetchOnReconnect: "always",
  });
  expect(publicChainQueryOptions.staleTime).toBeLessThan(publicChainQueryOptions.refetchInterval);
  expect(queryClient.getQueryDefaults(["/api/unrelated"])).toEqual({});
  expect(queryClient.getQueryDefaults(["explorer", "owned"])).toEqual({});
});

it("updates an already-open chain observer from 23 to 27 without a page reload", async () => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  let total = 23;
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ blockCount: total }) }));
  vi.stubGlobal("fetch", fetchMock);
  const observer = new QueryObserver<{ blockCount: number }>(queryClient, {
    queryKey: ["/api/blockchain/chain"],
  });
  const observed: number[] = [];
  const unsubscribe = observer.subscribe(result => {
    if (result.data) observed.push(result.data.blockCount);
  });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(observer.getCurrentResult().data?.blockCount).toBe(23);
    total = 27;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(observer.getCurrentResult().data?.blockCount).toBe(27);
    expect(observed).toContain(23);
    expect(observed).toContain(27);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/blockchain/chain",
      expect.objectContaining({ credentials: "include" }));
    focusManager.setFocused(false);
    total = 28;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data?.blockCount).toBe(27);
  } finally { unsubscribe(); observer.destroy(); }
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
