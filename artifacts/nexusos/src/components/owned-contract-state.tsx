import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { readValidated, ExplorerReadError } from "@/lib/explorer-read";

interface StateEvidence {
  state: { key: string; value: unknown; updated_at: string }[];
  contract_nxt_balance: string;
  truncated: boolean;
  observedAt: string;
}
function validate(value: unknown): StateEvidence {
  const v = value as StateEvidence;
  if (!v || !Array.isArray(v.state) || v.state.length > 50 ||
    typeof v.contract_nxt_balance !== "string" || !/^-?\d{1,30}(?:\.\d{1,8})?$/.test(v.contract_nxt_balance) ||
    typeof v.truncated !== "boolean" || typeof v.observedAt !== "string" || !Number.isFinite(Date.parse(v.observedAt))) {
    throw new Error("Unavailable state");
  }
  for (const row of v.state) {
    if (!row || typeof row.key !== "string" || row.key.length > 256 ||
      typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at)) ||
      !Object.prototype.hasOwnProperty.call(row, "value") || (JSON.stringify(row.value)?.length ?? Infinity) > 8192) {
      throw new Error("Unavailable state");
    }
  }
  return v;
}

/** Private data is mounted only in the state tab; no public wallet badge/cache. */
export function OwnedContractState({ slug, allowed }: { slug: string; allowed: boolean }) {
  const { user, isLoading } = useAuth();
  const owner = isLoading ? undefined : user?.id;
  const client = useQueryClient();
  const enabled = Boolean(owner && allowed);
  const query = useQuery({
    queryKey: ["/api/app/owned-state", slug, owner],
    queryFn: ({ signal }) => readValidated(`/api/app/${encodeURIComponent(slug)}/state`, validate, signal, owner),
    enabled, retry: false, gcTime: 0, staleTime: 0, refetchInterval: enabled ? 8000 : false,
  });
  useEffect(() => {
    if (!enabled) return;
    const recheck = () => {
      if (document.visibilityState === "visible") void client.invalidateQueries({
        queryKey: ["/api/app/owned-state", slug, owner],
      });
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [client, enabled, slug, owner]);
  if (isLoading) return <p role="status">Checking account…</p>;
  if (!owner) return <p>Sign in as the contract owner to inspect private state. No state request is made while signed out.</p>;
  if (!allowed) return <p>Only the contract owner can inspect its wallet and persistent state.</p>;
  if (query.isFetching || query.isLoading) return <p role="status">Rechecking private state for the current account…</p>;
  if (query.isError || !query.data) return <div role="alert">
    <p>{query.error instanceof ExplorerReadError && query.error.status === 409
      ? "Account context changed. Reload your account before reading private state."
      : "Private state unavailable. No balance or empty state can be inferred."}</p>
    <button type="button" className="min-h-11 underline" onClick={() => void query.refetch()}>Retry private read</button>
  </div>;
  return <section aria-label="Owner-only contract state" className="space-y-3 break-words">
    <h2>Owner-only contract state</h2>
    <p>Stored contract wallet: <span className="font-mono">{query.data.contract_nxt_balance} NXT</span></p>
    <p className="text-xs text-slate-400">Recorded state, not proof of custody or financial inclusion. Observed {query.data.observedAt}.</p>
    <button type="button" className="min-h-11 underline" onClick={() => void query.refetch()}>Refresh private state</button>
    {query.data.truncated && <p>Showing the 50 most recent keys, not the complete state.</p>}
    {!query.data.state.length && <p>No stored keys were returned.</p>}
    {query.data.state.map(row => <div key={row.key} className="border-b border-slate-800 py-2">
      <span className="font-mono">{row.key}</span>
      <pre className="whitespace-pre-wrap break-all">{JSON.stringify(row.value)}</pre>
      <time className="text-xs text-slate-400">{row.updated_at}</time>
    </div>)}
  </section>;
}
