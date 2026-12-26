import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowLeft, CheckCircle, ExternalLink, FileKey2, FileText, Link2, Lock, Shield, Upload, XCircle } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { CONTRACT_CONTENT_MAX_BYTES } from "@shared/wls-contract-signature";
import { LEGACY_SIG_NOTICE, checkLegacyWnspSignature } from "@/lib/legacy-wnsp-sig";

const ROOT = "/api/wls/contract-signatures";
const btn = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-medium transition disabled:opacity-40";

type Signature = {
  receiptId: string; requestId: string; contentHash: string; contentBytes: number; signedAt: string;
  scheme: string; custody: "operator_custodial"; signerKeyId: string; blockNumber: number; blockHash: string; replayed?: boolean;
};

const SAMPLE = `NEXUSOS CONTRACT
This agreement is entered into on the date of signing.

1. Replace this text with the terms you want to sign.
2. The exact text, including spaces and line breaks, is what gets fingerprinted.`;

const COMMUNITY_CHARTERS = [
  {
    id: "q51-hardware-charter",
    badge: "FREE TO JOIN · OPEN HARDWARE",
    title: "Q51 Open Hardware Charter",
    summary: "Join the global community building and independently verifying the 4-phase Q51 FPGA & optical hardware roadmap under AGPL-3.0.",
    content: `NEXUSOS COMMUNITY CHARTER — Q51 OPEN HARDWARE DEVELOPMENT (v1.0)
Canonical platform: https://wnsp.io · Independent offline verifier: https://wls-verify.live
Repository: https://github.com/nexusosdaily-code/NexusOS · License: AGPL-3.0

1. FREE AND OPEN PARTICIPATION
   - Participation is 100% free and open to current community members and future participants worldwide.
   - Nothing is sold through this charter. All software, WavelengthScript specifications, test vectors, and RTL remain open under AGPL-3.0.

2. FOUR-PHASE Q51 HARDWARE ROADMAP
   - Phase 0 (Baseline & Spec Freeze — Complete): Frozen 51-bit IEEE-754 Q51 layout (WLS_SPECTRAL_GAP/2), 4-bit orthogonal lanes, r=0/1/2 squeezing, and 950 golden vectors.
   - Phase 1 (Synthesizable RTL & Simulation — Complete in hardware/q51-fpga): 960/960 Icarus Verilog tests and Yosys Lattice ECP5 synthesis passing. Community members with any laptop ($0) may independently replicate and attest these results.
   - Phase 2 (FPGA Hardware-in-the-Loop & Costed BOM — Active Next Step): Deploy verified RTL onto physical FPGA boards (ULX3S / SFP+ dev kits), run loopback and fault-injection tests, and publish measured LUT/FF, latency, power, and unit-cost BOM telemetry.
   - Phase 3 (Electro-Optic PIC & Isolated Bench Track): Separate silicon-photonics foundry evaluation from isolated benchtop RF/coil telemetry; never conflate digital optical throughput with separate electromagnetic experiments.

3. COMMUNITY ROLES (CHOOSE ANY TRACK)
   - Independent Verifier: Run wls-verify.live offline and replicate Phase 1 RTL/vector checks.
   - Hardware Builder: Flash physical FPGA boards, log Phase 2 measurements, and review the costed BOM.
   - Gate Reviewer: Audit submitted milestone evidence before phase gates are marked complete.
   - Legal & Stewardship Advisor: Help establish an open-source legal wrapper before any pooled external funding.

4. VERIFICATION & HONEST BOUNDARIES
   - Signing this exact text produces an ML-DSA-65 receipt and portable .wlsproof anchored on the NexusOS chain and checkable offline at https://wls-verify.live.
   - This signature records voluntary participation and exact text agreement. It is not an offer of securities, corporate equity, or financial return, and does not by itself create legal enforceability or transfer operator-custodial keys.`,
  },
  {
    id: "community-reviewer-election",
    badge: "1 PERSON = 1 VOTE · GOVERNANCE",
    title: "Community Reviewer Election Charter",
    summary: "Commit to the one-person, one-vote transition for electing community hardware reviewers and directing open ecosystem stewardship.",
    content: `NEXUSOS COMMUNITY CHARTER — COMMUNITY REVIEWER ELECTION PROCESS (v1.0)
Canonical platform: https://wnsp.io · Independent offline verifier: https://wls-verify.live
Public Reserve Wallet: NXT-PUBLIC-RESERVE (system wallet; no individual sign-in)

1. PURPOSE & OPEN STEWARDSHIP
   - NexusOS is built as free, open public infrastructure owned and stewarded by a global community rather than billionaires, corporations, or governments.
   - Participation in governance is free and open to registered community members who sign this charter.

2. ONE PERSON, ONE VOTE RULES
   - Every verified human participant receives exactly one vote. No organizational, corporate, or institutional voting blocs are permitted.
   - Steward elections and milestone governance decisions require a 51% majority approval threshold.
   - Elected Community Reviewers serve fixed 3-year terms and may be recalled or replaced by community vote.

3. THREE-STAGE HANDOVER PLAN
   - Stage A (Live Now): Open community charter signing on wnsp.io/spectral-contracts with offline-verifiable .wlsproof receipts checked independently on wls-verify.live.
   - Stage B (First Election): Signed active participants elect the first Community Reviewers to evaluate Phase 1 replications, Phase 2 FPGA test logs, and costed BOM milestones.
   - Stage C (Formal Stewardship): Once an open-source legal wrapper (such as a charitable trust or foundation) and community-operated verifier mirrors / GitHub maintainer teams are in place, internal NXT and NXT-PUBLIC-RESERVE ecosystem direction transitions under the elected community governance process.

4. ACCOUNTING & LEGAL TRANSPARENCY
   - Internal NXT and internal sats are ecosystem accounting units, not external money or Bitcoin custody, and existing monetary safeguards remain in force until formally transitioned.
   - Signing this exact text records your voluntary commitment to the election rules via ML-DSA-65 and .wlsproof (verifiable offline at https://wls-verify.live). It does not sell shares or confer unregistered financial rights.`,
  },
] as const;

