import { useEffect, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, X } from "lucide-react";
import { installWalletWorkflowObserver, WALLET_WORKFLOW_EVENT, type WalletWorkflow } from "@/lib/wallet-workflow";

/** Points callers of closed legacy balance routes to the matching Wallet tab. */
export function WalletWorkflowNotice() {
  const [workflow, setWorkflow] = useState<WalletWorkflow | null>(null);
  useEffect(() => {
    installWalletWorkflowObserver();
    const show = (event: Event) => setWorkflow((event as CustomEvent<WalletWorkflow>).detail);
    window.addEventListener(WALLET_WORKFLOW_EVENT, show);
    return () => window.removeEventListener(WALLET_WORKFLOW_EVENT, show);
  }, []);
  if (!workflow) return null;
  return <div role="alert" data-testid="wallet-workflow-notice"
    className="fixed inset-x-3 bottom-3 z-[90] mx-auto max-w-xl rounded-xl border border-amber-600/60 bg-slate-950/95 p-4 text-sm text-amber-50 shadow-2xl">
    <div className="flex items-start gap-3">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-semibold">This action now uses the Wallet workflow</p>
        <p className="text-xs leading-5 text-amber-100/85">{workflow.notice ?? "This older route is closed. Nothing was changed."}</p>
        <Link href={workflow.url} onClick={() => setWorkflow(null)} data-testid="link-wallet-workflow"
          className="inline-flex min-h-10 items-center rounded-lg bg-amber-500 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-400">
          Open {workflow.label}
        </Link>
      </div>
      <button type="button" aria-label="Dismiss" onClick={() => setWorkflow(null)}
        className="rounded-md p-1 text-amber-200/70 hover:bg-white/10 hover:text-amber-50"><X className="h-4 w-4" /></button>
    </div>
  </div>;
}
