import { useState } from "react";
import { Download } from "lucide-react";
import type { SavedCommit } from "@/lib/photonic-ledger-store";
import { exportLedgerHistory, LEDGER_HISTORY_NOT_PROVEN } from "@/lib/photonic-ledger-history";

function save(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Stage 4 step 1: export the whole on-device ledger as a PHOTONIC-LEDGER-HISTORY/1
 * file for the separate "Check history" option in WLS Verifier. Built and saved on
 * this device only; nothing is sent anywhere.
 */
export function PhotonicLedgerHistoryExport({ commits }: { commits: readonly SavedCommit[] }) {
  const [withCheckpoint, setWithCheckpoint] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ head: number; keyId: string | null } | null>(null);
  const [error, setError] = useState("");

  async function run() {
    setBusy(true); setError(""); setDone(null);
    try {
      const result = await exportLedgerHistory(commits, withCheckpoint);
      save(result.history, `photonic-ledger-history-${result.head}.wlshistory`);
      if (result.checkpoint) save(result.checkpoint, `photonic-ledger-checkpoint-${result.head}.wlscheckpoint`);
      setDone({ head: result.head, keyId: result.keyId });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The history could not be exported.");
    } finally { setBusy(false); }
  }

  return <div className="space-y-2 rounded-md border border-violet-900 bg-slate-950/70 p-3 text-[11px] leading-5 text-slate-300"
    data-testid="panel-export-history">
    <p className="font-semibold text-violet-100">Export history · {commits.length} block{commits.length === 1 ? "" : "s"} after genesis</p>
    <p>This saves the whole ledger kept in this browser as one file (<code>.wlshistory</code>): the ledger name, the fixed genesis block and
      its fingerprint, and every numbered block with its payload, device time and hash links. Anyone you give it to can check it offline
      with <strong>Check history</strong> in WLS Verifier.</p>
    <p><strong className="text-slate-100">Privacy.</strong> The file is created on this device and goes only where you save it. Nothing is
      uploaded. It contains every payload you typed and the times from this device's clock, so share it only if you are happy for
      others to read them.</p>
    <p><strong className="text-slate-100">What a passing check shows.</strong> The file's blocks link, in order and unchanged, back to the
      fixed genesis. <strong className="text-slate-100">What it does not show:</strong> {LEDGER_HISTORY_NOT_PROVEN}. Two different
      histories that start from the same genesis can both pass; neither is automatically the true one.</p>
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={withCheckpoint} onChange={e => setWithCheckpoint(e.target.checked)}
        data-testid="checkbox-history-checkpoint" />
      <span>Add a checkpoint signed with a disposable key created on this device for this export only. The key is discarded
        afterwards and identifies no one. A separate <code>.wlscheckpoint</code> file is also saved, so you can give it to someone
        through a different route; a later history that disagrees with it will be reported as a fork.</span>
    </label>
    <button type="button" onClick={() => void run()} disabled={busy}
      className="inline-flex min-h-9 items-center gap-1.5 rounded border border-violet-700 px-3 font-semibold text-violet-100 hover:bg-violet-950/50 disabled:opacity-40"
      data-testid="btn-download-history">
      <Download className="h-3.5 w-3.5" /> {busy ? "Preparing on this device…" : "Save history file on this device"}
    </button>
    {done && <p role="status" className="text-emerald-400" data-testid="text-history-saved">
      Saved history to block #{done.head}{done.keyId ? <> with a checkpoint (disposable key fingerprint <span className="break-all">{done.keyId}</span>)</> : ""}.
    </p>}
    {error && <p role="alert" className="text-rose-400" data-testid="text-history-error">{error}</p>}
  </div>;
}
