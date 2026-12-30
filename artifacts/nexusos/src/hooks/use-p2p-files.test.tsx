import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  toPqPublicBundle,
} from "@shared/wls-pq-envelope";
import { useP2PFiles } from "./use-p2p-files";

vi.mock("./use-auth", () => ({ useAuth: () => ({ user: { id: "synthetic-user" } }) }));

let latestConnOptions: any = null;
const mockConn = {
  start: vi.fn(async () => {}),
  signal: vi.fn(async () => {}),
  sendEncryptedMessage: vi.fn(async () => ({ ok: true, ackedEpoch: 1, ackedCounter: 0, ackedEnvelopeId: "env-1", receiptId: "r".repeat(64) })),
  acknowledged: vi.fn(() => false),
  close: vi.fn(),
};
vi.mock("@/lib/p2p-file-transfer", () => ({
  P2PFileConnection: class {
    constructor(options: any) {
      latestConnOptions = options;
      if (options.pq) {
        options.pqState?.({
          scheme: WLS_PQ_ENVELOPE_SCHEMA,
          kemScheme: WLS_PQ_KEM_SCHEME,
          status: "handshaking",
          peerAddress: options.pq.peerBundle.address,
          peerKemKeyId: options.pq.peerBundle.kemKeyId,
          epoch: 0,
          ackedReceipts: 0,
        });
      }
      return mockConn;
    }
  },
}));

class TestSocket {
  static OPEN = 1;
  static instances: TestSocket[] = [];
  readyState = TestSocket.OPEN;
  onclose?: (event: CloseEvent) => void;
  onmessage?: (event: MessageEvent) => void;
  sent: any[] = [];
  send = vi.fn((raw: string) => { this.sent.push(JSON.parse(raw)); });
  close = vi.fn();
  constructor() { TestSocket.instances.push(this); }
}
beforeEach(() => {
  vi.useFakeTimers();
  TestSocket.instances = [];
  latestConnOptions = null;
  mockConn.start.mockClear();
  mockConn.signal.mockClear();
  mockConn.sendEncryptedMessage.mockReset().mockResolvedValue({ ok: true, ackedEpoch: 1, ackedCounter: 0, ackedEnvelopeId: "env-1", receiptId: "r".repeat(64) });
  mockConn.acknowledged.mockReset().mockReturnValue(false);
  mockConn.close.mockClear();
  vi.stubGlobal("WebSocket", TestSocket);
  vi.stubGlobal("RTCPeerConnection", class {});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows an unready attempt separately and retries on the existing delay", () => {
  const { result } = renderHook(useP2PFiles);
  act(() => { vi.advanceTimersByTime(12_000); });
  expect(TestSocket.instances[0].close).toHaveBeenCalledOnce();
  expect(result.current.error).toBe("P2P signaling did not become ready. Trying to reconnect…");
  act(() => { vi.advanceTimersByTime(999); });
  expect(TestSocket.instances).toHaveLength(1);
  act(() => { vi.advanceTimersByTime(1); });
  expect(TestSocket.instances).toHaveLength(2);
});

it("does not surface a raw close reason or retry a policy rejection", () => {
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];
  act(() => { socket.onclose?.(new CloseEvent("close", { code: 1008, reason: "synthetic-private-close-reason" })); });
  expect(result.current.error).toContain("closed it under a signaling policy");
  expect(result.current.error).not.toContain("synthetic-private-close-reason");
  act(() => { vi.advanceTimersByTime(20_000); });
  expect(TestSocket.instances).toHaveLength(1);
});

