import { useEffect, useRef, useState } from "react";
import { useAuth } from "./use-auth";
import { P2PFileConnection, parseRelayMessage, type P2PPqReceiverConfig, type P2PPqSenderConfig } from "@/lib/p2p-file-transfer";
import {
  P2P_MAX_ACTIVE,
  P2P_MAX_FILE_BYTES,
  P2P_MAX_NOTE_CHARS,
  P2P_NOTE_LABEL,
  P2P_NOTE_MIME,
  isP2PNoteOnlyInfo,
  type P2PEncryptedNote,
  type P2PFileOffer,
  type P2PTransfer,
} from "@shared/p2p-files";
import { merkleProof } from "@shared/p2p-integrity";
import { MERKLE_CHUNK_BYTES, verifyExperimentalChunk } from "@shared/experimental-file-merkle";
import {
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  generatePqDeviceIdentity,
  ML_KEM768_SEED_BYTES,
  generatePqSessionPrekey,
  toPqPublicBundle,
  type PqDeviceIdentity,
  type PqDevicePublicBundle,
  type PqSessionPrekey,
  type PqSignedPrekeyPublic,
} from "@shared/wls-pq-envelope";
import {
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_V2_KEM_SCHEME,
  attachXWingToIdentity,
  generatePqV2SessionPrekey,
  selectPqEnvelopeVersion,
  toPqV2PublicBundle,
  type PqV2DeviceIdentity,
  type PqV2DevicePublicBundle,
  type PqV2SessionPrekey,
  type PqV2SignedPrekeyPublic,
} from "@shared/wls-pq-envelope-v2";
import { registerNativeMlDsa65Signer } from "@shared/wls-ml-dsa-native";
import { wipeP2PPqSecrets } from "@shared/p2p-pq-framing";
import { P2P_CONTENT_CHANNELS_VERSION, type P2PContentChannelMode } from "@shared/p2p-content-channels";
import { P2P_ADAPTIVE_FEC_VERSION, P2P_LANE_HARDENING_VERSION } from "@shared/p2p-adaptive-telemetry-core";

/** One device signing key, published as a v1 (ML-KEM-768) and a v2 (X-Wing) bundle. */
type LocalPqIdentities = { v1: PqDeviceIdentity; v2: PqV2DeviceIdentity };

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000];
const READY_TIMEOUT_MS = 12_000;
const STABLE_CONNECTION_MS = 30_000;
const OFFER_RESPONSE_TIMEOUT_MS = 20_000;
type PendingOffer = {
  file?: File;
  note?: string;
  noteOnly?: boolean;
  tracked: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
  reject: (error: Error) => void;
};

