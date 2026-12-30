import React from "react";
import { createRoot } from "react-dom/client";
import { useWlsFileWorkflow } from "../../client/src/hooks/use-wls-file-workflow";
import type { WlsFileOperation } from "../../shared/wls-file-execution";

// Export only route categories and counters. Never return SDP, candidate
// addresses, ICE credentials, the TURN configuration, or WLS tokens.
type SelectedRoute = {
  local: string; remote: string; dtls: string; pair: string;
  protocol: string; relayProtocol: string | null; pairReceived: number; channelReceived: number;
};
const peers: { peer: RTCPeerConnection; everConnected: boolean; incomingChannel: boolean; relayCandidate: boolean }[] = [];
let selected: SelectedRoute | undefined;
let statsFailed = false;

async function readSelected(peer: RTCPeerConnection): Promise<SelectedRoute> {
  const stats = await peer.getStats();
  const reports = [...stats.values()];
  const transport = reports.find(row => row.type === "transport" && row.selectedCandidatePairId);
  const pair = transport && stats.get(transport.selectedCandidatePairId);
  const local = pair && stats.get(pair.localCandidateId), remote = pair && stats.get(pair.remoteCandidateId);
  const channel = reports.find(row => row.type === "data-channel" && row.state === "open");
  if (!pair || !local || !remote || !channel) throw new Error("Missing selected data transport");
  return {
    local: local.candidateType, remote: remote.candidateType, dtls: transport.dtlsState, pair: pair.state,
    protocol: local.protocol, relayProtocol: local.relayProtocol ?? null,
    pairReceived: pair.bytesReceived, channelReceived: channel.bytesReceived,
  };
}
function makePeer() {
  const options = (window as unknown as { fixtureIce?: RTCConfiguration }).fixtureIce;
  if (!options) throw new Error("Missing local-only ICE configuration");
  const peer = new RTCPeerConnection(options);
  const observed = { peer, everConnected: false, incomingChannel: false, relayCandidate: false };
  peers.push(observed);
  peer.addEventListener("icecandidate", ({ candidate }) => {
    if (candidate?.type === "relay") observed.relayCandidate = true;
  });
  const observeConnectivity = () => {
    if (peer.connectionState === "connected" || ["connected", "completed"].includes(peer.iceConnectionState))
      observed.everConnected = true;
  };
  peer.addEventListener("connectionstatechange", observeConnectivity);
  peer.addEventListener("iceconnectionstatechange", observeConnectivity);
  const captureRoute = () => void readSelected(peer).then(value => { selected = value; }, () => { statsFailed = true; });
  const createChannel = peer.createDataChannel.bind(peer);
  peer.createDataChannel = (label, init) => {
    const channel = createChannel(label, init);
    // Observe the sender while its native channel is open, before verification
    // lets the workflow close the connection.
    channel.addEventListener("open", captureRoute, { once: true });
    return channel;
  };
  peer.addEventListener("datachannel", ({ channel }) => {
    observed.incomingChannel = true;
    // Observe the selected route when the real completion frame arrives,
    // before sending-side cleanup following the saved WLS verification.
    channel.addEventListener("message", ({ data }) => {
      if (typeof data === "string") captureRoute();
    });
  });
  return peer;
}

type Workflow = ReturnType<typeof useWlsFileWorkflow>;
let current: Workflow;
const operation = (id: string): WlsFileOperation | undefined => current.operations.find(row => row.id === id);
const view = (id: string) => {
  const record = operation(id), local = current.local[id];
  return {
    state: record?.state ?? null, verifiedByServer: !!record?.verifiedAt, acknowledged: !!record?.acknowledgedAt,
    receipt: !!record?.receiptId, hasAckToken: !!record?.ackToken, localVerified: !!local?.verified,
    failed: !!local?.failed, hasError: !!current.error,
    peers: peers.map(({ peer, everConnected, incomingChannel, relayCandidate }) => ({
      ice: peer.iceConnectionState, everConnected, incomingChannel, relayCandidate,
    })),
    selected, statsFailed,
  };
};

