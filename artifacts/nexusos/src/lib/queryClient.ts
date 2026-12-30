import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { walletRequest, LEGACY_WALLET_MUTATIONS } from "./wallet-request";

export function getAuthHeaders(): Record<string, string> {
  // Compatibility for callers composing headers. Same-origin cookies carry
  // authentication; never expose a bearer credential to browser JavaScript.
  return {};
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
    ...(data ? { "Content-Type": "application/json" } : {}),
  };

  const request = method.toUpperCase() === "POST" && LEGACY_WALLET_MUTATIONS.has(url) ? walletRequest : fetch;
  const res = await request(url, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey, signal }) => {
    const res = await fetch(queryKey[0] as string, {
      credentials: "include",
      headers: getAuthHeaders(),
      signal,
      ...(["/api/auth/me", "/api/wallet", "/api/lightning/balance"].includes(queryKey[0] as string)
        ? { cache: "no-store" as const } : {}),
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

// Public chain observations must not stay "fresh" forever in an open tab.
// Poll only active foreground observers; reconnect/focus also rechecks the source.
export const publicChainQueryOptions = {
  staleTime: 15_000,
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
  refetchOnMount: "always" as const,
  refetchOnWindowFocus: "always" as const,
  refetchOnReconnect: "always" as const,
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});

queryClient.setQueryDefaults(["/api/blockchain/chain"], publicChainQueryOptions);

// Financial snapshots must not inherit the general infinite-freshness policy.
for (const endpoint of ["/api/wallet", "/api/lightning/balance"]) {
  queryClient.setQueryDefaults([endpoint], {
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}
