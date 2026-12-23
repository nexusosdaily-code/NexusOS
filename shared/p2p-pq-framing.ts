import {
  WLS_PQ_BUNDLE_SCHEMA,
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  WLS_PQ_PREKEY_SCHEMA,
  WLS_PQ_RECEIPT_SCHEMA,
  WLS_PQ_SIGN_SCHEME,
  WlsPqEnvelopeError,
  acceptPqRatchetSession,
  applyReturnReceipt,
  createOneshotReturnReceipt,
  createReturnReceipt,
  openForwardPacket,
  openPqEnvelope,
  sealForwardPacket,
  sealPqEnvelope,
  verifyPqReturnReceiptOffline,
  type OpenedPqEnvelope,
  type PqDeviceIdentity,
  type PqDevicePublicBundle,
  type PqSessionPrekey,
  type PqSignedPrekeyPublic,
  type SignedPqEnvelope,
  type SignedPqReturnReceipt,
  type AppliedPqReturnReceipt,
  type VerifiedPqReturnReceipt,
  type WlsPqRatchetSession,
} from "./wls-pq-envelope";
import {
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_RECEIPT_V2_SCHEMA,
  WLS_PQ_V2_KEM_SCHEME,
  acceptPqV2RatchetSession,
  applyPqV2ReturnReceipt,
  createPqV2OneshotReturnReceipt,
  createPqV2ReturnReceipt,
  isPqV2PublicBundleShape,
  isPqV2SignedPrekeyShape,
  openPqV2Envelope,
  openPqV2ForwardPacket,
  pqObjectVersion,
  sealPqV2Envelope,
  sealPqV2ForwardPacket,
  verifyPqV2ReturnReceiptOffline,
  type AppliedPqV2ReturnReceipt,
  type OpenedPqV2Envelope,
  type PqEnvelopeVersion,
  type PqV2DeviceIdentity,
  type PqV2DevicePublicBundle,
  type PqV2SessionPrekey,
  type PqV2SignedPrekeyPublic,
  type SignedPqV2Envelope,
  type SignedPqV2ReturnReceipt,
  type VerifiedPqV2ReturnReceipt,
  type WlsPqV2RatchetSession,
} from "./wls-pq-envelope-v2";
import type { MerkleReceipt } from "./p2p-integrity";
import {
  P2P_CC_CONTENT_TYPE,
  P2P_CC_OUTSIDE_MESSAGE,
  P2PContentChannelDowngradeError,
  P2PContentChannelError,
  base64UrlToBytes,
  bytesToBase64Url,
  deriveContentChannelSecret,
  hasContentChannelCapableMark,
  markContentChannelCapable,
  openContentChannelFrame,
  readContentChannelHeader,
  sealContentChannelFrame,
  type P2PContentChannel,
  type P2PContentChannelMode,
} from "./p2p-content-channels";

export { isPqV2PublicBundleShape, isPqV2SignedPrekeyShape };

/**
 * Version-polymorphic P2P types. A transfer runs entirely on one envelope version,
 * fixed when the session starts (spec v2 §8): version 2 only when both devices
 * published a `WLS_PQ_DEVICE_BUNDLE/2` and the receiver offered a `WLS_PQ_PREKEY/2`.
 */
export type P2PPqIdentity = PqDeviceIdentity | PqV2DeviceIdentity;
export type P2PPqBundle = PqDevicePublicBundle | PqV2DevicePublicBundle;
export type P2PPqPrekeyPublic = PqSignedPrekeyPublic | PqV2SignedPrekeyPublic;
export type P2PPqPrekey = PqSessionPrekey | PqV2SessionPrekey;
export type P2PPqSession = WlsPqRatchetSession | WlsPqV2RatchetSession;
export type P2PPqEnvelope = SignedPqEnvelope | SignedPqV2Envelope;
export type P2PPqReceipt = SignedPqReturnReceipt | SignedPqV2ReturnReceipt;
export type P2PPqOpened = OpenedPqEnvelope | OpenedPqV2Envelope;
export type P2PPqVerifiedReceipt = VerifiedPqReturnReceipt | VerifiedPqV2ReturnReceipt;
export type P2PPqAppliedReceipt = AppliedPqReturnReceipt | AppliedPqV2ReturnReceipt;

export function isV2Session(session: P2PPqSession): session is WlsPqV2RatchetSession {
  return (session as { version?: unknown }).version === 2;
}

function isV2Identity(identity: P2PPqIdentity): identity is PqV2DeviceIdentity {
  return pqObjectVersion(identity) === 2;
}

