import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ArrowLeft, CheckCircle, Circle, ExternalLink, FileKey2, FileSignature, GitCompare, Link2, Lock, MessageSquare,
  Plus, Send, Shield, Upload, UserPlus, Waves, X,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import { LaunchReviewedBuild } from "@/components/launch-reviewed-build";
import { bandFor } from "@shared/wls-band-rule";
import {
  AGREEMENT_COMMENT_MAX, AGREEMENT_DOES_NOT_PROVE, AGREEMENT_MAX_CHARACTERS, AGREEMENT_MAX_PARTICIPANTS, AGREEMENT_NOTE_MAX,
  AGREEMENT_PROOF_PROFILE, AGREEMENT_PROVES, AGREEMENT_TITLE_MAX, agreementAnchorNm, agreementCharacters, agreementLineDiff,
  agreementTextProblem, prepareAgreementProof, type AgreementProofBundle, type AgreementProofPlan,
} from "@shared/wave-agreement";

/**
 * Wave Agreement: one guided page that joins the Encoder (live wavelength),
 * Contract Signing (each participant's key flow) and the Photonic Ledger idea
 * (anchor-linked chain), for two or more registered people. No fees.
 */
const ROOT = "/api/wave-agreements";
const btn = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-medium transition disabled:opacity-40";
const card = "rounded-xl border border-white/10 bg-white/[0.02] p-4";

type Eligibility = { registered: boolean; waveAddress: string | null; username: string | null };
type Summary = { id: string; title: string; status: "drafting" | "final"; currentVersion: number; participants: number; signed: number;
  signedByMe: boolean; newVersion: boolean; createdAt: string; finalisedAt: string | null };
type Detail = {
  id: string; title: string; status: "drafting" | "final"; currentVersion: number; finalVersion: number | null; createdAt: string;
  finalisedAt: string | null; lastSeenVersion: number; signatureClearingPending?: boolean; me: { username: string; waveAddress: string };
  participants: { username: string; waveAddress: string; role: string; isMe: boolean; signature: "signed" | "pending" | "unsigned"; signedAt: string | null; chainPosition: number | null }[];
  versions: { version: number; kind: string; note: string; author: string; content: string; contentHash: string; characters: number; anchorNm: number; createdAt: string }[];
  comments: { id: string; version: number; author: string; body: string; createdAt: string }[];
  signatureHistory: { version: number; username: string; signedAt: string; cleared: boolean; clearedAt: string | null; receiptId?: string }[];
  myLink: { position: number; version: number; contentHash: string; anchorNm: number; previousAnchorNm: number | null; previousLinkHash: string; linkHash: string; linkedAt: string } | null;
};

type AgentPrompt = { id: string; subject: "wave_agreement"; agreementId: string; version: number;
  code: "review_new_version" | "sign_pending" | "signatures_cleared"; reminders: number; maxReminders: number; mergedEvents: number; updatedAt: string };
const PROMPT_TEXT: Record<AgentPrompt["code"], (v: number) => string> = {
  review_new_version: v => `Version ${v} is ready. Review what changed, then sign if you agree.`,
  sign_pending: v => `Your signature on version ${v} is still needed.`,
  signatures_cleared: v => `The text changed to version ${v}, so your earlier signature no longer counts. Review and sign again if you agree.`,
};

/**
 * Prompts from the Agreement Agent. They only point to work that needs this
 * person; the agent never signs or approves anything for them.
 */
function NeedsYou({ ownerId, items, onOpen }: { ownerId: string; items: Summary[]; onOpen: (id: string) => void }) {
  const queryClient = useQueryClient();
  const prompts = useQuery<{ prompts: AgentPrompt[] }>({ queryKey: ["agent-prompts", ownerId], retry: false, refetchInterval: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/agent-prompts", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) throw new Error("Your prompts are unavailable right now.");
      return res.json();
    } });
  const [error, setError] = useState<string | null>(null);
  const titles = new Map(items.map(a => [a.id, a.title]));
  const open = (prompts.data?.prompts ?? []).filter(p => titles.has(p.agreementId));
  if (prompts.isError) return <p className="text-xs text-white/50" data-testid="text-agent-prompts-unavailable">Reminders are unavailable right now; your agreements below are unaffected.</p>;
  if (!open.length) return null;
  async function dismiss(id: string) {
    setError(null);
    const res = await fetch(`/api/agent-prompts/${id}/dismiss`, { method: "POST", credentials: "same-origin" }).catch(() => null);
    if (!res?.ok) { setError("That reminder could not be dismissed. Try again."); return; }
    void queryClient.invalidateQueries({ queryKey: ["agent-prompts", ownerId] });
  }
  return <section className={`${card} border-cyan-300/30`} aria-label="Needs you" data-testid="section-agent-prompts">
    <h2 className="text-xs font-bold uppercase tracking-wider text-cyan-200">Needs you</h2>
    <p className="mt-1 text-[11px] text-white/50">From the Agreement Agent. It only reminds you; signing is always your own step.</p>
    <ul className="mt-2 space-y-2">{open.map(p => <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2" data-testid={`agent-prompt-${p.agreementId}`}>
      <span className="text-xs text-white/80"><span className="font-semibold text-white">{titles.get(p.agreementId)}</span> — {PROMPT_TEXT[p.code](p.version)}
        {p.reminders > 0 && <span className="ml-1 text-white/40">(reminder {p.reminders} of {p.maxReminders})</span>}</span>
      <span className="flex gap-2">
        <button type="button" onClick={() => onOpen(p.agreementId)} className={`${btn} border-cyan-400/50 text-cyan-200`}>Open</button>
        <button type="button" onClick={() => void dismiss(p.id)} className={`${btn} border-white/15 text-white/60`} aria-label={`Stop reminders for ${titles.get(p.agreementId)} version ${p.version}`}>Stop reminders</button>
      </span></li>)}</ul>
    {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
  </section>;
}

