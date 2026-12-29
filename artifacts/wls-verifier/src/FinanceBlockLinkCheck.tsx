import { useEffect, useRef, useState } from "react";
import { BlockLinkFilePicker } from "./BlockLinkFilePicker";
import { verifyLocalFinanceLink, type ProofView } from "./verifier-client";

/** Step 04 for financial proofs: same shape as the build block-link check. */
export function FinanceBlockLinkCheck({ view }: { view: ProofView | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [match, setMatch] = useState<Awaited<ReturnType<typeof verifyLocalFinanceLink>> | null>(null);
  const [matchedView, setMatchedView] = useState<ProofView | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setMatch(null); setMatchedView(null); setError(""); setPending(false);
  }, [view]);
  useEffect(() => () => { generation.current++; }, []);

  async function check() {
    if (!view?.financeClaim || !file) return;
    const current = ++generation.current;
    setPending(true); setError(""); setMatch(null);
    try {
      const result = await verifyLocalFinanceLink(view, file);
      if (current === generation.current) { setMatch(result); setMatchedView(view); }
    } catch (reason) {
      if (current === generation.current) setError(reason instanceof Error ? reason.message : "The block link could not be checked.");
    } finally { if (current === generation.current) setPending(false); }
  }

  return <section className="mt-5 border border-card-border bg-card p-4 sm:p-5" aria-label="Check NexusOS financial block link" data-testid="section-finance-block-link">
    <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">04 / Check NexusOS financial block link</h2>
    <p className="mt-2 text-sm text-muted-foreground">
      Choose the <strong>wls-finance-block-link</strong> file from the same receipt. The check recomputes the block hash,
      the commitment sealed when the transaction posted, and the financial arithmetic. It works offline and uploads nothing.
    </p>
    <BlockLinkFilePicker label="Choose a WLS financial block-link file" testId="input-finance-block-link" file={file} onChoose={chosen => {
      generation.current++;
      setFile(chosen); setError(""); setMatch(null); setPending(false);
    }} />
    <button type="button" data-testid="button-check-finance-block-link" disabled={!view?.financeClaim || !file || pending} onClick={() => void check()}
      className="mt-3 min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">
      {pending ? "Checking block link…" : "Check block link"}
    </button>
    {error && <p role="alert" data-testid="error-finance-block-link" className="mt-3 border-l-4 border-destructive p-3 text-sm">{error}</p>}
    {match && matchedView === view && <div role="status" data-testid="result-finance-block-link" className="mt-3 space-y-2 border-l-4 border-primary p-3 text-sm">
      <p><strong>Match</strong> · Explorer block #{match.number}</p>
      <dl className="break-all font-mono text-xs">
        <dt>Block hash</dt><dd>{match.hash}</dd>
        <dt>Record commitment</dt><dd>{match.commitment}</dd>
      </dl>
      <p>The signed financial proof matches this block. Compare the block number and hash with the record in Explorer.
        Authorisation is the service’s signed assertion, not an independent wallet signature or consensus.</p>
    </div>}
  </section>;
}