/** Envelope version of a local identity/bundle pair; both must agree. */
export function p2pPqVersionOf(identity: P2PPqIdentity, peerBundle: P2PPqBundle): PqEnvelopeVersion {
  const local = isV2Identity(identity) ? 2 : 1;
  const peer = pqObjectVersion(peerBundle) === 2 ? 2 : 1;
  if (local !== peer) throw new WlsPqEnvelopeError("Local and peer encryption keys use different envelope versions.");
  return local;
}

export const P2P_PQ_PROFILE = WLS_PQ_ENVELOPE_SCHEMA;
/** Rotate ML-KEM-768 epoch via a signed -k receipt every 16 chunks (256 KiB), plus on transfer completion. */
export const P2P_PQ_RECEIPT_WINDOW = 16;
/** Bounded wire frame limit for a single 16 KiB PQ-encrypted chunk envelope (~48 KiB serialized). */
export const P2P_PQ_MAX_FRAME_BYTES = 128 * 1024;
/** Bounded wire frame limit for a signed -k return receipt (~14 KiB serialized). */
export const P2P_PQ_MAX_ACK_BYTES = 32 * 1024;

export type P2PPqSessionState = {
  /** Envelope version used by this transfer (shown to the user). Absent means version 1. */
  version?: PqEnvelopeVersion;
  scheme: typeof WLS_PQ_ENVELOPE_SCHEMA | typeof WLS_PQ_ENVELOPE_V2_SCHEMA;
  kemScheme: typeof WLS_PQ_KEM_SCHEME | typeof WLS_PQ_V2_KEM_SCHEME;
  /** "failed": an encryption/signature/receipt check failed. "interrupted": the connection ended first. */
  status: "handshaking" | "verified" | "failed" | "interrupted";
  peerAddress?: string;
  peerKemKeyId?: string;
  sessionId?: string;
  epoch: number;
  ackedReceipts: number;
  lastReceiptId?: string;
  /**
   * Sender side only. Number of epoch rotations accepted from older receipts that carry
   * no transcript confirmation (spec §7.6). Those epochs' frames were NOT confirmed.
   */
  unconfirmedReceipts?: number;
  /**
   * Content-channel status (docs/p2p-content-channels-v1-spec.md). "separate": every frame
   * of this transfer was sealed in its own channel. "not-used": the other device did not
   * advertise support, so today's format ran. Absent: not negotiated by this code path.
   */
  contentChannels?: "separate" | "not-used";
  /** Channels in use when contentChannels is "separate". */
  contentChannelList?: P2PContentChannel[];
};

/**
 * Content-channel context of one transfer. In "agreed" mode `secret` is the per-session
 * channel secret; it is null on the receiver until the session bootstraps on packet 0.
 */
export type P2PContentChannelContext =
  | { mode: "agreed"; secret: Uint8Array | null }
  | { mode: "peer-unsupported" };

export { type P2PContentChannelMode };

export type P2PPqEndPayload = {
  type: "end";
  sha256: string;
  merkle?: MerkleReceipt;
};

export type P2PPqWireFrame =
  | { type: "pq-chunk"; index: number; envelope: P2PPqEnvelope }
  | { type: "pq-msg"; envelope: P2PPqEnvelope }
  | { type: "pq-end"; envelope: P2PPqEnvelope }
  | { type: "pq-ack"; receipt: P2PPqReceipt; final?: boolean }
  /** A signed return receipt sealed in the control channel (content channels agreed only). */
  | { type: "pq-cc-ack"; sealed: string; final?: boolean }
  /** Signed notice from the recipient that it stopped the transfer (content channels only). */
  | { type: "pq-stop"; envelope: P2PPqEnvelope };

const ENVELOPE_SCHEMAS: readonly unknown[] = [WLS_PQ_ENVELOPE_SCHEMA, WLS_PQ_ENVELOPE_V2_SCHEMA];
const RECEIPT_SCHEMAS: readonly unknown[] = [WLS_PQ_RECEIPT_SCHEMA, WLS_PQ_RECEIPT_V2_SCHEMA];

const HEX64_RE = /^[a-f0-9]{64}$/;
const ADDRESS_RE = /^wls1[a-f0-9]{40}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Fast structural + length-bounded check for signaling relay validation (never inspects secrets). */
export function isPqPublicBundleShape(value: unknown): value is PqDevicePublicBundle {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value).sort();
  if (
    keys.join(",") !==
    "address,bundleSignature,createdAt,custody,kemKeyId,kemPublicKey,kemScheme,publicKey,schema,signerKeyId,signingScheme"
  ) {
    return false;
  }
  return (
    value.schema === WLS_PQ_BUNDLE_SCHEMA &&
    value.signingScheme === WLS_PQ_SIGN_SCHEME &&
    value.kemScheme === WLS_PQ_KEM_SCHEME &&
    typeof value.custody === "string" &&
    value.custody.length > 0 &&
    value.custody.length <= 64 &&
    typeof value.address === "string" &&
    ADDRESS_RE.test(value.address) &&
    typeof value.signerKeyId === "string" &&
    HEX64_RE.test(value.signerKeyId) &&
    typeof value.publicKey === "string" &&
    value.publicKey.length === 3904 &&
    typeof value.kemKeyId === "string" &&
    HEX64_RE.test(value.kemKeyId) &&
    typeof value.kemPublicKey === "string" &&
    value.kemPublicKey.length === 2368 &&
    typeof value.createdAt === "string" &&
    value.createdAt.length <= 40 &&
    typeof value.bundleSignature === "string" &&
    value.bundleSignature.length === 6618
  );
}

