import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { BuildActionError, includeReviewedBuild, readBuildReceipts, type OwnedBuildReceipt } from "@/lib/build-receipt-api";
import { explorerUrl } from "@/lib/explorer-read";
import { buildReceiptUrl } from "@shared/wls-build-contract";
import { ExportWlsBlockLink } from "./export-wls-block-link";
import { BuildReceiptVerification } from "./build-receipt-verification";
import { plainCheckReason, plainPrompt, type BuildProofCheck } from "@shared/coordinator-proof-integrity";

/** The proof agent's pre-check. It never signs or downloads; the download stays the owner's action. */
function ProofCheckStatus({ check }: { check: BuildProofCheck }) {
  const label = check.status === "awaiting_person" ? "Proof pre-checked — ready for you to download" :
    check.status === "finished" ? "Proof pre-checked and downloaded" :
    check.status === "failed" ? "Proof pre-check did not pass" :
    check.status === "cancelled" ? "Proof pre-check cancelled" : "Proof pre-check queued";
  const detail = check.status === "failed" ? plainCheckReason(check.errorCode) :
    check.status === "awaiting_person" ? plainPrompt(check.prompt) : null;
  return <div data-testid="proof-check-status" role="status" className={`rounded border p-2 ${check.status === "failed" ?
      "border-rose-800 text-rose-100" : check.status === "awaiting_person" ? "border-teal-700 text-teal-100" : "border-[#40585b]"}`}>
    <p className="font-semibold">{label}{check.durationMs !== null ? ` · ${check.durationMs} ms` : ""}</p>
    {detail && <p>{detail}</p>}
    {check.status === "failed" && <p>No receipt or block was changed.</p>}
  </div>;
}

