import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExplorerBlock, ExplorerPage } from "@shared/explorer";
import { validateExplorerBlock, validateExplorerPage } from "@/lib/explorer-read";

export interface MirrorStats {
  total: number;
  bands: Record<string, { count: number; pct: number }>;
  avgNm: number | null;
  dominantBand: string | null;
  dominantNm: number | null;
  uniqueChannels: number;
  recordingSince: string;
}

export interface TransmissionRecord {
  id: number;
  messageText: string;
  senderHandle: string | null;
  chatId: string | null;
  nm: number;
  band: string;
  psiChannel: string;
  energy: number;
  createdAt: string;
}

const statsKey = ["/api/mirror/public-stats"] as const;
const feedKey = ["/api/mirror/transmissions?n=30"] as const;
const blocksKey = ["/api/explorer/blocks?limit=15&offset=0"] as const;
const polling = {
  staleTime: 15_000,
  refetchInterval: 15_000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: "always" as const,
  refetchOnReconnect: "always" as const,
  retry: false,
};

async function readJSON<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Mirror refresh failed (${response.status})`);
  return response.json();
}

/** Only public data is shared. Never use this cache for private vault grants. */
export function useSpectralMirror() {
  const client = useQueryClient();
  const stats = useQuery({
    ...polling,
    queryKey: statsKey,
    queryFn: ({ signal }) => readJSON<MirrorStats>(statsKey[0], signal),
  });
  const feed = useQuery({
    ...polling,
    queryKey: feedKey,
    queryFn: ({ signal }) => readJSON<{ records: TransmissionRecord[] }>(feedKey[0], signal),
  });
  const blocks = useQuery<ExplorerPage<ExplorerBlock>>({
    ...polling,
    queryKey: blocksKey,
    queryFn: async ({ signal }) =>
      validateExplorerPage(await readJSON<unknown>(blocksKey[0], signal), validateExplorerBlock),
  });

  useEffect(() => {
    const resume = () => {
      if (document.visibilityState === "hidden") return;
      // Safari's back/forward cache can restore a page without remounting it.
      // Reuse an in-flight refresh instead of cancelling and restarting it.
      for (const queryKey of [statsKey, feedKey, blocksKey]) {
        void client.invalidateQueries(
          { queryKey, exact: true, refetchType: "active" },
          { cancelRefetch: false },
        );
      }
    };
    window.addEventListener("pageshow", resume);
    return () => window.removeEventListener("pageshow", resume);
  }, [client]);

  return { stats, feed, blocks };
}