/** Fast structural + length-bounded check for signaling relay validation of single-use prekeys. */
export function isPqSignedPrekeyShape(value: unknown): value is PqSignedPrekeyPublic {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value).sort();
  if (
    keys.join(",") !==
    "createdAt,kemKeyId,kemPublicKey,kemScheme,ownerAddress,ownerPublicKey,prekeyId,schema,signature,signingScheme"
  ) {
    return false;
  }
  return (
    value.schema === WLS_PQ_PREKEY_SCHEMA &&
    value.signingScheme === WLS_PQ_SIGN_SCHEME &&
    value.kemScheme === WLS_PQ_KEM_SCHEME &&
    typeof value.ownerAddress === "string" &&
    ADDRESS_RE.test(value.ownerAddress) &&
    typeof value.ownerPublicKey === "string" &&
    value.ownerPublicKey.length === 3904 &&
    typeof value.prekeyId === "string" &&
    HEX64_RE.test(value.prekeyId) &&
    typeof value.kemKeyId === "string" &&
    HEX64_RE.test(value.kemKeyId) &&
    typeof value.kemPublicKey === "string" &&
    value.kemPublicKey.length === 2368 &&
    typeof value.createdAt === "string" &&
    value.createdAt.length <= 40 &&
    typeof value.signature === "string" &&
    value.signature.length === 6618
  );
}

