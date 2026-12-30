import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { P2PFileConnection } from "../../nexusos/src/lib/p2p-file-transfer";
import { P2P_CHUNK_BYTES, P2P_NOTE_LABEL, P2P_NOTE_MIME } from "@shared/p2p-files";
import { IncrementalFileMerkle, P2P_INTEGRITY_ATTRIBUTE } from "@shared/p2p-integrity";
import {
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_RECEIPT_SCHEMA,
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  toPqPublicBundle,
} from "@shared/wls-pq-envelope";
import {
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_RECEIPT_V2_SCHEMA,
  attachXWingToIdentity,
  generatePqV2SessionPrekey,
  toPqV2PublicBundle,
} from "@shared/wls-pq-envelope-v2";
import type { P2PPqSessionState } from "@shared/p2p-pq-framing";
import { SessionSockets } from "./session-sockets";
import { registerP2PFileChannel } from "./p2p-file-channel";

type WireIntercept = (direction: "s->r" | "r->s", data: string | Uint8Array | ArrayBuffer) => string | Uint8Array | ArrayBuffer | null;

function createPairedChannels(intercept?: WireIntercept) {
  const wire: Array<{ direction: "s->r" | "r->s"; data: string | Uint8Array | ArrayBuffer }> = [];
  const makeChannel = (direction: "s->r" | "r->s") => ({
    label: "pq-test",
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
    send(data: string | Uint8Array | ArrayBuffer) {
      wire.push({ direction, data });
      const delivered = intercept ? intercept(direction, data) : data;
      if (delivered === null) return;
      const other = this.peer;
      queueMicrotask(() => {
        if (other && other.readyState === "open") {
          other.onmessage?.({ data: delivered });
        }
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
    createDataChannel(label: string) {
      dc.label = label;
      return dc as unknown as RTCDataChannel;
    },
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
          dc.label = "pq-test";
          this.ondatachannel?.({ channel: dc });
          queueMicrotask(() => {
            dc.peer?.onopen?.();
            dc.onopen?.();
          });
        });
      }
    },
    async addIceCandidate() {},
    close() {
      dc.close();
    },
  };
  return pc as unknown as RTCPeerConnection;
}

function localIntegrityFactory() {
  return async (size: number, merkle: boolean) => {
    const hash = createHash("sha256");
    const tree = merkle ? new IncrementalFileMerkle(size) : null;
    return {
      async write(bytes: ArrayBuffer) {
        const view = new Uint8Array(bytes);
        hash.update(view);
        tree?.update(view);
        return view;
      },
      async finish() {
        return { digest: hash.digest("hex"), merkle: tree ? tree.finish() : null };
      },
      close() {
        tree?.clear();
      },
    };
  };
}

const activeConnections: P2PFileConnection[] = [];
afterEach(() => {
  for (const conn of activeConnections.splice(0)) conn.close();
  vi.restoreAllMocks();
});