const STEPS = [
  { label: "You sign in", desc: "Only the account that is signed in can sign. Nobody can sign for another account by knowing its username." },
  { label: "Server signs", desc: "NexusOS signs the text’s SHA-256 fingerprint, a receipt ID and the time with your account’s ML-DSA-65 key (NIST FIPS 204). NexusOS holds this key for you (operator-custodial)." },
  { label: "Block recorded", desc: "A zero-value block on the NexusOS chain commits to the signature. Explorer shows the fingerprint, time and receipt only — never the text, your account or your key." },
  { label: "Check offline", desc: "Download the signed .wlsproof and block link. The WLS Verifier checks the signature, signer key and block with no network." },
];

async function readJson(res: Response) { return res.json().catch(() => ({})); }

async function downloadEvidence(ownerId: string, receiptId: string, file: "portable-proof" | "block-link") {
  const res = await fetch(`${ROOT}/${encodeURIComponent(receiptId)}/${file}`, {
    headers: { "X-Monetary-Owner": ownerId }, credentials: "same-origin", cache: "no-store",
  });
  const body = await readJson(res);
  const text = file === "portable-proof" ? body?.proof : body?.link;
  if (!res.ok || typeof text !== "string") throw new Error(typeof body?.error === "string" ? body.error : "The signed file could not be prepared.");
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file === "portable-proof" ? `wls-contract-${receiptId.slice(0, 8)}.wlsproof` : `wls-contract-block-link-${receiptId.slice(0, 8)}.wlslink`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function EvidenceButtons({ ownerId, receiptId }: { ownerId: string; receiptId: string }) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const run = async (file: "portable-proof" | "block-link") => {
    setPending(file); setError("");
    try { await downloadEvidence(ownerId, receiptId, file); }
    catch (e) { setError(e instanceof Error ? e.message : "The signed file could not be prepared."); }
    finally { setPending(null); }
  };
  const cls = `${btn} border-cyan-400/40 text-cyan-200 hover:bg-cyan-400/10`;
  return <div className="flex flex-wrap gap-2">
    <button type="button" className={cls} disabled={pending !== null} onClick={() => void run("portable-proof")} data-testid={`button-contract-wlsproof-${receiptId}`}>
      <FileKey2 size={13} />{pending === "portable-proof" ? "Preparing…" : ".wlsproof"}</button>
    <button type="button" className={cls} disabled={pending !== null} onClick={() => void run("block-link")} data-testid={`button-contract-block-link-${receiptId}`}>
      <Link2 size={13} />{pending === "block-link" ? "Preparing…" : "Block link"}</button>
    <a className={cls} href="/wls-verifier/" target="_blank" rel="noopener noreferrer"><ExternalLink size={13} />WLS Verifier</a>
    <a className={cls} href="/nexus-explorer?view=signatures"><ExternalLink size={13} />Explorer</a>
    {error && <p role="alert" className="w-full text-xs text-rose-300" data-testid={`error-contract-export-${receiptId}`}>{error}</p>}
  </div>;
}