async function api<T>(ownerId: string, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(ROOT + path, {
    method: init?.method ?? "GET", credentials: "same-origin", cache: "no-store",
    headers: { "X-Monetary-Owner": ownerId, ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof body?.error === "string" ? body.error : "The request could not be completed.");
  return body as T;
}

const STEPS = ["Write", "Choose people", "Discuss & amend", "Everyone signs", "Prove"] as const;
function Stepper({ active }: { active: number }) {
  return <ol className="grid grid-cols-5 gap-1" aria-label="Agreement steps" data-testid="agreement-steps">
    {STEPS.map((label, i) => <li key={label} aria-current={i === active ? "step" : undefined}
      className={`rounded-md border px-1.5 py-2 text-center text-[10px] sm:text-xs ${i < active ? "border-emerald-400/30 text-emerald-200" : i === active ? "border-cyan-300/60 bg-cyan-300/10 text-cyan-100" : "border-white/10 text-white/40"}`}>
      <span className="block font-bold">{i + 1}</span>{label}</li>)}
  </ol>;
}

function Prompt({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-cyan-300/20 bg-cyan-300/[0.05] px-3 py-2 text-xs leading-relaxed text-cyan-100" role="note">{children}</p>;
}

function Wavelength({ text }: { text: string }) {
  const chars = agreementCharacters(text);
  if (!text) return <p className="text-[11px] text-white/40">The wavelength appears as you type.</p>;
  const nm = agreementAnchorNm(text);
  const band = bandFor(nm);
  return <div className="flex flex-wrap items-center gap-3 text-[11px] text-white/60" data-testid="text-live-wavelength" aria-live="polite">
    <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: band.color }} />
      <span className="font-mono text-white/90">{nm.toFixed(3)} nm</span></span>
    <span>{band.name} band</span>
    <span className={chars > AGREEMENT_MAX_CHARACTERS ? "text-rose-300" : ""}>{chars.toLocaleString("en")} / {AGREEMENT_MAX_CHARACTERS.toLocaleString("en")} characters</span>
  </div>;
}

async function readUpload(event: ChangeEvent<HTMLInputElement>): Promise<string> {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = "";
  if (!file) throw new Error("");
  if (!/\.(txt|md)$/i.test(file.name)) throw new Error("Upload a .txt or .md text file.");
  if (file.size > 32 * 1024) throw new Error("This file is too large for an agreement (4,096 characters maximum).");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error("Only UTF-8 text files can be used."); }
}

function Scope() {
  return <section className={`${card} border-amber-300/20`} aria-label="What a Wave Agreement proves" data-testid="text-agreement-scope">
    <h2 className="text-xs font-bold uppercase tracking-wider text-amber-200/90">What this does and does not prove</h2>
    <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-white/65">
      <li>It proves every participant's account signed the <strong>same exact text</strong>: each signature binds the text's SHA-256 fingerprint, and changing a single character clears every signature.</li>
      <li>It is <strong>not</strong> legal enforceability, and it is not proof that a person holds their own key: NexusOS holds the signing key for each account (custodial).</li>
      <li>Agreements are private to their participants but <strong>not end-to-end encrypted</strong>: NexusOS stores the text so participants can read it. Public records show only fingerprints, times and receipts.</li>
      <li>Everything here is free. No money, wallet or fee is involved.</li>
    </ul>
  </section>;
}

