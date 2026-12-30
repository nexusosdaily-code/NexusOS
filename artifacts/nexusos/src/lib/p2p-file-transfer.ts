import { sha256 } from "@noble/hashes/sha2.js";
import { P2P_CHUNK_BYTES, P2P_READ_BYTES, P2P_MAX_FILE_BYTES, P2P_MAX_NOTE_CHARS, type P2PFileInfo } from "@shared/p2p-files";
import { advertiseMerkle, supportsMerkle, IncrementalFileMerkle, validateMerkleReceipt, type MerkleReceipt } from "@shared/p2p-integrity";
import { MERKLE_MAX_BYTES } from "@shared/experimental-file-merkle";
import { boundedBinaryView } from "@shared/wls-binary-hash-host";
import {
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  createPqRatchetInitiator,
  type PqDeviceIdentity,
  type PqDevicePublicBundle,
  type PqSessionPrekey,
  type PqSignedPrekeyPublic,
} from "@shared/wls-pq-envelope";
import {
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_V2_KEM_SCHEME,
  createPqV2RatchetInitiator,
  type PqV2DeviceIdentity,
  type PqV2DevicePublicBundle,
  type PqV2SessionPrekey,
  type PqV2SignedPrekeyPublic,
} from "@shared/wls-pq-envelope-v2";
import {
  P2P_PQ_MAX_FRAME_BYTES,
  P2P_PQ_RECEIPT_WINDOW,
  applyP2PPqAck,
  createP2PPqAck,
  createP2PPqReplyAck,
  decodeP2PPqAckFrame,
  deriveP2PContentChannelSecret,
  encodeP2PPqAckFrame,
  openP2PPqPacket,
  openP2PPqReply,
  openP2PPqStopNotice,
  parsePqWireFrame,
  sealP2PPqChunk,
  sealP2PPqEnd,
  sealP2PPqMessage,
  sealP2PPqReply,
  sealP2PPqStopNotice,
  unwrapP2PPqContent,
  verifyP2PPqReplyAck,
  wipeP2PPqSecrets,
  type P2PContentChannelContext,
  type P2PPqEndPayload,
  type P2PPqReceipt,
  type P2PPqSession,
  type P2PPqSessionState,
  type P2PPqVerifiedReceipt,
} from "@shared/p2p-pq-framing";
import {
  P2P_CC_PEER_STOPPED_MESSAGE,
  P2PContentChannelDowngradeError,
  P2PContentChannelError,
  contentChannelsForTransfer,
  type P2PContentChannelMode,
} from "@shared/p2p-content-channels";
import {
  P2P_HERALD_DEFAULT_TIMEOUT_MS,
  extractWebRtcTelemetry,
  isP2PFecFrame,
  recommendP2PAdaptiveTelemetry,
  type P2PAdaptiveFecState,
  type P2PAdaptiveTelemetrySnapshot,
  type P2PFecFrameKind,
  type P2PSqueezingLevel,
} from "@shared/p2p-adaptive-telemetry-core";
import { HUB_LANE_IDS } from "@shared/wls-spectral-gap-v2";
import {
  Q51CheckpointLatch,
  Q51_CHECKPOINT_BYTES_PER_WORD,
  type Q51CheckpointRecord,
  type Q51CheckpointStore,
} from "@shared/wls-spectral-gap-frames";
import {
  StandingWaveAckLatch,
  deriveChunkHilbertTuple,
  mirrorHilbertTuple,
  type StandingWaveLatchStats,
} from "@shared/wls-spectral-gap-tuples";
import { allowNativeMlDsa65Verifier } from "@shared/wls-ml-dsa-native";

type VerifiedPqReturnReceipt = P2PPqVerifiedReceipt;
import { openP2PIntegrityWorker } from "./p2p-integrity-worker";

export class FileAccumulator {
  private chunks: ArrayBuffer[] = [];
  private hash = sha256.create();
  private merkle?: IncrementalFileMerkle;
  receipt?: MerkleReceipt;
  bytes = 0;
  constructor(readonly file: P2PFileInfo) {
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > P2P_MAX_FILE_BYTES) throw new Error("Invalid file size");
  }
  enableMerkle() {
    if (this.bytes || this.merkle) throw new Error("Integrity mode already fixed");
    this.merkle = new IncrementalFileMerkle(this.file.size);
  }
  /** Seeds previously verified prefix chunks on a resumed transfer, failing closed on byte mismatch. */
  seedVerifiedPrefix(prefixChunks: readonly Uint8Array[], expectedBytes: number) {
    if (this.bytes !== 0) throw new Error("Cannot seed prefix into non-empty accumulator");
    let total = 0;
    for (const part of prefixChunks) {
      const copy = new Uint8Array(part);
      this.append(copy.buffer);
      total += copy.byteLength;
    }
    if (total !== expectedBytes) {
      throw new Error("Resumed prefix bytes do not match Q51 checkpoint boundary");
    }
  }
  append(chunk: ArrayBuffer) {
    const expected = Math.min(P2P_CHUNK_BYTES, this.file.size - this.bytes);
    const borrowed = boundedBinaryView(new Uint8Array(chunk));
    if (borrowed.byteLength === 0 || borrowed.byteLength !== expected) {
      throw new Error("Received file exceeds its declared size or chunk limit");
    }
    // Own the verified payload; caller reuse must not change a later download.
    const owned = new Uint8Array(borrowed);
    this.hash.update(owned);
    this.merkle?.update(owned);
    this.chunks.push(owned.buffer);
    this.bytes += owned.byteLength;
  }
  finish(digest: string, receipt?: unknown): Blob {
    const actual = Array.from(this.hash.digest(), value => value.toString(16).padStart(2, "0")).join("");
    if (this.bytes !== this.file.size || digest !== actual) throw new Error("File integrity check failed");
    if (this.merkle) {
      const expected = validateMerkleReceipt(receipt, this.file.size), actual = this.merkle.finish();
      if (actual.root !== expected.root || actual.leaves.some((hash, i) => hash !== expected.leaves[i])) {
        throw new Error("Merkle chunk integrity check failed");
      }
      this.receipt = expected;
    } else if (receipt !== undefined) throw new Error("Unnegotiated Merkle receipt");
    const blob = new Blob(this.chunks, { type: this.file.type || "application/octet-stream" });
    this.chunks = [];
    return blob;
  }
  clear() { this.chunks = []; this.hash.destroy(); this.merkle?.clear(); this.receipt = undefined; }
}

/**
 * One envelope version per transfer: version 1 (ML-KEM-768, hex) or version 2
 * (X-Wing, base64url). Version 2 is used only when both devices published a v2 key.
 */
export type P2PPqSenderConfig =
  | { localIdentity: PqDeviceIdentity; peerBundle: PqDevicePublicBundle; peerPrekey: PqSignedPrekeyPublic; receiptWindow?: number }
  | { localIdentity: PqV2DeviceIdentity; peerBundle: PqV2DevicePublicBundle; peerPrekey: PqV2SignedPrekeyPublic; receiptWindow?: number };

export type P2PPqReceiverConfig =
  | { localIdentity: PqDeviceIdentity; localPrekey: PqSessionPrekey; peerBundle: PqDevicePublicBundle; receiptWindow?: number }
  | { localIdentity: PqV2DeviceIdentity; localPrekey: PqV2SessionPrekey; peerBundle: PqV2DevicePublicBundle; receiptWindow?: number };

function pqConfigVersion(pq: P2PPqSenderConfig | P2PPqReceiverConfig): 1 | 2 {
  return pq.peerBundle.schema === "WLS_PQ_DEVICE_BUNDLE/2" ? 2 : 1;
}

