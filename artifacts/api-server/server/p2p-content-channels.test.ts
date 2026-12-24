import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { P2PFileConnection, parseRelayMessage } from "../../nexusos/src/lib/p2p-file-transfer";
import { P2P_CHUNK_BYTES, P2P_NOTE_LABEL, P2P_NOTE_MIME } from "@shared/p2p-files";
import { IncrementalFileMerkle } from "@shared/p2p-integrity";
import {
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  toPqPublicBundle,
} from "@shared/wls-pq-envelope";
import {
  attachXWingToIdentity,
  generatePqV2SessionPrekey,
  toPqV2PublicBundle,
} from "@shared/wls-pq-envelope-v2";
import {
  P2P_CC_CONTENT_TYPE,
  P2P_CC_PEER_STOPPED_MESSAGE,
  P2P_CONTENT_CHANNELS,
  P2PContentChannelError,
  deriveContentChannelKey,
  openContentChannelFrame,
  sealContentChannelFrame,
  type P2PContentChannel,
  type P2PContentChannelMode,
} from "@shared/p2p-content-channels";
import { P2P_STOP_REASON_CC_DOWNGRADE, type P2PPqSessionState } from "@shared/p2p-pq-framing";
import { SessionSockets } from "./session-sockets";
import { registerP2PFileChannel } from "./p2p-file-channel";

// ---------------------------------------------------------------------------
// Unit: channel sealing
// ---------------------------------------------------------------------------

const secret = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
const sessionId = "cc-unit-session";
const bytes = (text: string) => new TextEncoder().encode(text);

describe("Content channels (WLS_P2P_CONTENT_CHANNELS/1): sealing", () => {
  it("derives a different key for every channel and epoch", async () => {
    const keys = new Set<string>();
    for (const channel of P2P_CONTENT_CHANNELS) {
      for (const epoch of [0, 1, 2]) {
        keys.add(Buffer.from(await deriveContentChannelKey(secret, sessionId, epoch, channel)).toString("hex"));
      }
    }
    expect(keys.size).toBe(P2P_CONTENT_CHANNELS.length * 3);
  });

  it("opens a frame only on the channel, label, epoch and session it was sealed for", async () => {
    for (const sealedFor of P2P_CONTENT_CHANNELS) {
      const frame = await sealContentChannelFrame({ secret, sessionId, epoch: 2, channel: sealedFor, label: "p2p:msg", plaintext: bytes("kia ora") });
      const ok = await openContentChannelFrame({ secret, sessionId, expectedChannel: sealedFor, label: "p2p:msg", frame, expectedEpoch: 2 });
      expect(new TextDecoder().decode(ok.plaintext)).toBe("kia ora");
      for (const other of P2P_CONTENT_CHANNELS.filter(c => c !== sealedFor)) {
        await expect(openContentChannelFrame({ secret, sessionId, expectedChannel: other, label: "p2p:msg", frame }))
          .rejects.toThrow(new RegExp(`sealed for the ${sealedFor} channel was presented on the ${other} channel`));
        // Rewriting the (unauthenticated) header byte does not help: the key comes from the expected channel.
        const rewritten = new Uint8Array(frame);
        rewritten[1] = P2P_CONTENT_CHANNELS.indexOf(other as P2PContentChannel) + 1;
        await expect(openContentChannelFrame({ secret, sessionId, expectedChannel: other, label: "p2p:msg", frame: rewritten }))
          .rejects.toThrow(/does not open on the/);
      }
    }
    const frame = await sealContentChannelFrame({ secret, sessionId, epoch: 1, channel: "file", label: "p2p:chunk:3", plaintext: bytes("piece") });
    await expect(openContentChannelFrame({ secret, sessionId, expectedChannel: "file", label: "p2p:chunk:4", frame })).rejects.toThrow(P2PContentChannelError);
    await expect(openContentChannelFrame({ secret, sessionId: "other", expectedChannel: "file", label: "p2p:chunk:3", frame })).rejects.toThrow(P2PContentChannelError);
    await expect(openContentChannelFrame({ secret, sessionId, expectedChannel: "file", label: "p2p:chunk:3", frame, expectedEpoch: 2 })).rejects.toThrow(/epoch/);
    const epochRewritten = new Uint8Array(frame);
    epochRewritten[5] = 2;
    await expect(openContentChannelFrame({ secret, sessionId, expectedChannel: "file", label: "p2p:chunk:3", frame: epochRewritten })).rejects.toThrow(P2PContentChannelError);
    const tampered = new Uint8Array(frame);
    tampered[tampered.length - 1] ^= 1;
    await expect(openContentChannelFrame({ secret, sessionId, expectedChannel: "file", label: "p2p:chunk:3", frame: tampered })).rejects.toThrow(P2PContentChannelError);
  });
});

// ---------------------------------------------------------------------------
// Transfers over paired in-memory data channels
// ---------------------------------------------------------------------------

