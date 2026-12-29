import { useEffect, useRef, useState } from "react";
import { exportPortableWlsBuild, exportPortableWlsFile } from "@workspace/api-client-react";
import { Link } from "wouter";
import { buildReceiptUrl, type BuildReceipt } from "@shared/wls-build-contract";
import { PORTABLE_PROGRAM_BYTES } from "@shared/wls-portable-proof";

type ProofExport =
  | {kind: "build"; receipt: BuildReceipt | null; owner: string; program: string}
  | {kind: "file"; blockId: string};

export function ExportWlsProof(props: ProofExport) {
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<"idle" | "requested" | "failed">("idle");
  const current = useRef<AbortController | null>(null);
  const waitingForReceipt = props.kind === "build" && !props.receipt;
  const tooLarge = props.kind === "build" && new TextEncoder().encode(props.program).length > PORTABLE_PROGRAM_BYTES;
  useEffect(() => () => {
    const request = current.current;
    current.current = null;
    request?.abort();
  }, []);
  async function download() {
    const recordId = props.kind === "build" ? props.receipt?.id : props.blockId;
    if (!recordId || current.current || tooLarge || (props.kind === "build" && !consent)) return;
    const controller = new AbortController();
    current.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    setPending(true);
    setStatus("idle");
    try {
      const {proof} = props.kind === "build"
        ? await exportPortableWlsBuild(recordId, {program: props.program, consent: true},
          {headers: {"X-WLS-Build-Owner": props.owner}, signal: controller.signal, cache: "no-store"})
        : await exportPortableWlsFile(recordId, {signal: controller.signal, cache: "no-store"});
      if (current.current !== controller || controller.signal.aborted) return;
      if (typeof proof !== "string" || !proof.length) throw new Error("Missing proof");
      const url = URL.createObjectURL(new Blob([proof], {type: "application/json"}));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${props.kind === "build" ? "wls-private-build" : "wls-file-acknowledgement"}.wlsproof`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setConsent(false);
      setStatus("requested");
    } catch {
      if (current.current === controller) setStatus("failed");
    } finally {
      window.clearTimeout(timer);
      if (current.current === controller) {current.current = null; setPending(false);}
    }
  }
  return <div className={props.kind === "build" ? "space-y-2 rounded-md border border-cyan-800 bg-cyan-950/40 p-3 text-xs leading-5" : "space-y-2 text-xs leading-5"}>
    {props.kind === "build" && <p className="font-semibold text-cyan-100">Verify this build on another device · Preview</p>}
    {tooLarge ? <p role="status">This compiled program exceeds the 256 KiB portable proof limit. Launch and optional public inclusion have separate budgets; a saved receipt does not guarantee that its program fits the portable replay budget. No private proof can be exported for this program.</p>
    : waitingForReceipt ? <p>Use <strong>Launch build</strong> first. The proof download unlocks when the server records your receipt. <strong>Run All</strong> alone does not record one.</p>
    : props.kind === "build" ? <label className="flex min-h-10 items-center gap-2">
      <input type="checkbox" checked={consent} disabled={pending} onChange={e => setConsent(e.target.checked)} />
      I agree to export the exact compiled program. It can reveal private code or literals. It does not include attachments or publish the build.
    </label> : <p>Exports only the blinded acknowledgement and public checkpoint. No file or participant details.</p>}
    <button type="button" className="min-h-10 rounded border border-cyan-700 px-3 text-cyan-100 disabled:opacity-50"
      disabled={pending || tooLarge || (props.kind === "build" && (waitingForReceipt || !consent))} onClick={() => void download()}>
      {pending ? "Preparing Preview proof…" : props.kind === "build" ? "Download private WLS proof" : "Download public acknowledgement proof"}
    </button>
    {props.kind === "build" && <p>Saves <code>wls-private-build.wlsproof</code> for WLS Verifier. Exporting does not create a public block.</p>}
    {status === "requested" && <p role="status">Download requested. Open the saved package in WLS Verifier.</p>}
    {status === "requested" && props.kind === "build" && <a href="/wls-verifier/" target="_blank" rel="noopener noreferrer"
      className="inline-flex min-h-10 items-center rounded border border-cyan-700 px-3 text-cyan-100">
      Open WLS Verifier
    </a>}
    {status === "requested" && props.kind === "build" && props.receipt && (
      <div className="space-y-1 border-t border-cyan-800 pt-2">
        <p className="font-semibold text-cyan-100">Optional next step: record the same build in NexusOS</p>
        <p>Explorer opens this exact receipt. You can keep it private or approve a public block that records a blinded commitment.</p>
        <Link href={buildReceiptUrl(props.receipt.id)}
          className="inline-flex min-h-10 items-center rounded border border-cyan-700 px-3 font-semibold text-cyan-100">
          Continue to Explorer
        </Link>
      </div>
    )}
    {status === "failed" && <p role="status">No proof was exported. This Preview pilot requires a configured signing key and a record created after the pilot began.</p>}
  </div>;
}
