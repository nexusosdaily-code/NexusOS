import { useEffect, useRef, useState } from "react";
import { Landmark, LoaderCircle } from "lucide-react";
import WaveRecipientPicker from "./wave-recipient-picker";

export type ChosenRecipient = { label: string; waveAddress?: string; walletAddress: string };

/**
 * Financial transfers only. The directory lists wave channel addresses; a
 * wallet address is looked up and filled only when the sender taps one.
 */
export function FinanceRecipientBrowser({ ownerId, reserveAddress, onChoose }: {
  ownerId: string; reserveAddress: string; onChoose: (c: ChosenRecipient) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  async function choose(waveAddress: string) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/internal-finance/recipient-wallet?wave=${encodeURIComponent(waveAddress)}`, {
        headers: { "X-Monetary-Owner": ownerId }, credentials: "same-origin", cache: "no-store", signal: controller.signal,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || typeof body?.walletAddress !== "string" || body.waveAddress !== waveAddress)
        throw new Error(typeof body?.error === "string" ? body.error : "This recipient could not be selected.");
      if (!controller.signal.aborted) onChoose({ label: String(body.username), waveAddress, walletAddress: body.walletAddress });
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "This recipient could not be selected.");
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  return <div className="space-y-3 rounded-lg border border-white/10 bg-white/[0.03] p-3" data-testid="finance-recipient-browser">
    <p className="text-xs text-white/55">Search people by username or wave channel address, then tap <strong className="text-white/80">Select</strong>.
      Their wallet address fills the transfer only when you select them. Check it before requesting a quote.</p>
    <WaveRecipientPicker isAuthenticated accountKey={ownerId} onSelect={w => void choose(w)} buttonLabel="Search recipients" />
    <button type="button" onClick={() => onChoose({ label: "Public reserve", walletAddress: reserveAddress })}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/10 px-3 text-xs font-semibold text-white/75 hover:border-purple-400"
      data-testid="button-recipient-public-reserve"><Landmark size={14} />Public reserve</button>
    {busy && <p role="status" className="flex items-center gap-2 text-xs text-white/55"><LoaderCircle size={14} className="animate-spin" />Filling the wallet address…</p>}
    {error && <p role="alert" className="text-xs text-rose-300" data-testid="error-recipient-browser">{error}</p>}
  </div>;
}
