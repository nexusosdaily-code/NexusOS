/** Compact amounts are estimates; retain the original API value for inspection. */
export function LedgerBalance({ amount, asset, failed, updatedAt }: {
  amount?: string | number;
  asset: "NXT" | "sats";
  failed: boolean;
  updatedAt: number;
}) {
  const value = amount === undefined ? NaN : Number(amount);
  const numeric = typeof amount === "number" ||
    (typeof amount === "string" && /^-?\d+(?:\.\d+)?$/.test(amount));
  const valid = numeric && Number.isFinite(value) && (asset !== "sats" || Number.isSafeInteger(value));
  if (!valid) return <span role="status">{failed || amount !== undefined ? "Balance unavailable" : "Loading balance…"}</span>;

  const compact = value >= 1e6 ? `${(value / 1e6).toFixed(2)}M`
    : value >= 1e3 ? `${(value / 1e3).toFixed(asset === "sats" ? 1 : 2)}K`
    : asset === "NXT" ? value.toFixed(2) : String(value);
  const freshness = updatedAt ? `Received ${new Date(updatedAt).toLocaleString()}` : "Freshness unknown";
  return (
    <span title={`${amount} ${asset} · This app's ledger · ${freshness}`}>
      {compact} {asset}
      {failed && <span role="status" className="block text-[10px]">Cached · refresh failed</span>}
    </span>
  );
}
