/**
 * P2P content channels, version 1 (`WLS_P2P_CONTENT_CHANNELS/1`).
 *
 * Specification: docs/p2p-content-channels-v1-spec.md
 * Known-answer vectors: docs/p2p-content-channels-v1-vectors.json
 *
 * One P2P transfer session carries three kinds of content: file pieces, notes and
 * control frames (the completion summary and signed return receipts). With content
 * channels each kind is sealed under its own AES-256-GCM key, derived with
 * domain-separated HKDF-SHA256 from a per-session channel secret, the session id,
 * the epoch and the channel name. The channel name and the frame label are also
 * bound into the authenticated data. A frame sealed for one channel cannot be
 * opened, or accepted, in another.
 *
 * This is an extra sealing layer INSIDE the existing `WLS_PQ_ENVELOPE/1` and
 * `WLS_PQ_ENVELOPE/2` plaintext. Neither envelope wire format changes.
 *
 * Naming: these are "content channels". The envelope's V/H polarisation "lanes"
 * are a separate, older concept.
 */
import { hkdfSha256 } from "./wls-pq-envelope";

export const P2P_CONTENT_CHANNELS_SCHEMA = "WLS_P2P_CONTENT_CHANNELS/1";
/** Value both peers advertise in signaling (`contentChannels: 1`). */
export const P2P_CONTENT_CHANNELS_VERSION = 1 as const;
/** The fixed list of channels. The order fixes each channel's one-byte id (index + 1). */
export const P2P_CONTENT_CHANNELS = ["file", "notes", "control"] as const;
export type P2PContentChannel = (typeof P2P_CONTENT_CHANNELS)[number];

export const P2P_CC_SECRET_INFO = "NEXUS-WLS-P2P-CONTENT-CHANNEL/1 session-secret";
export const P2P_CC_KEY_DOMAIN = "NEXUS-WLS-P2P-CONTENT-CHANNEL/1 channel-key";
export const P2P_CC_AAD_DOMAIN = "NEXUS-WLS-P2P-CONTENT-CHANNEL/1 aad";
/** Envelope contentType of a channel-sealed payload. */
export const P2P_CC_CONTENT_TYPE = "application/vnd.wls.p2p-content-channel; v=1";
/**
 * Parameter an up-to-date device appends to the (encrypted, signed) envelope contentType
 * when it runs today's format because the peer's advertisement was missing.
 * Lets an up-to-date receiver notice a stripped advertisement.
 */
export const P2P_CC_CAPABLE_PARAM = "wls-content-channels=1";

export const P2P_CC_FRAME_VERSION = 1;
export const P2P_CC_NONCE_BYTES = 12;
export const P2P_CC_HEADER_BYTES = 1 + 1 + 4 + P2P_CC_NONCE_BYTES;
const GCM_TAG_BYTES = 16;
const MAX_EPOCH = 0xffffffff;

/**
 * Negotiated content-channel mode of one transfer, as seen by this device.
 * - "agreed": both devices advertised support; every frame must be channel-sealed.
 * - "peer-unsupported": this device advertised support but the peer's advertisement
 *   was missing. Today's format runs, marked with {@link P2P_CC_CAPABLE_PARAM};
 *   an up-to-date peer that sees the mark stops the transfer (downgrade detected).
 * Absent: content channels are not in play (older code path, unchanged behaviour).
 */
export type P2PContentChannelMode = "agreed" | "peer-unsupported";

export class P2PContentChannelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "P2PContentChannelError";
  }
}

export const P2P_CC_DOWNGRADE_MESSAGE =
  "Sealed channel downgrade detected: both devices support separate sealed channels, but the setting was removed on the way. Transfer stopped.";
/**
 * The recipient detected a stripped advertisement. Carries the authenticated envelope
 * session id so the recipient can send the sender a signed stop notice
 * (docs/p2p-content-channels-v1-spec.md §6.1).
 */
export class P2PContentChannelDowngradeError extends P2PContentChannelError {
  constructor(readonly sessionId?: string) {
    super(P2P_CC_DOWNGRADE_MESSAGE);
    this.name = "P2PContentChannelDowngradeError";
  }
}
/** Shown on the sender once a signed stop notice from the recipient has been verified. */
export const P2P_CC_PEER_STOPPED_MESSAGE =
  "The other device stopped the transfer: it detected a sealed channel downgrade. Both devices support separate sealed channels, but the setting was removed on the way. The transfer was not completed.";