export function useP2PFiles() {
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [broadcastMuted, setMuted] = useState(false);
  const [offers, setOffers] = useState<P2PFileOffer[]>([]);
  const [transfers, setTransfers] = useState<P2PTransfer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pendingSendOffers, setPendingSendOffers] = useState(0);
  const ws = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const all = useRef(new Map<string, P2PTransfer>());
  const requests = useRef(new Map<string, PendingOffer>());
  const files = useRef(new Map<string, File>());
  const connections = useRef(new Map<string, P2PFileConnection>());
  const urls = useRef(new Map<string, string>());
  const downloads = useRef(new Map<string, Blob>());
  const pqIdentityPromise = useRef<Promise<LocalPqIdentities> | null>(null);
  const peerPqBundles = useRef(new Map<string, PqDevicePublicBundle>());
  const peerPqBundlesV2 = useRef(new Map<string, PqV2DevicePublicBundle>());
  /** Transfers whose sender advertised content-channel support (docs/p2p-content-channels-v1-spec.md). */
  const peerContentChannels = useRef(new Set<string>());
  /** Transfers whose sender advertised adaptive GF(2^41) Reed-Solomon FEC support. */
  const peerAdaptiveFec = useRef(new Set<string>());
  /** Transfers whose other side also supports lane-bound stripes. */
  const peerLaneHardening = useRef(new Set<string>());
  const localPqPrekeys = useRef(new Map<string, PqSessionPrekey | PqV2SessionPrekey>());
  const pendingNotes = useRef(new Map<string, { noteId: string; text: string }>());
  /** Latest short-lived TURN relay credentials from the signaling server, if a relay is configured. */
  const relay = useRef<{ iceServers: RTCIceServer[]; expiresAt: number } | null>(null);
  /** The local reason a handover broke, kept so the retry notice does not hide it. */
  const failureReasons = useRef(new Map<string, string>());
  const ensurePqIdentity = () => {
    if (!pqIdentityPromise.current) {
      // This identity lives only in memory. Keeping its seed long enough to register
      // the built-in ML-DSA-65 signer makes per-chunk signing fast where supported.
      const signingSeed = crypto.getRandomValues(new Uint8Array(32));
      const kemSeed = crypto.getRandomValues(new Uint8Array(ML_KEM768_SEED_BYTES));
      pqIdentityPromise.current = generatePqDeviceIdentity({ signingSeed, kemSeed }).then(async v1 => {
        await registerNativeMlDsa65Signer(
          Uint8Array.from(v1.publicKey.match(/../g)!, pair => parseInt(pair, 16)), signingSeed);
        return { v1, v2: await attachXWingToIdentity(v1) };
      }).finally(() => {
        signingSeed.fill(0);
        kemSeed.fill(0);
      }).catch(err => {
        pqIdentityPromise.current = null;
        throw err;
      });
    }
    return pqIdentityPromise.current;
  };
  const clearPqTransferState = (id: string) => {
    peerPqBundles.current.delete(id);
    peerPqBundlesV2.current.delete(id);
    peerContentChannels.current.delete(id);
    peerAdaptiveFec.current.delete(id);
    peerLaneHardening.current.delete(id);
    pendingNotes.current.delete(id);
    const prekey = localPqPrekeys.current.get(id);
    if (prekey) {
      wipeP2PPqSecrets(null, prekey);
      localPqPrekeys.current.delete(id);
    }
  };
  const settleOffer = (requestId: string, failure?: Error) => {
    const request = requests.current.get(requestId);
    if (!request) return false;
    requests.current.delete(requestId);
    clearTimeout(request.timer);
    setPendingSendOffers(requests.current.size);
    if (failure) request.reject(failure);
    else request.resolve();
    return true;
  };
  const rejectOffers = (message: string) => {
    for (const id of requests.current.keys()) settleOffer(id, new Error(message));
  };
  const update = (id: string, patch: Partial<P2PTransfer>) => {
    const current = all.current.get(id);
    if (!current) return;
    all.current.set(id, { ...current, ...patch });
    setTransfers([...all.current.values()]);
    setOffers([...all.current.values()].filter(t => t.direction === "receiving" && t.status === "offered"));
  };
  const appendNote = (id: string, note: P2PEncryptedNote) => {
    const current = all.current.get(id);
    if (!current) return;
    const notes = [...(current.notes ?? []), note].slice(-50);
    update(id, { notes });
  };
  const patchNote = (id: string, noteId: string, patch: Partial<P2PEncryptedNote>) => {
    const current = all.current.get(id);
    if (!current?.notes) return;
    update(id, {
      notes: current.notes.map(note => note.id === noteId ? { ...note, ...patch } : note),
    });
  };
  const transmit = (message: unknown) => {
    if (ws.current?.readyState !== WebSocket.OPEN) throw new Error("P2P signaling is disconnected");
    ws.current.send(JSON.stringify(message));
  };
  /**
   * An accepted file handover broke. Tell the server so the Delivery Agent can
   * re-offer it (a limited number of times; the recipient must accept again).
   * The sender keeps the chosen file locally until the retry or a final cancel.
   */
  const handoverFailed = (id: string, reason: string, file?: File) => {
    const transfer = all.current.get(id);
    if (!transfer || transfer.kind === "note" || isP2PNoteOnlyInfo(transfer.file) || ws.current?.readyState !== WebSocket.OPEN) {
      fail(id, reason); return;
    }
    connections.current.get(id)?.close(); connections.current.delete(id);
    clearPqTransferState(id);
    // Closing the connection released the file; the sender keeps it for the re-offer.
    if (file) files.current.set(id, file);
    failureReasons.current.set(id, reason);
    update(id, { status: "failed", reconnecting: false, error: `${reason}. Waiting for the Delivery Agent to re-offer it.` });
    try { transmit({ type: "failed", id }); } catch { fail(id, reason, false); }
  };
  const fail = (id: string, reason: string, notify = true) => {
    connections.current.get(id)?.close(); connections.current.delete(id); files.current.delete(id);
    clearPqTransferState(id);
    update(id, { status: "failed", reconnecting: false, error: reason });
    if (notify && ws.current?.readyState === WebSocket.OPEN) transmit({ type: "cancel", id });
  };
  const connect = (
    id: string, file?: File, pq?: P2PPqSenderConfig | P2PPqReceiverConfig, noteOnly = false,
    contentChannels?: P2PContentChannelMode,
    adaptiveFec?: boolean,
  ) => {
    const transfer = all.current.get(id)!;
    if (connections.current.size >= P2P_MAX_ACTIVE) throw new Error("Finish a current transfer before connecting another");
    if (typeof RTCPeerConnection === "undefined") throw new Error("This browser does not support WebRTC file transfer");
    const currentRelay = relay.current && relay.current.expiresAt > Date.now() + 60_000 ? relay.current : null;
    const connection = new P2PFileConnection({
      id, file, info: transfer.file, pq, noteOnly,
      ...(pq && contentChannels ? { contentChannels } : {}),
      ...(!noteOnly && adaptiveFec !== undefined ? { adaptiveFec } : {}),
      ...(!noteOnly && adaptiveFec && peerLaneHardening.current.has(id) ? { laneHardening: true } : {}),
      ...(currentRelay ? { relayIceServers: currentRelay.iceServers } : {}),
      signal: signal => {
        try { transmit({ type: "signal", id, signal }); }
        catch {
          // Once bytes are already flowing over the WebRTC data channel, a late
          // trickle ICE candidate must not abort the active transfer if signaling
          // briefly dropped (e.g. mobile app switch).
          if (all.current.get(id)?.status !== "transferring") fail(id, "Signaling disconnected");
        }
      },
      reconnecting: reconnecting => update(id, { reconnecting }),
      // Both callbacks fire for every 16 KiB chunk. Re-rendering each time competes
      // with sealing and sending on the main thread, so only visible changes render.
      progress: progress => {
        const shown = all.current.get(id);
        if (shown?.status === "transferring" && !shown.reconnecting
          && Math.floor(shown.progress) === Math.floor(progress)) return;
        update(id, { status: "transferring", progress, reconnecting: false });
      },
      integrity: integrity => update(id, { integrity }),
      pqState: pqState => {
        // Reported after every received chunk, usually unchanged.
        if (JSON.stringify(all.current.get(id)?.pq) === JSON.stringify(pqState)) return;
        update(id, { pq: pqState });
      },
      telemetry: telemetry => update(id, { telemetry }),
      fecState: fec => {
        const shown = all.current.get(id)?.fec;
        if (shown && shown.mode === fec.mode && shown.paritySymbols === fec.paritySymbols
          && shown.correctedSymbolErrors === fec.correctedSymbolErrors
          && shown.correctedErasures === fec.correctedErasures
          && shown.hammingCorrectedBits === fec.hammingCorrectedBits) return;
        update(id, { fec });
      },
      notesFinalizing: () => update(id, { notesFinalizing: true }),
      onMessage: (text, meta) => {
        appendNote(id, {
          id: meta.envelopeId,
          direction: "received",
          text,
          status: "verified",
          epoch: meta.epoch,
          counter: meta.counter,
          envelopeId: meta.envelopeId,
          receiptId: meta.receiptId,
        });
      },
      noteReceived: () => {
        update(id, { status: "complete", progress: 100, reconnecting: false });
        try { transmit({ type: "received", id }); } catch { setError("Encrypted note received, but sender acknowledgement could not be delivered"); }
      },
      pqCompleted: () => {
        connections.current.delete(id);
        files.current.delete(id);
        clearPqTransferState(id);
        update(id, { status: "complete", progress: 100, reconnecting: false });
      },
      received: (blob, merkle) => {
        const url = URL.createObjectURL(blob);
        urls.current.set(id, url);
        downloads.current.set(id, blob);
        update(id, { status: "complete", progress: 100, reconnecting: false, downloadUrl: url, merkle,
          integrity: merkle ? "SHA-256 + Merkle" : "SHA-256" });
        try { transmit({ type: "received", id }); } catch { setError("File received, but sender acknowledgement could not be delivered"); }
      },
      failed: reason => handoverFailed(id, reason, file),
      closed: () => {
        connections.current.delete(id);
        files.current.delete(id);
        clearPqTransferState(id);
      },
    });
    connections.current.set(id, connection);
    update(id, { status: "connecting", reconnecting: false });
    return connection;
  };
  useEffect(() => {
    if (!user) return;
    let disposed = false;
    let activeSocket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    let policyRejected = false;
    const url = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/p2p-files`;

    function openSocket() {
      if (disposed || activeSocket) return;
      policyRejected = false;
      setConnecting(true);
      let socket: WebSocket;
      try { socket = new WebSocket(url); }
      catch {
        setConnecting(false); setError("P2P signaling did not become ready. Try Reconnect.");
        return;
      }
      activeSocket = socket;
      let readyAt: number | null = null;
      let localAddress: string | null = null;
      let messages = Promise.resolve();
      const isCurrent = () => !disposed && activeSocket === socket;
      const disconnect = (code: number) => {
        if (!isCurrent()) return;
        activeSocket = null;
        ws.current = null;
        clearTimeout(readyTimer);
        setConnected(false);
        for (const transfer of all.current.values()) {
          // Already-transferring WebRTC data channels no longer need signaling;
          // let them finish while the signaling socket reconnects in the background.
          if (transfer.status === "offered" || transfer.status === "connecting") {
            fail(transfer.id, "Signaling disconnected. Start a new transfer after reconnecting.", false);
          }
        }
        rejectOffers("The connection dropped before we could confirm your offer. Reconnect before retrying.");
        // An authentication/policy rejection must not start a retry loop.
        if (code === 1008) {
          policyRejected = true;
          setConnecting(false);
          setError("The server could not verify this P2P session or closed it under a signaling policy. Try Reconnect; if it repeats, refresh to check your sign-in.");
          return;
        }
        const status = readyAt === null ? "P2P signaling did not become ready." : "P2P signaling disconnected.";
        if (readyAt !== null && Date.now() - readyAt >= STABLE_CONNECTION_MS) retries = 0;
        const delay = RETRY_DELAYS_MS[retries];
        if (delay !== undefined) {
          retries++;
          setConnecting(true);
          setError(`${status} Trying to reconnect…`);
          retryTimer = setTimeout(() => {
            retryTimer = undefined;
            openSocket();
          }, delay);
        } else {
          setConnecting(false);
          setError(`${status} Use Reconnect to try again.`);
        }
      };
      readyTimer = setTimeout(() => {
        if (!isCurrent() || readyAt !== null) return;
        disconnect(1006);
        socket.close();
      }, READY_TIMEOUT_MS);
      socket.onmessage = event => {
        messages = messages.then(async () => {
          if (!isCurrent()) return;
          const message = JSON.parse(event.data);
          if (message.type === "ready") {
            if (readyAt !== null) return;
            clearTimeout(readyTimer);
            readyAt = Date.now();
            localAddress = message.address;
            ws.current = socket;
            setError(null);
            setAddress(message.address); setMuted(message.muted); setConnected(true); setConnecting(false);
            return;
          }
          if (readyAt === null) return;
          if (message.type === "relay") {
            const parsed = parseRelayMessage(message);
            if (parsed) relay.current = parsed;
            return;
          }
          if (message.type === "settings") setMuted(message.muted);
          else if (message.type === "error") {
            if (message.requestId) settleOffer(message.requestId, new Error(message.message));
            else setError(message.message);
          } else if (message.type === "offer" || message.type === "offered") {
            const receiving = message.type === "offer";
            const retry = message.retry && typeof message.retry.of === "string" ? message.retry as { of: string; attempt: number; maxAttempts: number } : undefined;
            const request = receiving || retry ? undefined : requests.current.get(message.requestId);
            // A Delivery Agent re-offer replaces the failed transfer; the sender reuses the file it still holds.
            const previous = retry ? all.current.get(retry.of) : undefined;
            const retryFile = retry && !receiving ? files.current.get(retry.of) : undefined;
            if (!receiving && !request && !retryFile) { transmit({ type: "cancel", id: message.id }); return; }
            if (retry) {
              files.current.delete(retry.of);
              if (previous) { all.current.delete(retry.of); }
            }
            if (all.current.size >= 100) {
              if (receiving) transmit({ type: "decline", id: message.id });
              else transmit({ type: "cancel", id: message.id });
              setError("Transfer history is full; remove finished items or reopen the workspace");
              return;
            }
            const noteOnly = request?.noteOnly ?? isP2PNoteOnlyInfo(message.file);
            // Version 2 only when the sender also published a v2 key for the same device (spec v2 §8).
            const offeredV2 = receiving && Boolean(message.pqBundle) &&
              selectPqEnvelopeVersion({ localHasV2: true, peerV2Bundle: message.pqBundleV2 }) === 2 &&
              message.pqBundleV2.address === message.pqBundle.address;
            const transfer: P2PTransfer = {
              id: message.id, file: message.file, from: message.from ?? localAddress ?? "You",
              broadcast: message.broadcast, direction: receiving ? "receiving" : "sending",
              kind: noteOnly ? "note" : "file",
              status: "offered", progress: 0, peer: receiving ? message.from : message.peer,
              pqProtected: receiving ? Boolean(message.pqBundle) : true,
              ...(!noteOnly && (receiving ? message.adaptiveFec === P2P_ADAPTIVE_FEC_VERSION : true) ? { adaptiveFec: true } : {}),
              ...(retry ? { retry: { attempt: retry.attempt, maxAttempts: retry.maxAttempts } } : {}),
              ...(receiving && message.pqBundle ? {
                pq: offeredV2 ? {
                  version: 2 as const,
                  scheme: WLS_PQ_ENVELOPE_V2_SCHEMA,
                  kemScheme: WLS_PQ_V2_KEM_SCHEME,
                  status: "handshaking" as const,
                  peerAddress: message.pqBundleV2.address,
                  peerKemKeyId: message.pqBundleV2.kemKeyId,
                  epoch: 0,
                  ackedReceipts: 0,
                } : {
                  version: 1 as const,
                  scheme: WLS_PQ_ENVELOPE_SCHEMA,
                  kemScheme: WLS_PQ_KEM_SCHEME,
                  status: "handshaking" as const,
                  peerAddress: message.pqBundle.address,
                  peerKemKeyId: message.pqBundle.kemKeyId,
                  epoch: 0,
                  ackedReceipts: 0,
                },
              } : {}),
            };
            if (receiving && message.pqBundle) {
              peerPqBundles.current.set(message.id, message.pqBundle as PqDevicePublicBundle);
              if (offeredV2) peerPqBundlesV2.current.set(message.id, message.pqBundleV2 as PqV2DevicePublicBundle);
              if (message.contentChannels === P2P_CONTENT_CHANNELS_VERSION) peerContentChannels.current.add(message.id);
            }
            if (receiving && !noteOnly && message.adaptiveFec === P2P_ADAPTIVE_FEC_VERSION) {
              peerAdaptiveFec.current.add(message.id);
              if (message.laneHardening === P2P_LANE_HARDENING_VERSION) peerLaneHardening.current.add(message.id);
            }
            all.current.set(message.id, transfer);
            if (retryFile) files.current.set(message.id, retryFile);
            if (request) {
              request.tracked++;
              if (request.file) files.current.set(message.id, request.file);
              if (request.note) {
                const noteId = crypto.randomUUID();
                pendingNotes.current.set(message.id, { noteId, text: request.note });
                transfer.notes = [{ id: noteId, direction: "sent", text: request.note, status: "queued" }];
              }
            }
            update(message.id, {});
          } else if (message.type === "offer-result") {
            const succeeded = message.offered > 0 && (requests.current.get(message.requestId)?.tracked ?? 0) > 0;
            const current = settleOffer(message.requestId, succeeded ? undefined : new Error(
              message.reason ?? "No file offer could be kept open. Check transfer activity and try again.",
            ));
            if (current && succeeded && message.reason) setError(message.reason);
          } else if (message.type === "accept") {
            const transfer = all.current.get(message.id);
            const noteOnly = transfer?.kind === "note" || (transfer ? isP2PNoteOnlyInfo(transfer.file) : false);
            const file = files.current.get(message.id);
            if (!noteOnly && !file) { fail(message.id, "Source file is unavailable"); return; }
            const queuedNote = pendingNotes.current.get(message.id);
            if (noteOnly && !queuedNote) { fail(message.id, "Encrypted note is unavailable"); return; }
            try {
              const local = await ensurePqIdentity();
              if (!isCurrent()) return;
              let pqConfig: P2PPqSenderConfig;
              if (message.pqBundleV2 !== undefined || message.pqPrekeyV2 !== undefined) {
                // The recipient chose version 2: both v2 keys must be present.
                if (selectPqEnvelopeVersion({
                  localHasV2: true, peerV2Bundle: message.pqBundleV2, peerV2Prekey: message.pqPrekeyV2, requirePrekey: true,
                }) !== 2) {
                  fail(message.id, "Recipient sent incomplete version 2 encryption keys");
                  return;
                }
                pqConfig = {
                  localIdentity: local.v2,
                  peerBundle: message.pqBundleV2 as PqV2DevicePublicBundle,
                  peerPrekey: message.pqPrekeyV2 as PqV2SignedPrekeyPublic,
                };
              } else {
                const peerBundle = message.pqBundle as PqDevicePublicBundle | undefined;
                const peerPrekey = message.pqPrekey as PqSignedPrekeyPublic | undefined;
                if (!peerBundle || !peerPrekey) {
                  fail(message.id, "Recipient did not provide post-quantum ML-KEM-768 handshake keys");
                  return;
                }
                pqConfig = { localIdentity: local.v1, peerBundle, peerPrekey };
              }
              // Separate sealed channels only when the recipient advertised support too.
              const contentChannels: P2PContentChannelMode =
                message.contentChannels === P2P_CONTENT_CHANNELS_VERSION ? "agreed" : "peer-unsupported";
              const adaptiveFec = !noteOnly && message.adaptiveFec === P2P_ADAPTIVE_FEC_VERSION;
              if (adaptiveFec && message.laneHardening === P2P_LANE_HARDENING_VERSION) peerLaneHardening.current.add(message.id);
              const connection = connect(message.id, noteOnly ? undefined : file, pqConfig, noteOnly, contentChannels, adaptiveFec);
              if (queuedNote) {
                pendingNotes.current.delete(message.id);
                patchNote(message.id, queuedNote.noteId, { status: "sending" });
                void connection.sendEncryptedMessage(queuedNote.text).then(
                  receipt => {
                    patchNote(message.id, queuedNote.noteId, {
                      status: "verified",
                      epoch: receipt.ackedEpoch,
                      counter: receipt.ackedCounter,
                      envelopeId: receipt.ackedEnvelopeId,
                      receiptId: receipt.receiptId,
                    });
                  },
                  err => {
                    patchNote(message.id, queuedNote.noteId, {
                      status: "failed",
                      error: err instanceof Error ? err.message : "Encrypted note delivery failed",
                    });
                  },
                );
              }
              await connection.start();
            } catch { if (isCurrent()) fail(message.id, "Unable to start peer transfer"); }
          } else if (message.type === "handover-failed") {
            // Both sides learn the handover broke and a limited retry is planned.
            const transfer = all.current.get(message.id);
            if (!transfer) return;
            const kept = files.current.get(message.id);
            connections.current.get(message.id)?.close(); connections.current.delete(message.id);
            clearPqTransferState(message.id);
            if (kept) files.current.set(message.id, kept);
            const localReason = failureReasons.current.get(message.id);
            failureReasons.current.delete(message.id);
            const cause = localReason ? `${localReason.replace(/\.$/, "")}. ` : "";
            update(message.id, { status: "failed", error: cause + (transfer.direction === "receiving"
              ? `Handover failed. A new offer will arrive shortly (retry ${message.attempt} of ${message.maxAttempts}); accept it to try again.`
              : `Handover failed. Re-offering automatically (retry ${message.attempt} of ${message.maxAttempts}); the recipient must accept again.`) });
          } else if (message.type === "signal") {
            await connections.current.get(message.id)?.signal(message.signal);
          } else if (message.type === "received") {
            const transfer = all.current.get(message.id);
            const connection = connections.current.get(message.id);
            if (
              !transfer ||
              transfer.status === "failed" ||
              transfer.status === "cancelled" ||
              transfer.status === "declined" ||
              transfer.status === "complete"
            ) {
              return;
            }
            if (transfer.pqProtected || transfer.pq) {
              // For PQ transfers, unsigned signaling `received` is never authoritative for
              // sender completion and must not close an open receiver data channel before
              // the final signed `-k` receipt finishes flushing.
              if (connection && !connection.acknowledged()) return;
              if (transfer.direction === "sending") return;
              connections.current.delete(message.id); files.current.delete(message.id);
              clearPqTransferState(message.id);
              return;
            }
            connection?.acknowledged();
            connections.current.delete(message.id); files.current.delete(message.id);
            clearPqTransferState(message.id);
            update(message.id, { status: "complete", progress: 100 });
          } else if (message.type === "cancel" || message.type === "decline") {
            connections.current.get(message.id)?.close();
            connections.current.delete(message.id); files.current.delete(message.id);
            clearPqTransferState(message.id);
            // A verified receiver keeps its completed download even if the
            // acknowledgement connection closes immediately afterward.
            const localReason = failureReasons.current.get(message.id);
            failureReasons.current.delete(message.id);
            if (all.current.get(message.id)?.status !== "complete") {
              update(message.id, { status: message.type === "decline" ? "declined" : "cancelled",
                error: localReason && message.reason ? `${localReason.replace(/\.$/, "")}. ${message.reason}` : message.reason });
            }
          }
        }).catch(() => { if (isCurrent()) setError("Invalid or interrupted P2P signaling"); });
      };
      socket.onclose = event => disconnect(event.code);
    }
    reconnectRef.current = () => {
      if (disposed || activeSocket || retryTimer !== undefined) return;
      retries = 0;
      policyRejected = false;
      setError(null);
      openSocket();
    };
    const onVisibilityChange = () => {
      if (disposed || document.visibilityState !== "visible" || activeSocket || policyRejected) return;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      retries = 0;
      openSocket();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    setError(null);
    openSocket();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearTimeout(retryTimer); clearTimeout(readyTimer);
      reconnectRef.current = null;
      const socket = activeSocket;
      activeSocket = null; ws.current = null;
      socket?.close();
      for (const connection of connections.current.values()) connection.close();
      for (const url of urls.current.values()) URL.revokeObjectURL(url);
      for (const prekey of localPqPrekeys.current.values()) wipeP2PPqSecrets(null, prekey);
      rejectOffers("The P2P workspace closed before the offer was confirmed.");
      connections.current.clear(); all.current.clear(); files.current.clear(); urls.current.clear();
      downloads.current.clear(); peerPqBundles.current.clear(); localPqPrekeys.current.clear();
      peerContentChannels.current.clear();
      peerAdaptiveFec.current.clear();
      peerLaneHardening.current.clear();
      pendingNotes.current.clear();
      pqIdentityPromise.current = null;
      setOffers([]); setTransfers([]); setConnected(false); setConnecting(false); setAddress(null); setPendingSendOffers(0);
    };
  }, [user?.id]);

  return {
    connected, connecting, address, broadcastMuted, offers, transfers, error, pendingSendOffers,
    reconnect: () => reconnectRef.current?.(),
    async verifyChunk(id: string, index: number) {
      const transfer = all.current.get(id), blob = downloads.current.get(id);
      if (!transfer?.merkle || !blob || transfer.status !== "complete") throw new Error("No verified Merkle download");
      const receipt = transfer.merkle;
      const proof = merkleProof(receipt, blob.size, index);
      const chunk = new Uint8Array(await blob.slice(index * MERKLE_CHUNK_BYTES, (index + 1) * MERKLE_CHUNK_BYTES).arrayBuffer());
      // A removed/replaced transfer must not receive an old asynchronous result.
      if (downloads.current.get(id) !== blob || all.current.get(id)?.merkle !== receipt) return false;
      const passed = verifyExperimentalChunk(chunk, index, blob.size, proof, receipt.root);
      update(id, { chunkCheck: { index, passed } });
      return passed;
    },
    async setBroadcastMuted(muted: boolean) {
      try {
        const response = await fetch("/api/p2p/files/settings", {
          method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ muted }),
        });
        if (!response.ok) throw new Error("Unable to save broadcast preference");
        setMuted((await response.json()).muted);
      } catch (cause) { setError((cause as Error).message); throw cause; }
    },
    async sendFile(file: File, recipient: string | null, initialNote?: string) {
      if (file.size > P2P_MAX_FILE_BYTES) throw new Error("Files are limited to 256 MiB per transfer");
      if (all.current.size >= 100) throw new Error("Transfer history is full. Remove finished items before sending.");
      if (requests.current.size >= 10) throw new Error("Too many pending offers");
      const trimmedNote = initialNote?.trim() ?? "";
      if (trimmedNote.length > P2P_MAX_NOTE_CHARS) {
        throw new Error(`Encrypted notes are limited to ${P2P_MAX_NOTE_CHARS} characters`);
      }
      const requestId = crypto.randomUUID();
      const target = recipient === null ? null : recipient.trim();
      if (target === "") throw new Error("Enter an exact recipient wave address");
      setError(null);
      const local = await ensurePqIdentity();
      const pqBundle = toPqPublicBundle(local.v1);
      const pqBundleV2 = toPqV2PublicBundle(local.v2);
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          settleOffer(requestId, new Error("The server didn’t confirm your offer. Check with the recipient before trying again."));
        }, OFFER_RESPONSE_TIMEOUT_MS);
        requests.current.set(requestId, {
          file,
          ...(trimmedNote ? { note: trimmedNote } : {}),
          tracked: 0,
          timer,
          resolve,
          reject,
        });
        setPendingSendOffers(requests.current.size);
        try { transmit({ type: "offer", requestId, recipient: target, file: { name: file.name, size: file.size, type: file.type }, pqBundle, pqBundleV2,
          adaptiveFec: P2P_ADAPTIVE_FEC_VERSION,
          laneHardening: P2P_LANE_HARDENING_VERSION,
          contentChannels: P2P_CONTENT_CHANNELS_VERSION }); }
        catch (cause) { settleOffer(requestId, cause instanceof Error ? cause : new Error("Could not send the offer.")); }
      });
    },
    async sendStandaloneNote(recipient: string, message: string) {
      const trimmedNote = message.trim();
      if (!trimmedNote) throw new Error("Enter a short note before sending");
      if (trimmedNote.length > P2P_MAX_NOTE_CHARS) {
        throw new Error(`Encrypted notes are limited to ${P2P_MAX_NOTE_CHARS} characters`);
      }
      const target = recipient.trim();
      if (!target) throw new Error("Enter an exact recipient wave address");
      if (all.current.size >= 100) throw new Error("Transfer history is full. Remove finished items before sending.");
      if (requests.current.size >= 10) throw new Error("Too many pending offers");
      setError(null);
      const local = await ensurePqIdentity();
      const pqBundle = toPqPublicBundle(local.v1);
      const pqBundleV2 = toPqV2PublicBundle(local.v2);
      const requestId = crypto.randomUUID();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          settleOffer(requestId, new Error("The server didn’t confirm your offer. Check with the recipient before trying again."));
        }, OFFER_RESPONSE_TIMEOUT_MS);
        requests.current.set(requestId, {
          note: trimmedNote,
          noteOnly: true,
          tracked: 0,
          timer,
          resolve,
          reject,
        });
        setPendingSendOffers(requests.current.size);
        try {
          transmit({
            type: "offer",
            requestId,
            recipient: target,
            file: { name: P2P_NOTE_LABEL, size: 0, type: P2P_NOTE_MIME },
            pqBundle,
            pqBundleV2,
            contentChannels: P2P_CONTENT_CHANNELS_VERSION,
          });
        } catch (cause) {
          settleOffer(requestId, cause instanceof Error ? cause : new Error("Could not send the encrypted note offer."));
        }
      });
    },
    async sendNote(id: string, message: string) {
      const trimmed = message.trim();
      if (!trimmed) throw new Error("Enter a short note before sending");
      if (trimmed.length > P2P_MAX_NOTE_CHARS) {
        throw new Error(`Encrypted notes are limited to ${P2P_MAX_NOTE_CHARS} characters`);
      }
      const transfer = all.current.get(id);
      const connection = connections.current.get(id);
      if (!transfer || !connection || !["connecting", "transferring"].includes(transfer.status)) {
        throw new Error("Encrypted notes can only be sent while an active PQ transfer is open");
      }
      if (transfer.kind === "note" || isP2PNoteOnlyInfo(transfer.file)) {
        throw new Error("Standalone note sessions deliver one encrypted note per session");
      }
      if (transfer.notesFinalizing) {
        throw new Error("Transfer is finalizing and can no longer accept new notes");
      }
      if (!transfer.pqProtected && !transfer.pq) {
        throw new Error("Encrypted notes require a post-quantum session");
      }
      const noteId = crypto.randomUUID();
      appendNote(id, { id: noteId, direction: "sent", text: trimmed, status: "sending" });
      try {
        const receipt = await connection.sendEncryptedMessage(trimmed);
        patchNote(id, noteId, {
          status: "verified",
          epoch: receipt.ackedEpoch,
          counter: receipt.ackedCounter,
          envelopeId: receipt.ackedEnvelopeId,
          receiptId: receipt.receiptId,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Encrypted note delivery failed";
        patchNote(id, noteId, { status: "failed", error: reason });
        throw err instanceof Error ? err : new Error(reason);
      }
    },
    async accept(id: string) {
      try {
        const transfer = all.current.get(id);
        if (!transfer || transfer.status !== "offered") return;
        const noteOnly = transfer.kind === "note" || isP2PNoteOnlyInfo(transfer.file);
        const reserved = [...all.current.values()].filter(t => t.direction === "receiving" &&
          (["connecting", "transferring"].includes(t.status) || !!t.downloadUrl)).reduce((sum, t) => sum + t.file.size, 0);
        if (reserved + transfer.file.size > P2P_MAX_FILE_BYTES) throw new Error("Receive memory limit reached; remove completed downloads before accepting more");
        if (transfer.broadcast && broadcastMuted) throw new Error("Unmute broadcasts before accepting");
        const peerBundle = peerPqBundles.current.get(id);
        if (noteOnly && !peerBundle) {
          throw new Error("Encrypted notes require a post-quantum session");
        }
        const peerBundleV2 = peerPqBundlesV2.current.get(id);
        // This device always advertises content channels; they are used only if the sender did too.
        const contentChannels: P2PContentChannelMode =
          peerContentChannels.current.has(id) ? "agreed" : "peer-unsupported";
        const adaptiveFec = !noteOnly && peerAdaptiveFec.current.has(id);
        const hardening = adaptiveFec && peerLaneHardening.current.has(id)
          ? { laneHardening: P2P_LANE_HARDENING_VERSION } : {};
        if (peerBundle && peerBundleV2) {
          // Both devices published a version 2 key: accept on X-Wing (spec v2 §8).
          const local = await ensurePqIdentity();
          const localPrekey = await generatePqV2SessionPrekey(local.v2);
          localPqPrekeys.current.set(id, localPrekey);
          connect(id, undefined, { localIdentity: local.v2, localPrekey, peerBundle: peerBundleV2 }, noteOnly, contentChannels, adaptiveFec);
          transmit({ type: "accept", id, pqBundleV2: toPqV2PublicBundle(local.v2), pqPrekeyV2: localPrekey.publicPrekey,
            ...(adaptiveFec ? { adaptiveFec: P2P_ADAPTIVE_FEC_VERSION } : {}), ...hardening,
            contentChannels: P2P_CONTENT_CHANNELS_VERSION });
        } else if (peerBundle) {
          const local = await ensurePqIdentity();
          const localPrekey = await generatePqSessionPrekey(local.v1);
          localPqPrekeys.current.set(id, localPrekey);
          connect(id, undefined, { localIdentity: local.v1, localPrekey, peerBundle }, noteOnly, contentChannels, adaptiveFec);
          transmit({ type: "accept", id, pqBundle: toPqPublicBundle(local.v1), pqPrekey: localPrekey.publicPrekey,
            ...(adaptiveFec ? { adaptiveFec: P2P_ADAPTIVE_FEC_VERSION } : {}), ...hardening,
            contentChannels: P2P_CONTENT_CHANNELS_VERSION });
        } else {
          connect(id, undefined, undefined, false, undefined, adaptiveFec);
          transmit({ type: "accept", id, ...(adaptiveFec ? { adaptiveFec: P2P_ADAPTIVE_FEC_VERSION } : {}), ...hardening });
        }
      } catch (cause) { fail(id, (cause as Error).message); setError((cause as Error).message); throw cause; }
    },
    decline(id: string) {
      try { clearPqTransferState(id); transmit({ type: "decline", id }); update(id, { status: "declined" }); }
      catch { setError("Unable to decline while disconnected"); }
    },
    cancel(id: string) {
      const status = all.current.get(id)?.status;
      connections.current.get(id)?.close(); connections.current.delete(id); files.current.delete(id);
      clearPqTransferState(id);
      const url = urls.current.get(id);
      if (url) { URL.revokeObjectURL(url); urls.current.delete(id); }
      downloads.current.delete(id);
      if (status && ["complete", "failed", "declined", "cancelled"].includes(status)) {
        all.current.delete(id);
        setTransfers([...all.current.values()]);
        return;
      }
      if (ws.current?.readyState === WebSocket.OPEN) transmit({ type: "cancel", id });
      update(id, { status: "cancelled", downloadUrl: undefined });
    },
  };
}
