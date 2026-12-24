import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Camera, Check, Copy, KeyRound, LoaderCircle, Smartphone, Trash2, X } from "lucide-react";
import type { DeviceIdentity, PairedDeviceIdentity } from "@shared/wls-self-custodial-tx";
import {
  createDeviceLinkJoin,
  createDeviceLinkSecret,
  deviceLinkPhrase,
  deviceLinkUrl,
  formatDeviceLinkCode,
  openDeviceLinkPayload,
  parseDeviceLinkCode,
  sealDeviceLinkPayload,
  verifyDeviceLinkJoin,
  wipeDeviceLinkJoiner,
  type DeviceLinkCode,
  type DeviceLinkJoin,
  type DeviceLinkJoiner,
} from "@shared/wave-vault-device-link";
import { ensureStoredPairedDeviceIdentity, removeStoredDeviceIdentity, storeLinkedDeviceIdentity } from "@/lib/private-vault-crypto";
import { deviceLinkApi, type DeviceLinkApi, type DeviceLinkStatus } from "@/lib/vault-device-link-api";
import { DeviceLinkQrCamera, DeviceLinkQrCode } from "@/components/DeviceLinkQr";

const quiet = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#d4d1c6] px-3 text-xs font-semibold text-[#40524e] transition hover:border-[#8caaa2] hover:bg-[#eeeee6] disabled:cursor-not-allowed disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#155b50] px-4 text-xs font-semibold text-[#f4f3e8] transition hover:bg-[#0e493f] disabled:cursor-not-allowed disabled:opacity-50";
const danger = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-[#dfc7b3] px-3 text-xs font-semibold text-[#855b3c] transition hover:bg-[#f6eee5] disabled:cursor-not-allowed disabled:opacity-50";
const POLL_MS = 2000;

type SendStep =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "showing"; link: DeviceLinkStatus; code: DeviceLinkCode; address: string }
  | { kind: "compare"; link: DeviceLinkStatus; code: DeviceLinkCode; address: string; phrase: string[]; joinerKey: DeviceLinkJoin }
  | { kind: "waiting_new_device"; link: DeviceLinkStatus; code: DeviceLinkCode; address: string; phrase: string[]; joinerKey: DeviceLinkJoin }
  | { kind: "sending" }
  | { kind: "sent" };
type ReceiveStep =
  | { kind: "idle" }
  | { kind: "joining" }
  | { kind: "compare"; link: DeviceLinkStatus; code: DeviceLinkCode; joiner: DeviceLinkJoiner; phrase: string[] }
  | { kind: "waiting_key"; link: DeviceLinkStatus; code: DeviceLinkCode; joiner: DeviceLinkJoiner; phrase: string[] }
  | { kind: "saving" }
  | { kind: "done"; matchesPublished: boolean | null };

const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;
const messageOf = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

function Phrase({ words, testId }: { words: string[]; testId: string }) {
  return <ol className="flex flex-wrap gap-1.5" data-testid={testId} aria-label="Matching words">
    {words.map((word, index) => <li key={index} className="rounded-lg border border-[#bfd5ca] bg-[#e6f0ea] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#1e4b3f]">{word}</li>)}
  </ol>;
}

function Box({ children, testId }: { children: ReactNode; testId: string }) {
  return <div className="mt-2 grid min-w-0 gap-2 rounded-xl border border-[#d6d3c8] bg-[#fdfcf8] p-3 text-[11px] leading-relaxed text-[#40524e]" data-testid={testId}>{children}</div>;
}

function useRemaining(expiresAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt) return null;
  return Math.max(0, Date.parse(expiresAt) - now);
}
const minutesLabel = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;

/**
 * "Your devices": add another of your devices by code or QR, and remove the key
 * from this device. The same key is copied, end to end, after both devices show
 * the same words. The server only relays locked messages it cannot open.
 */
