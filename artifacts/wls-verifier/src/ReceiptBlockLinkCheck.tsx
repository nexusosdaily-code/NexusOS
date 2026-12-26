import { useEffect, useRef, useState } from "react";
import { BlockLinkFilePicker } from "./BlockLinkFilePicker";
import { verifyLocalReceiptLink, type ProofView } from "./verifier-client";
import { CHAIN_RECEIPT_LABEL } from "../../../shared/wls-chain-receipt";

/** Step 04 for external funding and verified Lightning receipt proofs. Offline, no uploads. */
export function ReceiptBlockLinkCheck({ view }: { view: ProofView | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [match, setMatch] = useState<Awaited<ReturnType<typeof verifyLocalReceiptLink>> | null>(null);
  const [matchedView, setMatchedView] = useState<ProofView | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setMatch(null); setMatchedView(null); setError(""); setPending(false);
  }, [view]);
  useEffect(() => () => { generation.current++; }, []);

  async function check() {
    if (!view?.receiptClaim || !file) return;
    const current = ++generation.current;
    setPending(true); setError(""); setMatch(null);
    try {
      const result = await verifyLocalReceiptLink(view, file);
      if (current === generation.current) { setMatch(result); setMatchedView(view); }
    } catch (reason) {
      if (current === generation.current) setError(reason instanceof Error ? reason.message : "The block link could not be checked.");
    } finally { if (current === generation.current) setPending(false); }
  }
  const record = match?.record as Record<string, unknown> | undefined;

  return <section className="mt-5 border border-card-border bg-card p-4 sm:p-5" aria-label="Check NexusOS receipt block link" data-testid="section-receipt-block-link">
    <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">04 / Check NexusOS receipt block link</h2>
    <p className="mt-2 text-sm text-muted-foreground">
      Choose the <strong>wls-receipt-block-link</strong> file from the same receipt. The check recomputes the block hash and
      confirms the block commits to the signed receipt. It works offline and uploads nothing.
    </p>
    <BlockLinkFilePicker label="Choose a WLS receipt block-link file" testId="input-receipt-block-link" file={file} onChoose={chosen => {
      generation.current++;
      setFile(chosen); setError(""); setMatch(null); setPending(false);
    }} />
    <button type="button" data-testid="button-check-receipt-block-link" disabled={!view?.receiptClaim || !file || pending} onClick={() => void check()}
      className="mt-3 min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">
      {pending ? "Checking block link…" : "Check block link"}
    </button>
    {error && <p role="alert" data-testid="error-receipt-block-link" className="mt-3 border-l-4 border-destructive p-3 text-sm">{error}</p>}
    {match && matchedView === view && <div role="status" data-testid="result-receipt-block-link" className="mt-3 space-y-2 border-l-4 border-primary p-3 text-sm">
      <p><strong>Match</strong> · Explorer block #{match.number}</p>
      <dl className="break-all font-mono text-xs">
        <dt>Receipt type</dt><dd>{CHAIN_RECEIPT_LABEL[match.kind]}</dd>
        <dt>Wallet address</dt><dd>{String(record?.address ?? "")}</dd>
        <dt>Amount</dt><dd>{String(record?.amountSats ?? "")} sats · fee {String(record?.feeSats ?? "0")} sats</dd>
        <dt>Block hash</dt><dd>{match.hash}</dd>
        <dt>Record commitment</dt><dd>{match.commitment}</dd>
      </dl>
      <p>{match.linkage === "opened"
        ? "The block-link opening recomputes this block’s commitment from the signed receipt."
        : "This block commits to private provider evidence that is not published. The signed receipt names this exact commitment, so the link is the issuer’s signed assertion, not an independent opening."}
        {" "}Compare the block number and hash with the record in Explorer. This is not proof of custody, settlement finality or consensus.</p>
    </div>}
  </section>;
}