type Direction = "s->r" | "r->s";
type Intercept = (direction: Direction, data: string) => string | null;

function createPairedChannels(intercept?: Intercept) {
  const wire: Array<{ direction: Direction; data: string }> = [];
  const makeChannel = (direction: Direction) => ({
    label: "cc-test",
    binaryType: "arraybuffer",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    readyState: "open" as RTCDataChannelState,
    onopen: undefined as (() => void) | undefined,
    onerror: undefined as (() => void) | undefined,
    onclose: undefined as (() => void) | undefined,
    onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
    peer: null as ReturnType<typeof makeChannel> | null,
    close() {
      if (this.readyState === "closed") return;
      this.readyState = "closed";
      const other = this.peer;
      if (other && other.readyState !== "closed") {
        other.readyState = "closed";
        queueMicrotask(() => other.onclose?.());
      }
    },
    send(data: string) {
      if (typeof data !== "string") throw new Error("PQ sessions send only text frames");
      wire.push({ direction, data });
      const delivered = intercept ? intercept(direction, data) : data;
      if (delivered === null) return;
      const other = this.peer;
      queueMicrotask(() => {
        if (other && other.readyState === "open") other.onmessage?.({ data: delivered });
      });
    },
  });
  const senderDc = makeChannel("s->r");
  const receiverDc = makeChannel("r->s");
  senderDc.peer = receiverDc;
  receiverDc.peer = senderDc;
  return { senderDc, receiverDc, wire };
}

function createFakePeerConnection(dc: ReturnType<typeof createPairedChannels>["senderDc"], role: "sender" | "receiver") {
  const pc = {
    connectionState: "connected" as RTCPeerConnectionState,
    remoteDescription: null as RTCSessionDescriptionInit | null,
    onicecandidate: undefined as ((event: { candidate: null }) => void) | undefined,
    onconnectionstatechange: undefined as (() => void) | undefined,
    ondatachannel: undefined as ((event: { channel: typeof dc }) => void) | undefined,
    createDataChannel(label: string) { dc.label = label; return dc as unknown as RTCDataChannel; },
    async createOffer(): Promise<RTCSessionDescriptionInit> {
      return { type: "offer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" };
    },
    async createAnswer(): Promise<RTCSessionDescriptionInit> {
      return { type: "answer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" };
    },
    async setLocalDescription() {},
    async setRemoteDescription(desc: RTCSessionDescriptionInit) {
      this.remoteDescription = desc;
      if (role === "receiver") {
        queueMicrotask(() => {
          dc.label = "cc-test";
          this.ondatachannel?.({ channel: dc });
          queueMicrotask(() => { dc.peer?.onopen?.(); dc.onopen?.(); });
        });
      }
    },
    async addIceCandidate() {},
    close() { dc.close(); },
  };
  return pc as unknown as RTCPeerConnection;
}

function localIntegrityFactory() {
  return async (size: number, merkle: boolean) => {
    const hash = createHash("sha256");
    const tree = merkle ? new IncrementalFileMerkle(size) : null;
    return {
      async write(chunk: ArrayBuffer) { const view = new Uint8Array(chunk); hash.update(view); tree?.update(view); return view; },
      async finish() { return { digest: hash.digest("hex"), merkle: tree ? tree.finish() : null }; },
      close() { tree?.clear(); },
    };
  };
}

const active: P2PFileConnection[] = [];
afterEach(() => {
  for (const conn of active.splice(0)) conn.close();
  vi.restoreAllMocks();
});

async function keyPair(version: 1 | 2, seed: number) {
  const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(seed) });
  const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(seed + 1) });
  if (version === 1) {
    const bobPrekey = await generatePqSessionPrekey(bobV1);
    return {
      sender: { localIdentity: aliceV1, peerBundle: toPqPublicBundle(bobV1), peerPrekey: bobPrekey.publicPrekey },
      receiver: { localIdentity: bobV1, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(aliceV1) },
    };
  }
  const alice = await attachXWingToIdentity(aliceV1);
  const bob = await attachXWingToIdentity(bobV1);
  const bobPrekey = await generatePqV2SessionPrekey(bob);
  return {
    sender: { localIdentity: alice, peerBundle: toPqV2PublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
    receiver: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqV2PublicBundle(alice) },
  };
}

type RunOptions = {
  version: 1 | 2;
  seed: number;
  sender?: P2PContentChannelMode;
  receiver?: P2PContentChannelMode;
  size?: number;
  receiptWindow?: number;
  /** Sent by the sender after the first file piece leaves. */
  midNote?: string;
  /** Sent by the receiver as soon as it receives the sender's note. */
  reply?: string;
  intercept?: Intercept;
  relayIceServers?: RTCIceServer[];
};

