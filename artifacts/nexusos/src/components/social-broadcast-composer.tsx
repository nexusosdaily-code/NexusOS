import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { OfferCard, TransferRow } from "@/components/p2p-file-exchange";
import ManualSocialPublish from "@/components/manual-social-publish";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import { useP2PFiles } from "@/hooks/use-p2p-files";
import { useWaveVault, type VaultIndex } from "@/hooks/use-wave-vault";
import { draftContentPath, isReadyBroadcastDraft, ownsBroadcastDraft, previewKind, readBroadcastDraft, uploadBroadcastDraft } from "@/lib/social-broadcast-drafts";
import { SOCIAL_BROADCAST_DRAFT_FOLDER, SOCIAL_BROADCAST_DRAFT_LIMITS, type VaultFile } from "@shared/wave-vault";

type Audience = "private" | "public";
type Work = "upload" | "preview" | "discard" | "prepare" | "offer";
const field = "min-h-11 rounded-xl border border-[#adbfba] bg-white px-3 py-2 text-sm";
const action = `${field} font-semibold text-[#24453f] hover:bg-[#eef4ef] disabled:cursor-not-allowed disabled:opacity-50`;
const primary = "min-h-11 rounded-xl bg-[#294e44] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1f4038] disabled:cursor-not-allowed disabled:opacity-50";
const limits = SOCIAL_BROADCAST_DRAFT_LIMITS;
const sizeText = (size: number) => size < 1024 ? `${size} bytes` : `${(size / 1024 ** (size < 1024 ** 2 ? 1 : 2)).toFixed(1)} ${size < 1024 ** 2 ? "KiB" : "MiB"}`;
const states: Record<VaultFile["status"], string> = {
  ready: "Saved privately", pending: "Upload not confirmed", uploading: "Upload in progress",
  failed: "Upload failed", deleting: "Cleanup pending",
};

function FilePreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const kind = previewKind(file.type);
  useLayoutEffect(() => {
    setFailed(false);
    if (!kind) { setUrl(null); return; }
    const href = URL.createObjectURL(file);
    setUrl(href);
    return () => URL.revokeObjectURL(href);
  }, [file, kind]);
  if (!kind || failed) return <p className="text-sm text-[#475e56]">No preview available for this file. You can still share the original.</p>;
  if (!url) return null;
  const error = () => setFailed(true);
  return <div className="min-w-0 rounded-xl border border-[#ccd8ce] bg-[#eef3eb] p-3">
    {kind === "image" && <img src={url} onError={error} alt="Preview of the selected file" className="max-h-52 max-w-full rounded-md object-contain" />}
    {kind === "video" && <video src={url} onError={error} aria-label="Video preview" controls playsInline preload="metadata" className="max-h-52 max-w-full rounded-md" />}
    {kind === "audio" && <audio src={url} onError={error} aria-label="Audio preview" controls preload="metadata" className="w-full max-w-sm" />}
  </div>;
}