// Use a dedicated native channel for the cutoff experiment: successful WLS
// file verification closes its channel, which would mask a relay cutoff.
let probePeer: RTCPeerConnection | undefined;
let probeChannel: RTCDataChannel | undefined;
let probeHasRelayCandidate = false;
const probeReceived = new Set<number>();
const probeArrivals = new Set<number>();
const probeLength = (tag: number) => tag < 20 || tag >= 30 ? 1024 : 8192;
function observeProbe(channel: RTCDataChannel) {
  probeChannel = channel;
  channel.binaryType = "arraybuffer";
  channel.addEventListener("message", ({ data }) => {
    if (!(data instanceof ArrayBuffer)) return;
    const bytes = new Uint8Array(data);
    const tag = bytes[0];
    probeArrivals.add(tag);
    if (bytes.length === probeLength(tag) && bytes.every((byte, index) => byte === ((tag + index) & 255)))
      probeReceived.add(tag);
  });
}
const relayProbe = {
  async start(offerer: boolean) {
    if (probePeer || !window.fixtureIce) throw new Error("Invalid cutoff fixture peer");
    const peer = probePeer = new RTCPeerConnection(window.fixtureIce);
    peer.addEventListener("icecandidate", ({ candidate }) => {
      if (candidate?.type === "relay") probeHasRelayCandidate = true;
    });
    if (offerer) {
      observeProbe(peer.createDataChannel("cutoff-probe", { ordered: false, maxRetransmits: 0 }));
      await peer.setLocalDescription(await peer.createOffer());
    } else {
      peer.addEventListener("datachannel", ({ channel }) => observeProbe(channel), { once: true });
    }
  },
  hasRelayCandidate: () => probeHasRelayCandidate,
  description: () => probePeer?.localDescription?.toJSON(),
  async accept(description: RTCSessionDescriptionInit) {
    const peer = probePeer!;
    await peer.setRemoteDescription(description);
    if (description.type === "offer") await peer.setLocalDescription(await peer.createAnswer());
  },
  open: () => probeChannel?.readyState === "open",
  drained: () => probeChannel?.bufferedAmount === 0,
  route: () => readSelected(probePeer!),
  saw: (tag: number) => probeReceived.has(tag),
  arrived: (tag: number) => probeArrivals.has(tag),
  send(tag: number, count: number) {
    if (!probeChannel || probeChannel.readyState !== "open") throw new Error("Cutoff probe channel is not open");
    if (tag >= 20 && tag < 30 && probeChannel.bufferedAmount > 32_768) return 0;
    const bytes = Uint8Array.from({ length: probeLength(tag) }, (_, index) => (tag + index) & 255);
    for (let i = 0; i < count; i++) probeChannel.send(bytes);
    return count;
  },
};

export const fixture = {
  relayProbe,
  ready: () => !!current && !current.checking,
  selection: () => current.selection?.id ?? null,
  async useInvite(token: string) {
    const result = await current.resolveInvitation(token);
    current.useInvitation(result.address, token, result.expiresAt);
  },
  compile: () => current.compile(),
  permit: () => current.setPermission(true),
  canRun: () => current.canRun,
  run: () => current.run(),
  accept: (id: string) => current.accept(id),
  acknowledge: (id: string) => current.acknowledge(id),
  view,
  async receivedBytes(id: string) {
    const url = current.local[id]?.url;
    if (!current.local[id]?.verified || !url) throw new Error("Missing verified Blob");
    const response = await fetch(url);
    if (!response.ok) throw new Error("Verified Blob unreadable");
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  },
};

function Harness() {
  current = useWlsFileWorkflow(document.body.dataset.owner!, { createPeer: makePeer });
  return <input id="source" type="file" onChange={event => void current.selectFile(event.currentTarget.files?.[0])} />;
}
createRoot(document.getElementById("root")!).render(<Harness />);
Object.assign(window, { fixture });
