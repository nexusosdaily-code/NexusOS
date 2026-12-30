import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowRightLeft, CheckCircle2, Download, ExternalLink, FileCheck2, Landmark,
  RefreshCw, Send, ShieldCheck, Undo2,
} from "lucide-react";
import {
  useGetInternalFinanceState, useQuoteInternalFinance, usePostInternalFinance, useReviewInternalFinance,
  useGetPublicInternalFinance, getGetInternalFinanceStateQueryKey, getGetPublicInternalFinanceQueryKey,
} from "@workspace/api-client-react";
import { useAuth } from "@/hooks/use-auth";
import { FinanceWlsExports } from "./finance-wls-exports";
import { FinanceRecipientBrowser, type ChosenRecipient } from "./finance-recipient-browser";
import {
  decimalUnits, unitsDecimal, verifyFinanceEvidence, PUBLIC_RESERVE_ADDRESS, financeCanonical, financeIntentSchema, FINANCE_NOTICE, treasurySwapQuote,
  type FinanceEvidence, type FinanceIntent, type FinanceQuote, type FinanceState,
} from "@shared/internal-finance";

// ── exact helpers ────────────────────────────────────────────────────────────
const ADDRESS_RE = /^NXT-[A-Z0-9-]{4,80}$/;
const INT_RE = /^(0|[1-9]\d{0,24})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function groupInt(s: string) { return s.replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
export function fmt8(units: string): string {
  if (!/^-?\d+$/.test(units)) return "Unavailable";
  const [whole, frac] = unitsDecimal(BigInt(units)).split(".");
  const neg = whole.startsWith("-");
  return `${neg ? "−" : ""}${groupInt(neg ? whole.slice(1) : whole)}.${frac}`;
}
export function fmtInt(units: string): string {
  if (!/^-?\d+$/.test(units)) return "Unavailable";
  const neg = units.startsWith("-");
  return `${neg ? "−" : ""}${groupInt(neg ? units.slice(1) : units)}`;
}
export function fmtAsset(asset: string, units: string) {
  return asset === "SATS" ? `${fmtInt(units)} internal sats` : `${fmt8(units)} ${asset}`;
}
/** Parse a user-entered amount into exact integer units. Returns null if invalid or zero. */
export function parseExact(value: string, decimals8: boolean): string | null {
  const v = value.trim();
  try {
    if (decimals8) { const u = decimalUnits(v); return u > 0n ? u.toString() : null; }
    if (!INT_RE.test(v)) return null;
    return BigInt(v) > 0n ? v : null;
  } catch { return null; }
}

export function financeErrorMessage(error: unknown, fallback: string): string {
  const e = error as { status?: number; data?: unknown } | null;
  const d = e?.data as Record<string, unknown> | string | null | undefined;
  const raw = typeof d === "string" ? d : d && typeof d === "object"
    ? (typeof d.error === "string" ? d.error : typeof d.message === "string" ? d.message : null) : null;
  if (raw && raw.length <= 240 && !/^[[{<]/.test(raw.trim())) return raw.trim();
  if (e?.status === 401) return "Sign-in is required. Reload and sign in again.";
  if (e?.status === 403) return "This account is not permitted to perform that action.";
  if (e?.status === 409) return "The account or quote changed. Request a fresh quote.";
  if (e?.status === 410) return "The quote has expired. Request a fresh quote.";
  return fallback;
}
function isUncertain(error: unknown) {
  const s = (error as { status?: number } | null)?.status;
  return typeof s !== "number" || s >= 500 || s === 408;
}

type PostBody = { quoteId: string; requestId: string; confirmPublic: true };
type Pending = { ownerId: string; body: PostBody; intent: FinanceIntent; summary: string };
type PostResult = { outcome: "posted"; requestId: string; quoteId: string; receiptId: string; blockNumber: number; evidence: FinanceEvidence; notice: string };

async function sha256Hex(text: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), b => b.toString(16).padStart(2, "0")).join("");
}
/** Validates a posted receipt against the exact saved request. Returns null unless every binding matches. */
export async function checkPostedReceipt(doc: unknown, p: Pending): Promise<PostResult | null> {
  const r = doc as Partial<PostResult> | null;
  if (!r || r.outcome !== "posted" || r.requestId !== p.body.requestId || r.quoteId !== p.body.quoteId ||
      typeof r.receiptId !== "string" || typeof r.blockNumber !== "number" || typeof r.notice !== "string" || !r.evidence || r.evidence.version !== 1) return null;
  try {
    const checked = await verifyFinanceEvidence(r.evidence);
    if (checked.record.receiptId !== r.receiptId || checked.block.receiptId !== r.receiptId || checked.block.blockNumber !== r.blockNumber) return null;
    const digest = await sha256Hex(financeCanonical({ requestId: p.body.requestId, quoteId: p.body.quoteId, intent: p.intent }));
    if (checked.record.authorisation.requestDigest !== digest) return null;
    return r as PostResult;
  } catch { return null; }
}
const pendingKey = (ownerId: string) => `internal-finance:pending:${encodeURIComponent(ownerId)}`;

export function downloadEvidence(evidence: FinanceEvidence) {
  const blob = new Blob([JSON.stringify(evidence, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${evidence.record.receiptId}.wlsfinance`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function describeIntent(intent: FinanceIntent): string {
  switch (intent.operation) {
    case "transfer": return `Transfer ${fmtAsset(intent.asset, intent.amountUnits)} to ${intent.recipient}`;
    case "swap": return intent.direction === "nxt_to_sats"
      ? `Convert ${fmt8(intent.amountUnits)} NXT to internal sats` : `Convert ${fmtInt(intent.amountUnits)} internal sats to NXT`;
    case "claim": return `Claim stake #${intent.stakeId}${intent.retireLinkedWnusd ? " and retire linked WNUSD" : " without retiring linked WNUSD"}`;
    case "mint": return `Mint WNUSD against ${fmtInt(intent.amountSats)} internal sats`;
    case "redeem": return `Redeem ${fmt8(intent.returnUnits8)} WNUSD from position ${intent.positionId.slice(0, 8)}`;
    case "fee": return `Pay a ${intent.service.replace("_", " ")} service fee of ${fmtInt(intent.amountUnits)} sats to the public reserve`;
    default: return "New stake (not available here)";
  }
}

// ── small UI atoms ───────────────────────────────────────────────────────────
const inputCls = "w-full min-h-11 rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-white placeholder-white/25 focus:outline-none focus:border-purple-400 focus:ring-2 focus:ring-purple-500/20";
const btnPrimary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-purple-500 px-4 text-sm font-semibold text-white transition-colors hover:bg-purple-600 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-300";
const btnGhost = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-300";

function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor: string }) {
  return <div className="space-y-1.5">
    <label htmlFor={htmlFor} className="text-xs font-semibold uppercase tracking-wider text-white/55">{label}</label>
    {children}
    {hint && <p className="text-[11px] leading-5 text-white/40">{hint}</p>}
  </div>;
}

function PublicCheck({ checked, onChange, id, children }: { checked: boolean; onChange: (v: boolean) => void; id: string; children: ReactNode }) {
  return <label htmlFor={id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-500/25 bg-amber-950/20 p-3 text-xs leading-5 text-amber-100/90">
    <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} data-testid={id}
      className="mt-0.5 h-4 w-4 shrink-0 accent-purple-500" />
    <span>{children}</span>
  </label>;
}

function Alert({ tone, title, children, testId }: { tone: "error" | "warn" | "ok"; title: string; children?: ReactNode; testId?: string }) {
  const s = tone === "error" ? "border-rose-700/70 bg-rose-950/30 text-rose-100" : tone === "warn" ? "border-amber-700/70 bg-amber-950/30 text-amber-100" : "border-emerald-700/70 bg-emerald-950/25 text-emerald-100";
  return <div role={tone === "ok" ? "status" : "alert"} data-testid={testId} className={`rounded-xl border p-4 text-sm ${s}`}>
    <p className="flex items-center gap-2 font-semibold">{tone === "ok" ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}{title}</p>
    {children && <div className="mt-1.5 text-xs leading-5 opacity-85">{children}</div>}
  </div>;
}

type Op = "transfer" | "swap" | "claim" | "wnusd" | "review";

// ── main panel ───────────────────────────────────────────────────────────────
export function InternalFinancePanel() {
  const { user, isAuthenticated, isLoading: authLoading } = useAuth() as { user?: { id?: string | number } | null; isAuthenticated?: boolean; isLoading?: boolean };
  const ownerId = isAuthenticated && user?.id != null ? String(user.id) : undefined;
  const ownerRef = useRef(ownerId);
  ownerRef.current = ownerId;
  const qc = useQueryClient();

  const request = useMemo(() => ({
    headers: { "X-Monetary-Owner": ownerId ?? "" }, credentials: "same-origin" as RequestCredentials, cache: "no-store" as RequestCache,
  }), [ownerId]);
  const stateKey = useMemo(() => [...getGetInternalFinanceStateQueryKey(), ownerId ?? "signed-out"] as const, [ownerId]);

  const stateQuery = useGetInternalFinanceState({
    query: { queryKey: stateKey, enabled: !!ownerId && !authLoading, refetchInterval: 30_000, refetchOnWindowFocus: true, staleTime: 0, retry: false },
    request,
  });
  const quoteMut = useQuoteInternalFinance({ request });
  const postMut = usePostInternalFinance({ request });
  const reviewMut = useReviewInternalFinance({ request });

  const [op, setOp] = useState<Op>("transfer");
  const [quote, setQuote] = useState<{ ownerId: string; quote: FinanceQuote } | null>(null);
  const [quoteError, setQuoteError] = useState<{ ownerId: string; msg: string } | null>(null);
  const [confirmPost, setConfirmPost] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [pendingRead, setPendingRead] = useState(false);
  const [storageBlocked, setStorageBlocked] = useState<string | null>(null);
  const [postState, setPostState] = useState<"idle" | "posting" | "unknown" | "error">("idle");
  const [postMsg, setPostMsg] = useState("");
  const [result, setResult] = useState<{ ownerId: string; r: PostResult } | null>(null);

  // owner switch: clear everything, load this owner's pending request, drop old owner's cache
  useEffect(() => {
    setQuote(null); setQuoteError(null); setConfirmPost(false); setResult(null);
    setPending(null); setPendingRead(false); setStorageBlocked(null); setPostState("idle"); setPostMsg("");
    if (!ownerId) return;
    try {
      const raw = localStorage.getItem(pendingKey(ownerId));
      if (raw) {
        const v = JSON.parse(raw) as Pending;
        if (v?.ownerId === ownerId && UUID_RE.test(v.body?.quoteId ?? "") && UUID_RE.test(v.body?.requestId ?? "") &&
            v.body?.confirmPublic === true && financeIntentSchema.safeParse(v.intent).success) {
          setPending(v); setPostState("unknown");
        } else setStorageBlocked("Saved recovery information is malformed. New operations are blocked so an unresolved request is not replaced.");
      }
    } catch {
      setStorageBlocked("Saved recovery information could not be read. Do not start another operation from this browser.");
    } finally { setPendingRead(true); }
    return () => {
      const old = [...getGetInternalFinanceStateQueryKey(), ownerId];
      void qc.cancelQueries({ queryKey: old, exact: true });
      qc.removeQueries({ queryKey: old, exact: true });
    };
  }, [ownerId, qc]);

  const state = ownerId && !stateQuery.isError ? stateQuery.data as unknown as FinanceState | undefined : undefined;
  const activeQuote = quote && quote.ownerId === ownerId ? quote.quote : null;
  const activeResult = result && result.ownerId === ownerId ? result.r : null;
  const currentPending = pending && pending.ownerId === ownerId ? pending : null;
  const locked = !!currentPending || !pendingRead || !!storageBlocked;

  const requestQuote = (intent: FinanceIntent) => {
    if (!ownerId || locked) return;
    const owner = ownerId;
    setQuote(null); setQuoteError(null); setConfirmPost(false); setResult(null); setPostState("idle"); setPostMsg("");
    quoteMut.mutate({ data: { intent, confirmPublic: true } }, {
      onSuccess: (doc) => {
        if (ownerRef.current !== owner) return;
        const q = doc as unknown as FinanceQuote;
        if (!q || typeof q.quoteId !== "string" || !Array.isArray(q.effects)) {
          setQuoteError({ ownerId: owner, msg: "The quote response was incomplete. Nothing was posted." }); return;
        }
        setQuote({ ownerId: owner, quote: q });
      },
      onError: (e) => {
        if (ownerRef.current !== owner) return;
        setQuoteError({ ownerId: owner, msg: financeErrorMessage(e, "A quote is unavailable for this operation. Nothing was posted.") });
      },
    });
  };

  const invalidateAfterPost = (owner: string) => {
    void qc.invalidateQueries({ queryKey: [...getGetInternalFinanceStateQueryKey(), owner] });
    void qc.invalidateQueries({ queryKey: getGetPublicInternalFinanceQueryKey() });
    for (const k of ["/api/lightning/stakes", "/api/lightning/wallet", "/api/lightning/balance", "/api/wallet", "/api/lp/positions"])
      void qc.invalidateQueries({ queryKey: [k] });
  };

  const clearPending = (owner: string) => {
    try { localStorage.removeItem(pendingKey(owner)); setPending(null); }
    catch { setStorageBlocked("The saved request could not be cleared. Do not begin another operation until storage is available."); }
  };

  const send = (p: Pending, isRecovery: boolean) => {
    if (!ownerId || postState === "posting") return;
    const owner = ownerId;
    setPostState("posting"); setPostMsg("");
    postMut.mutate({ data: p.body }, {
      onSuccess: async (doc) => {
        if (ownerRef.current !== owner) return;
        const d = doc as unknown as { outcome?: unknown; requestId?: unknown; quoteId?: unknown; reason?: unknown } | null;
        if (d?.outcome === "not_posted" && d.requestId === p.body.requestId && d.quoteId === p.body.quoteId && typeof d.reason === "string") {
          // Definitive, persisted refusal of exactly this request: it can never execute later.
          clearPending(owner);
          setPostState("error");
          setPostMsg(d.reason.length <= 240 ? `Not posted: ${d.reason}` : "The service definitively refused this request. Nothing was posted.");
          setQuote(null); setConfirmPost(false);
          void qc.invalidateQueries({ queryKey: [...getGetInternalFinanceStateQueryKey(), owner] });
          return;
        }
        const r = await checkPostedReceipt(doc, p);
        if (ownerRef.current !== owner) return; // owner switched during verification: keep original pending, ignore result
        if (!r) {
          setPostState("unknown");
          setPostMsg("The response did not contain a receipt that matches this exact request. The outcome is unknown; the saved request is kept for recovery.");
          return;
        }
        clearPending(owner);
        setResult({ ownerId: owner, r }); setQuote(null); setConfirmPost(false); setPostState("idle");
        invalidateAfterPost(owner);
      },
      onError: (e) => {
        if (ownerRef.current !== owner) return;
        // Raw HTTP errors never resolve a saved request; only an exact not_posted result or a verified receipt can.
        setPostState("unknown");
        setPostMsg(isUncertain(e)
          ? "The outcome is unknown. The exact request is saved; review the state and recover that same request. Do not start a new payment."
          : `${financeErrorMessage(e, "The service did not confirm this request.")} ${isRecovery ? "The earlier outcome is still unresolved" : "The outcome is unresolved"}; the exact request remains saved for recovery.`);
      },
    });
  };

  const authorise = () => {
    if (!ownerId || !activeQuote || !confirmPost || locked) return;
    const p: Pending = {
      ownerId, summary: describeIntent(activeQuote.intent), intent: activeQuote.intent,
      body: { quoteId: activeQuote.quoteId, requestId: crypto.randomUUID(), confirmPublic: true },
    };
    try {
      if (localStorage.getItem(pendingKey(ownerId))) {
        setStorageBlocked("Another saved request exists. Reload and recover it before starting another operation.");
        return;
      }
      localStorage.setItem(pendingKey(ownerId), JSON.stringify(p));
      setPending(p);
    } catch {
      setPostState("error");
      setPostMsg("Recovery storage is unavailable in this browser. Nothing was sent.");
      return;
    }
    send(p, false);
  };

  if (authLoading) return <div aria-label="Loading internal finance" className="space-y-3"><div className="h-24 animate-pulse rounded-xl bg-white/5" /><div className="h-48 animate-pulse rounded-xl bg-white/5" /></div>;
  if (!ownerId) return <div className="rounded-xl border border-white/10 bg-black/30 p-5 text-sm text-white/60" data-testid="finance-signed-out">Sign in to view your internal balances. No finance request is made while signed out.</div>;

  const ops: { id: Op; label: string }[] = [
    { id: "transfer", label: "Transfer" }, { id: "swap", label: "Convert" }, { id: "claim", label: "Claims" },
    { id: "wnusd", label: "WNUSD" }, ...(state?.isFounder ? [{ id: "review" as Op, label: "Founder review" }] : []),
  ];

  return <section className="space-y-4" aria-labelledby="internal-finance-title" data-testid="internal-finance-panel">
    <div className="rounded-2xl border border-purple-500/20 bg-gradient-to-br from-purple-900/20 to-black p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-mono uppercase tracking-widest text-purple-300/70">Internal accounting · address-public</p>
          <h2 id="internal-finance-title" className="mt-1 text-lg font-bold text-white">Your internal balances</h2>
        </div>
        <button type="button" className={btnGhost} onClick={() => void stateQuery.refetch()} disabled={stateQuery.isFetching} data-testid="button-refresh-finance">
          <RefreshCw size={13} className={stateQuery.isFetching ? "animate-spin" : ""} /> Refresh
        </button>
      </div>
      {stateQuery.isLoading ? <div className="mt-4 grid grid-cols-2 gap-2"><div className="h-16 animate-pulse rounded-lg bg-white/5" /><div className="h-16 animate-pulse rounded-lg bg-white/5" /></div>
        : stateQuery.isError ? <div className="mt-4"><Alert tone="error" title="Balances unavailable">
          {financeErrorMessage(stateQuery.error, "The latest read did not complete. Earlier balances are hidden so they are not mistaken for current values.")}
          <div className="mt-2"><button type="button" className={btnGhost} onClick={() => void stateQuery.refetch()}>Try again</button></div>
        </Alert></div>
          : state && <>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-white/8 bg-black/30 p-3"><p className="text-[10px] uppercase tracking-wider text-white/40">NXT</p>
                <p className="mt-1 break-all font-mono text-base font-semibold text-white" data-testid="text-balance-nxt">{fmt8(state.nxtUnits8)}</p></div>
              <div className="rounded-lg border border-white/8 bg-black/30 p-3"><p className="text-[10px] uppercase tracking-wider text-white/40">Internal sats</p>
                <p className="mt-1 break-all font-mono text-base font-semibold text-white" data-testid="text-balance-sats">{fmtInt(state.internalSats)}</p></div>
            </div>
            <p className="mt-3 text-[11px] text-white/45">Wallet address <span className="break-all font-mono text-white/70" data-testid="text-wallet-address">{state.walletAddress}</span></p>
          </>}
      <p className="mt-3 border-t border-white/8 pt-3 text-[11px] leading-5 text-white/45">{state?.notice ?? FINANCE_NOTICE}</p>
    </div>

    {storageBlocked && <Alert tone="error" title="New operations are blocked" testId="alert-storage-blocked">{storageBlocked}</Alert>}

    {currentPending && <div role="alert" className="rounded-xl border border-amber-700/70 bg-amber-950/30 p-4" data-testid="alert-pending-request">
      <p className="flex items-center gap-2 font-semibold text-amber-100"><AlertTriangle size={15} />Previous outcome unknown</p>
      <p className="mt-1 text-xs leading-5 text-amber-100/80">{currentPending.summary}. Do not start another operation. Recovery resends the exact saved quote and request ID; it cannot create a second payment.</p>
      {postMsg && postState !== "posting" && <p className="mt-2 text-xs text-amber-200">{postMsg}</p>}
      <p className="mt-1 break-all font-mono text-[10px] text-amber-200/60">Request {currentPending.body.requestId}</p>
      <button type="button" className={`${btnPrimary} mt-3 w-full bg-amber-700 hover:bg-amber-600 sm:w-auto`} onClick={() => send(currentPending, true)} disabled={postState === "posting"} data-testid="button-recover-request">
        <RefreshCw size={14} className={postState === "posting" ? "animate-spin" : ""} />{postState === "posting" ? "Checking exact request…" : "Recover same request"}
      </button>
    </div>}

    {postState === "error" && !currentPending && postMsg && <Alert tone="error" title="Not posted" testId="alert-post-error">{postMsg}</Alert>}

    {activeResult && <div className="rounded-xl border border-emerald-700/60 bg-emerald-950/20 p-4" data-testid="finance-receipt">
      <p className="flex items-center gap-2 text-sm font-semibold text-emerald-100"><CheckCircle2 size={15} />Recorded internally · block #{activeResult.blockNumber}</p>
      <p className="mt-1 break-all font-mono text-[11px] text-emerald-200/70">Receipt {activeResult.receiptId}</p>
      <p className="mt-2 text-xs leading-5 text-white/55">{activeResult.notice}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnGhost} onClick={() => downloadEvidence(activeResult.evidence)} data-testid="button-download-receipt"><Download size={13} />Download evidence</button>
        <FinanceWlsExports receiptId={activeResult.receiptId} ownerId={ownerId} buttonClass={btnGhost} />
        <a href="/wls-verifier/" target="_blank" rel="noopener noreferrer" className={btnGhost} data-testid="link-receipt-wls-verifier"><ExternalLink size={13} />WLS Verifier</a>
        <Link href="/nexus-explorer?view=finance" className={btnGhost}><ExternalLink size={13} />Public records</Link>
      </div>
    </div>}

    <div role="tablist" aria-label="Internal finance operations" className="flex flex-wrap gap-2">
      {ops.map(o => <button key={o.id} role="tab" type="button" aria-selected={op === o.id} onClick={() => { setOp(o.id); setQuote(null); setQuoteError(null); setConfirmPost(false); }}
        data-testid={`tab-finance-${o.id}`}
        className={`min-h-10 rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-300 ${op === o.id ? "bg-purple-500 text-white" : "bg-white/5 text-white/55 hover:bg-white/10 hover:text-white"}`}>{o.label}</button>)}
    </div>

    <div className="rounded-xl border border-white/8 bg-black/30 p-4 sm:p-5">
      {!state ? <p className="text-sm text-white/45">Operations become available after your balances load.</p>
        : op === "transfer" ? <TransferForm key={ownerId} ownerId={ownerId!} disabled={locked || quoteMut.isPending} onQuote={requestQuote} />
          : op === "swap" ? <SwapForm disabled={locked || quoteMut.isPending} onQuote={requestQuote} />
            : op === "claim" ? <ClaimForm state={state} disabled={locked || quoteMut.isPending} onQuote={requestQuote} />
              : op === "wnusd" ? <WnusdForm state={state} disabled={locked || quoteMut.isPending} onQuote={requestQuote} />
                : <FounderReview key={ownerId} state={state} ownerId={ownerId} activeOwnerRef={ownerRef} mutation={reviewMut} onDone={() => void qc.invalidateQueries({ queryKey: stateKey })} />}
    </div>

    {quoteMut.isPending && <div className="h-24 animate-pulse rounded-xl bg-white/5" aria-label="Preparing quote" />}
    {quoteError && quoteError.ownerId === ownerId && <Alert tone="error" title="Quote unavailable" testId="alert-quote-error">{quoteError.msg}</Alert>}

    {activeQuote && op !== "review" && <div className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-4 sm:p-5" data-testid="finance-quote">
      <p className="text-[10px] font-mono uppercase tracking-widest text-purple-300/80">Exact quote · review before authorising</p>
      <h3 className="mt-1 text-base font-semibold text-white">{describeIntent(activeQuote.intent)}</h3>
      <p className="mt-1 text-[11px] text-white/45">Expires {new Date(activeQuote.expiresAt).toLocaleString()} · fee 0</p>
      {activeQuote.protocolIssuance && <p className="mt-2 text-xs leading-5 text-amber-200" data-testid="quote-protocol-issuance">
        This claim issues {fmt8(activeQuote.protocolIssuance.rewardUnits)} new internal NXT.
        Wallet balances and locks after issuance: {fmt8(activeQuote.protocolIssuance.circulationAfterUnits)} NXT,
        against the 21 billion NXT ceiling. This bounded service-reported check is not an independent whole-ecosystem supply audit or Bitcoin backing.
      </p>}
      <ul className="mt-3 divide-y divide-white/5 rounded-lg border border-white/8 bg-black/30">
        {activeQuote.effects.map((e, i) => <li key={`${e.address}-${e.asset}-${i}`} className="flex flex-col gap-1 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <span className="break-all font-mono text-white/60">{e.address}</span>
          <span className={`shrink-0 font-mono font-semibold ${e.deltaUnits.startsWith("-") ? "text-rose-300" : "text-emerald-300"}`} data-testid={`text-effect-${i}`}>{e.deltaUnits.startsWith("-") ? "" : "+"}{fmtAsset(e.asset, e.deltaUnits)}</span>
        </li>)}
      </ul>
      <p className="mt-3 text-[11px] leading-5 text-white/50">{activeQuote.notice}</p>
      <div className="mt-3"><PublicCheck id="checkbox-confirm-post" checked={confirmPost} onChange={setConfirmPost}>
        I authorise exactly this operation. The wallet addresses, amounts and effects above will be published in a public record that anyone can read. It cannot be made private later.
      </PublicCheck></div>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={btnGhost} onClick={() => { setQuote(null); setConfirmPost(false); }} data-testid="button-cancel-quote">Cancel</button>
        <button type="button" className={btnPrimary} onClick={authorise} disabled={!confirmPost || locked || postState === "posting"} data-testid="button-authorise-post">
          <ShieldCheck size={14} />{postState === "posting" ? "Posting…" : "Authorise and record publicly"}
        </button>
      </div>
    </div>}

    <div className="rounded-xl border border-white/8 bg-black/20 p-4 text-xs leading-5 text-white/55">
      <p className="font-semibold text-white/75">Opening a new stake</p>
      <p className="mt-1">New stakes are not offered on this page. They require an existing individually approved intent and are reviewed in the Lightning wallet.</p>
      <Link href="/lightning-wallet?tab=stake" className={`${btnGhost} mt-2`} data-testid="link-reviewed-staking">Reviewed staking (approval required)<ExternalLink size={12} /></Link>
    </div>
  </section>;
}

