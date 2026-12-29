import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import type { LightningIntentView } from "@shared/monetary-verification";
import { ActivityIndicator, activityAttributes, activityClassName, type ActivityState } from "@/components/ui/activity-feedback";
import { ExternalFundingReceipts } from "./external-funding-receipts";
import { FinanceWlsExports } from "./finance-wls-exports";

const endpoint = "/api/lightning/verified-payments";
async function request(owner: string, path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, { method: body === undefined ? "GET" : "POST", credentials: "include", signal,
    headers: { "X-Monetary-Owner": owner, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) throw new Error("Payment outcome unavailable. Refresh evidence; do not send a replacement or assume a refund.");
  return response.json();
}
export const NEW_RESERVATION_UNAVAILABLE = "New Lightning payment reservations are unavailable. Internal sats are internal accounting balances, not evidence of externally spendable Bitcoin; new external payments require separately verified backing. Existing reserved payments remain available below for inspection and recovery.";
/** New reservations are disabled: no request is made. Existing obligations use the per-intent actions below. */
export async function prepareVerifiedLightning(_owner: string, _bolt11: string, _feeReserveSats = "100"): Promise<{ intentId: string }> {
  throw new Error(NEW_RESERVATION_UNAVAILABLE);
}

const control = `${activityClassName} min-h-11 rounded border border-zinc-600 px-3 py-2 text-sm disabled:opacity-50`;
function OwnedPayments({ owner }: { owner: string }) {
  const client = useQueryClient(), key = [endpoint, owner];
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [activeControl, setActiveControl] = useState("");
  const [requestState, setRequestState] = useState<ActivityState>("idle");
  const mounted = useRef(true);
  const payments = useQuery<LightningIntentView[]>({
    queryKey: key, retry: false, staleTime: 0,
    queryFn: async ({ signal }) => {
      const data = await request(owner, endpoint, undefined, signal);
      if (!Array.isArray(data.payments) || !data.payments.every((p: LightningIntentView) =>
        typeof p.intentId === "string" && /^[a-f0-9-]{36}$/.test(p.intentId) &&
        ["pending","reconciliation_required","settled"].includes(p.state) &&
        ["not_included","reconciliation_required","verified"].includes(p.inclusion) &&
        /^\d+$/.test(p.amountSats) && /^\d+$/.test(p.feeReserveSats) &&
        (p.feeSats === null || /^\d+$/.test(p.feeSats)))) throw new Error("Malformed payment evidence");
      return data.payments;
    },
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void client.cancelQueries({ queryKey: key, exact: true });
      client.removeQueries({ queryKey: key, exact: true });
    };
  }, [client, owner]);
  async function act(work: () => Promise<unknown>, controlId: string) {
    setBusy(true); setMessage(""); setActiveControl(controlId); setRequestState("working");
    try { await work(); if (mounted.current) { setMessage("Request recorded. Inspect settlement and inclusion separately below."); setRequestState("waiting"); } }
    catch (e) { if (mounted.current) { setMessage((e as Error).message); setRequestState("error"); } }
    finally {
      if (mounted.current) {
        setBusy(false);
        await client.invalidateQueries({ queryKey: key, exact: true });
        await client.invalidateQueries({ queryKey: ["/api/lightning/balance"] });
      }
    }
  }
  return <section data-activity-surface id="verified-lightning" aria-label="Verified Lightning payments" className="my-4 min-w-0 rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-zinc-100">
    <h2 className="text-lg font-semibold">Verified Lightning payments</h2>
    <p className="my-2 text-sm leading-6 text-zinc-300">Reserved payments below were prepared earlier via Blink. Submit a pending one once from its record.
      Timeouts and rejections keep funds held for reconciliation—never automatically resend or refund.
      Unused fee reserve is released only after exact settlement verification; an over-budget fee remains held for review.</p>
    <div role="note" className="rounded border border-amber-700/70 bg-amber-950/30 p-3 text-sm leading-6 text-amber-100" data-testid="notice-new-reservation-unavailable">
      <p className="font-semibold">New reservations are not available</p>
      <p>{NEW_RESERVATION_UNAVAILABLE}</p>
      <button type="button" className={`${control} mt-2 w-full`} disabled aria-disabled="true" data-testid="button-reserve-unavailable">Reserve verified payment (unavailable)</button>
    </div>
    {requestState !== "idle" && <ActivityIndicator className="mt-3" state={requestState}
      label={requestState === "working" ? "Submitting request" : requestState === "error" ? "Outcome unavailable—check evidence" : "Request recorded—check settlement"} />}
    {message && <p role="status" className="my-3 break-words text-sm">{message}</p>}
    <button className={`${control} my-3 w-full`} disabled={busy || payments.isFetching}
      {...activityAttributes(payments.isFetching ? "verifying" : "idle")}
      onClick={() => { void payments.refetch(); }}>{payments.isFetching ? <ActivityIndicator state="verifying" label="Checking payment evidence" /> : "Refresh Lightning payment evidence"}</button>
    {payments.isError ? <p role="alert">Lightning payment evidence unavailable. Earlier success is hidden. Check your sign-in and refresh; do not create a replacement.</p>
      : payments.isLoading ? <p>Loading owned Lightning payments…</p>
      : !payments.data?.length ? <p>No new verified Lightning payment intents. Historical withdrawals remain in the Log.</p>
      : <div className="space-y-3">{payments.data.map(p => <article key={p.intentId} className="min-w-0 rounded border border-zinc-700 p-3">
        <h3 className="font-semibold">{p.state === "pending" ? "Pending submission" : p.state === "settled" ? "Provider settled" : "Reconciliation required"}</h3>
        <ActivityIndicator state={p.state === "settled" ? "success" : "waiting"} label={p.state === "settled" ? "Provider settled" : p.state === "pending" ? "Waiting for submission" : "Settlement needs checking"} />
        <dl className="grid min-w-0 gap-2 text-sm [overflow-wrap:anywhere]">
          <div><dt>Amount</dt><dd>{p.amountSats} sats</dd></div>
          <div><dt>Fee</dt><dd>{p.feeSats === null ? `Not verified; ${p.feeReserveSats} sats reserved` : `${p.feeSats} sats verified`}</dd></div>
          <div><dt>Intent</dt><dd>{p.intentId}</dd></div>
          <div><dt>Payment hash</dt><dd>{p.paymentHash}</dd></div>
          <div><dt>Receipt</dt><dd>{p.receiptId}</dd></div>
          <div><dt>NexusOS inclusion</dt><dd>{p.inclusion === "verified" ? "Inclusion verified" :
            p.inclusion === "not_included" ? "Not included" : "Inclusion reconciliation required"}</dd></div>
        </dl>
        {p.inclusion === "verified" && <div className="mt-3 flex flex-wrap gap-2" aria-label="Verifier files">
          <FinanceWlsExports receiptId={p.receiptId} ownerId={owner} receiptKind="verified_lightning"
            buttonClass="inline-flex min-h-11 items-center gap-2 rounded border border-zinc-600 px-3 text-sm disabled:opacity-50" />
        </div>}
        <button className={`${control} mt-3 w-full`} disabled={busy} {...activityAttributes(busy && activeControl === p.intentId ? "working" : "idle")} onClick={() => {
          const action = p.state === "pending" ? "submit" : p.state === "settled" ? "include" : "reconcile";
          void act(() => request(owner, `${endpoint}/${p.intentId}/${action}`, {}), p.intentId);
        }}>{busy && activeControl === p.intentId ? <ActivityIndicator state="working" label="Checking request outcome" /> : p.state === "pending" ? "Submit reserved payment once" : p.state === "settled" ? "Check or recover inclusion only" : "Check provider settlement only"}</button>
      </article>)}</div>}
    <p className="mt-3 text-xs text-zinc-400">NexusOS inclusion is application-managed integrity, not independent consensus, Bitcoin confirmation or proof of reserves.
      Other provider, address, sweep and legacy queue operations remain held.</p>
    <ExternalFundingReceipts ownerId={owner} />
  </section>;
}

export function VerifiedLightningPayments() {
  const { user, isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <p>Checking payment owner…</p>;
  if (!isAuthenticated || !user?.id) return <><p>Sign in to inspect your Lightning payments.</p><ExternalFundingReceipts /></>;
  return <OwnedPayments key={user.id} owner={user.id} />;
}