describe("P2P Post-Quantum E2E Encryption (WLS_PQ_ENVELOPE/1)", () => {
  it("transfers multi-chunk binary files with ML-KEM-768 handshake, H/+k & V/+k framing, signed -k receipts, and SHA-256 + Merkle verification", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(71) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(72) });
    const bobPrekey = await generatePqSessionPrekey(bob);

    const secretMarker = "TOP-SECRET-AUCKLAND-WAVE-PAYLOAD-987654321";
    const markerBytes = new TextEncoder().encode(secretMarker);
    // 5 chunks (4 * 16 KiB + 512 bytes) with receiptWindow: 2 exercises 2 intermediate -k rotations + 1 final -k receipt
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 4 + 512);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 17) & 0xff;
    payload.set(markerBytes, 100);
    const file = new File([payload], "secret-recording.bin", { type: "application/octet-stream" });

    const { senderDc, receiverDc, wire } = createPairedChannels();
    const senderPqStates: P2PPqSessionState[] = [];
    const receiverPqStates: P2PPqSessionState[] = [];
    const senderIntegrity = vi.fn();
    const senderFailed = vi.fn();
    const receiverFailed = vi.fn();

    let resolveReceived!: (result: { blob: Blob; merkleRoot?: string }) => void;
    const receivedPromise = new Promise<{ blob: Blob; merkleRoot?: string }>(resolve => {
      resolveReceived = resolve;
    });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "pq-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      pq: {
        localIdentity: alice,
        peerBundle: toPqPublicBundle(bob),
        peerPrekey: bobPrekey.publicPrekey,
        receiptWindow: 2,
      },
      pqState: state => senderPqStates.push(state),
      signal: sig => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      integrity: senderIntegrity,
      received: vi.fn(),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });

    receiverConn = new P2PFileConnection({
      id: "pq-test",
      info: { name: file.name, size: file.size, type: file.type },
      pq: {
        localIdentity: bob,
        localPrekey: bobPrekey,
        peerBundle: toPqPublicBundle(alice),
        receiptWindow: 2,
      },
      pqState: state => receiverPqStates.push(state),
      signal: sig => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: (blob, receipt) => resolveReceived({ blob, merkleRoot: receipt?.root }),
      failed: receiverFailed,
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    const { blob, merkleRoot } = await receivedPromise;
    await vi.waitFor(() => expect(senderIntegrity).toHaveBeenCalledWith("SHA-256 + Merkle"));

    expect(senderFailed).not.toHaveBeenCalled();
    expect(receiverFailed).not.toHaveBeenCalled();
    expect(merkleRoot).toMatch(/^[a-f0-9]{64}$/);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload);

    // Single-use prekey secret must be consumed and wiped in place
    expect(bobPrekey.consumed).toBe(true);
    expect(bobPrekey.kemSecretKeyBytes.every(b => b === 0)).toBe(true);

    // Verify wire frames: zero raw binary chunks, zero plaintext leakage, proper H/+k, V/+k, and V/-k coordinates
    expect(wire.every(frame => typeof frame.data === "string")).toBe(true);
    const parsedWire = wire.map(frame => ({ direction: frame.direction, body: JSON.parse(frame.data as string) }));
    const serializedWire = JSON.stringify(parsedWire);
    expect(serializedWire).not.toContain(secretMarker);

    const chunkFrames = parsedWire.filter(f => f.body.type === "pq-chunk");
    const endFrames = parsedWire.filter(f => f.body.type === "pq-end");
    const ackFrames = parsedWire.filter(f => f.body.type === "pq-ack");

    expect(chunkFrames).toHaveLength(5);
    expect(endFrames).toHaveLength(1);
    expect(ackFrames).toHaveLength(3); // after chunk 1, after chunk 3, and final after pq-end
    expect(ackFrames.at(-1)!.body.final).toBe(true);

    for (const f of [...chunkFrames, ...endFrames]) {
      expect(f.body.envelope.schema).toBe(WLS_PQ_ENVELOPE_SCHEMA);
      expect(f.body.envelope.hLane.coord.pol).toBe("H");
      expect(f.body.envelope.hLane.coord.dir).toBe("+k");
      expect(f.body.envelope.vLane.coord.pol).toBe("V");
      expect(f.body.envelope.vLane.coord.dir).toBe("+k");
    }
    for (const ack of ackFrames) {
      expect(ack.body.receipt.schema).toBe(WLS_PQ_RECEIPT_SCHEMA);
      expect(ack.body.receipt.coordinate.pol).toBe("V");
      expect(ack.body.receipt.coordinate.dir).toBe("-k");
      // Updated receivers confirm the epoch transcript (spec §7.6) in every ratchet receipt.
      expect(ack.body.receipt.transcriptConfirmation).toMatch(/^[a-f0-9]{64}$/);
    }

    // Epochs rotated on both sender and receiver across the 3 signed -k receipts
    expect(senderPqStates.at(-1)).toMatchObject({ status: "verified", epoch: 3, ackedReceipts: 3 });
    expect(senderPqStates.every(state => state.unconfirmedReceipts === undefined)).toBe(true);
    expect(receiverPqStates.at(-1)).toMatchObject({ status: "verified", epoch: 3, ackedReceipts: 3 });
  });

  it("supports empty 0-byte files and encrypted P2P messages on H/+k with signed -k receipts", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(73) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(74) });
    const bobPrekey = await generatePqSessionPrekey(bob);

    const { senderDc, receiverDc, wire } = createPairedChannels();
    const receivedMessages: string[] = [];
    const emptyFile = new File([], "empty.txt", { type: "text/plain" });

    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>(resolve => { resolveReceived = resolve; });

    const senderConn = new P2PFileConnection({
      id: "pq-test",
      file: emptyFile,
      info: { name: emptyFile.name, size: 0, type: "text/plain" },
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
      signal: vi.fn(),
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    const receiverConn = new P2PFileConnection({
      id: "pq-test",
      info: { name: emptyFile.name, size: 0, type: "text/plain" },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice) },
      signal: vi.fn(),
      progress: vi.fn(),
      received: blob => resolveReceived(blob),
      onMessage: text => receivedMessages.push(text),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });
    activeConnections.push(senderConn, receiverConn);

    // Attach channels directly and send an encrypted P2P message before completing the 0-byte transfer
    (senderConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(senderDc);
    (receiverConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(receiverDc);

    const msgReceipt = await senderConn.sendEncryptedMessage("Kia ora over post-quantum H/+k");
    expect(msgReceipt.ok).toBe(true);
    expect(msgReceipt.coordinate.dir).toBe("-k");
    expect(msgReceipt.coordinate.pol).toBe("V");
    expect(receivedMessages).toEqual(["Kia ora over post-quantum H/+k"]);
    expect(JSON.stringify(wire)).not.toContain("Kia ora");

    // Now trigger the 0-byte file completion over the same rotated PQ session
    await (senderConn as unknown as { sendFile(): Promise<void> }).sendFile();
    const blob = await receivedPromise;
    expect(blob.size).toBe(0);
  });

  it("drains notes submitted after chunk transmission and during delayed hashing, then atomically rejects notes once pq-end finalization begins", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(51) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(52) });
    const bobPrekey = await generatePqSessionPrekey(bob);
    const { senderDc, receiverDc, wire } = createPairedChannels();

    // Intercept receiver->sender final pq-ack so we can deterministically test the finalization window
    let releaseFinalAck!: () => void;
    let finalAckHeldResolve!: () => void;
    const finalAckHeld = new Promise<void>(resolve => { finalAckHeldResolve = resolve; });
    const originalReceiverSend = receiverDc.send.bind(receiverDc);
    receiverDc.send = (data: string | ArrayBuffer | ArrayBufferView) => {
      if (typeof data === "string") {
        const parsed = JSON.parse(data);
        if (parsed.type === "pq-ack" && parsed.final === true) {
          finalAckHeldResolve();
          void new Promise<void>(resolve => { releaseFinalAck = resolve; }).then(() => {
            originalReceiverSend(data);
          });
          return;
        }
      }
      originalReceiverSend(data);
    };

    // Delay hashing.finish() so we can submit a note while integrity finalization is pending
    const baseIntegrity = localIntegrityFactory();
    let releaseHashFinish!: () => void;
    let hashFinishEnteredResolve!: () => void;
    const hashFinishEntered = new Promise<void>(resolve => { hashFinishEnteredResolve = resolve; });
    const delayedIntegrity: typeof baseIntegrity = async (size, merkle, opts) => {
      const inner = await baseIntegrity(size, merkle, opts);
      return {
        ...inner,
        finish: async () => {
          hashFinishEnteredResolve();
          await new Promise<void>(resolve => { releaseHashFinish = resolve; });
          return inner.finish();
        },
      };
    };

    const payload = new Uint8Array(40 * 1024);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 19 + 3) & 0xff;
    const file = new File([payload], "notes-alongside.bin", { type: "application/octet-stream" });

    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>(resolve => { resolveReceived = resolve; });
    const receivedNotes: Array<{ text: string; receiptId?: string }> = [];
    const pqCompleted = vi.fn();
    const notesFinalizing = vi.fn();
    let midChunkNotePromise: Promise<Awaited<ReturnType<P2PFileConnection["sendEncryptedMessage"]>>> | null = null;

    const senderConn = new P2PFileConnection({
      id: "pq-note-stream",
      info: { name: file.name, size: file.size, type: file.type },
      file,
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey, receiptWindow: 2 },
      signal: vi.fn(),
      progress: pct => {
        // Trigger a live note strictly AFTER chunk 0 has already been transmitted on the wire
        if (pct > 0 && !midChunkNotePromise) {
          midChunkNotePromise = senderConn.sendEncryptedMessage("Mid-transfer note after chunk 0");
        }
      },
      received: vi.fn(),
      pqCompleted,
      notesFinalizing,
      failed: msg => { throw new Error(`Sender failed unexpectedly: ${msg}`); },
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: delayedIntegrity,
    });
    const receiverConn = new P2PFileConnection({
      id: "pq-note-stream",
      info: { name: file.name, size: file.size, type: file.type },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice), receiptWindow: 2 },
      signal: vi.fn(),
      progress: vi.fn(),
      received: blob => resolveReceived(blob),
      onMessage: (text, meta) => receivedNotes.push({ text, receiptId: meta.receiptId }),
      failed: msg => { throw new Error(`Receiver failed unexpectedly: ${msg}`); },
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });
    activeConnections.push(senderConn, receiverConn);

    // 1) Queue an initial note before the data channel opens
    const initialNotePromise = senderConn.sendEncryptedMessage("Initial encrypted note before open");

    (senderConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(senderDc);
    (receiverConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(receiverDc);

    const streamPromise = (senderConn as unknown as { sendFile(): Promise<void> }).sendFile();

    // 2) Wait until all chunks are sent and hashing.finish() is pending, then submit another note
    await hashFinishEntered;
    expect(midChunkNotePromise).not.toBeNull();
    expect(notesFinalizing).not.toHaveBeenCalled();
    const duringHashNotePromise = senderConn.sendEncryptedMessage("Note submitted during hashing.finish");
    releaseHashFinish();

    // 3) Wait until pq-end has been sent and the final pq-ack is held on the wire
    await finalAckHeld;
    expect(notesFinalizing).toHaveBeenCalledTimes(1);

    // Any note submitted after the atomic cutoff must reject immediately with a finalizing explanation
    await expect(
      senderConn.sendEncryptedMessage("Too-late note during final ack"),
    ).rejects.toThrow(/finalizing/i);

    // Release the final signed -k receipt so the transfer completes cleanly
    releaseFinalAck();

    const [r1, r2, r3, blob] = await Promise.all([
      initialNotePromise,
      midChunkNotePromise!,
      duringHashNotePromise,
      receivedPromise,
    ]);
    await streamPromise;

    expect(r1.ok && r1.coordinate.dir === "-k").toBe(true);
    expect(r2.ok && r2.coordinate.dir === "-k").toBe(true);
    expect(r3.ok && r3.coordinate.dir === "-k").toBe(true);
    expect(pqCompleted).toHaveBeenCalledTimes(1);
    expect(receivedNotes.map(n => n.text)).toEqual([
      "Initial encrypted note before open",
      "Mid-transfer note after chunk 0",
      "Note submitted during hashing.finish",
    ]);
    expect(receivedNotes.every(n => typeof n.receiptId === "string" && n.receiptId.length === 64)).toBe(true);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload);
    expect(JSON.stringify(wire)).not.toContain("Initial encrypted note");
    expect(JSON.stringify(wire)).not.toContain("Mid-transfer note");
    expect(JSON.stringify(wire)).not.toContain("Note submitted during hashing");
    expect(JSON.stringify(wire)).not.toContain("Too-late note");
  });

  it("supports two-way receiver encrypted replies during an active PQ file transfer with verified -k receipts and replay rejection", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(61) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(62) });
    const bobPrekey = await generatePqSessionPrekey(bob);
    const { senderDc, receiverDc, wire } = createPairedChannels();

    // Delay hashing.finish() so the receiver has an open window to send a live mid-transfer reply
    const baseIntegrity = localIntegrityFactory();
    let releaseHashFinish!: () => void;
    let hashFinishEnteredResolve!: () => void;
    const hashFinishEntered = new Promise<void>(resolve => { hashFinishEnteredResolve = resolve; });
    const delayedIntegrity: typeof baseIntegrity = async (size, merkle, opts) => {
      const inner = await baseIntegrity(size, merkle, opts);
      return {
        ...inner,
        finish: async () => {
          hashFinishEnteredResolve();
          await new Promise<void>(resolve => { releaseHashFinish = resolve; });
          return inner.finish();
        },
      };
    };

    const payload = new Uint8Array(P2P_CHUNK_BYTES * 2 + 256);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 13 + 7) & 0xff;
    const file = new File([payload], "two-way.bin", { type: "application/octet-stream" });

    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>(resolve => { resolveReceived = resolve; });
    const senderInbox: Array<{ text: string; receiptId?: string; envelopeId: string }> = [];
    const receiverInbox: Array<{ text: string; receiptId?: string; envelopeId: string }> = [];
    const pqCompleted = vi.fn();

    const senderConn = new P2PFileConnection({
      id: "pq-two-way",
      info: { name: file.name, size: file.size, type: file.type },
      file,
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey, receiptWindow: 2 },
      signal: vi.fn(),
      progress: vi.fn(),
      received: vi.fn(),
      pqCompleted,
      onMessage: (text, meta) => senderInbox.push({ text, receiptId: meta.receiptId, envelopeId: meta.envelopeId }),
      failed: msg => { throw new Error(`Sender failed unexpectedly: ${msg}`); },
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: delayedIntegrity,
    });
    const receiverConn = new P2PFileConnection({
      id: "pq-two-way",
      info: { name: file.name, size: file.size, type: file.type },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice), receiptWindow: 2 },
      signal: vi.fn(),
      progress: vi.fn(),
      received: blob => resolveReceived(blob),
      onMessage: (text, meta) => receiverInbox.push({ text, receiptId: meta.receiptId, envelopeId: meta.envelopeId }),
      failed: msg => { throw new Error(`Receiver failed unexpectedly: ${msg}`); },
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });
    activeConnections.push(senderConn, receiverConn);

    // Queue a sender note and a receiver reply before the channels open
    const senderNotePromise = senderConn.sendEncryptedMessage("Sender note: please confirm receipt");
    const earlyReplyPromise = receiverConn.sendEncryptedMessage("Receiver early reply before chunk 0");

    (senderConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(senderDc);
    (receiverConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(receiverDc);

    const streamPromise = (senderConn as unknown as { sendFile(): Promise<void> }).sendFile();

    // Wait for chunks to stream and hashing.finish() to pause, then send a live receiver reply
    await hashFinishEntered;
    const liveReplyReceipt = await receiverConn.sendEncryptedMessage("Receiver live reply mid-transfer");
    expect(liveReplyReceipt.ok).toBe(true);
    expect(liveReplyReceipt.coordinate).toMatchObject({ pol: "V", dir: "-k" });

    // Release hashing so pq-end completes the transfer
    releaseHashFinish();

    const [senderNoteReceipt, earlyReplyReceipt, blob] = await Promise.all([
      senderNotePromise,
      earlyReplyPromise,
      receivedPromise,
    ]);
    await streamPromise;

    expect(senderNoteReceipt.ok && senderNoteReceipt.coordinate.dir === "-k").toBe(true);
    expect(earlyReplyReceipt.ok && earlyReplyReceipt.coordinate.dir === "-k").toBe(true);
    expect(pqCompleted).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload);

    // Both peers received each other's decrypted notes with 64-hex signed -k receipt IDs
    expect(receiverInbox.map(n => n.text)).toEqual(["Sender note: please confirm receipt"]);
    expect(senderInbox.map(n => n.text)).toEqual([
      "Receiver early reply before chunk 0",
      "Receiver live reply mid-transfer",
    ]);
    expect([...receiverInbox, ...senderInbox].every(n => typeof n.receiptId === "string" && n.receiptId.length === 64)).toBe(true);

    // Zero plaintext leaked on the WebRTC wire
    const serializedWire = JSON.stringify(wire);
    expect(serializedWire).not.toContain("Sender note: please confirm receipt");
    expect(serializedWire).not.toContain("Receiver early reply");
    expect(serializedWire).not.toContain("Receiver live reply");

    // Replaying a captured receiver reply frame on a fresh active session must be rejected by the sender
    const capturedReplyFrame = wire.find(
      f => f.direction === "r->s" && typeof f.data === "string" && JSON.parse(f.data).type === "pq-msg",
    );
    expect(capturedReplyFrame).toBeTruthy();

    const bobPrekey2 = await generatePqSessionPrekey(bob);
    const replayPair = createPairedChannels();
    const replaySenderFailed = vi.fn();
    const replaySender = new P2PFileConnection({
      id: "pq-replay-check",
      info: { name: "empty.bin", size: 0, type: "" },
      file: new File([], "empty.bin"),
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey2.publicPrekey },
      signal: vi.fn(),
      progress: vi.fn(),
      received: vi.fn(),
      failed: replaySenderFailed,
      createPeer: () => createFakePeerConnection(replayPair.senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    const replayReceiver = new P2PFileConnection({
      id: "pq-replay-check",
      info: { name: "empty.bin", size: 0, type: "" },
      pq: { localIdentity: bob, localPrekey: bobPrekey2, peerBundle: toPqPublicBundle(alice) },
      signal: vi.fn(),
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(replayPair.receiverDc, "receiver"),
    });
    activeConnections.push(replaySender, replayReceiver);
    (replaySender as unknown as { attachChannel(dc: unknown): void }).attachChannel(replayPair.senderDc);
    (replayReceiver as unknown as { attachChannel(dc: unknown): void }).attachChannel(replayPair.receiverDc);

    // Bootstrap session with a valid sender note, then send a valid reply and replay that exact frame
    await replaySender.sendEncryptedMessage("Bootstrap session");
    await replayReceiver.sendEncryptedMessage("Once-only reply");
    const validReplyWire = replayPair.wire.find(
      f => f.direction === "r->s" && typeof f.data === "string" && JSON.parse(f.data).type === "pq-msg",
    )!;
    replayPair.senderDc.onmessage?.({ data: validReplyWire.data });
    await vi.waitFor(() => expect(replaySenderFailed).toHaveBeenCalledWith(expect.stringMatching(/Replay/i)));
  });

  it("rejects tampered H/+k chunk ciphertext, tampered V/+k coordinates, tampered -k receipts, and unencrypted frames", async () => {
    const runTamperCase = async (intercept: WireIntercept) => {
      const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(81) });
      const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(82) });
      const bobPrekey = await generatePqSessionPrekey(bob);
      const file = new File([new Uint8Array(1024).fill(9)], "tamper.bin");
      const { senderDc, receiverDc } = createPairedChannels(intercept);

      const senderErrors: string[] = [];
      const receiverErrors: string[] = [];
      const received = vi.fn();

      let senderConn!: P2PFileConnection;
      let receiverConn!: P2PFileConnection;
      senderConn = new P2PFileConnection({
        id: "pq-test",
        file,
        info: { name: file.name, size: file.size, type: "" },
        pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
        signal: sig => { void receiverConn.signal(sig); },
        progress: vi.fn(),
        received: vi.fn(),
        failed: msg => senderErrors.push(msg),
        createPeer: () => createFakePeerConnection(senderDc, "sender"),
        createIntegrity: localIntegrityFactory(),
      });
      receiverConn = new P2PFileConnection({
        id: "pq-test",
        info: { name: file.name, size: file.size, type: "" },
        pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice) },
        signal: sig => { void senderConn.signal(sig); },
        progress: vi.fn(),
        received,
        failed: msg => receiverErrors.push(msg),
        createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
      });
      activeConnections.push(senderConn, receiverConn);
      await senderConn.start();
      await vi.waitFor(() => expect(senderErrors.length + receiverErrors.length).toBeGreaterThan(0));
      return { senderErrors, receiverErrors, received };
    };

    // 1. Tamper H/+k ciphertext
    const tamperedChunk = await runTamperCase((dir, data) => {
      if (dir !== "s->r" || typeof data !== "string") return data;
      const frame = JSON.parse(data);
      if (frame.type === "pq-chunk") {
        const hex: string = frame.envelope.hLane.ciphertextHex;
        frame.envelope.hLane.ciphertextHex = (hex.startsWith("a") ? "b" : "a") + hex.slice(1);
        return JSON.stringify(frame);
      }
      return data;
    });
    expect(tamperedChunk.received).not.toHaveBeenCalled();
    expect(tamperedChunk.receiverErrors.length).toBeGreaterThan(0);

    // 2. Tamper V/+k coordinate
    const tamperedCoord = await runTamperCase((dir, data) => {
      if (dir !== "s->r" || typeof data !== "string") return data;
      const frame = JSON.parse(data);
      if (frame.type === "pq-chunk") {
        frame.envelope.vLane.coord.wdm = (frame.envelope.vLane.coord.wdm + 1) % 256;
        return JSON.stringify(frame);
      }
      return data;
    });
    expect(tamperedCoord.received).not.toHaveBeenCalled();
    expect(tamperedCoord.receiverErrors.length).toBeGreaterThan(0);

    // 3. Tamper signed -k receipt
    const tamperedAck = await runTamperCase((dir, data) => {
      if (dir !== "r->s" || typeof data !== "string") return data;
      const frame = JSON.parse(data);
      if (frame.type === "pq-ack") {
        frame.receipt.coordinate.dir = "+k";
        return JSON.stringify(frame);
      }
      return data;
    });
    expect(tamperedAck.senderErrors.length).toBeGreaterThan(0);

    // 4. Downgrade attempt: inject raw unencrypted ArrayBuffer into a PQ session
    const unencrypted = await runTamperCase((dir, data) => {
      if (dir === "s->r") return new Uint8Array(1024).buffer;
      return data;
    });
    expect(unencrypted.received).not.toHaveBeenCalled();
    expect(unencrypted.receiverErrors.join(" ")).toMatch(/Unencrypted binary frame rejected/i);
  });

  it("rejects wrong-key peers and forged prekeys before transferring data", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(91) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(92) });
    const mallory = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(93) });
    const bobPrekey = await generatePqSessionPrekey(bob);
    const malloryPrekey = await generatePqSessionPrekey(mallory);

    // Case A: Sender receives Bob's bundle paired with Mallory's prekey -> handshake fails immediately, zero chunks sent
    const { senderDc, receiverDc, wire } = createPairedChannels();
    const senderFailed = vi.fn();
    const file = new File([new Uint8Array(256).fill(4)], "forged.bin");
    const senderConn = new P2PFileConnection({
      id: "pq-test",
      file,
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: malloryPrekey.publicPrekey },
      signal: vi.fn(),
      progress: vi.fn(),
      received: vi.fn(),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    activeConnections.push(senderConn);
    (senderConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(senderDc);
    senderDc.onopen?.();
    await vi.waitFor(() => expect(senderFailed).toHaveBeenCalled());
    expect(wire).toHaveLength(0);
    receiverDc.close();

    // Case B: Receiver expects Alice's bundle, but Mallory signs and sends the chunk -> receiver rejects immediately
    const pairB = createPairedChannels();
    const receiverFailed = vi.fn();
    const receiverGotFile = vi.fn();
    const mallorySender = new P2PFileConnection({
      id: "pq-test",
      file,
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: mallory, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
      signal: sig => { void bobReceiver.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(pairB.senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    const bobReceiver = new P2PFileConnection({
      id: "pq-test",
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice) },
      signal: sig => { void mallorySender.signal(sig); },
      progress: vi.fn(),
      received: receiverGotFile,
      failed: receiverFailed,
      createPeer: () => createFakePeerConnection(pairB.receiverDc, "receiver"),
    });
    activeConnections.push(mallorySender, bobReceiver);
    await mallorySender.start();
    await vi.waitFor(() => expect(receiverFailed).toHaveBeenCalled());
    expect(receiverGotFile).not.toHaveBeenCalled();
    // Make sure SDP Merkle attribute constant stays compatible
    expect(P2P_INTEGRITY_ATTRIBUTE).toContain("merkle");
  });

  it("never lets unsigned signaling received bypass a delayed, missing, or invalid final -k receipt", async () => {
    // 1. Delayed final pq-ack: signaling `received` arrives on both peers BEFORE pq-ack is delivered
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(111) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(112) });
    const bobPrekey = await generatePqSessionPrekey(bob);
    const file = new File([new Uint8Array(512).fill(7)], "delayed-ack.bin");

    let releaseDelayedAck!: () => void;
    let delayedAckCaptured = false;
    const delayedPair = createPairedChannels((dir, data) => {
      if (dir === "r->s" && typeof data === "string") {
        const parsed = JSON.parse(data);
        if (parsed.type === "pq-ack" && parsed.final === true) {
          delayedAckCaptured = true;
          releaseDelayedAck = () => {
            if (delayedPair.senderDc.readyState === "open") {
              delayedPair.senderDc.onmessage?.({ data });
            }
          };
          return null; // Hold the final pq-ack until after signaling `received` runs
        }
      }
      return data;
    });

    const senderCompleted = vi.fn();
    const senderFailed = vi.fn();
    const receiverReceived = vi.fn();
    let s1!: P2PFileConnection;
    let r1!: P2PFileConnection;
    s1 = new P2PFileConnection({
      id: "pq-test",
      file,
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
      signal: sig => { void r1.signal(sig); },
      progress: vi.fn(),
      pqCompleted: senderCompleted,
      received: vi.fn(),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(delayedPair.senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    r1 = new P2PFileConnection({
      id: "pq-test",
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice) },
      signal: sig => { void s1.signal(sig); },
      progress: vi.fn(),
      received: receiverReceived,
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(delayedPair.receiverDc, "receiver"),
    });
    activeConnections.push(s1, r1);
    await s1.start();

    await vi.waitFor(() => expect(delayedAckCaptured && receiverReceived.mock.calls.length === 1).toBe(true));

    // Simulate WebSocket `received` arriving on BOTH sender and receiver before `pq-ack` arrives
    expect(s1.acknowledged()).toBe(false);
    expect(r1.acknowledged()).toBe(false);
    expect(senderCompleted).not.toHaveBeenCalled();
    expect(delayedPair.senderDc.readyState).toBe("open");
    expect(delayedPair.receiverDc.readyState).toBe("open");

    // Now deliver the delayed signed -k final receipt -> sender verifies and completes cleanly
    releaseDelayedAck();
    await vi.waitFor(() => expect(senderCompleted).toHaveBeenCalledTimes(1));
    expect(senderFailed).not.toHaveBeenCalled();

    // 2. Dropped/missing final pq-ack after signaling `received` -> must fail, never complete
    const bobPrekey2 = await generatePqSessionPrekey(bob);
    let droppedAck = false;
    const dropPair = createPairedChannels((dir, data) => {
      if (dir === "r->s" && typeof data === "string" && JSON.parse(data).type === "pq-ack") {
        droppedAck = true;
        return null;
      }
      return data;
    });
    const dropCompleted = vi.fn();
    const dropFailed = vi.fn();
    let s2!: P2PFileConnection;
    let r2!: P2PFileConnection;
    s2 = new P2PFileConnection({
      id: "pq-test",
      file,
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey2.publicPrekey },
      signal: sig => { void r2.signal(sig); },
      progress: vi.fn(),
      pqCompleted: dropCompleted,
      received: vi.fn(),
      failed: dropFailed,
      createPeer: () => createFakePeerConnection(dropPair.senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    r2 = new P2PFileConnection({
      id: "pq-test",
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: bob, localPrekey: bobPrekey2, peerBundle: toPqPublicBundle(alice) },
      signal: sig => { void s2.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(dropPair.receiverDc, "receiver"),
    });
    activeConnections.push(s2, r2);
    await s2.start();
    await vi.waitFor(() => expect(droppedAck).toBe(true));

    // Unsigned signaling `received` must NOT complete the sender
    expect(s2.acknowledged()).toBe(false);
    expect(dropCompleted).not.toHaveBeenCalled();
    // Peer closes channel without ever delivering a valid final receipt -> sender must fail
    dropPair.receiverDc.close();
    await vi.waitFor(() => expect(dropFailed).toHaveBeenCalledTimes(1));
    expect(dropCompleted).not.toHaveBeenCalled();

    // 3. Invalid/tampered final pq-ack after signaling `received` -> must fail, never complete
    const bobPrekey3 = await generatePqSessionPrekey(bob);
    let releaseTamperedAck!: () => void;
    let tamperedCaptured = false;
    const tamperPair = createPairedChannels((dir, data) => {
      if (dir === "r->s" && typeof data === "string") {
        const parsed = JSON.parse(data);
        if (parsed.type === "pq-ack" && parsed.final === true) {
          tamperedCaptured = true;
          parsed.receipt.ackedEnvelopeId = "0".repeat(64);
          const forged = JSON.stringify(parsed);
          releaseTamperedAck = () => {
            if (tamperPair.senderDc.readyState === "open") {
              tamperPair.senderDc.onmessage?.({ data: forged });
            }
          };
          return null;
        }
      }
      return data;
    });
    const tamperCompleted = vi.fn();
    const tamperFailed = vi.fn();
    let s3!: P2PFileConnection;
    let r3!: P2PFileConnection;
    s3 = new P2PFileConnection({
      id: "pq-test",
      file,
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey3.publicPrekey },
      signal: sig => { void r3.signal(sig); },
      progress: vi.fn(),
      pqCompleted: tamperCompleted,
      received: vi.fn(),
      failed: tamperFailed,
      createPeer: () => createFakePeerConnection(tamperPair.senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    r3 = new P2PFileConnection({
      id: "pq-test",
      info: { name: file.name, size: file.size, type: "" },
      pq: { localIdentity: bob, localPrekey: bobPrekey3, peerBundle: toPqPublicBundle(alice) },
      signal: sig => { void s3.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(tamperPair.receiverDc, "receiver"),
    });
    activeConnections.push(s3, r3);
    await s3.start();
    await vi.waitFor(() => expect(tamperedCaptured).toBe(true));

    expect(s3.acknowledged()).toBe(false);
    releaseTamperedAck();
    await vi.waitFor(() => expect(tamperFailed).toHaveBeenCalledTimes(1));
    expect(tamperCompleted).not.toHaveBeenCalled();
  });

  it("delivers a standalone encrypted P2P note without a file and confirms only after the signed -k receipt verifies", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(141) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(142) });
    const bobPrekey = await generatePqSessionPrekey(bob);

    const secretNote = "Standalone secret note: meet at hangar 4";
    const noteInfo = { name: P2P_NOTE_LABEL, size: 0, type: P2P_NOTE_MIME };

    // 1. Hold final pq-ack to verify unsigned acknowledged() cannot complete sender early
    let releaseAck!: () => void;
    let ackCaptured = false;
    const pair = createPairedChannels((dir, data) => {
      if (dir === "r->s" && typeof data === "string") {
        const parsed = JSON.parse(data);
        if (parsed.type === "pq-ack" && parsed.final === true) {
          ackCaptured = true;
          releaseAck = () => {
            if (pair.senderDc.readyState === "open") {
              pair.senderDc.onmessage?.({ data });
            }
          };
          return null;
        }
      }
      return data;
    });

    const receivedNotes: string[] = [];
    const senderCompleted = vi.fn();
    const senderFailed = vi.fn();
    const receiverNoteDone = vi.fn();
    const receiverFileDone = vi.fn();

    let sender!: P2PFileConnection;
    let receiver!: P2PFileConnection;
    sender = new P2PFileConnection({
      id: "pq-test",
      info: noteInfo,
      noteOnly: true,
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
      signal: sig => { void receiver.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      pqCompleted: senderCompleted,
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(pair.senderDc, "sender"),
    });
    receiver = new P2PFileConnection({
      id: "pq-test",
      info: noteInfo,
      noteOnly: true,
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqPublicBundle(alice) },
      signal: sig => { void sender.signal(sig); },
      progress: vi.fn(),
      received: receiverFileDone,
      noteReceived: receiverNoteDone,
      onMessage: text => { receivedNotes.push(text); },
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(pair.receiverDc, "receiver"),
    });
    activeConnections.push(sender, receiver);

    const notePromise = sender.sendEncryptedMessage(secretNote);
    await sender.start();

    await vi.waitFor(() => expect(ackCaptured).toBe(true));
    expect(receivedNotes).toEqual([secretNote]);
    expect(receiverNoteDone).toHaveBeenCalledTimes(1);
    expect(receiverFileDone).not.toHaveBeenCalled();

    // Plaintext must never appear in any wire frame
    const rawWire = pair.wire.map(w => typeof w.data === "string" ? w.data : "").join("\n");
    expect(rawWire).not.toContain(secretNote);
    expect(rawWire).not.toContain("hangar 4");

    // Unsigned signaling acknowledgement before signed -k receipt must NOT complete sender
    expect(sender.acknowledged()).toBe(false);
    expect(senderCompleted).not.toHaveBeenCalled();

    // Release the signed final -k receipt -> sender verifies and completes
    releaseAck();
    const verifiedReceipt = await notePromise;
    expect(verifiedReceipt.ok).toBe(true);
    expect(senderCompleted).toHaveBeenCalledTimes(1);
    expect(senderFailed).not.toHaveBeenCalled();

    // 2. Tampered final -k receipt on standalone note must fail and never complete
    const bobPrekey2 = await generatePqSessionPrekey(bob);
    const tamperPair = createPairedChannels((dir, data) => {
      if (dir === "r->s" && typeof data === "string") {
        const parsed = JSON.parse(data);
        if (parsed.type === "pq-ack" && parsed.final === true) {
          parsed.receipt.ackedEnvelopeId = "0".repeat(64);
          return JSON.stringify(parsed);
        }
      }
      return data;
    });
    const tamperCompleted = vi.fn();
    const tamperFailed = vi.fn();
    let s2!: P2PFileConnection;
    let r2!: P2PFileConnection;
    s2 = new P2PFileConnection({
      id: "pq-test",
      info: noteInfo,
      noteOnly: true,
      pq: { localIdentity: alice, peerBundle: toPqPublicBundle(bob), peerPrekey: bobPrekey2.publicPrekey },
      signal: sig => { void r2.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      pqCompleted: tamperCompleted,
      failed: tamperFailed,
      createPeer: () => createFakePeerConnection(tamperPair.senderDc, "sender"),
    });
    r2 = new P2PFileConnection({
      id: "pq-test",
      info: noteInfo,
      noteOnly: true,
      pq: { localIdentity: bob, localPrekey: bobPrekey2, peerBundle: toPqPublicBundle(alice) },
      signal: sig => { void s2.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(tamperPair.receiverDc, "receiver"),
    });
    activeConnections.push(s2, r2);

    const tamperNotePromise = s2.sendEncryptedMessage("Tamper check note");
    await s2.start();
    await expect(tamperNotePromise).rejects.toThrow();
    await vi.waitFor(() => expect(tamperFailed).toHaveBeenCalledTimes(1));
    expect(tamperCompleted).not.toHaveBeenCalled();
  });
});

describe("P2P envelope version 2 (WLS_PQ_ENVELOPE/2, X-Wing)", () => {
  it("transfers a multi-chunk file on X-Wing with base64url frames and confirmed -k receipts", async () => {
    const alice = await attachXWingToIdentity(await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(171) }));
    const bob = await attachXWingToIdentity(await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(172) }));
    const bobPrekey = await generatePqV2SessionPrekey(bob);
    const secretMarker = "V2-SECRET-WHANGANUI-PAYLOAD-123";
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 2 + 77);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 13 + 5) & 0xff;
    payload.set(new TextEncoder().encode(secretMarker), 40);
    const file = new File([payload], "v2.bin", { type: "application/octet-stream" });

    const { senderDc, receiverDc, wire } = createPairedChannels();
    const senderStates: P2PPqSessionState[] = [];
    const receiverStates: P2PPqSessionState[] = [];
    const senderMessages: string[] = [];
    let rejectReceived!: (error: Error) => void;
    const failed = vi.fn((message: string) => rejectReceived(new Error(message)));
    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>((resolve, reject) => { resolveReceived = resolve; rejectReceived = reject; });
    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;
    senderConn = new P2PFileConnection({
      id: "pq-test", file, info: { name: file.name, size: file.size, type: file.type },
      pq: { localIdentity: alice, peerBundle: toPqV2PublicBundle(bob), peerPrekey: bobPrekey.publicPrekey, receiptWindow: 2 },
      pqState: state => senderStates.push(state),
      onMessage: text => senderMessages.push(text),
      signal: sig => { void receiverConn.signal(sig); },
      progress: vi.fn(), received: vi.fn(), failed,
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    receiverConn = new P2PFileConnection({
      id: "pq-test", info: { name: file.name, size: file.size, type: file.type },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqV2PublicBundle(alice), receiptWindow: 2 },
      pqState: state => receiverStates.push(state),
      signal: sig => { void senderConn.signal(sig); },
      progress: vi.fn(), received: blob => resolveReceived(blob), failed,
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });
    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();
    const blob = await receivedPromise;
    expect(failed).not.toHaveBeenCalled();
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(payload);
    expect(bobPrekey.consumed).toBe(true);

    const parsed = wire.map(frame => JSON.parse(frame.data as string));
    expect(JSON.stringify(parsed)).not.toContain(secretMarker);
    const envelopes = parsed.filter(f => f.type === "pq-chunk" || f.type === "pq-end");
    const acks = parsed.filter(f => f.type === "pq-ack");
    expect(envelopes.length).toBe(4);
    for (const f of envelopes) {
      expect(f.envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
      // base64url only: no hex-only encoding of binary fields
      expect(f.envelope.hLane.ciphertext).toMatch(/^[A-Za-z0-9_-]+$/);
    }
    for (const ack of acks) {
      expect(ack.receipt.schema).toBe(WLS_PQ_RECEIPT_V2_SCHEMA);
      expect(ack.receipt.coordinate.dir).toBe("-k");
      expect(typeof ack.receipt.transcriptConfirmation).toBe("string");
    }
    expect(senderStates.at(-1)).toMatchObject({ version: 2, scheme: WLS_PQ_ENVELOPE_V2_SCHEMA, status: "verified" });
    expect(receiverStates.at(-1)).toMatchObject({ version: 2, status: "verified" });
    expect(senderMessages).toEqual([]);
  });

  it("delivers a sender note and a receiver reply on version 2 with verified one-shot reply receipts", async () => {
    const alice = await attachXWingToIdentity(await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(175) }));
    const bob = await attachXWingToIdentity(await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(176) }));
    const bobPrekey = await generatePqV2SessionPrekey(bob);
    const { senderDc, receiverDc, wire } = createPairedChannels();
    const atReceiver: string[] = [];
    const atSender: string[] = [];
    const file = new File([new Uint8Array(10)], "v2-reply.bin");
    const senderConn = new P2PFileConnection({
      id: "pq-test", file, info: { name: file.name, size: 10, type: "" },
      pq: { localIdentity: alice, peerBundle: toPqV2PublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
      onMessage: text => atSender.push(text),
      signal: vi.fn(), progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });
    const receiverConn = new P2PFileConnection({
      id: "pq-test", info: { name: file.name, size: 10, type: "" },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqV2PublicBundle(alice) },
      onMessage: text => atReceiver.push(text),
      signal: vi.fn(), progress: vi.fn(), received: vi.fn(), failed: vi.fn(),
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });
    activeConnections.push(senderConn, receiverConn);
    (senderConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(senderDc);
    (receiverConn as unknown as { attachChannel(dc: unknown): void }).attachChannel(receiverDc);
    const sent = await senderConn.sendEncryptedMessage("Kia ora v2");
    expect(sent.coordinate.dir).toBe("-k");
    expect(atReceiver).toEqual(["Kia ora v2"]);
    const reply = await receiverConn.sendEncryptedMessage("Reply over X-Wing");
    expect(reply.ok).toBe(true);
    expect(atSender).toEqual(["Reply over X-Wing"]);
    const frames = wire.map(frame => JSON.parse(frame.data as string));
    expect(JSON.stringify(frames)).not.toContain("Reply over X-Wing");
    expect(frames.filter(f => f.type === "pq-ack").every(f => f.receipt.schema === WLS_PQ_RECEIPT_V2_SCHEMA)).toBe(true);
  });

  it("refuses to mix a version 1 local key with a version 2 peer key", async () => {
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(173) });
    const bob = await attachXWingToIdentity(await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(174) }));
    const bobPrekey = await generatePqV2SessionPrekey(bob);
    const { senderDc } = createPairedChannels();
    const failed = vi.fn();
    const conn = new P2PFileConnection({
      id: "pq-mix", noteOnly: true, info: { name: P2P_NOTE_LABEL, size: 0, type: P2P_NOTE_MIME },
      pq: { localIdentity: aliceV1, peerBundle: toPqV2PublicBundle(bob), peerPrekey: bobPrekey.publicPrekey } as never,
      signal: vi.fn(), progress: vi.fn(), received: vi.fn(), failed,
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
    });
    activeConnections.push(conn);
    (conn as unknown as { attachChannel(dc: unknown): void }).attachChannel(senderDc);
    await expect(conn.sendEncryptedMessage("mixed")).rejects.toThrow();
  });
});