function Field({ label, value, testid }: { label: string; value: string; testid?: string }) {
  return <div className="rounded-lg border border-white/10 px-3 py-2">
    <dt className="text-[10px] uppercase tracking-wider text-white/40">{label}</dt>
    <dd className="mt-0.5 break-all font-mono text-xs text-white/80" data-testid={testid}>{value}</dd>
  </div>;
}

function LegacyPanel() {
  const [username, setUsername] = useState("");
  const [sig, setSig] = useState("");
  const [content, setContent] = useState("");
  const [result, setResult] = useState<{ consistent: boolean; detail: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const input = "w-full rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-xs text-white outline-none focus:border-white/30";
  async function check() {
    setChecking(true);
    try {
      const r = await checkLegacyWnspSignature(username, sig, content);
      setResult({ consistent: r.consistent, detail: r.consistent
        ? `Consistent with username “${username}” and this text (derived ${r.encoding.psi} · ${r.encoding.nm} nm).`
        : "The string does not match this username and text." });
    } finally { setChecking(false); }
  }
  return <details className="rounded-xl border border-amber-400/20 bg-amber-400/[0.03] p-4" data-testid="panel-legacy-verify">
    <summary className="cursor-pointer text-xs font-bold uppercase tracking-wider text-amber-200/80">Legacy: check an old WNSP-SIG-v1 string</summary>
    <p className="mt-2 text-xs leading-relaxed text-amber-100/70" data-testid="text-legacy-notice">{LEGACY_SIG_NOTICE} New signatures use the WLS proof above.</p>
    <div className="mt-3 space-y-2">
      <label className="block text-[11px] text-white/50">Username in the string
        <input className={`${input} mt-1`} value={username} onChange={e => { setUsername(e.target.value); setResult(null); }} data-testid="input-verify-username" /></label>
      <label className="block text-[11px] text-white/50">WNSP-SIG-v1 string
        <input className={`${input} mt-1 font-mono`} placeholder="WNSP-SIG-v1::…" value={sig} onChange={e => { setSig(e.target.value); setResult(null); }} data-testid="input-verify-sig" /></label>
      <label className="block text-[11px] text-white/50">Original text
        <textarea className={`${input} mt-1 resize-y`} rows={3} value={content} onChange={e => { setContent(e.target.value); setResult(null); }} data-testid="input-verify-content" /></label>
      <button type="button" onClick={() => void check()} disabled={checking || !username || !sig || !content}
        className={`${btn} w-full border-white/20 text-white/70 hover:bg-white/5`} data-testid="button-verify">
        {checking ? "Checking…" : "Check legacy format"}</button>
      {result && <div role="status" className={`rounded-lg border p-3 text-xs ${result.consistent ? "border-amber-300/30 text-amber-100" : "border-red-400/30 text-red-200"}`} data-testid="result-legacy-verify">
        <div className="flex items-center gap-2 font-bold">{result.consistent ? <CheckCircle size={12} /> : <XCircle size={12} />}
          {result.consistent ? "Format consistent — not proof of identity" : "Not consistent"}</div>
        <p className="mt-1 text-white/60">{result.detail}</p>
      </div>}
    </div>
  </details>;
}

export default function SpectralContractsPage() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const ownerId = isAuthenticated && user?.id ? String(user.id) : null;
  const queryClient = useQueryClient();
  const [content, setContent] = useState(SAMPLE);
  const [consent, setConsent] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<{ message: string; secret?: boolean } | null>(null);
  // Results are bound to the exact text and account they were produced for. A
  // response that arrives after the text or account changed is never shown as
  // describing what is currently on screen.
  const [signedFor, setSignedFor] = useState<{ signature: Signature; content: string; ownerId: string } | null>(null);
  const signed = signedFor && signedFor.content === content && signedFor.ownerId === ownerId ? signedFor.signature : null;
  const attempt = useRef(0);
  // One request ID per exact text, so a retry after a lost response cannot sign twice.
  const request = useRef<{ content: string; ownerId: string; id: string } | null>(null);
  const bytes = new TextEncoder().encode(content).length;
  const tooLarge = bytes > CONTRACT_CONTENT_MAX_BYTES;

  const mine = useQuery<{ items: Signature[] }>({
    queryKey: ["wls-contract-signatures", ownerId], enabled: !!ownerId, retry: false,
    queryFn: async () => {
      const res = await fetch(`${ROOT}/mine`, { headers: { "X-Monetary-Owner": ownerId! }, credentials: "same-origin", cache: "no-store" });
      const body = await readJson(res);
      if (!res.ok || !Array.isArray(body?.items)) throw new Error(typeof body?.error === "string" ? body.error : "Your signatures are unavailable.");
      return body;
    },
  });

  // An account change invalidates any pending completion for the previous account.
  useEffect(() => { attempt.current++; setSigning(false); setError(null); }, [ownerId]);

  function edit(next: string) { attempt.current++; setContent(next); setSignedFor(null); setError(null); setSigning(false); }
  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > CONTRACT_CONTENT_MAX_BYTES) { setError({ message: "This file is larger than 64 KiB. Nothing was signed." }); return; }
    try { edit(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())); }
    catch { setError({ message: "Only UTF-8 text files can be signed here. Nothing was signed." }); }
  }

  async function sign() {
    if (!ownerId || !content || tooLarge || !consent) return;
    if (request.current?.content !== content || request.current.ownerId !== ownerId)
      request.current = { content, ownerId, id: crypto.randomUUID() };
    const current = ++attempt.current;
    const snapshot = { content, ownerId, requestId: request.current.id };
    // A completion for an earlier text or account only refreshes the signature
    // list; the submitted operation itself is not cancelled by an edit.
    const stale = () => current !== attempt.current;
    setSigning(true); setError(null);
    try {
      const res = await fetch(`${ROOT}/sign`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Monetary-Owner": ownerId },
        body: JSON.stringify({ requestId: snapshot.requestId, content: snapshot.content, consent: true }),
      });
      const body = await readJson(res);
      void queryClient.invalidateQueries({ queryKey: ["wls-contract-signatures", snapshot.ownerId] });
      if (stale()) return;
      if (!res.ok || typeof body?.receiptId !== "string") {
        setError({ message: typeof body?.error === "string" ? body.error : "Signing is unavailable. Nothing is shown as signed.", secret: body?.code === "LATTICE_SECRET_REQUIRED" });
        return;
      }
      setSignedFor({ signature: body, content: snapshot.content, ownerId: snapshot.ownerId });
    } catch {
      if (stale()) return;
      setError({ message: "The connection failed before a result arrived. Press Sign again with the same text to check whether it was recorded; it will not sign twice." });
    } finally { if (!stale()) setSigning(false); }
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-4 sm:px-6">
        <Link href="/nexus-command" aria-label="Back to Nexus Command" className="inline-flex min-h-10 min-w-10 items-center justify-center text-white/40 hover:text-white/70"><ArrowLeft size={16} /></Link>
        <FileText size={15} className="text-cyan-400" />
        <h1 className="text-sm font-bold tracking-wider text-cyan-300">CONTRACT SIGNING · WLS PROOF</h1>
        <span className="text-xs text-white/40">ML-DSA-65 · recorded on the NexusOS chain · checked offline</span>
        <Link href="/wave-agreement" className="ml-auto inline-flex min-h-10 items-center text-xs text-cyan-300 underline" data-testid="link-wave-agreement">Signing with others? Wave Agreement</Link>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <section aria-label="How contract signing works" className="rounded-xl border border-cyan-400/15 bg-cyan-400/[0.03] p-4 sm:p-5">
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => <li key={s.label} className="rounded-lg border border-white/10 p-3">
              <div className="text-xs font-bold text-cyan-300">{i + 1}. {s.label}</div>
              <p className="mt-1 text-xs leading-relaxed text-white/60">{s.desc}</p>
            </li>)}
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-white/50" data-testid="text-contract-scope">
            What this proves: the exact text has not changed since signing, and the key NexusOS holds for your account signed it at the recorded time.
            What it does not prove: legal enforceability, agreement by anyone else, or that you hold the key yourself. Your text is not stored or published —
            only its SHA-256 fingerprint is public, so anyone who already has the same text can match it. There is no fee.
          </p>
        </section>

        <section aria-label="Community Hardware and Governance Charters" className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.03] p-4 sm:p-5" data-testid="section-community-charters">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-300">Open Community Charters — Free to Join</h2>
              <p className="mt-1 text-xs leading-relaxed text-white/60">
                Anyone can read and sign either charter below for free, download their signed <span className="font-mono text-white/80">.wlsproof</span>, and verify it independently offline on{" "}
                <a href="https://wls-verify.live" target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline hover:text-cyan-200">wls-verify.live</a>.
              </p>
            </div>
            {content !== SAMPLE && (
              <button type="button" onClick={() => edit(SAMPLE)} className={`${btn} border-white/15 text-white/60 hover:bg-white/5`} data-testid="button-charter-reset">
                Reset to custom text
              </button>
            )}
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {COMMUNITY_CHARTERS.map((charter) => {
              const active = content === charter.content;
              return (
                <div key={charter.id} className={`flex flex-col justify-between rounded-lg border p-3.5 transition ${active ? "border-emerald-400/50 bg-emerald-400/[0.07]" : "border-white/10 bg-black/30"}`}>
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300/80">{charter.badge}</div>
                    <h3 className="mt-1 text-sm font-bold text-white">{charter.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-white/60">{charter.summary}</p>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => edit(charter.content)}
                      className={`${btn} ${active ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-200" : "border-cyan-400/40 text-cyan-200 hover:bg-cyan-400/10"}`}
                      data-testid={`button-load-${charter.id}`}
                    >
                      <FileText size={13} />
                      {active ? "Loaded in editor below" : "Load charter to sign"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="grid gap-6 lg:grid-cols-5">
          <section className="space-y-3 lg:col-span-3" aria-label="Contract text">
            <div className="overflow-hidden rounded-xl border border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
                <span className="text-[11px] uppercase tracking-widest text-white/50">Contract text</span>
                <label className={`${btn} cursor-pointer border-white/15 text-white/70 hover:bg-white/5`}>
                  <Upload size={13} />Upload text file
                  <input type="file" accept=".txt,.md,text/plain,text/markdown" className="sr-only" onChange={e => void upload(e)} data-testid="input-contract-file" />
                </label>
              </div>
              <textarea className="block w-full resize-y bg-transparent p-4 font-mono text-xs leading-relaxed text-white/80 outline-none"
                rows={16} value={content} onChange={e => edit(e.target.value)} aria-label="Contract text" data-testid="textarea-contract" />
              <div className={`border-t border-white/10 px-4 py-2 text-[11px] ${tooLarge ? "text-rose-300" : "text-white/40"}`}>
                {bytes.toLocaleString()} of {CONTRACT_CONTENT_MAX_BYTES.toLocaleString()} bytes</div>
            </div>

            {isLoading ? <div className="h-14 animate-pulse rounded-xl bg-white/5" />
              : !ownerId ? <div className="rounded-xl border border-white/10 p-4 text-center">
                <Lock size={18} className="mx-auto mb-2 text-white/30" />
                <p className="text-xs text-white/60">Sign in to sign with your account’s key.</p>
                <Link href="/auth" className={`${btn} mt-2 border-white/20 text-white/70`}>Go to sign in</Link>
              </div>
              : <>
                <label className="flex items-start gap-2 text-xs text-white/70">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={consent} onChange={e => setConsent(e.target.checked)} data-testid="checkbox-contract-consent" />
                  I want NexusOS to sign this exact text with the key it holds for my account and record its fingerprint publicly.
                </label>
                <button type="button" onClick={() => void sign()} disabled={signing || !content || tooLarge || !consent}
                  className={`${btn} w-full min-h-12 border-cyan-400/50 text-sm text-cyan-200 hover:bg-cyan-400/10`} data-testid="button-sign">
                  <Shield size={15} />{signing ? "Signing and recording…" : "Sign"}</button>
              </>}
            {error && <div role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/5 p-3 text-xs text-rose-200" data-testid="error-contract-sign">
              <p className="font-bold">{error.secret ? "Signing is not available in this environment" : "Not signed"}</p>
              <p className="mt-1">{error.message}</p>
            </div>}
          </section>

          <section className="space-y-4 lg:col-span-2" aria-label="Signature result">
            {signed && ownerId ? <div className="space-y-3 rounded-xl border border-cyan-400/30 bg-cyan-400/[0.04] p-4" data-testid="result-contract-signature" role="status">
              <div className="flex items-center gap-2 text-sm font-bold text-cyan-200"><CheckCircle size={14} />
                {signed.replayed ? "Already signed — same record returned" : "Signed and recorded"}</div>
              <dl className="space-y-2">
                <Field label="Receipt" value={signed.receiptId} testid="text-contract-receipt" />
                <Field label="Block" value={`#${signed.blockNumber} · ${signed.blockHash}`} testid="text-contract-block" />
                <Field label="Content SHA-256" value={signed.contentHash} testid="text-contract-hash" />
                <Field label="Signer key fingerprint" value={signed.signerKeyId} testid="text-contract-signer" />
                <Field label="Signed" value={`${signed.signedAt} · ${signed.scheme} · operator-custodial key`} />
              </dl>
              <EvidenceButtons ownerId={ownerId} receiptId={signed.receiptId} />
              <p className="text-[11px] leading-relaxed text-white/50">Keep both files together. Check them in the WLS Verifier, then compare with the Explorer record once you are online.</p>
            </div>
            : <div className="rounded-xl border border-white/10 p-6 text-center text-xs text-white/40">
              <Shield size={24} className="mx-auto mb-2 text-white/20" />The signature, block and download links appear here after signing.</div>}

            {ownerId && <div className="rounded-xl border border-white/10 p-4" data-testid="list-my-contract-signatures">
              <h2 className="text-[11px] uppercase tracking-widest text-white/50">My signatures</h2>
              {mine.isLoading ? <div className="mt-2 h-10 animate-pulse rounded bg-white/5" />
                : mine.isError ? <p role="alert" className="mt-2 text-xs text-rose-300">{mine.error instanceof Error ? mine.error.message : "Unavailable."}</p>
                : !mine.data?.items.length ? <p className="mt-2 text-xs text-white/40">None yet.</p>
                : <ul className="mt-2 space-y-3">{mine.data.items.map(item => <li key={item.receiptId} className="space-y-2 border-t border-white/5 pt-2">
                  <p className="break-all font-mono text-[11px] text-white/60">#{item.blockNumber} · {item.signedAt.slice(0, 19).replace("T", " ")} · {item.contentHash.slice(0, 16)}…</p>
                  <EvidenceButtons ownerId={ownerId} receiptId={item.receiptId} />
                </li>)}</ul>}
            </div>}

            <LegacyPanel />
          </section>
        </div>
      </main>
    </div>
  );
}
