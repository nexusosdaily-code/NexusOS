import { Link } from "wouter";
import { ExternalLink, FileSearch, History } from "lucide-react";
import type { ChainReceiptKind } from "@shared/wls-chain-receipt";
import { FinanceWlsExports } from "./finance-wls-exports";

export interface LedgerRowLike {
  type?: string | null;
  memo?: string | null;
}

const VERIFIED_NXT_WORKFLOW_TYPES = new Set([
  "staking_reward_reserve",
  "staking_reward_release",
]);

/**
 * Returns true when a ledger row from `lightning_transactions` or `transactions`
 * is a pre-workflow historical entry (kept untouched by founder decision on
 * 6 December 2026 without a public Explorer receipt or .wlsproof record).
 *
 * Internal workflow rows (`internal_*`), verified staking workflow rows
 * (`verified_*`, `staking_reward_reserve`, `staking_reward_release`), and
 * verified Lightning withdrawals return false.
 */
export function isPreWorkflowLedgerRow(tx: LedgerRowLike): boolean {
  const type = typeof tx.type === "string" ? tx.type.trim() : "";
  if (!type) return true;
  if (type.startsWith("internal_")) return false;
  if (type.startsWith("verified_")) return false;
  if (VERIFIED_NXT_WORKFLOW_TYPES.has(type)) return false;
  if (
    type === "withdrawal" &&
    typeof tx.memo === "string" &&
    tx.memo.startsWith("Verified Lightning:")
  ) {
    return false;
  }
  return true;
}

export function HistoricalLedgerBadge({ className = "" }: { className?: string }) {
  return (
    <span
      data-testid="badge-historical-pre-workflow"
      title="Pre-workflow ledger entry kept untouched as a historical record by founder decision (6 Dec 2026). No public Explorer receipt or .wlsproof record exists for pre-workflow entries."
      className={`inline-flex items-center gap-1 rounded border border-slate-600/60 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 ${className}`.trim()}
    >
      <History className="w-2.5 h-2.5 shrink-0 text-slate-400" aria-hidden="true" />
      <span>Historical record (pre-workflow)</span>
    </span>
  );
}

export interface WorkflowReceiptLinkProps {
  className?: string;
  receiptId?: string | null;
  blockNumber?: number | null;
}

export function workflowExplorerHref({
  receiptId,
  blockNumber,
}: {
  receiptId?: string | null;
  blockNumber?: number | null;
}): string {
  if (
    typeof blockNumber === "number" &&
    Number.isSafeInteger(blockNumber) &&
    blockNumber >= 0
  ) {
    return `/nexus-explorer?view=blocks&type=block&id=${blockNumber}`;
  }
  const trimmedReceiptId = typeof receiptId === "string" ? receiptId.trim() : "";
  if (trimmedReceiptId) {
    return `/nexus-explorer?view=receipts&type=receipt&id=${encodeURIComponent(trimmedReceiptId)}`;
  }
  return "/nexus-explorer";
}

export function WorkflowReceiptLink({
  className = "",
  receiptId = null,
  blockNumber = null,
}: WorkflowReceiptLinkProps) {
  const hasBlock =
    typeof blockNumber === "number" &&
    Number.isSafeInteger(blockNumber) &&
    blockNumber >= 0;
  const trimmedReceiptId = typeof receiptId === "string" ? receiptId.trim() : "";
  const href = workflowExplorerHref({ receiptId, blockNumber });
  const label = hasBlock
    ? `Block #${blockNumber} & .wlsproof`
    : trimmedReceiptId
      ? "Explorer receipt & .wlsproof"
      : "Explorer block & .wlsproof";
  const title = hasBlock
    ? `View Explorer block #${blockNumber}${trimmedReceiptId ? ` (receipt ${trimmedReceiptId})` : ""} and .wlsproof in Nexus Explorer`
    : trimmedReceiptId
      ? `View Explorer receipt ${trimmedReceiptId} and .wlsproof in Nexus Explorer`
      : "View this internal workflow record's Explorer block and .wlsproof in Nexus Explorer";

  return (
    <Link
      href={href}
      data-testid="link-workflow-explorer"
      title={title}
      className={`inline-flex items-center gap-1 rounded border border-emerald-600/40 bg-emerald-950/40 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 hover:border-emerald-400/60 hover:text-emerald-200 transition-colors ${className}`.trim()}
    >
      <span>{label}</span>
      <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
    </Link>
  );
}

