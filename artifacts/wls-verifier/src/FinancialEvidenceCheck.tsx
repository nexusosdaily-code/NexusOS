import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { TransactionReconciliation } from "../../../shared/TransactionReconciliation";
import { verifyFinanceEvidence } from "../../../shared/internal-finance";

const MAX_BYTES = 64 * 1024;
type Result = Awaited<ReturnType<typeof verifyFinanceEvidence>>;

function units(asset: string, v: string) {
  if (asset === "SATS") return `${v} internal sats`;
  const neg = v.startsWith("-"); const raw = (neg ? v.slice(1) : v).padStart(9, "0");
  return `${neg ? "-" : ""}${raw.slice(0, -8)}.${raw.slice(-8)} ${asset}`;
}

/** Local-only check of a NexusOS internal financial record (.wlsfinance). Separate from .wlsproof verification. */
export function FinancialEvidenceCheck() {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  // Links from NexusOS receipts open this section directly; React renders after the browser's own hash jump.
  useEffect(() => { if (location.hash === "#financial-evidence") document.getElementById("financial-evidence")?.scrollIntoView(); }, []);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    generation.current++;
    setResult(null); setError(""); setPending(false);
    const next = event.target.files?.[0] ?? null;
    setFile(next);
    if (next && !next.name.toLowerCase().endsWith(".wlsfinance")) setError("Choose a .wlsfinance file. Proof files (.wlsproof) are checked in the sections above.");
    else if (next && next.size > MAX_BYTES) setError("This file is larger than 64 KiB and was not read.");
  }

  async function check() {
    if (!file || !file.name.toLowerCase().endsWith(".wlsfinance") || file.size > MAX_BYTES) return;
    const current = ++generation.current;
    setPending(true); setError(""); setResult(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > MAX_BYTES) throw new Error("This file is larger than 64 KiB.");
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new Error("The file is not valid UTF-8 text."); }
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { throw new Error("The file is not valid JSON."); }
      const checked = await verifyFinanceEvidence(parsed);
      if (current === generation.current) setResult(checked);
    } catch (reason) {
      const msg = reason instanceof Error && reason.message.length < 200 && !reason.message.trim().startsWith("[")
        ? reason.message : "The record does not match the internal financial record format.";
      if (current === generation.current) setError(msg);
    } finally { if (current === generation.current) setPending(false); }
  }

  const r = result?.record;
  return <section id="financial-evidence" className="mt-5 scroll-mt-4 border border-card-border bg-card p-4 sm:p-5" aria-label="Check internal financial record" data-testid="section-financial-evidence">
    <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">05 / Internal financial record (.wlsfinance)</h2>
    <a href="#transaction-reconciliation" className="inline-flex min-h-11 items-center text-sm underline">Compare and resolve financial evidence</a>
    <p className="mt-2 text-sm text-muted-foreground">Separate from proof verification. The file is read only in this browser (64 KiB maximum) and is never uploaded.
      Checks V1 internal-finance and V2 disclosed bundle/staking records, including valuation, funded reward splits and maturity arithmetic. Older private monetary profiles are not reinterpreted. It does not authenticate an issuer signature or confirm independent source history.</p>
    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
      <input type="file" accept=".wlsfinance" onChange={choose} data-testid="input-financial-file" aria-label="Choose .wlsfinance file" className="min-h-11 text-sm" />
      <button type="button" onClick={() => void check()} disabled={!file || pending || !!error} data-testid="button-check-financial"
        className="min-h-11 border border-card-border px-4 text-sm disabled:opacity-50">{pending ? "Checking…" : "Check record locally"}</button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-destructive" data-testid="text-financial-error">{error}</p>}
    {result && r && <div className="mt-4 space-y-3 text-sm" data-testid="result-financial">
      <p className="font-semibold">Supplied record: commitment and arithmetic checked</p>
      <p className="text-muted-foreground" data-testid="text-financial-notice">{result.notice}</p>
      <dl className="grid gap-2 sm:grid-cols-2 font-mono text-xs break-all">
        <div><dt className="text-muted-foreground">Operation</dt><dd>{r.operation}</dd></div>
        <div><dt className="text-muted-foreground">Amount</dt><dd>{units(r.asset, r.amountUnits)}</dd></div>
        <div><dt className="text-muted-foreground">From</dt><dd>{r.from}</dd></div>
        <div><dt className="text-muted-foreground">To</dt><dd>{r.to ?? "Same wallet"}</dd></div>
        <div><dt className="text-muted-foreground">Receipt</dt><dd>{r.receiptId}</dd></div>
        <div><dt className="text-muted-foreground">Recorded</dt><dd>{r.recordedAt}</dd></div>
        <div><dt className="text-muted-foreground">Block</dt><dd>#{result.block.blockNumber} {result.block.hash}</dd></div>
        <div><dt className="text-muted-foreground">Authorisation</dt><dd>Service assertion ({r.authorisation.kind}); not an independent signature</dd></div>
        {r.version === 2 && <div><dt className="text-muted-foreground">Blinded source commitment · V2</dt><dd>{r.sourceCommitment}</dd></div>}
      </dl>
      <ul className="font-mono text-xs break-all">{r.effects.map((e, i) => <li key={i}>{e.address}{"account" in e ? ` · ${e.account}` : ""}: {units(e.asset, e.deltaUnits)}</li>)}</ul>
      {r.version === 1 && r.terms.protocolIssuance && <p className="text-xs text-muted-foreground" data-testid="text-financial-issuance">
        Reward source: approved internal protocol issuance, {units("NXT", r.terms.protocolIssuance.rewardUnits)}.
        The supplied before/after amounts respect the 21 billion NXT wallet-circulation ceiling.
        These service-reported totals are not an independent whole-ecosystem supply audit or proof of Bitcoin backing.
      </p>}
      <p className="text-xs text-muted-foreground">Fee {r.feeUnits} · external settlement: {String(r.terms.externalSettlement)} · authoritative history confirmed: no</p>
    </div>}
    <TransactionReconciliation surface="wls-verifier" />
  </section>;
}
