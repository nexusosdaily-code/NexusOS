import { useEffect, useRef, useState, type ChangeEvent } from "react";
import "./transaction-reconciliation.css";
import {
  compareReconciliationJson, createResolution, safeExportCase, verifyCaseJson, prepareReceiptComparison,
  type ComparisonReport, type ReconciliationCase,
} from "./transaction-reconciliation";
import { compareObservation, observationSubject, usesFinanceCase, ObservationInputError, OBSERVATION_LABEL, type ObservationKind } from "./receipt-observation";

/*
 * Browser-local transaction reconciliation. Reads user-chosen files and stores
 * nothing. The only network use is the optional host-supplied `observe`
 * (NexusOS surfaces only): it records the public Explorer record for the chosen
 * receipt, proof or block link of any supported type when the browser is online. The WLS Verifier passes none. Evidence
 * never enters a URL. Styles are self-contained so the panel renders identically in
 * NexusOS and the WLS Verifier.
 */

const MAX_BYTES = 256 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Reason = "receipt-recovered" | "observation-replaced" | "acknowledged";
type Surface = "explorer" | "spectral-mirror" | "wls-verifier";
type Verified = { case: ReconciliationCase | null; report: ComparisonReport; resolutionStatus: string };

const STATUS: Record<ComparisonReport["status"], { label: string; tone: string; note: string }> = {
  matched: { label: "Matched supported checks", tone: "ok", note: "The supported supplied-record checks passed. Missing independent authority, WLS execution and settlement checks are not implied." },
  mismatch: { label: "Mismatch", tone: "bad", note: "At least one compared field differs. Review each finding below." },
  "missing-evidence": { label: "Missing evidence", tone: "warn", note: "Some fields could not be compared because evidence was not supplied." },
  "unsupported-profile": { label: "Unsupported profile", tone: "muted", note: "This evidence profile is not interpreted by this checker. Nothing was assumed." },
  "conflicting-histories": { label: "Conflicting histories", tone: "bad", note: "The supplied evidence describes incompatible histories. Neither is treated as authoritative." },
};
const CHECK_LABELS: [keyof ComparisonReport["checks"], string][] = [
  ["serviceAssertion", "Service assertion"],
  ["wlsExecution", "WLS execution"],
  ["independentChecking", "Independent checking"],
  ["externalSettlement", "External settlement"],
];
const REASONS: { value: Reason; label: string; hint: string }[] = [
  { value: "receipt-recovered", label: "Receipt recovered", hint: "A supporting bundle supplies the missing receipt." },
  { value: "observation-replaced", label: "Observation replaced", hint: "A supporting bundle supplies a newer observation." },
  { value: "acknowledged", label: "Acknowledged", hint: "Record that the difference was seen. No supporting file needed." },
];