/**
 * Which signed export route serves a workflow row's receipt. Internal
 * financial workflow rows and verified staking workflow rows (`verified_*`,
 * `staking_reward_reserve`, `staking_reward_release`) use the internal-finance
 * export, which also serves disclosed staking public receipts with the same
 * participant check and pilot issuer; verified Lightning withdrawals use the
 * shared chain-receipt export. Pre-workflow rows and rows without a receiptId
 * return null. A staking receipt that was never publicly disclosed is refused
 * by the server and the refusal is shown beside the button.
 */
export function workflowProofRoute(
  tx: LedgerRowLike & { receiptId?: string | null },
): { kind: "internal" } | { kind: "chain"; receiptKind: ChainReceiptKind } | null {
  if (isPreWorkflowLedgerRow(tx)) return null;
  const receiptId = typeof tx.receiptId === "string" ? tx.receiptId.trim() : "";
  if (!receiptId) return null;
  const type = typeof tx.type === "string" ? tx.type.trim() : "";
  if (type.startsWith("internal_")) return { kind: "internal" };
  if (type.startsWith("verified_") || VERIFIED_NXT_WORKFLOW_TYPES.has(type)) return { kind: "internal" };
  if (type === "withdrawal" && typeof tx.memo === "string" && tx.memo.startsWith("Verified Lightning:")) {
    return { kind: "chain", receiptKind: "verified_lightning" };
  }
  return null;
}

/**
 * My receipts (`view=mine&id=`) resolves verified Lightning payment receipts
 * by receiptId. Internal financial receipts are not served there, so internal
 * rows rely on the exact Explorer block link plus the signed downloads.
 */
export function workflowSourceEvidenceHref(receiptId: string): string {
  return `/nexus-explorer?view=mine&id=${encodeURIComponent(receiptId.trim())}`;
}

const SHORTCUT_BUTTON_CLASS =
  "inline-flex items-center gap-1 rounded border border-cyan-600/40 bg-cyan-950/40 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200 hover:border-cyan-400/60 hover:text-cyan-100 transition-colors disabled:opacity-60";

/**
 * One-click shortcut from a signed-in Wallet history row to its receipt's
 * signed .wlsproof / block-link download, plus a My receipts source-evidence
 * link where Explorer serves one (verified Lightning payments). Renders nothing
 * for pre-workflow rows, rows without a receiptId, or when no owner is signed in.
 */
export function WorkflowProofShortcut({
  tx,
  ownerId,
}: {
  tx: LedgerRowLike & { receiptId?: string | null };
  ownerId?: string | null;
}) {
  const route = workflowProofRoute(tx);
  if (!route || !ownerId) return null;
  const receiptId = (tx.receiptId as string).trim();
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid="workflow-proof-shortcut">
      {route.kind === "chain" && (
        <Link
          href={workflowSourceEvidenceHref(receiptId)}
          data-testid="link-workflow-source-evidence"
          title={`Inspect the source evidence for receipt ${receiptId} in My receipts`}
          className={SHORTCUT_BUTTON_CLASS}
        >
          <FileSearch className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
          <span>Source evidence</span>
        </Link>
      )}
      <FinanceWlsExports
        receiptId={receiptId}
        ownerId={ownerId}
        buttonClass={SHORTCUT_BUTTON_CLASS}
        receiptKind={route.kind === "chain" ? route.receiptKind : undefined}
      />
    </span>
  );
}
