import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import SharedSessionWorkspace from "../../../client/src/components/shared-session-workspace";
import VideoStreaming from "../../../client/src/components/VideoStreaming";
import { P2PFileConnection } from "../../../client/src/lib/p2p-file-transfer";
import { identity } from "./auth";
import { callEvidence } from "./evidence";
import { holdNextLabRequest } from "./lab-hold";
import { observeFileChannel, pacedSource } from "./file-evidence";
import { P2P_READ_BYTES } from "../../../shared/p2p-files";
import { sourceRetry } from "./source-retry";
import "./style.css";

// Real components, workers, capture, RTC and file integrity. Identity/signaling
// are local stand-ins; explicit fixture gates hold Lab posts and source reads.
// No application server or participant data, or synthetic transport success.
const peers: RTCPeerConnection[] = [];
const tracks: MediaStreamTrack[] = [];
const sockets: LocalSocket[] = [];
const messages: Record<string, unknown>[] = [];
const failures: string[] = [];
const captureRequests: MediaStreamConstraints[] = [];
// Passive native-worker observation only: never replace a result or error.
// Keep the response tied to its worker, including workers whose posts are held.
const labRuns: { messages: unknown[]; errors: number }[] = [];
const NativeWorker = Worker;
window.Worker = class extends NativeWorker {
  constructor(url: string | URL, options?: WorkerOptions) {
    super(url, options);
    if (!String(url).includes("learning-lab.worker")) return;
    const run = { messages: [] as unknown[], errors: 0 };
    labRuns.push(run);
    this.addEventListener("message", event => run.messages.push(event.data));
    this.addEventListener("error", () => { run.errors++; });
  }
};
const NativePeer = RTCPeerConnection;
const fileChannels = new Map<string, ReturnType<typeof observeFileChannel>>();
// Keep native ICE on loopback/LAN; never contact external STUN from this fixture.
window.RTCPeerConnection = class extends NativePeer {
  constructor() {
    super({ iceServers: [] }); peers.push(this);
    this.addEventListener("datachannel", event => {
      if (fileChannels.has(event.channel.label)) throw new Error("Duplicate native file channel");
      fileChannels.set(event.channel.label, observeFileChannel(event.channel));
    });
  }
};
const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async constraints => {
  captureRequests.push(constraints ?? {});
  const media = await capture(constraints);
  tracks.push(...media.getTracks());
  return media;
};
let callRemote: RTCPeerConnection | undefined;
let remoteIce: RTCIceCandidateInit[] = [];
let fileNumber = 0;
const senders = new Map<string, P2PFileConnection>();
const sources = new Map<string, Uint8Array>();
const accepted = new Set<string>();
const received = new Set<string>();
const cancelled = new Set<string>();
const pacedFiles = new Map<string, ReturnType<typeof pacedSource>>();
let renderSession: (active: boolean) => void;
let renderAccount: (value: string | null) => void;

class LocalSocket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror = null;
  constructor(public url: string) {
    super(); sockets.push(this);
    setTimeout(() => {
      this.onopen?.();
      if (url.includes("p2p-files")) this.message({ type: "ready", address: "wnsp://local-a", muted: false });
    }, 0);
  }
  message(data: unknown) {
    if (this.readyState !== 1) return;
    const event = new MessageEvent("message", { data: JSON.stringify(data) });
    this.onmessage?.(event); this.dispatchEvent(event);
  }
  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.onclose?.(); this.dispatchEvent(new Event("close"));
  }
  send(raw: string) {
    const m = JSON.parse(raw);
    messages.push(m);
    if (this.url.includes("p2p-files")) {
      if (m.type === "accept") accepted.add(m.id);
      if (m.type === "received") { received.add(m.id); senders.get(m.id)?.acknowledged(); }
      if (m.type === "cancel" || m.type === "decline") cancelled.add(m.id);
      if (m.type === "signal") void senders.get(m.id)?.signal(m.signal);
    } else {
      if (m.type === "private-call-join") void openRemoteCall(this).catch(error => failures.push(String(error)));
      if (m.type === "private-call-answer") void applyAnswer(m.payload).catch(error => failures.push(String(error)));
      if (m.type === "private-call-ice") {
        if (callRemote?.remoteDescription) void callRemote.addIceCandidate(m.payload).catch(error => failures.push(String(error)));
        else remoteIce.push(m.payload);
      }
    }
  }
}
window.WebSocket = LocalSocket as unknown as typeof WebSocket;