// ── operation forms ──────────────────────────────────────────────────────────
type FormProps = { disabled: boolean; onQuote: (i: FinanceIntent) => void };

function useDisclosure() { const [ok, setOk] = useState(false); return [ok, setOk] as const; }

function QuoteButton({ ready, disabled, label = "Get exact quote" }: { ready: boolean; disabled: boolean; label?: string }) {
  return <button type="submit" className={`${btnPrimary} w-full`} disabled={!ready || disabled} data-testid="button-request-quote">{label}</button>;
}

function TransferForm({ disabled, onQuote, ownerId }: FormProps & { ownerId: string }) {
  const [asset, setAsset] = useState<"NXT" | "SATS">("NXT");
  const [recipient, setRecipient] = useState("");
  const [mode, setMode] = useState<"enter" | "browse">("enter");
  const [chosen, setChosen] = useState<ChosenRecipient | null>(null);
  const [amount, setAmount] = useState("");
  const [ok, setOk] = useDisclosure();
  const units = parseExact(amount, asset === "NXT");
  const addrOk = ADDRESS_RE.test(recipient.trim());
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (units && addrOk && ok) onQuote({ operation: "transfer", asset, recipient: recipient.trim(), amountUnits: units }); }}>
    <div className="flex items-center gap-2 text-sm font-semibold text-white"><Send size={15} className="text-purple-300" />Internal transfer</div>
    <div role="radiogroup" aria-label="Asset" className="grid grid-cols-2 gap-2">
      {(["NXT", "SATS"] as const).map(a => <button key={a} type="button" role="radio" aria-checked={asset === a} onClick={() => { setAsset(a); setAmount(""); }} data-testid={`radio-asset-${a}`}
        className={`min-h-10 rounded-lg border text-sm ${asset === a ? "border-purple-400 bg-purple-500/15 text-white" : "border-white/10 bg-white/5 text-white/60"}`}>{a === "NXT" ? "NXT" : "Internal sats"}</button>)}
    </div>
    <div role="tablist" aria-label="How to choose the recipient" className="grid grid-cols-2 gap-2">
      {([["enter", "Enter address"], ["browse", "Browse recipients"]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={mode === id}
        onClick={() => setMode(id)} data-testid={`tab-transfer-recipient-${id}`}
        className={`min-h-10 rounded-lg border text-sm ${mode === id ? "border-purple-400 bg-purple-500/15 text-white" : "border-white/10 bg-white/5 text-white/60"}`}>{label}</button>)}
    </div>
    {mode === "browse" && <FinanceRecipientBrowser ownerId={ownerId} reserveAddress={PUBLIC_RESERVE_ADDRESS}
      onChoose={c => { setChosen(c); setRecipient(c.walletAddress); setMode("enter"); }} />}
    <Field label="Recipient address" htmlFor="input-transfer-recipient" hint={recipient && !addrOk ? "Use an NXT- wallet address (uppercase letters, digits, hyphens)." : undefined}>
      <input id="input-transfer-recipient" className={`${inputCls} font-mono`} value={recipient} onChange={e => { setChosen(null); setRecipient(e.target.value.toUpperCase()); }} placeholder="NXT-…" autoComplete="off" data-testid="input-transfer-recipient" />
    </Field>
    {chosen && chosen.walletAddress === recipient && <p className="-mt-2 break-all text-xs text-white/55" data-testid="text-transfer-chosen">
      Filled from <span className="font-semibold text-white/80">{chosen.label}</span>{chosen.waveAddress && <> · <span className="font-mono">{chosen.waveAddress}</span></>}. Only the wallet address is recorded publicly.</p>}
    <Field label={asset === "NXT" ? "Amount (NXT, up to 8 decimals)" : "Amount (whole internal sats)"} htmlFor="input-transfer-amount"
      hint={amount && !units ? "Enter a positive exact amount." : units ? `Exact: ${fmtAsset(asset, units)}` : undefined}>
      <input id="input-transfer-amount" inputMode="decimal" className={`${inputCls} font-mono`} value={amount} onChange={e => setAmount(e.target.value)} placeholder={asset === "NXT" ? "0.00000000" : "0"} data-testid="input-transfer-amount" />
    </Field>
    <PublicCheck id="checkbox-transfer-public" checked={ok} onChange={setOk}>Both wallet addresses and the amount will be published in a public financial record. Requesting a quote moves nothing.</PublicCheck>
    <QuoteButton ready={!!units && addrOk && ok} disabled={disabled} />
  </form>;
}