it("does not mark a PQ sender complete on unsigned WebSocket received before pqCompleted fires", async () => {
  vi.useRealTimers();
  const peerIdentity = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(121) });
  const peerPrekey = await generatePqSessionPrekey(peerIdentity);
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/sender", muted: false }),
    }));
  });

  const file = new File([new Uint8Array(64).fill(1)], "secret.bin");
  const sendPromise = result.current.sendFile(file, "wnsp://Ψ(12,3,H)/peer");
  await vi.waitFor(() => expect(socket.sent.some(m => m.type === "offer")).toBe(true));
  const offerSent = socket.sent.find(m => m.type === "offer");
  expect(offerSent.pqBundle).toBeTruthy();

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offered",
        requestId: offerSent.requestId,
        id: "tx-pq-1",
        file: offerSent.file,
        peer: "wnsp://Ψ(12,3,H)/peer",
        broadcast: false,
      }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "offer-result", requestId: offerSent.requestId, offered: 1 }),
    }));
  });
  await sendPromise;

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "accept",
        id: "tx-pq-1",
        pqBundle: toPqPublicBundle(peerIdentity),
        pqPrekey: peerPrekey.publicPrekey,
      }),
    }));
  });
  await vi.waitFor(() => expect(latestConnOptions).not.toBeNull());

  // Unsigned WebSocket `received` arrives before the signed -k receipt is verified
  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "received", id: "tx-pq-1" }),
    }));
  });
  expect(mockConn.acknowledged).toHaveBeenCalledTimes(1);
  expect(result.current.transfers[0].status).not.toBe("complete");

  // Only once pqCompleted fires (after verifying the final signed -k receipt) does it complete
  await act(async () => {
    latestConnOptions.pqCompleted({ ok: true, receiptId: "r".repeat(64) });
  });
  expect(result.current.transfers[0].status).toBe("complete");
});

it("never lets an unsigned received resurrect a PQ offer rejected for missing acceptance keys", async () => {
  vi.useRealTimers();
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/sender", muted: false }),
    }));
  });

  const file = new File([new Uint8Array(64).fill(2)], "downgrade.bin");
  const sendPromise = result.current.sendFile(file, "wnsp://Ψ(12,3,H)/peer");
  await vi.waitFor(() => expect(socket.sent.some(m => m.type === "offer")).toBe(true));
  const offerSent = socket.sent.find(m => m.type === "offer");

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offered",
        requestId: offerSent.requestId,
        id: "tx-pq-downgrade",
        file: offerSent.file,
        peer: "wnsp://Ψ(12,3,H)/peer",
        broadcast: false,
      }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "offer-result", requestId: offerSent.requestId, offered: 1 }),
    }));
  });
  await sendPromise;

  // Peer accepts WITHOUT pqBundle/pqPrekey (protocol downgrade), then immediately sends `received`
  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "accept", id: "tx-pq-downgrade" }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "received", id: "tx-pq-downgrade" }),
    }));
  });

  expect(latestConnOptions).toBeNull();
  expect(result.current.transfers[0].status).toBe("failed");
});

it("keeps initial and live encrypted P2P notes off signaling and tracks verified -k receipts plus inbound notes", async () => {
  vi.useRealTimers();
  const peerIdentity = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(133) });
  const peerPrekey = await generatePqSessionPrekey(peerIdentity);
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/sender", muted: false }),
    }));
  });

  const secretNote = "Private invoice note never on signaling";
  const file = new File([new Uint8Array(64).fill(3)], "invoice.pdf");
  const sendPromise = result.current.sendFile(file, "wnsp://Ψ(12,3,H)/peer", secretNote);
  await vi.waitFor(() => expect(socket.sent.some(m => m.type === "offer")).toBe(true));
  const offerSent = socket.sent.find(m => m.type === "offer");
  expect(JSON.stringify(offerSent)).not.toContain(secretNote);

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offered",
        requestId: offerSent.requestId,
        id: "tx-pq-notes",
        file: offerSent.file,
        peer: "wnsp://Ψ(12,3,H)/peer",
        broadcast: false,
      }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "offer-result", requestId: offerSent.requestId, offered: 1 }),
    }));
  });
  await sendPromise;
  expect(result.current.transfers[0].notes).toHaveLength(1);
  expect(result.current.transfers[0].notes?.[0].status).toBe("queued");

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "accept",
        id: "tx-pq-notes",
        pqBundle: toPqPublicBundle(peerIdentity),
        pqPrekey: peerPrekey.publicPrekey,
      }),
    }));
  });
  await vi.waitFor(() => expect(mockConn.sendEncryptedMessage).toHaveBeenCalledWith(secretNote));
  await vi.waitFor(() => expect(result.current.transfers[0].notes?.[0].status).toBe("verified"));
  expect(result.current.transfers[0].notes?.[0].epoch).toBe(1);

  // Send a second live note over the active PQ session
  mockConn.sendEncryptedMessage.mockResolvedValueOnce({ ok: true, ackedEpoch: 2, ackedCounter: 1, ackedEnvelopeId: "env-2", receiptId: "q".repeat(64) });
  await act(async () => {
    await result.current.sendNote("tx-pq-notes", "Second live note");
  });
  expect(mockConn.sendEncryptedMessage).toHaveBeenCalledWith("Second live note");
  expect(JSON.stringify(socket.sent)).not.toContain("Second live note");
  expect(result.current.transfers[0].notes).toHaveLength(2);
  expect(result.current.transfers[0].notes?.[1]).toMatchObject({
    direction: "sent",
    text: "Second live note",
    status: "verified",
    epoch: 2,
  });

  // Inbound decrypted note from peer
  await act(async () => {
    latestConnOptions.onMessage("Inbound peer note", {
      epoch: 2,
      counter: 0,
      envelopeId: "env-in-1",
      receiptId: "z".repeat(64),
    });
  });
  expect(result.current.transfers[0].notes).toHaveLength(3);
  expect(result.current.transfers[0].notes?.[2]).toMatchObject({
    direction: "received",
    text: "Inbound peer note",
    status: "verified",
    epoch: 2,
  });
});

