import { afterEach, describe, expect, it, vi } from "vitest";
import { getQueryFn, queryClient } from "./queryClient";

afterEach(() => vi.unstubAllGlobals());
describe("balance query freshness", () => {
  it.each(["/api/wallet", "/api/lightning/balance"])("refreshes cached %s on mount and focus", endpoint => {
    expect(queryClient.getQueryDefaults([endpoint])).toMatchObject({
      staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
    });
  });
  it.each(["/api/auth/me", "/api/wallet", "/api/lightning/balance"])("bypasses HTTP caches and forwards cancellation for %s", async endpoint => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    await getQueryFn({ on401: "throw" })({ queryKey: [endpoint], signal } as any);
    expect(fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({
      credentials: "include", cache: "no-store", signal,
    }));
  });
});