function SwapForm({ disabled, onQuote }: FormProps) {
  const [direction, setDirection] = useState<"nxt_to_sats" | "sats_to_nxt">("nxt_to_sats");
  const [amount, setAmount] = useState("");
  const [ok, setOk] = useDisclosure();
  const units = parseExact(amount, direction === "nxt_to_sats");
  let preview: string | null = null;
  if (units) {
    try {
      const q = treasurySwapQuote(direction, BigInt(units));
      preview = direction === "nxt_to_sats" ? `${fmtInt(q.net.toString())} internal sats after the 0.5% reserve fee`
        : `${fmt8(q.net.toString())} NXT after the 0.5% reserve fee`;
    } catch (e) { preview = e instanceof Error ? e.message : "This amount cannot be converted"; }
  }
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (units && ok) onQuote({ operation: "swap", direction, amountUnits: units }); }}>
    <div className="flex items-center gap-2 text-sm font-semibold text-white"><ArrowRightLeft size={15} className="text-purple-300" />Convert at 1 NXT = 1,000 internal sats with the public reserve wallet (0.5% fee)</div>
    <div role="radiogroup" aria-label="Direction" className="grid grid-cols-2 gap-2">
      {([["nxt_to_sats", "NXT to sats"], ["sats_to_nxt", "Sats to NXT"]] as const).map(([d, l]) => <button key={d} type="button" role="radio" aria-checked={direction === d}
        onClick={() => { setDirection(d); setAmount(""); }} data-testid={`radio-direction-${d}`}
        className={`min-h-10 rounded-lg border text-sm ${direction === d ? "border-purple-400 bg-purple-500/15 text-white" : "border-white/10 bg-white/5 text-white/60"}`}>{l}</button>)}
    </div>
    <Field label={direction === "nxt_to_sats" ? "NXT to convert" : "Internal sats to convert"} htmlFor="input-swap-amount" hint={amount && !units ? "Enter a positive exact amount." : preview ? `You would receive ${preview}` : undefined}>
      <input id="input-swap-amount" inputMode="decimal" className={`${inputCls} font-mono`} value={amount} onChange={e => setAmount(e.target.value)} data-testid="input-swap-amount" />
    </Field>
    <PublicCheck id="checkbox-swap-public" checked={ok} onChange={setOk}>Your wallet address and both sides of this conversion will be published in a public record.</PublicCheck>
    <QuoteButton ready={!!units && ok} disabled={disabled} />
  </form>;
}

