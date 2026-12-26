import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { AlertTriangle, RefreshCw, CheckCircle2, CircleHelp, Clock3, ShieldAlert } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import {
  MONETARY_TRUST_NOTICE,
  MONETARY_VERIFICATION_NOTICE,
  type MonetaryReceiptView,
} from "@shared/monetary-verification";

interface VerificationStatus {
  version: 1;
  enabledOperations: string[];
  notice: string;
  trust: string;
  externalSettlementEnabled: boolean;
}

const STATUS_KEY = ["/api/monetary-verification/status"] as const;
const RECEIPTS_KEY = ["/api/monetary-verification/receipts"] as const;

const MONETARY_PATHS = new Set([
  "/", "/hub", "/developer/keys", "/governance", "/pipeline", "/community",
  "/spectral-db", "/spectral-workspace", "/spectral-audit", "/spectral-contracts",
  "/files", "/secure-documents", "/documents", "/settings",
  "/wallet", "/lightning-wallet", "/lightning", "/spectral-bundle", "/stablecoin",
  "/blockchain", "/receive", "/portfolio", "/lp-pools", "/airdrop", "/market",
  "/p2p", "/marketplace", "/rune-swap", "/rune-pipeline", "/stake-earn", "/nxt-fb-swap",
  "/fractal-btc", "/fractal-bitcoin", "/btc-sentinel", "/btc-assets-sentinel",
  "/mempool", "/wave-vault", "/rune-staking", "/rune-mint", "/rune-etching",
  "/nxt-campaign", "/wsats", "/quest", "/coinsniper", "/crowdfund", "/fund",
]);

function isStatus(value: unknown): value is VerificationStatus {
  if (!value || typeof value !== "object") return false;
  const status = value as Partial<VerificationStatus>;
  return status.version === 1
    && Array.isArray(status.enabledOperations)
    && status.enabledOperations.every((operation) => typeof operation === "string")
    && typeof status.notice === "string"
    && typeof status.trust === "string"
    && typeof status.externalSettlementEnabled === "boolean";
}

function isIssuance(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const issuance = value as Record<string, unknown>;
  return issuance.asset === "WNUSD"
    && typeof issuance.amountUnits === "string"
    && /^\d+$/.test(issuance.amountUnits)
    && issuance.decimals === 8
    && typeof issuance.receiptId === "string"
    && issuance.receiptId.trim().length > 0
    && typeof issuance.positionId === "string"
    && issuance.positionId.trim().length > 0;
}

function isReceipt(value: unknown): value is MonetaryReceiptView {
  if (!value || typeof value !== "object") return false;
  const receipt = value as Partial<MonetaryReceiptView>;
  return typeof receipt.receiptId === "string"
    && receipt.receiptId.length > 0
    && typeof receipt.operation === "string"
    && receipt.operation.length > 0
    && ((receipt.asset === "NXT" && receipt.decimals===8) || (receipt.asset==="SATS" && receipt.decimals===0))
    && typeof receipt.amountUnits === "string"
    && /^\d+$/.test(receipt.amountUnits)
    && typeof receipt.feeUnits === "string"
    && /^\d+$/.test(receipt.feeUnits)
    && typeof receipt.sourceReceiptId === "string"
    && receipt.sourceReceiptId.length > 0
    && typeof receipt.createdAt === "string"
    && Number.isFinite(Date.parse(receipt.createdAt))
    && receipt.settlement === "internal_posted"
    && (receipt.inclusion === "verified" || receipt.inclusion === "reconciliation_required")
    && typeof receipt.blockNumber === "number"
    && Number.isSafeInteger(receipt.blockNumber)
    && receipt.blockNumber >= 0
    && typeof receipt.commitment === "string"
    && receipt.commitment.length > 0
    && (receipt.issuance === undefined || (receipt.asset==="NXT" && isIssuance(receipt.issuance)))
    && (receipt.effects===undefined || (Array.isArray(receipt.effects) && receipt.effects.every(e=>
      e && typeof e.account==="string" && typeof e.deltaUnits==="string" && /^-?\d+$/.test(e.deltaUnits) &&
      ((e.asset==="NXT" && e.decimals===8) || (e.asset==="SATS" && e.decimals===0)))));
}

