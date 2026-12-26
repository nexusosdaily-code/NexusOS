import { useEffect, useRef, useState } from "react";
import { exportPortableWlsFile } from "@workspace/api-client-react";
import { PORTABLE_PROOF_BYTES } from "@shared/wls-portable-proof";
import { FILE_HANDOFF_SLOT, fileReferenceText, readVerifierTarget, verifierHandoffPath, type ExplorerProofTarget } from "@shared/wls-verifier-handoff";

const appearance = "inline-flex min-h-11 items-center justify-center rounded-lg border border-current px-3 text-xs font-semibold disabled:opacity-50";

export function OpenFileInWlsVerifier({ blockId, target }: { blockId: string; target: Extract<ExplorerProofTarget, {kind: "file"}> }) {
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => { const old = active.current; active.current = null; old?.abort(); }, []);

  async function open() {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    const timeout = window.setTimeout(() => request.abort(), 15_000);
    setError(""); setPending(true);
    try {
      const {proof} = await exportPortableWlsFile(blockId, {signal:request.signal, cache:"no-store",
        credentials:"omit", referrerPolicy:"no-referrer"});
      if (active.current !== request) return;
      if (request.signal.aborted) throw new Error("Proof request timed out");
      if (typeof proof !== "string" || !proof.length || proof.length > PORTABLE_PROOF_BYTES ||
          new TextEncoder().encode(proof).length > PORTABLE_PROOF_BYTES) throw new Error("Invalid proof response");
      const ticket = crypto.randomUUID();
      const path = verifierHandoffPath(target, ticket);
      if (!readVerifierTarget(new URL(path, location.origin).hash)) throw new Error("Invalid block reference");
      sessionStorage.setItem(FILE_HANDOFF_SLOT, JSON.stringify({ticket, proof, at:Date.now()}));
      try { location.assign(path); }
      catch (error) { sessionStorage.removeItem(FILE_HANDOFF_SLOT); throw error; }
    } catch {
      if (active.current === request) setError("Could not open the public proof. Retry online or download the acknowledgement proof from Explorer and open it manually.");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === request) { active.current = null; setPending(false); }
    }
  }

  return <div className="space-y-2">
    <button type="button" className={appearance} data-testid="open-file-wls-verifier" disabled={pending} onClick={() => void open()}>
      {pending ? "Opening public proof…" : "Open in WLS Verifier"}
    </button>
    <a className={`${appearance} ml-2`} download={`wls-block-${target.number}.wlsblock`}
      href={`data:text/plain;charset=utf-8,${encodeURIComponent(fileReferenceText(target))}`}>
      Save public block reference
    </a>
    {error && <p className="max-w-prose text-xs" role="alert">{error}</p>}
  </div>;
}

export function OpenBuildInWlsVerifier({ target, newTab = false }: { target: Extract<ExplorerProofTarget, {kind:"build"}>; newTab?: boolean }) {
  return <a href={verifierHandoffPath(target)} className={appearance} data-testid="open-build-wls-verifier"
    {...(newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
    Open in WLS Verifier
  </a>;
}