function NewAgreement({ ownerId, me, onCreated }: { ownerId: string; me: Eligibility; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [recipients, setRecipients] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const problem = text ? agreementTextProblem(text) : null;
  const step = !text.trim() ? 0 : !recipients.length ? 1 : 2;
  async function create() {
    setSaving(true); setError("");
    try { const { id } = await api<{ id: string }>(ownerId, "", { method: "POST", body: { title, content: text, recipients } }); onCreated(id); }
    catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  return <section className="space-y-4" aria-label="Start an agreement" data-testid="section-new-agreement">
    <Stepper active={step} />
    <div className={card}>
      <h2 className="text-sm font-bold text-cyan-200">1 · Write, paste or upload the agreement</h2>
      <Prompt>Write the terms in your own words, paste them, or upload a .txt or .md file. Every character, space and line break is part of what everyone signs.</Prompt>
      <label className="mt-3 block text-[11px] text-white/50">Title
        <input value={title} maxLength={AGREEMENT_TITLE_MAX} onChange={e => setTitle(e.target.value)} placeholder="For example: Shared garden roster"
          className="mt-1 min-h-11 w-full rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-white outline-none focus:border-cyan-300/50" data-testid="input-agreement-title" /></label>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-white/50">Agreement text</span>
        <label className={`${btn} cursor-pointer border-white/15 text-white/70 hover:bg-white/5`}><Upload size={13} />Upload .txt or .md
          <input type="file" accept=".txt,.md,text/plain,text/markdown" className="sr-only" data-testid="input-agreement-file"
            onChange={e => void readUpload(e).then(t => { setText(t); setError(""); }).catch(err => { if ((err as Error).message) setError((err as Error).message); })} /></label>
      </div>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={10} aria-label="Agreement text"
        className="mt-2 block w-full resize-y rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-xs leading-relaxed text-white/85 outline-none focus:border-cyan-300/50" data-testid="textarea-agreement" />
      <div className="mt-2"><Wavelength text={text} /></div>
      {problem && <p role="alert" className="mt-2 text-xs text-rose-300">{problem}</p>}
    </div>

    <div className={card}>
      <h2 className="text-sm font-bold text-cyan-200">2 · Choose who agrees with you</h2>
      <Prompt>Pick each person from the directory of registered wave addresses. People who have not registered a public wave address are not listed and cannot be chosen — ask them to register at <Link href="/wnsp-bridge" className="underline">WNSP Bridge</Link> first, then pick them here.</Prompt>
      <p className="mt-2 text-[11px] text-white/50">You take part as <span className="font-mono text-white/80">{me.username} · {me.waveAddress}</span>. Up to {AGREEMENT_MAX_PARTICIPANTS - 1} other people.</p>
      <ul className="mt-2 space-y-2" aria-label="Chosen participants">
        {recipients.map(address => <li key={address} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-3 py-2">
          <span className="break-all font-mono text-xs text-white/80">{address}</span>
          <button type="button" onClick={() => setRecipients(r => r.filter(x => x !== address))} className={`${btn} min-w-11 border-white/10 text-white/60`} aria-label={`Remove ${address}`}><X size={13} /></button>
        </li>)}
      </ul>
      {recipients.length < AGREEMENT_MAX_PARTICIPANTS - 1 && <div className="mt-2">
        <WaveRecipientPicker isAuthenticated accountKey={ownerId} excludeUsername={me.username ?? undefined} buttonLabel="Choose from directory"
          onSelect={address => setRecipients(r => r.includes(address) ? r : [...r, address])} /></div>}
    </div>

    <div className={card}>
      <h2 className="text-sm font-bold text-cyan-200">3 · Share the draft</h2>
      <Prompt>Sharing creates version 1. Everyone you chose can then read it, comment and propose amendments. Nothing is signed yet.</Prompt>
      <button type="button" disabled={saving || !title.trim() || !!agreementTextProblem(text) || !recipients.length} onClick={() => void create()}
        className={`${btn} mt-3 w-full min-h-12 border-cyan-400/50 text-sm text-cyan-200 hover:bg-cyan-400/10`} data-testid="button-create-agreement">
        <Send size={15} />{saving ? "Sharing…" : "Share draft with participants"}</button>
      {error && <p role="alert" className="mt-2 text-xs text-rose-300" data-testid="error-create-agreement">{error}</p>}
    </div>
  </section>;
}

function Diff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => agreementLineDiff(before, after), [before, after]);
  return <pre className="max-h-80 overflow-auto rounded-lg border border-white/10 bg-black/40 p-2 text-[11px] leading-relaxed" data-testid="agreement-diff">
    {lines.map((l, i) => <div key={i} className={l.kind === "added" ? "bg-emerald-400/10 text-emerald-200" : l.kind === "removed" ? "bg-rose-400/10 text-rose-200 line-through" : "text-white/60"}>
      {l.kind === "added" ? "+ " : l.kind === "removed" ? "− " : "  "}{l.text || " "}</div>)}
  </pre>;
}