type Options = {
  id: string; info: P2PFileInfo; file?: File;
  /** When true, runs a standalone ML-KEM-768 + ML-DSA-65 encrypted note session without file bytes. */
  noteOnly?: boolean;
  signal: (signal: RTCSessionDescriptionInit | RTCIceCandidateInit) => void;
  progress: (percent: number) => void;
  received: (blob: Blob, receipt?: MerkleReceipt) => void;
  noteReceived?: () => void;
  failed: (message: string) => void;
  /** Let the browser recover the existing channel from a temporary disconnection. */
  reconnecting?: (waiting: boolean) => void;
  integrity?: (mode: "SHA-256" | "SHA-256 + Merkle") => void;
  /** Post-quantum E2E session config (`WLS_PQ_ENVELOPE/1` ML-KEM-768 or `WLS_PQ_ENVELOPE/2` X-Wing, + ML-DSA-65). */
  pq?: P2PPqSenderConfig | P2PPqReceiverConfig;
  pqState?: (state: P2PPqSessionState) => void;
  /**
   * Content channels (docs/p2p-content-channels-v1-spec.md). "agreed": both devices advertised
   * support, so file pieces, notes and control frames are each sealed in their own channel.
   * "peer-unsupported": this device advertised support but the peer did not; today's format runs.
   * Absent: not negotiated (unchanged behaviour).
   */
  contentChannels?: P2PContentChannelMode;
  pqCompleted?: (receipt: VerifiedPqReturnReceipt) => void;
  notesFinalizing?: () => void;
  onMessage?: (message: string, meta: { epoch: number; counter: number; envelopeId: string; receiptId?: string }) => void;
  /** Test/embedder seams; production uses the real browser worker and WebRTC. */
  createPeer?: () => RTCPeerConnection;
  /** Short-lived TURN relay servers from signaling; used only when no direct path works. */
  relayIceServers?: RTCIceServer[];
  /** Live WebRTC link telemetry + adaptive GF(2^41) Reed-Solomon parity recommendation. */
  telemetry?: (snapshot: P2PAdaptiveTelemetrySnapshot) => void;
  /** Sampling interval for WebRTC getStats() telemetry (ms). Defaults to 2000 ms. */
  telemetryIntervalMs?: number;
  /**
   * Optional negotiated adaptive GF(2^41) Reed-Solomon parity recovery.
   * Defaults to off (frozen 16 KiB wire format) when absent or false.
   */
  adaptiveFec?: boolean;
  /** Both peers advertised lane-bound stripes; only honoured together with adaptiveFec. */
  laneHardening?: boolean;
  /** Live negotiated FEC status and cumulative recovered error/erasure telemetry. */
  fecState?: (state: P2PAdaptiveFecState) => void;
  /**
   * Optional Phase 4 standing-wave bidirectional ack-latch (#11) & bounded
   * ordered lossless sliding window (#12) for out-of-order / duplicate recovery.
   */
  standingWaveWindow?: { windowSize?: number };
  /** Optional persistent Q51 checkpoint store (#29) for resumable transfers. */
  checkpointStore?: Q51CheckpointStore;
  /** Optional verified Q51 checkpoint (#29) to resume from instead of restarting at zero. */
  resumeFromCheckpoint?: Q51CheckpointRecord;
  /** Previously verified prefix chunks matching `resumeFromCheckpoint.verifiedBytes` (receiver resume). */
  resumePrefixChunks?: readonly Uint8Array[];
  /** Invoked whenever a verified Q51 checkpoint boundary is persisted. */
  onCheckpoint?: (checkpoint: Q51CheckpointRecord) => void;
  /**
   * Optional Phase 6 heralded Q51 session commit (#28). When enabled, both peers
   * exchange and verify a compact Q51 session commitment before allocating bulk
   * transfer buffers or integrity workers, failing closed cleanly on dead routes
   * or parameter mismatches.
   */
  heraldCommit?: boolean | {
    timeoutMs?: number;
    blindRelayCoding?: boolean;
    squeezingLevel?: P2PSqueezingLevel;
  };
  /** Invoked when the Phase 6 Q51 heralded session commit succeeds or fails closed. */
  onHeraldCommit?: (result: {
    verified: boolean;
    jointSessionCommitHex?: string;
    rttMs?: number;
    reason?: string;
  }) => void;
  createIntegrity?: typeof openP2PIntegrityWorker;
  merkle?: boolean;
  closed?: () => void;
};
const RECONNECT_GRACE_MS = 12_000;
/** Upper bound on how long the recipient waits for its stop notice to leave before closing. */
const STOP_NOTICE_FLUSH_MS = 2_000;
/** Errors from encryption, signature or receipt checks (shown as a security failure). */
const PQ_SECURITY_ERROR = /post-quantum|signature|receipt|prekey|bundle|ML-KEM|X-Wing|AES-256-GCM|sealed channel/i;
/** Keeps the real reason on the card: a short, single-line local error message. */
function interruptionDetail(err: unknown): string {
  const text = err instanceof Error ? err.message.replace(/\s+/g, " ").trim() : "";
  return text && text.length <= 120 ? ` (${text})` : "";
}

