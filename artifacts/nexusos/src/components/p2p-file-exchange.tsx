import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, useSearch } from "wouter";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock3,
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  LoaderCircle,
  LockKeyhole,
  Radio,
  Reply,
  Send,
  ShieldAlert,
  ShieldCheck,
  Signal,
  Upload,
  UserRound,
  Wifi,
  X,
} from "lucide-react";
import { useP2PFiles } from "@/hooks/use-p2p-files";
import { useAuth } from "@/hooks/use-auth";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import WalletMediaLinks from "@/components/wallet-media-links";
import { PublicBroadcastSubmit } from "@/components/public-broadcast-submit";
import { AdminBroadcastQueue } from "@/components/public-broadcast-showcase";
import { ActivityIndicator, activityAttributes, activityClassName } from "@/components/ui/activity-feedback";
import { P2P_MAX_FILE_BYTES, P2P_MAX_NOTE_CHARS, isP2PNoteOnlyInfo } from "@shared/p2p-files";
import type { P2PFileOffer, P2PTransfer } from "@shared/p2p-files";

type Props = { initialFile?: File | null };
type View = "send" | "receive" | "admin";
const fileLimit = `${P2P_MAX_FILE_BYTES / (1024 * 1024)} MiB`;

const formatBytes = (bytes: number) => {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const amount = bytes / 1024 ** index;
  return `${amount.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
};

function FileGlyph({ name, type }: { name: string; type: string }) {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const className = "h-5 w-5 shrink-0";
  if (type.startsWith("image/")) return <FileImage className={`${className} text-rose-300`} />;
  if (type.startsWith("video/")) return <FileVideo className={`${className} text-violet-300`} />;
  if (type.startsWith("audio/")) return <FileAudio className={`${className} text-amber-300`} />;
  if (["zip", "7z", "rar", "gz", "tar"].includes(extension)) return <FileArchive className={`${className} text-cyan-300`} />;
  if (["txt", "md", "pdf", "doc", "docx", "rtf"].includes(extension)) return <FileText className={`${className} text-sky-300`} />;
  return <File className={`${className} text-slate-300`} />;
}

function StatusPill({ status }: { status: P2PTransfer["status"] }) {
  const styles: Record<P2PTransfer["status"], string> = {
    offered: "border-amber-400/25 bg-amber-400/10 text-amber-200",
    connecting: "border-sky-400/25 bg-sky-400/10 text-sky-200",
    transferring: "border-cyan-400/25 bg-cyan-400/10 text-cyan-200",
    complete: "border-emerald-400/25 bg-emerald-400/10 text-emerald-200",
    failed: "border-rose-400/25 bg-rose-400/10 text-rose-200",
    declined: "border-slate-400/20 bg-slate-400/10 text-slate-300",
    cancelled: "border-slate-400/20 bg-slate-400/10 text-slate-300",
  };
  const labels: Record<P2PTransfer["status"], string> = {
    offered: "Awaiting decision",
    connecting: "Connecting",
    transferring: "Transferring",
    complete: "Received",
    failed: "Failed",
    declined: "Declined",
    cancelled: "Cancelled",
  };
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${styles[status]}`}>
    {status === "complete" ? <CheckCircle2 className="h-3.5 w-3.5" /> : status === "offered" ? <Clock3 className="h-3.5 w-3.5" /> : null}
    {labels[status]}
  </span>;
}