function formatUnits(units: string, decimals = 8): string {
  if (!/^\d+$/.test(units)) return "Invalid amount";
  if(decimals===0)return units.replace(/\B(?=(\d{3})+(?!\d))/g,",");
  const padded = units.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = padded.slice(-decimals);
  return `${whole}.${fraction}`;
}

async function fetchJson<T>(url: string,signal?:AbortSignal,ownerId?:string): Promise<T> {
  const response = await fetch(url, { method: "GET", credentials: "include",signal,
    ...(ownerId?{headers:{"X-Monetary-Owner":ownerId}}:{}) });
  if (!response.ok) throw new Error(`Request unavailable (${response.status})`);
  return response.json() as Promise<T>;
}

async function loadStatus(): Promise<VerificationStatus> {
  const result: unknown = await fetchJson("/api/monetary-verification/status");
  if (!isStatus(result)) throw new Error("Verification status is malformed");
  return result;
}

async function loadReceipts(ownerId:string,signal?:AbortSignal): Promise<MonetaryReceiptView[]> {
  const result: unknown = await fetchJson("/api/monetary-verification/receipts",signal,ownerId);
  if (!result || typeof result !== "object" || !Array.isArray((result as { receipts?: unknown }).receipts)) {
    throw new Error("Receipt evidence is malformed");
  }
  const receipts = (result as { receipts: unknown[] }).receipts;
  if (!receipts.every(isReceipt)) throw new Error("Receipt evidence is malformed");
  return receipts;
}

function EvidenceField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-[0.12em] text-zinc-500">{label}</dt>
      <dd className="mt-1 break-all font-mono text-xs leading-5 text-zinc-200 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

function ReceiptCard({ receipt }: { receipt: MonetaryReceiptView }) {
  const included = receipt.inclusion === "verified";
  return (
    <article className="min-w-0 rounded-lg border border-zinc-700/80 bg-zinc-950/55 p-3 sm:p-4">
      <div className="mb-3 flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-zinc-500">NXT receipt</p>
          <p className="break-all font-mono text-sm text-zinc-100 [overflow-wrap:anywhere]">{receipt.receiptId}</p>
        </div>
        <span
          className={`inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
            included
              ? "border-emerald-700/70 bg-emerald-950/50 text-emerald-300"
              : "border-amber-700/70 bg-amber-950/40 text-amber-200"
          }`}
          aria-label={included ? "Inclusion verified" : "Reconciliation required"}
        >
          {included ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> : <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />}
          {included ? "Inclusion verified" : "Reconciliation required"}
        </span>
      </div>
      <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <EvidenceField label="Amount" value={`${formatUnits(receipt.amountUnits,receipt.decimals)} ${receipt.asset}`} />
        <EvidenceField label="Fee" value={`${formatUnits(receipt.feeUnits,receipt.decimals)} ${receipt.asset}`} />
        <EvidenceField label="Receipt ID" value={receipt.receiptId} />
        <EvidenceField label="Source receipt ID" value={receipt.sourceReceiptId} />
        <EvidenceField label="Created at" value={receipt.createdAt} />
        <EvidenceField label="Settlement" value="Internal posted — not externally settled" />
        <EvidenceField label="Inclusion" value={included ? "Verified in the application-managed record" : "Reconciliation required — not verified"} />
        <EvidenceField label="Block number" value={String(receipt.blockNumber)} />
        <div className="sm:col-span-2">
          <EvidenceField label="Commitment" value={receipt.commitment || "Not provided"} />
        </div>
      </dl>
      {receipt.effects?.map((effect,i)=><p key={i} className="mt-2 break-words text-xs text-zinc-300">
        {effect.account}: {effect.deltaUnits.startsWith("-")?"−":""}{formatUnits(effect.deltaUnits.replace(/^-/,""),effect.decimals)} {effect.asset}
      </p>)}
      {receipt.issuance && (
        <section aria-label="Linked WNUSD issuance" className="mt-4 rounded-md border border-cyan-900/70 bg-cyan-950/20 p-3">
          <h4 className="text-xs font-semibold uppercase tracking-[0.12em] text-cyan-200">Linked WNUSD issuance</h4>
          <p className="mt-1 text-xs leading-5 text-zinc-300">Internal recorded issuance only. This is not proof of dollars, reserves, or external settlement.</p>
          <dl className="mt-3 grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
            <EvidenceField label="WNUSD amount" value={`${formatUnits(receipt.issuance.amountUnits, receipt.issuance.decimals)} WNUSD`} />
            <EvidenceField label="Issuance receipt ID" value={receipt.issuance.receiptId} />
            <EvidenceField label="Position ID" value={receipt.issuance.positionId} />
          </dl>
        </section>
      )}
    </article>
  );
}