function ClaimForm({ state, disabled, onQuote }: FormProps & { state: FinanceState }) {
  const [stakeId, setStakeId] = useState<number | null>(null);
  const [retire, setRetire] = useState<boolean | null>(null);
  const [ok, setOk] = useDisclosure();
  const own = state.stakes.filter(s => s.address === state.walletAddress);
  const selected = own.find(s => s.id === stakeId);
  const linked = selected ? BigInt(selected.linkedWnusd || "0") > 0n : false;
  const ready = !!selected && selected.matured && selected.reviewed && (!linked || retire !== null) && ok;
  if (!own.length) return <Empty title="No stakes on this wallet" note="Historical stakes appear here once recorded. Claims become available after maturity and founder review." />;
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (ready && selected) onQuote({ operation: "claim", stakeId: selected.id, retireLinkedWnusd: linked ? retire === true : false }); }}>
    <div className="flex items-center gap-2 text-sm font-semibold text-white"><Landmark size={15} className="text-purple-300" />Eligible claims</div>
    <div role="radiogroup" aria-label="Stake" className="space-y-2">
      {own.map(s => {
        const eligible = s.matured && s.reviewed;
        return <button key={s.id} type="button" role="radio" aria-checked={stakeId === s.id} disabled={!eligible} onClick={() => { setStakeId(s.id); setRetire(null); }} data-testid={`radio-stake-${s.id}`}
          className={`w-full rounded-lg border p-3 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${stakeId === s.id ? "border-purple-400 bg-purple-500/15" : "border-white/10 bg-white/5 hover:border-white/20"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-white">Stake #{s.id} · {fmtInt(s.amountSats)} sats</span>
            <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${eligible ? "bg-emerald-500/15 text-emerald-200" : "bg-white/8 text-white/50"}`}>{eligible ? "Eligible" : !s.reviewed ? "Awaiting review" : "Not matured"}</span></div>
          <p className="mt-1 text-white/50">Yield {fmt8(s.nxtYield)} NXT · linked WNUSD {fmt8(s.linkedWnusd || "0")} · matures {new Date(s.maturesAt).toLocaleDateString()}</p>
          {s.reason && <p className="mt-1 text-amber-200/80">{s.reason}</p>}
        </button>;
      })}
    </div>
    {selected && linked && <fieldset className="space-y-2 rounded-lg border border-white/10 p-3">
      <legend className="px-1 text-xs font-semibold text-white/70">Linked WNUSD ({fmt8(selected.linkedWnusd)}) — choose explicitly</legend>
      {[[true, "Retire the linked WNUSD as part of this claim"], [false, "Do not retire it (the quote stays unavailable while collateral is encumbered)"]].map(([v, l]) =>
        <label key={String(v)} className="flex cursor-pointer items-start gap-2 text-xs text-white/70">
          <input type="radio" name="retire-wnusd" checked={retire === v} onChange={() => setRetire(v as boolean)} className="mt-0.5 accent-purple-500" data-testid={`radio-retire-${String(v)}`} />{l as string}
        </label>)}
    </fieldset>}
    <PublicCheck id="checkbox-claim-public" checked={ok} onChange={setOk}>Your wallet address, the released amounts and any WNUSD retirement will be published in a public record.</PublicCheck>
    <QuoteButton ready={ready} disabled={disabled} />
  </form>;
}

