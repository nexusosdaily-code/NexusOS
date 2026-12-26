import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock3, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { ADAPTER_DISCLOSURE, adapterRequestDigest, checkAdapterOutcome, type AdapterEvidence } from "@shared/adapter-finance";

type Operation = "stake" | "extend" | "claim" | "unstake";
type Intent = { operation: Operation; stakeId?: string | number; amountSats?: string | number; lockDays?: number };
type RecoveryRequest = { approvalId: string; requestId: string; intent: Intent; maximumPenaltyUnits?:string; confirmPublic?:true };
type Quote = {principalDelta:string;rewardUnits:string;penaltyUnits:string;fundingUnits:string;reservedRewardUnits:string;feeSats:string};
type Offer = { approvalId: string; intent: Intent; expiresAt: string; reason: string | null; recoveryRequest?: RecoveryRequest;quote?:Quote };
type OffersResponse = { offers: Offer[]; notice: string };
type RequestBody = RecoveryRequest;
type Receipt = {
  ok: boolean; requestId:string; receiptId: string; principalDelta: string; rewardUnits: string; penaltyUnits: string; feeSats: "0"; publicEvidence?:AdapterEvidence;
  linkedIssuance: "none"; settlement: "internal_posted";
  verification: { inclusion: "verified" | "reconciliation_required"; blockNumber: number; commitment: string };
};
type PendingRequest = { ownerId: string; body: RequestBody };

const PATH = "/api/verified-sats-staking";
// Annual rates in basis points; must match the server (3%–8% a year).
const annualBp: Record<number, number> = { 7: 300, 14: 350, 30: 400, 90: 500, 180: 650, 365: 800 };
const periods = [7, 14, 30, 90, 180, 365];
const pendingKey = (ownerId: string) => `verified-sats-staking:pending:${encodeURIComponent(ownerId)}`;
const offersKey = (ownerId: string) => [PATH, ownerId] as const;