async function downloadContract(ownerId: string, receiptId: string, file: "portable-proof" | "block-link") {
  const res = await fetch(`/api/wls/contract-signatures/${encodeURIComponent(receiptId)}/${file}`, {
    headers: { "X-Monetary-Owner": ownerId }, credentials: "same-origin", cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  const text = file === "portable-proof" ? body?.proof : body?.link;
  if (!res.ok || typeof text !== "string") throw new Error(typeof body?.error === "string" ? body.error : "The signed file could not be prepared.");
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = file === "portable-proof" ? `wave-agreement-signature-${receiptId.slice(0, 8)}.wlsproof` : `wave-agreement-block-link-${receiptId.slice(0, 8)}.wlslink`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function ProofSection({ ownerId, detail }: { ownerId: string; detail: Detail }) {
  const bundle = useQuery<AgreementProofBundle & { myReceiptId: string }>({
    queryKey: ["wave-agreement-proof", ownerId, detail.id], retry: false,
    queryFn: () => api(ownerId, `/${detail.id}/proof-bundle`),
  });
  const [plan, setPlan] = useState<AgreementProofPlan | null>(null);
  useEffect(() => {
    let live = true;
    setPlan(null);
    if (bundle.data) void prepareAgreementProof(bundle.data)
      .then(p => { if (live) setPlan(p); })
      .catch(() => { if (live) setPlan({ ok: false, reason: "This browser could not check the agreement fingerprint, so no proof is offered." }); });
    return () => { live = false; };
  }, [bundle.data]);
  const [fileError, setFileError] = useState("");
  const get = (file: "portable-proof" | "block-link") => { setFileError(""); void downloadContract(ownerId, bundle.data!.myReceiptId, file).catch(e => setFileError((e as Error).message)); };
  return <div className={`${card} space-y-3 border-emerald-300/25`} data-testid="section-agreement-proof">
    <h2 className="text-sm font-bold text-emerald-200">5 · Prove it</h2>
    <Prompt>Everyone signed version {detail.finalVersion}. Export one WLS proof that covers the final text's fingerprint, every signature and each person's place in their chain. Then check it in WLS Verifier with <strong>Verify proof</strong> and <strong>Run and compare</strong>.</Prompt>
    {detail.myLink && <dl className="grid gap-2 text-[11px] sm:grid-cols-2" data-testid="agreement-my-link">
      <div className="rounded-lg border border-white/10 px-3 py-2"><dt className="text-white/40">Your chain position</dt><dd className="font-mono text-white/85">#{detail.myLink.position}</dd></div>
      <div className="rounded-lg border border-white/10 px-3 py-2"><dt className="text-white/40">Anchor (previous)</dt><dd className="font-mono text-white/85">{detail.myLink.anchorNm.toFixed(3)} nm ({detail.myLink.previousAnchorNm === null ? "first link" : `${detail.myLink.previousAnchorNm.toFixed(3)} nm`})</dd></div>
      <div className="rounded-lg border border-white/10 px-3 py-2 sm:col-span-2"><dt className="text-white/40">Link fingerprint</dt><dd className="break-all font-mono text-white/85">{detail.myLink.linkHash}</dd></div>
    </dl>}
    <p className="text-[11px] leading-relaxed text-white/55"><strong className="text-white/80">What the proof shows.</strong> {AGREEMENT_PROVES}</p>
    <p className="text-[11px] leading-relaxed text-white/55"><strong className="text-white/80">What it does not show.</strong> {AGREEMENT_DOES_NOT_PROVE}</p>
    <p className="text-[11px] leading-relaxed text-white/55">Preview pilot: proofs are signed by the Preview pilot key, so they verify in the Preview copy of WLS Verifier. The independent verifier at wls-verify.live does not accept them yet.</p>
    {bundle.isLoading ? <div className="h-12 animate-pulse rounded bg-white/5" />
      : bundle.isError ? <p role="alert" className="text-xs text-rose-300">{(bundle.error as Error).message}</p>
      : plan && !plan.ok ? <p role="status" className="text-xs text-amber-300" data-testid="agreement-proof-unavailable">{plan.reason}</p>
      : plan && plan.ok ? <LaunchReviewedBuild snapshot={{ profile: AGREEMENT_PROOF_PROFILE, source: plan.source, program: plan.program }} unavailable="" />
      : null}
    {bundle.data && <div className="space-y-2 border-t border-white/10 pt-3">
      <p className="text-[11px] text-white/55">Your own signature's ML-DSA-65 check: download your contract .wlsproof and block link and verify them in WLS Verifier.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${btn} border-cyan-400/40 text-cyan-200`} onClick={() => get("portable-proof")} data-testid="button-agreement-signature-proof"><FileKey2 size={13} />My signature .wlsproof</button>
        <button type="button" className={`${btn} border-cyan-400/40 text-cyan-200`} onClick={() => get("block-link")}><Link2 size={13} />Block link</button>
        <a className={`${btn} border-cyan-400/40 text-cyan-200`} href="/wls-verifier/" target="_blank" rel="noopener noreferrer"><ExternalLink size={13} />WLS Verifier</a>
      </div>
      {fileError && <p role="alert" className="text-xs text-rose-300">{fileError}</p>}
    </div>}
  </div>;
}

function AgreementView({ ownerId, id, onBack }: { ownerId: string; id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const detail = useQuery<Detail>({ queryKey: ["wave-agreement", ownerId, id], retry: false, queryFn: () => api(ownerId, `/${id}`), refetchInterval: 20_000 });
  const [selected, setSelected] = useState<number | null>(null);
  const [amending, setAmending] = useState(false);
  // The version the amendment was written against; a newer version must be reviewed first.
  const [amendBase, setAmendBase] = useState(0);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const d = detail.data;
  useEffect(() => { setConsent(false); }, [d?.currentVersion]);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["wave-agreement", ownerId, id] });
    void queryClient.invalidateQueries({ queryKey: ["wave-agreements", ownerId] });
  };
  async function act(kind: string, work: () => Promise<string>) {
    setBusy(kind); setMessage(null);
    try { setMessage({ error: false, text: await work() }); }
    catch (e) { setMessage({ error: true, text: (e as Error).message }); }
    finally { setBusy(null); refresh(); }
  }
  if (detail.isLoading) return <div className="h-40 animate-pulse rounded-xl bg-white/5" />;
  if (detail.isError || !d) return <div className={card}><p role="alert" className="text-xs text-rose-300">{(detail.error as Error)?.message ?? "Unavailable."}</p>
    <button type="button" onClick={onBack} className={`${btn} mt-2 border-white/15 text-white/70`}>Back</button></div>;
  const current = d.versions.at(-1)!;
  const shown = d.versions.find(v => v.version === (selected ?? d.currentVersion)) ?? current;
  const previous = d.versions.find(v => v.version === shown.version - 1);
  const mine = d.participants.find(p => p.isMe)!;
  const allSigned = d.participants.filter(p => p.signature === "signed").length;
  const step = d.status === "final" ? 4 : allSigned ? 3 : 2;
  const cleared = d.signatureHistory.filter(s => s.cleared);
  const draftProblem = amending ? agreementTextProblem(draft) : null;

  return <section className="space-y-4" aria-label={`Agreement ${d.title}`} data-testid="section-agreement-detail">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={onBack} className={`${btn} border-white/15 text-white/70`}><ArrowLeft size={13} />All agreements</button>
      <h2 className="text-base font-bold text-white" data-testid="text-agreement-title">{d.title}</h2>
      <span className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wider ${d.status === "final" ? "border-emerald-300/40 text-emerald-200" : "border-cyan-300/40 text-cyan-200"}`} data-testid="text-agreement-status">
        {d.status === "final" ? `Final · version ${d.finalVersion}` : `Drafting · version ${d.currentVersion}`}</span>
    </div>
    <Stepper active={step} />
    {d.lastSeenVersion > 0 && d.lastSeenVersion < d.currentVersion && <Prompt>New since your last visit: version {d.currentVersion}. Review what changed below before signing.</Prompt>}
    {d.signatureClearingPending && <Prompt><span data-testid="text-signature-clearing-pending">Earlier signatures no longer count because the text changed. The Agreement Agent is clearing them now.</span></Prompt>}

    <div className={card}>
      <h3 className="text-xs font-bold uppercase tracking-wider text-white/60">Participants</h3>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="list-agreement-participants">
        {d.participants.map(p => <li key={p.waveAddress} className="flex items-start gap-2 rounded-lg border border-white/10 px-3 py-2">
          {p.signature === "signed" ? <CheckCircle size={15} className="mt-0.5 text-emerald-300" /> : <Circle size={15} className="mt-0.5 text-white/30" />}
          <div className="min-w-0"><div className="text-sm text-white/90">{p.username}{p.isMe ? " (you)" : ""}</div>
            <div className="break-all font-mono text-[10px] text-white/45">{p.waveAddress}</div>
            <div className="text-[11px] text-white/55">{p.signature === "signed" ? `Signed version ${d.status === "final" ? d.finalVersion : d.currentVersion}` : p.signature === "pending" ? "Signing…" : `Not yet signed version ${d.currentVersion}`}{p.chainPosition ? ` · chain #${p.chainPosition}` : ""}</div></div>
        </li>)}
      </ul>
      {cleared.length > 0 && <p className="mt-2 text-[11px] text-amber-200/80" data-testid="text-cleared-signatures">
        {cleared.length} earlier signature{cleared.length === 1 ? " was" : "s were"} cleared because the text changed after signing. The earlier signing records remain on the chain but no longer count for this agreement.</p>}
    </div>

    <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-white/60">Version {shown.version}{shown.version === d.currentVersion ? " (current)" : ""}</h3>
        <label className="text-[11px] text-white/50">Version
          <select value={shown.version} onChange={e => setSelected(Number(e.target.value))} className="ml-2 min-h-11 rounded-lg border border-white/10 bg-black px-2 text-xs text-white" data-testid="select-agreement-version">
            {d.versions.map(v => <option key={v.version} value={v.version}>v{v.version} · {v.kind === "draft" ? "first draft" : "amendment"} by {v.author}</option>)}
          </select></label>
      </div>
      <p className="mt-1 text-[11px] text-white/50">{shown.kind === "draft" ? "First draft" : "Amendment"} by {shown.author} · {shown.createdAt.slice(0, 16).replace("T", " ")}{shown.note ? ` · “${shown.note}”` : ""}</p>
      <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-xs leading-relaxed text-white/85" data-testid="text-agreement-content">{shown.content}</pre>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-white/55">
        <span className="font-mono">{shown.anchorNm.toFixed(3)} nm · {bandFor(shown.anchorNm).name}</span>
        <span className="break-all font-mono">SHA-256 {shown.contentHash}</span>
      </div>
      {previous && <details className="mt-3" open={shown.version === d.currentVersion}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs text-cyan-200"><GitCompare size={13} />What changed from version {previous.version}</summary>
        <Diff before={previous.content} after={shown.content} />
      </details>}
    </div>

    {d.status === "drafting" && <div className={card}>
      <h3 className="text-sm font-bold text-cyan-200">3 · Discuss and amend</h3>
      <Prompt>Comment on the text, or propose an amendment. An amendment becomes a new version for everyone; earlier versions are kept and nothing is overwritten. Any amendment clears every signature, so everyone signs again.</Prompt>
      {!amending ? <button type="button" onClick={() => { setAmending(true); setAmendBase(d.currentVersion); setDraft(current.content); setNote(""); }} className={`${btn} mt-3 border-cyan-400/40 text-cyan-200`} data-testid="button-start-amendment"><Plus size={13} />Propose an amendment</button>
        : <div className="mt-3 space-y-2">
          <div className="flex justify-end"><label className={`${btn} cursor-pointer border-white/15 text-white/70`}><Upload size={13} />Upload .txt or .md
            <input type="file" accept=".txt,.md,text/plain,text/markdown" className="sr-only" onChange={e => void readUpload(e).then(setDraft).catch(err => { if ((err as Error).message) setMessage({ error: true, text: (err as Error).message }); })} /></label></div>
          <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={10} aria-label="Amended text" className="block w-full resize-y rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-xs text-white/85 outline-none focus:border-cyan-300/50" data-testid="textarea-amendment" />
          <Wavelength text={draft} />
          {amendBase !== d.currentVersion && <p role="alert" className="text-xs text-amber-300" data-testid="text-amendment-stale">
            Version {d.currentVersion} was added while you were editing (you started from version {amendBase}). Copy your changes, cancel, review version {d.currentVersion}, then propose your amendment again. Nothing will be overwritten.</p>}
          {draft !== current.content && !draftProblem && <Diff before={current.content} after={draft} />}
          {draftProblem && <p role="alert" className="text-xs text-rose-300">{draftProblem}</p>}
          <input value={note} maxLength={AGREEMENT_NOTE_MAX} onChange={e => setNote(e.target.value)} placeholder="Why this change? (optional)" className="min-h-11 w-full rounded-lg border border-white/10 bg-white/5 px-3 text-xs text-white outline-none" data-testid="input-amendment-note" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy !== null || !!draftProblem || draft === current.content || amendBase !== d.currentVersion} className={`${btn} border-cyan-400/50 text-cyan-200`} data-testid="button-submit-amendment"
              onClick={() => void act("amend", async () => { const r = await api<{ version: number; signaturesToClear: number }>(ownerId, `/${id}/amendments`, { method: "POST", body: { baseVersion: amendBase, content: draft, note } });
                setAmending(false); setSelected(null); return `Version ${r.version} shared. The Agreement Agent will tell the other participants.${r.signaturesToClear ? ` ${r.signaturesToClear} earlier signature(s) no longer count and are being cleared; everyone signs again.` : ""}`; })}>
              <Send size={13} />{busy === "amend" ? "Sharing…" : `Share as version ${amendBase + 1}`}</button>
            <button type="button" onClick={() => setAmending(false)} className={`${btn} border-white/15 text-white/60`}>Cancel</button>
          </div>
        </div>}
    </div>}

    <div className={card}>
      <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white/60"><MessageSquare size={13} />Comments</h3>
      <ul className="mt-2 space-y-2" data-testid="list-agreement-comments">
        {d.comments.length ? d.comments.map(c => <li key={c.id} className="rounded-lg border border-white/10 px-3 py-2">
          <div className="text-[11px] text-white/45">{c.author} · on version {c.version} · {c.createdAt.slice(0, 16).replace("T", " ")}</div>
          <p className="mt-1 whitespace-pre-wrap text-xs text-white/80">{c.body}</p></li>)
          : <li className="text-xs text-white/40">No comments yet.</li>}
      </ul>
      <div className="mt-3 space-y-2">
        <textarea value={comment} maxLength={AGREEMENT_COMMENT_MAX} onChange={e => setComment(e.target.value)} rows={2} placeholder={`Comment on version ${shown.version}`} aria-label="Comment"
          className="block w-full rounded-lg border border-white/10 bg-white/5 p-2 text-xs text-white outline-none focus:border-cyan-300/50" data-testid="textarea-agreement-comment" />
        <button type="button" disabled={busy !== null || !comment.trim()} className={`${btn} border-white/20 text-white/75`} data-testid="button-add-comment"
          onClick={() => void act("comment", async () => { await api(ownerId, `/${id}/comments`, { method: "POST", body: { version: shown.version, body: comment } }); setComment(""); return "Comment added."; })}>
          <MessageSquare size={13} />{busy === "comment" ? "Posting…" : "Post comment"}</button>
      </div>
    </div>

    {d.status === "drafting" && <div className={card}>
      <h3 className="text-sm font-bold text-cyan-200">4 · Sign version {d.currentVersion}</h3>
      {mine.signature === "signed"
        ? <Prompt>You signed version {d.currentVersion}. Waiting for {d.participants.length - allSigned} more {d.participants.length - allSigned === 1 ? "person" : "people"}. If anyone amends the text, your signature is cleared and you will be asked to sign again.</Prompt>
        : <>
          <Prompt>Read version {d.currentVersion} above in full. Signing uses the same contract-signing flow as Contract Signing: NexusOS signs this text's fingerprint with the key it holds for your account and records a zero-value block. The agreement becomes final only when everyone has signed this same version.</Prompt>
          <label className="mt-3 flex min-h-11 items-start gap-2 text-xs text-white/75">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={consent} onChange={e => setConsent(e.target.checked)} data-testid="checkbox-agreement-consent" />
            I have read version {d.currentVersion} and want NexusOS to sign this exact text with the key it holds for my account and record its fingerprint publicly.
          </label>
          <button type="button" disabled={busy !== null || !consent} className={`${btn} mt-2 w-full min-h-12 border-cyan-400/50 text-sm text-cyan-200 hover:bg-cyan-400/10`} data-testid="button-sign-agreement"
            onClick={() => void act("sign", async () => { const r = await api<{ finalised: boolean; counted: boolean }>(ownerId, `/${id}/sign`, { method: "POST", body: { version: d.currentVersion, consent: true } });
              return r.finalised ? "Signed. Everyone has now signed — the agreement is final." : r.counted ? "Signed. Waiting for the other participants." : "Signed, but the text changed meanwhile, so this signature does not count. Review the new version."; })}>
            <FileSignature size={15} />{busy === "sign" ? "Signing and recording…" : `Sign version ${d.currentVersion}`}</button>
        </>}
    </div>}

    {message && <p role={message.error ? "alert" : "status"} className={`rounded-lg border p-3 text-xs ${message.error ? "border-rose-400/30 text-rose-200" : "border-emerald-400/30 text-emerald-200"}`} data-testid="agreement-message">{message.text}</p>}

    {d.status === "final" && <ProofSection ownerId={ownerId} detail={d} />}
  </section>;
}