function WnusdForm({ state, disabled, onQuote }: FormProps & { state: FinanceState }) {
  const [mode, setMode] = useState<"mint" | "redeem">("mint");
  const [positionId, setPositionId] = useState("");
  const [amount, setAmount] = useState("");
  const [ok, setOk] = useDisclosure();
  const ratioSources = state.positions.filter(p => p.reviewed);
  const redeemable = state.positions.filter(p => p.stakeId === null && p.status === "active" && BigInt(p.outstandingUnits8 || "0") > 0n);
  const list = mode === "mint" ? ratioSources : redeemable;
  const pos = list.find(p => p.id === positionId);
  const units = parseExact(amount, mode === "redeem");
  const ready = !!pos && !!units && ok;
  return <form className="space-y-4" onSubmit={e => {
    e.preventDefault(); if (!ready || !pos || !units) return;
    onQuote(mode === "mint" ? { operation: "mint", amountSats: units, ratioPositionId: pos.id } : { operation: "redeem", positionId: pos.id, returnUnits8: units });
  }}>
    <div className="flex items-center gap-2 text-sm font-semibold text-white"><Undo2 size={15} className="text-purple-300" />Optional internal WNUSD (reversible)</div>
    <p className="text-xs leading-5 text-white/50">WNUSD is an internal recorded unit backed by locked internal sats. It is not dollars and is not settled externally. Positions linked to stakes are closed through Claims.</p>
    <div role="radiogroup" aria-label="WNUSD action" className="grid grid-cols-2 gap-2">
      {(["mint", "redeem"] as const).map(m => <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => { setMode(m); setPositionId(""); setAmount(""); }} data-testid={`radio-wnusd-${m}`}
        className={`min-h-10 rounded-lg border text-sm ${mode === m ? "border-purple-400 bg-purple-500/15 text-white" : "border-white/10 bg-white/5 text-white/60"}`}>{m === "mint" ? "Mint" : "Redeem"}</button>)}
    </div>
    {!list.length ? <Empty title={mode === "mint" ? "No reviewed ratio source" : "No standalone position to redeem"}
      note={mode === "mint" ? "Minting uses the collateral ratio of a position you own that has already been reviewed." : "Only standalone positions created here can be redeemed. Stake-linked positions use the claim path."} />
      : <>
        <Field label={mode === "mint" ? "Ratio from reviewed position" : "Position"} htmlFor="select-wnusd-position">
          <select id="select-wnusd-position" className={inputCls} value={positionId} onChange={e => setPositionId(e.target.value)} data-testid="select-wnusd-position">
            <option value="">Select a position</option>
            {list.map(p => <option key={p.id} value={p.id}>{p.id.slice(0, 8)} · collateral {fmtInt(p.collateralSats)} sats · outstanding {fmt8(p.outstandingUnits8)} WNUSD</option>)}
          </select>
        </Field>
        <Field label={mode === "mint" ? "Internal sats to lock" : "WNUSD to return (8 decimals)"} htmlFor="input-wnusd-amount"
          hint={amount && !units ? "Enter a positive exact amount." : units ? `Exact: ${mode === "mint" ? `${fmtInt(units)} internal sats` : `${fmt8(units)} WNUSD`}. The quote shows the exact result.` : undefined}>
          <input id="input-wnusd-amount" inputMode="decimal" className={`${inputCls} font-mono`} value={amount} onChange={e => setAmount(e.target.value)} data-testid="input-wnusd-amount" />
        </Field>
      </>}
    <PublicCheck id="checkbox-wnusd-public" checked={ok} onChange={setOk}>Your wallet address, collateral and WNUSD amounts will be published in a public record.</PublicCheck>
    <QuoteButton ready={ready} disabled={disabled} />
  </form>;
}