function fmtUnits(units: string) {
  if (!/^-?\d+$/.test(units)) return "Unavailable";
  const negative = units.startsWith("-");
  const raw = negative ? units.slice(1) : units;
  const padded = raw.padStart(9, "0");
  const whole = padded.slice(0, -8).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "−" : ""}${whole}.${padded.slice(-8)} NXT`;
}

function intentName(intent: Intent) {
  return intent.operation === "unstake" ? "Unstake" : intent.operation === "claim" ? "Claim" :
    intent.operation === "extend" ? "Extend" : "New stake";
}

function describeIntent(intent: Intent) {
  const details = [];
  if (intent.amountSats !== undefined) details.push(`${String(intent.amountSats)} sats`);
  if (intent.stakeId !== undefined) details.push(`position ${String(intent.stakeId)}`);
  if (intent.lockDays !== undefined) details.push(`${intent.lockDays} days`);
  return details.join(" · ") || "Founder-approved action";
}

async function loadOffers(ownerId: string, signal?: AbortSignal): Promise<OffersResponse> {
  const response = await fetch(PATH, {
    method: "GET", credentials: "include", cache: "no-store", signal,
    headers: { "X-Monetary-Owner": ownerId },
  });
  if (!response.ok) throw new Error(`Approvals unavailable (${response.status})`);
  const data = await response.json() as OffersResponse;
  if (!data || !Array.isArray(data.offers) || typeof data.notice !== "string") throw new Error("Approval response is malformed");
  return data;
}

export function VerifiedSatsStaking() {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const ownerId = isAuthenticated ? user?.id : undefined;
  const activeOwnerRef = useRef(ownerId);
  activeOwnerRef.current = ownerId;
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [pendingRead, setPendingRead] = useState(false);
  const [review, setReview] = useState<{ ownerId: string; offer: Offer; body: RequestBody } | null>(null);
  const [receipt, setReceipt] = useState<{ ownerId: string; result: Receipt } | null>(null);
  const [postState, setPostState] = useState<"idle" | "posting" | "unknown" | "confirmed" | "error">("idle");
  const [postError, setPostError] = useState("");
  const [postErrorOwner, setPostErrorOwner] = useState<string | undefined>();
  const [storageBlocked, setStorageBlocked] = useState(false);
  const queryKey = useMemo(() => offersKey(ownerId ?? "signed-out"), [ownerId]);
  const offersQuery = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadOffers(ownerId!, signal),
    enabled: !!ownerId && !authLoading,
    retry: false,
    staleTime: 0,
  });
  const reportError = (message: string) => {
    setPostError(message);
    setPostErrorOwner(ownerId);
  };

  useEffect(() => {
    setReview(null);
    setPostState("idle");
    setPostError("");
    setPostErrorOwner(ownerId);
    setReceipt(null);
    setPending(null);
    setPendingRead(false);
    setStorageBlocked(false);
    if (!ownerId) return;
    try {
      const raw = localStorage.getItem(pendingKey(ownerId));
      if (raw) {
        const value = JSON.parse(raw) as PendingRequest;
        if (value?.ownerId === ownerId && value.body?.approvalId && value.body?.requestId && value.body?.intent) {
          setPending(value);
          setPostState("unknown");
        } else {
          setStorageBlocked(true);
          reportError("Saved retry information is malformed. Posting is blocked to prevent replacing an unresolved request.");
        }
      }
    } catch {
      setStorageBlocked(true);
      reportError("Saved retry information could not be read. Do not start another operation from this browser.");
      setPostState("unknown");
    } finally {
      setPendingRead(true);
    }
    return () => {
      const oldKey = offersKey(ownerId);
      void queryClient.cancelQueries({ queryKey: oldKey, exact: true });
      queryClient.removeQueries({ queryKey: oldKey, exact: true });
    };
  }, [ownerId, queryClient]);

  const offers = ownerId ? offersQuery.data?.offers ?? [] : [];
  const currentPending = pending?.ownerId === ownerId ? pending : null;
  const currentReceipt = ownerId && receipt && receipt.ownerId === ownerId ? receipt.result : null;
  const activeReview = review?.ownerId === ownerId ? review : null;
  const visiblePostError = postErrorOwner === ownerId ? postError : "";
  const recoveryOffers = offers.filter((offer) => !!offer.recoveryRequest);
  const normalOffers = offers.filter((offer) => !offer.recoveryRequest);

  const clearPending = () => {
    if (!ownerId) return;
    try {
      localStorage.removeItem(pendingKey(ownerId));
      setPending(null);
    } catch {
      reportError("The saved request could not be cleared. Do not begin another operation until storage is available.");
    }
  };

  const post = async (body: RequestBody, isRetry: boolean) => {
    if (!ownerId || postState === "posting") return;
    setPostError("");
    setPostErrorOwner(ownerId);
    if (!isRetry) {
      try {
        if(localStorage.getItem(pendingKey(ownerId))) {
          reportError("Another saved request exists. Reload and recover it before starting another operation.");
          setStorageBlocked(true);
          return;
        }
        const saved: PendingRequest = { ownerId, body };
        localStorage.setItem(pendingKey(ownerId), JSON.stringify(saved));
        setPending(saved);
      } catch {
        reportError("Secure retry storage is unavailable. Nothing was sent; posting is blocked.");
        setPostState("error");
        return;
      }
    }
    setPostState("posting");
    try {
      const response = await fetch(PATH, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-Monetary-Owner": ownerId },
        body: JSON.stringify(body),
      });
      if (activeOwnerRef.current !== ownerId) return;
      const doc = await response.json();
      if (activeOwnerRef.current !== ownerId) return;
      if(doc?.outcome==="not_posted" && doc.requestId===body.requestId && doc.approvalId===body.approvalId &&
          doc.requestDigest===await adapterRequestDigest(body) && typeof doc.reason==="string"){
        if(activeOwnerRef.current!==ownerId)return;
        clearPending();setReview(null);setPostState("error");
        reportError(doc.reason.length<=240?`Not posted: ${doc.reason}`:"The service definitively refused this exact request. Nothing was posted.");
        void queryClient.invalidateQueries({queryKey:offersKey(ownerId),exact:true});
        return;
      }
      if (!response.ok) {
        if (response.status >= 500) {
          setPostState("unknown");
          reportError("The outcome is unknown. The exact request is saved; retry only that request.");
          return;
        }
        const message = typeof doc?.error==="string" ? doc.error : "";
        if(activeOwnerRef.current!==ownerId)return;
        setPostState("unknown");
        reportError(`${message || `Request declined (${response.status}).`} The earlier outcome remains unresolved; recover the exact saved request.`);
        return;
      }
      const result = doc as Receipt;
      if (!result?.ok || !result.receiptId || !result.verification) throw new Error("The response did not contain a confirmed receipt.");
      if (body.confirmPublic) {
        if (result.requestId !== body.requestId || result.verification.inclusion !== "verified") throw new Error("Saved request confirmation mismatch");
        const checked = await checkAdapterOutcome(result.publicEvidence, {
          requestId:body.requestId,approvalId:body.approvalId,intent:body.intent,maximumPenaltyUnits:body.maximumPenaltyUnits??null,
        }, result.verification.commitment);
        if (checked.record.operation !== (body.intent.operation==="claim"?"staking_claim":body.intent.operation)) throw new Error("Staking operation mismatch");
        const t=checked.record.terms;
        if (t.principalDelta!==result.principalDelta || t.rewardUnits!==result.rewardUnits || t.penaltyUnits!==result.penaltyUnits ||
            body.intent.operation==="stake" && t.after.amountSats!==String(body.intent.amountSats) ||
            (body.intent.operation==="stake" || body.intent.operation==="extend") && t.after.lockDays!==body.intent.lockDays ||
            t.maximumPenaltyUnits!==(body.maximumPenaltyUnits??null)) throw new Error("Staking effects do not match the saved intent");
      }
      if (activeOwnerRef.current !== ownerId) return;
      setReceipt({ ownerId, result });
      clearPending();
      setPostState("confirmed");
      setReview(null);
      await queryClient.invalidateQueries({ queryKey: ["/api/monetary-verification/receipts", ownerId] });
      await queryClient.invalidateQueries({ queryKey: offersKey(ownerId), exact: true });
      void queryClient.invalidateQueries({ queryKey: ["/api/internal-finance/public"] });
      if(activeOwnerRef.current===ownerId){
        void queryClient.invalidateQueries({queryKey:["/api/lightning/balance"]});
        void queryClient.invalidateQueries({queryKey:["/api/wallet"]});
      }
    } catch (error) {
      if (activeOwnerRef.current !== ownerId) return;
      setPostState("unknown");
      reportError(error instanceof Error && error.message !== "Failed to fetch"
        ? `The response could not be confirmed: ${error.message} The outcome is unknown; retry the saved request.`
        : "Network response unavailable. The outcome is unknown; retry the saved request.");
    }
  };

  const beginOffer = (offer: Offer) => {
    if (!ownerId || currentPending || !pendingRead || storageBlocked || (offer.reason && !offer.recoveryRequest)) return;
    const req = offer.recoveryRequest;
    const body: RequestBody = req
      ? {...req}
      : { approvalId: offer.approvalId, requestId: crypto.randomUUID(), intent: offer.intent, confirmPublic:true,
        ...(offer.intent.operation==="unstake"?{maximumPenaltyUnits:offer.quote?.penaltyUnits}:{}) };
    setReview({ ownerId, offer, body });
    setPostState("idle");
    setPostError("");
    setPostErrorOwner(ownerId);
  };

  const estimateUnits = (intent: Intent) => {
    if (intent.operation !== "stake" || intent.amountSats === undefined || intent.lockDays === undefined) return null;
    const amount = String(intent.amountSats);
    if (!/^\d+$/.test(amount)) return null;
    return (BigInt(amount) * BigInt(annualBp[intent.lockDays] ?? 0) * BigInt(intent.lockDays) * 10n / 365n).toString();
  };

  if (authLoading) return <section className="mx-auto w-full max-w-4xl space-y-3 p-4" aria-label="Loading staking approvals"><div className="h-20 animate-pulse rounded-xl bg-slate-800/70" /><div className="h-36 animate-pulse rounded-xl bg-slate-800/50" /></section>;
  if (!ownerId) return <section className="mx-auto w-full max-w-4xl rounded-xl border border-slate-700 bg-slate-900 p-5 text-sm text-slate-300">Sign in to view founder-approved staking operations. No approval request is made while signed out.</section>;

  return (
    <section className="mx-auto w-full max-w-4xl space-y-4 text-slate-100" aria-labelledby="verified-staking-title" data-testid="verified-sats-staking">
      <header className="rounded-xl border border-slate-700/80 bg-slate-900/90 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg border border-teal-700/50 bg-teal-950/50 p-2"><ShieldCheck className="h-5 w-5 text-teal-300" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[.16em] text-teal-300">Verified sats · exact approval</p>
            <h2 id="verified-staking-title" className="mt-1 text-lg font-semibold">Founder-approved staking</h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">Only individually approved actions appear here. Review each intent before confirming. Posting is internal; no external settlement or WNUSD issuance.</p>
          </div>
        </div>
        {offersQuery.data?.notice && <p className="mt-4 border-t border-slate-800 pt-3 text-xs leading-5 text-slate-400">{offersQuery.data.notice}</p>}
      </header>

      {storageBlocked && (
        <div role="alert" className="rounded-lg border border-rose-800/70 bg-rose-950/25 p-3 text-sm text-rose-200">
          {visiblePostError || "Local retry storage is unavailable. Posting is blocked to protect any unresolved request."}
        </div>
      )}

      {currentPending && (
        <div role="alert" className="rounded-xl border border-amber-700/70 bg-amber-950/30 p-4">
          <div className="flex gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold text-amber-100">Previous outcome unknown</h3>
              <p className="mt-1 break-words text-sm leading-6 text-amber-100/80">Do not submit another action. Retry sends the exact saved approval, request ID, and intent; it does not create a new request.</p>
              {visiblePostError && <p className="mt-2 text-xs leading-5 text-amber-200">{visiblePostError}</p>}
              <button type="button" onClick={() => void post(currentPending.body, true)} disabled={postState === "posting"} className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-amber-600/70 bg-amber-900/50 px-4 text-sm font-semibold hover:bg-amber-900 disabled:opacity-50 sm:w-auto" data-testid="button-retry-exact-request">
                <RefreshCw className={`h-4 w-4 ${postState === "posting" ? "animate-spin" : ""}`} />{postState === "posting" ? "Checking exact request…" : "Retry exact request"}
              </button>
            </div>
          </div>
        </div>
      )}

      {postState === "error" && !currentPending && visiblePostError && <div role="alert" className="rounded-lg border border-rose-800 bg-rose-950/30 p-3 text-sm text-rose-200">{visiblePostError}</div>}

      {currentReceipt && (
        <article className="rounded-xl border border-emerald-800/70 bg-emerald-950/20 p-4" data-testid="staking-receipt-result">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200"><CheckCircle2 className="h-4 w-4" />Posted internally</div>
          {currentReceipt.publicEvidence && <a className="mt-3 inline-flex min-h-11 items-center text-sm text-teal-200 underline" href="/nexus-explorer?view=finance">Inspect the public address receipt</a>}
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-slate-400">Receipt</dt><dd className="mt-1 break-all font-mono text-slate-100">{currentReceipt.receiptId}</dd></div>
            <div><dt className="text-xs text-slate-400">Principal change</dt><dd className="mt-1 font-mono">{currentReceipt.principalDelta} sats</dd></div>
            <div><dt className="text-xs text-slate-400">Reward units</dt><dd className="mt-1 font-mono">{fmtUnits(currentReceipt.rewardUnits)}</dd></div>
            <div><dt className="text-xs text-slate-400">Penalty units</dt><dd className="mt-1 font-mono">{fmtUnits(currentReceipt.penaltyUnits)}</dd></div>
            <div><dt className="text-xs text-slate-400">Fee</dt><dd className="mt-1 font-mono">0 sats</dd></div>
            <div><dt className="text-xs text-slate-400">Linked issuance</dt><dd className="mt-1">None — no WNUSD issuance</dd></div>
          </dl>
          <p className={`mt-3 rounded-md border p-3 text-xs leading-5 ${currentReceipt.verification.inclusion === "verified" ? "border-emerald-800 bg-emerald-950/30 text-emerald-100" : "border-amber-800 bg-amber-950/30 text-amber-100"}`}>
            {currentReceipt.verification.inclusion === "verified" ? "Inclusion verified" : "Reconciliation required — inclusion is not verified"} · block {currentReceipt.verification.blockNumber} · internal posted, not externally settled.
          </p>
          <p className="mt-2 break-all text-[11px] text-slate-400">Commitment: {currentReceipt.verification.commitment}</p>
          <p className="mt-2 text-xs text-slate-400">The existing receipt panel will show detailed effects after its refresh.</p>
        </article>
      )}

      {offersQuery.isLoading ? (
        <div aria-label="Loading approved actions" className="space-y-2"><div className="h-20 animate-pulse rounded-lg bg-slate-800/70" /><div className="h-20 animate-pulse rounded-lg bg-slate-800/50" /></div>
      ) : offersQuery.isError ? (
        <div role="alert" className="rounded-xl border border-rose-800/70 bg-rose-950/20 p-4">
          <p className="text-sm font-medium text-rose-200">Approved actions unavailable</p><p className="mt-1 text-xs text-slate-400">No staking action can be selected until the approval list loads.</p>
          <button type="button" onClick={() => void offersQuery.refetch()} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-md border border-rose-700 px-3 text-sm text-rose-100"><RefreshCw className="h-4 w-4" />Retry approval check</button>
        </div>
      ) : (
        <>
          {recoveryOffers.length > 0 && (
            <div className="rounded-xl border border-amber-800/60 bg-slate-900/70 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-100"><Clock3 className="h-4 w-4" />Recovery requests</h3>
              <p className="mt-1 text-xs leading-5 text-slate-400">These approvals allow retrieving the original committed result, including from a different device.</p>
              <div className="mt-3 space-y-2">{recoveryOffers.map((offer) => (
                <div key={`${offer.approvalId}:${offer.recoveryRequest?.requestId}`} className="flex flex-col gap-3 rounded-lg border border-slate-700 bg-slate-950/40 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div><p className="text-sm font-medium">{intentName(offer.recoveryRequest!.intent)} · {describeIntent(offer.recoveryRequest!.intent)}</p><p className="mt-1 text-xs text-slate-500">Expires {offer.expiresAt}</p></div>
                  <button type="button" disabled={!!currentPending || !pendingRead || storageBlocked} onClick={() => beginOffer(offer)} className="min-h-11 rounded-md border border-amber-700/70 px-4 text-sm font-medium text-amber-100 hover:bg-amber-950/60 disabled:opacity-50" data-testid="button-review-recovery">Review recovery</button>
                </div>
              ))}</div>
            </div>
          )}
          <div className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-4 sm:p-5">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
              <div><p className="text-[11px] font-semibold uppercase tracking-[.15em] text-slate-400">Available approvals</p><h3 className="mt-1 text-base font-semibold">Only exact intents</h3></div>
              <button type="button" onClick={() => void offersQuery.refetch()} disabled={offersQuery.isFetching} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-slate-700 px-3 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${offersQuery.isFetching ? "animate-spin" : ""}`} />Refresh</button>
            </div>
            {normalOffers.length ? <div className="mt-4 space-y-2">{normalOffers.map((offer) => (
              <article key={offer.approvalId} className="rounded-lg border border-slate-700 bg-slate-950/40 p-3 sm:p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0"><p className="font-medium">{intentName(offer.intent)} <span className="text-slate-400">· {describeIntent(offer.intent)}</span></p>
                    <p className="mt-1 text-xs text-slate-500">Approval expires {offer.expiresAt}{offer.reason ? ` · ${offer.reason}` : ""}</p></div>
                  <button type="button" disabled={!!currentPending || !pendingRead || storageBlocked || !!offer.reason} onClick={() => beginOffer(offer)} className="min-h-11 shrink-0 rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-50" data-testid="button-review-approved-intent">Review action</button>
                </div>
              </article>
            ))}</div> : <div className="mt-4 rounded-lg border border-dashed border-slate-700 bg-slate-950/30 p-5 text-center">
              <LockKeyhole className="mx-auto h-5 w-5 text-slate-500" /><p className="mt-2 text-sm text-slate-300">No current staking approvals</p><p className="mt-1 text-xs leading-5 text-slate-500">This wallet does not create or modify approvals. Check again when an individually approved intent is available.</p>
            </div>}
          </div>
        </>
      )}

      {activeReview && !currentPending && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReview(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="staking-review-title" className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-slate-600 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl" data-testid="staking-review-dialog">
            <p className="text-[11px] font-semibold uppercase tracking-[.16em] text-teal-300">Explicit confirmation required</p>
            <h3 id="staking-review-title" className="mt-1 text-xl font-semibold">Review {intentName(activeReview.offer.recoveryRequest?.intent ?? activeReview.offer.intent).toLowerCase()}</h3>
            <p className="mt-2 text-sm leading-6 text-slate-300">This request will use only the founder-approved parameters shown below. Nothing is posted until you confirm.</p>
            {activeReview.body.confirmPublic && <p className="mt-3 rounded border border-amber-700 p-3 text-xs leading-5 text-amber-100">{ADAPTER_DISCLOSURE} Confirm and post authorises this public disclosure.</p>}
            <dl className="mt-4 space-y-3 rounded-lg border border-slate-700 bg-slate-950/50 p-4 text-sm">
              <div><dt className="text-xs text-slate-400">Intent</dt><dd className="mt-1 font-medium">{describeIntent(activeReview.body.intent)}</dd></div>
              <div><dt className="text-xs text-slate-400">Approval ID</dt><dd className="mt-1 break-all font-mono text-xs">{activeReview.body.approvalId}</dd></div>
              {estimateUnits(activeReview.body.intent) && <div><dt className="text-xs text-slate-400">Estimated reserved reward</dt><dd className="mt-1 font-mono text-teal-200">{fmtUnits(estimateUnits(activeReview.body.intent)!)}</dd></div>}
            </dl>
            {activeReview.body.intent.operation === "unstake" && <div className="mt-4 rounded-lg border border-amber-700/70 bg-amber-950/30 p-3 text-sm leading-6 text-amber-100">
              <p className="font-semibold">Early-exit penalty</p><p className="mt-1">Your principal is returned. The remaining-time fraction of the reserved reward is sent to treasury; only the remainder of the reserved reward is retained by you. Confirm only if you accept this penalty.</p>
            </div>}
            {activeReview.offer.quote && <dl className="mt-3 space-y-2 break-words text-sm">
              <div><dt>Principal change</dt><dd className="font-mono">{activeReview.offer.quote.principalDelta} sats</dd></div>
              <div><dt>Funded reward reserved</dt><dd className="font-mono">{fmtUnits(activeReview.offer.quote.reservedRewardUnits)}</dd></div>
              <div><dt>New reward funding debit</dt><dd className="font-mono">{fmtUnits(activeReview.offer.quote.fundingUnits)}</dd></div>
              <div><dt>{activeReview.body.intent.operation==="unstake"?"Minimum reward credited":"Reward credited"}</dt><dd className="font-mono">{fmtUnits(activeReview.offer.quote.rewardUnits)}</dd></div>
              <div><dt>Maximum penalty accepted</dt><dd className="font-mono">{fmtUnits(activeReview.offer.quote.penaltyUnits)}</dd></div>
            </dl>}
            {activeReview.body.intent.operation==="unstake" && <p className="mt-2 text-xs text-amber-200">The time-based penalty can decrease before posting, never exceed your confirmed maximum. The receipt records the exact final split.</p>}
            {(activeReview.body.intent.operation === "claim" || activeReview.body.intent.operation === "extend") && <p className="mt-3 text-xs leading-5 text-slate-400">Claim and extension require mature positions. All authority, evidence and funding are rechecked when posting.</p>}
            <div className="mt-4 rounded-md border border-slate-700 bg-slate-800/50 px-3 py-2 text-xs leading-5 text-slate-300">Internal posting only · fee 0 sats · no linked WNUSD issuance · no historical repair.</div>
            {visiblePostError && <p role="alert" className="mt-3 text-sm text-rose-300">{visiblePostError}</p>}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setReview(null)} className="min-h-11 rounded-md border border-slate-600 px-4 text-sm text-slate-200 hover:bg-slate-800">Cancel</button>
              <button type="button" onClick={() => void post(activeReview.body, false)} disabled={postState === "posting" || storageBlocked} className="min-h-11 rounded-md bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-600 disabled:opacity-50" data-testid="button-confirm-post">{postState === "posting" ? "Posting…" : "Confirm and post"}</button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

export default VerifiedSatsStaking;
