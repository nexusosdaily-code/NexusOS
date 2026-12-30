import { useEffect, useId, useRef, useState } from "react";
import { Camera, FileUp, QrCode } from "lucide-react";
import type { Html5Qrcode } from "html5-qrcode";
import { readWlsInviteLink, wlsInviteLink } from "@/lib/wls-invite-link";
import type { useWlsFileWorkflow } from "@/hooks/use-wls-file-workflow";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import { WlsShareLink, wlsInviteControl as control } from "@/components/wls-share-link";

type Workflow = Pick<ReturnType<typeof useWlsFileWorkflow>,
  "issueInvitation" | "revokeInvitation" | "resolveInvitation" | "useInvitation" | "setRecipient" | "recipient" | "invitation">;
type Issued = { token: string; expiresAt: string };
type Resolved = Issued & { address: string };

function InviteCamera({ onRead }: { onRead: (text: string) => void }) {
  const id = "wls-camera-" + useId().replace(/[^a-z0-9-]/gi, "");
  const [error, setError] = useState(false);
  const read = useRef(onRead);
  read.current = onRead;

  useEffect(() => {
    let closed = false, running = false, delivered = false;
    let scanner: Html5Qrcode | undefined;
    const stop = async () => {
      if (!running || !scanner) return;
      running = false;
      try { await scanner.stop(); } catch { /* Tracks are also stopped on cleanup below. */ }
    };
    const tracks = () => {
      const video = document.getElementById(id)?.querySelector("video");
      if (typeof MediaStream !== "undefined" && video?.srcObject instanceof MediaStream)
        video.srcObject.getTracks().forEach(track => track.stop());
    };
    void (async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (closed) return;
        scanner = new Html5Qrcode(id, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
        await scanner.start({ facingMode: "environment" }, { fps: 8 }, (result) => {
          if (closed || delivered) return;
          delivered = true;
          read.current(result);
        }, () => {});
        running = true;
        if (closed || delivered) await stop();
      } catch {
        if (!closed) setError(true);
      }
    })();
    return () => { closed = true; if (running) void stop(); else tracks(); };
  }, [id]);

  return <div className="max-w-sm overflow-hidden rounded-lg">
    <div id={id} aria-label="Invitation QR camera" />
    {error && <p role="alert" className="text-sm">Camera unavailable. Paste the invitation link instead.</p>}
  </div>;
}

