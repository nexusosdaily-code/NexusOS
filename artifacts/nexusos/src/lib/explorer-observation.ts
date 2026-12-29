import type { ObservationKind } from "@shared/receipt-observation";

/**
 * Fetches the public Explorer record for one receipt of any supported type, as JSON text.
 * Financial records keep their .wlsfinance shape; other chain receipts, builds and file
 * acknowledgements use the shared single-receipt Explorer lookup.
 */
export async function observeExplorerRecord(receiptId: string, signal: AbortSignal, kind: ObservationKind = "finance"): Promise<string> {
  const path = kind === "finance" ? `/api/internal-finance/public/${encodeURIComponent(receiptId)}`
    : `/api/explorer/receipt/${encodeURIComponent(kind)}/${encodeURIComponent(receiptId)}`;
  const res = await fetch(path, { cache: "no-store", credentials: "same-origin", signal });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.record || body.record.record?.receiptId !== receiptId) throw new Error("Explorer record unavailable");
  return JSON.stringify(body.record, null, 2);
}
