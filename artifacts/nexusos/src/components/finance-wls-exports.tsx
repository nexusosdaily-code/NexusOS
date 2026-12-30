import { useState } from "react";
import { FileKey2, Link2 } from "lucide-react";
import type { ChainReceiptKind } from "@shared/wls-chain-receipt";

type Kind = "portable-proof" | "block-link";

/**
 * Same evidence workflow as WLS builds: the signed .wlsproof and the block-link
 * file are chosen together in the WLS Verifier to confirm the Explorer block match.
 */
export function FinanceWlsExports({ receiptId, ownerId, buttonClass, receiptKind }: {
  receiptId: string; ownerId?: string; buttonClass: string;
  /** External funding and verified Lightning receipts use the shared chain-receipt export. */
  receiptKind?: ChainReceiptKind;
}) {
  const [pending, setPending] = useState<Kind | null>(null);
  const [error, setError] = useState("");
  if (!ownerId) return null;

  async function download(kind: Kind) {
    setPending(kind); setError("");
    try {
      const path = receiptKind ? `/api/chain-receipts/${receiptKind}/${encodeURIComponent(receiptId)}/${kind}`
        : `/api/internal-finance/receipts/${encodeURIComponent(receiptId)}/${kind}`;
      const res = await fetch(path, {
        headers: { "X-Monetary-Owner": ownerId! }, credentials: "same-origin", cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      const text = kind === "portable-proof" ? body?.proof : body?.link;
      if (!res.ok || typeof text !== "string") throw new Error(typeof body?.error === "string" ? body.error : "The signed file could not be prepared.");
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      const stem = receiptKind ? "wls-receipt" : "wls-finance";
      a.download = kind === "portable-proof" ? `${stem}-${receiptId.slice(0, 8)}.wlsproof`
        : `${stem}-block-link-${receiptId.slice(0, 8)}.wlslink`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The signed file could not be prepared.");
    } finally { setPending(null); }
  }

  return <>
    <button type="button" className={buttonClass} disabled={pending !== null} onClick={() => void download("portable-proof")}
      data-testid={`button-finance-wlsproof-${receiptId}`} title="Signed WLS proof of this financial record">
      <FileKey2 size={13} />{pending === "portable-proof" ? "Preparing…" : ".wlsproof"}</button>
    <button type="button" className={buttonClass} disabled={pending !== null} onClick={() => void download("block-link")}
      data-testid={`button-finance-block-link-${receiptId}`} title="Block-link file for matching this record to its Explorer block">
      <Link2 size={13} />{pending === "block-link" ? "Preparing…" : "Block link"}</button>
    {error && <p role="alert" className="w-full text-xs text-rose-300" data-testid={`error-finance-export-${receiptId}`}>{error}</p>}
  </>;
}
