import { useRef, useState } from "react";
import {
  CHECKPOINT_FILE_BYTES, HISTORY_NOT_PROVEN, MAX_OBSERVER_FILES,
  buildSplitViewReport, compareObserverCheckpoints, verifyCheckpointFile,
  type ObserverCheckpointEntry, type SplitViewComparison,
} from "./history-check";
import {
  CHECKPOINT_BUNDLE_MAX_BYTES, openHistoryCheckpointStore, parseCheckpointBundle,
} from "./history-checkpoint-store";

function shortHash(hash: string) {
  return `${hash.slice(0, 12)}…${hash.slice(-8)}`;
}

function observerLabelFromFilename(name: string, index: number): string {
  const cleaned = name
    .replace(/\.(json|wlscheckpoint)$/i, "")
    .trim()
    .slice(0, 64);
  return cleaned || `Observer #${index + 1}`;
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

/**
 * Stage 4 Phase 6: Multi-Observer Split-View Check.
 * Lets two or more independent people compare their exported checkpoint backup
 * bundles (wls-local-checkpoints/1) and/or signed `.wlscheckpoint` files offline
 * to catch split-view equivocation (different hashes at the same block height).
 */
export function SplitViewCheck() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [includeLocal, setIncludeLocal] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [comparison, setComparison] = useState<SplitViewComparison | null>(null);
  const [observerNames, setObserverNames] = useState<string[]>([]);
  const generation = useRef(0);

  const resetResults = () => {
    generation.current++;
    setPending(false);
    setError("");
    setStatus("");
    setComparison(null);
    setObserverNames([]);
  };

  function onPickFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    resetResults();
    const picked = Array.from(fileList);
    if (picked.length > MAX_OBSERVER_FILES) {
      setError(`Choose at most ${MAX_OBSERVER_FILES} observer files at a time.`);
      return;
    }
    setFiles(picked);
  }

  async function runCompare() {
    if (files.length === 0) return;
    const current = ++generation.current;
    setPending(true);
    setError("");
    setStatus("");
    setComparison(null);
    setObserverNames([]);

    try {
      const entries: ObserverCheckpointEntry[] = [];
      const seenNames = new Map<string, number>();
      const uniqueObserverName = (base: string) => {
        const count = seenNames.get(base) ?? 0;
        seenNames.set(base, count + 1);
        return count === 0 ? base : `${base} (${count + 1})`;
      };

      const loadedObservers: string[] = [];

      if (includeLocal) {
        try {
          const store = await openHistoryCheckpointStore();
          try {
            const localItems = await store.list();
            if (localItems.length > 0) {
              const localName = uniqueObserverName("This device");
              loadedObservers.push(`${localName} (${localItems.length})`);
              for (const item of localItems) {
                entries.push({
                  observer: localName,
                  label: item.label,
                  domain: item.domain,
                  genesisHash: item.genesisHash,
                  number: item.number,
                  hash: item.hash,
                  keyId: item.keyId,
                  issuedAt: item.issuedAt,
                  source: "local-device",
                });
              }
            }
          } finally {
            store.close();
          }
        } catch {
          // Local IndexedDB may be unavailable; continue cleanly with the chosen observer files.
        }
      }

      const maxLimit = Math.max(CHECKPOINT_BUNDLE_MAX_BYTES, CHECKPOINT_FILE_BYTES);
      for (const [idx, file] of files.entries()) {
        if (file.size > maxLimit) {
          throw new Error(`"${file.name}" is larger than the supported checkpoint or backup size.`);
        }
        const text = await file.text();
        if (current !== generation.current) return;

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          throw new Error(`"${file.name}" is not readable JSON.`);
        }

        const obsName = uniqueObserverName(observerLabelFromFilename(file.name, idx));
        const format = parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)
          ? (parsedJson as Record<string, unknown>).format
          : null;

        if (format === "PHOTONIC-LEDGER-CHECKPOINT/1") {
          const verified = await verifyCheckpointFile(text);
          if (!verified.ok) {
            throw new Error(`"${file.name}" failed checkpoint verification: ${verified.reason}`);
          }
          const s = verified.checkpoint.statement;
          entries.push({
            observer: obsName,
            label: `Block #${s.number}`,
            domain: s.domain,
            genesisHash: s.genesisHash,
            number: s.number,
            hash: s.hash,
            keyId: s.keyId,
            issuedAt: s.issuedAt,
            source: "checkpoint-file",
          });
          loadedObservers.push(`${obsName} (1)`);
        } else if (format === "wls-local-checkpoints/1") {
          const list = parseCheckpointBundle(text);
          for (const item of list) {
            entries.push({
              observer: obsName,
              label: item.label,
              domain: item.domain,
              genesisHash: item.genesisHash,
              number: item.number,
              hash: item.hash,
              keyId: item.keyId,
              issuedAt: item.issuedAt,
              source: "backup-bundle",
            });
          }
          loadedObservers.push(`${obsName} (${list.length})`);
        } else {
          throw new Error(
            `"${file.name}" is neither a signed .wlscheckpoint file nor an exported checkpoint backup (.json).`,
          );
        }
      }

      if (current !== generation.current) return;
      const result = compareObserverCheckpoints(entries);
      setObserverNames(loadedObservers);
      setComparison(result);
    } catch (err) {
      if (current === generation.current) {
        setError(err instanceof Error ? err.message : "Could not compare these observer files.");
      }
    } finally {
      if (current === generation.current) setPending(false);
    }
  }

  function downloadSplitReport() {
    if (!comparison || comparison.overall !== "split-view") return;
    try {
      const json = buildSplitViewReport(comparison);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadJsonFile(`wls-split-view-report-${stamp}.json`, json);
      setStatus(`Downloaded offline split-view report (${comparison.conflicts.length} conflicting height(s)).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a split-view report.");
    }
  }

  return (
    <section
      className="mt-5 border border-card-border bg-card p-4 sm:p-5"
      aria-label="Multi-observer split-view check"
      data-testid="section-split-view-check"
    >
      <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
        09 / Multi-observer split-view check · Compare independent observers
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Compare checkpoints from two or more people or devices offline to check whether everyone saw the exact same
        ledger history — or catch a <strong>split-view attack</strong> where different observers were shown different
        block hashes at the same height. Accepts exported checkpoint backup files (<strong>.json</strong>) and signed{" "}
        <strong>.wlscheckpoint</strong> files. Nothing is uploaded.
      </p>

      <div className="mt-3 space-y-2">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".json,.wlscheckpoint,application/json"
          data-testid="input-split-view-files"
          className="sr-only"
          onChange={e => onPickFiles(e.target.files)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="button-pick-split-view-files"
            onClick={() => inputRef.current?.click()}
            className="min-h-11 border border-input bg-card px-4 text-sm font-medium"
          >
            {files.length > 0 ? `Choose observer files (${files.length} selected)` : "Choose observer files (.json / .wlscheckpoint)"}
          </button>
          <button
            type="button"
            data-testid="button-run-split-view"
            disabled={files.length === 0 || pending}
            onClick={() => void runCompare()}
            className="min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40"
          >
            {pending ? "Comparing…" : "Compare observers"}
          </button>
          {files.length > 0 && (
            <button
              type="button"
              data-testid="button-clear-split-view"
              onClick={() => {
                resetResults();
                setFiles([]);
                if (inputRef.current) inputRef.current.value = "";
              }}
              className="min-h-11 border border-input bg-card px-4 text-sm font-medium"
            >
              Clear
            </button>
          )}
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={includeLocal}
            onChange={e => { resetResults(); setIncludeLocal(e.target.checked); }}
            data-testid="checkbox-split-view-include-local"
            className="h-4 w-4"
          />
          Also include checkpoints saved on this device
        </label>

        {files.length > 0 && (
          <ul className="border border-border bg-background/40 p-2 text-xs font-mono space-y-0.5" data-testid="list-split-view-files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="break-all">
                {i + 1}. {f.name} ({Math.max(1, Math.round(f.size / 1024))} KiB)
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && (
        <p role="alert" data-testid="error-split-view" className="mt-3 border-l-4 border-destructive bg-destructive/10 p-3 text-sm">
          {error}
        </p>
      )}

      {status && (
        <p role="status" data-testid="status-split-view" className="mt-3 border-l-4 border-primary bg-primary/5 p-2 text-xs">
          {status}
        </p>
      )}

      {comparison && (
        <div
          role={comparison.overall === "split-view" ? "alert" : "status"}
          data-testid="result-split-view"
          data-overall={comparison.overall}
          className={`mt-3 space-y-3 border-l-4 p-3 text-sm ${
            comparison.overall === "split-view"
              ? "border-destructive bg-destructive/10"
              : comparison.overall === "insufficient"
                ? "border-accent bg-accent/10"
                : "border-primary bg-primary/5"
          }`}
        >
          {comparison.overall === "split-view" && (
            <>
              <p>
                <strong>Split-view detected across {comparison.observerCount} observer(s):</strong>{" "}
                different observers recorded conflicting hashes at {comparison.conflicts.length} block height(s).
              </p>
              <div className="space-y-2" data-testid="list-split-view-conflicts">
                {comparison.conflicts.map(conflict => (
                  <div key={conflict.blockNumber} className="border border-destructive/40 bg-background/70 p-2.5 text-xs space-y-1.5">
                    <p className="font-medium text-foreground">Conflict at Block #{conflict.blockNumber}</p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {conflict.branches.map((branch, bi) => (
                        <div key={branch.hash} className="border border-destructive/30 bg-card p-2 space-y-1">
                          <p className="font-mono text-[11px] font-medium break-all">
                            Branch {bi + 1}: {shortHash(branch.hash)}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground break-all">{branch.hash}</p>
                          <ul className="text-[11px] text-muted-foreground">
                            {branch.observers.map((o, oi) => (
                              <li key={`${o.observer}-${oi}`}>
                                Seen by <strong>{o.observer}</strong> ({o.label})
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                data-testid="button-download-split-view-report"
                onClick={downloadSplitReport}
                className="min-h-11 border border-destructive bg-card px-4 text-sm font-medium text-foreground"
              >
                Download split-view report (.json)
              </button>
            </>
          )}

          {comparison.overall === "consistent" && (
            <>
              <p>
                <strong>No split-view detected across {comparison.observerCount} observer(s)</strong>{" "}
                ({comparison.checkpointCount} checkpoint(s) checked; highest observed block:{" "}
                {comparison.highestBlock !== null ? `#${comparison.highestBlock}` : "none"}).
              </p>
              {comparison.agreements.length > 0 ? (
                <ul className="space-y-1 font-mono text-xs" data-testid="list-split-view-agreements">
                  {comparison.agreements.map(a => (
                    <li key={a.blockNumber} className="break-all">
                      Block #{a.blockNumber} · {shortHash(a.hash)} — agreed by {a.observerCount} observer(s):{" "}
                      {a.observers.join(", ")}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No two observers recorded the exact same block height yet. To verify that a higher block extends an
                  earlier observer&apos;s block, check the full <strong>.wlshistory</strong> file in section 06 above.
                </p>
              )}
            </>
          )}

          {comparison.overall === "insufficient" && (
            <p>
              <strong>Need at least 2 observers to check for split-view.</strong> Currently loaded{" "}
              {comparison.observerCount} observer(s) ({comparison.checkpointCount} checkpoint(s)). Choose another
              observer&apos;s backup or <strong>.wlscheckpoint</strong> file, or save a checkpoint on this device first.
            </p>
          )}

          {observerNames.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Observers compared: {observerNames.join(" · ")}
            </p>
          )}
        </div>
      )}

      <p className="mt-3 text-xs text-muted-foreground">
        Observer agreement only shows that the supplied files match at shared heights. It does not prove:{" "}
        {HISTORY_NOT_PROVEN.join("; ")}.
      </p>
    </section>
  );
}
