import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { Link } from "wouter";
import {
  ArrowDownToLine, ArrowUpRight, Check, CircleAlert, Clock3, Code2,
  Database, ExternalLink, File, FileCheck2, FileText, Fingerprint,
  LockKeyhole, Play, Radio, RefreshCw, RotateCcw, ShieldCheck, Upload,
} from "lucide-react";
import { useWlsFileWorkflow } from "@/hooks/use-wls-file-workflow";
import { WlsFileInvitation } from "@/components/wls-file-invitation";
import { WlsShareLink } from "@/components/wls-share-link";
import type { WlsFileOperation } from "@shared/wls-file-execution";
import { ActivityIndicator, activityAttributes, activityClassName } from "@/components/ui/activity-feedback";
import { wlsFileActivity, wlsSenderRequestStatus } from "@/lib/wls-file-activity";
import type { WlsActionFeedback } from "@/hooks/use-wls-file-workflow";
import { wlsRequestPath } from "@/lib/wls-invite-link";
import { WlsNearbyReceiptCard, WlsNearbyReceipts } from "@/components/wls-nearby-receipts";

const panel = "rounded-2xl border border-[#d3dfd5] bg-[#f9fbf7] shadow-[0_12px_35px_rgba(35,72,54,0.045)]";
const label = "mb-2 block text-[10px] font-bold uppercase tracking-[.16em] text-[#647d6c]";
const field = "w-full rounded-lg border border-[#cbd8cd] bg-[#f2f6f0] px-3.5 py-3 text-sm text-[#203b30] outline-none transition placeholder:text-[#8a9b8e] focus:border-[#408466] focus:ring-2 focus:ring-[#408466]/15";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-45";
const code = "font-mono text-[11px] leading-[1.7] text-[#d6e8d9]";

function ActionButton({ feedback, busyLabel, children, className, disabled, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  feedback?: WlsActionFeedback; busyLabel: string;
}) {
  const state = feedback?.state ?? "idle";
  return <button {...props} {...activityAttributes(state)} disabled={disabled || state === "working"}
    className={`${className ?? ""} ${activityClassName} flex-wrap`}>
    {children}{state === "working" && <ActivityIndicator compact state="working" label={busyLabel} />}
  </button>;
}

function formatBytes(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
}

