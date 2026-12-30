import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { switchLiveCamera, type CameraFacing } from "@/lib/switch-live-camera";
import { acquirePrivateCallMedia, usePrivateCallDevices } from "@/lib/use-private-call-devices";
import WaveRecipientPicker from "@/components/wave-recipient-picker";
import { inviteBroadcastGuests, spectralRequest } from "@/lib/spectral-broadcast";
import { LANE_TAG_LANES, laneTag, passesLane } from "@shared/wls-lane-hardening";
import { parseRelayMessage } from "@/lib/p2p-file-transfer";

type CallMode = "audio" | "video";
const PRIVATE_CALL_DISCONNECT_GRACE_MS = 8_000;

/**
 * A separate media connection: never attach incoming tracks to the broadcast
 * stream, recorder, mixer, or audience peer connections.
 */
export default function PrivateStreamCall({ socket, owner, getHostCamera, onSharingChange,
  streamId, account, initialRecipient, invitationId, onAvailabilityChange }: {
  socket: WebSocket | null;
  owner: boolean;
  getHostCamera?: () => MediaStream | null;
  onSharingChange?: (sharing: boolean) => void;
  streamId?: string;
  account?: { id: string; username?: string };
  initialRecipient?: string;
  invitationId?: string;
  onAvailabilityChange?: (available: boolean) => void;
}) {
  const [viewers, setViewers] = useState<{ id: string; username: string }[]>([]);
  const [available, setAvailable] = useState(false);
  const [callId, setCallId] = useState<string | null>(null);
  const [status, setStatus] = useState("Watch only — your camera and microphone are off.");
  const [joined, setJoined] = useState(false);
  const [mode, setMode] = useState<CallMode | null>(null);
  const [remoteMode, setRemoteMode] = useState<CallMode | null>(null);
  const [attemptedMode, setAttemptedMode] = useState<CallMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [hasRemoteMedia, setHasRemoteMedia] = useState(false);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [error, setError] = useState("");
  const [ringing, setRinging] = useState<{ id: string; expiresAt: number } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [relayReady, setRelayReady] = useState(false);
  const relayRef = useRef<{ iceServers: RTCIceServer[]; expiresAt: number } | null>(null);
  const invitationRequest = useRef<AbortController | null>(null);
  const initialSent = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const devices = usePrivateCallDevices(!!callId && !joined);
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const media = useRef<MediaStream | null>(null);
  const peer = useRef<RTCPeerConnection | null>(null);
  const activeId = useRef<string | null>(null);
  const generation = useRef(0);
  const working = useRef(false);
  const facing = useRef<CameraFacing>("user");
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const disconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDisconnectTimer = () => {
    if (disconnectTimer.current !== null) clearTimeout(disconnectTimer.current);
    disconnectTimer.current = null;
  };

  useEffect(() => {
    onAvailabilityChange?.(available);
    return () => onAvailabilityChange?.(false);
  }, [available, onAvailabilityChange]);

  const send = (type: string, payload?: unknown) => {
    if (socket?.readyState === WebSocket.OPEN && activeId.current) {
      socket.send(JSON.stringify({ type: `private-call-${type}`, callId: activeId.current, payload,
        ...(payload !== undefined && ["offer", "answer", "ice"].includes(type) ? { laneTag: laneTag(LANE_TAG_LANES.CALL, `private-call-${type}`, JSON.stringify(payload)) } : {}) }));
    }
  };
  const stop = () => {
    clearDisconnectTimer();
    devices.cancel();
    generation.current++;
    activeId.current = null;
    working.current = false;
    media.current?.getTracks().forEach(track => track.stop());
    media.current = null;
    if (peer.current) {
      peer.current.ontrack = null;
      peer.current.onicecandidate = null;
      peer.current.onconnectionstatechange = null;
      peer.current.close();
      peer.current = null;
    }
    for (const video of [localVideo.current, remoteVideo.current]) {
      if (video) {
        (video.srcObject as MediaStream | null)?.getTracks().forEach(track => track.stop());
        video.srcObject = null;
      }
    }
    pendingIce.current = [];
  };
  const finish = (notify = true) => {
    if (notify) send("leave");
    stop();
    setCallId(null); setJoined(false); setBusy(false); setError("");
    setSoundEnabled(false); setHasRemoteMedia(false); setPlaybackPaused(false);
    setMode(null); setRemoteMode(null); setAttemptedMode(null);
    onSharingChange?.(false);
    setStatus("Private call ended. Watching does not share your camera or microphone.");
  };

  useLayoutEffect(() => {
    setAvailable(false);
    setRinging(null);
    setInviteBusy(false);
    relayRef.current = null;
    setRelayReady(false);
    if (!socket) return;
    let disposed = false;
    let claimSent = false;
    // Serialize SDP and ICE processing without allowing a stale async operation
    // to resurrect a terminated connection.
    let queue = Promise.resolve();
    const handle = async (message: any) => {
      if (message.type === "private-call-relay") {
        const parsed = parseRelayMessage(message);
        if (parsed) {
          relayRef.current = parsed;
          setRelayReady(true);
        }
        return;
      }
      if (message.type === "private-call-available") {
        setAvailable(true);
        if (!owner && invitationId && !claimSent && socket.readyState === WebSocket.OPEN) {
          claimSent = true;
          socket.send(JSON.stringify({ type: "private-call-claim", invitationId }));
        }
        return;
      }
      if (message.type === "private-call-roster") { setViewers(message.viewers); return; }
      if (message.type === "private-call-claim-unavailable") {
        setStatus("This call invitation is no longer available. Ask the caller to invite you again.");
        return;
      }
      if (message.type === "private-call-invitation-cleared") {
        setRinging(current => current?.id === message.invitationId ? null : current);
        setStatus("The call invitation was closed. The broadcast is still active.");
        return;
      }
      if (message.type === "private-call-invited") {
        stop();
        setRinging(null);
        setInviteBusy(false);
        setAvailable(true);
        activeId.current = message.callId;
        setCallId(message.callId); setJoined(false); setBusy(false); setError("");
        setSoundEnabled(false); setHasRemoteMedia(false); setPlaybackPaused(false);
        setMode(null); setRemoteMode(null); setAttemptedMode(null);
        setStatus(owner ? "Invitation sent. Choose camera and microphone, or microphone only, to join." :
          "You are invited to a private two-way call. Watching does not share your camera or microphone.");
        if (!owner && invitationId) panel.current?.scrollIntoView?.({ block: "nearest" });
        return;
      }
      if (!activeId.current || message.callId !== activeId.current) return;
      if (message.type === "private-call-ended") { finish(false); return; }
      const pc = peer.current;
      const id = activeId.current;
      const current = () => !disposed && activeId.current === id && peer.current === pc;
      if (!pc) return;
      if (message.type === "private-call-ready") {
        setRemoteMode(message.payload?.remoteMode ?? null);
        setStatus("Connecting private call…");
        if (owner) {
          const offer = await pc.createOffer();
          if (!current()) return;
          await pc.setLocalDescription(offer);
          if (current()) send("offer", pc.localDescription);
        }
      } else if (message.payload !== undefined &&
        !passesLane(LANE_TAG_LANES.CALL, message.type, JSON.stringify(message.payload), message.laneTag)) {
        return; // another lane's check, or altered content
      } else if (message.type === "private-call-offer" || message.type === "private-call-answer") {
        await pc.setRemoteDescription(message.payload);
        if (!current()) return;
        for (const candidate of pendingIce.current.splice(0)) {
          await pc.addIceCandidate(candidate);
          if (!current()) return;
        }
        if (message.type === "private-call-offer") {
          const answer = await pc.createAnswer();
          if (!current()) return;
          await pc.setLocalDescription(answer);
          if (current()) send("answer", pc.localDescription);
        }
      } else if (message.type === "private-call-ice") {
        if (pc.remoteDescription) await pc.addIceCandidate(message.payload);
        else pendingIce.current.push(message.payload);
      }
    };
    const onMessage = (event: MessageEvent) => {
      let message: any;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message.type?.startsWith("private-call-")) return;
      // Termination must not wait behind an outstanding SDP operation.
      if (message.type === "private-call-ended" && message.callId === activeId.current) {
        finish(false); return;
      }
      queue = queue.then(() => { if (!disposed) return handle(message); }).catch(() => {
        if (!disposed && activeId.current) {
          finish();
          setError("Private media connection failed. Ask for a new invitation and try again. Some networks need a relay, which is not configured.");
        }
      });
    };
    const onClose = () => {
      invitationRequest.current?.abort();
      invitationRequest.current = null;
      setRinging(null); setInviteBusy(false);
      finish(false); setAvailable(false);
    };
    socket.addEventListener("message", onMessage);
    socket.addEventListener("close", onClose);
    return () => {
      disposed = true;
      invitationRequest.current?.abort();
      invitationRequest.current = null;
      send("leave"); stop(); onSharingChange?.(false);
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("close", onClose);
    };
  }, [socket, owner, invitationId]);

  async function callFromDirectory(address: string, grantRoomAccess = true) {
    if (!owner || !streamId || activeId.current || invitationRequest.current) return;
    const request = new AbortController();
    invitationRequest.current = request;
    setInviteBusy(true);
    setError("");
    try {
      if (grantRoomAccess) await inviteBroadcastGuests(streamId, [address], request.signal);
      const invite = await spectralRequest<{ id: string; expiresAt: number }>(
        `/api/streams/${encodeURIComponent(streamId)}/call-invitation`,
        { method: "POST", body: JSON.stringify({ address }), signal: request.signal },
      );
      if (!request.signal.aborted && !activeId.current) {
        setRinging(invite);
        setStatus("Invitation sent. Waiting for the recipient to open the call.");
      }
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not send the invitation.");
    } finally {
      if (invitationRequest.current === request) {
        invitationRequest.current = null;
        setInviteBusy(false);
      }
    }
  }

  useEffect(() => {
    if (available && owner && initialRecipient && !initialSent.current) {
      initialSent.current = true;
      void callFromDirectory(initialRecipient, false);
    }
  }, [available, owner, initialRecipient]);

  useEffect(() => {
    if (!ringing) return;
    const timer = window.setTimeout(() => {
      setRinging(null);
      if (!activeId.current) setStatus("The call invitation expired. You can invite them again.");
    }, Math.max(0, ringing.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [ringing]);

  async function cancelDirectoryCall() {
    if (!ringing || !streamId || inviteBusy || invitationRequest.current) return;
    const request = new AbortController();
    invitationRequest.current = request;
    setInviteBusy(true);
    setError("");
    try {
      await spectralRequest(`/api/streams/${encodeURIComponent(streamId)}/call-invitation/${encodeURIComponent(ringing.id)}`,
        { method: "DELETE", signal: request.signal });
      if (!request.signal.aborted && !activeId.current) {
        setRinging(null);
        setStatus("Call invitation cancelled. The broadcast is still active.");
      }
    } catch {
      if (!request.signal.aborted) setError("Could not cancel the invitation. Try again.");
    } finally {
      if (invitationRequest.current === request) {
        invitationRequest.current = null;
        setInviteBusy(false);
      }
    }
  }

  const join = async (choice: CallMode) => {
    if (!activeId.current || working.current || devices.busy || joined) return;
    const attempt = generation.current;
    const id = activeId.current;
    working.current = true; setBusy(true); setError(""); setAttemptedMode(choice);
    let acquired: MediaStream | undefined;
    try {
      const hostCamera = owner ? getHostCamera?.() : null;
      // Reuse a currently authorised host source, but own independent cloned
      // tracks. Opening a second capture can interrupt mobile broadcasting;
      // muting/leaving the call must never stop the original broadcast tracks.
      acquired = await acquirePrivateCallMedia(hostCamera, devices.camera, devices.microphone, choice);
      if (generation.current !== attempt || activeId.current !== id || socket?.readyState !== WebSocket.OPEN) {
        acquired.getTracks().forEach(track => track.stop()); return;
      }
      media.current = acquired;
      acquired.getTracks().forEach(track => { track.enabled = true; });
      if (localVideo.current) localVideo.current.srcObject = acquired;
      const activeRelay = relayRef.current && relayRef.current.expiresAt > Date.now() + 60_000 ? relayRef.current : null;
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }, ...(activeRelay?.iceServers ?? [])],
      });
      peer.current = pc;
      const current = () => generation.current === attempt && peer.current === pc;
      acquired.getTracks().forEach(track => pc.addTrack(track, acquired!));
      // The host creates the offer. Even without sending a camera, allow the
      // invited participant to send video if they explicitly chose it.
      if (owner && choice === "audio") pc.addTransceiver("video", { direction: "recvonly" });
      pc.onicecandidate = event => { if (current() && event.candidate) send("ice", event.candidate.toJSON()); };
      pc.ontrack = event => {
        if (!current()) { event.track.stop(); return; }
        const video = remoteVideo.current;
        if (!video) return;
        const stream = (video.srcObject as MediaStream | null) ?? new MediaStream();
        if (!stream.getTracks().some(track => track.id === event.track.id)) stream.addTrack(event.track);
        setHasRemoteMedia(true);
        // Adding a second track must not replace the actively playing source.
        if (video.srcObject !== stream) {
          video.srcObject = stream;
          void video.play().catch(() => { if (current()) setPlaybackPaused(true); });
        }
      };
      pc.onconnectionstatechange = () => {
        if (!current()) return;
        const connectionLost = () => {
          if (!current()) return;
          finish();
          setError("The private call lost its media connection. Ask for a new invitation to rejoin.");
        };
        if (pc.connectionState === "connected") {
          clearDisconnectTimer();
          setStatus("Private two-way call connected.");
        } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          connectionLost();
        } else if (pc.connectionState === "disconnected" && disconnectTimer.current === null) {
          setStatus("Private call connection interrupted. Waiting briefly for it to recover…");
          disconnectTimer.current = setTimeout(() => {
            disconnectTimer.current = null;
            if (pc.connectionState !== "connected") connectionLost();
          }, PRIVATE_CALL_DISCONNECT_GRACE_MS);
        }
      };
      setJoined(true); setMode(choice); setMuted(false); setCameraOff(choice === "audio"); facing.current = "user";
      onSharingChange?.(true);
      setStatus(choice === "audio" ?
        "Microphone only shared with this participant. Your camera stays off. Waiting for the other participant." :
        "Camera and microphone shared with this participant only. Waiting for the other participant.");
      send("join", { mode: choice });
    } catch (cause) {
      acquired?.getTracks().forEach(track => track.stop());
      if (generation.current !== attempt) return;
      media.current = null;
      setError(cause instanceof DOMException && ["NotFoundError", "OverconstrainedError"].includes(cause.name)
        ? choice === "audio"
          ? "The selected microphone is unavailable. Choose another microphone or browser default, then tap Retry microphone only. No substitute device was opened."
          : "The selected camera or microphone is unavailable. Choose another device or browser default, then tap Retry camera and microphone. No substitute device was opened."
        : choice === "audio"
          ? "Microphone access failed. Allow microphone access in your browser and device settings, then tap Retry microphone only. You can decline and keep watching without sharing."
          : "Camera or microphone access failed. Allow both in your browser and device settings, then tap Retry camera and microphone, or explicitly choose Join with microphone only. You can decline and keep watching without sharing.");
    } finally {
      if (generation.current === attempt) { working.current = false; setBusy(false); }
    }
  };
  const switchCamera = async () => {
    if (mode !== "video" || !media.current || !peer.current || working.current) return;
    const attempt = generation.current;
    working.current = true; setBusy(true); setError("");
    try {
      facing.current = await switchLiveCamera({
        camera: media.current, combined: media.current, peers: new Map([["private", peer.current]]),
        constraints: {}, facing: facing.current,
        isCurrent: () => generation.current === attempt && !!activeId.current,
        publishCamera: stream => {
          media.current = stream;
          if (localVideo.current) localVideo.current.srcObject = stream;
        },
      });
    } catch (e) {
      if (generation.current === attempt) setError(e instanceof Error ? e.message : "Camera switch failed.");
    } finally {
      if (generation.current === attempt) { working.current = false; setBusy(false); }
    }
  };

  if (!available) return null;
  // Once joined, this moves below the call pictures so they are seen first on small screens.
  const guidance = <>
    {owner && <p className="text-sm">Your broadcast continues separately. Guest camera and microphone are never sent to your audience or broadcast recording.</p>}
    <p className="text-sm">Use headphones to avoid echo or your broadcast microphone picking up call sound.</p>
  </>;
  return <section ref={panel} tabIndex={-1} aria-label="Private two-way call" className="w-full min-w-0 shrink-0 border border-purple-400/30 bg-slate-900 p-3 text-white space-y-3" data-testid="private-call">
    <h2 className="font-semibold">Private two-way call</h2>
    <p className="text-sm break-words" role="status">{status}</p>
    {!joined && guidance}
    {owner && !callId && account && streamId && <div className="space-y-2">
      {inviteBusy && <p role="status" className="text-sm">Updating call invitation…</p>}
      {ringing
        ? <Button type="button" variant="outline" disabled={inviteBusy} onClick={() => void cancelDirectoryCall()}>Cancel call invitation</Button>
        : !inviteBusy && <>
          <p className="text-sm text-slate-300">The person you choose will be invited to watch this private room and receive a separate call alert. The broadcast keeps running.</p>
          <WaveRecipientPicker isAuthenticated accountKey={account.id} excludeUsername={account.username}
            buttonLabel="Choose who to call" onSelect={address => void callFromDirectory(address)} />
        </>}
    </div>}
    {owner && !callId && !ringing && !inviteBusy && viewers.length > 0 && <div className="flex flex-wrap gap-2">
      {viewers.map(viewer => <Button key={viewer.id} className="h-auto min-h-11 whitespace-normal break-all" onClick={() => {
        socket?.send(JSON.stringify({ type: "private-call-invite", targetViewerId: viewer.id }));
      }}>Invite {viewer.username} to private call</Button>)}
    </div>}
    {callId && <>
      {!joined && <div className="space-y-2">
        <p className="text-sm">
          Both people must choose Join with camera and microphone, or Join with microphone only.
          An invitation or device-access check alone does not join the call.
        </p>
        <Button variant="outline" disabled={busy || devices.busy} aria-expanded={devices.open}
          onClick={() => devices.setOpen(!devices.open)} className="h-auto min-h-11 whitespace-normal">
          Choose camera and microphone (optional)
        </Button>
        {devices.open && <fieldset disabled={busy || devices.busy} className="min-w-0 space-y-2">
          <legend className="text-sm">Devices for this private call only</legend>
          <p className="text-sm">Listing devices does not turn them on. Browsers may hide names or extra devices until permission is granted. Choices are not saved.</p>
          {(["videoinput", "audioinput"] as const).map(kind => <label key={kind} className="block text-sm">
            {kind === "videoinput" ? "Camera" : "Microphone"}
            <select className="block w-full min-w-0 min-h-11 bg-slate-800 text-white border rounded p-2"
              aria-label={kind === "videoinput" ? "Camera" : "Microphone"}
              value={kind === "videoinput" ? devices.camera : devices.microphone}
              onChange={event => (kind === "videoinput" ? devices.setCamera : devices.setMicrophone)(event.target.value)}>
              <option value="">Browser default</option>
              {devices.devices.filter(d => d.kind === kind && d.deviceId).map((device, index) =>
                <option key={device.deviceId} value={device.deviceId}>{device.label || `${kind === "videoinput" ? "Camera" : "Microphone"} ${index + 1}`}</option>)}
            </select>
          </label>)}
          <p className="text-sm">Allow device access briefly turns on the camera and microphone. Allow microphone access turns on only the microphone. Both request permission, then stop those inputs without joining or sharing. Microphone-only calls do not need camera access.</p>
          <Button variant="outline" onClick={() => void devices.allow(owner ? getHostCamera?.() : null)} className="h-auto min-h-11 whitespace-normal">
            Allow device access to list devices
          </Button>
          <Button variant="outline" onClick={() => void devices.allow(owner ? getHostCamera?.() : null, "audio")} className="h-auto min-h-11 whitespace-normal">
            Allow microphone access to list microphones
          </Button>
        </fieldset>}
        {devices.busy && <p role="status" className="text-sm">Requesting device access — not joining the call…</p>}
        {devices.notice && <p role="status" className="text-sm text-amber-200 break-words">{devices.notice}</p>}
      </div>}
      <div className={joined ? "grid grid-cols-1 sm:grid-cols-2 gap-2" : "hidden"}>
        {remoteMode === "audio" && <p>Other participant joined with microphone only.</p>}
        <video ref={remoteVideo} autoPlay playsInline muted={!soundEnabled}
          onPlaying={() => setPlaybackPaused(false)}
          onPause={event => { if (activeId.current && event.currentTarget.srcObject) setPlaybackPaused(true); }}
          className="w-full aspect-video bg-black object-contain" data-testid="private-call-remote" aria-label="Private participant video" />
        {mode === "audio" && <p>Microphone only — your camera is off.</p>}
        <video ref={localVideo} autoPlay playsInline muted className={mode === "audio" ? "hidden" : "w-full aspect-video bg-black object-contain"} data-testid="private-call-local" aria-label="Your private call preview" />
      </div>
      <div className="flex flex-wrap gap-2">
        {!joined && <>
          <Button disabled={busy || devices.busy} onClick={() => void join("video")} className="h-auto min-h-11 whitespace-normal">
            {busy && attemptedMode === "video" ? "Requesting permission…" : error && attemptedMode === "video" ? "Retry camera and microphone" : "Join with camera and microphone"}
          </Button>
          <Button disabled={busy || devices.busy} onClick={() => void join("audio")} className="h-auto min-h-11 whitespace-normal">
            {busy && attemptedMode === "audio" ? "Requesting microphone…" : error && attemptedMode === "audio" ? "Retry microphone only" : "Join with microphone only"}
          </Button>
        </>}
        {!joined && <Button variant="outline" onClick={() => { send("decline"); finish(false); }} className="h-auto min-h-11 whitespace-normal">
          {owner ? "Cancel invitation" : "Decline call — keep watching"}
        </Button>}
        {joined && <>
          <Button onClick={() => { media.current?.getAudioTracks().forEach(t => { t.enabled = muted; }); setMuted(!muted); }} aria-pressed={muted} className="min-h-11">{muted ? "Unmute microphone" : "Mute microphone"}</Button>
          {mode === "video" && <>
            <Button disabled={busy} onClick={() => { media.current?.getVideoTracks().forEach(t => { t.enabled = cameraOff; }); setCameraOff(!cameraOff); }} aria-pressed={cameraOff} className="min-h-11">{cameraOff ? "Turn camera on" : "Turn camera off"}</Button>
            <Button disabled={busy} onClick={() => void switchCamera()} className="min-h-11">Switch call camera</Button>
          </>}
          {(!soundEnabled || playbackPaused) && <Button disabled={!hasRemoteMedia} onClick={() => {
            const video = remoteVideo.current;
            const attempt = generation.current;
            if (!video?.srcObject) return;
            video.muted = false;
            void video.play().then(() => {
              if (generation.current !== attempt) return;
              setSoundEnabled(true); setPlaybackPaused(false);
            }).catch(() => {
              if (generation.current !== attempt) return;
              video.muted = true;
              setSoundEnabled(false); setPlaybackPaused(true);
            });
          }} className="min-h-11">{playbackPaused ? "Resume call playback" : "Enable call sound"}</Button>}
          {playbackPaused && <p role="status" className="w-full text-sm text-amber-200">Call playback paused. Resume it here without leaving the call.</p>}
          <Button variant="destructive" onClick={() => finish()} className="min-h-11">{owner ? "End private call" : "Leave private call"}</Button>
        </>}
      </div>
    </>}
    {joined && guidance}
    {error && <p role="alert" className="text-sm text-amber-200 break-words">{error}</p>}
    {relayReady && (
      <p className="text-xs text-slate-300" data-testid="private-call-relay-notice">
        Mobile-data / strict-Wi-Fi relay fallback is ready. If a direct path cannot connect, Cloudflare relays encrypted call traffic (Cloudflare sees connection IPs, timing and data volume, never your audio or video).
      </p>
    )}
    <p className="text-xs">Browser tests are not physical phone verification. Two-way calling on your devices and networks still needs a device check.</p>
  </section>;
}
