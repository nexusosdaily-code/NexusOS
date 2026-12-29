import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Globe2, Lock, Radio, Send, Share2, Trash2, UserPlus, LoaderCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import { useP2PFiles } from "@/hooks/use-p2p-files";
import { useAuth } from "@/hooks/use-auth";
import { P2P_MAX_FILE_BYTES } from "@shared/p2p-files";

/**
 * One sharing surface for every Spectral Media Store page. Changing who can
 * watch an upload and sending it person-to-person are content actions only:
 * nothing here moves NXT or sats.
 */
export type ShareableMedia = {
  id: string;
  filename: string;
  mimeType: string;
  fileSize: number;
  visibility?: string;
  isOwner?: boolean;
  canSendP2P?: boolean;
};
type Share = { id: string; address: string; createdAt: string | null };

export const VIDEOS_QUERY_KEY = ["/api/spectral-workspace/videos"];

async function jsonRequest<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method, credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error("Sign in to change sharing.");
  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status})`);
  return data as T;
}

/** Public/private choice shown on every upload form. */
export function UploadVisibilityChoice({ value, onChange, variant = "dark" }: {
  value: "public" | "private"; onChange: (value: "public" | "private") => void; variant?: "dark" | "light";
}) {
  const name = useId();
  const light = variant === "light";
  const options = [
    { value: "public" as const, label: "Public", hint: "Anyone can find and watch it", Icon: Globe2 },
    { value: "private" as const, label: "Private", hint: "Only you and people you share with", Icon: Lock },
  ];
  return <fieldset className="flex flex-wrap gap-2" data-testid="upload-visibility">
    <legend className={`mb-1 text-xs ${light ? "text-slate-600" : "text-slate-400"}`}>Who can watch this upload?</legend>
    {options.map(({ value: option, label, hint, Icon }) => {
      const active = value === option;
      return <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
        active ? (light ? "border-emerald-600 bg-emerald-50 text-emerald-900" : "border-violet-400/60 bg-violet-500/15 text-violet-100")
          : (light ? "border-slate-300 text-slate-700" : "border-white/10 text-slate-300")}`}>
        <input type="radio" name={name} value={option} checked={active} onChange={() => onChange(option)} className="sr-only"
          data-testid={`upload-visibility-${option}`} />
        <Icon className="h-3.5 w-3.5" aria-hidden />
        <span><strong>{label}</strong><span className="block opacity-70">{hint}</span></span>
      </label>;
    })}
  </fieldset>;
}

