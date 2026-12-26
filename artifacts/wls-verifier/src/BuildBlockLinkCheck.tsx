import { useEffect, useRef, useState } from "react";
import { BlockLinkFilePicker } from "./BlockLinkFilePicker";
import { verifyLocalBlockLink, type ProofView } from "./verifier-client";
import { requireExplorerMatch, type ExplorerProofTarget } from "../../../shared/wls-verifier-handoff";

export function BuildBlockLinkCheck({ view, target }: { view: ProofView | null; target?: Extract<ExplorerProofTarget, {kind:"build"}> }) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [match, setMatch] = useState<Awaited<ReturnType<typeof verifyLocalBlockLink>> | null>(null);
  const [matchedView, setMatchedView] = useState<ProofView | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setMatch(null); setMatchedView(null); setError(""); setPending(false);
  }, [view, target]);
  useEffect(() => () => { generation.current++; }, []);

  async function check() {
    if (!view?.buildLinkClaim || !file) return;
    const current = ++generation.current;
    setPending(true);
    setError("");
    setMatch(null);
    try {
      const result = await verifyLocalBlockLink(view, file);
      if (target) requireExplorerMatch(target, { kind:"build", ...result });
      if (current === generation.current) { setMatch(result); setMatchedView(view); }
    } catch (reason) {
      if (current === generation.current) setError(reason instanceof Error ? reason.message : "The block link could not be checked.");
    } finally { if (current === generation.current) setPending(false); }
  }

  return <section className="mt-5 border border-card-border bg-card p-4 sm:p-5" aria-label="Check NexusOS block link">
    <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">04 / Check NexusOS build block link</h2>
    {!view?.buildLinkClaim && <>
      <p data-testid="text-block-link-help" className="mt-2 text-sm text-muted-foreground">
        {view ? "This proof does not contain a build link. Bundled samples and older proofs cannot match a NexusOS build block."
          : "First, verify the private WLS build proof."}
        {" "}In <strong>Evidence</strong>, choose the original private WLS proof for the same build as your block-link file and tap <strong>Verify proof</strong>.
        {" "}You can select the block-link file below now; checking it stays disabled until a supported build proof verifies.
      </p>
      <a href="#wls-proof-evidence" data-testid="link-block-link-evidence" onClick={event => {
        if (!target) return;
        event.preventDefault();
        document.getElementById("wls-proof-evidence")?.focus();
      }}
        className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary underline">Go to Evidence</a>
    </>}
      <p className="mt-2 text-sm text-muted-foreground">
        Choose the <strong>wls-build-block-link</strong> file from the same build receipt in Explorer.
        This check is optional, works offline, and does not upload the file. Use the saved file here, not the live Explorer page.
        After a reload, reselect both saved files; private proofs and block-link files are not stored by this app.
      </p>
      <BlockLinkFilePicker label="Choose a WLS block-link file" testId="input-block-link" file={file} onChoose={chosen => {
        generation.current++;
        setFile(chosen); setError(""); setMatch(null); setPending(false);
      }} />
      <button type="button" data-testid="button-check-block-link" disabled={!view?.buildLinkClaim || !file || pending} onClick={() => void check()}
        className="mt-3 min-h-11 border border-primary bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">
        {pending ? "Checking block link…" : "Check block link"}
      </button>
      {error && <p role="alert" data-testid="error-block-link" className="mt-3 border-l-4 border-destructive p-3 text-sm">{error}</p>}
      {match && matchedView === view && <div role="status" data-testid="result-block-link" className="mt-3 space-y-2 border-l-4 border-primary p-3 text-sm">
        <p><strong>{target ? "Matches selected Explorer block" : "Commitment matches"}</strong> · Block #{match.number}</p>
        <dl className="break-all font-mono text-xs">
          <dt>Block hash</dt><dd>{match.hash}</dd>
          <dt>WLS proof commitment</dt><dd>{match.commitment}</dd>
        </dl>
        <p>Block link confirmed against the verified WLS proof.</p>
      </div>}
  </section>;
}
