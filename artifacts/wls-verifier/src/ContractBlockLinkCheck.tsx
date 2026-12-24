import { useEffect, useRef, useState } from "react";
import { BlockLinkFilePicker } from "./BlockLinkFilePicker";
import { checkLocalContractText, verifyLocalContractLink, type ProofView } from "./verifier-client";

/** Step 04 for contract signature proofs: block link and optional local text check. Offline, no uploads. */
export function ContractBlockLinkCheck({ view }: { view: ProofView | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [match, setMatch] = useState<Awaited<ReturnType<typeof verifyLocalContractLink>> | null>(null);
  const [matchedView, setMatchedView] = useState<ProofView | null>(null);
  const [text, setText] = useState("");
  // Text results are bound to the exact text and proof they were computed for,
  // with their own generation so an older comparison can never be published.
  const [textResult, setTextResult] = useState<{ hash: string; matches: boolean; text: string; view: ProofView } | null>(null);
  const [textError, setTextError] = useState("");
  const generation = useRef(0);
  const textGeneration = useRef(0);
  useEffect(() => {
    generation.current++; textGeneration.current++; setTextError("");
    setMatch(null); setMatchedView(null); setError(""); setPending(false); setTextResult(null);
  }, [view]);
  useEffect(() => () => { generation.current++; textGeneration.current++; }, []);
  const contract = view?.kind === "contract" ? view : null;

  async function check() {
    if (!contract || !file) return;
    const current = ++generation.current;
    setPending(true); setError(""); setMatch(null);
    try {
      const result = await verifyLocalContractLink(contract, file);
      if (current === generation.current) { setMatch(result); setMatchedView(contract); }
    } catch (reason) {
      if (current === generation.current) setError(reason instanceof Error ? reason.message : "The block link could not be checked.");
    } finally { if (current === generation.current) setPending(false); }
  }
  async function checkText() {
    if (!contract) return;
    const current = ++textGeneration.current;
    const snapshot = text;
    setTextResult(null); setTextError("");
    try {
      const result = await checkLocalContractText(contract, snapshot);
      if (current === textGeneration.current) setTextResult({ ...result, text: snapshot, view: contract });
    } catch (reason) {
      if (current === textGeneration.current) setTextError(reason instanceof Error ? reason.message : "The text could not be checked.");
    }
  }

  return <section className="mt-5 border border-card-border bg-card p-4 sm:p-5" aria-label="Check NexusOS contract signature block link" data-testid="section-contract-block-link">
    <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">04 / Check contract signature block link</h2>
    <p className="mt-2 text-sm text-muted-foreground">
      Choose the <strong>wls-contract-block-link</strong> file from the same signature. The check recomputes the block hash,
      confirms the block commits to the public record, and opens the private commitment to this exact signer key and
      signature. It works offline and uploads nothing.
    </p>
    <BlockLinkFilePicker label="Choose a WLS contract block-link file" testId="input-contract-block-link" file={file} onChoose={chosen => {
      generation.current++;
      setFile(chosen); setError(""); setMatch(null); setPending(false);
    }} />
    <button type="button" data-testid="button-check-contract-block-link" disabled={!contract || !file || pending} onClick={() => void check()}
      className="mt-3 min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">
      {pending ? "Checking block link…" : "Check block link"}
    </button>
    {error && <p role="alert" data-testid="error-contract-block-link" className="mt-3 border-l-4 border-destructive p-3 text-sm">{error}</p>}
    {match && matchedView === view && contract && <div role="status" data-testid="result-contract-block-link" className="mt-3 space-y-2 border-l-4 border-primary p-3 text-sm">
      <p><strong>Match</strong> · Explorer block #{match.number}</p>
      <dl className="break-all font-mono text-xs">
        <dt>Signer key fingerprint</dt><dd>{contract.contractSigned.signerKeyId}</dd>
        <dt>Content SHA-256</dt><dd>{contract.contractRecord.contentHash}</dd>
        <dt>Block hash</dt><dd>{match.hash}</dd>
        <dt>Record commitment</dt><dd>{match.commitment}</dd>
      </dl>
      <p>The block-link opening recomputes this block’s private commitment from the signer key and ML-DSA-65 signature in
        the proof. Compare the block number and hash with the record in Explorer. This is integrity and identity evidence
        for an operator-held key, not legal enforceability or independent consensus.</p>
    </div>}

    <details className="mt-4">
      <summary className="cursor-pointer text-sm">Optional: confirm your contract text matches (stays in this browser)</summary>
      <p className="mt-2 text-xs text-muted-foreground">Paste the exact text that was signed. Any change, including spaces or a final line break, gives a different fingerprint.</p>
      <textarea className="mt-2 block h-28 w-full border border-card-border bg-background p-2 font-mono text-xs" value={text}
        data-testid="input-contract-text" onChange={event => { textGeneration.current++; setText(event.target.value); setTextResult(null); setTextError(""); }} />
      <button type="button" data-testid="button-check-contract-text" disabled={!contract || !text} onClick={() => void checkText()}
        className="mt-2 min-h-11 border border-card-border px-4 text-sm disabled:opacity-40">Compare text fingerprint</button>
      {textError && <p role="alert" data-testid="error-contract-text" className="mt-2 border-l-4 border-destructive p-2 text-sm">{textError}</p>}
      {textResult && textResult.text === text && textResult.view === view && <p role="status" data-testid="result-contract-text" className={`mt-2 border-l-4 p-2 text-sm ${textResult.matches ? "border-primary" : "border-destructive"}`}>
        {textResult.matches ? "Match: this text has the signed SHA-256 fingerprint." : `No match. This text’s SHA-256 is ${textResult.hash}.`}
      </p>}
    </details>
  </section>;
}