export const P2P_CC_OUTSIDE_MESSAGE =
  "Separate sealed channels were agreed, but the other device sent a frame outside them. Transfer stopped.";

const utf8 = new TextEncoder();
const toBuf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export function contentChannelId(channel: P2PContentChannel): number {
  const index = P2P_CONTENT_CHANNELS.indexOf(channel);
  if (index < 0) throw new P2PContentChannelError("Unknown sealed channel.");
  return index + 1;
}

function channelFromId(id: number): P2PContentChannel | null {
  return P2P_CONTENT_CHANNELS[id - 1] ?? null;
}

function checkEpoch(epoch: number) {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > MAX_EPOCH) {
    throw new P2PContentChannelError("Sealed channel epoch out of range.");
  }
}

function checkSessionId(sessionId: string) {
  if (typeof sessionId !== "string" || sessionId.length < 1 || sessionId.length > 128) {
    throw new P2PContentChannelError("Sealed channel session id is invalid.");
  }
}

/**
 * Per-session channel secret: HKDF-SHA256(ikm = epoch-0 ratchet root key,
 * salt = UTF-8(sessionId), info = UTF-8(P2P_CC_SECRET_INFO), 32 bytes).
 * Both peers hold the same epoch-0 root key once the session is established.
 */
export async function deriveContentChannelSecret(epoch0RootKey: Uint8Array, sessionId: string): Promise<Uint8Array> {
  checkSessionId(sessionId);
  if (!(epoch0RootKey instanceof Uint8Array) || epoch0RootKey.length !== 32) {
    throw new P2PContentChannelError("Sealed channel root key must be 32 bytes.");
  }
  return hkdfSha256(epoch0RootKey, utf8.encode(sessionId), P2P_CC_SECRET_INFO, 32);
}

/** Canonical HKDF info of one channel key: JSON `[P2P_CC_KEY_DOMAIN, epoch, channel]`. */
export function contentChannelKeyInfo(epoch: number, channel: P2PContentChannel): string {
  return JSON.stringify([P2P_CC_KEY_DOMAIN, epoch, channel]);
}

/** Canonical authenticated data: JSON `[P2P_CC_AAD_DOMAIN, sessionId, epoch, channel, label]`. */
export function contentChannelAad(sessionId: string, epoch: number, channel: P2PContentChannel, label: string): string {
  return JSON.stringify([P2P_CC_AAD_DOMAIN, sessionId, epoch, channel, label]);
}

/** Channel key: HKDF-SHA256(ikm = channel secret, salt = UTF-8(sessionId), info = key info, 32 bytes). */
export async function deriveContentChannelKey(
  secret: Uint8Array,
  sessionId: string,
  epoch: number,
  channel: P2PContentChannel,
): Promise<Uint8Array> {
  checkSessionId(sessionId);
  checkEpoch(epoch);
  contentChannelId(channel);
  if (!(secret instanceof Uint8Array) || secret.length !== 32) {
    throw new P2PContentChannelError("Sealed channel secret must be 32 bytes.");
  }
  return hkdfSha256(secret, utf8.encode(sessionId), contentChannelKeyInfo(epoch, channel), 32);
}

function checkLabel(label: string) {
  if (typeof label !== "string" || label.length < 1 || label.length > 64) {
    throw new P2PContentChannelError("Sealed channel frame label is invalid.");
  }
}

/**
 * Seals `plaintext` for one channel. Frame bytes:
 * `version(1) || channelId(1) || epoch(u32 BE) || nonce(12) || AES-256-GCM(ciphertext || tag)`.
 */