export function TransferRow({ transfer, onCancel, onVerifyChunk, onSendNote, onReply }: {
  transfer: P2PTransfer; onCancel: (id: string) => void;
  onVerifyChunk?: (id: string, index: number) => Promise<boolean>;
  onSendNote?: (id: string, message: string) => Promise<void>;
  onReply?: (peerAddress: string) => void;
}) {
  const [chunkIndex, setChunkIndex] = useState("0");
  const [checking, setChecking] = useState(false);
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [sendingNote, setSendingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const isReceiving = transfer.direction === "receiving";
  const isNoteOnly = transfer.kind === "note" || isP2PNoteOnlyInfo(transfer.file);
  const completed = transfer.status === "complete";
  const replyTarget = (transfer.peer || transfer.from || "").trim();
  const isActivePq = !isNoteOnly && (transfer.pqProtected || Boolean(transfer.pq)) && ["connecting", "transferring"].includes(transfer.status) && Boolean(onSendNote);
  const canSendLiveNote = isActivePq && !transfer.notesFinalizing;
  const progress = Math.max(0, Math.min(100, transfer.progress));
  const submitNote = async () => {
    if (!onSendNote || sendingNote) return;
    const trimmed = noteDraft.trim();
    if (!trimmed) {
      setNoteError("Enter a short note before sending");
      return;
    }
    if (trimmed.length > P2P_MAX_NOTE_CHARS) {
      setNoteError(`Encrypted notes are limited to ${P2P_MAX_NOTE_CHARS} characters`);
      return;
    }
    setSendingNote(true);
    setNoteError(null);
    try {
      await onSendNote(transfer.id, trimmed);
      setNoteDraft("");
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : "Could not send encrypted note");
    } finally {
      setSendingNote(false);
    }
  };
  return (
    <article className="rounded-xl border border-slate-700/70 bg-slate-900/60 p-4">
      <div className="flex min-w-0 items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-700 bg-slate-800/80">
          {isNoteOnly ? <LockKeyhole className="h-5 w-5 shrink-0 text-cyan-300" /> : <FileGlyph name={transfer.file.name} type={transfer.file.type} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="max-w-full truncate text-sm font-semibold text-slate-100">{transfer.file.name}</h3>
            <StatusPill status={transfer.status} />
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-400">
            <span>{isNoteOnly ? "Encrypted note" : formatBytes(transfer.file.size)}</span>
            <span className="min-w-0 break-all">{isReceiving ? "From" : "To"} <span className="font-mono text-slate-300">{transfer.peer || (isReceiving ? transfer.from : "recipient")}</span></span>
          </div>
          {transfer.pq && (
            <p className={`mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium ${
              transfer.pq.status === "verified" ? "text-emerald-300"
                : transfer.pq.status === "failed" ? "text-rose-300"
                  : transfer.pq.status === "interrupted" ? "text-amber-300" : "text-sky-300"
            }`}>
              <LockKeyhole className="h-3 w-3 shrink-0" aria-hidden="true" />
              {transfer.pq.status === "verified"
                ? `PQ E2E verified · ${transfer.pq.version === 2 ? "X-Wing (ML-KEM-768 + X25519)" : "ML-KEM-768"}${transfer.pq.ackedReceipts > 0 ? ` · epoch ${transfer.pq.epoch} · ${transfer.pq.ackedReceipts} signed −k ${transfer.pq.ackedReceipts === 1 ? "receipt" : "receipts"}` : ""}${transfer.pq.unconfirmedReceipts ? ` · ${transfer.pq.unconfirmedReceipts} unconfirmed (older receiver, frames not confirmed)` : ""}`
                : transfer.pq.status === "failed"
                  ? "Encryption check failed · PQ E2E verification failed"
                  : transfer.pq.status === "interrupted"
                    ? "Encrypted session ended before the transfer finished · nothing failed verification"
                  : `PQ E2E handshake · ${transfer.pq.version === 2 ? "X-Wing (ML-KEM-768 + X25519)" : "ML-KEM-768"}`}
              <span
                data-testid={`p2p-envelope-version-${transfer.id}`}
                className="rounded border border-slate-600 px-1 text-[10px] font-normal text-slate-300"
                title={transfer.pq.version === 2
                  ? "Encryption version 2: both devices published a refreshed encryption key"
                  : "Encryption version 1: used because one device has not published a version 2 encryption key"}
              >
                Encryption v{transfer.pq.version ?? 1}
              </span>
            </p>
          )}
          {transfer.pq?.contentChannels && (
            <p
              data-testid={`p2p-content-channels-${transfer.id}`}
              className={`mt-1 break-words text-[11px] leading-snug ${
                transfer.pq.contentChannels === "separate" ? "text-emerald-300" : "text-amber-300"
              }`}
            >
              {transfer.pq.contentChannels === "separate"
                ? `Separate sealed channels: ${(transfer.pq.contentChannelList ?? []).join(", ")}`
                : "Separate sealed channels not used: the other device has an older version"}
            </p>
          )}
          {(transfer.status === "transferring" || transfer.status === "connecting") && (
            <div className="mt-3">
              {isNoteOnly ? (
                <p className="text-[11px] text-slate-400">Establishing encrypted note channel…</p>
              ) : (
                <>
                  <div className="mb-1.5 flex justify-between text-[11px] text-slate-400">
                    <span className={transfer.reconnecting ? "text-amber-300" : undefined}>
                      {transfer.reconnecting
                        ? `Reconnecting peer link… (${progress.toFixed(0)}%)`
                        : transfer.status === "connecting" ? "Establishing peer connection" : `${progress.toFixed(0)}% transferred`}
                    </span>
                    <span>{formatBytes(Math.round(transfer.file.size * progress / 100))} / {formatBytes(transfer.file.size)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label={`Transfer progress for ${transfer.file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                    <div className="h-full rounded-full bg-cyan-400 transition-[width] duration-300" style={{ width: `${progress}%` }} />
                  </div>
                  {transfer.telemetry && (
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400" data-testid="p2p-adaptive-telemetry">
                      <span className="text-cyan-300">Adaptive RS parity: {transfer.telemetry.policy.paritySymbols}</span>
                      <span>· {transfer.telemetry.policy.mode}</span>
                      <span>· {transfer.telemetry.telemetry.rttMs.toFixed(0)} ms RTT</span>
                      {transfer.telemetry.telemetry.packetLossRatio > 0 && (
                        <span>· {(transfer.telemetry.telemetry.packetLossRatio * 100).toFixed(1)}% loss</span>
                      )}
                      {transfer.telemetry.telemetry.relayUsed && <span>· TURN relay</span>}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          {!isNoteOnly && transfer.fec && (
            <p
              data-testid={`p2p-adaptive-fec-${transfer.id}`}
              className={`mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                transfer.fec.mode === "active" ? "text-cyan-300" : "text-slate-400"
              }`}
            >
              {transfer.fec.mode === "active" ? (
                <>
                  <span>GF(2⁴¹) RS FEC active · parity {transfer.fec.paritySymbols}</span>
                  {(transfer.fec.correctedSymbolErrors > 0 || transfer.fec.correctedErasures > 0 || transfer.fec.hammingCorrectedBits > 0) && (
                    <span className="text-emerald-300">
                      · recovered {transfer.fec.correctedSymbolErrors} {transfer.fec.correctedSymbolErrors === 1 ? "error" : "errors"}, {transfer.fec.correctedErasures} {transfer.fec.correctedErasures === 1 ? "erasure" : "erasures"}
                      {transfer.fec.hammingCorrectedBits > 0 ? `, ${transfer.fec.hammingCorrectedBits} Hamming ${transfer.fec.hammingCorrectedBits === 1 ? "bit" : "bits"}` : ""}
                    </span>
                  )}
                </>
              ) : (
                <span>Legacy 16 KiB wire mode (peer without RS FEC)</span>
              )}
            </p>
          )}
          {transfer.error && <p className="mt-2 text-xs text-rose-300">{transfer.error}</p>}
          {transfer.notes && transfer.notes.length > 0 && (
            <div className="mt-3 space-y-2 rounded-lg border border-slate-700/80 bg-slate-950/50 p-2.5" aria-label={`Encrypted notes for ${transfer.file.name}`}>
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">Encrypted PQ notes</p>
              <ul className="space-y-2">
                {transfer.notes.map((note) => (
                  <li key={note.id} className="rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-300">{note.direction === "received" ? "Received note" : "Sent note"}</span>
                      <span className={
                        note.status === "verified" ? "text-emerald-300"
                          : note.status === "failed" ? "text-rose-300"
                            : note.status === "sending" ? "text-sky-300" : "text-amber-200"
                      }>
                        {note.status === "verified"
                          ? `Verified −k receipt${note.epoch !== undefined ? ` · epoch ${note.epoch}` : ""}`
                          : note.status === "sending"
                            ? "Awaiting −k receipt…"
                            : note.status === "queued"
                              ? "Queued for PQ session"
                              : note.error || "Delivery failed"}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-slate-100">{note.text}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {canSendLiveNote && (
            <div className="mt-3 space-y-1.5 rounded-lg border border-slate-700/80 bg-slate-950/40 p-2.5">
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={P2P_MAX_NOTE_CHARS}
                  value={noteDraft}
                  onChange={(event) => { setNoteDraft(event.target.value); setNoteError(null); }}
                  onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void submitNote(); } }}
                  placeholder="Send a short encrypted note…"
                  aria-label={`Encrypted note for ${transfer.file.name}`}
                  disabled={sendingNote}
                  className="min-h-9 min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950/80 px-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-300/60 focus:outline-none focus:ring-2 focus:ring-cyan-300/15 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={sendingNote}
                  onClick={() => void submitNote()}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-cyan-400/50 bg-cyan-400/10 px-2.5 text-xs font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  {sendingNote ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  {sendingNote ? "Sending…" : "Send note"}
                </button>
              </div>
              {noteError && <p role="alert" className="text-[11px] text-rose-300">{noteError}</p>}
            </div>
          )}
          {isActivePq && transfer.notesFinalizing && (
            <p className="mt-2 text-[11px] text-slate-400">Transfer is finalizing — new encrypted notes are closed.</p>
          )}
          {completed && transfer.integrity && <p className="mt-2 text-xs text-emerald-300">
            Integrity verified: {transfer.integrity}
          </p>}
          {completed && isReceiving && transfer.merkle && onVerifyChunk && (
            <div className="mt-3 space-y-2 rounded-lg border border-slate-700 p-3">
              <label className="block text-xs text-slate-300">
                Verify a received chunk (0–{transfer.merkle.leaves.length - 1})
                <input type="number" min={0} max={transfer.merkle.leaves.length - 1}
                  value={chunkIndex} onChange={event => { setChunkIndex(event.target.value); setChunkError(null); }}
                  className="ml-2 w-20 rounded border border-slate-600 bg-slate-950 p-2 text-slate-100"
                  aria-label={`Chunk index for ${transfer.file.name}`} />
              </label>
              <button type="button" disabled={checking} {...activityAttributes(checking ? "verifying" : chunkError || transfer.chunkCheck?.passed === false ? "error" : transfer.chunkCheck?.passed ? "success" : "idle")}
                className={`${activityClassName} inline-flex min-h-10 items-center gap-2 rounded border border-cyan-400 px-3 text-xs text-cyan-200`}
                onClick={async () => {
                  setChecking(true); setChunkError(null);
                  try {
                    if (!/^(0|[1-9][0-9]*)$/.test(chunkIndex)) throw new Error("Enter a valid chunk index");
                    const passed = await onVerifyChunk(transfer.id, Number(chunkIndex));
                    if (!passed) setChunkError("Chunk verification failed");
                  } catch (error) { setChunkError((error as Error).message); }
                  finally { setChecking(false); }
                }}>{checking ? "Verifying chunk…" : "Verify chunk"}{checking && <ActivityIndicator compact state="verifying" label="Checking" />}</button>
              <p className="text-xs text-slate-400">Checks one local chunk against this transfer’s verified root. No file or hash is uploaded.</p>
              <p role="status" className="text-xs text-slate-200">
                {chunkError ?? (transfer.chunkCheck
                  ? `Chunk ${transfer.chunkCheck.index}: ${transfer.chunkCheck.passed ? "verified" : "failed"}` : "")}
              </p>
            </div>
          )}
          {completed && isReceiving && transfer.downloadUrl && (
            <a
              className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg bg-cyan-300 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
              href={transfer.downloadUrl}
              download={transfer.file.name}
              rel="noopener noreferrer"
            >
              <ArrowDownToLine className="h-4 w-4" /> Download received file
            </a>
          )}
          {completed && isReceiving && isNoteOnly && replyTarget && onReply && (
            <button
              type="button"
              onClick={() => onReply(replyTarget)}
              data-testid={`p2p-reply-note-${transfer.id}`}
              aria-label={`Reply to ${replyTarget}`}
              className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-lg border border-cyan-400/50 bg-cyan-400/10 px-3 py-2 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
            >
              <Reply className="h-4 w-4" aria-hidden="true" /> Reply
            </button>
          )}
          {completed && !isReceiving && <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-emerald-300"><Check className="h-4 w-4" /> Receiver confirmed completion</p>}
          {["complete", "failed", "declined", "cancelled"].includes(transfer.status) && (
            <button type="button" onClick={() => onCancel(transfer.id)} className="mt-3 block text-xs text-slate-400 underline hover:text-white">
              {transfer.downloadUrl ? "Remove download from memory" : "Dismiss transfer"}
            </button>
          )}
          {!completed && ["offered", "connecting", "transferring"].includes(transfer.status) && (
            <button type="button" onClick={() => onCancel(transfer.id)} className="mt-3 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs text-slate-400 hover:bg-rose-400/10 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300" aria-label={`Cancel transfer of ${transfer.file.name}`}>
              <X className="h-3.5 w-3.5" /> Cancel transfer
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

export function OfferCard({ offer, onAccept, onDecline, busy }: {
  offer: P2PFileOffer;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  busy: boolean;
}) {
  const isNoteOnly = offer.kind === "note" || isP2PNoteOnlyInfo(offer.file);
  return (
    <article className="rounded-xl border border-amber-300/20 bg-amber-300/[0.045] p-4">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-amber-300/15 bg-amber-300/[0.08]">
          {isNoteOnly ? <LockKeyhole className="h-5 w-5 shrink-0 text-cyan-300" /> : <FileGlyph name={offer.file.name} type={offer.file.type} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="break-all text-sm font-semibold text-slate-100">{offer.file.name}</h3>
            <span className="rounded-full border border-amber-300/20 px-2.5 py-1 text-[11px] text-amber-200">Decision needed</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {isNoteOnly ? "Standalone encrypted note · no file attached" : `${formatBytes(offer.file.size)} · ${offer.file.type || "Unspecified file type"}`}
          </p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
            <UserRound className="h-3.5 w-3.5 text-cyan-300" /> From <span className="min-w-0 break-all font-mono">{offer.from}</span>
            {offer.broadcast && <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">broadcast</span>}
            {offer.pqProtected && <span className="inline-flex items-center gap-1 rounded border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200"><LockKeyhole className="h-2.5 w-2.5" aria-hidden="true" /> PQ E2E · ML-KEM-768</span>}
          </p>
          {offer.retry && (
            <p className="mt-2 rounded border border-amber-300/25 bg-amber-300/10 px-2 py-1.5 text-xs text-amber-100" data-testid={`p2p-offer-retry-${offer.id}`}>
              Your earlier handover of this file failed. This is automatic retry {offer.retry.attempt} of {offer.retry.maxAttempts}; nothing is received unless you accept again.
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-slate-400">
            {isNoteOnly
              ? "The encrypted note will be delivered over WebRTC after you accept."
              : "The file will not be received until you accept. Only accept files you expected."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} {...activityAttributes(busy ? "working" : "idle")} onClick={() => onAccept(offer.id)} className={`${activityClassName} inline-flex min-h-9 items-center gap-2 rounded-lg bg-emerald-300 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-200 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200`}>
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} {busy ? "Accepting offer" : "Accept and receive"}
              {busy && <ActivityIndicator compact state="working" label="Working" />}
            </button>
            <button type="button" disabled={busy} onClick={() => onDecline(offer.id)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-600 px-3 py-2 text-xs font-medium text-slate-300 hover:border-rose-300/40 hover:text-rose-200 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
              <X className="h-4 w-4" /> Decline
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function P2PFileExchange({ initialFile = null }: Props) {
  const search = useSearch();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const {
    connected, connecting, reconnect, address, broadcastMuted, setBroadcastMuted,
    offers, transfers, sendFile, sendStandaloneNote, sendNote, accept, decline, cancel, error, verifyChunk, pendingSendOffers = 0,
  } = useP2PFiles();
  const [view, setView] = useState<View>(() => new URLSearchParams(search).get("p2p") === "receive" ? "receive" : "send");
  const [file, setFile] = useState<File | null>(initialFile);
  const [recipient, setRecipient] = useState("");
  const [initialNote, setInitialNote] = useState("");
  const [broadcast, setBroadcast] = useState(false);
  const [sending, setSending] = useState(false);
  const [busyOffer, setBusyOffer] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [muteSaving, setMuteSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const noteInputRef = useRef<HTMLInputElement>(null);
  const focusReplyNoteRef = useRef(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previousAccount = useRef(user?.id);
  const openReceive = new URLSearchParams(search).get("p2p") === "receive";

  useEffect(() => {
    setBroadcast(new URLSearchParams(search).get("offer") === "broadcast");
  }, [search, user?.id]);
  useEffect(() => { if (openReceive) setView("receive"); }, [openReceive]);
  useEffect(() => {
    if (view === "send" && focusReplyNoteRef.current) {
      focusReplyNoteRef.current = false;
      noteInputRef.current?.focus();
    }
  }, [view]);
  useEffect(() => setFile(initialFile ?? null), [initialFile]);
  useEffect(() => {
    if (previousAccount.current !== user?.id) {
      previousAccount.current = user?.id;
      setRecipient("");
      setInitialNote("");
      setBroadcast(false);
      setActionError("");
      setSending(false);
    }
  }, [user?.id]);

  const chooseFile = (selected?: File) => {
    setActionError("");
    if (!selected) return;
    if (selected.size > P2P_MAX_FILE_BYTES) {
      setActionError(`This file exceeds the ${fileLimit} transfer limit.`);
      return;
    }
    setFile(selected);
  };

  const handleSend = async () => {
    const noteToSend = initialNote.trim();
    const standaloneNote = !file && !broadcast && noteToSend.length > 0;
    if (!file && !standaloneNote) {
      setActionError(broadcast ? "Choose a file before sending a broadcast offer." : "Choose a file or enter an encrypted note before sending.");
      return;
    }
    if (file && file.size > P2P_MAX_FILE_BYTES) {
      setActionError(`This file exceeds the ${fileLimit} transfer limit.`);
      return;
    }
    const exactRecipient = recipient;
    if (!broadcast && !exactRecipient.trim()) {
      setActionError("Enter the recipient’s exact wave address, or choose broadcast explicitly.");
      return;
    }
    if (!connected) {
      setActionError("Connect to the peer network before sending.");
      return;
    }
    setSending(true);
    setActionError("");
    const account = previousAccount.current;
    try {
      if (standaloneNote) {
        if (!sendStandaloneNote) throw new Error("Standalone encrypted notes are unavailable.");
        await sendStandaloneNote(exactRecipient, noteToSend);
        if (previousAccount.current === account) {
          setInitialNote("");
        }
      } else if (file) {
        await (noteToSend
          ? sendFile(file, broadcast ? null : exactRecipient, noteToSend)
          : sendFile(file, broadcast ? null : exactRecipient));
        if (previousAccount.current === account) {
          setFile(selected => selected === file ? null : selected);
          setInitialNote("");
        }
      }
    } catch (sendError) {
      if (previousAccount.current === account) setActionError(sendError instanceof Error ? sendError.message : "Could not send this offer. Try again.");
    } finally {
      if (previousAccount.current === account) setSending(false);
    }
  };

  const handleAccept = async (id: string) => {
    setBusyOffer(id);
    setActionError("");
    try { await accept(id); }
    catch (acceptError) { setActionError(acceptError instanceof Error ? acceptError.message : "Could not accept this file offer."); }
    finally { setBusyOffer(null); }
  };

  const handleMute = async () => {
    setMuteSaving(true);
    setActionError("");
    try { await setBroadcastMuted(!broadcastMuted); }
    catch (muteError) { setActionError(muteError instanceof Error ? muteError.message : "Could not update broadcast reception."); }
    finally { setMuteSaving(false); }
  };

  const handleReplyNote = (peerAddress: string) => {
    const trimmed = peerAddress.trim();
    if (!trimmed) return;
    setBroadcast(false);
    setFile(null);
    if (inputRef.current) inputRef.current.value = "";
    if (recipient.trim() && recipient.trim() !== trimmed) {
      setInitialNote("");
    }
    setRecipient(trimmed);
    setActionError("");
    if (view === "send") {
      noteInputRef.current?.focus();
    } else {
      focusReplyNoteRef.current = true;
      setView("send");
    }
  };

  const pendingOffers = offers ?? [];
  const activeCount = (transfers ?? []).filter((transfer) => ["connecting", "transferring"].includes(transfer.status)).length;
  const outgoingActive = (transfers ?? []).some((transfer) =>
    transfer.direction !== "receiving" && ["connecting", "transferring"].includes(transfer.status),
  );
  const incomingActive = (transfers ?? []).some((transfer) =>
    transfer.direction === "receiving" && ["connecting", "transferring"].includes(transfer.status),
  );
  const incomingComplete = (transfers ?? []).some((transfer) =>
    transfer.direction === "receiving" && transfer.status === "complete",
  );
  const sentComplete = (transfers ?? []).some((transfer) =>
    transfer.direction !== "receiving" && transfer.status === "complete",
  );
  const outgoingWaiting = (transfers ?? []).some((transfer) =>
    transfer.direction !== "receiving" && transfer.status === "offered",
  );
  const outgoingFailed = (transfers ?? []).some((transfer) =>
    transfer.direction !== "receiving" && transfer.status === "failed",
  );
  const incomingFailed = (transfers ?? []).some((transfer) =>
    transfer.direction === "receiving" && transfer.status === "failed",
  );
  const sendActivity = sending || outgoingActive ? "working" : actionError || error ? "error" : outgoingWaiting || pendingSendOffers > 0 ? "waiting" : outgoingFailed ? "error" : sentComplete ? "success" : "idle";
  const receiveActivity = incomingActive || busyOffer ? "working" : actionError || error ? "error" : pendingOffers.length ? "waiting" : incomingFailed ? "error" : incomingComplete ? "success" : "idle";
  const sendLabel = sendActivity === "working" ? (sending ? "Sending offer" : "Sending file")
    : sendActivity === "waiting" ? (outgoingWaiting ? "Waiting for acceptance" : "Waiting for offer response")
    : sendActivity === "error" ? "Failed" : sendActivity === "success" ? "Receipt confirmed" : "Ready";
  const receiveLabel = receiveActivity === "working" ? (busyOffer ? "Accepting" : "Receiving")
    : receiveActivity === "waiting" ? "Offer waiting" : receiveActivity === "error" ? "Failed"
    : receiveActivity === "success" ? "Received" : "Ready";
  const isAdmin = user?.role === "admin";
  const tabViews: View[] = isAdmin ? ["send", "receive", "admin"] : ["send", "receive"];
  const handleTabKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const currentIndex = Math.max(0, tabViews.indexOf(view));
    const count = tabViews.length;
    const nextIndex = event.key === "ArrowRight" ? (currentIndex + 1) % count
      : event.key === "ArrowLeft" ? (currentIndex - 1 + count) % count
        : event.key === "Home" ? 0
          : event.key === "End" ? count - 1 : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    setView(tabViews[nextIndex]);
    tabRefs.current[nextIndex]?.focus();
  };

  if (authLoading) {
    return <section data-activity-surface className="mx-auto max-w-5xl animate-pulse rounded-2xl border border-slate-700 bg-slate-900/70 p-6" aria-label="Loading file exchange"><div className="h-5 w-48 rounded bg-slate-700" /><div className="mt-5 h-24 rounded-xl bg-slate-800" /><div className="mt-4 h-32 rounded-xl bg-slate-800" /></section>;
  }
  if (!isAuthenticated) {
    return <section className="mx-auto max-w-3xl rounded-2xl border border-slate-700 bg-slate-900/80 p-6 sm:p-8">
      <div className="grid h-12 w-12 place-items-center rounded-xl border border-cyan-300/20 bg-cyan-300/10 text-cyan-200"><LockKeyhole className="h-5 w-5" /></div>
      <h2 className="mt-5 text-xl font-semibold text-slate-100">Sign in to exchange files</h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-400">Your wave address identifies you to friends and family. Sign in to send a file or manage incoming offers.</p>
      <Link href="/auth" className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-cyan-300 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200">Sign in <ArrowUpRight className="h-4 w-4" /></Link>
    </section>;
  }

  return (
    <section data-activity-surface className="mx-auto max-w-5xl space-y-5 text-slate-100">
      <header className="relative overflow-hidden rounded-2xl border border-slate-700/80 bg-[radial-gradient(ellipse_at_top_right,rgba(34,211,238,0.12),transparent_50%),linear-gradient(135deg,rgba(15,23,42,0.98),rgba(11,25,39,0.98))] p-5 sm:p-7">
        <div className="absolute -right-8 -top-10 h-44 w-44 rounded-full border border-cyan-200/[0.08]" />
        <div className="absolute -right-1 top-0 h-28 w-28 rounded-full border border-cyan-200/[0.08]" />
        <div className="relative flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-300/15 bg-cyan-300/[0.06] px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.16em] text-cyan-200"><Radio className="h-3.5 w-3.5" /> Direct file exchange</div>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl">Send with a clear receipt.</h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-400">Choose a person by their registered wave address, or make an intentional broadcast offer. Sending is not delivery: receipt is confirmed only when the other person completes the transfer.</p>
          </div>
          <div className="flex shrink-0 items-center gap-2 self-start rounded-xl border border-slate-700 bg-slate-950/40 px-3.5 py-2.5">
            <span className={`relative flex h-2.5 w-2.5 ${connected ? "" : "opacity-60"}`}><span className={`absolute inline-flex h-full w-full rounded-full ${connected ? "animate-ping bg-emerald-400/50" : "bg-slate-500"}`} /><span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${connected ? "bg-emerald-300" : connecting ? "bg-amber-300" : "bg-slate-500"}`} /></span>
            <span role="status" className="text-xs font-medium text-slate-200">{connected ? "Peer network connected" : connecting ? "Connecting to peers" : "Not connected"}</span>
          </div>
        </div>
        <div className="relative mt-6 grid grid-cols-1 gap-3 border-t border-slate-700/70 pt-4 sm:grid-cols-3">
          <div className="min-w-0"><div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-500">Your wave address</div><div className="mt-1 truncate font-mono text-sm text-cyan-100" title={address ?? undefined}>{address ?? "Address unavailable"}</div></div>
          <div><div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-500">Active transfers</div><div className="mt-1 flex items-center gap-2 text-sm text-slate-200"><Signal className="h-4 w-4 text-cyan-300" /> {activeCount} in progress</div></div>
          <div><div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-500">Live P2P file limit</div><div className="mt-1 text-sm text-slate-200">{fileLimit} · any file type</div></div>
          </div>
        </header>
        <WalletMediaLinks surface="p2p" waveAddress={address ?? undefined} />
        <Link href="/workspace/wls-files" className="inline-flex min-h-11 items-center rounded-lg border border-cyan-300/30 px-4 py-2 text-sm text-cyan-100 hover:bg-cyan-300/10">
          Separate workflow: WLS file requests and NexusOS receipts · up to 64 KiB
        </Link>

      {(error || actionError || (!connected && !connecting)) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-300/25 bg-rose-300/[0.06] px-4 py-3 text-sm text-rose-100">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-rose-300" />
          <div className="min-w-0 flex-1">
            {error && <p role="alert">{error}</p>}
            {actionError && actionError !== error && <p role="alert">{actionError}</p>}
            {!error && !actionError && <p>P2P is not connected.</p>}
          </div>
          {!connected && !connecting && <button type="button" onClick={reconnect} className="min-h-10 rounded-lg border border-rose-300/40 px-3 font-medium hover:bg-rose-300/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200">Reconnect</button>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/70">
          <div className="flex flex-wrap border-b border-slate-700/70 p-1.5" role="tablist" aria-label="File exchange mode" onKeyDown={handleTabKeyDown}>
            <button ref={element => { tabRefs.current[0] = element; }} type="button" role="tab" id="p2p-send-tab" aria-controls="p2p-send-panel" aria-selected={view === "send"} tabIndex={view === "send" ? 0 : -1} onClick={() => setView("send")} {...activityAttributes(sendActivity)} className={`${activityClassName} flex min-h-10 min-w-0 flex-1 flex-wrap items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${view === "send" ? "bg-cyan-300/10 text-cyan-100" : "text-slate-400 hover:text-slate-200"}`}><Upload className="h-4 w-4 shrink-0" /> <span>Send a file</span> <ActivityIndicator compact state={sendActivity} label={sendLabel} /></button>
            <button ref={element => { tabRefs.current[1] = element; }} type="button" role="tab" id="p2p-receive-tab" aria-controls="p2p-receive-panel" aria-selected={view === "receive"} tabIndex={view === "receive" ? 0 : -1} onClick={() => setView("receive")} data-testid="p2p-receive-tab" {...activityAttributes(receiveActivity)} className={`${activityClassName} flex min-h-10 min-w-0 flex-1 flex-wrap items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${view === "receive" ? "bg-cyan-300/10 text-cyan-100" : "text-slate-400 hover:text-slate-200"}`}><ArrowDownToLine className="h-4 w-4 shrink-0" /> <span>Receive</span> {pendingOffers.length > 0 && <span className="rounded-full bg-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">{pendingOffers.length}</span>} <ActivityIndicator compact state={receiveActivity} label={receiveLabel} /></button>
            {isAdmin && (
              <button ref={element => { tabRefs.current[2] = element; }} type="button" role="tab" id="p2p-admin-tab" aria-controls="p2p-admin-panel" aria-selected={view === "admin"} tabIndex={view === "admin" ? 0 : -1} onClick={() => setView("admin")} data-testid="p2p-admin-tab" className={`flex min-h-10 min-w-0 flex-1 flex-wrap items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${view === "admin" ? "bg-amber-400/15 text-amber-200" : "text-slate-400 hover:text-slate-200"}`}><ShieldCheck className="h-4 w-4 shrink-0" /> <span>Admin</span></button>
            )}
          </div>

            <div id="p2p-send-panel" className="space-y-5 p-4 sm:p-6" role="tabpanel" aria-labelledby="p2p-send-tab" hidden={view !== "send"}>
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.12em] text-slate-300" htmlFor="p2p-file-input">File to send</label>
                <input ref={inputRef} id="p2p-file-input" data-testid="p2p-file-input" type="file" className="sr-only" onChange={(event) => { chooseFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
                {file ? (
                  <div className="flex items-center gap-3 rounded-xl border border-cyan-300/20 bg-cyan-300/[0.045] p-3">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-slate-800"><FileGlyph name={file.name} type={file.type} /></div>
                    <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-slate-100">{file.name}</div><div className="mt-0.5 text-xs text-slate-400">{formatBytes(file.size)} · {file.type || "Unspecified file type"}</div></div>
                    <button type="button" onClick={() => { setFile(null); if (inputRef.current) inputRef.current.value = ""; }} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-700 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300" aria-label="Remove selected file"><X className="h-4 w-4" /></button>
                  </div>
                ) : (
                  <button type="button" onClick={() => inputRef.current?.click()} className="flex min-h-32 w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-600 bg-slate-950/25 px-4 py-6 text-center hover:border-cyan-300/50 hover:bg-cyan-300/[0.025] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
                    <span className="grid h-10 w-10 place-items-center rounded-xl border border-slate-700 bg-slate-800 text-cyan-200"><Upload className="h-5 w-5" /></span>
                    <span className="mt-3 text-sm font-medium text-slate-200">Choose any file</span>
                    <span className="mt-1 text-xs text-slate-400">Up to {fileLimit} · any file type · optional for direct encrypted notes</span>
                  </button>
                )}
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                  <label htmlFor="p2p-recipient" className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">Recipient</label>
                  <button type="button" role="switch" aria-checked={broadcast} onClick={() => { setBroadcast(!broadcast); setActionError(""); }} data-testid="p2p-broadcast-mode" className={`inline-flex min-h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${broadcast ? "border-amber-300/35 bg-amber-300/10 text-amber-100" : "border-slate-700 bg-slate-800/70 text-slate-400"}`}><Radio className="h-3.5 w-3.5" />{broadcast ? "Broadcast offer on" : "Broadcast offer off"}<span className={`h-3.5 w-6 rounded-full p-0.5 ${broadcast ? "bg-amber-300/50" : "bg-slate-600"}`}><span className={`block h-2.5 w-2.5 rounded-full bg-slate-100 transition-transform ${broadcast ? "translate-x-2.5" : ""}`} /></span></button>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                  <input id="p2p-recipient" data-testid="p2p-recipient" type="text" autoComplete="off" spellCheck={false} value={recipient} onChange={(event) => setRecipient(event.target.value)} disabled={broadcast} placeholder={broadcast ? "Broadcast offer to online, unmuted receivers" : "Enter the exact registered wave address"} className="min-h-11 w-full flex-1 rounded-lg border border-slate-700 bg-slate-950/60 px-3.5 text-sm text-slate-100 placeholder:text-slate-600 disabled:cursor-not-allowed disabled:opacity-60 focus:border-cyan-300/60 focus:outline-none focus:ring-2 focus:ring-cyan-300/15" />
                  {!broadcast && <WaveRecipientPicker isAuthenticated={isAuthenticated} accountKey={user?.id} onSelect={setRecipient} />}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-500">{broadcast ? "An offer is visible only to accounts that are online and listening. Each person chooses whether to accept." : "Direct delivery is addressed only to this exact wave address."}</p>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor="p2p-initial-note" className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">
                    {file || broadcast ? "Optional encrypted note" : "Encrypted note (standalone or with a file)"}
                  </label>
                  <span className="text-[11px] text-slate-500">{initialNote.length}/{P2P_MAX_NOTE_CHARS} · PQ WebRTC only</span>
                </div>
                <input
                  ref={noteInputRef}
                  id="p2p-initial-note"
                  data-testid="p2p-initial-note"
                  type="text"
                  maxLength={P2P_MAX_NOTE_CHARS}
                  value={initialNote}
                  onChange={(event) => setInitialNote(event.target.value)}
                  placeholder={file || broadcast ? "Optional short note — encrypted after accept, never sent over signaling" : "Send a short encrypted note without attaching a file — never sent over signaling"}
                  className="min-h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-300/60 focus:outline-none focus:ring-2 focus:ring-cyan-300/15"
                />
              </div>

              <button type="button" onClick={handleSend} disabled={sending || !connected} data-testid="p2p-send" {...activityAttributes(sending ? "working" : "idle")} className={`${activityClassName} inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-300 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200`}>
                {sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ArrowUpRight className="h-4 w-4" />}{sending ? "Sending offer…" : broadcast ? "Send broadcast offer" : !file && initialNote.trim() ? "Send encrypted note" : "Send to recipient"}{sending && <ActivityIndicator compact state="working" label="Working" />}
              </button>
              <p className="text-center text-xs leading-relaxed text-slate-400">For a direct transfer, ask the recipient to open <Link href="/workspace/transmission?p2p=receive" target="_blank" rel="noopener noreferrer" className="text-cyan-200 underline underline-offset-2">P2P Receive</Link> and wait for their connection before you send. Keep both pages open until receipt is confirmed.</p>

              <PublicBroadcastSubmit
                selectedFile={file}
                initialNote={initialNote}
                isAuthenticated={isAuthenticated}
                onSelectFile={chooseFile}
              />
            </div>
            <div id="p2p-receive-panel" className="space-y-5 p-4 sm:p-6" role="tabpanel" aria-labelledby="p2p-receive-tab" hidden={view !== "receive"}>
              <p role="status" className="text-sm text-cyan-100">{connected
                ? "Ready to receive. Keep this page open and ask the sender to send or retry the offer."
                : connecting ? "Connecting. Wait before asking the sender to send." : "Not ready to receive. Reconnect first."}</p>
              <div className="flex items-start justify-between gap-4 rounded-xl border border-slate-700 bg-slate-950/35 p-4">
                <div className="flex gap-3">
                  <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${broadcastMuted ? "bg-slate-800 text-slate-400" : "bg-emerald-300/10 text-emerald-200"}`}><Wifi className="h-5 w-5" /></div>
                  <div><h2 className="text-sm font-semibold text-slate-100">Broadcast reception</h2><p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-400">{broadcastMuted ? "Broadcast offers are muted for this account." : "This account can receive broadcast offers while online."} Direct offers can still be addressed to your wave address.</p></div>
                </div>
                <button type="button" role="switch" aria-checked={!broadcastMuted} aria-label={broadcastMuted ? "Unmute broadcast reception" : "Mute broadcast reception"} data-testid="p2p-mute" disabled={muteSaving} onClick={handleMute} className={`relative h-7 w-12 shrink-0 rounded-full p-1 transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${broadcastMuted ? "bg-slate-700" : "bg-emerald-400/70"}`}><span className={`block h-5 w-5 rounded-full bg-slate-100 transition-transform ${broadcastMuted ? "" : "translate-x-5"}`} /></button>
              </div>

              <div>
                <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold text-slate-100">Offers awaiting your decision</h2><span className="text-xs text-slate-500">{pendingOffers.length} pending</span></div>
                {pendingOffers.length ? <div className="space-y-3">{pendingOffers.map((offer) => <OfferCard key={offer.id} offer={offer} busy={busyOffer === offer.id} onAccept={handleAccept} onDecline={decline} />)}</div> : (
                  <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/20 px-4 py-8 text-center">
                    <div className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-slate-700 bg-slate-800 text-slate-400"><ArrowDownToLine className="h-4 w-4" /></div>
                    <p className="mt-3 text-sm font-medium text-slate-300">No pending file offers</p>
                    <p className="mt-1 text-xs text-slate-500">New direct and eligible broadcast offers will appear here.</p>
                  </div>
                )}
              </div>
            </div>
            {isAdmin && (
              <div id="p2p-admin-panel" className="p-4 sm:p-6" role="tabpanel" aria-labelledby="p2p-admin-tab" hidden={view !== "admin"}>
                <AdminBroadcastQueue />
              </div>
            )}
        </div>

        <aside className="min-w-0 space-y-5">
          <div className="rounded-2xl border border-slate-700/80 bg-slate-900/70 p-4 sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-2"><div><h2 className="text-sm font-semibold text-slate-100">Transfer activity</h2><p className="mt-1 text-xs text-slate-500">Status reflects peer receipt, not just upload.</p></div><span className="rounded-full border border-slate-700 px-2 py-1 text-[10px] uppercase tracking-wider text-slate-400">{(transfers ?? []).length} total</span></div>
            {transfers?.length ? (
              <div className="space-y-3">
                {[...transfers].slice().reverse().map((transfer) => <TransferRow key={transfer.id} transfer={transfer} onCancel={cancel} onVerifyChunk={verifyChunk} onSendNote={sendNote} onReply={handleReplyNote} />)}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/20 px-4 py-8 text-center">
                <div className="mx-auto grid h-10 w-10 place-items-center rounded-full border border-slate-700 bg-slate-800 text-slate-400"><File className="h-4 w-4" /></div>
                <p className="mt-3 text-sm font-medium text-slate-300">No transfers yet</p>
                <p className="mt-1 text-xs text-slate-500">Your sent and received files will be tracked here.</p>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-amber-300/15 bg-amber-300/[0.035] p-4 sm:p-5">
            <div className="flex items-start gap-3"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" /><div><h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-amber-100">Know how delivery works</h2>
              <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-400">
                <li>• The receiver must keep this workspace open to accept and receive a file.</li>
                <li>• The sender must stay online until the transfer finishes.</li>
                <li>• Broadcast offers reach only online accounts with broadcast reception unmuted.</li>
                <li>• Devices connect directly when they can. If a network blocks that (for example, two devices on the same home Wi-Fi), the transfer goes through a Cloudflare relay (TURN). Files and notes stay end-to-end encrypted; Cloudflare can see both devices’ IP addresses, the time and the amount of data, but not the contents. A connection is still not guaranteed.</li>
                <li>• This is not an emergency-alert guarantee. Do not use it for urgent or safety-critical delivery.</li>
                <li>• Received files are never opened automatically. Download only files you trust.</li>
              </ul>
            </div></div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-700/80 bg-slate-900/50 px-4 py-3">
            <div className="min-w-0"><p className="text-xs font-medium text-slate-200">Need a live camera broadcast?</p><p className="mt-1 text-[11px] text-slate-500">That is a separate feature, not file transfer.</p></div>
            <div className="flex flex-col gap-2"><Link href="/p2p" className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-600 px-3 text-xs font-medium text-slate-300 hover:border-cyan-300/40 hover:text-cyan-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">Live &amp; sats market <ArrowUpRight className="h-3.5 w-3.5" /></Link><Link href="/wave-vault" className="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-600 px-3 text-xs text-slate-300 hover:text-cyan-100">Private wave files</Link></div>
          </div>
        </aside>
      </div>
    </section>
  );
}