export default function WaveAgreementPage() {
  const { user, isAuthenticated, isLoading } = useAuth();
  const ownerId = isAuthenticated && user?.id ? String(user.id) : null;
  const [view, setView] = useState<{ kind: "list" } | { kind: "new" } | { kind: "agreement"; id: string }>({ kind: "list" });
  const queryClient = useQueryClient();
  useEffect(() => { setView({ kind: "list" }); }, [ownerId]);
  const eligibility = useQuery<Eligibility>({ queryKey: ["wave-agreement-eligibility", ownerId], enabled: !!ownerId, retry: false,
    queryFn: () => api(ownerId!, "/eligibility") });
  const list = useQuery<{ items: Summary[] }>({ queryKey: ["wave-agreements", ownerId], enabled: !!ownerId, retry: false,
    queryFn: () => api(ownerId!, ""), refetchInterval: 30_000 });

  return <div className="min-h-screen bg-black text-white">
    <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-4 sm:px-6">
      <Link href="/nexus-command" aria-label="Back to Nexus Command" className="inline-flex min-h-11 min-w-11 items-center justify-center text-white/40 hover:text-white/70"><ArrowLeft size={16} /></Link>
      <Waves size={16} className="text-cyan-400" />
      <h1 className="text-sm font-bold tracking-wider text-cyan-300">WAVE AGREEMENT</h1>
      <span className="text-xs text-white/40">Draft together · sign the same text · prove it in WLS · free</span>
    </header>
    <main className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <p className="text-sm leading-relaxed text-white/70">Agree on the same words with other registered people. Write or upload the text, watch its wavelength form, choose people from the directory, discuss and amend together, then everyone signs the exact same final version and each of you keeps a linked, provable record.
        Built from the <Link href="/encoding-lab" className="text-cyan-300 underline">Encoder</Link>, <Link href="/spectral-contracts" className="text-cyan-300 underline">Contract Signing</Link> and the <Link href="/photonic-ledger" className="text-cyan-300 underline">Photonic Ledger</Link>.</p>
      <Scope />
      {isLoading ? <div className="h-20 animate-pulse rounded-xl bg-white/5" />
        : !ownerId ? <div className={`${card} text-center`}><Lock size={18} className="mx-auto mb-2 text-white/30" />
          <p className="text-xs text-white/60">Sign in to start or join an agreement.</p>
          <Link href="/auth" className={`${btn} mt-2 border-white/20 text-white/70`}>Go to sign in</Link></div>
        : eligibility.isLoading ? <div className="h-20 animate-pulse rounded-xl bg-white/5" />
        : eligibility.isError ? <p role="alert" className="text-xs text-rose-300">{(eligibility.error as Error).message}</p>
        : view.kind === "new" && eligibility.data?.registered ? <>
          <button type="button" onClick={() => setView({ kind: "list" })} className={`${btn} border-white/15 text-white/70`}><ArrowLeft size={13} />All agreements</button>
          <NewAgreement ownerId={ownerId} me={eligibility.data!} onCreated={id => { void queryClient.invalidateQueries({ queryKey: ["wave-agreements", ownerId] }); setView({ kind: "agreement", id }); }} />
        </>
        : view.kind === "agreement" ? <AgreementView ownerId={ownerId} id={view.id} onBack={() => setView({ kind: "list" })} />
        : <section className="space-y-3" aria-label="My agreements">
          {!eligibility.data?.registered && <div className={`${card} border-amber-300/30`} data-testid="prompt-register-wave-address">
            <h2 className="flex items-center gap-2 text-sm font-bold text-amber-200"><UserPlus size={15} />Register a wave address to start an agreement</h2>
            <p className="mt-2 text-xs leading-relaxed text-white/65">Only people with a registered public wave address can start an agreement or be chosen for one. Registering is free. Register one at WNSP Bridge, then come back here.</p>
            <Link href="/wnsp-bridge" className={`${btn} mt-3 border-amber-300/40 text-amber-100`}>Register at WNSP Bridge</Link>
          </div>}
          {list.data?.items.length ? <NeedsYou ownerId={ownerId} items={list.data.items} onOpen={id => setView({ kind: "agreement", id })} /> : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white/60">My agreements</h2>
            <button type="button" disabled={!eligibility.data?.registered} onClick={() => setView({ kind: "new" })} className={`${btn} border-cyan-400/50 text-cyan-200`} data-testid="button-new-agreement"><Plus size={13} />Start an agreement</button>
          </div>
          {list.isLoading ? <div className="h-16 animate-pulse rounded-xl bg-white/5" />
            : list.isError ? <p role="alert" className="text-xs text-rose-300">{(list.error as Error).message}</p>
            : !list.data?.items.length ? <div className={`${card} text-center text-xs text-white/50`}><Shield size={22} className="mx-auto mb-2 text-white/20" />No agreements yet. Start one, or ask someone to choose you from the directory.</div>
            : <ul className="space-y-2" data-testid="list-agreements">{list.data.items.map(a => <li key={a.id}>
              <button type="button" onClick={() => setView({ kind: "agreement", id: a.id })} className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 px-4 py-3 text-left hover:border-cyan-300/40">
                <span className="text-sm text-white/90">{a.title}{a.newVersion && <span className="ml-2 rounded-full bg-cyan-300/20 px-2 py-0.5 text-[10px] text-cyan-100">New version</span>}</span>
                <span className="text-[11px] text-white/50">{a.status === "final" ? "Final" : `v${a.currentVersion} · ${a.signed}/${a.participants} signed${a.signedByMe ? "" : " · your signature needed"}`}</span>
              </button></li>)}</ul>}
        </section>}
    </main>
  </div>;
}
