import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, ExternalLink, ShieldCheck } from "lucide-react";
import { verifyContractEvidence, type ContractEvidence } from "@shared/wls-contract-signature";

type Page = { kind: "wls_contract"; records: ContractEvidence[]; nextCursor: number | null; notice: string };
type Check = { status: "checking" } | { status: "ok" } | { status: "fail"; msg: string };
const btn = "inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#446265] px-3 text-xs text-[#b9e3dd] hover:bg-[#213b3e] disabled:opacity-50";

function save(ev: ContractEvidence) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(ev, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${ev.record.receiptId}.wlsreceipt`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Explorer: address-only contract signature records. No text, account, username, wave address or signer key. */
export function PublicContractSignatures() {
  const [before, setBefore] = useState<number | undefined>();
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const page = useRef(0);
  const q = useQuery({
    queryKey: ["explorer", "contract-signatures", before ?? null], staleTime: 10_000, retry: false,
    queryFn: async ({ signal }): Promise<Page> => {
      const params = new URLSearchParams(before === undefined ? {} : { before: String(before) });
      const res = await fetch(`/api/explorer/contract-signatures?${params}`, { signal, cache: "no-store", credentials: "same-origin" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(body?.records) || body.kind !== "wls_contract") throw new Error(typeof body?.error === "string" ? body.error : "Contract signature records are unavailable.");
      return body;
    },
  });
  const go = (next?: number) => { page.current++; setChecks({}); setBefore(next); };
  const verify = async (ev: ContractEvidence) => {
    const id = ev.record.receiptId, current = page.current;
    setChecks(c => ({ ...c, [id]: { status: "checking" } }));
    try { await verifyContractEvidence(ev); if (current === page.current) setChecks(c => ({ ...c, [id]: { status: "ok" } })); }
    catch (e) { if (current === page.current) setChecks(c => ({ ...c, [id]: { status: "fail", msg: e instanceof Error ? e.message : "The record does not match." } })); }
  };

  return <div className="space-y-3" data-testid="public-contract-signatures">
    <div className="rounded-xl border border-[#3b5154] bg-[#172629] p-4 text-xs leading-5 text-[#a9b9b7]">
      <p className="font-semibold text-[#d5e3df]">Address-only records · Contract signatures</p>
      {q.data?.notice && <p className="mt-1">{q.data.notice}</p>}
      <p className="mt-1">Anyone holding the same text can compute its SHA-256 and match it here. The signer can download a signed .wlsproof and block link from Spectral Contracts for the WLS Verifier.</p>
    </div>
    {q.isLoading ? <div className="h-[92px] animate-pulse rounded-xl border border-[#293a3d] bg-[#1a292c]" />
      : q.isError ? <div role="alert" className="rounded-xl border border-rose-900/70 bg-rose-950/25 p-4 text-sm text-rose-100">
        {q.error instanceof Error ? q.error.message : "Contract signature records are unavailable."} No signature is asserted by this view.
        <button type="button" onClick={() => void q.refetch()} className="ml-3 min-h-10 rounded-md border border-rose-800 px-3">Try again</button></div>
      : !q.data?.records.length ? <p className="rounded-xl border border-dashed border-[#3b5154] px-5 py-10 text-center text-xs text-[#9aadae]">
        {before === undefined ? "No contract signatures recorded yet. Older browser-only WNSP-SIG-v1 strings were never recorded." : "No older records."}</p>
      : q.data.records.map(ev => {
        const r = ev.record, c = checks[r.receiptId];
        return <article key={r.receiptId} className="rounded-xl border border-[#2b4144] bg-[#19292c] p-4" data-testid={`contract-signature-${r.receiptId}`}>
          <div className="flex flex-col gap-3">
            <div className="flex min-w-0 flex-1 gap-3">
              <div className="flex h-10 min-w-12 shrink-0 items-center justify-center rounded-lg border border-[#3d6664] bg-[#1b3939] px-2 font-mono text-sm font-semibold text-[#a7e3d9]">#{ev.block.number}</div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#e3ece8]">Contract signature · {r.scheme} · {new Date(r.signedAt).toLocaleString()}</h3>
                <p className="mt-1 break-all font-mono text-xs text-[#9aadae]">Content SHA-256 {r.contentHash}</p>
                <p className="mt-1 break-all font-mono text-xs text-[#9aadae]">Receipt {r.receiptId}</p>
                <p className="mt-1 break-all font-mono text-xs text-[#9aadae]">Block hash {ev.block.hash}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} onClick={() => void verify(ev)} disabled={c?.status === "checking"} data-testid={`button-verify-contract-${r.receiptId}`}>
                <ShieldCheck size={14} />{c?.status === "checking" ? "Checking…" : "Verify locally"}</button>
              <button type="button" className={btn} onClick={() => save(ev)} data-testid={`button-save-contract-${r.receiptId}`}><Download size={14} />.wlsreceipt</button>
              <a href="/wls-verifier/" target="_blank" rel="noopener noreferrer" className={btn}><ExternalLink size={14} />Check in WLS Verifier</a>
            </div>
          </div>
          {c?.status === "ok" && <p role="status" className="mt-3 text-xs text-teal-100">Block hash, receipt identity and commitment recomputed in this browser. The signer key stays private to the signer’s proof.</p>}
          {c?.status === "fail" && <p role="alert" className="mt-3 text-xs text-rose-200">{c.msg}</p>}
        </article>;
      })}
    <nav aria-label="Contract signature pages" className="flex justify-between gap-2">
      <button type="button" className={btn} onClick={() => go()} disabled={before === undefined}>Latest</button>
      <button type="button" className={btn} onClick={() => q.data?.nextCursor != null && go(q.data.nextCursor)}
        disabled={q.data?.nextCursor == null || q.isFetching}>Older records</button>
    </nav>
  </div>;
}