function formatTime(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

const stateTone: Record<WlsFileOperation["state"], string> = {
  requested: "border-[#d9bf80] bg-[#f7f0de] text-[#866321]",
  accepted: "border-[#a9c8d6] bg-[#e8f1f4] text-[#356477]",
  verified: "border-[#9fc5a9] bg-[#e7f2e8] text-[#36704b]",
  acknowledged: "border-[#9fc5a9] bg-[#e7f2e8] text-[#36704b]",
  receipted: "border-[#9fc5a9] bg-[#e7f2e8] text-[#36704b]",
  included: "border-[#9fc5a9] bg-[#e7f2e8] text-[#36704b]",
  cancelled: "border-[#d4d8d2] bg-[#eef0eb] text-[#6b776f]",
};

function SkeletonWorkspace() {
  return <div data-activity-surface className="mx-auto max-w-[1320px] animate-pulse space-y-5 px-4 py-8 sm:px-7 lg:px-10" aria-label="Loading WLS file workspace">
    <div className="h-56 rounded-2xl bg-[#dce8dc]" />
    <div className="grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
      <div className="h-[420px] rounded-2xl bg-[#e4ede3]" />
      <div className="h-[420px] rounded-2xl bg-[#e4ede3]" />
    </div>
  </div>;
}

function OperationCard({ operation, ownerId, local, workflow, showEvidence }: {
  operation: WlsFileOperation;
  ownerId: string;
  local: ReturnType<typeof useWlsFileWorkflow>["local"];
  workflow: ReturnType<typeof useWlsFileWorkflow>;
  showEvidence?: boolean;
}) {
  const fileState = local[operation.id];
  const isRecipient = operation.recipientId === ownerId;
  const isSender = operation.senderId === ownerId;
  const locallyVerified = !!fileState?.verified;
  const canSaveVerification = locallyVerified && !operation.verifiedAt;
  const canAcknowledge = isRecipient && locallyVerified && !!operation.ackToken && !operation.acknowledgedAt;
  const canCancel = !operation.acknowledgedAt && !["cancelled", "included", "receipted"].includes(operation.state);
  const canRecover = operation.state === "acknowledged" || (operation.state === "receipted" && !!operation.receiptId);
  const progress = Math.max(0, Math.min(100, fileState?.progress ?? 0));
  const activity = wlsFileActivity(operation, fileState);
  const feedback = (action: string) => workflow.feedback?.[`${action}:${operation.id}`];

  return <article id={`wls-operation-${operation.id}`} data-testid={`wls-operation-${operation.id}`} data-state={operation.state}
    tabIndex={-1} className="scroll-mt-24 overflow-hidden rounded-xl border border-[#d6e1d6] bg-[#fbfcf9] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#34795a]">
    <div className="px-4 pt-3 text-[#365b48]"><ActivityIndicator {...activity} /></div>
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e1e8df] px-4 py-4 sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-[#d3dfd3] bg-[#edf4eb] text-[#397354]"><FileText size={17} /></span>
        <div className="min-w-0">
          <h3 className="break-all text-sm font-semibold text-[#203b30]">{operation.name}</h3>
          <p className="mt-1 break-all font-mono text-[10px] text-[#7a8e80]">{formatBytes(operation.size)} · {operation.id}</p>
        </div>
      </div>
      <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.08em] ${stateTone[operation.state]}`}>{operation.state}</span>
    </div>

    <div className="grid gap-x-5 gap-y-3 px-4 py-4 text-xs sm:grid-cols-2 sm:px-5">
      <div><div className="text-[9px] font-bold uppercase tracking-[.14em] text-[#86978a]">Your role</div><div className="mt-1 text-[#435d4c]">{isRecipient ? "Recipient" : isSender ? "Request owner" : "Participant"}</div></div>
      <div><div className="text-[9px] font-bold uppercase tracking-[.14em] text-[#86978a]">Program profile</div><div className="mt-1 font-mono text-[#435d4c]">{operation.profile} · {operation.cycles} cycles</div></div>
      <div><div className="text-[9px] font-bold uppercase tracking-[.14em] text-[#86978a]">Program hash</div><div className="mt-1 break-all font-mono text-[10px] text-[#536e5c]">{operation.programHash}</div></div>
      <div><div className="text-[9px] font-bold uppercase tracking-[.14em] text-[#86978a]">Private file digest</div><div className="mt-1 break-all font-mono text-[10px] text-[#536e5c]">{operation.digest}</div></div>
    </div>

    <details open={showEvidence || undefined} className="group border-t border-[#e1e8df]">
      <summary className="cursor-pointer px-4 py-3 text-[11px] font-semibold text-[#567360] marker:text-[#71947c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#34795a] sm:px-5">
        Request source and event times
      </summary>
      <div className="space-y-3 px-4 pb-4 sm:px-5">
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#203a30] p-3 font-mono text-[10px] leading-5 text-[#d6e8d9]">{operation.source}</pre>
        <dl className="grid gap-2 text-[10px] sm:grid-cols-2">
          <div><dt className="text-[#86978a]">Sender ID · private</dt><dd className="mt-0.5 break-all font-mono text-[#536e5c]">{operation.senderId}</dd></div>
          <div><dt className="text-[#86978a]">Recipient ID · private</dt><dd className="mt-0.5 break-all font-mono text-[#536e5c]">{operation.recipientId}</dd></div>
          <div><dt className="text-[#86978a]">Accepted</dt><dd className="mt-0.5 text-[#536e5c]">{formatTime(operation.acceptedAt)}</dd></div>
          <div><dt className="text-[#86978a]">Server verification saved</dt><dd className="mt-0.5 text-[#536e5c]">{formatTime(operation.verifiedAt)}</dd></div>
          <div><dt className="text-[#86978a]">Acknowledged</dt><dd className="mt-0.5 text-[#536e5c]">{formatTime(operation.acknowledgedAt)}</dd></div>
          <div><dt className="text-[#86978a]">Receipt ID</dt><dd className="mt-0.5 break-all font-mono text-[#536e5c]">{operation.receiptId ?? "Not issued"}</dd></div>
        </dl>
        {operation.block && <div className="rounded-lg border border-[#dce6d9] bg-[#f5f8f2] p-3 text-[10px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#536d59]">Associated block · {operation.block.integrity === "linkage_checked" ? "linkage checked" : "integrity unavailable"}</span>
            <a href={workflow.explorerLink(operation.block)} className="inline-flex min-h-7 items-center gap-1 rounded px-2 font-bold text-[#497552] hover:bg-[#e8f0e5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">Explorer <ExternalLink size={11} /></a>
          </div>
          <code className="mt-2 block break-all font-mono text-[#718477]">{operation.block.previousHash} → {operation.block.hash}</code>
        </div>}
      </div>
    </details>

    {fileState && <div className="border-t border-[#e1e8df] bg-[#f4f8f2] px-4 py-3 sm:px-5">
      <div className="flex items-center justify-between gap-3 text-[10px]">
        <span className="font-medium text-[#526d5b]">{activity.label}</span>
        {activity.state === "working" && <span className="font-mono text-[#718779]">{progress.toFixed(0)}%</span>}
      </div>
      {activity.state === "working" && <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#dfe8dc]" role="progressbar" aria-label={`Transfer progress for ${operation.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <div className="h-full rounded-full bg-[#458b65] transition-[width] duration-300" style={{ width: `${progress}%` }} />
      </div>}
      {operation.state === "accepted" && fileState.failed && <p className="mt-2 text-xs leading-5 text-[#526d5b]">
        To try again, cancel this request and start a new one from the sender tab. Keep both WLS Files tabs open; if possible, use the same Wi-Fi network.
      </p>}
      {fileState.verified && <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-[#417653]">
        <span className="inline-flex items-center gap-1"><ShieldCheck size={13} /> Verified locally{operation.verifiedAt ? " and saved by server" : ""}</span>
        {fileState.url && <a data-testid={`wls-download-${operation.id}`} href={fileState.url} download={operation.name}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[#bad1bd] bg-[#eef5ec] px-2.5 font-bold text-[#356c4c] hover:bg-[#e2efe0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">
          <ArrowDownToLine size={13} /> Download received file
        </a>}
      </div>}
      {fileState.verified && fileState.url && <p className="mt-2 text-[9px] leading-4 text-[#73877a]">Download is a browser-memory URL; it is not durable storage.</p>}
      {fileState.verified && !fileState.url && <p className="mt-2 text-[10px] text-[#73877a]">This verified file is in browser memory only; it is not durable storage.</p>}
    </div>}

    <div className="flex flex-wrap gap-2 border-t border-[#e1e8df] px-4 py-3 sm:px-5">
      {import.meta.env.DEV && operation.state === "included" && operation.block?.integrity === "linkage_checked" &&
        <a href={workflow.explorerLink(operation.block)} target="_blank" rel="noopener noreferrer"
          className={`${button} border border-[#b9d1bd] bg-[#edf5eb] text-[#356c4c]`}>
          <ExternalLink size={14} /> Verify this public receipt in Explorer
        </a>}
      {operation.state === "requested" && isRecipient && <ActionButton feedback={feedback("accept")} busyLabel="Accepting" type="button" data-testid={`wls-accept-${operation.id}`} onClick={() => void workflow.accept(operation.id)}
        className={`${button} bg-[#397454] text-[#f5faf4] hover:bg-[#2f6348]`}><Check size={14} /> Accept transfer</ActionButton>}
      {canSaveVerification && <ActionButton feedback={feedback("verify")} busyLabel="Saving verification" type="button" onClick={() => void workflow.saveVerification(operation.id)}
        className={`${button} border border-[#b9d1bd] bg-[#edf5eb] text-[#356c4c] hover:bg-[#e1eee0]`}><FileCheck2 size={14} /> Save verification</ActionButton>}
      {canAcknowledge && <ActionButton feedback={feedback("ack")} busyLabel="Saving acknowledgement" type="button" data-testid={`wls-ack-${operation.id}`} onClick={() => void workflow.acknowledge(operation.id)}
        className={`${button} bg-[#365b48] text-white hover:bg-[#2d4e3d]`}><ShieldCheck size={14} /> Acknowledge receipt</ActionButton>}
      {canRecover && <ActionButton feedback={feedback("recover")} busyLabel="Recovering record" type="button" data-testid={`wls-recover-${operation.id}`} onClick={() => void workflow.recover(operation.id)}
        className={`${button} border border-[#cbd8cd] bg-[#f3f7f1] text-[#486353] hover:bg-[#e9f0e7]`}><RotateCcw size={14} /> Recover record</ActionButton>}
      {canCancel && <ActionButton feedback={feedback("cancel")} busyLabel="Cancelling" type="button" data-testid={`wls-cancel-${operation.id}`} onClick={() => void workflow.cancel(operation.id)}
        className={`${button} border border-[#dfc8bd] bg-[#fbf3ee] text-[#8b5c45] hover:bg-[#f7e9df]`}>Cancel request</ActionButton>}
      {operation.state === "accepted" && !locallyVerified && <p className="self-center text-[10px] text-[#536e5c]">Acknowledgement requires local file verification.</p>}
    </div>
  </article>;
}

export function WlsFileWorkspace({ ownerId, createPeer, openedInvite, openedRequest, openedReceipt, openNearby, onOpenedInviteHandled }: {
  ownerId: string; createPeer?: () => RTCPeerConnection; openedInvite?: string; openedRequest?: string; openedReceipt?: string;
  openNearby?: boolean; onOpenedInviteHandled?: () => void;
}) {
  const workflow = useWlsFileWorkflow(ownerId, { createPeer, openedRequest, openedReceipt });
  const fileInput = useRef<HTMLInputElement>(null);
  const receiptHeading = useRef<HTMLHeadingElement>(null);
  const [nearbyRevision, setNearbyRevision] = useState(0);
  useEffect(() => { if (openedReceipt) receiptHeading.current?.focus(); }, [openedReceipt]);
  const previousOwner = useRef(ownerId);
  if (previousOwner.current !== ownerId) previousOwner.current = ownerId;

  const {
    source, setSource, example, compile, bytecode, recipient, setRecipient,
    selectFile, selection, permission, setPermission, run, canRun, operations,
    local, error, checking, accept, saveVerification, acknowledge, cancel,
    recover, refresh, blocks, explorerLink,
  } = workflow;
  const privateReady = previousOwner.current === ownerId && !checking && !error;
  const incoming = openedRequest && privateReady
    ? operations.find(operation => operation.id === openedRequest && operation.recipientId === ownerId) : undefined;
  const evidence = workflow.openedEvidence;
  const receiptOperation = evidence?.state === "ready" ? evidence.operation : undefined;
  const otherOperations = operations.filter(operation => operation.id !== incoming?.id && operation.id !== receiptOperation?.id);
  const submitted = workflow.confirmedRequestId ? operations.find(operation => operation.id === workflow.confirmedRequestId) : undefined;
  const requestStatus = submitted ? wlsSenderRequestStatus(submitted, local[submitted.id])
    : workflow.confirmedRequestId ? { label: "Request created · Current status unavailable", detail: "Refresh File operations to check the saved request. No delivery is confirmed." }
    : workflow.runFeedback?.state === "working" ? { label: "Creating request" }
    : workflow.runFeedback?.state === "error" && workflow.runFeedback.message ? { label: "Request not confirmed", detail: workflow.runFeedback.message }
    : undefined;

  if (checking && !privateReady && !error && !openedReceipt) return <SkeletonWorkspace />;

  return <main data-activity-surface className="min-h-[100dvh] bg-[#edf3eb] text-[#203b30]">
    <div className="pointer-events-none fixed inset-0 opacity-[.17]" aria-hidden="true"
      style={{ backgroundImage: "radial-gradient(#6f9279 .55px, transparent .55px)", backgroundSize: "17px 17px" }} />
    <div className="relative mx-auto max-w-[1320px] px-4 pb-16 pt-5 sm:px-7 lg:px-10">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cbd9cd] pb-4">
        <Link href="/" className="inline-flex items-center gap-2 rounded-md text-xs font-bold tracking-[.12em] text-[#294d39] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#275e45] text-[#e9f2e7]"><Radio size={16} /></span>
          NEXUSOS <span className="font-normal tracking-normal text-[#819385]">/ WLS FILES</span>
        </Link>
        <nav aria-label="Related tools" className="flex flex-wrap items-center gap-1 text-[11px] font-semibold text-[#5f7868]">
          <Link href="/workspace/transmission" className="rounded-md px-2.5 py-2 hover:bg-[#dfeade] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">Ordinary sharing <ArrowUpRight size={12} className="ml-1 inline" /></Link>
          <Link href="/wavelength-lang" className="rounded-md px-2.5 py-2 hover:bg-[#dfeade] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">Wavelength <ArrowUpRight size={12} className="ml-1 inline" /></Link>
          <Link href="/nexus-explorer" className="rounded-md px-2.5 py-2 hover:bg-[#dfeade] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">Explorer <ArrowUpRight size={12} className="ml-1 inline" /></Link>
        </nav>
      </header>

      <div className="pb-4 pt-6">
        <h1 className="text-2xl font-semibold tracking-tight">WLS Files</h1>
        <p className="mt-1 text-sm text-[#5c7464]">Send or request a file with a private invitation.</p>
      </div>
      {openedReceipt && <section aria-labelledby="wls-receipt-heading" className={`${panel} mb-5 space-y-3 p-4 sm:p-5`}>
        <h2 ref={receiptHeading} id="wls-receipt-heading" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold">WLS file receipt evidence</h2>
        {receiptOperation ? <>
          <p className="text-sm leading-5">This private receipt records verification, acknowledgement and block inclusion. It does not store the file. To open the file itself, use the recipient’s saved download.</p>
          <OperationCard operation={receiptOperation} ownerId={ownerId} local={local} workflow={workflow} showEvidence />
        </> : evidence?.state === "nearby" ? <WlsNearbyReceiptCard key={`${ownerId}:${openedReceipt}`}
          owner={ownerId} receipt={evidence.receipt} onIncluded={() => {
            setNearbyRevision(revision => revision + 1); workflow.retryReceipt();
          }} />
          : !evidence ? <p role="status" className="text-sm">Opening this receipt…</p> : <>
          <p role="status" className="text-sm">{evidence.state === "unavailable"
            ? "This receipt is unavailable to this account. Only the sender or recipient can open it."
            : evidence.state === "offline" ? "Offline. Reconnect to check the current private receipt."
            : "Could not load this receipt. Try again."}</p>
          {evidence.state !== "offline" && <button className={`${button} border border-[#cad9cb]`} type="button" onClick={workflow.retryReceipt}>Check receipt again</button>}
        </>}
      </section>}
      <WlsNearbyReceipts key={`nearby:${ownerId}`} owner={ownerId} open={openNearby} revision={nearbyRevision} />
      {openedRequest && <section aria-label="Incoming invitation" className={`${panel} mb-5 space-y-3 p-4 sm:p-5`}>
        <h2 className="text-base font-semibold">Incoming file invitation</h2>
        {incoming ? <>
          <p className="text-xs leading-5">Review this request before accepting it. Opening the link does not accept the file.</p>
          <OperationCard operation={incoming} ownerId={ownerId} local={local} workflow={workflow} />
        </> : checking ? <p role="status" className="text-sm">Checking this invitation…</p> : <>
          <p role="status" className="text-sm">This invitation couldn’t be opened. Check that you’re signed in to the account it was sent to.</p>
          <button className={`${button} border border-[#cad9cb]`} type="button" onClick={() => void refresh()}>Check invitation again</button>
        </>}
      </section>}
      <WlsFileInvitation key={`invitation:${ownerId}`} workflow={workflow} ownerId={ownerId} openedInvite={openedInvite}
        onOpenedInviteHandled={onOpenedInviteHandled} onRecipientSelected={() => document.getElementById("program-heading")?.focus()} />

      <section className="grid grid-cols-1 gap-5 pb-5 pt-2 md:grid-cols-[minmax(0,1fr)_300px] md:items-end">
        <div className="max-w-3xl">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#b9d0bd] bg-[#e3eee2] px-3 py-1.5 text-[9px] font-bold uppercase tracking-[.17em] text-[#397451]"><Fingerprint size={13} /> First non-financial integration</div>
          <h2 className="font-[var(--font-display)] text-2xl font-semibold tracking-tight sm:text-3xl">A request is code. <span className="text-[#537c61]">A file is evidence.</span></h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#5c7464]">Inspect the exact WLS program before you run it. The recipient decides whether to accept, and delivery is established by a local file check plus explicit acknowledgement—not by a virtual machine halting.</p>
        </div>
        <div className="rounded-xl border border-[#cbd9cd] bg-[#f8fbf6] p-4">
          <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.14em] text-[#6a8271]"><LockKeyhole size={13} /> Scope, plainly</div>
          <p className="mt-2 text-xs leading-5 text-[#586f60]">Internal, non-financial NexusOS record linkage. Not Bitcoin settlement and not independent consensus.</p>
        </div>
      </section>

      {error && <div data-testid="wls-error" role="alert" className="mb-5 flex items-start gap-3 rounded-xl border border-[#dfb6a5] bg-[#fff2e9] px-4 py-3 text-sm text-[#874e39]">
        <CircleAlert size={17} className="mt-0.5 shrink-0" /><div className="flex-1"><strong className="font-semibold">Workflow unavailable</strong><p className="mt-1 text-xs leading-5">{error}</p></div>
        <button type="button" data-testid="wls-error-retry" onClick={() => void refresh()} className={`${button} min-h-8 border border-[#d8b7a8] bg-[#fff8f3] px-3 text-[#87563f]`}><RefreshCw size={13} /> Retry</button>
      </div>}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 border-l-2 border-[#80a58a] bg-[#e3eee2] px-4 py-3"><span className="font-mono text-xl text-[#35694a]">01</span><span className="text-xs text-[#607766]">Compile by choice</span></div>
        <div className="flex items-center gap-3 border-l-2 border-[#80a58a] bg-[#e3eee2] px-4 py-3"><span className="font-mono text-xl text-[#35694a]">02</span><span className="text-xs text-[#607766]">Run only when authorised</span></div>
        <div className="flex items-center gap-3 border-l-2 border-[#80a58a] bg-[#e3eee2] px-4 py-3"><span className="font-mono text-xl text-[#35694a]">03</span><span className="text-xs text-[#607766]">Verify, then acknowledge</span></div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.12fr)_minmax(370px,.88fr)]">
        <section className={`${panel} min-w-0 overflow-hidden`} aria-labelledby="program-heading">
          <div className="border-b border-[#dbe5da] px-4 py-5 sm:px-6">
            <div className="mb-2 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.16em] text-[#77917e]"><Code2 size={13} /> Authorise a bounded request</div>
            <h2 id="program-heading" tabIndex={-1} className="scroll-mt-24 text-xl font-semibold tracking-tight">Inspect before execution</h2>
            <p className="mt-1 text-xs leading-5 text-[#718477]">Changing the source clears its compiled output. Compilation never starts a transfer.</p>
          </div>
          <div className="space-y-5 p-4 sm:p-6">
            <div>
              <div className="mb-2 flex items-center justify-between gap-3"><label className={label} htmlFor="wls-source">WLS program source</label>
                <button type="button" onClick={() => setSource(example)} className="rounded-md px-2.5 py-1.5 text-[10px] font-bold text-[#49785b] hover:bg-[#e9f2e7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">Load example</button>
              </div>
              <textarea id="wls-source" data-testid="wls-source" spellCheck={false} value={source} onChange={event => setSource(event.target.value)}
                className={`${field} min-h-[175px] resize-y bg-[#203a30] font-mono text-[11px] leading-6 text-[#d6e8d9] placeholder:text-[#90a995] focus:border-[#8db69a]`}
                aria-label="WLS program source" />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#7c8e80]"><span>Request capability only · source max 8,000 characters</span><span>{source.length.toLocaleString()} characters</span></div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-[#e3e9e0] pt-4">
              <button type="button" data-testid="wls-compile" onClick={() => compile()} className={`${button} bg-[#315f46] text-[#f4f8f2] hover:bg-[#28543d]`}><Code2 size={14} /> Compile source</button>
              <span className="text-[10px] text-[#74877a]">Explicit action; inspect the bytecode below.</span>
            </div>

            <div>
              <label className={label} htmlFor="wls-bytecode">Compiled bytecode</label>
              <textarea id="wls-bytecode" data-testid="wls-bytecode" readOnly value={bytecode} placeholder="No compiled output yet. Compile the source to inspect its generated program."
                className={`${field} min-h-[125px] resize-y bg-[#f0f5ee] font-mono text-[10px] leading-5 placeholder:text-[#899a8b]`} />
            </div>

            <div className="grid gap-4 border-t border-[#e3e9e0] pt-5 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="wls-recipient">Recipient wave address</label>
                <input id="wls-recipient" data-testid="wls-recipient" autoComplete="off" spellCheck={false} value={recipient} onChange={event => setRecipient(event.target.value)}
                  placeholder="Browse or enter an exact wave address" className={field} />
                <p className="mt-2 text-[10px] leading-4 text-[#788a7c]">Use Browse directory above, or enter an exact wave address. Changing the recipient clears the file selection and permission.</p>
              </div>
              <div>
                <label className={label} htmlFor="wls-file">Request file</label>
                <input ref={fileInput} id="wls-file" data-testid="wls-file" type="file" className="sr-only"
                  disabled={!recipient.trim()} onChange={event => { void selectFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
                <button type="button" onClick={() => fileInput.current?.click()} disabled={!recipient.trim()} className={`${field} flex min-h-[46px] cursor-pointer items-center justify-between gap-3 text-left hover:border-[#8caf94] disabled:cursor-not-allowed`}>
                  <span className="flex min-w-0 items-center gap-2">{selection ? <FileCheck2 size={15} className="shrink-0 text-[#48805a]" /> : <Upload size={15} className="shrink-0 text-[#748b79]" />}
                    <span className="truncate">{selection ? selection.name : recipient.trim() ? "Choose a file" : "Enter recipient first"}</span>
                  </span><span className="shrink-0 text-[10px] text-[#7b8f80]">{selection ? formatBytes(selection.size) : "64 KiB max"}</span>
                </button>
                {workflow.feedback?.select?.state === "working" && <div className="mt-2"><ActivityIndicator state="verifying" label="Checking selected file" /></div>}
                {selection && <p className="mt-2 break-all font-mono text-[9px] text-[#819386]">SHA-256 · {selection.digest}</p>}
                {!selection && <p className="mt-2 text-[10px] leading-4 text-[#788a7c]">Non-empty file, up to 64 KiB. The filename and raw digest remain private.</p>}
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#d4dfd2] bg-[#f2f7ef] p-3.5">
              <input type="checkbox" data-testid="wls-permission" checked={permission} onChange={event => setPermission(event.target.checked)} disabled={!selection}
                className="mt-0.5 h-4 w-4 accent-[#34795a] disabled:opacity-45" />
              <span><span className="block text-xs font-semibold text-[#365943]">I explicitly authorise this exact request</span>
                <span className="mt-1 block text-[10px] leading-4 text-[#718477]">This authorises requesting a transfer for the selected recipient and file. The recipient still has to accept.</span></span>
            </label>

            <div className="flex flex-wrap items-center gap-3 border-t border-[#e3e9e0] pt-4">
              <ActionButton feedback={workflow.runFeedback} busyLabel="Creating request" type="button" data-testid="wls-run" onClick={() => void run()} disabled={!canRun || checking || !!error}
                className={`${button} flex-wrap bg-[#c76b43] text-[#fff9f4] hover:bg-[#b85c37]`}><Play size={14} fill="currentColor" /> Run authorised request</ActionButton>
              <span className="max-w-md text-[10px] leading-4 text-[#7b8c7e]">A successful VM halt proves only that the program ran. It does not prove a file was transferred or received.</span>
            </div>
            {requestStatus && <div data-testid="wls-request-status" className="min-w-0 rounded-xl border border-[#b9d1bd] bg-[#edf5eb] p-3.5 text-[#203b30]">
              <div role="status" aria-live="polite" aria-atomic="true">
                <p className="text-sm font-semibold">{requestStatus.label}</p>
                {requestStatus.detail && <p className="mt-1 break-words text-xs leading-5">{requestStatus.detail}</p>}
              </div>
              {submitted && <button type="button" className={`${button} mt-1 min-h-8 px-0 underline underline-offset-4`}
                onClick={() => {
                  const card = document.getElementById(`wls-operation-${submitted.id}`);
                  card?.focus({ preventScroll: true });
                  card?.scrollIntoView({ block: "start" });
                }}>View this request in File operations</button>}
              {submitted?.state === "requested" && <div className="mt-2 space-y-2 border-t border-[#b9d1bd] pt-2">
                <p className="text-xs">Send this link to your chosen recipient in your preferred messaging app. Return to this sender tab and keep it open for the transfer.</p>
                <WlsShareLink key={submitted.id} link={`${window.location.origin}${wlsRequestPath(submitted.id)}`} kind="request" />
              </div>}
            </div>}
          </div>
        </section>

        <aside className="min-w-0 space-y-5">
          <section className={`${panel} overflow-hidden`} aria-labelledby="activity-heading">
            <div className="flex items-center justify-between gap-3 border-b border-[#dbe5da] px-4 py-4 sm:px-5">
              <div><div className="mb-1 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.16em] text-[#77917e]"><Clock3 size={13} /> Private activity</div>
                <h2 id="activity-heading" className="text-base font-semibold">File operations</h2></div>
              <button type="button" data-testid="wls-refresh" onClick={() => void refresh()} disabled={checking}
                className={`${button} min-h-9 border border-[#cad9cb] bg-[#f2f7f0] px-3 text-[#4c6955] hover:bg-[#e7f0e5]`}><RefreshCw size={13} className={checking ? "animate-spin" : ""} /> Refresh</button>
            </div>
            <div className="space-y-3 p-4 sm:p-5">
              {checking || error ? <div className="rounded-xl border border-dashed border-[#cddbcc] bg-[#f3f7f1] px-4 py-8 text-center" role="status">
                <div className="mx-auto grid h-9 w-9 place-items-center rounded-full bg-[#e4eee2] text-[#65836d]">{error ? <CircleAlert size={16} /> : <RefreshCw size={15} />}</div>
                <p className="mt-3 text-xs font-semibold text-[#526b59]">{error ? "Private activity is hidden" : "Checking current account"}</p>
                <p className="mt-1 text-[10px] text-[#809083]">{error ? "Retry to reload this account’s operation records." : "Account-scoped records appear after the check completes."}</p>
              </div> : otherOperations.length ? <div className="max-h-[720px] space-y-3 overflow-y-auto pr-1">
                {[...otherOperations].reverse().map(operation => <OperationCard key={operation.id} operation={operation} ownerId={ownerId} local={local} workflow={{
                  ...workflow, accept, saveVerification, acknowledge, cancel, recover,
                }} />)}
              </div> : <div className="rounded-xl border border-dashed border-[#cddbcc] bg-[#f3f7f1] px-4 py-8 text-center">
                <div className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-[#d4e0d2] bg-[#eaf2e8] text-[#68846e]"><File size={16} /></div>
                <p className="mt-3 text-xs font-semibold text-[#526b59]">{incoming ? "No other file operations" : "No file operations yet"}</p>
                <p className="mx-auto mt-1 max-w-xs text-[10px] leading-4 text-[#809083]">Compile the program, choose recipient and file, authorise, then explicitly run the request.</p>
              </div>}
            </div>
          </section>

          <section className={`${panel} overflow-hidden`} aria-labelledby="public-heading">
            <div className="border-b border-[#dbe5da] px-4 py-4 sm:px-5">
              <div className="mb-1 flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.16em] text-[#77917e]"><Database size={13} /> Public linkage</div>
              <h2 id="public-heading" className="text-base font-semibold">Blinded block commitments</h2>
              <p className="mt-1 text-[10px] leading-4 text-[#788a7c]">Public records expose commitments, receipt IDs, and chain linkage only—not names, raw digests, or participants.</p>
            </div>
            {checking || error ? <div className="px-4 py-7 text-center text-[10px] text-[#809083]">Public linkage is unavailable until account data refreshes.</div> :
              blocks.length ? <ul className="divide-y divide-[#e3e9e0]">
                {blocks.map(block => <li key={block.id} className="px-4 py-4 sm:px-5">
                  <div className="flex items-center justify-between gap-3"><span className="font-mono text-[10px] font-semibold text-[#45684f]">Block {block.number}</span>
                    <span className={`rounded-full px-2 py-1 text-[9px] font-bold ${block.integrity === "linkage_checked" ? "bg-[#e4f0e4] text-[#43724c]" : "bg-[#f5eddb] text-[#856a31]"}`}>{block.integrity === "linkage_checked" ? "Linkage checked" : "Integrity unavailable"}</span></div>
                  <div className="mt-3 space-y-2 text-[9px]">
                    <div><div className="uppercase tracking-[.12em] text-[#89988b]">Blinded commitment</div><code className="mt-0.5 block break-all font-mono text-[#516d59]">{block.commitment}</code></div>
                    <div><div className="uppercase tracking-[.12em] text-[#89988b]">Receipt ID</div><code className="mt-0.5 block break-all font-mono text-[#516d59]">{block.receiptId}</code></div>
                    <div className="break-all font-mono text-[#819185]">Link {block.previousHash.slice(0, 18)}… → {block.hash.slice(0, 18)}…</div>
                  </div>
                  <a href={explorerLink(block)} className="mt-3 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-[10px] font-bold text-[#457452] hover:bg-[#edf4ea] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#34795a]">
                    Inspect linkage <ExternalLink size={12} />
                  </a>
                </li>)}
              </ul> : <div className="px-4 py-7 text-center sm:px-5">
                <div className="mx-auto grid h-9 w-9 place-items-center rounded-full bg-[#edf3e9] text-[#718a73]"><Database size={15} /></div>
                <p className="mt-3 text-xs font-semibold text-[#526b59]">No public blocks yet</p>
                <p className="mt-1 text-[10px] leading-4 text-[#809083]">A public linkage record may appear after the request reaches its recorded stages.</p>
              </div>}
            <div className="border-t border-[#e3e9e0] bg-[#f2f6ef] px-4 py-3 text-[10px] leading-4 text-[#718477] sm:px-5">
              Internal NexusOS record linkage is not Bitcoin settlement, and linkage checks are not independent consensus.
            </div>
          </section>
        </aside>
      </div>

      <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#cad9cc] pt-5 text-[10px] text-[#7a8c7e]">
        <span>WLS file requests are separate from ordinary file sharing.</span>
        <Link href="/workspace/transmission" className="inline-flex items-center gap-1.5 font-semibold text-[#4d7658] hover:text-[#315b3f]">Open ordinary sharing <ArrowUpRight size={12} /></Link>
      </footer>
    </div>
  </main>;
}