export function VaultDeviceLinkPanel({
  identity, publishedKemKeyId, initialCode, receiveRequest = 0, onKeyAdded, onKeyRemoved, api = deviceLinkApi, keyStorage,
}: {
  identity: DeviceIdentity | null;
  publishedKemKeyId?: string | null;
  /** Code from a scanned QR link; prefilled for the person to confirm. */
  initialCode?: string | null;
  /** Increment to open the "get my key" form (e.g. from the checklist). */
  receiveRequest?: number;
  onKeyAdded: (identity: PairedDeviceIdentity) => void;
  onKeyRemoved: () => void;
  api?: DeviceLinkApi;
  /** Browser storage holding the key; tests give each simulated device its own. */
  keyStorage?: Storage;
}) {
  const [send, setSend] = useState<SendStep>({ kind: "idle" });
  const [receive, setReceive] = useState<ReceiveStep>({ kind: "idle" });
  const [receiveOpen, setReceiveOpen] = useState(Boolean(initialCode));
  const [codeInput, setCodeInput] = useState(initialCode ?? "");
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeAck, setRemoveAck] = useState(false);
  const [removing, setRemoving] = useState(false);
  const mounted = useRef(true);
  const activeLink = useRef<string | null>(null);
  const joinerRef = useRef<DeviceLinkJoiner | null>(null);
  const busy = useRef(false);
  const flow = useRef(0);
  const sendRef = useRef(send);
  const receiveRef = useRef(receive);
  sendRef.current = send;
  receiveRef.current = receive;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flow.current++;
      wipeDeviceLinkJoiner(joinerRef.current);
      joinerRef.current = null;
      if (activeLink.current) void api.cancel(activeLink.current).catch(() => {});
      activeLink.current = null;
    };
  }, [api]);
  useEffect(() => {
    if (initialCode) { setCodeInput(initialCode); setReceiveOpen(true); }
  }, [initialCode]);
  useEffect(() => {
    if (receiveRequest > 0) setReceiveOpen(true);
  }, [receiveRequest]);

  /** Stops any pairing here and on the server. Nothing usable is left behind. */
  const stopAll = (message = "", tone: "error" | "notice" = "error") => {
    flow.current++;
    busy.current = false;
    const link = activeLink.current;
    activeLink.current = null;
    if (link) void api.cancel(link).catch(() => {});
    wipeDeviceLinkJoiner(joinerRef.current);
    joinerRef.current = null;
    if (!mounted.current) return;
    setSend({ kind: "idle" });
    setReceive({ kind: "idle" });
    setCamera(false);
    setError(tone === "error" ? message : "");
    setNotice(tone === "notice" ? message : "");
  };

  // ── Existing device ───────────────────────────────────────────────────
  const startSend = async () => {
    stopAll();
    const ticket = flow.current;
    setSend({ kind: "starting" });
    try {
      const paired = await ensureStoredPairedDeviceIdentity(keyStorage);
      if (!paired) throw new Error("There's no encryption key on this device to add to another device.");
      const link = await api.create();
      if (!mounted.current || ticket !== flow.current) { void api.cancel(link.linkId).catch(() => {}); return; }
      activeLink.current = link.linkId;
      setSend({ kind: "showing", link, code: { linkId: link.linkId, secret: createDeviceLinkSecret() }, address: paired.address });
    } catch (err) {
      if (mounted.current && ticket === flow.current) { setSend({ kind: "idle" }); setError(messageOf(err, "Could not start adding a device.")); }
    }
  };

  const deliver = async (step: Extract<SendStep, { kind: "waiting_new_device" }>, ticket: number) => {
    setSend({ kind: "sending" });
    try {
      const paired = await ensureStoredPairedDeviceIdentity(keyStorage);
      if (!paired || paired.address !== step.address) throw new Error("The key on this device changed. Nothing was sent.");
      const payload = await sealDeviceLinkPayload(step.code, step.joinerKey, paired);
      if (ticket !== flow.current) return;
      await api.deliver(step.link.linkId, payload);
      if (!mounted.current || ticket !== flow.current) return;
      activeLink.current = null;
      setSend({ kind: "sent" });
    } catch (err) {
      if (ticket === flow.current) stopAll(messageOf(err, "Could not send your key. Nothing usable was left behind; start again."));
    }
  };

  const sendLinkId = send.kind === "showing" || send.kind === "compare" || send.kind === "waiting_new_device" ? send.link.linkId : null;
  useEffect(() => {
    if (!sendLinkId) return;
    const ticket = flow.current;
    const timer = window.setInterval(async () => {
      if (busy.current || ticket !== flow.current) return;
      busy.current = true;
      try {
        const status = await api.read(sendLinkId);
        if (!mounted.current || ticket !== flow.current) return;
        const current = sendRef.current;
        if (current.kind === "showing" && status.state !== "waiting") {
          if (!status.join || !await verifyDeviceLinkJoin(current.code, status.join)) {
            stopAll("The code entered on the other device didn't match this one, so nothing was sent. Start again and check the code.");
            return;
          }
          const phrase = await deviceLinkPhrase(current.code, status.join.kemPublicKey);
          if (ticket !== flow.current) return;
          setSend({ kind: "compare", link: status, code: current.code, address: current.address, phrase, joinerKey: status.join });
        } else if (current.kind === "waiting_new_device" && status.state === "confirmed") {
          await deliver(current, ticket);
        }
      } catch (err) {
        if (ticket === flow.current) {
          stopAll(statusOf(err) === 404
            ? "The code expired or was cancelled. Nothing was sent."
            : messageOf(err, "Lost contact while adding your device. Nothing was sent."));
        }
      } finally {
        busy.current = false;
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [sendLinkId, api]);

  // ── New device ────────────────────────────────────────────────────────
  const startReceive = async (raw: string) => {
    setError(""); setNotice("");
    if (identity) {
      setError("This device already has an encryption key. To use the key from your other device here instead, first save this key's recovery file and remove it below.");
      return;
    }
    let code: DeviceLinkCode;
    try { code = parseDeviceLinkCode(raw); } catch (err) { setError(messageOf(err, "That isn't a device code.")); return; }
    stopAll();
    const ticket = flow.current;
    setReceive({ kind: "joining" });
    let joiner: DeviceLinkJoiner | null = null;
    try {
      const made = await createDeviceLinkJoin(code);
      joiner = made.joiner;
      const link = await api.join(code.linkId, made.join);
      if (!mounted.current || ticket !== flow.current) { wipeDeviceLinkJoiner(joiner); return; }
      activeLink.current = link.linkId;
      joinerRef.current = joiner;
      const phrase = await deviceLinkPhrase(code, joiner.kemPublicKey);
      setCodeInput("");
      setReceive({ kind: "compare", link, code, joiner, phrase });
    } catch (err) {
      wipeDeviceLinkJoiner(joiner);
      if (mounted.current && ticket === flow.current) {
        setReceive({ kind: "idle" });
        setError(statusOf(err) === 404 ? "That code has expired or was already used. Make a new one on your other device." : messageOf(err, "Could not connect to your other device."));
      }
    }
  };

  const confirmReceive = async () => {
    if (receive.kind !== "compare") return;
    const step = receive;
    const ticket = flow.current;
    try {
      const link = await api.confirm(step.link.linkId);
      if (mounted.current && ticket === flow.current) setReceive({ ...step, kind: "waiting_key", link });
    } catch (err) {
      if (ticket === flow.current) stopAll(messageOf(err, "Could not confirm. Nothing was sent."));
    }
  };

  const receiveLinkId = receive.kind === "compare" || receive.kind === "waiting_key" ? receive.link.linkId : null;
  useEffect(() => {
    if (!receiveLinkId) return;
    const ticket = flow.current;
    const timer = window.setInterval(async () => {
      if (busy.current || ticket !== flow.current) return;
      busy.current = true;
      try {
        const current = receiveRef.current;
        const status = await api.read(receiveLinkId);
        if (!mounted.current || ticket !== flow.current) return;
        if (current.kind !== "waiting_key" || status.state !== "delivered") return;
        setReceive({ kind: "saving" });
        const payload = await api.collect(receiveLinkId);
        activeLink.current = null;
        const received = await openDeviceLinkPayload(current.code, current.joiner, payload);
        wipeDeviceLinkJoiner(current.joiner);
        joinerRef.current = null;
        const outcome = await storeLinkedDeviceIdentity(received, keyStorage);
        if (!mounted.current || ticket !== flow.current) return;
        onKeyAdded(received);
        setReceive({ kind: "done", matchesPublished: publishedKemKeyId ? publishedKemKeyId === received.kemKeyId : null });
        if (outcome === "already") setNotice("This device already had this key. Nothing changed.");
      } catch (err) {
        if (ticket === flow.current) {
          stopAll(statusOf(err) === 404
            ? "The code expired or your other device cancelled. Nothing was received."
            : messageOf(err, "Could not receive your key. Nothing was saved; start again."));
        }
      } finally {
        busy.current = false;
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [receiveLinkId, api, publishedKemKeyId]);

  // ── Remove key from this device ─────────────────────────────────────
  const removeKey = async () => {
    if (!identity || !removeAck) return;
    setRemoving(true); setError(""); setNotice("");
    try {
      await removeStoredDeviceIdentity(identity.address, keyStorage);
      if (!mounted.current) return;
      setRemoveOpen(false); setRemoveAck(false);
      onKeyRemoved();
      setNotice("The key was removed from this browser. Your other devices and your recovery file still have it.");
    } catch (err) {
      if (mounted.current) setError(messageOf(err, "Could not remove the key from this device."));
    } finally {
      if (mounted.current) setRemoving(false);
    }
  };

  const expiresAt = send.kind === "showing" || send.kind === "compare" || send.kind === "waiting_new_device"
    ? send.link.expiresAt
    : receive.kind === "compare" || receive.kind === "waiting_key" ? receive.link.expiresAt : null;
  const remaining = useRemaining(expiresAt);
  useEffect(() => {
    if (remaining === 0) stopAll("The code expired after 10 minutes. Nothing was sent.");
  }, [remaining]);

  const copyCode = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => { if (mounted.current) setCopied(false); }, 2000);
    } catch {
      setError("Couldn't copy. Type the code on your other device instead.");
    }
  };
  const submitCode = (event: FormEvent) => { event.preventDefault(); void startReceive(codeInput); };
  const cancelButton = <button type="button" onClick={() => stopAll("Cancelled. Nothing was sent.", "notice")} className={quiet} data-testid="vault-device-link-cancel"><X className="h-3.5 w-3.5" />Cancel</button>;
  const timeLeft = remaining !== null && <span className="font-mono text-[10px] text-[#7b8178]" data-testid="vault-device-link-expiry">Code works once · expires in {minutesLabel(remaining)}</span>;
  const sending = send.kind !== "idle";
  const receiving = receive.kind !== "idle" && receive.kind !== "done";

  return <div className="mt-3 rounded-xl border border-[#d6d3c8] bg-[#f6f5ed] p-3" data-testid="vault-device-link">
    <h3 className="flex items-center gap-2 text-xs font-semibold text-[#2b3934]"><Smartphone className="h-4 w-4 text-[#1e5c4c]" />Your devices</h3>
    <p className="mt-0.5 text-[11px] leading-relaxed text-[#5f6d64]">
      {identity
        ? "Use your locked files on another phone or computer by copying your key to it. Both devices show the same words before anything is sent, and the key is locked end to end — the server only passes along a sealed message it can't open."
        : "Already use locked files on another phone or computer? Copy your key from that device instead of restoring a recovery file."}
    </p>

    {error && <p role="alert" className="mt-2 rounded-lg border border-[#dfbbb1] bg-[#f5e9e4] px-3 py-2 text-[11px] text-[#8a5040]" data-testid="vault-device-link-error">{error}</p>}
    {notice && <p role="status" className="mt-2 rounded-lg border border-[#bfd5ca] bg-[#e6f0ea] px-3 py-2 text-[11px] text-[#1e5c4c]" data-testid="vault-device-link-notice">{notice}</p>}

    {identity && !receiving && <>
      {send.kind === "idle" && <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => void startSend()} className={primary} data-testid="vault-device-link-start"><Smartphone className="h-3.5 w-3.5" />Add another device</button>
        <button type="button" onClick={() => { setRemoveOpen(open => !open); setRemoveAck(false); }} aria-expanded={removeOpen} className={danger} data-testid="vault-device-remove-open"><Trash2 className="h-3.5 w-3.5" />Remove key from this device</button>
      </div>}
      {send.kind === "starting" && <Box testId="vault-device-link-starting"><span className="inline-flex items-center gap-2"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Making a one-time code…</span></Box>}
      {send.kind === "showing" && (() => {
        const shown = formatDeviceLinkCode(send.code);
        const url = deviceLinkUrl(`${window.location.origin}${import.meta.env.BASE_URL ?? "/"}`, send.code);
        return <Box testId="vault-device-link-code">
          <p><strong>On your new device:</strong> sign in to this account, open Wave Vault and scan this QR code with the camera, or choose &ldquo;Get my key from another device&rdquo; and type the code.</p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <DeviceLinkQrCode value={url} />
            <div className="grid min-w-0 gap-2">
              <code className="break-all rounded-lg border border-[#d4d1c6] bg-white px-3 py-2 font-mono text-base font-semibold tracking-wider text-[#1e4b3f]" data-testid="vault-device-link-code-text">{shown}</code>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void copyCode(shown)} className={quiet} data-testid="vault-device-link-copy">{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? "Copied" : "Copy code"}</button>
                {cancelButton}
              </div>
              {timeLeft}
              <p className="text-[10px] text-[#7b8178]">Only show this code to yourself. Anyone with it and access to your account could ask for your key — that's why you'll also compare words before anything is sent.</p>
            </div>
          </div>
        </Box>;
      })()}
      {(send.kind === "compare" || send.kind === "waiting_new_device") && <Box testId="vault-device-link-send-compare">
        <p><strong>Check the words.</strong> Your new device should show exactly these words, in this order:</p>
        <Phrase words={send.phrase} testId="vault-device-link-send-phrase" />
        {send.kind === "compare"
          ? <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setSend({ ...send, kind: "waiting_new_device" })} className={primary} data-testid="vault-device-link-send-match"><Check className="h-3.5 w-3.5" />The words match</button>
            <button type="button" onClick={() => stopAll("Stopped. Nothing was sent. If you didn't type the code yourself, someone else may have — make a new code.")} className={danger} data-testid="vault-device-link-send-mismatch"><X className="h-3.5 w-3.5" />They don't match</button>
          </div>
          : <div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-2" data-testid="vault-device-link-send-waiting"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Now confirm the words on your new device…</span>{cancelButton}</div>}
        {timeLeft}
      </Box>}
      {send.kind === "sending" && <Box testId="vault-device-link-sending"><span className="inline-flex items-center gap-2"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Sending your locked key…</span></Box>}
      {send.kind === "sent" && <Box testId="vault-device-link-sent">
        <p><strong>Sent.</strong> Your new device should now say it has your key, and it can open your locked files. The one-time code no longer works.</p>
        <div><button type="button" onClick={() => setSend({ kind: "idle" })} className={quiet} data-testid="vault-device-link-sent-done">Done</button></div>
      </Box>}
      {removeOpen && send.kind === "idle" && <Box testId="vault-device-remove">
        <p className="font-semibold text-[#5c4420]">What removing the key from this device does</p>
        <ul className="list-disc space-y-1 pl-4">
          <li>This browser can no longer open your locked files or files shared with you.</li>
          <li>Your other devices, your published key and your recovery file keep working.</li>
          <li><strong>It can&apos;t undo downloads:</strong> files already downloaded or saved on this device stay there.</li>
          <li><strong>It only works on the device in your hand.</strong> A lost or stolen device still has your key. In that case, make a new key on a device you trust, publish it, and ask people to share with you again — files locked with the old key can still be opened by the lost device.</li>
        </ul>
        <label className="flex min-h-10 items-start gap-2 font-semibold text-[#5c4420]">
          <input type="checkbox" checked={removeAck} onChange={event => setRemoveAck(event.target.checked)} className="mt-0.5 h-4 w-4" data-testid="vault-device-remove-ack" />
          My key is also on another device or in my recovery file. Without one of those, my locked files would be lost for good.
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!removeAck || removing} onClick={() => void removeKey()} className={danger} data-testid="vault-device-remove-confirm">{removing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}Remove key from this device</button>
          <button type="button" onClick={() => { setRemoveOpen(false); setRemoveAck(false); }} className={quiet} data-testid="vault-device-remove-cancel">Keep it</button>
        </div>
      </Box>}
    </>}

    {!sending && (!identity || receiving || receive.kind === "done") && <>
      {receive.kind === "idle" && !receiveOpen && <div className="mt-2"><button type="button" onClick={() => setReceiveOpen(true)} className={primary} data-testid="vault-device-link-receive-open"><KeyRound className="h-3.5 w-3.5" />Get my key from another device</button></div>}
      {receive.kind === "idle" && receiveOpen && <Box testId="vault-device-link-receive">
        <p><strong>On the device that has your key:</strong> open Wave Vault and press &ldquo;Add another device&rdquo;. Then scan its QR code or type its code here.</p>
        <form onSubmit={submitCode} className="grid gap-2">
          <label htmlFor="vault-device-link-code-input" className="font-semibold">Device code</label>
          <input id="vault-device-link-code-input" value={codeInput} onChange={event => setCodeInput(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} inputMode="text" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" className="min-h-11 w-full min-w-0 rounded-xl border border-[#d4d1c6] bg-white px-3 font-mono text-sm tracking-wider text-[#283b35] outline-none focus:border-[#287c70] focus:ring-2 focus:ring-[#287c70]/10" data-testid="vault-device-link-code-input" />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={!codeInput.trim()} className={primary} data-testid="vault-device-link-connect">Connect</button>
            <button type="button" onClick={() => setCamera(on => !on)} className={quiet} aria-pressed={camera} data-testid="vault-device-link-scan"><Camera className="h-3.5 w-3.5" />{camera ? "Stop camera" : "Scan QR code"}</button>
            <button type="button" onClick={() => { setReceiveOpen(false); setCamera(false); setCodeInput(""); }} className={quiet} data-testid="vault-device-link-receive-close">Close</button>
          </div>
        </form>
        {camera && <DeviceLinkQrCamera onRead={text => { setCamera(false); void startReceive(text); }} />}
      </Box>}
      {receive.kind === "joining" && <Box testId="vault-device-link-joining"><span className="inline-flex items-center gap-2"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Connecting to your other device…</span></Box>}
      {(receive.kind === "compare" || receive.kind === "waiting_key") && <Box testId="vault-device-link-receive-compare">
        <p><strong>Check the words.</strong> Your other device should show exactly these words, in this order:</p>
        <Phrase words={receive.phrase} testId="vault-device-link-receive-phrase" />
        {receive.kind === "compare"
          ? <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void confirmReceive()} className={primary} data-testid="vault-device-link-receive-match"><Check className="h-3.5 w-3.5" />The words match</button>
            <button type="button" onClick={() => stopAll("Stopped. Nothing was received. Make a new code on your other device.")} className={danger} data-testid="vault-device-link-receive-mismatch"><X className="h-3.5 w-3.5" />They don't match</button>
          </div>
          : <div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-2" data-testid="vault-device-link-receive-waiting"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Now confirm the words on your other device…</span>{cancelButton}</div>}
        {timeLeft}
      </Box>}
      {receive.kind === "saving" && <Box testId="vault-device-link-saving"><span className="inline-flex items-center gap-2"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Receiving and checking your key…</span></Box>}
      {receive.kind === "done" && <Box testId="vault-device-link-done">
        <p><strong>This device now has your key.</strong> It can open your locked files and files shared with you.{receive.matchesPublished === true ? " It matches your published key." : receive.matchesPublished === false ? " It is not the key you published, so files shared to your published key won't open here." : ""}</p>
        <div><button type="button" onClick={() => setReceive({ kind: "idle" })} className={quiet} data-testid="vault-device-link-done-ok">OK</button></div>
      </Box>}
    </>}
    <p className="mt-2 text-[9px] text-[#7b8178]">Technical: WAVE_VAULT_DEVICE_LINK/1 — one-time code with an 80-bit secret the server never receives, HMAC-checked throwaway ML-KEM-768 key, matching words from HKDF-SHA256, AES-256-GCM transfer. The relay keeps sealed messages in memory for at most 10 minutes.</p>
  </div>;
}
