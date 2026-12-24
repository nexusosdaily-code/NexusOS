import { useEffect, useRef, useState } from "react";
import { BlockLinkFilePicker } from "./BlockLinkFilePicker";
import {
  CHECKPOINT_FILE_BYTES, HISTORY_FILE_BYTES, HISTORY_NOT_PROVEN,
  buildCheckpointForkReport, buildHistoryForkReport, checkHistory,
  compareAgainstAllLocalCheckpoints, compareAgainstLocalCheckpoint, compareHistories, verifyCheckpointFile,
  type HistoryComparison, type HistoryPass, type HistoryResult, type LocalCheckpointVerdict,
  type MultiCheckpointSummary, type VerifiedBlockMeta,
} from "./history-check";
import {
  CHECKPOINT_BUNDLE_MAX_BYTES, MAX_LABEL_LENGTH, MAX_SAVED_CHECKPOINTS,
  exportCheckpointBundle, openHistoryCheckpointStore,
  type HistoryCheckpointStore, type SavedLocalCheckpoint,
} from "./history-checkpoint-store";

type Outcome = { first: HistoryResult; second: HistoryResult | null; comparison: HistoryComparison | null };

async function readLimited(file: File, limit: number, what: string) {
  if (file.size > limit) throw new Error(`The ${what} is larger than the supported size.`);
  return file.text();
}

function relationText(c: HistoryComparison) {
  switch (c.relation) {
    case "identical": return `The two histories are identical through block #${c.sharedThrough}.`;
    case "extends": return `The ${c.longer} history extends the other: they agree through block #${c.sharedThrough} and only the ${c.longer} continues.`;
    case "diverged": return `The two histories share the same genesis and agree through block #${c.sharedThrough}, then differ from block #${c.divergesAt}. This is a fork.`;
    case "unrelated": return "The two histories do not share the same ledger domain and genesis.";
  }
}

function shortHash(hash: string) {
  return `${hash.slice(0, 12)}…${hash.slice(-8)}`;
}