function Empty({ title, note }: { title: string; note: string }) {
  return <div className="rounded-lg border border-dashed border-white/10 bg-white/[.02] p-5 text-center">
    <FileCheck2 size={20} className="mx-auto text-white/25" />
    <p className="mt-2 text-sm font-medium text-white/70">{title}</p>
    <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-white/40">{note}</p>
  </div>;
}

function FounderReview({ state, ownerId, activeOwnerRef, mutation, onDone }: {
  state: FinanceState; ownerId: string; activeOwnerRef: { current: string | undefined }; mutation: ReturnType<typeof useReviewInternalFinance>; onDone: () => void;
}) {
  const pendingRows = state.stakes.filter(s => s.status === "active");
  const [rowId, setRowId] = useState<number | null>(null);
  const [evidence, setEvidence] = useState("");
  const [funding, setFunding] = useState("");
  const [rewardSource, setRewardSource] = useState<"funded_wallet" | "waived">("funded_wallet");
  const [issuance, setIssuance] = useState(false);
  const [pub, setPub] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const row = pendingRows.find(s => s.id === rowId);
  const fundingOk = ADDRESS_RE.test(funding.trim());
  const ready = !!row && evidence.trim().length >= 20 && evidence.length <= 2000 &&
    (rewardSource === "waived" || fundingOk) && issuance && pub;
  useEffect(() => { setIssuance(false); setPub(false); }, [row?.id, row?.snapshotHash, rewardSource, funding]);
  if (!pendingRows.length) return <Empty title="No active historical stakes to review" note="Claimed stakes cannot be reviewed for another payment. Reviews move no balances." />;
  return <form className="space-y-4" onSubmit={e => {
    e.preventDefault(); if (!ready || !row) return;
    setMsg(null);
    mutation.mutate({ data: { stakeId: row.id, snapshotHash: row.snapshotHash, evidence: evidence.trim(),
      rewardSource, ...(rewardSource === "funded_wallet" ? { rewardFundingAddress: funding.trim() } : {}),
      confirmInternalIssuance: true, confirmPublic: true } }, {
      onSuccess: (doc) => {
        if (activeOwnerRef.current !== ownerId) return;
        const d = doc as { reviewId?: string; notice?: string };
        setMsg({ tone: "ok", text: `Review ${d.reviewId ?? ""} recorded. ${d.notice ?? "No balances changed."}` });
        setRowId(null); setEvidence(""); setIssuance(false); setPub(false); onDone();
      },
      onError: (err) => activeOwnerRef.current === ownerId && setMsg({ tone: "error", text: financeErrorMessage(err, "The review was not recorded.") }),
    });
  }}>
    <div className="flex items-center gap-2 text-sm font-semibold text-white"><ShieldCheck size={15} className="text-purple-300" />Founder reconciliation review</div>
    <p className="text-xs leading-5 text-white/50">Select one exact active historical row. You may replace a prior review to change its reward source; old quotes then become invalid. Recording a review moves no balances. Nothing is approved automatically.</p>
    <div role="radiogroup" aria-label="Historical stake" className="max-h-80 space-y-2 overflow-y-auto pr-1">
      {pendingRows.map(s => <button key={s.id} type="button" role="radio" aria-checked={rowId === s.id} onClick={() => setRowId(s.id)} data-testid={`radio-review-${s.id}`}
        className={`w-full rounded-lg border p-3 text-left text-xs ${rowId === s.id ? "border-purple-400 bg-purple-500/15" : "border-white/10 bg-white/5 hover:border-white/20"}`}>
        <p className="font-semibold text-white">Stake #{s.id} · {fmtInt(s.amountSats)} sats · {s.status}</p>
        <p className="mt-1 break-all font-mono text-white/55">{s.address}</p>
        <p className="mt-1 break-all font-mono text-[10px] text-white/40">snapshot {s.snapshotHash}</p>
        {s.reason && <p className="mt-1 text-amber-200/80">{s.reason}</p>}
      </button>)}
    </div>
    {row && <div className="rounded-lg border border-white/10 bg-black/30 p-3 text-xs leading-5 text-white/65" data-testid="review-terms">
      <p className="font-semibold text-white/85">Terms for stake #{row.id}</p>
      <p>Principal {fmtInt(row.amountSats)} internal sats · NXT yield {fmt8(row.nxtYield)} · linked WNUSD {fmt8(row.linkedWnusd || "0")}</p>
      <p>Matures {new Date(row.maturesAt).toLocaleString()} · the reward uses only the explicitly approved source below.</p>
    </div>}
    <Field label="Evidence (20 to 2,000 characters)" htmlFor="input-review-evidence" hint={`${evidence.trim().length} characters`}>
      <textarea id="input-review-evidence" rows={4} maxLength={2000} className={`${inputCls} py-2`} value={evidence} onChange={e => setEvidence(e.target.value)} data-testid="input-review-evidence" />
    </Field>
    <Field label="NXT reward source" htmlFor="select-review-reward-source">
      <select id="select-review-reward-source" data-testid="select-review-reward-source" className={inputCls}
        value={rewardSource} onChange={e => setRewardSource(e.target.value as typeof rewardSource)}>
        <option value="funded_wallet">Transfer existing NXT from my funding wallet</option>
        <option value="waived">Record the founder-approved reward waiver (principal only)</option>
      </select>
    </Field>
    {rewardSource === "funded_wallet" ? <Field label="Reward funding wallet" htmlFor="input-review-funding" hint={funding && !fundingOk ? "Use an NXT- wallet address." : undefined}>
      <input id="input-review-funding" className={`${inputCls} font-mono`} value={funding} onChange={e => setFunding(e.target.value.toUpperCase())} placeholder="NXT-…" data-testid="input-review-funding" />
    </Field> : <p className="text-xs leading-5 text-amber-200" data-testid="review-reward-waiver">
      The {fmt8(row?.nxtYield ?? "0")} NXT reward for this stake is waived and never created. One timestamped
      treasury entry records the waiver; no NXT moves and total supply is unchanged. The owner can claim principal only.
      Only the founder-approved waived stakes are accepted.
    </p>}
    <PublicCheck id="checkbox-review-issuance" checked={issuance} onChange={setIssuance}>{rewardSource === "waived"
      ? "I confirm this stake's NXT reward is waived and will never be paid or created."
      : "I authorise the exact internal NXT reward transfer from my funding wallet."}</PublicCheck>
    <PublicCheck id="checkbox-review-public" checked={pub} onChange={setPub}>The eventual receipt publicly records wallet addresses, effects and a review commitment. My written evidence stays private.</PublicCheck>
    {msg && <Alert tone={msg.tone} title={msg.tone === "ok" ? "Review recorded" : "Review not recorded"}>{msg.text}</Alert>}
    <button type="submit" className={`${btnPrimary} w-full`} disabled={!ready || mutation.isPending} data-testid="button-submit-review">{mutation.isPending ? "Recording…" : "Record review"}</button>
  </form>;
}

