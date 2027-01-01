import { useEffect, useRef, useState } from "react";
import { matchingWords } from "@shared/device-sign-in";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DeviceLinkQrCode } from "@/components/DeviceLinkQr";
import { deviceKey, savedDeviceKey, signWithDevice } from "@/lib/device-key";

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? { credentials: "include", cache: "no-store" }
    : { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That did not work. Try again.");
  return data as T;
}
const message = (error: unknown) => error instanceof Error ? error.message : "That did not work. Try again.";
type SignedIn = { user: { username: string } };
const featureLinks = [
  ["/inbox", "Messages and video calls"],
  ["/workspace/transmission", "Send or receive files"],
  ["/streaming?create=public", "Public livestream"],
  ["/streaming?create=private", "Private livestream"],
] as const;

/** For a device that is not signed in yet. */
export function DeviceSignInCard({ onSignedIn }: { onSignedIn: (destination?: string) => void }) {
  const [saved, setSaved] = useState(false);
  const [waiting, setWaiting] = useState<{ url: string; words: string }>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useRef(0);

  useEffect(() => {
    savedDeviceKey().then(key => setSaved(!!key)).catch(() => {});
    return () => { attempt.current++; };
  }, []);

  async function returning() {
    setBusy(true); setError("");
    try {
      const key = await deviceKey();
      const { nonce } = await call<{ nonce: string }>("/api/auth/device/challenge", { publicKey: key.publicKey });
      const result = await call<SignedIn>("/api/auth/device/sign-in",
        { nonce, signature: await signWithDevice(key, "return", nonce) });
      setName(result.user.username);
    } catch (e) { setError(message(e)); }
    setBusy(false);
  }

  async function showCode() {
    const mine = ++attempt.current;
    setBusy(true); setError("");
    try {
      const key = await deviceKey();
      const { id, expiresAt } = await call<{ id: string; expiresAt: number }>("/api/auth/device/request",
        { publicKey: key.publicKey });
      const words = await matchingWords(id, key.publicKey);
      if (attempt.current !== mine) return;
      setWaiting({ url: `${window.location.origin}/auth?approve=${id}`, words });
      while (Date.now() < expiresAt) {
        await new Promise(done => setTimeout(done, 2000));
        if (attempt.current !== mine) return;
        const { approved } = await call<{ approved: boolean }>(`/api/auth/device/request/${id}/status`);
        if (!approved) continue;
        const result = await call<SignedIn>("/api/auth/device/finish",
          { id, signature: await signWithDevice(key, "approve", id) });
        if (attempt.current !== mine) return;
        setWaiting(undefined); setName(result.user.username); setBusy(false);
        return;
      }
      throw new Error("The code expired. Show a new one.");
    } catch (e) {
      if (attempt.current !== mine) return;
      setWaiting(undefined); setError(message(e)); setBusy(false);
    }
  }

  return (
    <Card className="bg-slate-900/80 border-emerald-500/30 p-5 mb-4 text-center" data-testid="card-device-sign-in">
      <h2 className="text-sm font-semibold text-emerald-300 mb-1">Sign in with a QR code</h2>
      {name ? (
        <>
          <p className="text-sm text-white mb-3">Signed in as <strong>{name}</strong>. If that is not your account, sign out straight away.</p>
          <nav aria-label="Go straight to a feature" className="grid gap-2 mb-2">
            {featureLinks.map(([href, label]) => (
              <Button key={href} variant="outline" className="w-full" onClick={() => onSignedIn(href)}>{label}</Button>
            ))}
          </nav>
          <Button onClick={() => onSignedIn()} className="w-full" data-testid="button-device-continue">Continue</Button>
        </>
      ) : waiting ? (
        <>
          <p className="text-xs text-slate-400 mb-3">Scan with a phone or tablet where you are signed in. Approve only if it shows these words:</p>
          <p className="text-base font-semibold text-white mb-3" data-testid="text-device-words">{waiting.words}</p>
          <div className="flex justify-center mb-3"><DeviceLinkQrCode value={waiting.url} /></div>
          <Button variant="outline" onClick={() => { attempt.current++; setWaiting(undefined); setBusy(false); }}>Cancel</Button>
        </>
      ) : (
        <>
          <p className="text-xs text-slate-400 mb-3">No password needed. You approve it from a device that is already signed in.</p>
          {saved && <Button onClick={returning} disabled={busy} className="w-full mb-2" data-testid="button-device-return">Sign in with this device</Button>}
          <Button onClick={showCode} disabled={busy} variant={saved ? "outline" : "default"} className="w-full" data-testid="button-device-show-code">Show QR code</Button>
        </>
      )}
      {error && <p role="alert" className="text-xs text-red-300 mt-3">{error}</p>}
    </Card>
  );
}

/** For a signed-in device that has scanned a new device's code. */
export function DeviceApproveCard({ requestId, onDone }: { requestId: string; onDone: () => void }) {
  const [request, setRequest] = useState<{ label: string; words: string }>();
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    call<{ publicKey: string; label: string }>(`/api/auth/device/request/${encodeURIComponent(requestId)}/details`)
      .then(async data => {
        const words = await matchingWords(requestId, data.publicKey);
        if (current) setRequest({ label: data.label, words });
      }).catch(e => { if (current) setError(message(e)); });
    return () => { current = false; };
  }, [requestId]);

  async function approve() {
    setBusy(true); setError("");
    try { await call("/api/auth/device/approve", { id: requestId }); setApproved(true); }
    catch (e) { setError(message(e)); }
    setBusy(false);
  }

  return (
    <Card className="bg-slate-900/80 border-emerald-500/30 p-6 text-center w-full max-w-md" data-testid="card-device-approve">
      <h1 className="text-xl font-bold text-white mb-2">Add a device</h1>
      {approved ? <p className="text-sm text-white mb-3">Approved. The new device is signing in. You can remove it in Settings.</p>
        : request ? (
          <>
            <p className="text-sm text-slate-300 mb-2">A new device ({request.label}) wants to sign in to <strong>your account</strong>.</p>
            <p className="text-base font-semibold text-white mb-2" data-testid="text-approve-words">{request.words}</p>
            <p className="text-xs text-amber-300 mb-4">Approve only if the new device is yours, is in front of you and shows the same words. Never approve a code someone sent you.</p>
            <Button onClick={approve} disabled={busy} className="w-full mb-2" data-testid="button-device-approve">The words match: approve</Button>
          </>
        ) : !error && <p className="text-sm text-slate-400 mb-3">Checking the code…</p>}
      {error && <p role="alert" className="text-sm text-red-300 mb-3">{error}</p>}
      <Button variant="outline" onClick={onDone} className="w-full">{approved ? "Done" : "Cancel"}</Button>
    </Card>
  );
}