/** Button + dialog. Renders nothing when the viewer has no sharing options. */
export function MediaShareButton({ media, className, label = "Share" }: { media: ShareableMedia; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const busy = useRef(false);
  if (!media.isOwner && !media.canSendP2P) return null;
  const change = (next: boolean) => {
    if (!next && busy.current &&
      !window.confirm("A person-to-person send is still running. Closing this window stops it. Close anyway?")) return;
    setOpen(next);
  };
  return <>
    <button type="button" onClick={event => { event.stopPropagation(); setOpen(true); }}
      className={className ?? "inline-flex min-h-9 items-center gap-1.5 rounded-md border border-violet-400/40 px-3 text-xs text-violet-200 hover:bg-violet-500/15"}
      data-testid={`button-share-media-${media.id}`} aria-label={`${label}: ${media.filename}`}>
      <Share2 className="h-3.5 w-3.5" aria-hidden /> {label}
    </button>
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-[calc(100vw-1.5rem)] max-h-[90vh] overflow-x-hidden overflow-y-auto sm:max-w-lg" onClick={event => event.stopPropagation()}>
        <DialogHeader className="min-w-0 text-left">
          <DialogTitle className="break-words pr-6">Share “{media.filename}”</DialogTitle>
          <DialogDescription className="break-words">Sharing is free. Nothing here moves NXT or sats.</DialogDescription>
        </DialogHeader>
        {open && <div className="space-y-6">
          {media.isOwner && <AccessSettings media={media} />}
          {media.canSendP2P && <P2PSend media={media} onBusy={value => { busy.current = value; }} />}
        </div>}
      </DialogContent>
    </Dialog>
  </>;
}

function AccessSettings({ media }: { media: ShareableMedia }) {
  const client = useQueryClient();
  const { user } = useAuth();
  const base = `/api/spectral-workspace/video/${encodeURIComponent(media.id)}`;
  const [visibility, setVisibility] = useState(media.visibility === "private" ? "private" : "public");
  const [shares, setShares] = useState<Share[] | null>(null);
  const [max, setMax] = useState(50);
  const [address, setAddress] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    jsonRequest<{ visibility: string; shares: Share[]; max: number }>("GET", `${base}/shares`)
      .then(data => { if (!live) return; setShares(data.shares); setMax(data.max); setVisibility(data.visibility === "private" ? "private" : "public"); })
      .catch(cause => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, [base]);

  const run = async (key: string, action: () => Promise<void>) => {
    setWorking(key); setError(""); setNotice("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Something went wrong."); }
    finally { setWorking(null); }
  };
  const choose = (next: "public" | "private") => run("visibility", async () => {
    if (next === visibility) return;
    await jsonRequest("PATCH", `${base}/visibility`, { visibility: next });
    setVisibility(next);
    setNotice(next === "private" ? "Now private: hidden from the public list." : "Now public: anyone can find and watch it.");
    await client.invalidateQueries({ queryKey: VIDEOS_QUERY_KEY });
  });
  const add = () => run("add", async () => {
    const target = address.trim();
    if (!target) throw new Error("Enter or choose a registered wave address.");
    const data = await jsonRequest<{ shares: Share[]; alreadyShared: boolean }>("POST", `${base}/shares`, { address: target });
    setShares(data.shares); setAddress("");
    setNotice(data.alreadyShared ? "That account could already watch it." : "Added. They will see it in their list next time it loads.");
  });
  const remove = (share: Share) => run(share.id, async () => {
    const data = await jsonRequest<{ shares: Share[] }>("DELETE", `${base}/shares/${encodeURIComponent(share.id)}`);
    setShares(data.shares);
    setNotice("Removed. They can no longer stream it, but any copy they already saved or received stays with them.");
  });

  return <section aria-labelledby={`access-${media.id}`} className="min-w-0 space-y-3">
    <h3 id={`access-${media.id}`} className="text-sm font-semibold">Who can watch it</h3>
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {(["public", "private"] as const).map(option => {
        const active = visibility === option;
        const Icon = option === "public" ? Globe2 : Lock;
        return <button key={option} type="button" disabled={!!working} onClick={() => choose(option)} aria-pressed={active}
          data-testid={`button-visibility-${option}`}
          className={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs ${active ? "border-primary bg-primary/10" : "border-border"}`}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words"><strong className="block">{option === "public" ? "Public" : "Private"}</strong>
            <span className="text-muted-foreground">{option === "public" ? "Anyone can find and watch" : "Only you and people below"}</span></span>
        </button>;
      })}
    </div>
    {visibility === "private" && <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">Add people by their registered wave address. Up to {max} accounts.</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input value={address} onChange={event => setAddress(event.target.value)} maxLength={300} autoCapitalize="none" autoComplete="off" spellCheck={false}
          placeholder="wnsp://Ψ(…)/name" aria-label="Wave address to share with" data-testid="input-share-address"
          className="min-h-10 flex-1 rounded-md border border-border bg-background px-3 text-sm" />
        <button type="button" onClick={add} disabled={!!working} data-testid="button-add-share"
          className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-sm text-primary-foreground disabled:opacity-60">
          {working === "add" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />} Add
        </button>
      </div>
      <WaveRecipientPicker isAuthenticated accountKey={user?.id ? String(user.id) : undefined} onSelect={setAddress}
        excludeUsername={user?.username} buttonLabel="Find someone" />
      {shares === null ? <p className="text-xs text-muted-foreground">Loading share list…</p>
        : shares.length === 0 ? <p className="text-xs text-muted-foreground">Not shared with anyone yet.</p>
        : <ul className="space-y-1" data-testid="list-shares">{shares.map(share =>
          <li key={share.id} className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5 text-xs">
            <span className="min-w-0 break-all font-mono">{share.address}</span>
            <button type="button" onClick={() => remove(share)} disabled={!!working} aria-label={`Remove ${share.address}`}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-md hover:bg-destructive/15">
              {working === share.id ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
            </button>
          </li>)}</ul>}
    </div>}
    <p className="text-xs text-muted-foreground">“Private” stops other users seeing it. The file is still stored on our server, so it is not secret from the website operator.</p>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {notice && <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>}
  </section>;
}

function P2PSend({ media, onBusy }: { media: ShareableMedia; onBusy: (busy: boolean) => void }) {
  const [started, setStarted] = useState(false);
  return <section className="space-y-3 border-t border-border pt-4">
    <h3 className="text-sm font-semibold">Send person-to-person (P2P)</h3>
    <p className="text-xs text-muted-foreground">
      The file goes straight from this browser to theirs. They must be online with NexusOS open and accept it first.
      {media.visibility === "public" ? " Because this upload is public, anyone who can watch it may send it on." : ""}
    </p>
    {media.fileSize > P2P_MAX_FILE_BYTES
      ? <p className="text-xs text-destructive">This file is larger than the 256 MiB P2P limit.</p>
      : started ? <P2PSendPanel media={media} onBusy={onBusy} />
      : <button type="button" onClick={() => setStarted(true)} data-testid="button-start-p2p"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted">
          <Send className="h-4 w-4" aria-hidden /> Connect to send
        </button>}
  </section>;
}

function P2PSendPanel({ media, onBusy }: { media: ShareableMedia; onBusy: (busy: boolean) => void }) {
  const peer = useP2PFiles();
  const { user } = useAuth();
  const [mode, setMode] = useState<"direct" | "broadcast">("direct");
  const [recipient, setRecipient] = useState("");
  const [stage, setStage] = useState<"idle" | "loading" | "offering">("idle");
  const [loaded, setLoaded] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const offeredName = useRef<string | null>(null);

  const mine = peer.transfers.filter(t => t.direction === "sending" && offeredName.current && t.file.name === offeredName.current);
  const active = stage !== "idle" || mine.some(t => ["offered", "connecting", "transferring"].includes(t.status));
  useEffect(() => { onBusy(active); }, [active, onBusy]);
  useEffect(() => () => onBusy(false), [onBusy]);

  const send = async () => {
    const target = mode === "direct" ? recipient.trim() : null;
    if (mode === "direct" && !target) { setError("Enter or choose a registered wave address."); return; }
    if (mode === "broadcast" && !window.confirm(`Offer “${media.filename}” to everyone online who has broadcasts switched on?`)) return;
    setError(""); setNotice(""); setStage("loading"); setLoaded(0);
    try {
      // Read the stored bytes the viewer is already allowed to stream.
      const response = await fetch(`/api/spectral-workspace/video/${encodeURIComponent(media.id)}/stream`, { credentials: "include" });
      if (!response.ok || !response.body) throw new Error("Could not read the stored file. Check you can still watch it.");
      const reader = response.body.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); total += value.length; setLoaded(total);
        if (total > P2P_MAX_FILE_BYTES) throw new Error("This file is larger than the 256 MiB P2P limit.");
      }
      if (total !== media.fileSize) throw new Error("The stored file did not download completely. Please try again.");
      const file = new File(parts, media.filename, { type: media.mimeType || "application/octet-stream" });
      if (!peer.connected) throw new Error("The P2P connection is not ready yet. Wait for “Connected”, then try again.");
      setStage("offering");
      offeredName.current = media.filename;
      await peer.sendFile(file, target);
      setNotice(mode === "direct" ? "Offer sent. Keep this window open until they accept and it finishes."
        : "Broadcast offer sent to online accounts. Keep this window open while people accept.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The offer could not be sent.");
    } finally { setStage("idle"); setLoaded(null); }
  };

  const statusText: Record<string, string> = {
    offered: "Waiting for them to accept", connecting: "Connecting", transferring: "Sending",
    complete: "Delivered — they confirmed receipt", failed: "Failed", declined: "Declined", cancelled: "Cancelled",
  };
  return <div className="space-y-3">
    <p className="text-xs" role="status">
      {peer.connected ? <span className="text-emerald-600 dark:text-emerald-400">Connected{peer.address ? ` as ${peer.address}` : ""}</span>
        : peer.connecting ? "Connecting…" : <>Not connected. <button type="button" className="underline" onClick={peer.reconnect}>Reconnect</button></>}
    </p>
    <div className="grid grid-cols-2 gap-2">
      {([["direct", "One person", Send], ["broadcast", "Everyone online", Radio]] as const).map(([value, label, Icon]) =>
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} data-testid={`button-p2p-${value}`}
          className={`flex min-h-10 items-center gap-2 rounded-lg border px-3 text-xs ${mode === value ? "border-primary bg-primary/10" : "border-border"}`}>
          <Icon className="h-4 w-4" aria-hidden /> {label}
        </button>)}
    </div>
    {mode === "direct" ? <div className="space-y-2">
      <input value={recipient} onChange={event => setRecipient(event.target.value)} maxLength={300} autoCapitalize="none" autoComplete="off"
        spellCheck={false} placeholder="wnsp://Ψ(…)/name" aria-label="Recipient wave address" data-testid="input-p2p-recipient"
        className="min-h-10 w-full rounded-md border border-border bg-background px-3 text-sm" />
      <WaveRecipientPicker isAuthenticated accountKey={user?.id ? String(user.id) : undefined} onSelect={setRecipient}
        excludeUsername={user?.username} buttonLabel="Find someone" />
    </div> : <p className="text-xs text-muted-foreground">Offered once to each online account with broadcasts switched on. People who are offline, or who muted broadcasts, won’t get it.</p>}
    <button type="button" onClick={send} disabled={stage !== "idle" || !peer.connected} data-testid="button-p2p-send"
      className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-primary px-4 text-sm text-primary-foreground disabled:opacity-60">
      {stage !== "idle" ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
      {stage === "loading" ? `Preparing ${loaded !== null ? Math.round((loaded / Math.max(media.fileSize, 1)) * 100) : 0}%`
        : stage === "offering" ? "Sending offer…" : mode === "direct" ? "Send offer" : "Broadcast offer"}
    </button>
    {mine.length > 0 && <ul className="space-y-1 text-xs" data-testid="list-p2p-transfers">
      {mine.map(transfer => <li key={transfer.id} className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1.5">
        <span className="min-w-0 break-all">{transfer.peer || "Recipient"}</span>
        <span className="shrink-0">{statusText[transfer.status] ?? transfer.status}
          {transfer.status === "transferring" ? ` ${Math.round(transfer.progress)}%` : ""}</span>
      </li>)}
    </ul>}
    {(error || peer.error) && <p role="alert" className="text-xs text-destructive">{error || peer.error}</p>}
    {notice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>}
  </div>;
}