/** Strictly parses and bounds an inbound WebRTC data-channel PQ wire frame. */
export function parsePqWireFrame(raw: string): P2PPqWireFrame {
  if (raw.length > P2P_PQ_MAX_FRAME_BYTES) {
    throw new WlsPqEnvelopeError("Post-quantum P2P frame exceeds size limit.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new WlsPqEnvelopeError("Malformed post-quantum P2P frame.");
  }
  if (!isPlainObject(parsed) || typeof parsed.type !== "string") {
    throw new WlsPqEnvelopeError("Invalid post-quantum P2P frame header.");
  }
  const keys = Object.keys(parsed).sort().join(",");
  if (parsed.type === "pq-chunk") {
    if (
      keys !== "envelope,index,type" ||
      typeof parsed.index !== "number" ||
      !Number.isSafeInteger(parsed.index) ||
      parsed.index < 0 ||
      !isPlainObject(parsed.envelope) ||
      !ENVELOPE_SCHEMAS.includes(parsed.envelope.schema)
    ) {
      throw new WlsPqEnvelopeError("Invalid post-quantum chunk frame.");
    }
    return { type: "pq-chunk", index: parsed.index, envelope: parsed.envelope as unknown as P2PPqEnvelope };
  }
  if (parsed.type === "pq-msg" || parsed.type === "pq-end") {
    if (
      keys !== "envelope,type" ||
      !isPlainObject(parsed.envelope) ||
      !ENVELOPE_SCHEMAS.includes(parsed.envelope.schema)
    ) {
      throw new WlsPqEnvelopeError("Invalid post-quantum envelope frame.");
    }
    return { type: parsed.type, envelope: parsed.envelope as unknown as P2PPqEnvelope };
  }
  if (parsed.type === "pq-ack") {
    if (
      raw.length > P2P_PQ_MAX_ACK_BYTES ||
      (keys !== "receipt,type" && keys !== "final,receipt,type") ||
      (parsed.final !== undefined && typeof parsed.final !== "boolean") ||
      !isPlainObject(parsed.receipt) ||
      !RECEIPT_SCHEMAS.includes(parsed.receipt.schema)
    ) {
      throw new WlsPqEnvelopeError("Invalid post-quantum return receipt frame.");
    }
    return {
      type: "pq-ack",
      receipt: parsed.receipt as unknown as P2PPqReceipt,
      ...(parsed.final !== undefined ? { final: parsed.final } : {}),
    };
  }
  if (parsed.type === "pq-cc-ack") {
    if (
      raw.length > P2P_PQ_MAX_ACK_BYTES ||
      (keys !== "sealed,type" && keys !== "final,sealed,type") ||
      (parsed.final !== undefined && parsed.final !== true) ||
      typeof parsed.sealed !== "string" ||
      !/^[A-Za-z0-9_-]+$/.test(parsed.sealed)
    ) {
      throw new WlsPqEnvelopeError("Invalid post-quantum sealed-channel receipt frame.");
    }
    return { type: "pq-cc-ack", sealed: parsed.sealed, ...(parsed.final === true ? { final: true } : {}) };
  }
  if (parsed.type === "pq-stop") {
    if (
      raw.length > P2P_PQ_MAX_ACK_BYTES ||
      keys !== "envelope,type" ||
      !isPlainObject(parsed.envelope) ||
      !ENVELOPE_SCHEMAS.includes(parsed.envelope.schema)
    ) {
      throw new WlsPqEnvelopeError("Invalid post-quantum stop notice frame.");
    }
    return { type: "pq-stop", envelope: parsed.envelope as unknown as P2PPqEnvelope };
  }
  throw new WlsPqEnvelopeError("Unknown post-quantum P2P frame type.");
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

/** Derives the content-channel secret from a session that is still on epoch 0. */
export function deriveP2PContentChannelSecret(session: P2PPqSession): Promise<Uint8Array> {
  if (session.epoch !== 0) {
    throw new P2PContentChannelError("Sealed channel secret must be derived at session start.");
  }
  return deriveContentChannelSecret(session.rootKey, session.sessionId);
}

/** Wraps plaintext for the given channel (or marks it when the peer did not advertise support). */
async function prepareContent(
  cc: P2PContentChannelContext | undefined,
  sessionId: string,
  epoch: number,
  channel: P2PContentChannel,
  label: string,
  plaintext: string | Uint8Array,
  contentType: string,
): Promise<{ plaintext: string | Uint8Array; contentType: string }> {
  if (!cc) return { plaintext, contentType };
  if (cc.mode === "peer-unsupported") return { plaintext, contentType: markContentChannelCapable(contentType) };
  if (!cc.secret) throw new P2PContentChannelError("Sealed channel secret is unavailable.");
  const bytes = typeof plaintext === "string" ? utf8Encoder.encode(plaintext) : plaintext;
  const sealed = await sealContentChannelFrame({ secret: cc.secret, sessionId, epoch, channel, label, plaintext: bytes });
  return { plaintext: sealed, contentType: P2P_CC_CONTENT_TYPE };
}

/**
 * Applies the content-channel rules to an opened envelope and returns its content.
 * No context: today's behaviour. "peer-unsupported": a channel-sealed or capable-marked
 * frame means the advertisement was stripped, so it is a downgrade and is rejected.
 * "agreed": the frame must be channel-sealed for exactly `channel` and `label`.
 */
export async function unwrapP2PPqContent(params: {
  opened: P2PPqOpened;
  contentChannels?: P2PContentChannelContext;
  sessionId: string;
  channel: P2PContentChannel;
  label: string;
  expectedEpoch?: number;
}): Promise<{ bytes: Uint8Array; text: () => string }> {
  const { opened, contentChannels: cc } = params;
  const contentType = opened.metadata.contentType;
  if (cc?.mode === "agreed") {
    if (contentType !== P2P_CC_CONTENT_TYPE) {
      // A capable-marked frame means the peer never saw this device's advertisement.
      throw hasContentChannelCapableMark(contentType)
        ? new P2PContentChannelDowngradeError(params.sessionId)
        : new P2PContentChannelError(P2P_CC_OUTSIDE_MESSAGE);
    }
    if (!cc.secret) throw new P2PContentChannelError("Sealed channel secret is unavailable.");
    const { plaintext } = await openContentChannelFrame({
      secret: cc.secret,
      sessionId: params.sessionId,
      expectedChannel: params.channel,
      label: params.label,
      frame: opened.plaintextBytes,
      ...(params.expectedEpoch !== undefined ? { expectedEpoch: params.expectedEpoch } : {}),
    });
    return {
      bytes: plaintext,
      text: () => {
        try { return utf8Decoder.decode(plaintext); }
        catch { throw new P2PContentChannelError("Sealed channel text is not valid UTF-8."); }
      },
    };
  }
  if (cc?.mode === "peer-unsupported" && (contentType === P2P_CC_CONTENT_TYPE || hasContentChannelCapableMark(contentType))) {
    throw new P2PContentChannelDowngradeError(params.sessionId);
  }
  return { bytes: opened.plaintextBytes, text: () => opened.plaintext };
}

/** Serializes a return receipt as a wire frame: sealed in the control channel when agreed. */
export async function encodeP2PPqAckFrame(params: {
  receipt: P2PPqReceipt;
  final?: boolean;
  contentChannels?: P2PContentChannelContext;
  sessionId: string;
}): Promise<string> {
  const final = params.final === true;
  if (params.contentChannels?.mode !== "agreed") {
    return JSON.stringify(final ? { type: "pq-ack", receipt: params.receipt, final: true } : { type: "pq-ack", receipt: params.receipt });
  }
  if (!params.contentChannels.secret) throw new P2PContentChannelError("Sealed channel secret is unavailable.");
  const ackedEpoch = (params.receipt as { ackedEpoch?: unknown }).ackedEpoch;
  const sealed = await sealContentChannelFrame({
    secret: params.contentChannels.secret,
    sessionId: params.sessionId,
    epoch: typeof ackedEpoch === "number" ? ackedEpoch : 0,
    channel: "control",
    label: final ? "p2p:ack:final" : "p2p:ack",
    plaintext: utf8Encoder.encode(JSON.stringify(params.receipt)),
  });
  const encoded = bytesToBase64Url(sealed);
  return JSON.stringify(final ? { type: "pq-cc-ack", sealed: encoded, final: true } : { type: "pq-cc-ack", sealed: encoded });
}

/**
 * Reads a receipt frame under the transfer's content-channel rules. A plain `pq-ack` is
 * rejected once channels are agreed; a `pq-cc-ack` is rejected when they are not.
 */
export async function decodeP2PPqAckFrame(params: {
  frame: Extract<P2PPqWireFrame, { type: "pq-ack" | "pq-cc-ack" }>;
  contentChannels?: P2PContentChannelContext;
  sessionId: string;
}): Promise<{ receipt: P2PPqReceipt; final?: boolean }> {
  const { frame } = params;
  const agreed = params.contentChannels?.mode === "agreed";
  if (frame.type === "pq-ack") {
    if (agreed) throw new P2PContentChannelError(P2P_CC_OUTSIDE_MESSAGE);
    return { receipt: frame.receipt, ...(frame.final !== undefined ? { final: frame.final } : {}) };
  }
  if (!agreed) {
    if (params.contentChannels) throw new P2PContentChannelDowngradeError(params.sessionId);
    throw new P2PContentChannelError("Unexpected sealed-channel receipt.");
  }
  const secret = (params.contentChannels as { secret: Uint8Array | null }).secret;
  if (!secret) throw new P2PContentChannelError("Sealed channel secret is unavailable.");
  const bytes = base64UrlToBytes(frame.sealed);
  const { epoch } = readContentChannelHeader(bytes);
  const { plaintext } = await openContentChannelFrame({
    secret,
    sessionId: params.sessionId,
    expectedChannel: "control",
    label: frame.final === true ? "p2p:ack:final" : "p2p:ack",
    frame: bytes,
  });
  let receipt: unknown;
  try { receipt = JSON.parse(utf8Decoder.decode(plaintext)); }
  catch { throw new P2PContentChannelError("Sealed channel receipt is malformed."); }
  if (!isPlainObject(receipt) || !RECEIPT_SCHEMAS.includes(receipt.schema)) {
    throw new WlsPqEnvelopeError("Invalid post-quantum return receipt frame.");
  }
  const ackedEpoch = typeof receipt.ackedEpoch === "number" ? receipt.ackedEpoch : 0;
  if (ackedEpoch !== epoch) throw new P2PContentChannelError("Sealed channel receipt epoch does not match.");
  return { receipt: receipt as unknown as P2PPqReceipt, ...(frame.final === true ? { final: true } : {}) };
}

async function sealForward(
  session: P2PPqSession,
  plaintext: string | Uint8Array,
  options: { contentType: string; memoTag: string },
  channel: P2PContentChannel,
  cc?: P2PContentChannelContext,
): Promise<P2PPqEnvelope> {
  // The envelope seals at session.epoch, so the channel frame carries that same epoch.
  const content = await prepareContent(cc, session.sessionId, session.epoch, channel, options.memoTag, plaintext, options.contentType);
  const sealOptions = { contentType: content.contentType, memoTag: options.memoTag };
  return isV2Session(session)
    ? sealPqV2ForwardPacket(session, content.plaintext, sealOptions)
    : sealForwardPacket(session, content.plaintext, sealOptions);
}

/** Seals a file chunk on H/+k with ratchet/integrity metadata on V/+k (file channel when agreed). */
export function sealP2PPqChunk(
  session: P2PPqSession, chunkIndex: number, chunk: Uint8Array, cc?: P2PContentChannelContext,
): Promise<P2PPqEnvelope> {
  return sealForward(session, chunk, { contentType: "application/octet-stream", memoTag: `p2p:chunk:${chunkIndex}` }, "file", cc);
}

/** Seals an encrypted P2P text message on H/+k with ratchet/integrity metadata on V/+k (notes channel when agreed). */
export function sealP2PPqMessage(session: P2PPqSession, message: string, cc?: P2PContentChannelContext): Promise<P2PPqEnvelope> {
  return sealForward(session, message, { contentType: "text/plain; charset=utf-8", memoTag: "p2p:msg" }, "notes", cc);
}

/** Seals the whole-file SHA-256 (+ optional Merkle) completion summary (control channel when agreed). */
export function sealP2PPqEnd(session: P2PPqSession, payload: P2PPqEndPayload, cc?: P2PContentChannelContext): Promise<P2PPqEnvelope> {
  return sealForward(session, JSON.stringify(payload), { contentType: "application/json", memoTag: "p2p:end" }, "control", cc);
}

/** Content channel and frame label of each forward memo tag. */
function channelOfMemoTag(memoTag: string): P2PContentChannel {
  if (memoTag.startsWith("p2p:chunk:")) return "file";
  if (memoTag === "p2p:msg" || memoTag === "p2p:reply") return "notes";
  return "control";
}

/** Opens an inbound H/+k + V/+k packet, bootstrapping the responder session on packet 0. */
export async function openP2PPqPacket(params: {
  session: P2PPqSession | null;
  localIdentity: P2PPqIdentity;
  localPrekey: P2PPqPrekey;
  peerBundle: P2PPqBundle;
  envelope: P2PPqEnvelope;
  expectedMemoTag: string;
  /** Content-channel rules; an "agreed" context with a null secret is filled in on bootstrap. */
  contentChannels?: P2PContentChannelContext;
}): Promise<{
  session: P2PPqSession;
  opened: P2PPqOpened;
  content: { bytes: Uint8Array; text: () => string };
  /** Set when this call bootstrapped the session and derived the channel secret. */
  contentChannelSecret?: Uint8Array;
}> {
  let session = params.session;
  const bootstrapping = !session;
  let opened: P2PPqOpened;
  if (!session) {
    if (p2pPqVersionOf(params.localIdentity, params.peerBundle) === 2) {
      const bootstrapped = await acceptPqV2RatchetSession(
        params.localIdentity as PqV2DeviceIdentity,
        params.localPrekey as PqV2SessionPrekey,
        params.peerBundle as PqV2DevicePublicBundle,
        params.envelope,
      );
      session = bootstrapped.session;
      opened = bootstrapped.opened;
    } else {
      const bootstrapped = await acceptPqRatchetSession(
        params.localIdentity as PqDeviceIdentity,
        params.localPrekey as PqSessionPrekey,
        params.peerBundle as PqDevicePublicBundle,
        params.envelope,
      );
      session = bootstrapped.session;
      opened = bootstrapped.opened;
    }
  } else if (isV2Session(session)) {
    opened = await openPqV2ForwardPacket(session, params.envelope);
  } else {
    opened = await openForwardPacket(session, params.envelope);
  }
  if (opened.coordinate.pol !== "H" || opened.coordinate.dir !== "+k") {
    throw new WlsPqEnvelopeError("Inbound P2P packet must travel on H/+k.");
  }
  let cc = params.contentChannels;
  let contentChannelSecret: Uint8Array | undefined;
  if (cc?.mode === "agreed" && !cc.secret) {
    if (!bootstrapping) throw new P2PContentChannelError("Sealed channel secret is unavailable.");
    contentChannelSecret = await deriveP2PContentChannelSecret(session);
    cc = { mode: "agreed", secret: contentChannelSecret };
  }
  // Channel check first: a frame moved from another channel reports as a channel failure.
  const content = await unwrapP2PPqContent({
    opened,
    contentChannels: cc,
    sessionId: session.sessionId,
    channel: channelOfMemoTag(params.expectedMemoTag),
    label: params.expectedMemoTag,
    expectedEpoch: opened.epoch,
  });
  if (opened.metadata.memoTag !== params.expectedMemoTag) {
    throw new WlsPqEnvelopeError("Inbound P2P packet tag mismatch.");
  }
  return { session, opened, content, ...(contentChannelSecret ? { contentChannelSecret } : {}) };
}

/** Produces a signed -k return receipt on V/-k and rotates the responder's epoch (ML-KEM-768 or X-Wing). */
export function createP2PPqAck(session: P2PPqSession, opened: P2PPqOpened): Promise<P2PPqReceipt> {
  return isV2Session(session)
    ? createPqV2ReturnReceipt(session, opened as OpenedPqV2Envelope)
    : createReturnReceipt(session, opened as OpenedPqEnvelope);
}

/**
 * Verifies a signed -k return receipt, checks its transcript confirmation against the
 * frames this device sent in the epoch, and only then rotates the initiator's epoch.
 * A mismatch throws and leaves the session unchanged. Version 1 only: older receivers
 * that do not yet send the confirmation are still accepted, marked
 * `transcriptStatus: "unconfirmed"`. Version 2 always requires the confirmation.
 */
export function applyP2PPqAck(session: P2PPqSession, receipt: P2PPqReceipt): Promise<P2PPqAppliedReceipt> {
  return isV2Session(session)
    ? applyPqV2ReturnReceipt(session, receipt)
    : applyReturnReceipt(session, receipt, { allowUnconfirmedLegacyReceipt: true });
}

type P2PPqOneshotParams = {
  localIdentity: P2PPqIdentity;
  peerBundle: P2PPqBundle;
  sessionId: string;
  wdm?: number;
  oam?: number;
};

/** Seals a signed one-shot envelope on H/+k, outside the ratchet, bound to the transfer's session id. */
function sealP2PPqOneshot(
  params: P2PPqOneshotParams, plaintext: string | Uint8Array, contentType: string, memoTag: string,
): Promise<P2PPqEnvelope> {
  const common = { plaintext, sessionId: params.sessionId, contentType, memoTag };
  if (p2pPqVersionOf(params.localIdentity, params.peerBundle) === 2) {
    return sealPqV2Envelope(
      { ...common, recipient: params.peerBundle as PqV2DevicePublicBundle, coordinate: { wdm: params.wdm, oam: params.oam, dir: "+k" } },
      params.localIdentity as PqV2DeviceIdentity,
    );
  }
  return sealPqEnvelope(
    {
      ...common,
      recipient: params.peerBundle as PqDevicePublicBundle,
      coordinate: { wdm: params.wdm, oam: params.oam, pol: "H", dir: "+k" },
    },
    params.localIdentity as PqDeviceIdentity,
  );
}

/**
 * Opens a signed one-shot envelope and checks it came from the expected peer, for this
 * transfer's session, on H/+k, with the expected tag. `kind` names it in error messages.
 */
async function openP2PPqOneshot(params: {
  localIdentity: P2PPqIdentity;
  peerBundle: P2PPqBundle;
  sessionId: string;
  envelope: P2PPqEnvelope;
}, memoTag: string, kind: string): Promise<P2PPqOpened> {
  const opened: P2PPqOpened =
    p2pPqVersionOf(params.localIdentity, params.peerBundle) === 2
      ? await openPqV2Envelope(params.envelope, params.localIdentity as PqV2DeviceIdentity)
      : await openPqEnvelope(params.envelope, params.localIdentity as PqDeviceIdentity);
  if (
    opened.fromAddress !== params.peerBundle.address ||
    params.envelope.senderPublicKey !== params.peerBundle.publicKey
  ) {
    throw new WlsPqEnvelopeError(`Inbound P2P ${kind} sender does not match expected peer bundle.`);
  }
  if (opened.sessionId !== params.sessionId) {
    throw new WlsPqEnvelopeError(`Inbound P2P ${kind} sessionId does not match this transfer.`);
  }
  if (opened.coordinate.pol !== "H" || opened.coordinate.dir !== "+k") {
    throw new WlsPqEnvelopeError(`Inbound P2P ${kind} must travel on H/+k.`);
  }
  if (opened.metadata.memoTag !== memoTag) {
    throw new WlsPqEnvelopeError(`Inbound P2P ${kind} tag mismatch.`);
  }
  return opened;
}

/** Seals a receiver-authored encrypted P2P reply on H/+k bound to the active PQ session. */
export async function sealP2PPqReply(params: P2PPqOneshotParams & {
  message: string;
  /** Replies are outside the ratchet: when agreed they are sealed in the notes channel at epoch 0. */
  contentChannels?: P2PContentChannelContext;
}): Promise<P2PPqEnvelope> {
  const content = await prepareContent(
    params.contentChannels, params.sessionId, 0, "notes", "p2p:reply", params.message, "text/plain; charset=utf-8");
  return sealP2PPqOneshot(params, content.plaintext, content.contentType, "p2p:reply");
}

/** Opens and authenticates a receiver-authored encrypted P2P reply bound to the active PQ session. */
export function openP2PPqReply(params: {
  localIdentity: P2PPqIdentity;
  peerBundle: P2PPqBundle;
  sessionId: string;
  envelope: P2PPqEnvelope;
}): Promise<P2PPqOpened> {
  return openP2PPqOneshot(params, "p2p:reply", "reply");
}

/**
 * Stop notice (docs/p2p-content-channels-v1-spec.md §6.1). When the recipient stops a
 * transfer because it detected a content-channel downgrade, it sends the sender one
 * signed envelope with this tag, content type and exact plaintext. The notice is signed
 * with the recipient's device key and bound to the transfer's session id, so the
 * signaling operator cannot forge one. It is never channel-sealed or marked: the
 * channel setting is exactly what the two devices disagree about.
 */
export const P2P_STOP_MEMO_TAG = "p2p:stop";
export const P2P_STOP_CONTENT_TYPE = "application/vnd.wls.p2p-stop; v=1";
export const P2P_STOP_REASON_CC_DOWNGRADE = "content-channel-downgrade";
const P2P_STOP_PLAINTEXT = JSON.stringify({ type: "stop", reason: P2P_STOP_REASON_CC_DOWNGRADE });

export function sealP2PPqStopNotice(params: P2PPqOneshotParams): Promise<P2PPqEnvelope> {
  return sealP2PPqOneshot(params, P2P_STOP_PLAINTEXT, P2P_STOP_CONTENT_TYPE, P2P_STOP_MEMO_TAG);
}

/**
 * Verifies a stop notice from the expected peer for this transfer. Anything other than
 * the exact signed downgrade notice throws, so a forged or altered notice is reported as
 * a verification failure, never as a downgrade.
 */
export async function openP2PPqStopNotice(params: {
  localIdentity: P2PPqIdentity;
  peerBundle: P2PPqBundle;
  sessionId: string;
  envelope: P2PPqEnvelope;
}): Promise<{ reason: typeof P2P_STOP_REASON_CC_DOWNGRADE; envelopeId: string }> {
  const opened = await openP2PPqOneshot(params, P2P_STOP_MEMO_TAG, "stop notice");
  if (opened.metadata.contentType !== P2P_STOP_CONTENT_TYPE || opened.plaintext !== P2P_STOP_PLAINTEXT) {
    throw new WlsPqEnvelopeError("Inbound P2P stop notice is not a recognised signed notice.");
  }
  return { reason: P2P_STOP_REASON_CC_DOWNGRADE, envelopeId: opened.envelopeId };
}

/** Produces a signed V/-k return receipt acknowledging a receiver-authored encrypted P2P reply. */
export function createP2PPqReplyAck(params: {
  localIdentity: P2PPqIdentity;
  peerBundle: P2PPqBundle;
  opened: P2PPqOpened;
}): Promise<P2PPqReceipt> {
  if (p2pPqVersionOf(params.localIdentity, params.peerBundle) === 2) {
    return createPqV2OneshotReturnReceipt(params.localIdentity as PqV2DeviceIdentity, params.opened as OpenedPqV2Envelope, {
      senderBundle: params.peerBundle as PqV2DevicePublicBundle,
    });
  }
  return createOneshotReturnReceipt(params.localIdentity as PqDeviceIdentity, params.opened as OpenedPqEnvelope, {
    senderBundle: params.peerBundle as PqDevicePublicBundle,
  });
}

/** Verifies a signed V/-k return receipt for a receiver-authored encrypted P2P reply. */
export async function verifyP2PPqReplyAck(params: {
  localIdentity: P2PPqIdentity;
  peerBundle: P2PPqBundle;
  sessionId: string;
  expectedEnvelopeId: string;
  receipt: P2PPqReceipt;
}): Promise<P2PPqVerifiedReceipt> {
  const verified: P2PPqVerifiedReceipt =
    p2pPqVersionOf(params.localIdentity, params.peerBundle) === 2
      ? await verifyPqV2ReturnReceiptOffline(params.receipt)
      : await verifyPqReturnReceiptOffline(params.receipt);
  if (verified.sessionId !== params.sessionId) {
    throw new WlsPqEnvelopeError("Post-quantum reply receipt sessionId does not match this transfer.");
  }
  if (
    verified.fromAddress !== params.peerBundle.address ||
    params.receipt.senderPublicKey !== params.peerBundle.publicKey
  ) {
    throw new WlsPqEnvelopeError("Post-quantum reply receipt sender does not match expected peer.");
  }
  if (verified.toAddress !== params.localIdentity.address) {
    throw new WlsPqEnvelopeError("Post-quantum reply receipt is addressed to a different device.");
  }
  if (verified.ackedEnvelopeId !== params.expectedEnvelopeId) {
    throw new WlsPqEnvelopeError("Post-quantum return receipt does not match the sent envelope.");
  }
  return verified;
}

/** Best-effort in-place zeroization of live ratchet session and unconsumed prekey secrets on teardown. */
export function wipeP2PPqSecrets(session: P2PPqSession | null | undefined, prekey?: P2PPqPrekey | null): void {
  if (session) {
    session.rootKey.fill(0);
    session.sendChainKey?.fill(0);
    session.recvChainKey?.fill(0);
    session.localKemSecretKeyBytes.fill(0);
    session.sendChainKey = null;
    session.recvChainKey = null;
  }
  if (prekey && !prekey.consumed) {
    prekey.kemSecretKeyBytes.fill(0);
    prekey.consumed = true;
  }
}