describe("P2P signaling channel PQ handshake relay & privacy", () => {
  let server: Server;
  let sessions: SessionSockets;
  let channel: ReturnType<typeof registerP2PFileChannel>;
  let origin: string;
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

  async function openPeer(id: string) {
    records.set(id, { id, userId: id, expiresAt: new Date(Date.now() + 60_000) });
    const ws = new WebSocket(origin.replace("http", "ws") + "/ws/p2p-files", {
      headers: { Origin: origin, Cookie: `auth_token=${id}` },
    });
    clients.push(ws);
    inbox.set(ws, []);
    ws.on("message", raw => inbox.get(ws)!.push(JSON.parse(raw.toString())));
    await until(() => inbox.get(ws)!.some(m => m.type === "ready"));
    return ws;
  }

  afterEach(async () => {
    sessions?.dispose();
    channel?.close();
    for (const ws of clients.splice(0)) ws.terminate();
    if (server) {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    records.clear();
    inbox.clear();
  });

  it("relays ML-KEM-768 public bundles and signed prekeys on offer/accept, rejects leaked secrets, and logs zero key material", async () => {
    const muted = new Map<string, boolean>();
    server = createServer();
    sessions = new SessionSockets(async ids => [...records.values()].filter(r => ids.includes(r.id)));
    channel = registerP2PFileChannel(server, sessions, {
      session: async token => records.get(token),
      settings: async id => ({ address: addr(id), muted: muted.get(id) ?? false }),
      resolve: async address => {
        const id = [...records.keys()].find(k => addr(k) === address);
        if (!id) throw new Error("not found");
        return { userId: id, address };
      },
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;

    const aliceId = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(101) });
    const bobId = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(102) });
    const bobPrekey = await generatePqSessionPrekey(bobId);

    const a = await openPeer("alice");
    const b = await openPeer("bob");

    // Attempt to send an offer containing secretKey -> rejected by strict schema
    a.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: addr("bob"),
      file: { name: "bad.bin", size: 10, type: "" },
      pqBundle: aliceId, // contains secretKey + kemSecretKey!
    }));
    await until(() => inbox.get(a)!.some(m => m.type === "error"));
    expect(inbox.get(b)!.filter(m => m.type === "offer")).toHaveLength(0);

    // Valid offer with public bundle only
    a.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: addr("bob"),
      file: { name: "good.bin", size: 10, type: "application/octet-stream" },
      pqBundle: toPqPublicBundle(aliceId),
    }));
    await until(() => inbox.get(b)!.some(m => m.type === "offer"));
    const offerMsg = inbox.get(b)!.find(m => m.type === "offer");
    expect(offerMsg.pqBundle).toEqual(toPqPublicBundle(aliceId));

    // Accept omitting both pqBundle and pqPrekey on a PQ offer -> rejected (no downgrade)
    b.send(JSON.stringify({
      type: "accept",
      id: offerMsg.id,
    }));
    await until(() => inbox.get(b)!.some(m => m.type === "error"));
    expect(inbox.get(a)!.some(m => m.type === "accept")).toBe(false);

    // Accept with missing pqPrekey when pqBundle is present -> rejected
    b.send(JSON.stringify({
      type: "accept",
      id: offerMsg.id,
      pqBundle: toPqPublicBundle(bobId),
    }));
    await until(() => inbox.get(b)!.filter(m => m.type === "error").length >= 2);

    // Valid accept with both pqBundle and pqPrekey
    b.send(JSON.stringify({
      type: "accept",
      id: offerMsg.id,
      pqBundle: toPqPublicBundle(bobId),
      pqPrekey: bobPrekey.publicPrekey,
    }));
    await until(() => inbox.get(a)!.some(m => m.type === "accept"));
    const acceptMsg = inbox.get(a)!.find(m => m.type === "accept");
    expect(acceptMsg.pqBundle).toEqual(toPqPublicBundle(bobId));
    expect(acceptMsg.pqPrekey).toEqual(bobPrekey.publicPrekey);

    // Signaling health must never contain any PQ key material
    const healthJson = JSON.stringify(channel.signalingHealth());
    expect(healthJson).not.toContain(aliceId.address);
    expect(healthJson).not.toContain(bobId.kemKeyId);
    expect(healthJson).not.toContain(bobPrekey.publicPrekey.prekeyId);
  });
  it("relays version 2 keys beside version 1 keys and only accepts version 2 when it was offered", async () => {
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
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(181) });
    const aliceV2 = await attachXWingToIdentity(aliceV1);
    const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(182) });
    const bobV2 = await attachXWingToIdentity(bobV1);
    const bobPrekeyV2 = await generatePqV2SessionPrekey(bobV2);
    const bobPrekeyV1 = await generatePqSessionPrekey(bobV1);
    const a = await openPeer("alice");
    const b = await openPeer("bob");

    // Offer from an older sender (version 1 only)
    a.send(JSON.stringify({ type: "offer", requestId: randomUUID(), recipient: addr("bob"),
      file: { name: "old.bin", size: 4, type: "" }, pqBundle: toPqPublicBundle(aliceV1) }));
    await until(() => inbox.get(b)!.some(m => m.type === "offer"));
    const oldOffer = inbox.get(b)!.find(m => m.type === "offer");
    expect(oldOffer.pqBundleV2).toBeUndefined();
    // Version 2 acceptance of a version 1 offer is refused
    b.send(JSON.stringify({ type: "accept", id: oldOffer.id, pqBundleV2: toPqV2PublicBundle(bobV2), pqPrekeyV2: bobPrekeyV2.publicPrekey }));
    await until(() => inbox.get(b)!.some(m => m.type === "error"));
    expect(inbox.get(a)!.some(m => m.type === "accept")).toBe(false);

    // Offer from an updated sender carries both versions
    a.send(JSON.stringify({ type: "offer", requestId: randomUUID(), recipient: addr("bob"),
      file: { name: "new.bin", size: 4, type: "" }, pqBundle: toPqPublicBundle(aliceV1), pqBundleV2: toPqV2PublicBundle(aliceV2) }));
    await until(() => inbox.get(b)!.filter(m => m.type === "offer").length >= 2);
    const newOffer = inbox.get(b)!.filter(m => m.type === "offer")[1];
    expect(newOffer.pqBundleV2).toEqual(toPqV2PublicBundle(aliceV2));
    // A version 2 bundle carrying secrets is rejected by the relay
    a.send(JSON.stringify({ type: "offer", requestId: randomUUID(), recipient: addr("bob"),
      file: { name: "bad.bin", size: 4, type: "" }, pqBundle: toPqPublicBundle(aliceV1), pqBundleV2: aliceV2 }));
    await until(() => inbox.get(a)!.some(m => m.type === "error"));
    // Accepting with both versions at once is refused
    b.send(JSON.stringify({ type: "accept", id: newOffer.id,
      pqBundle: toPqPublicBundle(bobV1), pqPrekey: bobPrekeyV1.publicPrekey,
      pqBundleV2: toPqV2PublicBundle(bobV2), pqPrekeyV2: bobPrekeyV2.publicPrekey }));
    await until(() => inbox.get(b)!.filter(m => m.type === "error").length >= 2);
    // Valid version 2 acceptance is relayed
    b.send(JSON.stringify({ type: "accept", id: newOffer.id, pqBundleV2: toPqV2PublicBundle(bobV2), pqPrekeyV2: bobPrekeyV2.publicPrekey }));
    await until(() => inbox.get(a)!.some(m => m.type === "accept"));
    const accept = inbox.get(a)!.find(m => m.type === "accept");
    expect(accept.pqBundleV2).toEqual(toPqV2PublicBundle(bobV2));
    expect(accept.pqPrekeyV2).toEqual(bobPrekeyV2.publicPrekey);
    expect(accept.pqBundle).toBeUndefined();
  });
});
