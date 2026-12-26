import { sha256 } from "@noble/hashes/sha2.js";
import { P2PFileConnection } from "../../client/src/lib/p2p-file-transfer";
import { merkleProof, type MerkleReceipt } from "../../shared/p2p-integrity";
import { verifyExperimentalChunk } from "../../shared/experimental-file-merkle";
import { nativeP2PDeadlineMs } from "../p2p-integrity-budget";

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
async function digestBlob(blob: Blob, progress: (bytes: number) => void = () => {}) {
  const reader = blob.stream().getReader(), hash = sha256.create();
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) break;
      hash.update(next.value); bytes += next.value.byteLength; progress(bytes);
    }
    return hex(hash.digest());
  } finally { reader.releaseLock(); hash.destroy(); }
}
let cancel: (() => void) | undefined;
// Each page owns exactly one peer. Signaling is pulled by the local audit
// coordinator, never sent through an application/provider connection.
type Signal = RTCSessionDescriptionInit | RTCIceCandidateInit;
let participant: {
  signal: (value: Signal) => Promise<void>;
  close: () => void;
  state: Record<string, any>;
} | undefined;
Object.assign(window, {
  p2pParticipantState() {
    if (!participant) throw new Error("No native participant");
    const signals = participant.state.signals.splice(0);
    return { ...participant.state, signals };
  },
  async p2pParticipantSignal(value: Signal) {
    if (!participant) throw new Error("No native participant");
    await participant.signal(value);
  },
  p2pParticipantClose() { participant?.close(); },
  async p2pParticipantStart(role: "sender" | "receiver", baseline: boolean, size: number) {
    if (!["sender", "receiver"].includes(role) || !Number.isSafeInteger(size) || size < 1 || size > 268435456) {
      throw new Error("Invalid independent participant input");
    }
    participant?.close();
    const state: Record<string, any> = { role, baseline, size, signals: [], complete: false,
      reads: 0, sentMode: "", receipt: null, checkedBytes: 0, closed: false, error: null };
    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.oniceconnectionstatechange = () => { state.iceState = pc.iceConnectionState; };
    pc.onconnectionstatechange = () => { state.connectionState = pc.connectionState; };
    let connection: P2PFileConnection | undefined, dc: RTCDataChannel | undefined;
    let pending: RTCIceCandidateInit[] = [], signalCount = 0;
    const started = performance.now(), deadlineMs = baseline ? 60_000 : nativeP2PDeadlineMs(size);
    let lastProgress = started;
    const close = () => {
      state.closed = true; clearInterval(timer); connection?.close(); dc?.close(); pc.close();
    };
    const fail = (error: unknown) => { if (!state.closed) { state.error = String(error); close(); } };
    const emit = (signal: Signal) => {
      if (++signalCount > 128 || JSON.stringify(signal).length > 65536) { fail("Signaling bound exceeded"); return; }
      if ("candidate" in signal && signal.candidate && !/ typ host(?: |$)/.test(signal.candidate)) {
        fail("External ICE candidate"); return;
      }
      state.signals.push(signal);
    };
    const timer = setInterval(() => {
      const now = performance.now();
      if (now - started > deadlineMs || now - lastProgress > 60_000) fail(`Native participant deadline: ${JSON.stringify(state)}`);
    }, 1000);
    const complete = async () => {
      const records: any[] = [];
      (await pc.getStats()).forEach(record => records.push(record));
      const pair = records.find(record => record.type === "candidate-pair" && record.state === "succeeded");
      if (!pair) throw new Error("No native succeeded candidate pair");
      state.candidates = [pair.localCandidateId, pair.remoteCandidateId]
        .map(id => records.find(record => record.id === id)?.candidateType);
      // Independent engines may discover the other local socket as peer-reflexive
      // (not server-reflexive). Both peers use iceServers:[] and emit host ICE only.
      if (state.candidates[0] !== "host" || !["host", "prflx"].includes(state.candidates[1])) {
        throw new Error(`External ICE candidate pair: ${JSON.stringify(state.candidates)}`);
      }
      state.elapsedMs = Math.round(performance.now() - started);
      state.complete = true; clearInterval(timer);
    };
    if (baseline) {
      pc.onicecandidate = event => { if (event.candidate) emit(event.candidate.toJSON()); };
      const attach = (channel: RTCDataChannel) => {
        dc = channel;
        dc.onerror = event => fail(`Native cross-browser data channel failed: ${(event as RTCErrorEvent).error?.message}`);
        dc.onmessage = event => {
          const expected = role === "sender" ? "native-ack" : "native-baseline";
          if (event.data !== expected) { fail("Native baseline changed bytes"); return; }
          if (role === "receiver") dc!.send("native-ack");
          void complete().catch(fail);
        };
        if (role === "sender") dc.onopen = () => dc!.send("native-baseline");
      };
      pc.ondatachannel = event => attach(event.channel);
      participant = { state, close, signal: async value => {
        if ("type" in value) {
          await pc.setRemoteDescription(value);
          for (const candidate of pending.splice(0)) await pc.addIceCandidate(candidate);
          if (role === "receiver") {
            const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); emit(answer);
          }
        } else if (pc.remoteDescription) await pc.addIceCandidate(value);
        else {
          if (pending.length >= 128) throw new Error("Too many pending candidates");
          pending.push(value);
        }
      } };
      if (role === "sender") {
        attach(pc.createDataChannel("baseline"));
        const offer = await pc.createOffer(); await pc.setLocalDescription(offer); emit(offer);
      }
    } else {
      const file = role === "sender" ? (document.getElementById("native-source") as HTMLInputElement).files?.[0] : undefined;
      if (role === "sender") {
        if (!file || file.size !== size) { close(); throw new Error("Requires generated disk-backed source"); }
        Object.defineProperty(file, "slice", { configurable: true, value(start: number, end: number) {
          state.reads++; return Blob.prototype.slice.call(file, start, end);
        } });
        // Observe the real wire completion receipt without replacing transport.
        const create = pc.createDataChannel.bind(pc);
        pc.createDataChannel = ((...args: Parameters<RTCPeerConnection["createDataChannel"]>) => {
          const channel = create(...args), send = channel.send.bind(channel);
          channel.send = ((data: any) => {
            if (typeof data === "string") state.wireReceipt = JSON.parse(data);
            send(data);
          }) as RTCDataChannel["send"];
          return channel;
        }) as RTCPeerConnection["createDataChannel"];
      }
      connection = new P2PFileConnection({ id: "independent-native", info: { name: "synthetic.bin", size, type: "" },
        file, createPeer: () => pc, signal: emit, failed: fail,
        progress: percent => { lastProgress = performance.now(); state.progress = percent; },
        integrity: mode => { state.sentMode = mode; void complete().catch(fail); },
        received: (blob, receipt) => {
          if (role !== "receiver") { fail("Sender received bytes"); return; }
          void (async () => {
            state.receipt = receipt ?? null; state.blobSize = blob.size;
            state.digest = await digestBlob(blob, bytes => { state.checkedBytes = bytes; lastProgress = performance.now(); });
            await complete();
          })().catch(fail);
        },
      });
      participant = { state, close, signal: value => connection!.signal(value) };
      if (role === "sender") await connection.start();
    }
  },
  async p2pNativeBaseline() {
    const left = new RTCPeerConnection({ iceServers: [] }), right = new RTCPeerConnection({ iceServers: [] });
    let phase = "creating data channel";
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Native RTC baseline stalled: ${phase}`)), 60_000);
        const fail = (error: unknown) => { clearTimeout(timer); reject(error); };
        const pendingLeft: RTCIceCandidate[] = [], pendingRight: RTCIceCandidate[] = [];
        left.onicecandidate = event => {
          if (!event.candidate) return;
          if (right.remoteDescription) void right.addIceCandidate(event.candidate).catch(fail); else pendingRight.push(event.candidate);
        };
        right.onicecandidate = event => {
          if (!event.candidate) return;
          if (left.remoteDescription) void left.addIceCandidate(event.candidate).catch(fail); else pendingLeft.push(event.candidate);
        };
        right.ondatachannel = event => { event.channel.onmessage = event => {
          if (event.data !== "native-baseline") { fail(new Error("Native baseline changed bytes")); return; }
          clearTimeout(timer); resolve();
        }; };
        const dc = left.createDataChannel("baseline");
        dc.onopen = () => dc.send("native-baseline");
        void (async () => {
          phase = "creating offer"; const offer = await left.createOffer();
          phase = "setting offer"; await left.setLocalDescription(offer); await right.setRemoteDescription(offer);
          for (const candidate of pendingRight.splice(0)) await right.addIceCandidate(candidate);
          phase = "creating answer"; const answer = await right.createAnswer();
          phase = "setting answer"; await right.setLocalDescription(answer); await left.setRemoteDescription(answer);
          for (const candidate of pendingLeft.splice(0)) await left.addIceCandidate(candidate);
          phase = "opening data channel";
        })().catch(fail);
      });
      return { passed: true };
    } finally { left.close(); right.close(); }
  },
  cancelP2PIntegrity() { cancel?.(); },
  async p2pIntegrityProbe(size: number, mode = "new") {
    if (!Number.isSafeInteger(size) || size < 0 || size > 268435456 ||
        !["new", "legacy-sender", "legacy-receiver", "corrupt-root", "cancel"].includes(mode)) throw new Error("Invalid fixture input");
    const selected = (document.getElementById("native-source") as HTMLInputElement | null)?.files?.[0];
    let file: File;
    if (size === 268435456) {
      if (!selected || selected.size !== size) throw new Error("Maximum audit requires the generated disk-backed file");
      file = selected;
    } else {
      const part = new Uint8Array(65536).fill(0x5a);
      const pieces: BlobPart[] = Array(Math.floor(size / part.length)).fill(part);
      if (size % part.length) pieces.push(part.slice(0, size % part.length));
      file = new File(pieces, "synthetic.bin");
    }
    let reads = 0, sentMode = "", settled = false, corrupted = false, wasCancelled = false;
    let phase = "negotiating", sent = 0, received = 0, checkedBytes = 0;
    const started = performance.now(), deadlineMs = nativeP2PDeadlineMs(size);
    let lastProgress = started;
    let lastSentBucket = -1, lastReceivedBucket = -1;
    const diagnostic = () => ({ phase, size, reads, sent, received, checkedBytes,
      elapsedMs: Math.round(performance.now() - started),
      idleMs: Math.round(performance.now() - lastProgress), deadlineMs });
    const progress = (direction: "sent" | "received", percent: number) => {
      lastProgress = performance.now();
      if (direction === "sent") sent = percent; else received = percent;
      const bucket = Math.floor(percent / 10);
      if (size >= 268435456 && bucket !== (direction === "sent" ? lastSentBucket : lastReceivedBucket)) {
        console.log("p2p-native-diagnostic progress", JSON.stringify(diagnostic()));
        if (direction === "sent") lastSentBucket = bucket; else lastReceivedBucket = bucket;
      }
    };
    Object.defineProperty(file, "slice", { value(start: number, end: number) {
      reads++; return Blob.prototype.slice.call(file, start, end);
    } });
    const peers: RTCPeerConnection[] = [];
    const createPeer = () => {
      const pc = new RTCPeerConnection({ iceServers: [] }); peers.push(pc);
      pc.addEventListener("iceconnectionstatechange", () => console.log("p2p-native-diagnostic ICE", pc.iceConnectionState));
      return pc;
    };
    let sender: P2PFileConnection, receiver: P2PFileConnection;
    const info = { name: file.name, size, type: "" };
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error(`Native file fixture exceeded its deadline: ${JSON.stringify(diagnostic())}`)), deadlineMs);
      const progressTimer = setInterval(() => {
        if (performance.now() - lastProgress >= 60_000) finish(new Error("Native file fixture made no progress for 60 seconds"));
      }, 1000);
      const finish = (error?: Error, result?: Record<string, unknown>) => {
        if (settled) return;
        settled = true; clearTimeout(timer); clearInterval(progressTimer); cancel = undefined;
        sender?.close(); receiver?.close();
        for (const pc of peers) pc.close();
        if (error) reject(new Error(`${error.message}; native diagnostic: ${JSON.stringify(diagnostic())}`, { cause: error }));
        else resolve({ ...result!, elapsedMs: Math.round(performance.now() - started), deadlineMs });
      };
      const failed = (message: string) => {
        if (mode === "corrupt-root" && corrupted && message === "Received file failed size or integrity validation") {
          finish(undefined, { rejected: true, corrupted, reads, reason: message });
        } else if (mode === "cancel" && wasCancelled) finish(undefined, { cancelled: true, reads });
        else finish(new Error(message));
      };
      const route = (peer: () => P2PFileConnection, signal: RTCSessionDescriptionInit | RTCIceCandidateInit) => {
        void peer().signal(signal).catch(error => finish(error));
      };
      const senderPeer = () => {
        const pc = createPeer();
        if (mode === "corrupt-root") {
          const create = pc.createDataChannel.bind(pc);
          pc.createDataChannel = ((...args: Parameters<RTCPeerConnection["createDataChannel"]>) => {
            const dc = create(...args), send = dc.send.bind(dc);
            dc.send = ((data: any) => {
              if (typeof data === "string") {
                const value = JSON.parse(data);
                if (value.type === "end") {
                  if (!value.merkle) throw new Error("Corrupt-root control did not negotiate Merkle");
                  corrupted = true; value.merkle.root = "0".repeat(64); data = JSON.stringify(value);
                }
              }
              send(data);
            }) as RTCDataChannel["send"];
            return dc;
          }) as RTCPeerConnection["createDataChannel"];
        }
        return pc;
      };
      sender = new P2PFileConnection({
        id: "synthetic-native", info, file, createPeer: senderPeer, merkle: mode !== "legacy-sender",
        signal: signal => route(() => receiver, signal), progress: percent => { phase = "transferring"; progress("sent", percent); },
        received: () => finish(new Error("Sender received unexpected bytes")), failed,
        integrity: value => { sentMode = value; },
      });
      receiver = new P2PFileConnection({
        id: "synthetic-native", info, createPeer, merkle: mode !== "legacy-receiver",
        signal: signal => route(() => sender, signal),
        progress: percent => {
          progress("received", percent);
          if (mode === "cancel") {
            wasCancelled = true;
            sender.close(); receiver.close(); finish(undefined, { cancelled: true, reads });
          }
        },
        failed,
        received: (blob, receipt?: MerkleReceipt) => {
          if (mode === "corrupt-root" || mode === "cancel") { finish(new Error("Invalid transfer released a Blob")); return; }
          void (async () => {
            phase = "independent received-Blob digest";
            if (size >= 268435456) console.log("p2p-native-diagnostic received Blob", JSON.stringify(diagnostic()));
            const digest = await digestBlob(blob, bytes => { checkedBytes = bytes; lastProgress = performance.now(); });
            phase = "selective proofs and RTC stats";
            let proofs = 0;
            if (receipt) {
              for (const index of new Set([0, Math.floor(receipt.leaves.length / 2), receipt.leaves.length - 1])) {
                const bytes = new Uint8Array(await blob.slice(index * 65536, (index + 1) * 65536).arrayBuffer());
                const proof = merkleProof(receipt, size, index);
                if (!verifyExperimentalChunk(bytes, index, size, proof, receipt.root)) throw new Error("Selective chunk did not verify");
                if (bytes.length) {
                  bytes[0] ^= 1;
                  if (verifyExperimentalChunk(bytes, index, size, proof, receipt.root)) throw new Error("Changed chunk incorrectly verified");
                }
                proofs++;
              }
            }
            const stats = await peers[0].getStats();
            const records: any[] = []; stats.forEach(record => records.push(record));
            const selected = records.find(record => record.type === "candidate-pair" && record.state === "succeeded");
            if (!selected) throw new Error("No native succeeded candidate pair");
            const candidates = [selected.localCandidateId, selected.remoteCandidateId]
              .map(id => records.find(record => record.id === id)?.candidateType);
            if (candidates.some(type => type !== "host")) throw new Error("Fixture used a non-host candidate");
            finish(undefined, { size: blob.size, digest, reads, sentMode, merkle: receipt ?? null, proofs, candidates });
          })().catch(error => finish(error));
        },
      });
      cancel = () => { wasCancelled = true; sender.close(); receiver.close(); finish(undefined, { cancelled: true, reads }); };
      void sender.start().catch(error => finish(error));
    });
  },
});