export async function sealContentChannelFrame(params: {
  secret: Uint8Array;
  sessionId: string;
  epoch: number;
  channel: P2PContentChannel;
  label: string;
  plaintext: Uint8Array;
}): Promise<Uint8Array> {
  checkLabel(params.label);
  const key = await deriveContentChannelKey(params.secret, params.sessionId, params.epoch, params.channel);
  const nonce = crypto.getRandomValues(new Uint8Array(P2P_CC_NONCE_BYTES));
  const aad = utf8.encode(contentChannelAad(params.sessionId, params.epoch, params.channel, params.label));
  try {
    const cryptoKey = await crypto.subtle.importKey("raw", toBuf(key), { name: "AES-GCM" }, false, ["encrypt"]);
    const sealed = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toBuf(nonce), additionalData: toBuf(aad), tagLength: 128 },
      cryptoKey,
      toBuf(params.plaintext),
    ));
    const out = new Uint8Array(P2P_CC_HEADER_BYTES + sealed.length);
    out[0] = P2P_CC_FRAME_VERSION;
    out[1] = contentChannelId(params.channel);
    new DataView(out.buffer).setUint32(2, params.epoch, false);
    out.set(nonce, 6);
    out.set(sealed, P2P_CC_HEADER_BYTES);
    return out;
  } finally {
    key.fill(0);
  }
}

/** Reads the unauthenticated frame header (used for routing and clear error messages only). */
export function readContentChannelHeader(frame: Uint8Array): { channel: P2PContentChannel | null; epoch: number } {
  if (!(frame instanceof Uint8Array) || frame.length < P2P_CC_HEADER_BYTES + GCM_TAG_BYTES || frame[0] !== P2P_CC_FRAME_VERSION) {
    throw new P2PContentChannelError("Malformed sealed channel frame.");
  }
  return { channel: channelFromId(frame[1]), epoch: new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(2, false) };
}

/**
 * Opens a frame expected on `expectedChannel` with `label`. The key is always derived
 * from the EXPECTED channel, never from the header, so a frame moved to another
 * channel cannot decrypt even if its header byte is rewritten.
 */
export async function openContentChannelFrame(params: {
  secret: Uint8Array;
  sessionId: string;
  expectedChannel: P2PContentChannel;
  label: string;
  frame: Uint8Array;
  /** When set, the frame's epoch must equal this value. */
  expectedEpoch?: number;
}): Promise<{ epoch: number; plaintext: Uint8Array }> {
  checkLabel(params.label);
  const header = readContentChannelHeader(params.frame);
  if (header.channel !== params.expectedChannel) {
    throw new P2PContentChannelError(
      `A frame sealed for the ${header.channel ?? "unknown"} channel was presented on the ${params.expectedChannel} channel. Sealed channel check failed; transfer stopped.`,
    );
  }
  if (params.expectedEpoch !== undefined && header.epoch !== params.expectedEpoch) {
    throw new P2PContentChannelError("Sealed channel frame epoch does not match its envelope.");
  }
  const key = await deriveContentChannelKey(params.secret, params.sessionId, header.epoch, params.expectedChannel);
  const aad = utf8.encode(contentChannelAad(params.sessionId, header.epoch, params.expectedChannel, params.label));
  try {
    const cryptoKey = await crypto.subtle.importKey("raw", toBuf(key), { name: "AES-GCM" }, false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toBuf(params.frame.subarray(6, P2P_CC_HEADER_BYTES)), additionalData: toBuf(aad), tagLength: 128 },
      cryptoKey,
      toBuf(params.frame.subarray(P2P_CC_HEADER_BYTES)),
    );
    return { epoch: header.epoch, plaintext: new Uint8Array(plain) };
  } catch {
    throw new P2PContentChannelError(
      `Sealed channel check failed: the frame does not open on the ${params.expectedChannel} channel. Transfer stopped.`,
    );
  } finally {
    key.fill(0);
  }
}

/** True when an envelope contentType carries the "this device supports content channels" mark. */
export function hasContentChannelCapableMark(contentType: string): boolean {
  return contentType.split(";").some(part => part.trim() === P2P_CC_CAPABLE_PARAM);
}

export function markContentChannelCapable(contentType: string): string {
  return `${contentType}; ${P2P_CC_CAPABLE_PARAM}`;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(text: string): Uint8Array {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
    throw new P2PContentChannelError("Malformed sealed channel frame encoding.");
  }
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** The channels a transfer uses: file transfers use all three; a standalone note has no file channel. */
export function contentChannelsForTransfer(noteOnly: boolean): P2PContentChannel[] {
  return noteOnly ? ["notes", "control"] : ["file", "notes", "control"];
}