export function ExplorerBuildReceipts({ owner, id }: { owner: string; id: string | null }) {
  const client = useQueryClient();
  const key = ["explorer", "owned-builds", owner] as const;
  const query = useQuery({ queryKey: [...key, id], queryFn: ({ signal }) => readBuildReceipts(owner, id, signal),
    retry: false, refetchOnMount: "always", refetchOnWindowFocus: "always" });
  useEffect(() => {
    const refresh = () => { void client.invalidateQueries({ queryKey: ["explorer", "owned-builds", owner, id], exact: true }); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [client, owner, id]);
  useEffect(() => () => {
    void client.cancelQueries({ queryKey: key });
    client.removeQueries({ queryKey: key });
  }, [client, owner]);

  return <section aria-label="Build launch receipts" className="space-y-3 rounded-xl border border-[#334b4e] bg-[#192a2d] p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold text-[#e3ece8]">Build launch receipts</h2>
      {id !== null && <Link href="/nexus-explorer?view=mine" className="text-xs text-cyan-200 underline">All my receipts</Link>}
    </div>
    <p className="text-xs leading-5 text-[#a8b7b5]">The server runs the reviewed program without host capabilities. Only its owner can read this receipt. An optional public block verifies record linkage, not independent consensus or Bitcoin settlement.</p>
    {query.isFetching ? <p role="status" className="text-xs text-amber-200">Checking fresh build receipt evidence…</p>
      : query.isError ? <div role="alert" className="space-y-2 text-xs text-rose-200">
          <p>{query.error instanceof BuildActionError && query.error.status === 404 ? "No matching build receipt for this account." :
            query.error instanceof BuildActionError && query.error.status === 409 ? "Account changed. Refresh your sign-in." :
              "Build receipt evidence is unavailable. Earlier results are hidden."}</p>
          <button type="button" className="min-h-10 underline" onClick={() => void query.refetch()}>Retry build receipt read</button>
        </div>
      : <>
          {query.data && <p className="text-xs text-[#a8b7b5]">Observed {new Date(query.data.observedAt).toLocaleString()}</p>}
          {query.data?.receipts.length === 0 && <p className="text-xs text-[#a8b7b5]">No recent build launch receipts for this account.</p>}
          {query.data?.receipts.map(receipt => <BuildReceiptCard key={receipt.id} owner={owner} receipt={receipt}
            exact={id === receipt.id} refresh={() => {
              void client.invalidateQueries({ queryKey: key });
              void client.invalidateQueries({ queryKey: ["explorer", "overview"] });
              void client.invalidateQueries({ queryKey: ["explorer", "blocks"] });
            }} />)}
        </>}
  </section>;
}

function BuildReceiptCard({ owner, receipt, exact, refresh }: { owner: string; receipt: OwnedBuildReceipt; exact: boolean; refresh: () => void }) {
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => { const controller = current.current; current.current = null; controller?.abort(); }, []);
  async function include() {
    if (!consent || current.current || receipt.inclusion !== "private") return;
    const controller = new AbortController();
    current.current = controller; setPending(true); setError("");
    const deadline = window.setTimeout(() => controller.abort(), 15_000);
    try {
      await includeReviewedBuild(owner, controller.signal, receipt.id);
      if (current.current === controller) { setConsent(false); refresh(); }
    } catch (e) {
      if (current.current === controller) setError(e instanceof BuildActionError ? e.message :
        "Public inclusion could not be confirmed. Retry for this same receipt or refresh evidence.");
    } finally {
      window.clearTimeout(deadline);
      if (current.current === controller) { current.current = null; setPending(false); }
    }
  }
  return <article className="space-y-3 rounded-lg border border-[#40585b] bg-[#142225] p-4 text-xs text-[#d2ddda]">
    <h3 className="text-sm font-semibold">{receipt.profile} build</h3>
    <p><strong>VM run completed</strong> · <strong>Receipt recorded</strong> · {receipt.inclusion === "included" ? "Included" :
      receipt.inclusion === "private" ? "Private · Not included" : "Public linkage unavailable"}</p>
    <p>{receipt.cycles} VM cycles · {new Date(receipt.recordedAt).toLocaleString()}</p>
    {!!receipt.assets?.length && <div className="space-y-1">
      <p>{receipt.assets.length} verified private attachment{receipt.assets.length === 1 ? "" : "s"} · attached, not consumed by the VM</p>
      {exact && <ol className="list-decimal space-y-1 pl-5">{receipt.assets.map((asset,index) => <li key={index} className="break-all">
        {asset.size.toLocaleString()} bytes · SHA-256 <code>{asset.digest}</code>
      </li>)}</ol>}
      {exact && <p>The receipt records what was attached at launch; it is not a file download or a current storage check.</p>}
    </div>}
    {exact ? <dl className="space-y-1 font-mono">
      <dt>Private receipt ID</dt><dd className="break-all">{receipt.id}</dd>
      <dt>Reviewed program SHA-256</dt><dd className="break-all">{receipt.programDigest}</dd>
      <dt>VM result SHA-256</dt><dd className="break-all">{receipt.resultDigest}</dd>
    </dl> : <Link href={buildReceiptUrl(receipt.id)} className="inline-flex min-h-10 items-center text-cyan-200 underline">Inspect build receipt</Link>}
    {receipt.publicBlockId && <Link className="flex min-h-10 items-center text-cyan-200 underline"
      href={explorerUrl("blocks", "block", receipt.publicBlockId)}>Inspect public build block</Link>}
    {exact && receipt.blockLinkAvailable && <p>Public block commitment confirmed against this build receipt.</p>}
    {receipt.proofCheck && <ProofCheckStatus check={receipt.proofCheck} />}
    {import.meta.env.DEV && exact && <BuildReceiptVerification receipt={receipt} owner={owner} />}
    {import.meta.env.DEV && exact && receipt.blockLinkAvailable && <ExportWlsBlockLink owner={owner} receiptId={receipt.id} />}
    {exact && receipt.inclusion === "private" && <div className="space-y-2 border-t border-[#40585b] pt-3">
      <h4 className="font-semibold">Optional: include this build in a NexusOS block</h4>
      <p>This is separate from exporting or verifying a proof. Public inclusion is permanent and discloses a blinded commitment and block linkage, not your identity, source, inputs or result.</p>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={consent} disabled={pending}
        onChange={event => setConsent(event.target.checked)} />Include a public commitment for this exact receipt.</label>
      <button type="button" disabled={!consent || pending} onClick={() => void include()}
        className="min-h-10 rounded border border-teal-700 px-3 text-teal-100 disabled:opacity-45">
        {pending ? "Checking public inclusion…" : error ? "Retry public inclusion" : "Include in NexusOS block"}
      </button>
      {pending && <p role="status">Waiting for the saved public linkage.</p>}
      {error && <p role="alert" className="text-rose-200">{error}</p>}
    </div>}
  </article>;
}
