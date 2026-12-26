import { useState } from "react";
import { Link } from "wouter";
import { FileKey2, Link2, Scale } from "lucide-react";
import type { FamilyReceiptKind } from "@shared/wls-family-receipt";

type Artifact = "portable-proof" | "block-link";

const DEFAULT_BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded border border-cyan-600/40 bg-cyan-950/40 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200 hover:border-cyan-400/60 hover:text-cyan-100 transition-colors disabled:opacity-60";

/**
 * Participant-only offline receipt export (.wlsproof + .wlslink) and Explorer
 * comparison shortcut for NXT transfers, Lightning transactions, WNUSD
 * transactions, P2P delivery receipts, and Wave acknowledgement receipts.
 */
export function FamilyReceiptExports({
  family,
  receiptId,
  ownerId,
  buttonClass = DEFAULT_BUTTON_CLASS,
  showCompare = true,
}: {
  family: FamilyReceiptKind;
  receiptId: string;
  ownerId?: string | null;
  buttonClass?: string;
  showCompare?: boolean;
}) {
  const [pending, setPending] = useState<Artifact | null>(null);
  const [error, setError] = useState("");
  if (!ownerId || !receiptId) return null;

  async function download(artifact: Artifact) {
    setPending(artifact);
    setError("");
    try {
      const path = `/api/chain-receipts/${encodeURIComponent(family)}/${encodeURIComponent(receiptId)}/${artifact}`;
      const res = await fetch(path, {
        headers: { "X-Monetary-Owner": ownerId! },
        credentials: "same-origin",
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      const text = artifact === "portable-proof" ? body?.proof : body?.link;
      if (!res.ok || typeof text !== "string") {
        throw new Error(typeof body?.error === "string" ? body.error : "The receipt file could not be prepared.");
      }
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      const stem = `wls-${family.replace(/_/g, "-")}`;
      a.download = artifact === "portable-proof"
        ? `${stem}-${receiptId.slice(0, 8)}.wlsproof`
        : `${stem}-block-link-${receiptId.slice(0, 8)}.wlslink`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The receipt file could not be prepared.");
    } finally {
      setPending(null);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid={`family-receipt-exports-${family}-${receiptId.slice(0, 8)}`}>
      <button
        type="button"
        className={buttonClass}
        disabled={pending !== null}
        onClick={() => void download("portable-proof")}
        data-testid={`button-family-wlsproof-${family}-${receiptId}`}
        title="Download signed .wlsproof receipt for offline or Explorer comparison"
      >
        <FileKey2 className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        <span>{pending === "portable-proof" ? "Preparing…" : ".wlsproof"}</span>
      </button>
      <button
        type="button"
        className={buttonClass}
        disabled={pending !== null}
        onClick={() => void download("block-link")}
        data-testid={`button-family-block-link-${family}-${receiptId}`}
        title="Download block-link file to compare against the public Explorer observation"
      >
        <Link2 className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        <span>{pending === "block-link" ? "Preparing…" : "Block link"}</span>
      </button>
      {showCompare && (
        <Link
          href="/nexus-explorer#transaction-reconciliation"
          className={buttonClass}
          data-testid={`link-family-compare-${family}-${receiptId}`}
          title="Compare this saved receipt online or offline in Explorer Transaction Reconciliation"
        >
          <Scale className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
          <span>Compare</span>
        </Link>
      )}
      {error && (
        <span role="alert" className="w-full text-[10px] text-rose-300" data-testid={`error-family-export-${receiptId}`}>
          {error}
        </span>
      )}
    </span>
  );
}