// ── Explorer: public address-only records ────────────────────────────────────
type VerifyState = { status: "checking" } | { status: "ok"; notice: string } | { status: "fail"; msg: string };

export function PublicFinanceRecords() {
  const { user, isAuthenticated } = useAuth() as { user?: { id?: string | number } | null; isAuthenticated?: boolean };
  const ownerId = isAuthenticated && user?.id != null ? String(user.id) : undefined;
  const [before, setBefore] = useState<number | undefined>(undefined);
  const params = before === undefined ? undefined : { before };
  const q = useGetPublicInternalFinance(params, {
    query: { queryKey: getGetPublicInternalFinanceQueryKey(params), refetchInterval: before === undefined ? 30_000 : false, staleTime: 10_000, retry: false },
    request: { credentials: "same-origin", cache: "no-store" },
  });
  const [checks, setChecks] = useState<Record<string, VerifyState>>({});
  const page = useRef(0);
  const doc = q.data as unknown as { records?: FinanceEvidence[]; nextCursor?: number | null; notice?: string } | undefined;
  const records = Array.isArray(doc?.records) ? doc!.records : [];
  const nextCursor = typeof doc?.nextCursor === "number" && Number.isSafeInteger(doc.nextCursor) && doc.nextCursor >= 0 ? doc.nextCursor : null;
  const goTo = (cursor: number | undefined) => { page.current++; setChecks({}); setBefore(cursor); };

  const verify = async (ev: FinanceEvidence) => {
    const id = ev.record.receiptId; const current = page.current;
    setChecks(c => ({ ...c, [id]: { status: "checking" } }));
    try {
      const r = await verifyFinanceEvidence(ev);
      if (current === page.current) setChecks(c => ({ ...c, [id]: { status: "ok", notice: r.notice } }));
    } catch (e) {
      const m = e instanceof Error && e.message.length < 160 && !e.message.trim().startsWith("[") ? e.message : "The record does not match its schema.";
      if (current === page.current) setChecks(c => ({ ...c, [id]: { status: "fail", msg: m } }));
    }
  };
  const pager = <nav aria-label="Public record pages" className="flex flex-wrap items-center justify-between gap-2" data-testid="public-finance-pager">
    <button type="button" onClick={() => goTo(undefined)} disabled={before === undefined} data-testid="button-records-latest"
      className="min-h-10 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e] disabled:opacity-40">Latest</button>
    <span className="text-[11px] text-[#9aadae]">{before === undefined ? "Newest records" : `Before block #${before}`}</span>
    <button type="button" onClick={() => nextCursor !== null && goTo(nextCursor)} disabled={nextCursor === null || q.isFetching} data-testid="button-records-older"
      className="min-h-10 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e] disabled:opacity-40">Older records</button>
  </nav>;

  if (q.isLoading) return <div aria-label="Loading financial records" className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-[92px] animate-pulse rounded-xl border border-[#293a3d] bg-[#1a292c]" />)}</div>;
  if (q.isError) return <div role="alert" className="flex flex-col gap-3 rounded-xl border border-rose-900/70 bg-rose-950/25 p-4 sm:flex-row sm:items-center">
    <AlertTriangle className="shrink-0 text-rose-300" size={18} />
    <p className="flex-1 text-sm text-rose-100">{financeErrorMessage(q.error, "Public financial records could not be read. Earlier data is hidden.")}</p>
    <button type="button" onClick={() => void q.refetch()} className="min-h-10 rounded-md border border-rose-800 px-3 text-sm text-rose-100 hover:bg-rose-950/60">Try again</button>
    {before !== undefined && <button type="button" onClick={() => goTo(undefined)} className="min-h-10 rounded-md border border-rose-800 px-3 text-sm text-rose-100 hover:bg-rose-950/60">Latest</button>}
  </div>;

  return <div className="space-y-3" data-testid="public-finance-records">
    <div className="rounded-xl border border-[#3b5154] bg-[#172629] p-4 text-xs leading-5 text-[#a9b9b7]">
      <p className="font-semibold text-[#d5e3df]">Address-only internal financial records</p>
      <p className="mt-1">{doc?.notice ?? FINANCE_NOTICE}</p>
      <p className="mt-1">Local verification recomputes the commitment, block linkage and bounded arithmetic in this browser. Authorisation is asserted by the service; it is not an independent wallet signature, consensus or external settlement. Nothing is sent back to the service.</p>
    </div>
    {!records.length ? <div className="rounded-xl border border-dashed border-[#3b5154] bg-[#172629]/70 px-5 py-12 text-center">
      <FileCheck2 className="mx-auto mb-3 text-[#779092]" size={25} />
      <h3 className="text-sm font-semibold text-[#e5ece9]">{before === undefined ? "No public financial records yet" : "No older records"}</h3>
      <p className="mx-auto mt-1 max-w-lg text-xs text-[#9aadae]">New disclosed bundles, staking actions, internal transfers, conversions, claims, WNUSD operations and service fees appear here by wallet address. Private older receipts are not republished.</p>
    </div> : records.map(ev => {
      const r = ev.record; const c = checks[r.receiptId];
      return <article key={r.receiptId} className="rounded-xl border border-[#2b4144] bg-[#19292c] p-4 sm:p-5" data-testid={`finance-record-${r.receiptId}`}>
        <div className="flex flex-col gap-3">
          <div className="flex min-w-0 flex-1 gap-3">
            <div className="flex h-10 min-w-12 shrink-0 items-center justify-center rounded-lg border border-[#3d6664] bg-[#1b3939] px-2 font-mono text-sm font-semibold text-[#a7e3d9]">#{ev.block.blockNumber}</div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold capitalize text-[#e3ece8]">{r.operation} · {fmtAsset(r.asset, r.amountUnits)}</h3>
              <p className="mt-1 text-xs text-[#9aadae]">{new Date(r.recordedAt).toLocaleString()} · {r.version === 1 && r.operation === "fee" && r.terms.serviceFee
                ? `service fee: ${r.terms.serviceFee.service.replace("_", " ")}, paid to the public reserve`
                : r.version === 1 && r.operation === "purchase" && r.terms.paidRead
                ? `paid ${r.terms.paidRead.service.replace("_", " ")}: 90% to ${r.to}, ${r.feeUnits} sats (10%) to the public reserve` : r.version === 1 && r.feeUnits !== "0" ? `fee ${r.feeUnits}` : "fee 0"}</p>
              {r.version === 1 && r.terms.protocolIssuance && <p className="mt-2 text-xs text-amber-200">
                New internal NXT reward issuance: {fmt8(r.terms.protocolIssuance.rewardUnits)} NXT.
                Supplied wallet-circulation arithmetic is checked, not independently audited ecosystem supply.
              </p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void verify(ev)} disabled={c?.status === "checking"} data-testid={`button-verify-${r.receiptId}`}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e] disabled:opacity-50"><ShieldCheck size={14} />{c?.status === "checking" ? "Checking…" : "Verify locally"}</button>
            <button type="button" onClick={() => downloadEvidence(ev)} data-testid={`button-download-${r.receiptId}`}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e]"><Download size={14} />.wlsfinance</button>
            <FinanceWlsExports receiptId={r.receiptId} ownerId={ownerId}
              buttonClass="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e] disabled:opacity-50" />
            <a href="/wls-verifier/" target="_blank" rel="noopener noreferrer" data-testid={`link-wls-verifier-${r.receiptId}`}
              title="Participants: download the .wlsproof and block-link files, then choose both in the WLS Verifier"
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e]"><ExternalLink size={14} />Check in WLS Verifier</a>
          </div>
        </div>
        <dl className="mt-4 grid gap-x-5 gap-y-3 border-t border-[#2a3c3f] pt-3 sm:grid-cols-2">
          <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#748c8e]">From</dt><dd className="mt-1 break-all font-mono text-xs text-[#d2ddda]">{r.from}</dd></div>
          <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#748c8e]">To</dt><dd className="mt-1 break-all font-mono text-xs text-[#d2ddda]">{r.to ?? "Same wallet"}</dd></div>
          <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#748c8e]">Receipt</dt><dd className="mt-1 break-all font-mono text-xs text-[#d2ddda]">{r.receiptId}</dd></div>
          <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#748c8e]">Block hash</dt><dd className="mt-1 break-all font-mono text-xs text-[#d2ddda]">{ev.block.hash}</dd></div>
          {r.version === 2 && <div className="min-w-0"><dt className="text-[10px] font-semibold uppercase tracking-[.12em] text-[#748c8e]">Blinded source commitment · V2</dt><dd className="mt-1 break-all font-mono text-xs text-[#d2ddda]">{r.sourceCommitment}</dd></div>}
        </dl>
        <ul className="mt-3 space-y-1 border-t border-[#2a3c3f] pt-3">
          {r.effects.map((e, i) => <li key={i} className="flex flex-col gap-0.5 text-xs sm:flex-row sm:justify-between">
            <span className="break-all font-mono text-[#9fb4b3]">{e.address}{"account" in e ? ` · ${e.account}` : ""}</span>
            <span className={`font-mono ${e.deltaUnits.startsWith("-") ? "text-rose-200" : "text-teal-200"}`}>{e.deltaUnits.startsWith("-") ? "" : "+"}{fmtAsset(e.asset, e.deltaUnits)}</span>
          </li>)}
        </ul>
        {c?.status === "ok" && <p role="status" className="mt-3 rounded-lg border border-teal-800 bg-teal-950/35 p-3 text-xs leading-5 text-teal-100" data-testid={`verify-ok-${r.receiptId}`}>
          {c.notice}</p>}
        {c?.status === "fail" && <p role="alert" className="mt-3 rounded-lg border border-rose-800 bg-rose-950/30 p-3 text-xs text-rose-100" data-testid={`verify-fail-${r.receiptId}`}>Local check failed: {c.msg}</p>}
      </article>;
    })}
    {(before !== undefined || nextCursor !== null) && pager}
  </div>;
}

export default InternalFinancePanel;