it("allows receivers on an active incoming PQ transfer to send encrypted reply notes off signaling with verified -k receipts", async () => {
  vi.useRealTimers();
  const senderIdentity = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(144) });
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/receiver", muted: false }),
    }));
  });

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offer",
        id: "tx-pq-incoming",
        from: "wnsp://Ψ(12,3,H)/sender",
        file: { name: "brief.pdf", size: 2048, type: "application/pdf" },
        broadcast: false,
        pqBundle: toPqPublicBundle(senderIdentity),
      }),
    }));
  });

  await act(async () => {
    await result.current.accept("tx-pq-incoming");
  });
  await vi.waitFor(() => expect(latestConnOptions).not.toBeNull());
  expect(result.current.transfers[0].direction).toBe("receiving");
  expect(result.current.transfers[0].status).toBe("connecting");

  const replyText = "Receiver reply never touches signaling";
  mockConn.sendEncryptedMessage.mockResolvedValueOnce({
    ok: true,
    ackedEpoch: 0,
    ackedCounter: 0,
    ackedEnvelopeId: "env-reply-1",
    receiptId: "k".repeat(64),
  });
  await act(async () => {
    await result.current.sendNote("tx-pq-incoming", replyText);
  });

  expect(mockConn.sendEncryptedMessage).toHaveBeenCalledWith(replyText);
  expect(JSON.stringify(socket.sent)).not.toContain(replyText);
  expect(result.current.transfers[0].notes).toHaveLength(1);
  expect(result.current.transfers[0].notes?.[0]).toMatchObject({
    direction: "sent",
    text: replyText,
    status: "verified",
    epoch: 0,
    receiptId: "k".repeat(64),
  });
});

it("sends a standalone encrypted P2P note without a file, keeps plaintext off signaling, and waits for verified -k completion", async () => {
  vi.useRealTimers();
  const peerIdentity = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(145) });
  const peerPrekey = await generatePqSessionPrekey(peerIdentity);
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/sender", muted: false }),
    }));
  });

  const secretText = "Standalone direct note never on WebSocket";
  const sendPromise = result.current.sendStandaloneNote("wnsp://Ψ(12,3,H)/peer", secretText);
  await vi.waitFor(() => expect(socket.sent.some(m => m.type === "offer")).toBe(true));
  const offerSent = socket.sent.find(m => m.type === "offer");
  expect(offerSent.recipient).toBe("wnsp://Ψ(12,3,H)/peer");
  expect(offerSent.file).toEqual({
    name: "Encrypted P2P note",
    size: 0,
    type: "application/x-wnsp-p2p-note",
  });
  expect(offerSent.pqBundle).toBeTruthy();
  expect(JSON.stringify(offerSent)).not.toContain(secretText);

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offered",
        requestId: offerSent.requestId,
        id: "tx-standalone-note",
        file: offerSent.file,
        peer: "wnsp://Ψ(12,3,H)/peer",
        broadcast: false,
      }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "offer-result", requestId: offerSent.requestId, offered: 1 }),
    }));
  });
  await sendPromise;

  expect(result.current.transfers[0]).toMatchObject({
    id: "tx-standalone-note",
    kind: "note",
    status: "offered",
  });
  expect(result.current.transfers[0].notes?.[0]).toMatchObject({
    direction: "sent",
    text: secretText,
    status: "queued",
  });

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "accept",
        id: "tx-standalone-note",
        pqBundle: toPqPublicBundle(peerIdentity),
        pqPrekey: peerPrekey.publicPrekey,
      }),
    }));
  });
  await vi.waitFor(() => expect(latestConnOptions).not.toBeNull());
  expect(latestConnOptions.noteOnly).toBe(true);
  expect(latestConnOptions.file).toBeUndefined();
  await vi.waitFor(() => expect(mockConn.sendEncryptedMessage).toHaveBeenCalledWith(secretText));

  // Unsigned WebSocket `received` must NOT complete the sender before pqCompleted
  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "received", id: "tx-standalone-note" }),
    }));
  });
  expect(result.current.transfers[0].status).not.toBe("complete");

  await act(async () => {
    latestConnOptions.pqCompleted({ ok: true, receiptId: "r".repeat(64) });
  });
  expect(result.current.transfers[0].status).toBe("complete");
  expect(result.current.transfers[0].notes?.[0].status).toBe("verified");
  expect(JSON.stringify(socket.sent)).not.toContain(secretText);
});