async function runTransfer(options: RunOptions) {
  const keys = await keyPair(options.version, options.seed);
  const payload = new Uint8Array(options.size ?? P2P_CHUNK_BYTES * 4 + 512);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 17) & 0xff;
  const marker = "CC-SECRET-MARKER-5150";
  if (payload.length > 200) payload.set(new TextEncoder().encode(marker), 100);
  const file = new File([payload], "channels.bin", { type: "application/octet-stream" });
  const info = { name: file.name, size: file.size, type: file.type };

  let senderConn!: P2PFileConnection;
  let receiverConn!: P2PFileConnection;
  let midNote: Promise<unknown> | null = null;
  let reply: Promise<unknown> | null = null;
  const { senderDc, receiverDc, wire } = createPairedChannels((direction, data) => {
    if (options.midNote && !midNote && direction === "s->r" && JSON.parse(data).type === "pq-chunk") {
      midNote = senderConn.sendEncryptedMessage(options.midNote);
      midNote.catch(() => {});
    }
    return options.intercept ? options.intercept(direction, data) : data;
  });
  const senderStates: P2PPqSessionState[] = [];
  const receiverStates: P2PPqSessionState[] = [];
  const receiverNotes: string[] = [];
  const senderNotes: string[] = [];
  const senderFailed = vi.fn();
  const receiverFailed = vi.fn();
  const senderIntegrity = vi.fn();

  const outcome = new Promise<{ blob?: Blob; error?: string }>(resolve => {
    senderConn = new P2PFileConnection({
      id: "cc-test", file, info,
      pq: { ...keys.sender, ...(options.receiptWindow ? { receiptWindow: options.receiptWindow } : {}) } as never,
      ...(options.sender ? { contentChannels: options.sender } : {}),
      ...(options.relayIceServers ? { relayIceServers: options.relayIceServers } : {}),
      pqState: state => senderStates.push(state),
      signal: sig => { void receiverConn.signal(sig); },
      progress: vi.fn(), integrity: senderIntegrity, received: vi.fn(),
      onMessage: text => senderNotes.push(text),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    receiverConn = new P2PFileConnection({
      id: "cc-test", info,
      pq: { ...keys.receiver, ...(options.receiptWindow ? { receiptWindow: options.receiptWindow } : {}) } as never,
      ...(options.receiver ? { contentChannels: options.receiver } : {}),
      ...(options.relayIceServers ? { relayIceServers: options.relayIceServers } : {}),
      pqState: state => receiverStates.push(state),
      signal: sig => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: blob => resolve({ blob }),
      onMessage: text => {
        receiverNotes.push(text);
        if (options.reply && !reply) {
          reply = receiverConn.sendEncryptedMessage(options.reply);
          reply.catch(() => {});
        }
      },
      failed: message => { receiverFailed(message); resolve({ error: message }); },
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });
  });
  active.push(senderConn, receiverConn);
  await senderConn.start();
  const result = await outcome;
  return {
    result, payload, marker, wire, senderStates, receiverStates, receiverNotes, senderNotes,
    senderFailed, receiverFailed, senderIntegrity,
    midNote: () => midNote, reply: () => reply,
  };
}

const frames = (wire: Array<{ direction: Direction; data: string }>) =>
  wire.map(frame => ({ direction: frame.direction, body: JSON.parse(frame.data) }));

describe("Content channels: P2P transfers", () => {
  it.each([1, 2] as const)(
    "v%i: sends a file plus a mid-transfer note and reply in separate sealed channels, with receipts and epoch rotation",
    async version => {
      const run = await runTransfer({
        version, seed: version === 1 ? 11 : 21, sender: "agreed", receiver: "agreed", receiptWindow: 2,
        midNote: "Mid-transfer note on the notes channel", reply: "Reply from the receiver",
      });
      expect(run.result.error).toBeUndefined();
      expect(new Uint8Array(await run.result.blob!.arrayBuffer())).toEqual(run.payload);
      await vi.waitFor(() => expect(run.senderIntegrity).toHaveBeenCalledWith("SHA-256 + Merkle"));
      const noteReceipt = await run.midNote();
      expect(noteReceipt).toMatchObject({ ok: true });
      await run.reply();
      expect(run.receiverNotes).toEqual(["Mid-transfer note on the notes channel"]);
      expect(run.senderNotes).toEqual(["Reply from the receiver"]);
      expect(run.senderFailed).not.toHaveBeenCalled();
      expect(run.receiverFailed).not.toHaveBeenCalled();

      const parsed = frames(run.wire);
      const serialized = JSON.stringify(parsed);
      expect(serialized).not.toContain(run.marker);
      expect(serialized).not.toContain("Mid-transfer note");
      expect(serialized).not.toContain("Reply from the receiver");
      // Every receipt travels sealed in the control channel; no plain receipt frames remain.
      expect(parsed.filter(f => f.body.type === "pq-ack")).toHaveLength(0);
      const ccAcks = parsed.filter(f => f.body.type === "pq-cc-ack");
      expect(ccAcks.length).toBeGreaterThanOrEqual(5); // 2 window + 1 note + 1 reply + 1 final
      expect(ccAcks.filter(f => f.body.final === true)).toHaveLength(1);
      expect(serialized).not.toContain("transcriptConfirmation");

      // Epochs rotate exactly as before: chunk windows, the note and the final receipt.
      const last = run.senderStates.at(-1)!;
      expect(last).toMatchObject({ status: "verified", contentChannels: "separate", contentChannelList: ["file", "notes", "control"] });
      expect(last.epoch).toBeGreaterThanOrEqual(4);
      expect(run.receiverStates.at(-1)).toMatchObject({ status: "verified", epoch: last.epoch, contentChannels: "separate" });
    },
  );

  it.each([
    ["a note moved onto the file channel", "pq-msg", "pq-chunk", /sealed for the notes channel was presented on the file channel/],
    ["a file piece moved onto the notes channel", "pq-chunk", "pq-msg", /sealed for the file channel was presented on the notes channel/],
  ] as const)("rejects %s and fails closed", async (_name, from, to, expected) => {
    let moved = false;
    const run = await runTransfer({
      version: 2, seed: 31, sender: "agreed", receiver: "agreed", midNote: from === "pq-msg" ? "moved note" : undefined,
      intercept: (direction, data) => {
        const body = JSON.parse(data);
        if (moved || direction !== "s->r" || body.type !== from) return data;
        // Only move a frame once the session exists (packet 0 bootstraps it).
        if (from === "pq-chunk" && body.index === 0) return data;
        moved = true;
        return JSON.stringify(to === "pq-chunk" ? { type: "pq-chunk", index: 1, envelope: body.envelope } : { type: to, envelope: body.envelope });
      },
    });
    expect(moved).toBe(true);
    expect(run.result.error).toMatch(expected);
    expect(run.result.blob).toBeUndefined();
    expect(run.receiverStates.at(-1)?.status).toBe("failed");
  });

  it("rejects a replayed sealed receipt presented as another receipt", async () => {
    let firstAck: string | null = null;
    let replayed = false;
    const senderFailures: string[] = [];
    const run = await runTransfer({
      version: 2, seed: 41, sender: "agreed", receiver: "agreed", receiptWindow: 2,
      intercept: (direction, data) => {
        const body = JSON.parse(data);
        if (direction !== "r->s" || body.type !== "pq-cc-ack") return data;
        if (!firstAck) { firstAck = data; return data; }
        if (!replayed) { replayed = true; return firstAck; }
        return data;
      },
    });
    await vi.waitFor(() => expect(run.senderFailed).toHaveBeenCalled());
    senderFailures.push(...run.senderFailed.mock.calls.map(c => String(c[0])));
    expect(replayed).toBe(true);
    expect(senderFailures[0]).toMatch(/receipt|epoch/i);
  });

  it("falls back visibly between an updated device and a device on the current version", async () => {
    // Updated sender, older receiver: the older receiver ignores the capability mark.
    const toOld = await runTransfer({ version: 2, seed: 51, sender: "peer-unsupported" });
    expect(toOld.result.error).toBeUndefined();
    expect(new Uint8Array(await toOld.result.blob!.arrayBuffer())).toEqual(toOld.payload);
    await vi.waitFor(() => expect(toOld.senderIntegrity).toHaveBeenCalled());
    expect(toOld.senderStates.at(-1)).toMatchObject({ status: "verified", contentChannels: "not-used" });
    expect(toOld.senderStates.at(-1)?.contentChannelList).toBeUndefined();
    expect(frames(toOld.wire).some(f => f.body.type === "pq-cc-ack")).toBe(false);

    // Older sender, updated receiver.
    const fromOld = await runTransfer({ version: 1, seed: 61, receiver: "peer-unsupported", midNote: "older note" });
    expect(fromOld.result.error).toBeUndefined();
    expect(new Uint8Array(await fromOld.result.blob!.arrayBuffer())).toEqual(fromOld.payload);
    expect(fromOld.receiverNotes).toEqual(["older note"]);
    expect(fromOld.receiverStates.at(-1)).toMatchObject({ status: "verified", contentChannels: "not-used" });
  });

  it.each([
    ["the recipient's advertisement was stripped", "peer-unsupported", "agreed", /downgrade detected/],
    ["the sender's advertisement was stripped", "agreed", "peer-unsupported", /downgrade detected/],
    ["an older sender's offer was given a forged advertisement", undefined, "agreed", /agreed, but the other device sent a frame outside them/],
  ] as const)("fails closed when %s", async (_name, sender, receiver, expected) => {
    const run = await runTransfer({ version: 2, seed: 71, sender, receiver });
    expect(run.result.blob).toBeUndefined();
    expect(run.result.error).toMatch(expected);
    expect(run.receiverStates.at(-1)?.status).toBe("failed");
  });

  it.each([
    [1, "the recipient's advertisement was stripped", "peer-unsupported", "agreed"],
    [2, "the recipient's advertisement was stripped", "peer-unsupported", "agreed"],
    [2, "the sender's advertisement was stripped", "agreed", "peer-unsupported"],
  ] as const)("v%i: tells the sender why when %s", async (version, _name, sender, receiver) => {
    const run = await runTransfer({ version, seed: 111, sender, receiver });
    expect(run.result.error).toMatch(/downgrade detected/);
    await vi.waitFor(() => expect(run.senderFailed).toHaveBeenCalled());
    expect(run.senderFailed).toHaveBeenCalledTimes(1);
    expect(run.senderFailed.mock.calls[0][0]).toBe(P2P_CC_PEER_STOPPED_MESSAGE);
    expect(run.senderStates.at(-1)?.status).toBe("failed");
    const stops = frames(run.wire).filter(f => f.body.type === "pq-stop");
    expect(stops).toHaveLength(1);
    expect(stops[0].direction).toBe("r->s");
    // The notice carries nothing readable on the wire.
    expect(stops[0].body.envelope.schema).toMatch(/^WLS_PQ_ENVELOPE\//);
    expect(JSON.stringify(stops[0].body)).not.toContain(P2P_STOP_REASON_CC_DOWNGRADE);
  });

  it("sends no stop notice when the failure is not a downgrade", async () => {
    const run = await runTransfer({ version: 2, seed: 121, sender: undefined, receiver: "agreed" });
    expect(run.result.error).toMatch(/frame outside them/);
    expect(frames(run.wire).some(f => f.body.type === "pq-stop")).toBe(false);
    await vi.waitFor(() => expect(run.senderFailed).toHaveBeenCalled());
    expect(String(run.senderFailed.mock.calls[0][0])).not.toMatch(/downgrade/);
  });

  it("reports a tampered stop notice as a verification failure, never as a downgrade", async () => {
    let tampered = false;
    const run = await runTransfer({
      version: 2, seed: 131, sender: "peer-unsupported", receiver: "agreed",
      intercept: (direction, data) => {
        const body = JSON.parse(data);
        if (direction !== "r->s" || body.type !== "pq-stop") return data;
        const sig: string = body.envelope.signature;
        const i = Math.floor(sig.length / 2);
        body.envelope.signature = sig.slice(0, i) + (sig[i] === "a" ? "b" : "a") + sig.slice(i + 1);
        tampered = true;
        return JSON.stringify(body);
      },
    });
    expect(run.result.error).toMatch(/downgrade detected/);
    await vi.waitFor(() => expect(run.senderFailed).toHaveBeenCalled());
    expect(tampered).toBe(true);
    const message = String(run.senderFailed.mock.calls[0][0]);
    expect(message).not.toBe(P2P_CC_PEER_STOPPED_MESSAGE);
    expect(message).not.toMatch(/downgrade/);
    expect(run.senderStates.at(-1)?.status).toBe("failed");
  });

  it("rejects a genuine stop notice replayed into another transfer", async () => {
    let captured: string | null = null;
    await runTransfer({
      version: 1, seed: 141, sender: "peer-unsupported", receiver: "agreed",
      intercept: (direction, data) => {
        if (direction === "r->s" && JSON.parse(data).type === "pq-stop") captured = data;
        return data;
      },
    });
    expect(captured).not.toBeNull();
    // Same devices, new transfer that would otherwise succeed: the old notice is injected.
    let injected = false;
    const run = await runTransfer({
      version: 1, seed: 141, sender: "agreed", receiver: "agreed", receiptWindow: 2,
      intercept: (direction, data) => {
        if (!injected && direction === "r->s" && JSON.parse(data).type === "pq-cc-ack") {
          injected = true;
          return captured;
        }
        return data;
      },
    });
    await vi.waitFor(() => expect(run.senderFailed).toHaveBeenCalled());
    expect(injected).toBe(true);
    const message = String(run.senderFailed.mock.calls[0][0]);
    expect(message).toMatch(/sessionId does not match this transfer/);
    expect(message).not.toMatch(/downgrade/);
  });

  it("rejects a stop notice when content channels are not in play", async () => {
    let captured: string | null = null;
    await runTransfer({
      version: 2, seed: 151, sender: "peer-unsupported", receiver: "agreed",
      intercept: (direction, data) => {
        if (direction === "r->s" && JSON.parse(data).type === "pq-stop") captured = data;
        return data;
      },
    });
    expect(captured).not.toBeNull();
    let injected = false;
    const run = await runTransfer({
      version: 2, seed: 151, receiptWindow: 2,
      intercept: (direction, data) => {
        if (!injected && direction === "r->s" && JSON.parse(data).type === "pq-ack") {
          injected = true;
          return captured;
        }
        return data;
      },
    });
    await vi.waitFor(() => expect(run.senderFailed).toHaveBeenCalled());
    expect(injected).toBe(true);
    expect(String(run.senderFailed.mock.calls[0][0])).toMatch(/Unexpected post-quantum stop notice/);
  });

  it("runs a standalone note on the notes and control channels only", async () => {
    const keys = await keyPair(2, 81);
    const { senderDc, receiverDc, wire } = createPairedChannels();
    const info = { name: P2P_NOTE_LABEL, size: 0, type: P2P_NOTE_MIME };
    const received: string[] = [];
    const senderStates: P2PPqSessionState[] = [];
    let receiverConn!: P2PFileConnection;
    const done = new Promise<void>(resolve => {
      receiverConn = new P2PFileConnection({
        id: "cc-test", info, noteOnly: true, pq: keys.receiver as never, contentChannels: "agreed",
        signal: vi.fn(), progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
        onMessage: text => received.push(text), noteReceived: () => resolve(),
        createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
      });
    });
    const senderConn = new P2PFileConnection({
      id: "cc-test", info, noteOnly: true, pq: keys.sender as never, contentChannels: "agreed",
      pqState: state => senderStates.push(state),
      signal: sig => { void receiverConn.signal(sig); },
      progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
    });
    active.push(senderConn, receiverConn);
    const receipt = senderConn.sendEncryptedMessage("Standalone sealed note");
    await senderConn.start();
    await done;
    await expect(receipt).resolves.toMatchObject({ ok: true });
    expect(received).toEqual(["Standalone sealed note"]);
    expect(senderStates.at(-1)).toMatchObject({ contentChannels: "separate", contentChannelList: ["notes", "control"] });
    const parsed = frames(wire);
    expect(parsed.map(f => f.body.type)).toEqual(["pq-msg", "pq-cc-ack"]);
    expect(parsed[1].body.final).toBe(true);
  });

  it("transfers with separate sealed channels when relay servers are configured", async () => {
    const relay = parseRelayMessage({
      iceServers: [{ urls: ["turn:turn.example.test:3478?transport=udp"], username: "u", credential: "c" }],
      expiresAt: Date.now() + 3_600_000,
    });
    expect(relay).not.toBeNull();
    const run = await runTransfer({
      version: 2, seed: 91, sender: "agreed", receiver: "agreed", relayIceServers: relay!.iceServers, midNote: "via relay",
    });
    expect(run.result.error).toBeUndefined();
    expect(new Uint8Array(await run.result.blob!.arrayBuffer())).toEqual(run.payload);
    expect(run.receiverNotes).toEqual(["via relay"]);
    expect(run.receiverStates.at(-1)).toMatchObject({ contentChannels: "separate" });
  });

  it("never changes the envelope contentType of an unnegotiated transfer", async () => {
    const run = await runTransfer({ version: 2, seed: 101, size: 10 });
    expect(run.result.error).toBeUndefined();
    expect(run.senderStates.at(-1)?.contentChannels).toBeUndefined();
    expect(P2P_CC_CONTENT_TYPE).toMatch(/v=1$/);
  });
});

// ---------------------------------------------------------------------------
// Channel status in every emitted session state, not only the first
// ---------------------------------------------------------------------------

/**
 * "verified", "failed" and "interrupted" are emitted from different code paths
 * than the initial "handshaking" state. Each one must carry the same channel
 * fields, so the transfer card never stops showing separate channels part-way
 * through, or claims them for an older peer.
 */
function expectChannelFieldsInEvery(states: P2PPqSessionState[], mode: P2PContentChannelMode | undefined, noteOnly = false) {
  expect(states.length).toBeGreaterThan(0);
  for (const state of states) {
    if (mode === "agreed") {
      expect(state.contentChannels, state.status).toBe("separate");
      expect(state.contentChannelList, state.status).toEqual(noteOnly ? ["notes", "control"] : ["file", "notes", "control"]);
    } else if (mode === "peer-unsupported") {
      expect(state.contentChannels, state.status).toBe("not-used");
      expect(state, state.status).not.toHaveProperty("contentChannelList");
    } else {
      expect(state, state.status).not.toHaveProperty("contentChannels");
      expect(state, state.status).not.toHaveProperty("contentChannelList");
    }
  }
}

const tamperSignature = (body: { envelope: { signature: string } }) => {
  const sig = body.envelope.signature;
  const i = Math.floor(sig.length / 2);
  body.envelope.signature = sig.slice(0, i) + (sig[i] === "a" ? "b" : "a") + sig.slice(i + 1);
};

describe("Content channels: status in every session state", () => {
  // "peer-unsupported" is what an updated device records when the other device
  // is on the older format (which records no channel mode at all).
  type Pair = readonly [P2PContentChannelMode | undefined, P2PContentChannelMode | undefined];
  const pairs: ReadonlyArray<readonly [string, Pair]> = [
    ["both agreed", ["agreed", "agreed"]],
    ["updated sender, older receiver", ["peer-unsupported", undefined]],
    ["older sender, updated receiver", [undefined, "peer-unsupported"]],
    ["neither negotiated", [undefined, undefined]],
  ];

  it.each(pairs.flatMap(([name, pair]) => ([1, 2] as const).map(version => [version, name, pair] as const)))(
    "v%i (%s): keeps each device's channel status from handshake through verified",
    async (version, _name, [sender, receiver]) => {
      const run = await runTransfer({
        version, seed: 161 + version, sender, receiver, receiptWindow: 2, midNote: "status note", reply: "status reply",
      });
      expect(run.result.error).toBeUndefined();
      await vi.waitFor(() => expect(run.senderIntegrity).toHaveBeenCalled());
      await run.midNote();
      await run.reply();
      for (const [states, mode] of [[run.senderStates, sender], [run.receiverStates, receiver]] as const) {
        expect(states[0].status).toBe("handshaking");
        expect(states.at(-1)?.status).toBe("verified");
        expect(states.filter(s => s.status === "verified").length).toBeGreaterThan(1);
        expectChannelFieldsInEvery(states, mode);
      }
    },
  );

  it.each(pairs)(
    "keeps each device's channel status in the failed state after a tampered piece (%s)",
    async (_name, [sender, receiver]) => {
      let tampered = false;
      const run = await runTransfer({
        version: 2, seed: 171, sender, receiver, receiptWindow: 2,
        intercept: (direction, data) => {
          const body = JSON.parse(data);
          if (tampered || direction !== "s->r" || body.type !== "pq-chunk" || body.index !== 2) return data;
          tamperSignature(body);
          tampered = true;
          return JSON.stringify(body);
        },
      });
      expect(tampered).toBe(true);
      expect(run.result.blob).toBeUndefined();
      expect(run.result.error).toBeDefined();
      // Earlier pieces verified first, so both later code paths are exercised.
      expect(run.receiverStates.some(s => s.status === "verified")).toBe(true);
      expect(run.receiverStates.at(-1)?.status).toBe("failed");
      expectChannelFieldsInEvery(run.receiverStates, receiver);
      expectChannelFieldsInEvery(run.senderStates, sender);
    },
  );

  it.each(pairs)(
    "keeps each device's channel status in the interrupted state when the connection drops mid-transfer (%s)",
    async (_name, [sender, receiver]) => {
      let dropped = false;
      const run = await runTransfer({
        version: 1, seed: 181, sender, receiver, receiptWindow: 2,
        intercept: (direction, data) => {
          const body = JSON.parse(data);
          if (!dropped && direction === "s->r" && body.type === "pq-chunk" && body.index === 2) {
            dropped = true;
            // Simulate the receiver's link failing after the session was verified.
            const receiver = active.at(-1) as unknown as { pc: RTCPeerConnection & { connectionState: string } };
            receiver.pc.connectionState = "failed";
            queueMicrotask(() => receiver.pc.onconnectionstatechange?.(new Event("connectionstatechange")));
            return null;
          }
          return data;
        },
      });
      expect(dropped).toBe(true);
      expect(run.result.error).toMatch(/Couldn't connect the two devices/);
      expect(run.receiverStates.some(s => s.status === "verified")).toBe(true);
      expect(run.receiverStates.at(-1)?.status).toBe("interrupted");
      expectChannelFieldsInEvery(run.receiverStates, receiver);
      expectChannelFieldsInEvery(run.senderStates, sender);
    },
  );

  it("keeps the note-only channel list in every state of a standalone note", async () => {
    const keys = await keyPair(1, 191);
    const { senderDc, receiverDc } = createPairedChannels();
    const info = { name: P2P_NOTE_LABEL, size: 0, type: P2P_NOTE_MIME };
    const senderStates: P2PPqSessionState[] = [];
    const receiverStates: P2PPqSessionState[] = [];
    let receiverConn!: P2PFileConnection;
    const done = new Promise<void>(resolve => {
      receiverConn = new P2PFileConnection({
        id: "cc-test", info, noteOnly: true, pq: keys.receiver as never, contentChannels: "agreed",
        pqState: state => receiverStates.push(state),
        signal: vi.fn(), progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
        onMessage: vi.fn(), noteReceived: () => resolve(),
        createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
      });
    });
    const senderConn = new P2PFileConnection({
      id: "cc-test", info, noteOnly: true, pq: keys.sender as never, contentChannels: "agreed",
      pqState: state => senderStates.push(state),
      signal: sig => { void receiverConn.signal(sig); },
      progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
    });
    active.push(senderConn, receiverConn);
    const receipt = senderConn.sendEncryptedMessage("note status");
    await senderConn.start();
    await done;
    await expect(receipt).resolves.toMatchObject({ ok: true });
    for (const states of [senderStates, receiverStates]) {
      expect(states.at(-1)?.status).toBe("verified");
      expectChannelFieldsInEvery(states, "agreed", true);
    }
  });
});

// ---------------------------------------------------------------------------
// Signaling: advertisement relay beside short-lived relay credentials
// ---------------------------------------------------------------------------

describe("Content channels: signaling advertisement", () => {
  let server: Server | undefined;
  let sessions: SessionSockets | undefined;
  let channel: ReturnType<typeof registerP2PFileChannel> | undefined;
  const clients: WebSocket[] = [];
  const records = new Map<string, { id: string; userId: string; expiresAt: Date }>();
  const inbox = new Map<WebSocket, any[]>();
  const addr = (id: string) => `wnsp://Ψ(12,3,H)/${id}`;

  async function until(test: () => boolean) {
    const end = Date.now() + 2500;
    while (!test()) {
      if (Date.now() > end) throw new Error("Signaling fixture timed out");
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }

  afterEach(async () => {
    sessions?.dispose();
    channel?.close();
    for (const ws of clients.splice(0)) ws.terminate();
    if (server) {
      server.closeAllConnections();
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    records.clear();
    inbox.clear();
  });

  it("relays content-channel support on offer and accept only beside post-quantum keys, with relay credentials", async () => {
    server = createServer();
    sessions = new SessionSockets(async ids => [...records.values()].filter(r => ids.includes(r.id)));
    channel = registerP2PFileChannel(server, sessions, {
      session: async token => records.get(token),
      settings: async id => ({ address: addr(id), muted: false }),
      resolve: async address => {
        const id = [...records.keys()].find(k => addr(k) === address);
        if (!id) throw new Error("not found");
        return { userId: id, address };
      },
      relay: async id => ({ iceServers: [{ urls: ["turn:turn.example.test:3478"], username: id, credential: "pw" }], expiresAt: Date.now() + 3_600_000 }),
    });
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const openPeer = async (id: string) => {
      records.set(id, { id, userId: id, expiresAt: new Date(Date.now() + 60_000) });
      const ws = new WebSocket(origin.replace("http", "ws") + "/ws/p2p-files", { headers: { Origin: origin, Cookie: `auth_token=${id}` } });
      clients.push(ws);
      inbox.set(ws, []);
      ws.on("message", raw => inbox.get(ws)!.push(JSON.parse(raw.toString())));
      await until(() => inbox.get(ws)!.some(m => m.type === "ready"));
      return ws;
    };
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(111) });
    const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(112) });
    const bobV2 = await attachXWingToIdentity(bobV1);
    const aliceV2 = await attachXWingToIdentity(aliceV1);
    const bobPrekeyV2 = await generatePqV2SessionPrekey(bobV2);
    const a = await openPeer("alice");
    const b = await openPeer("bob");
    await until(() => inbox.get(a)!.some(m => m.type === "relay") && inbox.get(b)!.some(m => m.type === "relay"));

    // Without post-quantum keys the advertisement is dropped.
    a.send(JSON.stringify({ type: "offer", requestId: randomUUID(), recipient: addr("bob"),
      file: { name: "plain.bin", size: 4, type: "" }, contentChannels: 1 }));
    await until(() => inbox.get(b)!.some(m => m.type === "offer"));
    expect(inbox.get(b)!.find(m => m.type === "offer").contentChannels).toBeUndefined();

    // An unknown version is refused.
    a.send(JSON.stringify({ type: "offer", requestId: randomUUID(), recipient: addr("bob"),
      file: { name: "bad.bin", size: 4, type: "" }, pqBundle: toPqPublicBundle(aliceV1), contentChannels: 2 }));
    await until(() => inbox.get(a)!.some(m => m.type === "error"));

    a.send(JSON.stringify({ type: "offer", requestId: randomUUID(), recipient: addr("bob"),
      file: { name: "new.bin", size: 4, type: "" }, pqBundle: toPqPublicBundle(aliceV1), pqBundleV2: toPqV2PublicBundle(aliceV2), contentChannels: 1 }));
    await until(() => inbox.get(b)!.filter(m => m.type === "offer").length >= 2);
    const offer = inbox.get(b)!.filter(m => m.type === "offer")[1];
    expect(offer.contentChannels).toBe(1);

    b.send(JSON.stringify({ type: "accept", id: offer.id, pqBundleV2: toPqV2PublicBundle(bobV2), pqPrekeyV2: bobPrekeyV2.publicPrekey, contentChannels: 1 }));
    await until(() => inbox.get(a)!.some(m => m.type === "accept"));
    expect(inbox.get(a)!.find(m => m.type === "accept").contentChannels).toBe(1);
  });
});
