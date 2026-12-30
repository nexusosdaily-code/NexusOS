import { useEffect, useRef, useState } from "react";
import { exportWlsBuildBlockLink } from "@workspace/api-client-react";
import { BUILD_LINK_MAX_BYTES } from "@shared/wls-build-link";

export function ExportWlsBlockLink({ owner, receiptId }: { owner: string; receiptId: string }) {
  const request = useRef<AbortController | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => () => { const active = request.current; request.current = null; active?.abort(); }, []);

  async function download() {
    if (request.current) return;
    const active = new AbortController();
    request.current = active;
    setPending(true);
    setMessage("");
    const deadline = window.setTimeout(() => active.abort(), 15_000);
    try {
      const { link } = await exportWlsBuildBlockLink(receiptId, { consent:true },
        { headers:{"X-WLS-Build-Owner":owner}, signal:active.signal, cache:"no-store", referrerPolicy:"no-referrer" });
      if (request.current !== active || active.signal.aborted) return;
      if (typeof link !== "string" || !link.length || link.length > BUILD_LINK_MAX_BYTES) throw new Error("Invalid block link");
      const url = URL.createObjectURL(new Blob([link], { type:"application/json" }));
      const file = document.createElement("a");
      file.href = url;
      file.download = "wls-build-block-link.wlslink";
      file.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setMessage("Download requested. Open this file with the original private proof in WLS Verifier.");
    } catch {
      if (request.current === active) setMessage("Could not export the block link. Retry from this receipt.");
    } finally {
      window.clearTimeout(deadline);
      if (request.current === active) { request.current = null; setPending(false); }
    }
  }

  return <div className="space-y-2 border-t border-[#40585b] pt-3">
    <h4 className="font-semibold">Verify this exact build against its block</h4>
    <p>Share this optional link file only with people you want to connect your private WLS proof to this public block.
      It does not contain the program, attachments, or account details.</p>
    <button type="button" data-testid="button-export-block-link" disabled={pending} onClick={() => void download()}
      className="min-h-10 rounded border border-teal-700 px-3 text-teal-100 disabled:opacity-45">
      {pending ? "Preparing block link…" : "Download WLS block link"}
    </button>
    {message && <p role="status">{message}</p>}
  </div>;
}
