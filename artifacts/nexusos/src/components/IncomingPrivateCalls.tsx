import { useEffect, useRef, useState } from "react";
import { PhoneIncoming, Radio } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { spectralRequest } from "@/lib/spectral-broadcast";

type Invitation = { id: string; streamId: string; caller: string; expiresAt: number };

function CallInbox() {
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const lifetime = new AbortController();
    controller.current = lifetime;
    let inFlight = false, refreshRequested = false;
    async function refresh() {
      if (lifetime.signal.aborted || document.visibilityState === "hidden") return;
      if (inFlight) { refreshRequested = true; return; }
      inFlight = true;
      try {
        const data = await spectralRequest<{ invitations: Invitation[] }>("/api/call-invitations", { signal: lifetime.signal });
        if (!lifetime.signal.aborted && Array.isArray(data.invitations)) setInvitations(data.invitations);
      } catch {
        if (!lifetime.signal.aborted) setInvitations(items => items.filter(item => item.expiresAt > Date.now()));
      } finally {
        inFlight = false;
        if (refreshRequested) { refreshRequested = false; void refresh(); }
      }
    }
    const refreshNow = () => { void refresh(); };
    refreshNow();
    const interval = window.setInterval(refreshNow, 10_000);
    window.addEventListener("nexus-private-call-inbox", refreshNow);
    window.addEventListener("focus", refreshNow);
    document.addEventListener("visibilitychange", refreshNow);
    return () => {
      lifetime.abort();
      window.clearInterval(interval);
      window.removeEventListener("nexus-private-call-inbox", refreshNow);
      window.removeEventListener("focus", refreshNow);
      document.removeEventListener("visibilitychange", refreshNow);
    };
  }, []);

  async function decline(item: Invitation) {
    const signal = controller.current?.signal;
    if (!signal || busy) return;
    setBusy(item.id); setError("");
    try {
      const path = `/api/streams/${encodeURIComponent(item.streamId)}/call-invitation/${encodeURIComponent(item.id)}`;
      await spectralRequest(path, { method: "DELETE", signal });
      if (!signal.aborted) setInvitations(items => items.filter(row => row.id !== item.id));
    } catch {
      if (!signal.aborted) setError("Could not decline the call. Try again.");
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  if (!invitations.length) return null;
  return <section aria-label="Incoming private calls" className="sticky top-0 z-40 mx-auto max-w-5xl space-y-2 px-4 py-2">
    {invitations.map(item => (
      <div key={item.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-400/40 bg-slate-950 px-4 py-3 text-sm text-white">
        <PhoneIncoming aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1" role="status">
          <p className="break-words font-semibold">Incoming private call from {item.caller}</p>
          <p className="mt-0.5 text-xs text-slate-300">Opening the call won’t turn on your camera or microphone.</p>
        </div>
        <a className="inline-flex min-h-11 items-center rounded-lg bg-emerald-300 px-3 font-semibold text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-100"
          href={`/streaming/${encodeURIComponent(item.streamId)}?call=${encodeURIComponent(item.id)}`}
          target="_blank" rel="noopener noreferrer">Open call <span className="sr-only">in a new tab</span></a>
        <button type="button" disabled={busy !== null} onClick={() => void decline(item)}
          className="min-h-11 rounded-lg border border-slate-500 px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-100 disabled:opacity-50">
          {busy === item.id ? "Declining…" : "Decline"}
        </button>
      </div>
    ))}
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
  </section>;
}

type StreamInvite = { streamId: string; host: string };

function StreamInbox({ userId }: { userId: string }) {
  const key = `nexus-dismissed-streams:${userId}`;
  const [streams, setStreams] = useState<StreamInvite[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  });

  useEffect(() => {
    const lifetime = new AbortController();
    let inFlight = false;
    async function refresh() {
      if (inFlight || lifetime.signal.aborted || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const data = await spectralRequest<{ streams: StreamInvite[] }>("/api/stream-invitations", { signal: lifetime.signal });
        if (!lifetime.signal.aborted && Array.isArray(data.streams)) setStreams(data.streams);
      } catch {
        // Keep the last answer; the next check replaces it.
      } finally {
        inFlight = false;
      }
    }
    const refreshNow = () => { void refresh(); };
    refreshNow();
    const interval = window.setInterval(refreshNow, 10_000);
    window.addEventListener("focus", refreshNow);
    document.addEventListener("visibilitychange", refreshNow);
    return () => {
      lifetime.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshNow);
      document.removeEventListener("visibilitychange", refreshNow);
    };
  }, []);

  // Hidden on this device only; the invitation itself stays.
  function dismiss(streamId: string) {
    const next = [...dismissed, streamId];
    setDismissed(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* storage unavailable */ }
  }

  const visible = streams.filter(item => !dismissed.includes(item.streamId) &&
    !window.location.pathname.endsWith(`/streaming/${encodeURIComponent(item.streamId)}`));
  if (!visible.length) return null;
  return <section aria-label="Stream invitations" className="sticky top-0 z-40 mx-auto max-w-5xl space-y-2 px-4 py-2">
    {visible.map(item => (
      <div key={item.streamId} className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-400/40 bg-slate-950 px-4 py-3 text-sm text-white">
        <Radio aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1" role="status">
          <p className="break-words font-semibold">{item.host} invited you to a private livestream</p>
          <p className="mt-0.5 text-xs text-slate-300">Watching won’t turn on your camera or microphone.</p>
        </div>
        <a className="inline-flex min-h-11 items-center rounded-lg bg-emerald-300 px-3 font-semibold text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-100"
          href={`/streaming/${encodeURIComponent(item.streamId)}`}
          target="_blank" rel="noopener noreferrer">Watch stream <span className="sr-only">in a new tab</span></a>
        <button type="button" onClick={() => dismiss(item.streamId)}
          className="min-h-11 rounded-lg border border-slate-500 px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-100">
          Dismiss
        </button>
      </div>
    ))}
  </section>;
}

export default function IncomingPrivateCalls() {
  const { user } = useAuth();
  return user ? <><CallInbox key={user.id} /><StreamInbox key={`stream-${user.id}`} userId={user.id} /></> : null;
}