async function openRemoteCall(socket: LocalSocket) {
  const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  callRemote = new RTCPeerConnection();
  media.getTracks().forEach(track => callRemote!.addTrack(track, media));
  callRemote.onicecandidate = event => {
    if (event.candidate) socket.message({ type: "private-call-ice", callId: "local-call", payload: event.candidate.toJSON() });
  };
  // No autoplay exemption: the real component must start muted playback.
  socket.message({ type: "private-call-ready", callId: "local-call", payload: { remoteMode: "video" } });
  const offer = await callRemote.createOffer();
  await callRemote.setLocalDescription(offer);
  socket.message({ type: "private-call-offer", callId: "local-call", payload: offer });
}
async function applyAnswer(answer: RTCSessionDescriptionInit) {
  await callRemote!.setRemoteDescription(answer);
  for (const candidate of remoteIce.splice(0)) await callRemote!.addIceCandidate(candidate);
}

function offer(paced = false) {
  const socket = sockets.find(s => s.url.includes("p2p-files") && s.readyState === 1);
  if (!socket) throw new Error("Open Files first");
  const id = `local-file-${++fileNumber}`;
  const bytes = Uint8Array.from({ length: 262_144 }, (_, i) => (i * 17 + fileNumber) % 251);
  sources.set(id, bytes);
  const file = new File([bytes], `${id}.bin`, { type: "application/octet-stream" });
  if (paced) pacedFiles.set(id, pacedSource(file, P2P_READ_BYTES));
  const info = { name: file.name, size: file.size, type: file.type };
  senders.set(id, new P2PFileConnection({
    id, info, file,
    signal: signal => socket.message({ type: "signal", id, signal }),
    progress: () => {}, received: () => {},
    failed: message => failures.push(message),
  }));
  socket.message({ type: "offer", id, file: info, from: "wnsp://local-b", broadcast: false });
  return id;
}
async function release(id: string) {
  if (!accepted.has(id)) throw new Error("Cannot send an unaccepted file");
  await senders.get(id)!.start();
}

function Fixture() {
  const [active, setActive] = useState(true);
  const [account, setAccount] = useState<string | null>("local-a");
  renderSession = setActive;
  renderAccount = value => {
    identity.user = value ? { id: value, username: value } : null;
    setActive(false);
    setAccount(value);
  };
  return <SharedSessionWorkspace key={account ?? "signed-out"} sessionId={active ? "local-room" : undefined}
    media={active ? <VideoStreaming streamId="local-room" mode="viewer" onEnd={() => setActive(false)} /> : undefined}
  ><p>Local session lobby</p></SharedSessionWorkspace>;
}
const root = createRoot(document.getElementById("root")!);
root.render(<Fixture />);

Object.assign(window, { sessionFixture: {
  peers, tracks, sockets, messages, failures, accepted, received, cancelled, captureRequests, labRuns,
  callEvidence: () => callEvidence(peers),
  holdNextLabRequest, sourceRetry,
  invite: () => sockets.find(s => s.url.includes("streaming") && s.readyState === 1)!
    .message({ type: "private-call-invited", callId: "local-call" }),
  offer, release, sources,
  advanceFile: (id: string) => {
    const source = pacedFiles.get(id);
    if (!source) throw new Error("No paced file source");
    source.advance();
  },
  fileEvidence: (id: string) => {
    const native = fileChannels.get(id);
    return {
      bytes: native?.bytes ?? 0, chunks: native?.chunks ?? 0,
      endMessages: native?.endMessages ?? 0, channelState: native?.channel.readyState,
      pendingOffset: pacedFiles.get(id)?.pendingOffset(),
      accepted: accepted.has(id), received: received.has(id), cancelled: cancelled.has(id),
      progress: Number(document.querySelector(
        `[aria-label="Transfer progress for ${id}.bin"]`)?.getAttribute("aria-valuenow") ?? -1),
    };
  },
  leave: () => renderSession(false),
  switchAccount: (account: string | null) => renderAccount(account),
  unmount: () => root.unmount(),
  cleanup: () => {
    senders.forEach(sender => sender.close());
    peers.forEach(peer => peer.close());
    tracks.forEach(track => track.stop());
  },
} });
