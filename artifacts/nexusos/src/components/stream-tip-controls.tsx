import { useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { confirmTipIntent, loadTipIntent, type TipIntent } from "@/lib/tip-intent";

// Key this component by sender ID: an old account's late response must not
// update the new account's controls. Persistence is separately sender-bound.
export default function StreamTipControls({ senderId, recipient, balance, initiallyOpen = false }: {
  senderId: string; recipient?: string; balance: number; initiallyOpen?: boolean;
}) {
  const { toast } = useToast();
  const [restored] = useState(() => {
    try { return { intent: loadTipIntent(senderId), error: "" }; }
    catch { return { intent: null, error: "Saved tip unavailable. Check its outcome before sending another tip." }; }
  });
  const [intent, setIntent] = useState<TipIntent | null>(restored.intent);
  const [open, setOpen] = useState(initiallyOpen);
  const [amount, setAmount] = useState("100");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState(restored.error);
  const sats = Number(amount);
  const valid = Number.isSafeInteger(sats) && sats >= 1 && sats <= Math.min(balance, 10_000_000_000);

  async function submit() {
    if (submitting.current || restored.error) return;
    const next = intent ?? (recipient && valid ? {
      requestId: crypto.randomUUID(), recipientUsername: recipient, amountSats: sats, memo: "⚡ Tip on stream",
    } : null);
    if (!next) return;
    submitting.current = true;
    setIntent(next); setBusy(true); setError("");
    try {
      await confirmTipIntent(senderId, next);
      setIntent(null); setOpen(false); setAmount("100");
      toast({ title: "Tip sent!", description: `${next.amountSats} sats → ${next.recipientUsername}` });
    } catch (failure) {
      setError(`Outcome unresolved. Do not send a replacement tip. Retry this same tip to check safely. ${failure instanceof Error ? failure.message : ""}`);
    } finally { submitting.current = false; setBusy(false); }
  }

  if (!recipient && !intent && !error) return null;
  return <div className="mt-2 space-y-2 text-xs" aria-label="Stream tip">
    {intent ? <>
      <p role="status">Unresolved tip: {intent.amountSats} sats to {intent.recipientUsername}. Retrying cannot create a second payment.</p>
      <button type="button" disabled={busy || !!restored.error} onClick={submit} className="min-h-10 rounded bg-pink-900 px-3 disabled:opacity-40">
        {busy ? "Checking tip…" : "Retry same tip"}
      </button>
    </> : recipient && !restored.error ? <>
      <button type="button" onClick={() => setOpen(true)} className="min-h-10 px-2 text-pink-200 underline">Tip {recipient}</button>
      {open && <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <p>Tip to {recipient}. Available: {balance.toLocaleString()} sats.</p>
        <label className="block">Tip amount (sats)
          <input type="number" min="1" step="1" max={Math.min(balance, 10_000_000_000)} value={amount} onChange={event => setAmount(event.target.value)} className="ml-2 w-24 rounded border border-slate-600 bg-black p-2" />
        </label>
        <button type="submit" disabled={!valid || busy} className="min-h-10 rounded bg-pink-900 px-3 disabled:opacity-40">Confirm tip of {valid ? sats : "—"} sats</button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-10 px-2">Cancel tip</button>
      </form>}
    </> : null}
    {error && <p role="alert">{error}</p>}
  </div>;
}