it("accepts a PQ standalone note offer and rejects a standalone note offer missing PQ keys", async () => {
  vi.useRealTimers();
  const senderIdentity = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(146) });
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/receiver", muted: false }),
    }));
  });

  // Standalone note offer WITHOUT pqBundle -> must refuse to accept
  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offer",
        id: "rx-note-no-pq",
        file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
        from: "wnsp://Ψ(12,3,H)/sender",
        broadcast: false,
      }),
    }));
  });
  await expect(act(async () => {
    await result.current.accept("rx-note-no-pq");
  })).rejects.toThrow(/post-quantum/i);

  // Valid PQ standalone note offer
  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offer",
        id: "rx-note-pq",
        file: { name: "Encrypted P2P note", size: 0, type: "application/x-wnsp-p2p-note" },
        from: "wnsp://Ψ(12,3,H)/sender",
        broadcast: false,
        pqBundle: toPqPublicBundle(senderIdentity),
      }),
    }));
  });
  await act(async () => {
    await result.current.accept("rx-note-pq");
  });
  expect(latestConnOptions.noteOnly).toBe(true);
  expect(latestConnOptions.file).toBeUndefined();

  await act(async () => {
    latestConnOptions.onMessage("Kia ora standalone", {
      epoch: 1,
      counter: 0,
      envelopeId: "env-standalone-1",
      receiptId: "k".repeat(64),
    });
    latestConnOptions.noteReceived();
  });

  const receivedTransfer = result.current.transfers.find(t => t.id === "rx-note-pq");
  expect(receivedTransfer?.status).toBe("complete");
  expect(receivedTransfer?.notes?.[0]).toMatchObject({
    direction: "received",
    text: "Kia ora standalone",
    status: "verified",
  });
  expect(socket.sent.some(m => m.type === "received" && m.id === "rx-note-pq")).toBe(true);

  // Reply directly to the sender's wave address over a fresh PQ WebRTC standalone note session
  const replyText = "Private reply never on signaling";
  const senderPrekey = await generatePqSessionPrekey(senderIdentity);
  const replyPromise = result.current.sendStandaloneNote(receivedTransfer!.peer, replyText);
  await vi.waitFor(() => expect(socket.sent.some(m => m.type === "offer")).toBe(true));
  const replyOffer = socket.sent.find(m => m.type === "offer");
  expect(replyOffer.recipient).toBe("wnsp://Ψ(12,3,H)/sender");
  expect(replyOffer.pqBundle).toBeTruthy();
  expect(JSON.stringify(socket.sent)).not.toContain(replyText);

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offered",
        requestId: replyOffer.requestId,
        id: "tx-note-reply",
        file: replyOffer.file,
        peer: "wnsp://Ψ(12,3,H)/sender",
        broadcast: false,
      }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "offer-result", requestId: replyOffer.requestId, offered: 1 }),
    }));
  });
  await replyPromise;

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "accept",
        id: "tx-note-reply",
        pqBundle: toPqPublicBundle(senderIdentity),
        pqPrekey: senderPrekey.publicPrekey,
      }),
    }));
  });
  await vi.waitFor(() => expect(mockConn.sendEncryptedMessage).toHaveBeenCalledWith(replyText));
  await act(async () => {
    latestConnOptions.pqCompleted({ ok: true, receiptId: "m".repeat(64) });
  });
  const replyTransfer = result.current.transfers.find(t => t.id === "tx-note-reply");
  expect(replyTransfer?.status).toBe("complete");
  expect(replyTransfer?.notes?.[0]).toMatchObject({
    direction: "sent",
    text: replyText,
    status: "verified",
  });
  expect(JSON.stringify(socket.sent)).not.toContain(replyText);
});

