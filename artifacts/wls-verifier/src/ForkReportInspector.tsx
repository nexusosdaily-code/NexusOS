import { useRef, useState } from "react";
import { BlockLinkFilePicker } from "./BlockLinkFilePicker";
import {
  FORK_REPORT_FILE_BYTES, HISTORY_FILE_BYTES, HISTORY_NOT_PROVEN,
  checkHistory, crossCheckForkReport, parseForkReport,
  type ForkReportCrossCheckVerdict, type HistoryResult, type ParsedForkReport, type VerifiedBlockMeta,
} from "./history-check";

async function readLimited(file: File, limit: number, what: string) {
  if (file.size > limit) throw new Error(`The ${what} is larger than the supported size.`);
  return file.text();
}

function shortHash(hash: string) {
  return `${hash.slice(0, 12)}…${hash.slice(-8)}`;
}

function formatDeviceTime(ts: number) {
  return ts > 0 ? new Date(ts).toISOString() : "Genesis (0)";
}

function ReportedBlockCard({ title, meta, headNumber }: { title: string; meta: VerifiedBlockMeta; headNumber: number }) {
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

function CrossCheckCard({ verdict }: { verdict: ForkReportCrossCheckVerdict }) {
  const isAlert = verdict.status === "third-branch" || verdict.status === "unrelated" || verdict.status === "behind";
  return (
    <div
      role={isAlert ? "alert" : "status"}
      data-testid="result-fork-report-crosscheck"
      data-verdict={verdict.status}
      className={`mt-3 space-y-1 border-l-4 p-3 text-sm ${
        isAlert ? "border-destructive bg-destructive/10" : "border-primary bg-primary/5"
      }`}
    >
      {verdict.status === "matches-first" && (
        <p>
          <strong>Your history matches the First branch at block #{verdict.divergesAt}</strong>{" "}
          (<span className="font-mono text-xs">{shortHash(verdict.hash)}</span>). It disagrees with the Second branch.
        </p>
      )}
      {verdict.status === "matches-second" && (
        <p>
          <strong>Your history matches the Second branch at block #{verdict.divergesAt}</strong>{" "}
          (<span className="font-mono text-xs">{shortHash(verdict.hash)}</span>). It disagrees with the First branch.
        </p>
      )}
      {verdict.status === "matches-saved-checkpoint" && (
        <p>
          <strong>Your history matches the Saved Checkpoint side at block #{verdict.divergesAt}</strong>{" "}
          (<span className="font-mono text-xs">{shortHash(verdict.hash)}</span>). It disagrees with the reported history branch.
        </p>
      )}
      {verdict.status === "matches-reported-history" && (
        <p>
          <strong>Your history matches the Reported History side at block #{verdict.divergesAt}</strong>{" "}
          (<span className="font-mono text-xs">{shortHash(verdict.hash)}</span>). It disagrees with the saved checkpoint in the report.
        </p>
      )}
      {verdict.status === "third-branch" && (
        <p>
          <strong>Three-way split at block #{verdict.divergesAt}:</strong> your history has hash{" "}
          <span className="font-mono text-xs">{shortHash(verdict.actualHash)}</span>, which differs from{" "}
          <em>both</em> branches in this fork report.
        </p>
      )}
      {verdict.status === "behind" && (
        <p>
          <strong>Your history ends at block #{verdict.historyHeadNumber}, before block #{verdict.divergesAt}.</strong>{" "}
          It does not reach the reported divergence height yet.
        </p>
      )}
      {verdict.status === "unrelated" && (
        <p>
          <strong>Unrelated ledger:</strong> your history does not share the same domain and genesis as this fork report.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Matching a branch confirms which hash your copy contains. It does not make that branch authoritative or final.
      </p>
    </div>
  );
}

/**
 * Stage 4 Phase 4: Offline Fork Report Inspector & Cross-Check.
 * Lets anyone inspect a shared PHOTONIC-LEDGER-FORK-REPORT/1 file and optionally
 * cross-check it against their own `.wlshistory` file, completely offline.
 */
export function ForkReportInspector() {
  const [reportFile, setReportFile] = useState<File | null>(null);
  const [historyFile, setHistoryFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [parsed, setParsed] = useState<ParsedForkReport | null>(null);
  const [historyResult, setHistoryResult] = useState<HistoryResult | null>(null);
  const [crossCheck, setCrossCheck] = useState<ForkReportCrossCheckVerdict | null>(null);
  const generation = useRef(0);

  const reset = () => {
    generation.current++;
    setPending(false);
    setError("");
    setParsed(null);
    setHistoryResult(null);
    setCrossCheck(null);
  };

  async function inspect() {
    if (!reportFile) return;
    const current = ++generation.current;
    setPending(true);
    setError("");
    setParsed(null);
    setHistoryResult(null);
    setCrossCheck(null);
    try {
      const reportText = await readLimited(reportFile, FORK_REPORT_FILE_BYTES, "fork report");
      const res = parseForkReport(reportText);
      if (current !== generation.current) return;
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setParsed(res.report);
      if (historyFile) {
        const historyText = await readLimited(historyFile, HISTORY_FILE_BYTES, "history file");
        const checked = await checkHistory(historyText, null);
        if (current !== generation.current) return;
        setHistoryResult(checked);
        if (checked.ok) {
          setCrossCheck(crossCheckForkReport(res.report, checked));
        }
      }
    } catch (err) {
      if (current === generation.current) {
        setError(err instanceof Error ? err.message : "This fork report could not be inspected.");
      }
    } finally {
      if (current === generation.current) setPending(false);
    }
  }

  return (
    <section className="mt-5 border border-card-border bg-card p-4 sm:p-5" aria-label="Inspect fork report" data-testid="section-fork-report-inspector">
      <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
        07 / Inspect fork report · Offline evidence &amp; cross-check
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Received a <strong>PHOTONIC-LEDGER-FORK-REPORT/1</strong> JSON file from someone else? Load it here to inspect
        the reported diverging block hashes offline (reports contain hashes and metadata only, never raw block payloads).
        Optionally add your own <strong>.wlshistory</strong> file to check which branch matches your copy.
      </p>

      <BlockLinkFilePicker
        label="Fork report file (.json)"
        testId="input-fork-report"
        file={reportFile}
        onChoose={f => { reset(); setReportFile(f); }}
      />
      <BlockLinkFilePicker
        label="Optional: your own history file (.wlshistory) to cross-check"
        testId="input-fork-report-history"
        file={historyFile}
        onChoose={f => { reset(); setHistoryFile(f); }}
      />

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="button-inspect-fork-report"
          disabled={!reportFile || pending}
          onClick={() => void inspect()}
          className="min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40"
        >
          {pending ? "Inspecting…" : historyFile ? "Inspect & cross-check" : "Inspect fork report"}
        </button>
        {(reportFile || historyFile) && (
          <button
            type="button"
            data-testid="button-clear-fork-report"
            onClick={() => { reset(); setReportFile(null); setHistoryFile(null); }}
            className="min-h-11 border border-input bg-card px-4 text-sm font-medium"
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <p role="alert" data-testid="error-fork-report" className="mt-3 border-l-4 border-destructive bg-destructive/10 p-3 text-sm">
          <strong>Invalid fork report:</strong> {error}
        </p>
      )}

      {parsed && (
        <div role="status" data-testid="result-fork-report" data-kind={parsed.kind} className="mt-3 space-y-3 border-l-4 border-destructive bg-destructive/10 p-3 text-sm">
          <p>
            <strong>Valid offline fork report at block #{parsed.divergesAt}</strong>{" "}
            ({parsed.kind === "two-histories" ? "two-history comparison" : "saved-checkpoint mismatch"}).
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all font-mono text-xs">
            <dt className="text-muted-foreground">Ledger</dt><dd>{parsed.domain}</dd>
            <dt className="text-muted-foreground">Genesis</dt><dd>{shortHash(parsed.genesisHash)}</dd>
            {parsed.kind === "two-histories" && (
              <>
                <dt className="text-muted-foreground">Shared</dt>
                <dd>through block #{parsed.sharedThrough} · {shortHash(parsed.sharedHash)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">Generated</dt><dd>{parsed.generatedAt} (unproven device clock)</dd>
          </dl>

          {parsed.kind === "two-histories" ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="inspect-two-histories-diff">
              <ReportedBlockCard
                title={`First branch — Block #${parsed.divergesAt}`}
                meta={parsed.first.divergingBlock}
                headNumber={parsed.first.head.number}
              />
              <ReportedBlockCard
                title={`Second branch — Block #${parsed.divergesAt}`}
                meta={parsed.second.divergingBlock}
                headNumber={parsed.second.head.number}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="inspect-checkpoint-diff">
              <div className="border border-destructive/40 bg-background/70 p-2.5 text-xs space-y-1">
                <p className="font-medium text-foreground">Saved checkpoint ({parsed.savedCheckpoint.label})</p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 break-all font-mono text-[11px]">
                  <dt className="text-muted-foreground">Block</dt><dd>#{parsed.savedCheckpoint.number}</dd>
                  <dt className="text-muted-foreground">Hash</dt><dd>{parsed.savedCheckpoint.hash}</dd>
                  {parsed.savedCheckpoint.savedAt && <><dt className="text-muted-foreground">Saved</dt><dd>{parsed.savedCheckpoint.savedAt}</dd></>}
                  {parsed.savedCheckpoint.keyId && <><dt className="text-muted-foreground">Key</dt><dd>{shortHash(parsed.savedCheckpoint.keyId)}</dd></>}
                </dl>
              </div>
              <ReportedBlockCard
                title={`Reported history — Block #${parsed.divergesAt}`}
                meta={parsed.history.divergingBlock}
                headNumber={parsed.history.head.number}
              />
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            <strong>Self-check only:</strong> a fork report is not signed by a trusted authority; it shows the exact
            diverging hashes someone reported so you can cross-check them against your own <strong>.wlshistory</strong> file.
          </p>
        </div>
      )}

      {historyResult && !historyResult.ok && (
        <p role="alert" data-testid="error-fork-report-history" className="mt-3 border-l-4 border-destructive bg-destructive/10 p-3 text-sm">
          <strong>Your history file failed verification:</strong> {historyResult.reason}
        </p>
      )}

      {crossCheck && <CrossCheckCard verdict={crossCheck} />}

      <p className="mt-3 text-xs text-muted-foreground">
        Does not prove: {HISTORY_NOT_PROVEN.join("; ")}.
      </p>
    </section>
  );
}