async function readStrict(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new SafeError("This file is larger than 256 KiB and was not read.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) throw new SafeError("This file is larger than 256 KiB and was not read.");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new SafeError("The file is not valid UTF-8 text."); }
}
class SafeError extends Error {}
const safe = (reason: unknown, fallback: string) => reason instanceof SafeError ? reason.message : fallback;
const show = (v: unknown) => v === null || v === undefined ? "Not supplied" : typeof v === "string" ? v : JSON.stringify(v);

type Observation = { receiptId: string; text: string; observedAt: string };
type Target = { kind: ObservationKind; receiptId: string };
const receiptIdOf = (text: string) => { try { const id = JSON.parse(text)?.record?.receiptId; return typeof id === "string" && UUID.test(id) ? id : null; } catch { return null; } };
const ACCEPT = ".wlsfinance,.wlsreceipt,.wlsproof,.wlslink,application/json";

export function TransactionReconciliation({ surface, observe }: {
  surface: Surface;
  /** Fetches the public Explorer record for a receipt of the given type; returns its JSON text. */
  observe?: (receiptId: string, signal: AbortSignal, kind: ObservationKind) => Promise<string>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState<"" | "check" | "resolve" | "export" | "example" | "prepare">("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Verified | null>(null);
  const [supportFile, setSupportFile] = useState<File | null>(null);
  const [originalReceipt,setOriginalReceipt]=useState<File|null>(null);
  const [observedReceipt,setObservedReceipt]=useState<File|null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [subjectError, setSubjectError] = useState("");
  const originalId = target?.receiptId ?? null;
  const [observation, setObservation] = useState<Observation | null>(null);
  const [observeState, setObserveState] = useState<"" | "waiting" | "recording" | "failed">("");
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const observeGen = useRef(0);
  const [reason, setReason] = useState<Reason>("acknowledged");
  const [correction, setCorrection] = useState("");
  const [notice, setNotice] = useState("");
  const gen = useRef(0);
  useEffect(() => () => { gen.current++; }, []);

  const reset = () => { gen.current++; setPending(""); setError(""); setNotice(""); };

  function choose(e: ChangeEvent<HTMLInputElement>) {
    reset(); setResult(null); setSupportFile(null);
    const next = e.target.files?.[0] ?? null;
    setFile(next);
    if (next && next.size > MAX_BYTES) setError("This file is larger than 256 KiB and was not read.");
  }
  function chooseSupport(e: ChangeEvent<HTMLInputElement>) {
    reset();
    const next = e.target.files?.[0] ?? null;
    setSupportFile(next);
    if (next && next.size > MAX_BYTES) setError("The supporting file is larger than 256 KiB and was not read.");
  }

  async function check() {
    if (!file || file.size > MAX_BYTES) return;
    const g = ++gen.current;
    setPending("check"); setError(""); setNotice(""); setResult(null);
    try {
      const text = await readStrict(file);
      if (g !== gen.current) return;
      let verified:Verified;
      try { verified=await verifyCaseJson(text); }
      catch {
        const report=await compareReconciliationJson(text);
        verified={case:null,report,resolutionStatus:"Unsupported or incomplete input cannot be resolved or exported."};
      }
      if (g === gen.current) setResult(verified);
    } catch (r) {
      if (g === gen.current) setError(safe(r, "The evidence could not be checked. It does not match a supported reconciliation format."));
    } finally { if (g === gen.current) setPending(""); }
  }

  async function resolve() {
    if (!result?.case) return;
    const needsSupport = reason !== "acknowledged";
    if (needsSupport && !supportFile) return;
    const receipt = correction.trim();
    if (receipt && !UUID.test(receipt)) { setError("A correction receipt must be a UUID."); return; }
    const g = ++gen.current;
    setPending("resolve"); setError(""); setNotice("");
    try {
      const support = needsSupport && supportFile ? await readStrict(supportFile) : "";
      if (g !== gen.current) return;
      const caseJson = await safeExportCase(result.case);
      if (g !== gen.current) return;
      const next = await createResolution(caseJson, support, reason, receipt || null);
      if (g !== gen.current) return;
      const nextJson = await safeExportCase(next);
      if (g !== gen.current) return;
      const verified = await verifyCaseJson(nextJson);
      if (g === gen.current) { setResult(verified); setNotice("Resolution appended. The original evidence is preserved in the case."); }
    } catch (r) {
      if (g === gen.current) setError(safe(r, "The resolution could not be appended. The case is unchanged."));
    } finally { if (g === gen.current) setPending(""); }
  }

  async function exportCase() {
    if (!result?.case) return;
    const g = ++gen.current;
    setPending("export"); setError(""); setNotice("");
    try {
      const text = await safeExportCase(result.case);
      if (g !== gen.current) return;
      download(text, "reconciliation-case.wlscompare");
      setNotice("Checked case exported as .wlscompare.");
    } catch (r) {
      if (g === gen.current) setError(safe(r, "The case could not be exported."));
    } finally { if (g === gen.current) setPending(""); }
  }

  async function example() {
    const g = ++gen.current;
    setPending("example"); setError(""); setNotice("");
    try {
      const mod = await import("./transaction-reconciliation-example");
      if (g !== gen.current) return;
      const text = await mod.preparedReconciliationExample();
      if (g !== gen.current) return;
      // Sanity: example must be a comparable bundle.
      await compareReconciliationJson(text);
      if (g !== gen.current) return;
      download(text, "synthetic-example.wlscompare");
      setNotice("Synthetic example downloaded. It describes no actual transaction. Choose it above to try a check.");
    } catch (r) {
      if (g === gen.current) setError(safe(r, "The synthetic example could not be prepared."));
    } finally { if (g === gen.current) setPending(""); }
  }

  async function chooseOriginal(next: File | null) {
    reset(); setResult(null); setOriginalReceipt(next); setObservation(null); setTarget(null); setSubjectError("");
    observeGen.current++; setObserveState("");
    if (!next) return;
    try { const s = observationSubject(await readStrict(next)); setTarget({ kind: s.kind, receiptId: s.receiptId }); }
    catch (r) { setTarget(null); setSubjectError(r instanceof ObservationInputError || r instanceof SafeError ? r.message : "This file could not be read."); }
  }
  async function record(id: string) {
    if (!observe || !target) return;
    const g = ++observeGen.current, controller = new AbortController();
    setObserveState("recording");
    try {
      const text = await observe(id, controller.signal, target.kind);
      if (g !== observeGen.current) return;
      if (receiptIdOf(text) !== id) throw new Error();
      setObservation({ receiptId: id, text, observedAt: new Date().toISOString() }); setObserveState("");
    } catch { if (g === observeGen.current) setObserveState(navigator.onLine ? "failed" : "waiting"); }
  }
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  // Record automatically once the browser is online (including when Wi-Fi returns).
  useEffect(() => {
    if (!observe || !originalId || observation?.receiptId === originalId || observeState === "recording") return;
    if (!online) { setObserveState("waiting"); return; }
    if (observeState === "" || observeState === "waiting") void record(originalId);
  }, [observe, originalId, online, observation, observeState]);

  async function prepare() {
    if(!originalReceipt) return;
    const g=++gen.current;setPending("prepare");setResult(null);setError("");
    try {
      const original=await readStrict(originalReceipt);
      const observed=observedReceipt?await readStrict(observedReceipt):observation?.receiptId===originalId?observation!.text:"";
      if(g!==gen.current)return;
      let verified:Verified;
      if(usesFinanceCase(observationSubject(original))) {
        const text=await prepareReceiptComparison(original,observed);
        verified=await verifyCaseJson(text);
      } else {
        const report=await compareObservation(original,observed);
        verified={case:null,report,resolutionStatus:"Field-by-field receipt comparison. Save the observation to repeat this comparison offline in the WLS Verifier."};
      }
      if(g===gen.current)setResult(verified);
    } catch (r) { if(g===gen.current)setError(r instanceof ObservationInputError||r instanceof SafeError?r.message:"Choose a supported public receipt, .wlsproof or block-link file and its observation, at most 256 KiB each. No private evidence is accepted."); }
    finally { if(g===gen.current)setPending(""); }
  }

  const report = result?.report;
  const meta = report ? STATUS[report.status] : null;
  const needsSupport = reason !== "acknowledged";
  const receiptInvalid = correction.trim() !== "" && !UUID.test(correction.trim());

  return <section id="transaction-reconciliation" className="trc" data-testid="reconciliation" aria-labelledby="trc-title">
    <div className="eyebrow">Transaction reconciliation · local only</div>
    <h2 id="trc-title">Compare what was claimed with what was recorded</h2>
    <p className="soft" style={{ marginTop: 6, maxWidth: 680 }}>
      Check a .wlscompare bundle or case in this browser. Nothing is uploaded, stored, or sent, and this checker holds no spending authority.
      Evidence is never placed in a link.
    </p>
    <nav aria-label="Reconciliation is available in">
      <a href="/nexus-explorer" aria-current={surface === "explorer" ? "page" : undefined} data-testid="link-reconcile-explorer">Explorer</a>
      <a href="/spectral-mirror" aria-current={surface === "spectral-mirror" ? "page" : undefined} data-testid="link-reconcile-spectral-mirror">Spectral Mirror</a>
      <a href="/wls-verifier/" aria-current={surface === "wls-verifier" ? "page" : undefined} data-testid="link-reconcile-wls-verifier">WLS Verifier</a>
    </nav>
    <details>
      <summary style={{minHeight:44,cursor:"pointer"}}>Compare a saved receipt with Explorer</summary>
      <p className="soft">Choose any saved receipt, signed .wlsproof or block-link file: financial records, bundles and staking, external Bitcoin funding, verified Lightning payments, NXT transfers, Lightning transactions, WNUSD transactions, P2P delivery receipts, Wave acknowledgement receipts, contract signatures, WLS build block links and file acknowledgements. {observe ? "Its public Explorer record is recorded when this browser is online." : "Then choose an observation saved from Explorer or Spectral Mirror; this page makes no network requests."} This checks receipts only, not current authority or private source state. Omit the observation to record missing evidence.</p>
      <label>Original public receipt
        <input type="file" accept={ACCEPT} aria-label="Original public receipt" data-testid="original-receipt"
          onChange={e=>void chooseOriginal(e.target.files?.[0]??null)} />
      </label>
      {originalReceipt && target && <p className="soft" data-testid="text-observation-subject" style={{fontSize:12,marginTop:6}}>{OBSERVATION_LABEL[target.kind]} · receipt {target.receiptId}</p>}
      {originalReceipt && subjectError && <p className="alert" data-testid="text-observation-subject-error">{subjectError}</p>}
      {observe && originalReceipt && <div className="status muted" data-testid="explorer-observation" aria-live="polite" style={{marginTop:8}}>
        {!originalId ? <p className="soft">This file has no readable receipt identifier, so no Explorer observation can be recorded.</p>
          : observation?.receiptId === originalId ? <>
            <strong>Explorer observation recorded</strong>
            <p className="soft" style={{fontSize:12,marginTop:4}}>Receipt {originalId} · recorded {observation.observedAt}. It is used as the observed receipt below unless you choose another file.</p>
            <div className="row">
              <button type="button" data-testid="download-observation" onClick={()=>download(observation.text,`${originalId}.observed.${target?.kind==="finance"?"wlsfinance":"wlsreceipt"}`)}>Save observation for offline comparison</button>
              <button type="button" data-testid="refresh-observation" onClick={()=>void record(originalId)}>Record again</button>
            </div>
          </> : observeState === "recording" ? <p className="soft">Recording the Explorer record for this receipt…</p>
          : observeState === "failed" ? <><p className="alert" style={{marginTop:0}}>The Explorer record could not be recorded. Nothing was assumed.</p>
            <div className="row"><button type="button" data-testid="retry-observation" onClick={()=>void record(originalId)}>Retry</button></div></>
          : <p className="soft">Offline. The Explorer record will be recorded automatically when the connection returns.</p>}
      </div>}
      <label>Observed public receipt
        <input type="file" accept=".wlsfinance,.wlsreceipt,application/json" aria-label="Observed public receipt" data-testid="observed-receipt"
          onChange={e=>{reset();setResult(null);setObservedReceipt(e.target.files?.[0]??null);}} />
      </label>
      <button type="button" data-testid="prepare-receipts" onClick={()=>void prepare()} disabled={!originalReceipt||!!pending}>Compare public receipts</button>
    </details>

    <div className="step">
      <div className="stepn">01 · Choose evidence</div>
      <div className="row">
        <input type="file" accept=".wlscompare" onChange={choose} data-testid="comparison-file" aria-label="Choose .wlscompare file" />
        <button type="button" className="primary" onClick={() => void check()} disabled={!file || !!pending || file.size > MAX_BYTES} data-testid="compare-evidence">
          {pending === "check" ? "Checking…" : "Check locally"}
        </button>
      </div>
      <div className="row">
        <button type="button" onClick={() => void example()} disabled={!!pending} data-testid="prepared-example">
          {pending === "example" ? "Preparing…" : "Download synthetic example"}
        </button>
        <span className="soft" style={{ fontSize: 12 }}>Synthetic data. Not an actual transaction.</span>
      </div>
    </div>

    {error && <p role="alert" className="alert" data-testid="text-reconciliation-error">{error}</p>}
    {notice && <p role="status" className="soft" style={{ marginTop: 10 }} data-testid="text-reconciliation-notice">{notice}</p>}

    {report && meta && <div className="step">
      <div className="stepn">02 · Result</div>
      <div className={`status ${meta.tone}`} data-testid="comparison-status" aria-live="polite">
        <strong>{meta.label}</strong>
        <p className="soft" style={{ marginTop: 4 }}>{meta.note}</p>
        <p className="soft" style={{ marginTop: 6, fontSize: 12 }}>Resolution: {result?.resolutionStatus} · Writes performed: {report.writesPerformed}</p>
      </div>
      <div className="grid">
        {CHECK_LABELS.map(([key, label]) => <div className="cell" key={key} data-testid={`check-${key}`}>
          <div className="k">{label}</div><div className="v">{report.checks[key]}</div>
        </div>)}
        <div className="cell" style={{ gridColumn: "1 / -1" }}>
          <div className="k">Bundle digest</div><div className="v" data-testid="text-bundle-digest">{report.bundleDigest ?? "Not available"}</div>
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        <div className="k">Findings · {report.findings.length}</div>
        {report.findings.length === 0
          ? <p className="soft" style={{ marginTop: 6 }}>No differences were found.</p>
          : report.findings.map((f, i) => <article className="finding" key={i} data-testid={`finding-${i}`}>
            <span className="tag">{show(f.path)}</span>
            <dl>
              <dt>Expected</dt><dd>{show(f.expected)}</dd>
              <dt>Observed</dt><dd>{show(f.observed)}</dd>
              <dt>Provenance</dt><dd>{show(f.provenance)}</dd>
              <dt>Next action</dt><dd>{show(f.nextAction)}</dd>
            </dl>
          </article>)}
      </div>
    </div>}

    {result?.case && <div className="step">
      <div className="stepn">03 · Append a resolution</div>
      <p className="soft">A resolution is added to the case. The original evidence is never removed.</p>
      <label>Reason
        <select value={reason} onChange={(e) => { reset(); setReason(e.target.value as Reason); }} data-testid="select-resolution-reason">
          {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </label>
      <p className="soft" style={{ fontSize: 12, marginTop: 4 }}>{REASONS.find((r) => r.value === reason)?.hint}</p>
      {needsSupport && <label>Supporting bundle (.wlscompare)
        <input type="file" accept=".wlscompare" onChange={chooseSupport} data-testid="support-file" style={{ display: "block", marginTop: 4 }} />
      </label>}
      <label>Correction receipt (optional UUID, separately authorised)
        <input type="text" inputMode="text" autoComplete="off" spellCheck={false} value={correction}
          onChange={(e) => { reset();setCorrection(e.target.value); }} placeholder="00000000-0000-4000-8000-000000000000" data-testid="input-correction-receipt" />
      </label>
      <p className="soft" style={{ fontSize: 12, marginTop: 4 }}>Recorded as a reference only. Entering it never triggers a correction.</p>
      {receiptInvalid && <p className="alert">Enter a UUID or leave this empty.</p>}
      <div className="row">
        <button type="button" onClick={() => void resolve()} data-testid="append-resolution"
          disabled={!!pending || receiptInvalid || (needsSupport && (!supportFile || supportFile.size > MAX_BYTES))}>
          {pending === "resolve" ? "Appending…" : "Append resolution"}
        </button>
        <button type="button" onClick={() => void exportCase()} disabled={!!pending} data-testid="export-comparison">
          {pending === "export" ? "Exporting…" : "Export checked case"}
        </button>
      </div>
    </div>}
  </section>;
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export default TransactionReconciliation;