it("keeps an active transferring WebRTC session alive across signaling disconnects and tracks reconnecting grace state", async () => {
  vi.useRealTimers();
  const peerIdentity = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(151) });
  const peerPrekey = await generatePqSessionPrekey(peerIdentity);
  const { result } = renderHook(useP2PFiles);
  const socket = TestSocket.instances[0];

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/sender", muted: false }),
    }));
  });

  // Start an accepted transfer and move it into active transferring state
  const file = new File([new Uint8Array(128).fill(7)], "photo.bin");
  const sendPromise = result.current.sendFile(file, "wnsp://Ψ(12,3,H)/peer");
  await vi.waitFor(() => expect(socket.sent.some(m => m.type === "offer")).toBe(true));
  const offerSent = socket.sent.find(m => m.type === "offer");

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offered",
        requestId: offerSent.requestId,
        id: "tx-active-1",
        file: offerSent.file,
        peer: "wnsp://Ψ(12,3,H)/peer",
        broadcast: false,
      }),
    }));
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "offer-result", requestId: offerSent.requestId, offered: 1 }),
    }));
    // Also enqueue an unaccepted inbound offer to verify offered transfers still fail on drop
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "offer",
        id: "rx-offered-1",
        from: "wnsp://Ψ(12,3,H)/peer",
        broadcast: false,
        file: { name: "pending.txt", size: 12, type: "text/plain" },
      }),
    }));
  });
  await sendPromise;

  await act(async () => {
    socket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({
        type: "accept",
        id: "tx-active-1",
        pqBundle: toPqPublicBundle(peerIdentity),
        pqPrekey: peerPrekey.publicPrekey,
      }),
    }));
  });
  await vi.waitFor(() => expect(latestConnOptions).not.toBeNull());
  expect(typeof latestConnOptions.reconnecting).toBe("function");

  await act(async () => {
    latestConnOptions.progress(52);
  });
  expect(result.current.transfers.find(t => t.id === "tx-active-1")?.status).toBe("transferring");

  // Drop the signaling socket (e.g. phone switched to Camera app)
  await act(async () => {
    socket.onclose?.(new CloseEvent("close", { code: 1006 }));
  });

  // Unaccepted offer fails, but active transferring session stays alive and intact
  expect(result.current.transfers.find(t => t.id === "rx-offered-1")?.status).toBe("failed");
  expect(result.current.transfers.find(t => t.id === "tx-active-1")?.status).toBe("transferring");
  expect(mockConn.close).not.toHaveBeenCalled();

  // Late trickle ICE candidate during signaling disconnect must not abort the active transfer
  await act(async () => {
    latestConnOptions.signal({ candidate: "candidate:late 1 udp 1 127.0.0.1 9 typ host" });
  });
  expect(result.current.transfers.find(t => t.id === "tx-active-1")?.status).toBe("transferring");

  // Reconnecting grace state toggles on and off cleanly, then transfer completes over WebRTC
  await act(async () => {
    latestConnOptions.reconnecting(true);
  });
  expect(result.current.transfers.find(t => t.id === "tx-active-1")?.reconnecting).toBe(true);

  await act(async () => {
    latestConnOptions.reconnecting(false);
    latestConnOptions.pqCompleted({ ok: true, receiptId: "e".repeat(64) });
  });
  const finished = result.current.transfers.find(t => t.id === "tx-active-1");
  expect(finished?.status).toBe("complete");
  expect(finished?.reconnecting).toBe(false);
});

it("reconnects signaling immediately when returning to the foreground, unless policy-rejected (1008)", () => {
  renderHook(useP2PFiles);
  const firstSocket = TestSocket.instances[0];
  act(() => {
    firstSocket.onmessage?.(new MessageEvent("message", {
      data: JSON.stringify({ type: "ready", address: "wnsp://Ψ(12,3,H)/sender", muted: false }),
    }));
    firstSocket.onclose?.(new CloseEvent("close", { code: 1006 }));
  });
  expect(TestSocket.instances).toHaveLength(1);

  // Returning to foreground cancels backoff delay and reconnects right away
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(TestSocket.instances).toHaveLength(2);

  // A 1008 policy rejection must still not auto-reconnect on visibilitychange
  act(() => {
    TestSocket.instances[1].onclose?.(new CloseEvent("close", { code: 1008, reason: "policy" }));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(TestSocket.instances).toHaveLength(2);
});