function InviteCode({ link }: { link: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    void import("qrcode-generator").then(({ default: create }) => {
      const target = canvas.current;
      if (!current || !target) return;
      const qr = create(0, "M");
      qr.addData(link); qr.make();
      const modules = qr.getModuleCount(), margin = 4;
      const unit = Math.max(2, Math.floor(224 / (modules + 2 * margin)));
      target.width = target.height = (modules + 2 * margin) * unit;
      const ctx = target.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, target.width, target.height);
      ctx.fillStyle = "#000";
      for (let y = 0; y < modules; y++) for (let x = 0; x < modules; x++) {
        if (qr.isDark(y, x)) ctx.fillRect((x + margin) * unit, (y + margin) * unit, unit, unit);
      }
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [link]);
  return error
    ? <p role="alert" className="text-sm">Could not draw the QR code. You can still copy the invitation link.</p>
    : <canvas ref={canvas} className="max-w-full rounded-md" role="img" aria-label="Receive invitation QR code" />;
}

function readExpiry(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("Invitation could not be checked");
  return value;
}

export function WlsFileInvitation({ workflow, ownerId, openedInvite, onOpenedInviteHandled, onRecipientSelected }: {
  workflow: Workflow; ownerId: string; openedInvite?: string; onOpenedInviteHandled?: () => void; onRecipientSelected: () => void;
}) {
  const [issued, setIssued] = useState<Issued | null>(null);
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [camera, setCamera] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const pasted = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const active = useRef(true);
  const handled = useRef<string>(undefined);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!issued) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [issued]);

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setMessage(""); setError("");
    try { await action(); }
    catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : "Could not check the invitation");
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function resolve(token: string) {
    setResolved(null);
    const response = await workflow.resolveInvitation(token);
    if (!active.current) return;
    if (typeof response.address !== "string" || !/^wnsp:\/\/Ψ\(\d+,\d+,[HV]\)(?:\/[^\s?#]*)?$/.test(response.address) || response.address.length > 600)
      throw new Error("Invitation recipient could not be checked");
    setResolved({ token, address: response.address, expiresAt: readExpiry(response.expiresAt) });
  }
  useEffect(() => {
    if (!openedInvite || handled.current === openedInvite) return;
    handled.current = openedInvite;
    void run(() => resolve(openedInvite));
    onOpenedInviteHandled?.();
  }, [openedInvite]);

  function fromLink(link: string) {
    setCamera(false);
    setResolved(null);
    void run(() => resolve(readWlsInviteLink(link, window.location.origin)));
  }
  const seconds = issued ? Math.max(0, Math.ceil((Date.parse(issued.expiresAt) - clock) / 1000)) : 0;
  const link = issued && seconds ? wlsInviteLink(window.location.origin, issued.token) : null;

  return <section aria-label="WLS file invitations" className="mb-5 grid items-start gap-4 text-[#294639] md:grid-cols-2">
    <div className="min-w-0 space-y-3 rounded-2xl border border-[#cbdccc] bg-[#f7fbf6] p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><FileUp size={18} /> Send a file</h2>
      <p className="text-sm text-[#526f61]">Pick a person, then compile and review the WLS request for your file. Once you authorise it, share its link so they can open and accept it.</p>
      <WaveRecipientPicker isAuthenticated={!!ownerId} accountKey={ownerId} variant="light" buttonLabel="Browse directory"
        onSelect={address => { workflow.setRecipient(address); setResolved(null); onRecipientSelected(); }} />
      <details onToggle={event => { if (!event.currentTarget.open) setCamera(false); }}
        className="rounded-lg border border-[#d5e3d4] px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold leading-7">Use a receive link or QR code</summary>
        <div className="space-y-3 pb-2">
          <button className={control} type="button" disabled={busy} onClick={() => setCamera(value => !value)}>
            <Camera size={15} /> {camera ? "Close camera" : "Scan invitation"}
          </button>
          {camera && <InviteCamera onRead={fromLink} />}
          <form onSubmit={event => {
            event.preventDefault();
            const input = pasted.current;
            if (!input) return;
            const value = input.value; input.value = ""; fromLink(value);
          }} className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-44 text-xs font-semibold">Invitation link
              <input ref={pasted} maxLength={512} required autoComplete="off" spellCheck={false} className="mt-1 w-full rounded-lg border border-[#bdd0bf] bg-white px-3 py-2 text-sm" />
            </label>
            <button className={control} type="submit" disabled={busy}>Check invitation</button>
          </form>
        </div>
      </details>
      {resolved && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#bdd0bf] p-3 text-sm">
        <span className="min-w-0 break-all">Registered recipient: {resolved.address}</span>
        <button type="button" className={control} disabled={busy} onClick={() => {
          if (Date.parse(resolved.expiresAt) <= Date.now()) {
            setError("Invitation expired. Ask for a new link."); setResolved(null); return;
          }
          workflow.useInvitation(resolved.address, resolved.token, resolved.expiresAt);
          setResolved(null); setError(""); onRecipientSelected();
        }}>Use this recipient</button>
      </div>}
      {workflow.recipient && <p role="status" className="break-words text-xs">Selected recipient: {workflow.recipient}</p>}
      {workflow.invitation && <p className="text-xs">This recipient is linked to a one-use invitation. Changing the recipient clears that invitation.</p>}
      {busy && <p role="status" className="text-xs">Checking invitation…</p>}
      {error && <p role="alert" className="text-sm text-[#8a4538]">{error}</p>}
    </div>
    <div className="min-w-0 space-y-3 rounded-2xl border border-[#cbdccc] bg-[#f7fbf6] p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold"><QrCode size={18} /> Ask someone to send a file</h2>
      <p className="text-sm text-[#526f61]">Send your receive link in a message, or show a QR code in person. The other person chooses what to send. You still decide whether to accept.</p>
      <button className={control} type="button" disabled={busy} onClick={() => void run(async () => {
        const next = await workflow.issueInvitation();
        if (!active.current) return;
        wlsInviteLink(window.location.origin, next.token);
        setClock(Date.now()); setIssued({ token: next.token, expiresAt: readExpiry(next.expiresAt) });
      })}>{link ? "Replace receive link" : "Create receive link"}</button>
      {link && issued && <div className="space-y-2">
        <p className="text-xs">One use. Expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}. Share it only with the person you want to invite.</p>
        <WlsShareLink key={issued.token} link={link} kind="receive" />
        <div className="flex flex-wrap gap-2">
          <button className={control} type="button" aria-expanded={showCode} onClick={() => setShowCode(value => !value)}>
            <QrCode size={15} /> {showCode ? "Hide QR code" : "Show QR code"}
          </button>
          <button className={control} type="button" disabled={busy} onClick={() => void run(async () => {
            await workflow.revokeInvitation(issued.token);
            if (active.current) { setIssued(null); setShowCode(false); setMessage("Invitation revoked or already used."); }
          })}>Revoke invitation</button>
        </div>
        {showCode && <InviteCode key={issued.token} link={link} />}
      </div>}
      {issued && !link && <p className="text-xs">Invitation expired. Create a new receive link.</p>}
      {message && <p role="status" className="text-xs">{message}</p>}
    </div>
  </section>;
}