export default function SocialBroadcastComposer({ ownerId, username }: { ownerId: string; username?: string }) {
  const vault = useWaveVault(true, ownerId);
  const client = useQueryClient();
  const peer = useP2PFiles();
  const [picked, setPicked] = useState<File | null>(null);
  const [preview, setPreview] = useState<File | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [recipient, setRecipient] = useState("");
  const [approval, setApproval] = useState("");
  const [work, setWork] = useState<Work | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accepting, setAccepting] = useState<string | null>(null);
  const [savingMute, setSavingMute] = useState(false);
  const current = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    current.current?.abort();
    current.current = null;
  }, []);
  // A keyed composer is unmounted before a different signed-in identity is rendered.
  const drafts = vault.files.data?.files.filter(file => ownsBroadcastDraft(file, ownerId)) ?? [];
  const draft = drafts.find(file => file.id === draftId);
  const ready = draft && isReadyBroadcastDraft(draft) ? draft : null;
  const target = recipient.trim();
  const reviewKey = ready && audience && (audience === "public" || target) ?
    JSON.stringify([ready.id, ready.name, ready.size, ready.mediaType, ready.sha256, audience, audience === "private" ? target : null]) : "";
  const approved = !!reviewKey && reviewKey === approval;
  const connection = useRef(peer.connected);
  connection.current = peer.connected;

  useEffect(() => {
    if (draftId && !draft && vault.files.isSuccess && !vault.files.isFetching && !work) {
      setDraftId(null);
      setPreview(null);
      setApproval("");
    }
  }, [draftId, draft, vault.files.isSuccess, vault.files.isFetching, work]);

  const clearReview = () => { setApproval(""); setNotice(""); setError(""); };
  const chooseRecipient = (value: string) => { setRecipient(value); clearReview(); };
  const selectDraft = (file: VaultFile) => {
    setDraftId(file.id);
    setPicked(null);
    setPreview(null);
    clearReview();
  };
  const pick = (file?: File) => {
    if (!file) return;
    clearReview();
    if (file.size > limits.maxBytes) { setError("Choose a file no larger than 32 MiB."); return; }
    setDraftId(null);
    setPreview(null);
    setPicked(file);
  };

  async function run(kind: Work, operation: (signal: AbortSignal) => Promise<void>, refresh = false) {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setWork(kind);
    setError("");
    setNotice("");
    // The existing upload transport has its own ten-minute watchdog. Reads
    // and metadata requests are also bounded, including during a slow reload.
    const timer = window.setTimeout(() => controller.abort(new Error("The draft request timed out.")),
      kind === "upload" ? 10 * 60_000 : 60_000);
    try { await operation(controller.signal); }
    catch (cause) {
      if (current.current === controller) {
        const reason = controller.signal.aborted ? controller.signal.reason : cause;
        setError(reason instanceof Error ? reason.message : "The request could not be completed.");
      }
    } finally {
      window.clearTimeout(timer);
      if (current.current === controller) {
        current.current = null;
        setWork(null);
        if (refresh) void vault.refresh();
      }
    }
  }

  function save() {
    if (!picked || !vault.files.data?.storageReady || drafts.length >= limits.maxFiles) return;
    const local = picked;
    setApproval("");
    setPercent(null);
    void run("upload", async signal => {
      const name = local.name.trim();
      const mediaType = local.type || "application/octet-stream";
      const { file, uploadUrl } = await vault.createFile({ name, size: local.size, mediaType, folder: SOCIAL_BROADCAST_DRAFT_FOLDER }, signal);
      signal.throwIfAborted();
      if (!file || !ownsBroadcastDraft(file, ownerId) || file.name !== name || file.size !== local.size ||
        file.mediaType !== mediaType || file.status !== "pending" || uploadUrl !== draftContentPath(file.id)) {
        throw new Error("The private reservation could not be verified. No file bytes were sent.");
      }
      const saved = await uploadBroadcastDraft(file, local, signal, setPercent);
      signal.throwIfAborted();
      client.setQueryData<VaultIndex>(["wave-vault", ownerId], previous => previous && ({
        ...previous, files: [saved, ...previous.files.filter(item => item.id !== saved.id)],
      }));
      setDraftId(saved.id);
      setPicked(null);
      setPreview(local);
      setNotice("Draft saved privately. Nothing was sent.");
    }, true);
  }

  function discard() {
    if (!draft) return;
    const id = draft.id;
    setApproval("");
    void run("discard", async signal => {
      await vault.deleteFile(id, signal);
      signal.throwIfAborted();
      client.setQueryData<VaultIndex>(["wave-vault", ownerId], previous => previous && ({
        ...previous, files: previous.files.filter(item => item.id !== id),
      }));
      setDraftId(null);
      setPreview(null);
      setNotice("Draft discarded. Previously received copies are not recalled.");
    }, true);
  }

  function send() {
    if (!approved || !ready || !peer.connected || !audience) return;
    const exactTarget = audience === "private" ? target : null;
    setApproval("");
    void run("prepare", async signal => {
      const file = await readBroadcastDraft(ready, signal);
      signal.throwIfAborted();
      if (!connection.current) throw new Error("The peer connection was lost. Reconnect and review before trying again.");
      setWork("offer");
      await peer.sendFile(file, exactTarget);
      signal.throwIfAborted();
      setNotice("Offer sent. Check P2P activity for acceptance and delivery status.");
    });
  }

  const accept = async (id: string) => {
    setAccepting(id);
    setError("");
    try { await peer.accept(id); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not accept this file."); }
    finally { setAccepting(null); }
  };
  const toggleMute = async () => {
    setSavingMute(true);
    try { await peer.setBroadcastMuted(!peer.broadcastMuted); }
    catch { /* The shared peer hook displays the error. */ }
    finally { setSavingMute(false); }
  };

  return <div className="min-w-0 space-y-7 text-[#263e35]">
    <section aria-labelledby="broadcast-drafts-title" className="min-w-0 space-y-3">
      <h2 id="broadcast-drafts-title" className="text-lg font-semibold">1. Upload a private draft</h2>
      <p className="text-sm text-[#475e56]">Up to 32 MiB per file and {limits.maxFiles} saved drafts per account. Selecting or uploading a file does not send an offer.</p>
      {vault.files.isPending && <p role="status" className="text-sm">Checking private storage…</p>}
      {vault.files.isError && <p role="alert" className="text-sm text-red-800">Could not load your private drafts. Use Refresh drafts to retry.</p>}
      {vault.files.isSuccess && !vault.files.data.storageReady && <p role="alert" className="text-sm text-red-800">Private App Storage is unavailable. Upload and retrieval cannot proceed until storage verifies its privacy settings.</p>}
      <label className="block text-sm font-semibold">Choose a file
        <input type="file" disabled={!!work} data-testid="broadcast-file-input"
          onChange={event => { pick(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}
          className="mt-2 block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-[#e0ede2] file:px-4 file:font-semibold file:text-[#27443c]" />
      </label>
      {picked && <div className="space-y-3">
        <p className="break-words text-sm"><strong>{picked.name}</strong> · {sizeText(picked.size)} · Selected locally</p>
        <FilePreview file={picked} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={!!work || !vault.files.data?.storageReady || drafts.length >= limits.maxFiles} onClick={save}>Save private draft</button>
          <button type="button" className={action} disabled={!!work} onClick={() => { setPicked(null); clearReview(); }}>Clear selection</button>
        </div>
      </div>}
      {work === "upload" && <div className="space-y-1">
        <p role="status" className="text-sm">{percent === 100 ? "Bytes uploaded. Waiting for storage verification…" : percent === null ? "Preparing or uploading private draft…" : `Uploading private draft: ${percent}%`}</p>
        <progress aria-label="Private draft upload progress" max={100} value={percent ?? undefined} className="w-full max-w-xs" />
      </div>}
      <div className="rounded-xl border border-[#d1dbd2] bg-white/80 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Saved drafts</h3>
          <button type="button" className={action} disabled={!!work || vault.files.isFetching} onClick={() => void vault.refresh()}>Refresh drafts</button>
        </div>
        {drafts.length === 0 && vault.files.isSuccess && <p className="mt-2 text-sm text-[#475e56]">You have no saved drafts.</p>}
        {drafts.length >= limits.maxFiles && <p className="mt-2 text-sm">Discard a saved draft before uploading another.</p>}
        {drafts.length > 0 && <ul className="mt-2 space-y-2">
          {drafts.map(item => <li key={item.id}>
            <button type="button" disabled={!!work} onClick={() => selectDraft(item)} aria-pressed={draftId === item.id}
              className={`${action} block w-full break-words text-left aria-pressed:border-[#294e44] aria-pressed:bg-[#e0ede2]`}>
              {item.name} <span className="font-normal">· {sizeText(item.size)} · {states[item.status]}</span>
            </button>
          </li>)}
        </ul>}
        {draft && <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {ready && previewKind(ready.mediaType) && !preview && <button type="button" className={action} disabled={!!work} onClick={() => void run("preview", async signal => {
              const file = await readBroadcastDraft(ready, signal);
              signal.throwIfAborted();
              setPreview(file);
            })}>Open private preview</button>}
            <button type="button" className={action} disabled={!!work} onClick={discard}>Discard selected draft</button>
          </div>
          {preview && <FilePreview file={preview} />}
        </div>}
      </div>
    </section>

    <section aria-labelledby="broadcast-audience-title" className="min-w-0 space-y-3 border-t border-[#d1dbd2] pt-5">
      <h2 id="broadcast-audience-title" className="text-lg font-semibold">2. Choose who can receive it</h2>
      <p className="text-sm text-[#475e56]">Keep this page open and stay online. Recipients decide whether to accept. Uploaded drafts are not public download links.</p>
      <fieldset disabled={!!work} className="min-w-0 space-y-3">
        <legend className="sr-only">P2P audience</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(["private", "public"] as const).map(value => <label key={value} className={`${field} flex items-start gap-2`}>
            <input className="mt-1 accent-[#294e44]" type="radio" name="broadcast-audience" checked={audience === value}
              onChange={() => { setAudience(value); clearReview(); }} />
            <span><strong>{value === "private" ? "Private P2P" : "Public P2P"}</strong>
              <span className="mt-1 block text-[#475e56]">{value === "private" ? "Only the registered recipient you choose." : "Eligible online peers can see the file name and size before accepting."}</span></span>
          </label>)}
        </div>
        {audience === "private" && <div className="min-w-0 space-y-2">
          <label className="block text-sm font-semibold">Exact recipient wave address
            <input className={`${field} mt-1 w-full`} value={recipient} onChange={event => chooseRecipient(event.target.value)}
              autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={300} placeholder="wnsp://Ψ(…)/recipient" />
          </label>
          <WaveRecipientPicker variant="light" isAuthenticated accountKey={ownerId} onSelect={chooseRecipient} excludeUsername={username} />
        </div>}
        {reviewKey && ready && <div className="space-y-2 rounded-xl border border-[#c2d1c5] bg-[#eef4ef] p-3">
          <h3 className="font-semibold">Review this offer</h3>
          <p className="break-all text-sm"><strong>{ready.name}</strong> · {sizeText(ready.size)} <span className="block">{audience === "private" ? `Only to ${target}` : "To eligible online NexusOS peers"}</span></p>
          <details className="text-xs"><summary>Saved file SHA-256</summary><code className="break-all">{ready.sha256}</code></details>
          <label className="flex items-start gap-2 text-sm font-medium">
            <input type="checkbox" checked={approved} onChange={event => setApproval(event.target.checked ? reviewKey : "")}
              className="mt-1 accent-[#294e44]" /> I approve this exact file and audience.
          </label>
        </div>}
      </fieldset>
      {!ready && <p className="text-sm text-[#475e56]">Select a verified saved draft to review an offer.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} onClick={send} disabled={!approved || !peer.connected || !!work}>
          {audience === "private" ? "Send private P2P offer" : audience === "public" ? "Send public P2P offer" : "Send P2P offer"}
        </button>
        {work && work !== "offer" && work !== "discard" && <button type="button" className={action}
          onClick={() => current.current?.abort(new Error(work === "upload" ? "Upload cancelled. Check Saved drafts before trying again." : "Draft read cancelled. Nothing was sent."))}>
          {work === "upload" ? "Cancel upload" : "Cancel draft read"}
        </button>}
      </div>
      {work && work !== "upload" && <p role="status" className="text-sm">{{
        discard: "Discarding private draft…", preview: "Reading and verifying private preview…",
        prepare: "Verifying the stored bytes before offering…", offer: "Waiting for the peer network to confirm the offer…",
      }[work]}</p>}
      {notice && <p role="status" className="rounded-lg bg-[#e0ede2] px-3 py-2 text-sm font-medium">{notice}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
    </section>

    <ManualSocialPublish ownerId={ownerId} draft={ready} disabled={!!work} />

    <section aria-labelledby="broadcast-peer-title" className="min-w-0 space-y-3 border-t border-[#d1dbd2] pt-5">
      <h2 id="broadcast-peer-title" className="text-lg font-semibold">P2P activity and receive</h2>
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="text-sm font-medium">{peer.connected ? "Peer network connected" : peer.connecting ? "Connecting to peers…" : "Peer network disconnected"}</p>
        {!peer.connected && !peer.connecting && <button type="button" className={action} onClick={peer.reconnect}>Reconnect</button>}
        <button type="button" className={action} aria-pressed={peer.broadcastMuted} onClick={() => void toggleMute()} disabled={!peer.connected || savingMute}>
          {peer.broadcastMuted ? "Unmute public offers" : "Mute public offers"}
        </button>
      </div>
      {peer.error && <p role="alert" className="text-sm text-red-800">{peer.error}</p>}
      {!peer.transfers.length && !peer.pendingSendOffers && <p className="text-sm text-[#475e56]">No file offers or transfers in this tab.</p>}
      {peer.offers.length > 0 && <div className="space-y-2 rounded-xl bg-slate-900 p-3">
        {peer.offers.map(offer => <OfferCard key={offer.id} offer={offer} onAccept={id => void accept(id)} onDecline={peer.decline} busy={accepting === offer.id} />)}
      </div>}
      {peer.transfers.filter(transfer => transfer.direction !== "receiving" || transfer.status !== "offered").map(transfer =>
        <div key={transfer.id} className="rounded-xl bg-slate-900"><TransferRow transfer={transfer} onCancel={peer.cancel} onVerifyChunk={peer.verifyChunk} /></div>)}
    </section>
  </div>;
}