export function MonetaryVerificationPanel() {
  const {user,isAuthenticated:signedIn,isLoading:authLoading}=useAuth();
  const ownerId=user?.id;
  const isAuthenticated=!!signedIn&&!!ownerId;
  const ownerReceiptsKey=[...RECEIPTS_KEY,ownerId??"signed-out"] as const;
  const [path] = useLocation();
  const queryClient = useQueryClient();
  const visible = MONETARY_PATHS.has(path.split("?")[0]);
  const statusQuery = useQuery({
    queryKey: STATUS_KEY,
    queryFn: loadStatus,
    enabled: visible,
    staleTime: 30_000,
    retry: false,
  });
  const receiptsQuery = useQuery({
    queryKey: ownerReceiptsKey,
    queryFn: ({signal})=>loadReceipts(ownerId!,signal),
    enabled: visible && isAuthenticated && !authLoading,
    staleTime: 30_000,
    retry: false,
  });

  useEffect(() => {
    if (!visible || !isAuthenticated) return;
    const refreshOnFocus = () => { void queryClient.invalidateQueries({ queryKey: ownerReceiptsKey,exact:true }); };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [visible, isAuthenticated, queryClient,ownerId]);

  useEffect(() => {
    if (!visible || !isAuthenticated) return;
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.query.queryKey[0] === "/api/spectral-bundles"
        && event.action.type === "invalidate") {
        void queryClient.invalidateQueries({ queryKey: ownerReceiptsKey,exact:true });
      }
    });
  }, [visible, isAuthenticated, queryClient,ownerId]);
  useEffect(()=>()=>{queryClient.removeQueries({queryKey:ownerReceiptsKey,exact:true});},[queryClient,ownerId]);

  if (!visible) return null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ownerReceiptsKey,exact:true });
  const error = receiptsQuery.isError;
  const receipts = !error ? receiptsQuery.data : undefined;
  const serverNotice = statusQuery.data?.notice ?? MONETARY_VERIFICATION_NOTICE;
  const serverTrust = statusQuery.data?.trust ?? MONETARY_TRUST_NOTICE;

  return (
    <section aria-labelledby="monetary-verification-title" className="mx-auto w-full max-w-5xl min-w-0 px-3 pt-4 sm:px-6">
      <div className="overflow-hidden rounded-xl border border-amber-700/60 bg-zinc-900/95 text-zinc-100 shadow-lg shadow-black/20">
        <div className="border-b border-amber-800/50 bg-amber-950/35 px-4 py-4 sm:px-5">
          <div className="flex items-start gap-3">
            <ShieldAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-300">Monetary activity is restricted</p>
              <h2 id="monetary-verification-title" className="mt-1 text-base font-semibold leading-snug">Check evidence before proceeding</h2>
              <p className="mt-2 break-words text-sm leading-6 text-amber-100/90">{serverNotice}</p>
            </div>
          </div>
        </div>

        <div className="space-y-4 p-4 sm:p-5">
          <div className="flex min-w-0 flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-zinc-100">Owned receipt evidence</h3>
              <p className="mt-1 text-xs leading-5 text-zinc-400">Posted, settled, and included are different claims. This panel reports each separately.</p>
            </div>
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => { void refresh(); }}
                disabled={receiptsQuery.isFetching}
                aria-label="Refresh owned receipt evidence"
                className="inline-flex min-h-10 w-full shrink-0 items-center justify-center gap-2 rounded-md border border-zinc-600 bg-zinc-800 px-3 text-sm font-medium text-zinc-100 transition-colors hover:bg-zinc-700 disabled:cursor-wait disabled:opacity-60 sm:w-auto"
              >
                <RefreshCw aria-hidden="true" className={`h-4 w-4 ${receiptsQuery.isFetching ? "animate-spin" : ""}`} />
                {receiptsQuery.isFetching ? "Refreshing…" : "Refresh evidence"}
              </button>
            )}
          </div>

          {authLoading ? (
            <div aria-label="Checking sign-in status" className="space-y-2">
              <div className="h-4 w-36 animate-pulse rounded bg-zinc-800" />
              <div className="h-20 animate-pulse rounded-lg bg-zinc-800/70" />
            </div>
          ) : !isAuthenticated ? (
            <div className="rounded-lg border border-zinc-700 bg-zinc-950/50 p-4">
              <p className="text-sm text-zinc-200">Sign in to inspect receipts associated with your account. No receipt request is made while signed out.</p>
              <Link href="/auth" className="mt-3 inline-flex min-h-10 items-center rounded-md border border-zinc-600 px-3 text-sm font-medium text-zinc-100 hover:bg-zinc-800">
                Sign in to view receipts
              </Link>
            </div>
          ) : receiptsQuery.isLoading ? (
            <div aria-label="Loading owned receipt evidence" className="space-y-2">
              <div className="h-5 w-44 animate-pulse rounded bg-zinc-800" />
              <div className="h-28 animate-pulse rounded-lg bg-zinc-800/70" />
            </div>
          ) : error ? (
            <div role="alert" className="flex min-w-0 gap-3 rounded-lg border border-rose-800/70 bg-rose-950/25 p-4">
              <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-rose-200">Receipt evidence unavailable</p>
                <p className="mt-1 break-words text-xs leading-5 text-zinc-300">The latest request failed. Any earlier records are not presented as freshly verified. Retry when the service is available.</p>
                <button type="button" onClick={() => { void refresh(); }} className="mt-3 min-h-10 rounded-md border border-rose-700/70 px-3 text-sm text-rose-100 hover:bg-rose-950/50">
                  Retry receipt check
                </button>
              </div>
            </div>
          ) : receipts && receipts.length === 0 ? (
            <div className="rounded-lg border border-zinc-700 bg-zinc-950/50 p-4">
              <div className="flex items-start gap-3">
                <Clock3 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" />
                <p className="text-sm leading-6 text-zinc-300">No newly verified records are available for this account. This does not mean there were no historical transactions; old records have not been retroactively verified.</p>
              </div>
            </div>
          ) : receipts && (
            <div className="space-y-3">
              <p className="text-xs text-zinc-400">{receipts.length} owned {receipts.length === 1 ? "receipt" : "receipts"} returned</p>
              {receipts.map((receipt) => <ReceiptCard key={receipt.receiptId} receipt={receipt} />)}
            </div>
          )}

          <div className="border-t border-zinc-800 pt-3">
            <a href="/monetary-verification-audit.html" className="text-sm text-cyan-300 underline underline-offset-4">Read the monetary verification rollout audit</a>
            <p className="break-words text-xs leading-5 text-zinc-400">{serverTrust}</p>
            <p className="mt-2 text-[11px] leading-5 text-zinc-500">
              {statusQuery.isError ? "Verification status service unavailable. " : ""}
              Internal posted means recorded by NexusOS. Verified Blink payments report provider settlement separately in the Lightning wallet. Only an inclusion value of verified describes checked inclusion.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export { formatUnits };