/** Validates a signaling "relay" message: short-lived TURN credentials, bounded and well-formed. */
export function parseRelayMessage(message: unknown): { iceServers: RTCIceServer[]; expiresAt: number } | null {
  const { iceServers, expiresAt } = (message ?? {}) as { iceServers?: unknown; expiresAt?: unknown };
  if (!Array.isArray(iceServers) || iceServers.length === 0 || iceServers.length > 8 ||
      typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const servers: RTCIceServer[] = [];
  for (const entry of iceServers) {
    if (!entry || typeof entry !== "object") return null;
    const { urls, username, credential } = entry as Record<string, unknown>;
    if (!Array.isArray(urls) || !urls.length || urls.length > 12 ||
        !urls.every(url => typeof url === "string" && url.length <= 300 && /^(stun|turns?):/i.test(url))) return null;
    if ((username !== undefined && typeof username !== "string") || (credential !== undefined && typeof credential !== "string")) return null;
    servers.push({ urls: urls as string[], ...(username ? { username: username as string } : {}), ...(credential ? { credential: credential as string } : {}) });
  }
  return { iceServers: servers, expiresAt };
}

function isSenderPq(pq: P2PPqSenderConfig | P2PPqReceiverConfig): pq is P2PPqSenderConfig {
  return "peerPrekey" in pq;
}

/** Reliable ordered DTLS data channel, with optional WLS_PQ_ENVELOPE/1 E2E encryption, bounded chunks, and backpressure. */
export class P2PFileConnection {
  private pc: RTCPeerConnection;
  private dc?: RTCDataChannel;
  private accumulator?: FileAccumulator;
  private candidates: RTCIceCandidateInit[] = [];
  private ended = false;
  private verified = false;
  private timer?: ReturnType<typeof setTimeout>;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private telemetryTimer?: ReturnType<typeof setInterval>;
  private highWaterBytes = 256 * 1024;
  private pathRetryCount = 0;
  private fecNegotiated = false;
  private currentParitySymbols = 2;
  private fecBlocksProcessed = 0;
  private fecBlocksRecovered = 0;
  private fecCorrectedSymbolErrors = 0;
  private fecCorrectedErasures = 0;
  private fecHammingCorrectedBits = 0;
  private fecExpectedChunk = 0;
  private standingWaveLatch: StandingWaveAckLatch | null = null;
  private standingWaveWindowSize = 0;
  private fecReorderWindow = new Map<number, Uint8Array>();
  private checkpointLatch: Q51CheckpointLatch | null = null;
  private resumeStartChunkIndex = 0;
  private pendingResumePrefixChunks?: readonly Uint8Array[];
  private pendingResumeVerifiedBytes = 0;
  private heraldEnabled = false;
  private heraldTimeoutMs = P2P_HERALD_DEFAULT_TIMEOUT_MS;
  private heraldBlindRelayCoding = false;
  private heraldSqueezingLevel: P2PSqueezingLevel = 1;
  private heraldCommitted = false;
  private heraldCommitDigest?: string;
  private heraldPending: {
    commit: import("@shared/wls-spectral-resilience").Q51HeraldCommit;
    timer: ReturnType<typeof setTimeout>;
    resolve: () => void;
    reject: (error: Error) => void;
  } | null = null;
  private fecCodecPromise?: Promise<typeof import("@shared/p2p-adaptive-telemetry")>;
  private fecAssembly: {
    kind: P2PFecFrameKind;
    chunkIndex: number;
    stripeCount: number;
    nextStripe: number;
    parts: Uint8Array[];
    totalBytes: number;
  } | null = null;
  private inbound = Promise.resolve();
  private merkle = false;
  private descriptionSeen = false;
  private hashing?: Awaited<ReturnType<typeof openP2PIntegrityWorker>>;
  private abortHash = new AbortController();
  private pqSession: P2PPqSession | null = null;
  /** Per-session content-channel secret ("agreed" mode only). */
  private ccSecret: Uint8Array | null = null;
  private pqExpectedChunk = 0;
  private pqAckedReceipts = 0;
  private pqUnconfirmedReceipts = 0;
  private pqLastReceiptId?: string;
  private pqFinalVerified = false;
  private pqSendingFile = false;
  private pqNotesClosed = false;
  private pqDirectSendChain: Promise<void> = Promise.resolve();
  private pqSeenReplyEnvelopeIds = new Set<string>();
  private pqPendingNotes: Array<{
    message: string;
    resolve: (receipt: VerifiedPqReturnReceipt) => void;
    reject: (error: Error) => void;
  }> = [];
  private pqPendingAck: {
    expectFinal: boolean;
    expectedEnvelopeId: string;
    resolve: (receipt: VerifiedPqReturnReceipt) => void;
    reject: (error: Error) => void;
  } | null = null;
  constructor(private options: Options) {
    if (options.noteOnly && options.file) throw new Error("Standalone note sessions cannot attach a file");
    if (options.noteOnly && !options.pq) throw new Error("Standalone encrypted notes require a post-quantum session");
    if (!Number.isSafeInteger(options.info.size) || options.info.size < 0 || options.info.size > P2P_MAX_FILE_BYTES ||
        (options.file && options.file.size !== options.info.size)) throw new Error("Invalid source file size");
    // Frames from this peer may be verified with the runtime's built-in ML-DSA-65.
    // v1 bundles carry the public key as hex, v2 bundles as base64url.
    const peerKey = options.pq?.peerBundle.publicKey;
    if (peerKey) {
      allowNativeMlDsa65Verifier(pqConfigVersion(options.pq!) === 2
        ? Uint8Array.from(atob(peerKey.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))
        : Uint8Array.from(peerKey.match(/../g) ?? [], pair => parseInt(pair, 16)));
    }
    this.pc = options.createPeer?.() ?? new RTCPeerConnection({
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }, ...(options.relayIceServers ?? [])],
    });
    this.pc.onicecandidate = event => { if (event.candidate && !this.ended) options.signal(event.candidate.toJSON()); };
    this.pc.onconnectionstatechange = () => this.connectionChanged();
    this.pc.ondatachannel = event => {
      if (this.isInitiator() || this.dc || event.channel.label !== options.id) {
        event.channel.close(); this.fail("Unexpected file channel"); return;
      }
      this.attachChannel(event.channel);
    };
    if (!this.isInitiator() && !options.noteOnly) this.accumulator = new FileAccumulator(options.info);
    this.fecNegotiated = Boolean(options.adaptiveFec && !options.noteOnly);
    if (!options.noteOnly && (options.checkpointStore || options.resumeFromCheckpoint || options.onCheckpoint)) {
      this.checkpointLatch = new Q51CheckpointLatch({
        sessionId: options.id,
        subsystem: "p2p_file_transfer",
        laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
        totalBytes: options.info.size,
        store: options.checkpointStore,
        initialCheckpoint: options.resumeFromCheckpoint,
        parityState: {
          paritySymbols: this.fecNegotiated ? this.currentParitySymbols : 0,
          squeezingLevel: 1,
          windowSize: options.standingWaveWindow?.windowSize ?? 16,
        },
      });
      if (options.resumeFromCheckpoint) {
        const verified = this.checkpointLatch.snapshot();
        this.resumeStartChunkIndex = verified.verifiedChunkIndex;
        this.fecExpectedChunk = verified.verifiedChunkIndex;
        this.pqExpectedChunk = verified.verifiedChunkIndex;
        if (!this.isInitiator() && this.accumulator && verified.verifiedBytes > 0) {
          if (!options.resumePrefixChunks) {
            throw new Error("Receiver resume requires verified prefix chunks matching Q51 checkpoint");
          }
          let prefixTotal = 0;
          for (const part of options.resumePrefixChunks) prefixTotal += part.byteLength;
          if (prefixTotal !== verified.verifiedBytes) {
            throw new Error("Resumed prefix bytes do not match Q51 checkpoint boundary");
          }
          this.pendingResumePrefixChunks = options.resumePrefixChunks;
          this.pendingResumeVerifiedBytes = verified.verifiedBytes;
        }
      }
    }
    if (!options.noteOnly && options.standingWaveWindow) {
      const requested = options.standingWaveWindow.windowSize ?? 16;
      if (!Number.isSafeInteger(requested) || requested < 1 || requested > 128) {
        throw new Error("Invalid standing-wave sliding window size");
      }
      this.standingWaveWindowSize = requested;
      this.standingWaveLatch = new StandingWaveAckLatch({
        initialSettledIndex: this.resumeStartChunkIndex,
        maxInFlight: requested,
      });
    }
    if (!options.noteOnly && options.heraldCommit) {
      this.heraldEnabled = true;
      if (typeof options.heraldCommit === "object") {
        if (options.heraldCommit.timeoutMs !== undefined) {
          this.heraldTimeoutMs = Math.max(100, Math.min(60_000, Math.floor(options.heraldCommit.timeoutMs)));
        }
        this.heraldBlindRelayCoding = Boolean(options.heraldCommit.blindRelayCoding);
        this.heraldSqueezingLevel = options.heraldCommit.squeezingLevel ?? 1;
      }
    }
    if (!options.noteOnly && options.adaptiveFec !== undefined) {
      this.emitFecState();
    }
    if (options.pq) {
      this.emitPqState("handshaking");
    }
    this.touch();
  }
  private loadFecCodec() {
    if (!this.fecCodecPromise) {
      this.fecCodecPromise = import("@shared/p2p-adaptive-telemetry");
    }
    return this.fecCodecPromise;
  }
  private emitFecState() {
    this.options.fecState?.(Object.freeze({
      negotiated: this.fecNegotiated,
      mode: this.fecNegotiated ? "active" : "fallback",
      paritySymbols: this.fecNegotiated ? this.currentParitySymbols : 0,
      blocksProcessed: this.fecBlocksProcessed,
      blocksRecovered: this.fecBlocksRecovered,
      correctedSymbolErrors: this.fecCorrectedSymbolErrors,
      correctedErasures: this.fecCorrectedErasures,
      hammingCorrectedBits: this.fecHammingCorrectedBits,
    }));
  }
  private async ingestFecStripe(data: ArrayBuffer, expectedKind: P2PFecFrameKind): Promise<{ chunkIndex: number; bytes: Uint8Array } | null> {
    const codec = await this.loadFecCodec();
    const stripe = codec.decodeP2PFecStripe(data, { hardened: this.options.laneHardening === true });
    if (stripe.kind !== expectedKind) {
      throw new Error("Unexpected P2P FEC stripe kind");
    }
    this.currentParitySymbols = stripe.parityCount;
    this.fecBlocksProcessed += 1;
    const hadRecovery = stripe.correctedSymbolErrors > 0 || stripe.correctedErasures > 0 || stripe.hammingCorrectedBits > 0;
    if (hadRecovery) {
      this.fecBlocksRecovered += 1;
      this.fecCorrectedSymbolErrors += stripe.correctedSymbolErrors;
      this.fecCorrectedErasures += stripe.correctedErasures;
      this.fecHammingCorrectedBits += stripe.hammingCorrectedBits;
    }

    const maxAssembledBytes = expectedKind === 1 ? P2P_PQ_MAX_FRAME_BYTES : P2P_CHUNK_BYTES;
    if (stripe.stripeIndex === 0) {
      if (this.fecAssembly !== null) {
        throw new Error("Incomplete P2P FEC block before next chunk");
      }
      this.fecAssembly = {
        kind: expectedKind,
        chunkIndex: stripe.chunkIndex,
        stripeCount: stripe.stripeCount,
        nextStripe: 1,
        parts: [stripe.bytes],
        totalBytes: stripe.bytes.byteLength,
      };
    } else {
      const active = this.fecAssembly;
      if (
        !active ||
        active.kind !== expectedKind ||
        active.chunkIndex !== stripe.chunkIndex ||
        active.stripeCount !== stripe.stripeCount ||
        active.nextStripe !== stripe.stripeIndex
      ) {
        throw new Error("Out-of-order P2P FEC stripe");
      }
      active.parts.push(stripe.bytes);
      active.nextStripe += 1;
      active.totalBytes += stripe.bytes.byteLength;
    }

    const active = this.fecAssembly!;
    if (active.totalBytes > maxAssembledBytes) {
      this.fecAssembly = null;
      throw new Error("P2P FEC block exceeds frame size limit");
    }

    if (active.nextStripe < active.stripeCount) {
      if (hadRecovery) this.emitFecState();
      return null;
    }

    this.fecAssembly = null;
    let assembled: Uint8Array;
    if (active.parts.length === 1) {
      assembled = active.parts[0];
    } else {
      assembled = new Uint8Array(active.totalBytes);
      let off = 0;
      for (const part of active.parts) {
        assembled.set(part, off);
        off += part.byteLength;
      }
    }
    this.emitFecState();
    return { chunkIndex: active.chunkIndex, bytes: assembled };
  }
  private ccContext(): P2PContentChannelContext | undefined {
    const mode = this.options.contentChannels;
    if (!this.options.pq || !mode) return undefined;
    return mode === "agreed" ? { mode, secret: this.ccSecret } : { mode };
  }
  private async sendAck(receipt: P2PPqReceipt, final = false) {
    if (!this.pqSession) throw new Error("Unexpected post-quantum return receipt");
    const frame = await encodeP2PPqAckFrame({
      receipt, final, contentChannels: this.ccContext(), sessionId: this.pqSession.sessionId,
    });
    if (!this.ended && this.dc?.readyState === "open") this.dc.send(frame);
  }
  private isInitiator(): boolean {
    return Boolean(this.options.file) || (Boolean(this.options.noteOnly) && Boolean(this.options.pq && isSenderPq(this.options.pq)));
  }
  private emitPqState(status: P2PPqSessionState["status"]) {
    if (!this.options.pq) return;
    const v2 = pqConfigVersion(this.options.pq) === 2;
    this.options.pqState?.({
      version: v2 ? 2 : 1,
      scheme: v2 ? WLS_PQ_ENVELOPE_V2_SCHEMA : WLS_PQ_ENVELOPE_SCHEMA,
      kemScheme: v2 ? WLS_PQ_V2_KEM_SCHEME : WLS_PQ_KEM_SCHEME,
      status,
      peerAddress: this.options.pq.peerBundle.address,
      peerKemKeyId: this.pqSession?.peerKemKeyId ?? this.options.pq.peerBundle.kemKeyId,
      sessionId: this.pqSession?.sessionId,
      epoch: this.pqSession?.epoch ?? 0,
      ackedReceipts: this.pqAckedReceipts,
      ...(this.pqLastReceiptId ? { lastReceiptId: this.pqLastReceiptId } : {}),
      ...(this.pqUnconfirmedReceipts > 0 ? { unconfirmedReceipts: this.pqUnconfirmedReceipts } : {}),
      ...(this.options.contentChannels === "agreed"
        ? { contentChannels: "separate" as const, contentChannelList: contentChannelsForTransfer(Boolean(this.options.noteOnly)) }
        : this.options.contentChannels === "peer-unsupported" ? { contentChannels: "not-used" as const } : {}),
    });
  }
  private pqWindow(): number {
    const configured = this.options.pq?.receiptWindow;
    return configured && Number.isInteger(configured) && configured > 0 ? configured : P2P_PQ_RECEIPT_WINDOW;
  }
  private connectionChanged() {
    if (this.ended || this.verified) return;
    const state = this.pc.connectionState;
    const failure = this.options.reconnecting ? "Connection between the devices was lost. Delivery was not confirmed."
      : this.options.relayIceServers?.length
        ? "Couldn't connect the two devices, directly or through the relay. Check both are online, then try again."
        : "Couldn't connect the two devices directly. Some home Wi-Fi networks block this; try mobile data on one device.";
    if (state === "failed") {
      this.fail(failure);
    } else if (state === "disconnected") {
      if (!this.options.reconnecting) {
        this.fail(failure);
      } else if (this.reconnectTimer === undefined) {
        this.reconnectTimer = setTimeout(() => this.fail(failure), RECONNECT_GRACE_MS);
        this.options.reconnecting(true);
      }
    } else if (state === "connected" && this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
      this.pathRetryCount += 1;
      this.touch();
      this.options.reconnecting?.(false);
    }
  }
  private touch() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail("Transfer stalled or recipient is unreachable"), 60_000);
  }
  /**
   * `security` is true only when an encryption, signature or receipt check failed.
   * Connection problems end the encrypted session as "interrupted", not "failed".
   */
  private fail(message: string, security = false) {
    if (this.ended || this.verified) return;
    if (this.options.pq) this.emitPqState(security ? "failed" : "interrupted");
    this.close();
    this.options.failed(message);
  }
  async start() {
    if (!this.isInitiator()) return;
    this.attachChannel(this.pc.createDataChannel(this.options.id, { ordered: true }));
    const offer = await this.pc.createOffer();
    if (this.ended) return;
    await this.pc.setLocalDescription(offer);
    if (!this.ended) this.options.signal({ type: "offer", sdp:
      this.eligibleMerkle() ? advertiseMerkle(offer.sdp) : offer.sdp });
  }
  async signal(signal: RTCSessionDescriptionInit | RTCIceCandidateInit) {
    if (this.ended) return;
    try {
      if ("type" in signal) {
        if (this.descriptionSeen) throw new Error("Repeated session description");
        if ((this.isInitiator() && signal.type !== "answer") || (!this.isInitiator() && signal.type !== "offer")) {
          throw new Error("Unexpected session description");
        }
        this.descriptionSeen = true;
        this.merkle = this.eligibleMerkle() && supportsMerkle(signal.sdp);
        if (this.merkle) this.accumulator?.enableMerkle();
        if (this.pendingResumePrefixChunks && this.accumulator) {
          this.accumulator.seedVerifiedPrefix(this.pendingResumePrefixChunks, this.pendingResumeVerifiedBytes);
          this.pendingResumePrefixChunks = undefined;
        }
        await this.pc.setRemoteDescription(signal);
        for (const candidate of this.candidates.splice(0)) await this.pc.addIceCandidate(candidate);
        if (!this.isInitiator()) {
          const answer = await this.pc.createAnswer();
          await this.pc.setLocalDescription(answer);
          if (!this.ended) this.options.signal({ type: "answer", sdp:
            this.merkle ? advertiseMerkle(answer.sdp) : answer.sdp });
        }
      } else if (this.pc.remoteDescription) await this.pc.addIceCandidate(signal);
      else {
        if (this.candidates.length >= 128) throw new Error("Too many ICE candidates");
        this.candidates.push(signal);
      }
    } catch { this.fail("Unable to negotiate the peer connection"); }
  }
  private eligibleMerkle() { return !this.options.noteOnly && this.options.merkle !== false && this.options.info.size <= MERKLE_MAX_BYTES; }
  private async ensureSenderPqSession(): Promise<P2PPqSession> {
    if (this.pqSession) return this.pqSession;
    const pq = this.options.pq;
    if (!pq || !isSenderPq(pq)) {
      throw new Error("Post-quantum sender credentials are unavailable");
    }
    const session: P2PPqSession = pq.peerBundle.schema === "WLS_PQ_DEVICE_BUNDLE/2"
      ? await createPqV2RatchetInitiator(
        pq.localIdentity as PqV2DeviceIdentity, pq.peerBundle, pq.peerPrekey as PqV2SignedPrekeyPublic)
      : await createPqRatchetInitiator(
        pq.localIdentity as PqDeviceIdentity, pq.peerBundle, pq.peerPrekey as PqSignedPrekeyPublic);
    if (this.options.contentChannels === "agreed") this.ccSecret = await deriveP2PContentChannelSecret(session);
    this.pqSession = session;
    this.emitPqState("verified");
    return session;
  }
  private waitForPqAck(expectFinal: boolean, expectedEnvelopeId: string): Promise<VerifiedPqReturnReceipt> {
    if (this.ended || this.dc?.readyState !== "open") {
      return Promise.reject(new Error("Transfer closed before receiving post-quantum receipt"));
    }
    if (this.pqPendingAck) {
      return Promise.reject(new Error("Overlapping post-quantum receipt wait"));
    }
    return new Promise<VerifiedPqReturnReceipt>((resolve, reject) => {
      this.pqPendingAck = { expectFinal, expectedEnvelopeId, resolve, reject };
    });
  }
  private async dispatchEncryptedNoteNow(message: string, expectFinal = false): Promise<VerifiedPqReturnReceipt> {
    if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
    const session = await this.ensureSenderPqSession();
    const envelope = await sealP2PPqMessage(session, message, this.ccContext());
    const ackPromise = this.waitForPqAck(expectFinal, envelope.envelopeId);
    this.dc.send(JSON.stringify({ type: "pq-msg", envelope }));
    this.touch();
    return ackPromise;
  }
  private async flushPendingNotes(): Promise<void> {
    while (this.pqPendingNotes.length > 0) {
      const next = this.pqPendingNotes.shift()!;
      try {
        const receipt = await this.dispatchEncryptedNoteNow(next.message);
        next.resolve(receipt);
      } catch (err) {
        const error = err instanceof Error ? err : new Error("Encrypted note delivery failed");
        next.reject(error);
        throw error;
      }
    }
  }
  private async dispatchReceiverReplyNow(message: string): Promise<VerifiedPqReturnReceipt> {
    if (this.pqNotesClosed) {
      throw new Error("Transfer is finalizing and can no longer accept new notes");
    }
    if (this.ended || this.verified || this.dc?.readyState !== "open" || !this.pqSession) {
      throw new Error("Transfer closed");
    }
    const pq = this.options.pq;
    if (!pq || isSenderPq(pq)) {
      throw new Error("Post-quantum receiver credentials are unavailable");
    }
    const envelope = await sealP2PPqReply({
      localIdentity: pq.localIdentity,
      peerBundle: pq.peerBundle,
      sessionId: this.pqSession.sessionId,
      message,
      wdm: this.pqSession.baseWdm,
      oam: this.pqSession.baseOam,
      contentChannels: this.ccContext(),
    });
    if (this.pqNotesClosed) {
      throw new Error("Transfer is finalizing and can no longer accept new notes");
    }
    if (this.ended || this.verified || this.dc?.readyState !== "open") {
      throw new Error("Transfer closed");
    }
    const ackPromise = this.waitForPqAck(false, envelope.envelopeId);
    this.dc.send(JSON.stringify({ type: "pq-msg", envelope }));
    this.touch();
    return ackPromise;
  }
  private drainReceiverPendingNotes(): void {
    if (this.pqPendingNotes.length === 0 || !this.pqSession || this.ended || this.verified || this.pqNotesClosed) {
      return;
    }
    const run = this.pqDirectSendChain.then(async () => {
      while (this.pqPendingNotes.length > 0) {
        const next = this.pqPendingNotes.shift()!;
        try {
          const receipt = await this.dispatchReceiverReplyNow(next.message);
          next.resolve(receipt);
        } catch (err) {
          const error = err instanceof Error ? err : new Error("Encrypted note delivery failed");
          next.reject(error);
        }
      }
    });
    this.pqDirectSendChain = run.then(() => {}, () => {});
  }
  private async sendStandaloneNote(): Promise<void> {
    this.pqSendingFile = true;
    try {
      await this.pqDirectSendChain;
      await this.ensureSenderPqSession();
      const next = this.pqPendingNotes.shift();
      if (!next) return;
      this.pqNotesClosed = true;
      this.options.notesFinalizing?.();
      let receipt: VerifiedPqReturnReceipt;
      try {
        receipt = await this.dispatchEncryptedNoteNow(next.message, true);
        next.resolve(receipt);
      } catch (err) {
        const error = err instanceof Error ? err : new Error("Encrypted note delivery failed");
        next.reject(error);
        throw error;
      }
      this.options.pqCompleted?.(receipt);
      this.close();
    } finally {
      this.pqSendingFile = false;
    }
  }
  /** Sends an encrypted P2P message on H/+k with V/+k metadata and awaits the peer's signed -k receipt. */
  async sendEncryptedMessage(message: string): Promise<VerifiedPqReturnReceipt> {
    const trimmed = message.trim();
    if (!trimmed) throw new Error("Enter a short note before sending");
    if (trimmed.length > P2P_MAX_NOTE_CHARS) {
      throw new Error(`Encrypted notes are limited to ${P2P_MAX_NOTE_CHARS} characters`);
    }
    if (this.pqNotesClosed) {
      throw new Error("Transfer is finalizing and can no longer accept new notes");
    }
    if (this.ended || this.verified) throw new Error("Transfer closed");
    if (!this.options.pq) {
      throw new Error("Post-quantum session credentials are unavailable");
    }
    if (isSenderPq(this.options.pq)) {
      if (this.options.noteOnly) {
        this.pqNotesClosed = true;
        this.options.notesFinalizing?.();
        if (this.dc?.readyState !== "open") {
          return new Promise<VerifiedPqReturnReceipt>((resolve, reject) => {
            this.pqPendingNotes.push({ message: trimmed, resolve, reject });
          });
        }
        const run = this.pqDirectSendChain.then(async () => {
          const receipt = await this.dispatchEncryptedNoteNow(trimmed, true);
          this.options.pqCompleted?.(receipt);
          this.close();
          return receipt;
        });
        this.pqDirectSendChain = run.then(() => {}, () => {});
        return run;
      }
      // If file streaming is active or the channel is still opening for a sender file transfer,
      // queue the note so sendFile() drains it cleanly without overlapping pqPendingAck or ratchet state.
      if (this.pqSendingFile || (this.isInitiator() && this.dc?.readyState !== "open")) {
        return new Promise<VerifiedPqReturnReceipt>((resolve, reject) => {
          this.pqPendingNotes.push({ message: trimmed, resolve, reject });
        });
      }
      if (this.dc?.readyState !== "open") throw new Error("Transfer closed");
      const run = this.pqDirectSendChain.then(() => this.dispatchEncryptedNoteNow(trimmed));
      this.pqDirectSendChain = run.then(() => {}, () => {});
      return run;
    }
    if (this.options.noteOnly) {
      throw new Error("Standalone note sessions deliver one encrypted note per session");
    }
    // Receiver reply: queue until the data channel is open and the PQ session has bootstrapped,
    // then serialize replies on pqDirectSendChain so pqPendingAck never overlaps.
    if (!this.pqSession || this.dc?.readyState !== "open") {
      return new Promise<VerifiedPqReturnReceipt>((resolve, reject) => {
        this.pqPendingNotes.push({ message: trimmed, resolve, reject });
      });
    }
    const run = this.pqDirectSendChain.then(() => this.dispatchReceiverReplyNow(trimmed));
    this.pqDirectSendChain = run.then(() => {}, () => {});
    return run;
  }
  private attachChannel(dc: RTCDataChannel) {
    this.dc = dc; dc.binaryType = "arraybuffer"; dc.bufferedAmountLowThreshold = 64 * 1024;
    dc.onopen = () => {
      this.touch();
      this.startTelemetry();
      if (this.options.file) {
        void this.sendFile().catch(err => {
          const security = Boolean(this.options.pq) && err instanceof Error && PQ_SECURITY_ERROR.test(err.message);
          const message = security ? (err as Error).message
            : `${this.options.pq ? "Encrypted file transfer interrupted" : "File transfer interrupted"}${interruptionDetail(err)}`;
          this.fail(message, security);
        });
      } else if (this.options.noteOnly && this.isInitiator() && this.pqPendingNotes.length > 0) {
        void this.sendStandaloneNote().catch(err => {
          const security = err instanceof Error && PQ_SECURITY_ERROR.test(err.message);
          const message = security ? (err as Error).message : `Encrypted note interrupted${interruptionDetail(err)}`;
          this.fail(message, security);
        });
      }
    };
    dc.onerror = () => this.fail("Data channel failed");
    // Frames that arrived before the close (such as a stop notice) are handled first,
    // so their reason is shown instead of a bare "closed".
    dc.onclose = () => {
      void this.inbound.then(() => { if (!this.verified) this.fail("Peer closed the transfer"); else this.close(); });
    };
    dc.onmessage = event => {
      this.inbound = this.inbound.then(async () => {
        if (this.ended) return;
        if (this.verified) {
          // If the receiver sent a reply just before `pq-end` arrived, allow the sender's
          // ordered `pq-ack` for that reply to verify cleanly after file completion.
          if (this.options.pq && !this.isInitiator() && !this.options.noteOnly && this.pqPendingAck && typeof event.data === "string") {
            const frame = parsePqWireFrame(event.data);
            if (frame.type === "pq-ack" || frame.type === "pq-cc-ack") {
              this.touch();
              await this.handleReceiverReplyAck(frame);
            }
          }
          return;
        }
        this.touch();
        if (this.heraldEnabled) {
          if (typeof event.data === "string" && event.data.length <= 4096) {
            let parsedHerald: { type?: unknown; herald?: unknown; ack?: unknown } | null = null;
            if (event.data.includes('"q51-herald"') || event.data.includes('"q51-herald-ack"')) {
              try {
                const candidate = JSON.parse(event.data) as { type?: unknown; herald?: unknown; ack?: unknown };
                if (candidate && (candidate.type === "q51-herald" || candidate.type === "q51-herald-ack")) {
                  parsedHerald = candidate;
                }
              } catch {
                // Fall through to standard parser or fail-closed gate below.
              }
            }
            if (parsedHerald) {
              await this.handleHeraldInbound(parsedHerald);
              return;
            }
          }
          if (!this.heraldCommitted) {
            throw new Error("Bulk transfer frame rejected before Q51 heralded session commit");
          }
        }
        if (this.options.pq) {
          await this.handlePqInbound(event.data);
          return;
        }
        if (!this.accumulator) throw new Error("Unexpected incoming file bytes");
        if (typeof event.data === "string") {
          if (this.fecAssembly !== null || this.fecReorderWindow.size > 0) throw new Error("Incomplete P2P FEC block at transfer completion");
          if (event.data.length > (this.merkle ? 16_384 : 160)) throw new Error("Invalid completion message");
          const end = JSON.parse(event.data);
          if (end.type !== "end" || typeof end.sha256 !== "string") throw new Error("Missing file checksum");
          if (Object.keys(end).sort().join(",") !== (this.merkle ? "merkle,sha256,type" : "sha256,type")) throw new Error("Invalid completion fields");
          const blob = this.accumulator.finish(end.sha256, end.merkle);
          this.checkpointLatch?.clear();
          this.verified = true;
          if (this.timer) clearTimeout(this.timer);
          this.timer = setTimeout(() => this.close(), 60_000);
          this.options.received(blob, this.accumulator.receipt);
        } else {
          if (!(event.data instanceof ArrayBuffer)) throw new Error("Invalid binary chunk");
          if (this.fecNegotiated) {
            if (!isP2PFecFrame(event.data)) throw new Error("Expected negotiated P2P FEC frame");
            const assembled = await this.ingestFecStripe(event.data, 0);
            if (!assembled) return;
            if (this.standingWaveWindowSize > 0) {
              // Phase 4 (#11/#12): suppress duplicate chunks and reorder out-of-order arrivals within bounded window.
              if (assembled.chunkIndex < this.fecExpectedChunk || this.fecReorderWindow.has(assembled.chunkIndex)) {
                return;
              }
              if (assembled.chunkIndex >= this.fecExpectedChunk + this.standingWaveWindowSize) {
                throw new Error("Out-of-order P2P FEC chunk exceeds standing-wave sliding window");
              }
              this.fecReorderWindow.set(assembled.chunkIndex, new Uint8Array(assembled.bytes));
              while (this.fecReorderWindow.has(this.fecExpectedChunk)) {
                const idx = this.fecExpectedChunk;
                const nextBytes = this.fecReorderWindow.get(idx)!;
                this.fecReorderWindow.delete(idx);
                this.fecExpectedChunk += 1;
                const copy = new Uint8Array(nextBytes);
                this.accumulator.append(copy.buffer);
                this.recordVerifiedChunkState(idx, copy);
                this.options.progress(this.options.info.size ? this.accumulator.bytes / this.options.info.size * 100 : 0);
              }
            } else {
              if (assembled.chunkIndex !== this.fecExpectedChunk) throw new Error("Out-of-order P2P FEC chunk");
              const idx = this.fecExpectedChunk;
              this.fecExpectedChunk += 1;
              const copy = new Uint8Array(assembled.bytes);
              this.accumulator.append(copy.buffer);
              this.recordVerifiedChunkState(idx, copy);
              this.options.progress(this.options.info.size ? this.accumulator.bytes / this.options.info.size * 100 : 0);
            }
          } else {
            const idx = this.fecExpectedChunk;
            this.fecExpectedChunk += 1;
            const copy = new Uint8Array(event.data);
            this.accumulator.append(event.data);
            this.recordVerifiedChunkState(idx, copy);
            this.options.progress(this.options.info.size ? this.accumulator.bytes / this.options.info.size * 100 : 0);
          }
        }
      }).catch(async err => {
        const message = this.options.pq
          ? (err instanceof Error && err.message ? err.message : "Post-quantum verification failed")
          : "Received file failed size or integrity validation";
        if (err instanceof P2PContentChannelDowngradeError) await this.sendStopNotice(err.sessionId);
        this.fail(message, true);
      });
    };
  }
  /**
   * Recipient only. Tells the sender, in a signed envelope bound to this transfer's session,
   * that this device stopped the transfer because it detected a content-channel downgrade
   * (docs/p2p-content-channels-v1-spec.md §6.1). Best effort: a failure here never changes
   * this device's own result, and the wait for the notice to leave is bounded.
   */
  private async sendStopNotice(detectedSessionId?: string) {
    const pq = this.options.pq;
    const sessionId = this.pqSession?.sessionId ?? detectedSessionId;
    if (!pq || isSenderPq(pq) || this.isInitiator() || !this.options.contentChannels || !sessionId) return;
    try {
      const envelope = await sealP2PPqStopNotice({
        localIdentity: pq.localIdentity,
        peerBundle: pq.peerBundle,
        sessionId,
        ...(this.pqSession ? { wdm: this.pqSession.baseWdm, oam: this.pqSession.baseOam } : {}),
      });
      const dc = this.dc;
      if (this.ended || dc?.readyState !== "open") return;
      dc.send(JSON.stringify({ type: "pq-stop", envelope }));
      // Closing the peer connection can drop queued data; let the notice leave first.
      const deadline = Date.now() + STOP_NOTICE_FLUSH_MS;
      while (!this.ended && dc.readyState === "open" && (dc.bufferedAmount ?? 0) > 0 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      if (!this.ended && dc.readyState === "open") await new Promise(resolve => setTimeout(resolve, 100));
    } catch {
      // The local failure is still shown; the sender falls back to the missing final receipt.
    }
  }
  /**
   * Sender only. Verifies the recipient's signed stop notice and stops with its reason.
   * A notice that fails any check is reported as that verification failure instead.
   * A transfer that already failed or completed keeps its own result (fail() is a no-op).
   */
  private async handleStopNotice(frame: Extract<ReturnType<typeof parsePqWireFrame>, { type: "pq-stop" }>) {
    const pq = this.options.pq;
    if (!pq || !isSenderPq(pq) || !this.isInitiator() || !this.options.contentChannels || !this.pqSession) {
      throw new Error("Unexpected post-quantum stop notice");
    }
    await openP2PPqStopNotice({
      localIdentity: pq.localIdentity,
      peerBundle: pq.peerBundle,
      sessionId: this.pqSession.sessionId,
      envelope: frame.envelope,
    });
    throw new P2PContentChannelError(P2P_CC_PEER_STOPPED_MESSAGE);
  }
  private async handleReceiverReplyAck(
    wire: Extract<ReturnType<typeof parsePqWireFrame>, { type: "pq-ack" | "pq-cc-ack" }>,
  ) {
    const pq = this.options.pq;
    if (!pq || isSenderPq(pq) || this.isInitiator() || this.options.noteOnly || !this.pqSession || !this.pqPendingAck || wire.final === true) {
      throw new Error("Unexpected post-quantum return receipt");
    }
    const frame = await decodeP2PPqAckFrame({ frame: wire, contentChannels: this.ccContext(), sessionId: this.pqSession.sessionId });
    const pending = this.pqPendingAck;
    this.pqPendingAck = null;
    try {
      const verified = await verifyP2PPqReplyAck({
        localIdentity: pq.localIdentity,
        peerBundle: pq.peerBundle,
        sessionId: this.pqSession.sessionId,
        expectedEnvelopeId: pending.expectedEnvelopeId,
        receipt: frame.receipt,
      });
      this.pqAckedReceipts += 1;
      this.pqLastReceiptId = verified.receiptId;
      this.emitPqState("verified");
      pending.resolve(verified);
    } catch (err) {
      const error = err instanceof Error ? err : new Error("Post-quantum return receipt verification failed");
      pending.reject(error);
      throw error;
    }
  }
  private async handlePqInbound(data: unknown) {
    let rawFrame: string;
    let fecChunkIndex: number | null = null;
    if (typeof data !== "string") {
      if (this.fecNegotiated && !this.isInitiator() && !this.options.noteOnly && data instanceof ArrayBuffer && isP2PFecFrame(data)) {
        const assembled = await this.ingestFecStripe(data, 1);
        if (!assembled) return;
        rawFrame = new TextDecoder("utf-8", { fatal: true }).decode(assembled.bytes);
        fecChunkIndex = assembled.chunkIndex;
      } else {
        throw new Error("Unencrypted binary frame rejected in post-quantum session");
      }
    } else {
      rawFrame = data;
    }
    const frame = parsePqWireFrame(rawFrame);
    if (fecChunkIndex !== null && (frame.type !== "pq-chunk" || frame.index !== fecChunkIndex)) {
      throw new Error("P2P FEC frame did not contain the expected encrypted chunk");
    }
    const pq = this.options.pq!;

    if (frame.type === "pq-stop") {
      await this.handleStopNotice(frame);
      return;
    }

    if (frame.type === "pq-ack" || frame.type === "pq-cc-ack") {
      if (!this.isInitiator()) {
        await this.handleReceiverReplyAck(frame);
        return;
      }
      if (!this.pqSession || !this.pqPendingAck) {
        throw new Error("Unexpected post-quantum return receipt");
      }
      const decoded = await decodeP2PPqAckFrame({ frame, contentChannels: this.ccContext(), sessionId: this.pqSession.sessionId });
      const pending = this.pqPendingAck;
      this.pqPendingAck = null;
      try {
        if (pending.expectFinal && decoded.final !== true) {
          throw new Error("Expected final post-quantum completion receipt");
        }
        const verified = await applyP2PPqAck(this.pqSession, decoded.receipt);
        if (verified.ackedEnvelopeId !== pending.expectedEnvelopeId) {
          throw new Error("Post-quantum return receipt does not match the sent envelope");
        }
        this.pqAckedReceipts += 1;
        if (verified.transcriptStatus === "unconfirmed") this.pqUnconfirmedReceipts += 1;
        this.pqLastReceiptId = verified.receiptId;
        if (pending.expectFinal) {
          this.pqFinalVerified = true;
          this.verified = true;
        }
        this.emitPqState("verified");
        pending.resolve(verified);
      } catch (err) {
        const error = err instanceof Error ? err : new Error("Post-quantum return receipt verification failed");
        pending.reject(error);
        throw error;
      }
      return;
    }

    if (frame.type === "pq-msg" && this.options.file && isSenderPq(pq)) {
      if (!this.pqSession) {
        throw new Error("Unexpected incoming post-quantum reply before session establishment");
      }
      const opened = await openP2PPqReply({
        localIdentity: pq.localIdentity,
        peerBundle: pq.peerBundle,
        sessionId: this.pqSession.sessionId,
        envelope: frame.envelope,
      });
      if (this.pqSeenReplyEnvelopeIds.has(opened.envelopeId)) {
        throw new Error("Replay of post-quantum reply rejected");
      }
      // Replies are outside the ratchet: sealed in the notes channel at epoch 0 when agreed.
      const replyText = (await unwrapP2PPqContent({
        opened, contentChannels: this.ccContext(), sessionId: this.pqSession.sessionId,
        channel: "notes", label: "p2p:reply", expectedEpoch: 0,
      })).text();
      if (replyText.length > P2P_MAX_NOTE_CHARS) {
        throw new Error(`Encrypted notes are limited to ${P2P_MAX_NOTE_CHARS} characters`);
      }
      this.pqSeenReplyEnvelopeIds.add(opened.envelopeId);
      const receipt = await createP2PPqReplyAck({
        localIdentity: pq.localIdentity,
        peerBundle: pq.peerBundle,
        opened,
      });
      this.pqAckedReceipts += 1;
      this.pqLastReceiptId = receipt.receiptId;
      await this.sendAck(receipt);
      this.emitPqState("verified");
      this.options.onMessage?.(replyText, {
        epoch: opened.epoch,
        counter: opened.counter,
        envelopeId: opened.envelopeId,
        receiptId: receipt.receiptId,
      });
      return;
    }

    if (this.isInitiator() || isSenderPq(pq) || (!this.options.noteOnly && !this.accumulator)) {
      throw new Error("Unexpected incoming post-quantum payload on sender channel");
    }

    if (frame.type === "pq-chunk") {
      if (this.options.noteOnly || !this.accumulator) {
        throw new Error("Unexpected file chunk in standalone note session");
      }
      if (frame.index !== this.pqExpectedChunk) {
        throw new Error("Out-of-order post-quantum chunk index");
      }
      const { session, opened, content, contentChannelSecret } = await openP2PPqPacket({
        session: this.pqSession,
        localIdentity: pq.localIdentity,
        localPrekey: pq.localPrekey,
        peerBundle: pq.peerBundle,
        envelope: frame.envelope,
        expectedMemoTag: `p2p:chunk:${frame.index}`,
        contentChannels: this.ccContext(),
      });
      this.pqSession = session;
      if (contentChannelSecret) this.ccSecret = contentChannelSecret;
      this.pqExpectedChunk += 1;
      const chunkCopy = new Uint8Array(content.bytes);
      this.accumulator.append(chunkCopy.buffer);
      this.recordVerifiedChunkState(frame.index, chunkCopy);
      this.options.progress(this.options.info.size ? this.accumulator.bytes / this.options.info.size * 100 : 0);

      const windowSize = this.pqWindow();
      const moreChunksRemain = this.accumulator.bytes < this.options.info.size;
      if ((frame.index + 1) % windowSize === 0 && moreChunksRemain) {
        const receipt = await createP2PPqAck(session, opened);
        this.pqAckedReceipts += 1;
        this.pqLastReceiptId = receipt.receiptId;
        await this.sendAck(receipt);
      }
      this.emitPqState("verified");
      this.drainReceiverPendingNotes();
      return;
    }

    if (frame.type === "pq-msg") {
      const { session, opened, content, contentChannelSecret } = await openP2PPqPacket({
        session: this.pqSession,
        localIdentity: pq.localIdentity,
        localPrekey: pq.localPrekey,
        peerBundle: pq.peerBundle,
        envelope: frame.envelope,
        expectedMemoTag: "p2p:msg",
        contentChannels: this.ccContext(),
      });
      this.pqSession = session;
      if (contentChannelSecret) this.ccSecret = contentChannelSecret;
      const noteText = content.text();
      const receipt = await createP2PPqAck(session, opened);
      this.pqAckedReceipts += 1;
      this.pqLastReceiptId = receipt.receiptId;
      await this.sendAck(receipt, Boolean(this.options.noteOnly));
      this.emitPqState("verified");
      if (this.options.noteOnly) {
        this.verified = true;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.close(), 60_000);
      }
      this.options.onMessage?.(noteText, {
        epoch: opened.epoch,
        counter: opened.counter,
        envelopeId: opened.envelopeId,
        receiptId: receipt.receiptId,
      });
      if (this.options.noteOnly) {
        this.options.noteReceived?.();
      } else {
        this.drainReceiverPendingNotes();
      }
      return;
    }

    if (frame.type === "pq-end") {
      if (this.options.noteOnly || !this.accumulator) {
        throw new Error("Unexpected file completion in standalone note session");
      }
      if (this.fecAssembly !== null) {
        throw new Error("Incomplete P2P FEC block at transfer completion");
      }
      this.pqNotesClosed = true;
      this.options.notesFinalizing?.();
      for (const queued of this.pqPendingNotes.splice(0)) {
        queued.reject(new Error("Transfer is finalizing and can no longer accept new notes"));
      }
      const { session, opened, content, contentChannelSecret } = await openP2PPqPacket({
        session: this.pqSession,
        localIdentity: pq.localIdentity,
        localPrekey: pq.localPrekey,
        peerBundle: pq.peerBundle,
        envelope: frame.envelope,
        expectedMemoTag: "p2p:end",
        contentChannels: this.ccContext(),
      });
      this.pqSession = session;
      if (contentChannelSecret) this.ccSecret = contentChannelSecret;
      const endText = content.text();
      if (endText.length > (this.merkle ? 16_384 : 160)) throw new Error("Invalid completion message");
      const end = JSON.parse(endText) as P2PPqEndPayload;
      if (end.type !== "end" || typeof end.sha256 !== "string") throw new Error("Missing file checksum");
      if (Object.keys(end).sort().join(",") !== (this.merkle ? "merkle,sha256,type" : "sha256,type")) {
        throw new Error("Invalid completion fields");
      }
      const blob = this.accumulator.finish(end.sha256, end.merkle);
      this.checkpointLatch?.clear();
      const receipt = await createP2PPqAck(session, opened);
      this.pqAckedReceipts += 1;
      this.pqLastReceiptId = receipt.receiptId;
      await this.sendAck(receipt, true);
      this.emitPqState("verified");
      this.verified = true;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.close(), 60_000);
      this.options.received(blob, this.accumulator.receipt);
    }
  }
  private localHeraldParams() {
    return {
      sessionId: this.options.id,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      fileSizeBytes: this.options.info.size,
      chunkBytes: P2P_CHUNK_BYTES,
      adaptiveFec: this.fecNegotiated,
      squeezingLevel: this.heraldSqueezingLevel,
      blindRelayCoding: this.heraldBlindRelayCoding,
      pqVersion: this.options.pq ? pqConfigVersion(this.options.pq) : (0 as const),
    };
  }
  private async performInitiatorHeraldCommit(): Promise<void> {
    if (!this.heraldEnabled || this.heraldCommitted) return;
    if (this.ended || this.dc?.readyState !== "open") {
      throw new Error("Heralded Q51 session commit failed: route closed before handshake");
    }
    const codec = await this.loadFecCodec();
    if (this.ended || this.dc?.readyState !== "open") {
      throw new Error("Heralded Q51 session commit failed: route closed before handshake");
    }
    const commit = codec.createQ51HeraldCommit(this.localHeraldParams(), { ttlMs: this.heraldTimeoutMs });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.heraldPending?.commit === commit) {
          this.heraldPending = null;
          const reason = "Heralded Q51 session commit timed out on dead route";
          this.options.onHeraldCommit?.({ verified: false, reason });
          reject(new Error(reason));
        }
      }, this.heraldTimeoutMs);
      this.heraldPending = { commit, timer, resolve, reject };
      this.dc!.send(JSON.stringify({ type: "q51-herald", herald: commit }));
      this.touch();
    });
  }
  private async handleHeraldInbound(msg: { type?: unknown; herald?: unknown; ack?: unknown }): Promise<void> {
    const codec = await this.loadFecCodec();
    if (msg.type === "q51-herald") {
      if (this.isInitiator() || this.heraldCommitted) {
        throw new Error("Unexpected Q51 herald commitment");
      }
      try {
        const ack = codec.respondToQ51HeraldCommit(
          msg.herald as import("@shared/wls-spectral-resilience").Q51HeraldCommit,
          this.localHeraldParams(),
          { ttlMs: this.heraldTimeoutMs },
        );
        this.heraldCommitted = true;
        this.heraldCommitDigest = ack.jointSessionCommitHex;
        if (!this.ended && this.dc?.readyState === "open") {
          this.dc.send(JSON.stringify({ type: "q51-herald-ack", ack }));
        }
        this.options.onHeraldCommit?.({
          verified: true,
          jointSessionCommitHex: ack.jointSessionCommitHex,
          rttMs: 0,
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Q51 herald verification failed";
        this.options.onHeraldCommit?.({ verified: false, reason });
        throw err;
      }
      return;
    }
    if (msg.type === "q51-herald-ack") {
      if (!this.isInitiator() || !this.heraldPending) {
        throw new Error("Unexpected Q51 herald acknowledgement");
      }
      const pending = this.heraldPending;
      this.heraldPending = null;
      clearTimeout(pending.timer);
      try {
        const verified = codec.verifyQ51HeraldAck(
          pending.commit,
          msg.ack as import("@shared/wls-spectral-resilience").Q51HeraldAck,
        );
        this.heraldCommitted = true;
        this.heraldCommitDigest = verified.jointSessionCommitHex;
        this.options.onHeraldCommit?.({
          verified: true,
          jointSessionCommitHex: verified.jointSessionCommitHex,
          rttMs: verified.rttMs,
        });
        pending.resolve();
      } catch (err) {
        const error = err instanceof Error ? err : new Error("Q51 herald acknowledgement verification failed");
        this.options.onHeraldCommit?.({ verified: false, reason: error.message });
        pending.reject(error);
        throw error;
      }
    }
  }
  /** Returns the verified joint SHA-256 Q51 heralded session commitment digest, if committed. */
  getHeraldCommitDigest(): string | null {
    return this.heraldCommitDigest ?? null;
  }
  private async sendFile() {
    const file = this.options.file!;
    this.pqSendingFile = true;
    await this.pqDirectSendChain;
    // Phase 6 (#28): complete fast heralded Q51 session commit BEFORE allocating bulk
    // integrity workers, PQ ratchet state, or reading any source file slices.
    if (this.heraldEnabled) {
      await this.performInitiatorHeraldCommit();
    }
    const pqSession = this.options.pq ? await this.ensureSenderPqSession() : null;
    const fecCodec = this.fecNegotiated ? await this.loadFecCodec() : null;
    if (fecCodec) await this.sampleTelemetry();
    const utf8Encoder = fecCodec && pqSession ? new TextEncoder() : null;
    const windowSize = this.pqWindow();
    const hashing = await (this.options.createIntegrity ?? openP2PIntegrityWorker)(
      file.size, this.merkle, { signal: this.abortHash.signal });
    this.hashing = hashing;
    try {
      if (pqSession) await this.flushPendingNotes();
      if (file.size !== this.options.info.size) throw new Error("Source file size changed");
      let chunkIndex = 0;
      for (let offset = 0; offset < file.size; offset += P2P_READ_BYTES) {
        if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
        const read = await file.slice(offset, offset + P2P_READ_BYTES).arrayBuffer();
        if (read.byteLength !== Math.min(P2P_READ_BYTES, file.size - offset)) throw new Error("Incomplete source read");
        const batch = await hashing.write(read);
        if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
        for (let local = 0; local < batch.byteLength; local += P2P_CHUNK_BYTES) {
          if (chunkIndex < this.resumeStartChunkIndex) {
            chunkIndex += 1;
            continue;
          }
          while (!this.ended && this.dc!.bufferedAmount > this.highWaterBytes) {
            await new Promise(resolve => setTimeout(resolve, 8));
          }
          if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
          const chunk = batch.subarray(local, local + P2P_CHUNK_BYTES);
          const sentBytes = offset + local + chunk.byteLength;
          if (pqSession) {
            await this.flushPendingNotes();
            if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
            const envelope = await sealP2PPqChunk(pqSession, chunkIndex, chunk, this.ccContext());
            if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
            const needsWindowAck = (chunkIndex + 1) % windowSize === 0 && sentBytes < file.size;
            const ackPromise = needsWindowAck ? this.waitForPqAck(false, envelope.envelopeId) : null;
            const serialized = JSON.stringify({ type: "pq-chunk", index: chunkIndex, envelope });
            if (fecCodec && utf8Encoder) {
              const stripes = fecCodec.encodeP2PFecStripes({
                kind: 1,
                chunkIndex,
                payload: utf8Encoder.encode(serialized),
                hardened: this.options.laneHardening === true,
                paritySymbols: this.currentParitySymbols,
              });
              for (const stripe of stripes) {
                while (!this.ended && this.dc!.bufferedAmount > this.highWaterBytes) {
                  await new Promise(resolve => setTimeout(resolve, 8));
                }
                if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
                this.dc.send(stripe);
              }
              this.fecBlocksProcessed += stripes.length;
              this.emitFecState();
            } else {
              this.dc.send(serialized);
            }
            this.touch();
            this.recordVerifiedChunkState(chunkIndex, chunk);
            this.options.progress(file.size ? Math.min(99, sentBytes / file.size * 100) : 0);
            if (ackPromise) await ackPromise;
          } else {
            if (fecCodec) {
              const stripes = fecCodec.encodeP2PFecStripes({
                kind: 0,
                chunkIndex,
                payload: chunk,
                hardened: this.options.laneHardening === true,
                paritySymbols: this.currentParitySymbols,
              });
              for (const stripe of stripes) {
                while (!this.ended && this.dc!.bufferedAmount > this.highWaterBytes) {
                  await new Promise(resolve => setTimeout(resolve, 8));
                }
                if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
                this.dc.send(stripe);
              }
              this.fecBlocksProcessed += stripes.length;
              this.emitFecState();
            } else {
              this.dc.send(chunk);
            }
            this.touch();
            this.recordVerifiedChunkState(chunkIndex, chunk);
            this.options.progress(file.size ? Math.min(99, sentBytes / file.size * 100) : 0);
          }
          chunkIndex += 1;
        }
      }
      if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
      const result = await hashing.finish();
      if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
      const endPayload: P2PPqEndPayload = {
        type: "end",
        sha256: result.digest,
        ...(this.merkle && result.merkle ? { merkle: result.merkle } : {}),
      };
      if (pqSession) {
        // Drain every note accepted before the cutoff, then synchronously close note acceptance
        // before sealing pq-end so no note can ever be queued without a subsequent flush.
        await this.flushPendingNotes();
        if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
        this.pqNotesClosed = true;
        this.options.notesFinalizing?.();
        const endEnvelope = await sealP2PPqEnd(pqSession, endPayload, this.ccContext());
        if (this.ended || this.dc?.readyState !== "open") throw new Error("Transfer closed");
        const finalAck = this.waitForPqAck(true, endEnvelope.envelopeId);
        this.dc.send(JSON.stringify({ type: "pq-end", envelope: endEnvelope }));
        const finalReceipt = await finalAck;
        this.checkpointLatch?.clear();
        this.options.integrity?.(this.merkle ? "SHA-256 + Merkle" : "SHA-256");
        this.options.pqCompleted?.(finalReceipt);
        this.close();
      } else {
        this.dc.send(JSON.stringify(endPayload));
        this.checkpointLatch?.clear();
        this.options.integrity?.(this.merkle ? "SHA-256 + Merkle" : "SHA-256");
      }
    } finally {
      this.pqSendingFile = false;
      hashing.close();
    }
  }
  /**
   * Handles a signaling `received` notification. For post-quantum sessions, unsigned
   * signaling cannot complete a sender before the final signed `-k` receipt is verified,
   * nor close an open receiver data channel before the sender finishes reading `pq-ack`.
   */
  acknowledged(): boolean {
    if (this.options.pq) {
      if (this.isInitiator()) {
        if (!this.pqFinalVerified) return false;
        this.close();
        return true;
      }
      // PQ receiver: keep the open data channel alive so the queued final `pq-ack`
      // flushes to the sender; the sender closes the channel once `pq-ack` verifies
      // (with our post-verification timer as fallback).
      if (this.dc?.readyState === "open") return false;
      this.close();
      return true;
    }
    this.verified = true;
    this.close();
    return true;
  }
  private startTelemetry() {
    if (this.ended || this.telemetryTimer !== undefined || typeof this.pc.getStats !== "function") return;
    const intervalMs = Math.max(250, Math.min(30_000, this.options.telemetryIntervalMs ?? 2_000));
    void this.sampleTelemetry();
    this.telemetryTimer = setInterval(() => { void this.sampleTelemetry(); }, intervalMs);
  }
  private async sampleTelemetry() {
    if (this.ended || !this.dc || this.dc.readyState !== "open" || typeof this.pc.getStats !== "function") return;
    try {
      const report = await this.pc.getStats();
      if (this.ended || !this.dc || this.dc.readyState !== "open") return;
      const entries: Record<string, unknown>[] = [];
      report.forEach((stat) => { if (stat && typeof stat === "object") entries.push(stat as Record<string, unknown>); });
      const telemetry = extractWebRtcTelemetry(entries, this.dc.bufferedAmount ?? 0);
      const snapshot = recommendP2PAdaptiveTelemetry(telemetry, {
        pathPhase: {
          directHops: telemetry.relayUsed ? 0 : 1,
          turnRelayHops: telemetry.relayUsed ? 1 : 0,
          retryCount: this.pathRetryCount,
        },
      });
      this.dc.bufferedAmountLowThreshold = snapshot.recommendedBufferLowThresholdBytes;
      this.highWaterBytes = snapshot.recommendedHighWaterBytes;
      if (this.fecNegotiated && snapshot.policy.paritySymbols !== this.currentParitySymbols) {
        this.currentParitySymbols = snapshot.policy.paritySymbols;
        this.emitFecState();
      }
      this.options.telemetry?.(snapshot);
    } catch {
      // Telemetry is strictly best-effort and must never interrupt a live transfer.
    }
  }
  private recordVerifiedChunkState(chunkIndex: number, payload: Uint8Array) {
    if (!this.standingWaveLatch && !this.checkpointLatch) return;
    const digestHex = Array.from(sha256(payload), (b) => b.toString(16).padStart(2, "0")).join("");
    const forwardTuple = deriveChunkHilbertTuple({
      sessionId: this.options.id,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      chunkIndex,
      payloadAnchorHex: digestHex,
      dir: "+k",
    });
    if (this.standingWaveLatch) {
      this.standingWaveLatch.latchOutgoing(chunkIndex, forwardTuple);
      this.standingWaveLatch.acknowledge(chunkIndex, mirrorHilbertTuple(forwardTuple));
    }
    if (this.checkpointLatch) {
      const wordCount = Math.max(1, Math.ceil(payload.byteLength / Q51_CHECKPOINT_BYTES_PER_WORD));
      const cp = this.checkpointLatch.recordVerifiedChunk({
        chunkIndex,
        wordCount,
        byteLength: payload.byteLength,
        payloadOrDigestHex: digestHex,
        forwardTuple,
        paritySymbols: this.fecNegotiated ? this.currentParitySymbols : 0,
        windowSize: this.standingWaveWindowSize > 0 ? this.standingWaveWindowSize : 16,
      });
      this.options.onCheckpoint?.(cp);
    }
  }
  /** Returns the latest verified Q51 resumable checkpoint record, if checkpointing is enabled. */
  getLatestCheckpoint(): Q51CheckpointRecord | null {
    return this.checkpointLatch ? this.checkpointLatch.snapshot() : null;
  }
  /** Returns standing-wave latch statistics when `standingWaveWindow` is enabled. */
  getStandingWaveStats(): StandingWaveLatchStats | null {
    return this.standingWaveLatch ? this.standingWaveLatch.getStats() : null;
  }
  close() {
    if (this.ended) return;
    this.ended = true;
    this.abortHash.abort(); this.hashing?.close();
    if (this.timer) clearTimeout(this.timer);
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    if (this.telemetryTimer !== undefined) { clearInterval(this.telemetryTimer); this.telemetryTimer = undefined; }
    if (this.heraldPending) {
      const pending = this.heraldPending;
      this.heraldPending = null;
      clearTimeout(pending.timer);
      pending.reject(new Error("Heralded Q51 session commit aborted: transfer closed"));
    }
    if (this.pqPendingAck) {
      const pending = this.pqPendingAck;
      this.pqPendingAck = null;
      pending.reject(new Error("Transfer closed"));
    }
    for (const queued of this.pqPendingNotes.splice(0)) {
      queued.reject(new Error("Transfer closed"));
    }
    this.pqSeenReplyEnvelopeIds.clear();
    wipeP2PPqSecrets(
      this.pqSession,
      this.options.pq && !isSenderPq(this.options.pq) ? this.options.pq.localPrekey : null,
    );
    this.pqSession = null;
    this.ccSecret?.fill(0);
    this.ccSecret = null;
    this.fecAssembly = null;
    this.fecReorderWindow.clear();
    this.accumulator?.clear();
    this.dc?.close(); this.pc.close();
    this.options.closed?.();
  }
}