function downloadJsonFile(filename: string, json: string) {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatDeviceTime(ts: number) {
  return ts > 0 ? new Date(ts).toISOString() : "Genesis (0)";
}

function DivergingBlockCard({ title, meta, headNumber }: { title: string; meta: VerifiedBlockMeta; headNumber: number }) {
  return (
    <div className="border border-destructive/40 bg-background/70 p-2.5 text-xs space-y-1">
      <p className="font-medium text-foreground">{title} (head #{headNumber})</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 break-all font-mono text-[11px]">
        <dt className="text-muted-foreground">Hash</dt><dd>{meta.hash}</dd>
        <dt className="text-muted-foreground">Prev</dt><dd>{shortHash(meta.previousHash)}</dd>
        {meta.commitment && <><dt className="text-muted-foreground">Commit</dt><dd>{shortHash(meta.commitment)}</dd></>}
        <dt className="text-muted-foreground">Clock</dt><dd>{formatDeviceTime(meta.timestamp)} (unproven)</dd>
      </dl>
    </div>
  );
}

function verdictPill(verdict: LocalCheckpointVerdict): { label: string; tone: string } {
  switch (verdict.status) {
    case "fork": return { label: "Fork", tone: "border-destructive bg-destructive/15 text-destructive" };
    case "behind": return { label: "Ahead of file", tone: "border-destructive/60 bg-destructive/10 text-destructive" };
    case "unrelated": return { label: "Unrelated", tone: "border-destructive/60 bg-destructive/10 text-destructive" };
    case "extends": return { label: "Extended", tone: "border-primary/60 bg-primary/10 text-primary" };
    case "same": return { label: "Exact match", tone: "border-primary bg-primary/15 text-primary" };
  }
}

function AllSavedCheckpointsBanner({
  summary,
  onDownloadFork,
}: {
  summary: MultiCheckpointSummary<SavedLocalCheckpoint>;
  onDownloadFork: (saved: SavedLocalCheckpoint) => void;
}) {
  if (summary.overall === "none") return null;
  const total = summary.entries.length;
  const isAlert = summary.overall === "fork" || summary.overall === "unrelated" || summary.overall === "behind";
  return (
    <div
      role={isAlert ? "alert" : "status"}
      data-testid="result-history-all-saved-checkpoints"
      data-overall={summary.overall}
      className={`mt-3 space-y-2 border-l-4 p-3 text-sm ${
        isAlert ? "border-destructive bg-destructive/10" : "border-primary bg-primary/5"
      }`}
    >
      {summary.overall === "fork" && (
        <>
          <p>
            <strong>Fork detected against {summary.forks.length} of {total} saved checkpoint(s) on this device:</strong>{" "}
            this history disagrees with at least one block this device saved earlier.
          </p>
          <ul className="space-y-2 text-xs">
            {summary.forks.map(({ saved, verdict }) => (
              <li key={saved.id} className="flex flex-wrap items-center justify-between gap-2 border border-destructive/30 bg-background/60 p-2">
                <span className="font-mono break-all">
                  {saved.label} (block #{saved.number}): saved {shortHash(saved.hash)} ≠ file{" "}
                  {verdict.status === "fork" ? shortHash(verdict.actualHash) : ""}
                </span>
                <button
                  type="button"
                  data-testid={`button-download-fork-report-${saved.number}`}
                  onClick={() => onDownloadFork(saved)}
                  className="min-h-11 border border-destructive bg-card px-3 text-xs font-medium text-foreground"
                >
                  Download fork report (.json)
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {summary.overall === "unrelated" && (
        <p>
          <strong>Ledger mismatch across saved checkpoints:</strong> {summary.unrelated.length} of {total} saved checkpoint(s)
          belong to a different domain or genesis.
        </p>
      )}
      {summary.overall === "behind" && (
        <p>
          <strong>Behind {summary.behind.length} of {total} saved checkpoint(s):</strong> no fork was found at earlier blocks,
          but this device has saved a higher block than this history contains.
        </p>
      )}
      {(summary.overall === "extends" || summary.overall === "same") && (
        <p>
          <strong>Agreed with all {total} saved checkpoint(s) on this device:</strong> no forks detected
          ({summary.same.length} exact match, {summary.extends.length} cleanly extended).
        </p>
      )}
    </div>
  );
}

function SavedCheckpointVerdictCard({
  saved,
  verdict,
  historyPass,
  onAdvance,
  onDownloadFork,
  advancing,
}: {
  saved: SavedLocalCheckpoint;
  verdict: LocalCheckpointVerdict;
  historyPass: HistoryPass;
  onAdvance?: () => void;
  onDownloadFork?: () => void;
  advancing: boolean;
}) {
  const isWarning = verdict.status === "fork" || verdict.status === "behind" || verdict.status === "unrelated";
  return (
    <div
      role={isWarning ? "alert" : "status"}
      data-testid="result-history-saved-checkpoint"
      data-verdict={verdict.status}
      className={`mt-3 space-y-2 border-l-4 p-3 text-sm ${
        isWarning ? "border-destructive bg-destructive/10" : "border-primary bg-primary/5"
      }`}
    >
      {verdict.status === "same" && (
        <p>
          <strong>Matches your saved checkpoint ({saved.label}):</strong> this history has the exact same head at block #{verdict.blockNumber}.
        </p>
      )}
      {verdict.status === "extends" && (
        <>
          <p>
            <strong>Extends your saved checkpoint ({saved.label}):</strong> agrees at block #{verdict.savedNumber} and continues cleanly to block #{verdict.newHeadNumber}.
          </p>
          {onAdvance && (
            <button
              type="button"
              data-testid="button-advance-saved-checkpoint"
              disabled={advancing}
              onClick={onAdvance}
              className="min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40"
            >
              {advancing ? "Updating saved checkpoint…" : `Update "${saved.label}" to block #${verdict.newHeadNumber}`}
            </button>
          )}
        </>
      )}
      {verdict.status === "behind" && (
        <p>
          <strong>Behind your saved checkpoint ({saved.label}):</strong> this device saved block #{verdict.savedNumber}, but this history ends at block #{verdict.historyHeadNumber}. The file is older or truncated.
        </p>
      )}
      {verdict.status === "fork" && (
        <div className="space-y-2">
          <p>
            <strong>Fork from your saved checkpoint ({saved.label}):</strong> block #{verdict.savedNumber} in this history does not match the hash saved on this device.
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="diff-checkpoint-fork">
            <div className="border border-destructive/40 bg-background/70 p-2.5 text-xs space-y-1">
              <p className="font-medium text-foreground">Saved on this device ({saved.label})</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 break-all font-mono text-[11px]">
                <dt className="text-muted-foreground">Block</dt><dd>#{saved.number}</dd>
                <dt className="text-muted-foreground">Hash</dt><dd>{verdict.expectedHash}</dd>
                <dt className="text-muted-foreground">Saved</dt><dd>{new Date(saved.savedAt).toISOString()}</dd>
              </dl>
            </div>
            {historyPass.blockMeta[verdict.savedNumber] && (
              <DivergingBlockCard
                title={`Checked file — Block #${verdict.savedNumber}`}
                meta={historyPass.blockMeta[verdict.savedNumber]}
                headNumber={historyPass.head.number}
              />
            )}
          </div>
          {onDownloadFork && (
            <button
              type="button"
              data-testid="button-download-checkpoint-fork-report"
              onClick={onDownloadFork}
              className="min-h-11 border border-destructive bg-card px-4 text-sm font-medium text-foreground"
            >
              Download fork report (.json)
            </button>
          )}
        </div>
      )}
      {verdict.status === "unrelated" && (
        <p>
          <strong>Different ledger or genesis:</strong> this history does not share the same domain and genesis as your saved checkpoint ({saved.label}).
        </p>
      )}
    </div>
  );
}

function Verdict({ label, result, testid }: { label: string; result: HistoryResult; testid: string }) {
  if (!result.ok) return <div role="alert" data-testid={`${testid}-fail`} className="mt-3 border-l-4 border-destructive bg-destructive/10 p-3 text-sm">
    <p><strong>{label}: fail.</strong> {result.reason}</p>
  </div>;
  const pass = result as HistoryPass;
  return <div role="status" data-testid={`${testid}-pass`} className="mt-3 space-y-2 border-l-4 border-primary p-3 text-sm">
    <p><strong>{label}: consistent.</strong> Every block from the pinned genesis to block #{pass.head.number} links to the one before it,
      and every payload and device time matches its commitment.</p>
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all font-mono text-xs">
      <dt>Ledger</dt><dd>{pass.domain}</dd>
      <dt>Genesis</dt><dd>{pass.genesisHash}</dd>
      <dt>Head</dt><dd>#{pass.head.number} · {pass.head.hash}</dd>
    </dl>
    {pass.checkpoints.length === 0
      ? <p className="text-xs text-muted-foreground">No file checkpoint was checked. Without a file or saved device checkpoint, removing blocks from the end and rewriting the head cannot be detected.</p>
      : pass.checkpoints.map(cp => <p key={cp.source} className="text-xs" data-testid={`${testid}-checkpoint-${cp.source}`}>
        Matches the {cp.source === "embedded" ? "checkpoint inside the file" : "separately supplied checkpoint"} at block #{cp.number},
        signed by disposable key <span className="font-mono">{cp.keyId}</span> (device time {cp.issuedAt}, not proven). This verifier
        does not trust that key for anything; compare its fingerprint with one you obtained separately.
      </p>)}
  </div>;
}

/**
 * Stage 4 step 1 + Phase 1 local saved checkpoints: offline whole-history check
 * for Photonic Ledger demonstration history files, with optional on-device
 * saved checkpoints stored strictly in this browser. Nothing is ever uploaded.
 */
export function HistoryCheck() {
  const [history, setHistory] = useState<File | null>(null);
  const [checkpoint, setCheckpoint] = useState<File | null>(null);
  const [other, setOther] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState("");
  const generation = useRef(0);

  // Local saved checkpoints (browser-only, zero network)
  const storeRef = useRef<HistoryCheckpointStore | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [savedList, setSavedList] = useState<SavedLocalCheckpoint[]>([]);
  const [selectedSavedId, setSelectedSavedId] = useState<string>("");
  const [labelDraft, setLabelDraft] = useState("");
  const [storageNotice, setStorageNotice] = useState("");
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageStatus, setStorageStatus] = useState("");

  useEffect(() => {
    let active = true;
    openHistoryCheckpointStore()
      .then(async store => {
        if (!active) { store.close(); return; }
        storeRef.current = store;
        const items = await store.list();
        if (!active) return;
        setSavedList(items);
        if (items.length > 0) setSelectedSavedId(items[0].id);
      })
      .catch(err => {
        if (!active) return;
        setStorageNotice(err instanceof Error ? err.message : "Local checkpoint storage is unavailable in this browser.");
      });
    return () => {
      active = false;
      storeRef.current?.close();
      storeRef.current = null;
    };
  }, []);

  const reset = () => { generation.current++; setOutcome(null); setError(""); setPending(false); setStorageStatus(""); };

  async function run() {
    if (!history) return;
    const current = ++generation.current;
    setPending(true); setOutcome(null); setError(""); setStorageStatus("");
    try {
      const supplied = checkpoint ? await readLimited(checkpoint, CHECKPOINT_FILE_BYTES, "checkpoint file") : null;
      const first = await checkHistory(await readLimited(history, HISTORY_FILE_BYTES, "history file"), supplied);
      const second = other ? await checkHistory(await readLimited(other, HISTORY_FILE_BYTES, "second history file"), supplied) : null;
      const comparison = first.ok && second?.ok ? compareHistories(first, second) : null;
      if (current === generation.current) setOutcome({ first, second, comparison });
    } catch (e) {
      if (current === generation.current) setError(e instanceof Error ? e.message : "The history could not be checked.");
    } finally { if (current === generation.current) setPending(false); }
  }

  async function saveVerifiedHead(pass: HistoryPass) {
    const store = storeRef.current;
    if (!store) return;
    setStorageBusy(true); setStorageStatus(""); setStorageNotice("");
    try {
      const matchingCp = pass.checkpoints.find(c => c.number === pass.head.number && c.hash === pass.head.hash);
      const updated = await store.save({
        label: labelDraft,
        domain: pass.domain,
        genesisHash: pass.genesisHash,
        number: pass.head.number,
        hash: pass.head.hash,
        keyId: matchingCp?.keyId ?? null,
        issuedAt: matchingCp?.issuedAt ?? null,
        source: "history",
      });
      setSavedList(updated);
      const saved = updated.find(c => c.number === pass.head.number && c.hash === pass.head.hash);
      if (saved) setSelectedSavedId(saved.id);
      setLabelDraft("");
      setStorageStatus(`Saved block #${pass.head.number} on this device.`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not save this checkpoint on this device.");
    } finally { setStorageBusy(false); }
  }

  async function saveStandaloneCheckpointFile() {
    const store = storeRef.current;
    if (!store || !checkpoint) return;
    setStorageBusy(true); setStorageStatus(""); setStorageNotice("");
    try {
      const text = await readLimited(checkpoint, CHECKPOINT_FILE_BYTES, "checkpoint file");
      const verified = await verifyCheckpointFile(text);
      if (!verified.ok) {
        setStorageNotice(verified.reason);
        return;
      }
      const s = verified.checkpoint.statement;
      const updated = await store.save({
        label: labelDraft,
        domain: s.domain,
        genesisHash: s.genesisHash,
        number: s.number,
        hash: s.hash,
        keyId: s.keyId,
        issuedAt: s.issuedAt,
        source: "checkpoint-file",
      });
      setSavedList(updated);
      const saved = updated.find(c => c.number === s.number && c.hash === s.hash);
      if (saved) setSelectedSavedId(saved.id);
      setLabelDraft("");
      setStorageStatus(`Verified and saved checkpoint file for block #${s.number} on this device.`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not save this checkpoint file on this device.");
    } finally { setStorageBusy(false); }
  }

  async function advanceSelected(pass: HistoryPass, saved: SavedLocalCheckpoint) {
    const store = storeRef.current;
    if (!store) return;
    setStorageBusy(true); setStorageStatus(""); setStorageNotice("");
    try {
      const matchingCp = pass.checkpoints.find(c => c.number === pass.head.number && c.hash === pass.head.hash);
      const updated = await store.advance(saved.id, {
        number: pass.head.number,
        hash: pass.head.hash,
        keyId: matchingCp?.keyId ?? null,
        issuedAt: matchingCp?.issuedAt ?? null,
      });
      setSavedList(updated);
      const next = updated.find(c => c.number === pass.head.number && c.hash === pass.head.hash);
      if (next) setSelectedSavedId(next.id);
      setStorageStatus(`Updated "${saved.label}" to block #${pass.head.number} on this device.`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not update the saved checkpoint.");
    } finally { setStorageBusy(false); }
  }

  async function removeSaved(id: string) {
    const store = storeRef.current;
    if (!store) return;
    setStorageBusy(true); setStorageStatus(""); setStorageNotice("");
    try {
      const updated = await store.remove(id);
      setSavedList(updated);
      if (selectedSavedId === id) setSelectedSavedId(updated[0]?.id ?? "");
      setStorageStatus("Removed saved checkpoint from this device.");
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not remove the saved checkpoint.");
    } finally { setStorageBusy(false); }
  }

  async function clearAllSaved() {
    const store = storeRef.current;
    if (!store) return;
    setStorageBusy(true); setStorageStatus(""); setStorageNotice("");
    try {
      await store.clearAll();
      setSavedList([]);
      setSelectedSavedId("");
      setStorageStatus("Cleared all saved checkpoints from this device.");
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not clear saved checkpoints.");
    } finally { setStorageBusy(false); }
  }

  function exportSavedBackup() {
    if (savedList.length === 0) return;
    setStorageNotice(""); setStorageStatus("");
    try {
      const json = exportCheckpointBundle(savedList);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`wls-saved-checkpoints-${stamp}.json`, json);
      setStorageStatus(`Exported ${savedList.length} saved checkpoint(s) as an offline backup file.`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not export saved checkpoints.");
    }
  }

  function downloadHistoryFork(first: HistoryPass, second: HistoryPass, divergesAt: number) {
    setStorageNotice(""); setStorageStatus("");
    try {
      const json = buildHistoryForkReport(first, second);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`wls-fork-report-block-${divergesAt}-${stamp}.json`, json);
      setStorageStatus(`Downloaded offline fork report for diverging block #${divergesAt}.`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not create a fork report.");
    }
  }

  function downloadCheckpointFork(pass: HistoryPass, saved: SavedLocalCheckpoint) {
    setStorageNotice(""); setStorageStatus("");
    try {
      const json = buildCheckpointForkReport(pass, saved);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`wls-fork-report-block-${saved.number}-${stamp}.json`, json);
      setStorageStatus(`Downloaded offline fork report for block #${saved.number} (${saved.label}).`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not create a fork report.");
    }
  }

  async function importSavedBackup(file: File | null) {
    const store = storeRef.current;
    if (!store || !file) return;
    setStorageBusy(true); setStorageStatus(""); setStorageNotice("");
    try {
      const text = await readLimited(file, CHECKPOINT_BUNDLE_MAX_BYTES, "checkpoint backup file");
      const res = await store.importBundle(text);
      setSavedList(res.items);
      if (!selectedSavedId && res.items.length > 0) setSelectedSavedId(res.items[0].id);
      const dupNote = res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} already on this device)` : "";
      setStorageStatus(`Imported ${res.added} new checkpoint(s)${dupNote}.`);
    } catch (err) {
      setStorageNotice(err instanceof Error ? err.message : "Could not import this checkpoint backup file.");
    } finally {
      setStorageBusy(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  const selectedSaved = savedList.find(c => c.id === selectedSavedId) ?? null;
  const firstPass = outcome?.first.ok ? outcome.first : null;
  const allSavedSummary = firstPass && savedList.length > 0
    ? compareAgainstAllLocalCheckpoints(firstPass, savedList)
    : null;
  const verdictBySavedId = new Map(
    (allSavedSummary?.entries ?? []).map(entry => [entry.saved.id, entry.verdict] as const),
  );
  const savedVerdict = firstPass && selectedSaved ? compareAgainstLocalCheckpoint(firstPass, selectedSaved) : null;
  const alreadySavedExact = firstPass
    ? savedList.some(
        c =>
          c.domain === firstPass.domain &&
          c.genesisHash === firstPass.genesisHash &&
          c.number === firstPass.head.number &&
          c.hash === firstPass.head.hash,
      )
    : false;

  return <section className="mt-5 border border-card-border bg-card p-4 sm:p-5" aria-label="Check history">
    <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">06 / Check history · Photonic Ledger demonstration</h2>
    <p className="mt-2 text-sm text-muted-foreground">
      Choose a <strong>.wlshistory</strong> file saved with <strong>Export history</strong> on the NexusOS Photonic Ledger page. This check
      runs offline in this browser and uploads nothing. It recomputes every previous-block link and every commitment from the pinned
      genesis, and reports the first problem it finds: a deleted, reordered or changed block, a different ledger or genesis, a file that
      ends before the head it claims, or a fork from a checkpoint you supply or saved on this device.
    </p>
    <BlockLinkFilePicker label="History file (.wlshistory)" testId="input-history" file={history}
      onChoose={f => { reset(); setHistory(f); }} />
    <BlockLinkFilePicker label="Optional: a checkpoint file you obtained separately (.wlscheckpoint)" testId="input-history-checkpoint"
      file={checkpoint} onChoose={f => { reset(); setCheckpoint(f); }} />
    <BlockLinkFilePicker label="Optional: a second history file to compare" testId="input-history-second" file={other}
      onChoose={f => { reset(); setOther(f); }} />
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" data-testid="button-check-history" disabled={!history || pending} onClick={() => void run()}
        className="min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">
        {pending ? "Checking history…" : "Check history"}
      </button>
      {checkpoint && storeRef.current && (
        <button type="button" data-testid="button-save-checkpoint-file" disabled={storageBusy}
          onClick={() => void saveStandaloneCheckpointFile()}
          className="min-h-11 border border-input bg-card px-4 text-sm font-medium disabled:opacity-40">
          Save checkpoint file on this device
        </button>
      )}
      {(history || checkpoint || other) && <button type="button" data-testid="button-clear-history"
        onClick={() => { reset(); setHistory(null); setCheckpoint(null); setOther(null); }}
        className="min-h-11 border border-input bg-card px-4 text-sm font-medium">Clear</button>}
    </div>
    {error && <p role="alert" data-testid="error-history" className="mt-3 border-l-4 border-destructive p-3 text-sm">{error}</p>}
    {outcome && <>
      <Verdict label={outcome.second ? "First history" : "History"} result={outcome.first} testid="result-history" />
      {allSavedSummary && firstPass && savedList.length > 1 && (
        <AllSavedCheckpointsBanner
          summary={allSavedSummary}
          onDownloadFork={saved => downloadCheckpointFork(firstPass, saved)}
        />
      )}
      {firstPass && selectedSaved && savedVerdict && (
        <SavedCheckpointVerdictCard
          saved={selectedSaved}
          verdict={savedVerdict}
          historyPass={firstPass}
          advancing={storageBusy}
          onAdvance={savedVerdict.status === "extends" && storeRef.current ? () => void advanceSelected(firstPass, selectedSaved) : undefined}
          onDownloadFork={savedVerdict.status === "fork" ? () => downloadCheckpointFork(firstPass, selectedSaved) : undefined}
        />
      )}
      {firstPass && storeRef.current && !alreadySavedExact && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border border-border/80 bg-background/40 p-3" data-testid="panel-save-local-checkpoint">
          <label className="sr-only" htmlFor="local-checkpoint-label">Optional label for this saved checkpoint</label>
          <input
            id="local-checkpoint-label"
            type="text"
            maxLength={MAX_LABEL_LENGTH}
            value={labelDraft}
            onChange={e => setLabelDraft(e.target.value)}
            placeholder={`Optional label (default: Block #${firstPass.head.number})`}
            data-testid="input-local-checkpoint-label"
            className="min-h-11 flex-1 min-w-[200px] border border-input bg-background px-3 text-sm"
          />
          <button
            type="button"
            data-testid="button-save-local-checkpoint"
            disabled={storageBusy}
            onClick={() => void saveVerifiedHead(firstPass)}
            className="min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40"
          >
            {storageBusy ? "Saving…" : `Save block #${firstPass.head.number} on this device`}
          </button>
        </div>
      )}
      {outcome.second && <Verdict label="Second history" result={outcome.second} testid="result-history-second" />}
      {outcome.comparison && <div role={outcome.comparison.relation === "diverged" ? "alert" : "status"} data-testid="result-history-comparison"
        className={`mt-3 space-y-2 border-l-4 p-3 text-sm ${
          outcome.comparison.relation === "diverged" ? "border-destructive bg-destructive/10" : "border-accent"
        }`}>
        <p>{relationText(outcome.comparison)}</p>
        {outcome.comparison.relation === "diverged" && firstPass && outcome.second?.ok && (
          <div className="space-y-2" data-testid="diff-history-fork">
            <p className="font-mono text-xs text-muted-foreground break-all">
              Last shared block: #{outcome.comparison.sharedThrough} · {shortHash(firstPass.blockHashes[outcome.comparison.sharedThrough])}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {firstPass.blockMeta[outcome.comparison.divergesAt] && (
                <DivergingBlockCard
                  title={`First history — Block #${outcome.comparison.divergesAt}`}
                  meta={firstPass.blockMeta[outcome.comparison.divergesAt]}
                  headNumber={firstPass.head.number}
                />
              )}
              {outcome.second.blockMeta[outcome.comparison.divergesAt] && (
                <DivergingBlockCard
                  title={`Second history — Block #${outcome.comparison.divergesAt}`}
                  meta={outcome.second.blockMeta[outcome.comparison.divergesAt]}
                  headNumber={outcome.second.head.number}
                />
              )}
            </div>
            <button
              type="button"
              data-testid="button-download-history-fork-report"
              onClick={() => downloadHistoryFork(firstPass, outcome.second as HistoryPass, outcome.comparison!.relation === "diverged" ? outcome.comparison!.divergesAt : 0)}
              className="min-h-11 border border-destructive bg-card px-4 text-sm font-medium text-foreground"
            >
              Download fork report (.json)
            </button>
          </div>
        )}
        <p className="mt-1"><strong>Neither history is automatically authoritative.</strong> Being consistent only means a history is
          internally linked. This checker does not choose between histories, and no rule yet decides which one counts.</p>
      </div>}
    </>}

    <div className="mt-4 border-t border-border pt-4" data-testid="section-local-checkpoints">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Saved checkpoints on this device ({savedList.length}/{MAX_SAVED_CHECKPOINTS})
        </h3>
        <div className="flex flex-wrap gap-2">
          {savedList.length > 0 && (
            <button
              type="button"
              data-testid="button-export-saved-checkpoints"
              disabled={storageBusy}
              onClick={exportSavedBackup}
              className="min-h-11 border border-input bg-card px-3 text-xs font-medium disabled:opacity-40"
            >
              Export backup (.json)
            </button>
          )}
          {storeRef.current && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                data-testid="input-import-saved-checkpoints"
                className="sr-only"
                onChange={e => void importSavedBackup(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                data-testid="button-import-saved-checkpoints"
                disabled={storageBusy}
                onClick={() => importInputRef.current?.click()}
                className="min-h-11 border border-input bg-card px-3 text-xs font-medium disabled:opacity-40"
              >
                Import backup (.json)
              </button>
            </>
          )}
          {savedList.length > 1 && (
            <button
              type="button"
              data-testid="button-clear-saved-checkpoints"
              disabled={storageBusy}
              onClick={() => void clearAllSaved()}
              className="min-h-11 border border-input bg-card px-3 text-xs font-medium disabled:opacity-40"
            >
              Clear all saved
            </button>
          )}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Stored only in this browser on this device (never uploaded or synced). Clearing browser site data removes them — use
        <strong> Export backup</strong> to keep an offline copy or compare checkpoints across devices. Every checked history is
        automatically checked against all saved checkpoints here so a fork against any earlier saved block is caught immediately.
      </p>
      {storageNotice && (
        <p role="alert" data-testid="notice-local-checkpoints" className="mt-2 border-l-4 border-destructive bg-destructive/10 p-2 text-xs">
          {storageNotice}
        </p>
      )}
      {storageStatus && (
        <p role="status" data-testid="status-local-checkpoints" className="mt-2 border-l-4 border-primary bg-primary/5 p-2 text-xs">
          {storageStatus}
        </p>
      )}
      {savedList.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="empty-local-checkpoints">
          No checkpoints saved on this device yet. Check a <strong>.wlshistory</strong> file (or pick a <strong>.wlscheckpoint</strong> file) and tap Save to remember its block head here.
        </p>
      ) : (
        <ul className="mt-2 space-y-2" data-testid="list-local-checkpoints">
          {savedList.map(item => {
            const isSelected = selectedSavedId === item.id;
            const rowVerdict = verdictBySavedId.get(item.id);
            const pill = rowVerdict ? verdictPill(rowVerdict) : null;
            return (
              <li
                key={item.id}
                data-testid={`saved-checkpoint-${item.number}`}
                className={`flex flex-wrap items-center justify-between gap-2 border p-3 text-xs ${
                  rowVerdict?.status === "fork"
                    ? "border-destructive bg-destructive/10"
                    : isSelected ? "border-primary bg-primary/5" : "border-border"
                }`}
              >
                <label className="flex flex-1 min-w-[200px] cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name="selected-local-checkpoint"
                    checked={isSelected}
                    onChange={() => setSelectedSavedId(item.id)}
                    className="mt-1 h-4 w-4 shrink-0"
                  />
                  <span className="space-y-0.5 break-all">
                    <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      <span>{item.label} · Block #{item.number}</span>
                      {pill && (
                        <span
                          data-testid={`badge-checkpoint-verdict-${item.number}`}
                          className={`border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${pill.tone}`}
                        >
                          {pill.label}
                        </span>
                      )}
                    </span>
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      Hash {shortHash(item.hash)} · Saved {new Date(item.savedAt).toLocaleString()}
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  data-testid={`button-remove-checkpoint-${item.number}`}
                  disabled={storageBusy}
                  onClick={() => void removeSaved(item.id)}
                  className="min-h-11 border border-input bg-card px-3 text-xs font-medium disabled:opacity-40"
                >
                  Remove
                </button>
              </li>
            );
          })}
          <li className="pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="radio"
                name="selected-local-checkpoint"
                checked={selectedSavedId === ""}
                onChange={() => setSelectedSavedId("")}
                className="h-4 w-4"
              />
              Do not compare against a saved checkpoint
            </label>
          </li>
        </ul>
      )}
    </div>

    <p className="mt-3 text-xs text-muted-foreground" data-testid="text-history-limits">
      A consistent history is not an authoritative one. This check does not prove: {HISTORY_NOT_PROVEN.join("; ")}. Checkpoints here
      are signed with disposable keys that this verifier does not trust; they only let you compare against a checkpoint you got another way
      or saved earlier on this device. Demonstration blocks only: no money, wallet, account or server record is involved.
    </p>
  </section>;
}
