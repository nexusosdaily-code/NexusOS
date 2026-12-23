import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { signMlDsa65, verifyMlDsa65 } from "./wls-ml-dsa-native";
import { XWing } from "@noble/post-quantum/hybrid.js";
import { portableCanonical } from "./wls-portable-proof";
import {
  computeDeviceKeyId,
  deriveDeviceAddress,
  generateDeviceIdentity,
  SELF_CUSTODIAL_CUSTODY,
  SELF_CUSTODIAL_SCHEME,
} from "./wls-self-custodial-tx";
import {
  MAX_PQ_ENVELOPE_PLAINTEXT_BYTES,
  MAX_PQ_RATCHET_SKIP,
  WLS_PQ_AEAD_SCHEME,
  WLS_PQ_KDF_SCHEME,
  WlsPqEnvelopeError,
  hkdfSha256,
  validateWlsCoordinate,
  type WlsCoordinate,
  type WlsPolarisation,
  type WlsPropagationDir,
} from "./wls-pq-envelope";

/**
 * Post-Quantum WLS Envelope, version 2 (`WLS_PQ_ENVELOPE/2`).
 *
 * Specification: docs/wls-pq-envelope-v2-spec.md. Version 1 (`./wls-pq-envelope`) is
 * left byte-for-byte unchanged and keeps opening every stored v1 object.
 *
 * Differences from version 1:
 * - Key agreement: X-Wing (ML-KEM-768 + X25519, fixed SHA3-256 combiner) as pinned in
 *   draft-connolly-cfrg-xwing-kem-09, using the audited `@noble/post-quantum` XWing
 *   implementation. Used at one-shot sealing, prekey bootstrap and each −k rotation.
 * - Binary wire fields use canonical unpadded base64url instead of hex. Digests and
 *   identifiers (envelopeId, receiptId, kemKeyId, signerKeyId, sessionId, payloadSha256,
 *   transcriptConfirmation) and wls1 addresses stay lowercase hex.
 * - The coordinate tuple is bound into the chain-step, message-key and rotation HKDF
 *   info strings, not only the lane keys and AEAD AAD.
 * - Deferred v1 review items are closed: exact V-lane metadata check on open,
 *   one-shot coordinates must be `pol: "H"`, and one-shot receipts carry no rotation
 *   fields (they no longer self-encapsulate to a long-term key).
 */

export const WLS_PQ_ENVELOPE_V2_SCHEMA = "WLS_PQ_ENVELOPE/2" as const;
export const WLS_PQ_RECEIPT_V2_SCHEMA = "WLS_PQ_RECEIPT/2" as const;
export const WLS_PQ_BUNDLE_V2_SCHEMA = "WLS_PQ_DEVICE_BUNDLE/2" as const;
export const WLS_PQ_PREKEY_V2_SCHEMA = "WLS_PQ_PREKEY/2" as const;

/** Pinned X-Wing draft revision (spec §3). Changing it is a new envelope version. */
export const XWING_DRAFT = "draft-connolly-cfrg-xwing-kem-09" as const;
export const WLS_PQ_V2_KEM_SCHEME = `X-Wing/${XWING_DRAFT}` as const;
export const WLS_PQ_V2_SIGN_SCHEME = SELF_CUSTODIAL_SCHEME;

export const WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN = "NEXUS-WLS-PQ-ENVELOPE-V2" as const;
export const WLS_PQ_V2_RECEIPT_SIGN_DOMAIN = "NEXUS-WLS-PQ-RECEIPT-V2" as const;
export const WLS_PQ_V2_BUNDLE_SIGN_DOMAIN = "NEXUS-WLS-PQ-BUNDLE-V2" as const;
export const WLS_PQ_V2_PREKEY_SIGN_DOMAIN = "NEXUS-WLS-PQ-PREKEY-V2" as const;
export const WLS_PQ_V2_AAD_DOMAIN = "NEXUS-WLS-PQ-AAD-V2" as const;
export const WLS_PQ_V2_KEM_SEED_INFO = "NEXUS-WLS-PQ-XWING-SEED-V2" as const;
export const WLS_PQ_V2_HKDF_ROOT_INFO = "NEXUS-WLS-PQ-ROOT-V2" as const;
export const WLS_PQ_V2_HKDF_CHAIN_INFO = "NEXUS-WLS-PQ-CHAIN-V2" as const;
export const WLS_PQ_V2_HKDF_H_LANE_INFO = "NEXUS-WLS-PQ-LANE-H-V2" as const;
export const WLS_PQ_V2_HKDF_V_LANE_INFO = "NEXUS-WLS-PQ-LANE-V-V2" as const;
export const WLS_PQ_V2_HKDF_MSG_KEY_INFO = "NEXUS-WLS-PQ-MSG-KEY-V2" as const;
export const WLS_PQ_V2_HKDF_CHAIN_STEP_INFO = "NEXUS-WLS-PQ-CHAIN-STEP-V2" as const;
export const WLS_PQ_V2_HKDF_ROTATE_INFO = "NEXUS-WLS-PQ-ROTATE-ROOT-V2" as const;
export const WLS_PQ_V2_HKDF_TRANSCRIPT_INFO = "NEXUS-WLS-PQ-TRANSCRIPT-CONFIRM-V2" as const;
export const WLS_PQ_V2_TRANSCRIPT_DOMAIN = "WLS_PQ_TRANSCRIPT/2" as const;

export const XWING_PUBLIC_KEY_BYTES = 1216;
export const XWING_SECRET_KEY_BYTES = 32;
export const XWING_CIPHERTEXT_BYTES = 1120;
export const XWING_SHARED_SECRET_BYTES = 32;
/** Encapsulation randomness: 32 bytes ML-KEM coins + 32 bytes X25519 ephemeral (draft-09 §5.4). */
export const XWING_ENCAPS_SEED_BYTES = 64;
export const ML_DSA65_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA65_SIGNATURE_BYTES = 3309;
export const AES_GCM_IV_BYTES = 12;
export const AES_GCM_TAG_BYTES = 16;

const MAX_CONTENT_TYPE_CHARS = 255;
const MAX_MEMO_TAG_CHARS = 256;

// ============================================================================
// Types
// ============================================================================

export interface UnsignedPqV2DevicePublicBundle {
  schema: typeof WLS_PQ_BUNDLE_V2_SCHEMA;
  address: string;
  signerKeyId: string;
  kemKeyId: string;
  signingScheme: typeof WLS_PQ_V2_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_V2_KEM_SCHEME;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
  /** base64url ML-DSA-65 public key (1952 bytes). */
  publicKey: string;
  /** base64url X-Wing public key (1216 bytes). */
  kemPublicKey: string;
  createdAt: string;
}

export interface PqV2DevicePublicBundle extends UnsignedPqV2DevicePublicBundle {
  /** base64url ML-DSA-65 signature (3309 bytes). */
  bundleSignature: string;
}

/** Local-only v2 identity. Never shared; `toPqV2PublicBundle` strips the secrets. */
export interface PqV2DeviceIdentity extends PqV2DevicePublicBundle {
  /** ML-DSA-65 secret key, lowercase hex (identical to the v1 identity's `secretKey`). */
  secretKey: string;
  /** X-Wing 32-byte secret seed, base64url. */
  kemSecretKey: string;
}

/** Signing-only identity kept by v2 ratchet sessions. `publicKey` is hex (as in v1). */
export interface PqV2SigningIdentity {
  address: string;
  signerKeyId: string;
  publicKeyHex: string;
  secretKey: string;
}

export interface UnsignedPqV2SignedPrekeyPublic {
  schema: typeof WLS_PQ_PREKEY_V2_SCHEMA;
  prekeyId: string;
  ownerAddress: string;
  ownerPublicKey: string;
  signingScheme: typeof WLS_PQ_V2_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_V2_KEM_SCHEME;
  kemPublicKey: string;
  kemKeyId: string;
  createdAt: string;
}

export interface PqV2SignedPrekeyPublic extends UnsignedPqV2SignedPrekeyPublic {
  signature: string;
}

export interface PqV2SessionPrekey {
  readonly publicPrekey: PqV2SignedPrekeyPublic;
  /** Mutable 32-byte X-Wing secret seed; zeroed in place upon session bootstrap. */
  readonly kemSecretKeyBytes: Uint8Array;
  consumed: boolean;
}

export interface PqV2EncryptedLane {
  coord: WlsCoordinate;
  /** base64url 12-byte AES-GCM IV. */
  iv: string;
  /** base64url AES-GCM ciphertext including the 16-byte tag. */
  ciphertext: string;
}

export interface PqV2VerticalLaneMetadata {
  sessionId: string;
  epoch: number;
  counter: number;
  prevChainLength: number;
  payloadSha256: string;
  contentType: string;
  createdAt: string;
  memoTag: string | null;
}

export type PqV2EnvelopeMode = "oneshot" | "ratchet";

export interface UnsignedPqV2Envelope {
  schema: typeof WLS_PQ_ENVELOPE_V2_SCHEMA;
  signingScheme: typeof WLS_PQ_V2_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_V2_KEM_SCHEME;
  aeadScheme: typeof WLS_PQ_AEAD_SCHEME;
  kdfScheme: typeof WLS_PQ_KDF_SCHEME;
  mode: PqV2EnvelopeMode;
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  senderPublicKey: string;
  senderEphemeralKemPublicKey: string | null;
  recipientKemKeyId: string;
  kemCiphertext: string | null;
  coordinate: WlsCoordinate;
  vLane: PqV2EncryptedLane;
  hLane: PqV2EncryptedLane;
  createdAt: string;
}

export interface SignedPqV2Envelope extends UnsignedPqV2Envelope {
  envelopeId: string;
  signature: string;
}

export interface VerifiedPqV2EnvelopeOuter {
  ok: true;
  version: 2;
  envelopeId: string;
  mode: PqV2EnvelopeMode;
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  signerKeyId: string;
  recipientKemKeyId: string;
  coordinate: WlsCoordinate;
  createdAt: string;
  verifiedOffline: true;
}

export interface OpenedPqV2Envelope extends Omit<VerifiedPqV2EnvelopeOuter, "ok"> {
  ok: true;
  plaintext: string;
  plaintextBytes: Uint8Array;
  contentType: string;
  metadata: PqV2VerticalLaneMetadata;
}

export interface UnsignedPqV2ReturnReceipt {
  schema: typeof WLS_PQ_RECEIPT_V2_SCHEMA;
  signingScheme: typeof WLS_PQ_V2_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_V2_KEM_SCHEME;
  kdfScheme: typeof WLS_PQ_KDF_SCHEME;
  mode: PqV2EnvelopeMode;
  sessionId: string;
  fromAddress: string;
  toAddress: string;
  senderPublicKey: string;
  ackedEnvelopeId: string;
  ackedEpoch: number;
  ackedCounter: number;
  coordinate: WlsCoordinate; // pol "V", dir "-k"
  receivedAt: string;
  /** Ratchet receipts only (all four present together). */
  nextEpoch?: number;
  rotationKemCiphertext?: string;
  responderNextKemPublicKey?: string;
  transcriptConfirmation?: string;
}

export interface SignedPqV2ReturnReceipt extends UnsignedPqV2ReturnReceipt {
  receiptId: string;
  signature: string;
}

export interface VerifiedPqV2ReturnReceipt {
  ok: true;
  version: 2;
  receiptId: string;
  mode: PqV2EnvelopeMode;
  sessionId: string;
  fromAddress: string;
  toAddress: string;
  signerKeyId: string;
  ackedEnvelopeId: string;
  ackedEpoch: number;
  ackedCounter: number;
  nextEpoch: number | null;
  responderNextKemKeyId: string | null;
  coordinate: WlsCoordinate;
  receivedAt: string;
  transcriptConfirmation: string | null;
  verifiedOffline: true;
}

export interface AppliedPqV2ReturnReceipt extends VerifiedPqV2ReturnReceipt {
  transcriptStatus: "confirmed";
}

export interface WlsPqV2RatchetSession {
  readonly version: 2;
  readonly role: "initiator" | "responder";
  readonly sessionId: string;
  readonly localSigner: PqV2SigningIdentity;
  readonly peerBundle: PqV2DevicePublicBundle;
  /** Every +k frame of the session travels on Ψ(baseWdm, baseOam, H, +k). */
  readonly baseWdm: number;
  readonly baseOam: number;
  epoch: number;
  sendCounter: number;
  recvCounter: number;
  prevChainLength: number;
  rootKey: Uint8Array;
  sendChainKey: Uint8Array | null;
  recvChainKey: Uint8Array | null;
  pendingInitialKemCiphertext: string | null;
  pendingSenderEphemeralKemPublicKey: string | null;
  localKemPublicKey: string;
  /** 32-byte X-Wing secret seed of the current ephemeral key (wiped on rotation). */
  localKemSecretKeyBytes: Uint8Array;
  localKemKeyId: string;
  peerKemPublicKey: string;
  peerKemKeyId: string;
  erasedKeyCount: number;
  sendTranscript: string[];
  recvTranscript: string[];
}

// ============================================================================
// Encoding helpers
// ============================================================================

const HEX64_RE = /^[a-f0-9]{64}$/;
const HEX_RE = /^[a-f0-9]*$/;
const B64U_RE = /^[A-Za-z0-9_-]*$/;
const SECRET_KEY_HEX_RE = /^[a-f0-9]{8064}$/;
const DEVICE_ADDR_RE = /^wls1[a-f0-9]{40}$/;
const SESSION_ID_RE = /^[a-f0-9]{32,64}$/;
const ISO_UTC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const B64U_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64U_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64U_ALPHABET.length; i++) t[B64U_ALPHABET.charCodeAt(i)] = i;
  return t;
})();

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();

function asBuf(bytes: Uint8Array): BufferSource {
  return bytes as BufferSource;
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function fromHex(hex: string, label: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !HEX_RE.test(hex)) {
    throw new WlsPqEnvelopeError(`Invalid hexadecimal encoding for ${label}.`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Number of base64url characters (unpadded) for `n` bytes. */
export function base64UrlLength(n: number): number {
  return Math.floor(n / 3) * 4 + [0, 2, 3][n % 3];
}

/** Canonical unpadded base64url (RFC 4648 §5) encoding. */
export function toBase64Url(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64U_ALPHABET[(n >> 18) & 63] + B64U_ALPHABET[(n >> 12) & 63] + B64U_ALPHABET[(n >> 6) & 63] + B64U_ALPHABET[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += B64U_ALPHABET[(n >> 18) & 63] + B64U_ALPHABET[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64U_ALPHABET[(n >> 18) & 63] + B64U_ALPHABET[(n >> 12) & 63] + B64U_ALPHABET[(n >> 6) & 63];
  }
  return out;
}

/**
 * Strict canonical base64url decoder: unpadded alphabet only, no whitespace, zero
 * trailing bits (so every byte string has exactly one accepted text form), and an
 * optional exact decoded length.
 */
export function fromBase64Url(text: string, label: string, expectedBytes?: number): Uint8Array {
  if (typeof text !== "string" || !B64U_RE.test(text) || text.length % 4 === 1) {
    throw new WlsPqEnvelopeError(`Invalid base64url encoding for ${label}.`);
  }
  const fullGroups = Math.floor(text.length / 4);
  const rem = text.length % 4;
  const outLen = fullGroups * 3 + (rem === 0 ? 0 : rem - 1);
  if (expectedBytes !== undefined && outLen !== expectedBytes) {
    throw new WlsPqEnvelopeError(`Invalid length for ${label}: expected ${expectedBytes} bytes.`);
  }
  const out = new Uint8Array(outLen);
  let o = 0;
  let i = 0;
  const val = (c: number) => B64U_LOOKUP[c];
  for (; i + 4 <= text.length; i += 4) {
    const n = (val(text.charCodeAt(i)) << 18) | (val(text.charCodeAt(i + 1)) << 12) |
      (val(text.charCodeAt(i + 2)) << 6) | val(text.charCodeAt(i + 3));
    out[o++] = (n >> 16) & 255;
    out[o++] = (n >> 8) & 255;
    out[o++] = n & 255;
  }
  if (rem === 2) {
    const a = val(text.charCodeAt(i));
    const b = val(text.charCodeAt(i + 1));
    if ((b & 15) !== 0) throw new WlsPqEnvelopeError(`Non-canonical base64url encoding for ${label}.`);
    out[o++] = ((a << 2) | (b >> 4)) & 255;
  } else if (rem === 3) {
    const a = val(text.charCodeAt(i));
    const b = val(text.charCodeAt(i + 1));
    const c = val(text.charCodeAt(i + 2));
    if ((c & 3) !== 0) throw new WlsPqEnvelopeError(`Non-canonical base64url encoding for ${label}.`);
    out[o++] = ((a << 2) | (b >> 4)) & 255;
    out[o++] = ((b << 4) | (c >> 2)) & 255;
  }
  return out;
}

function isB64uOfLength(v: unknown, bytes: number): v is string {
  return typeof v === "string" && v.length === base64UrlLength(bytes) && B64U_RE.test(v) && canonicalB64u(v);
}

function canonicalB64u(v: string): boolean {
  try {
    return toBase64Url(fromBase64Url(v, "value")) === v;
  } catch {
    return false;
  }
}

function wipeBytes(buf: Uint8Array | null | undefined): void {
  if (buf) buf.fill(0);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isIsoUtc(v: unknown): v is string {
  return typeof v === "string" && ISO_UTC_RE.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", asBuf(bytes))));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function sameKeys(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(obj).sort().join(",") === [...keys].sort().join(",");
}

// ============================================================================
// X-Wing (draft-connolly-cfrg-xwing-kem-09)
// ============================================================================

/** X-Wing key generation from a 32-byte seed. The returned secret key is a fresh copy of the seed. */
export function xwingKeygen(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  if (seed !== undefined && (!(seed instanceof Uint8Array) || seed.length !== XWING_SECRET_KEY_BYTES)) {
    throw new WlsPqEnvelopeError(`X-Wing seed must be exactly ${XWING_SECRET_KEY_BYTES} bytes.`);
  }
  const seedCopy = seed ? new Uint8Array(seed) : randomBytes(XWING_SECRET_KEY_BYTES);
  const pair = XWing.keygen(seedCopy);
  const secretKey = new Uint8Array(pair.secretKey);
  wipeBytes(pair.secretKey);
  wipeBytes(seedCopy);
  if (pair.publicKey.length !== XWING_PUBLIC_KEY_BYTES || secretKey.length !== XWING_SECRET_KEY_BYTES) {
    throw new WlsPqEnvelopeError("X-Wing key generation returned unexpected key sizes.");
  }
  return { publicKey: pair.publicKey, secretKey };
}

/** X-Wing encapsulation. `eseed` (64 bytes) is only for known-answer tests. */
export function xwingEncapsulate(
  publicKey: Uint8Array,
  eseed?: Uint8Array,
): { cipherText: Uint8Array; sharedSecret: Uint8Array } {
  if (publicKey.length !== XWING_PUBLIC_KEY_BYTES) {
    throw new WlsPqEnvelopeError("Invalid X-Wing public key length.");
  }
  if (eseed !== undefined && eseed.length !== XWING_ENCAPS_SEED_BYTES) {
    throw new WlsPqEnvelopeError(`X-Wing encapsulation seed must be exactly ${XWING_ENCAPS_SEED_BYTES} bytes.`);
  }
  const out = eseed ? XWing.encapsulate(publicKey, eseed) : XWing.encapsulate(publicKey);
  return { cipherText: out.cipherText, sharedSecret: out.sharedSecret };
}

export function xwingDecapsulate(cipherText: Uint8Array, secretKey: Uint8Array): Uint8Array {
  if (cipherText.length !== XWING_CIPHERTEXT_BYTES || secretKey.length !== XWING_SECRET_KEY_BYTES) {
    throw new WlsPqEnvelopeError("Invalid X-Wing ciphertext or secret key length.");
  }
  return XWing.decapsulate(cipherText, secretKey);
}

/** v2 KEM key ID: lowercase hex SHA-256 of the raw 1216-byte X-Wing public key. */
export async function computeXWingKeyId(kemPublicKeyB64u: string): Promise<string> {
  return sha256Hex(fromBase64Url(kemPublicKeyB64u, "X-Wing public key", XWING_PUBLIC_KEY_BYTES));
}

function mlDsaPublicKeyHex(publicKeyB64u: string, label: string): string {
  return toHex(fromBase64Url(publicKeyB64u, label, ML_DSA65_PUBLIC_KEY_BYTES));
}

// ============================================================================
// Version detection & negotiation
// ============================================================================

export type PqEnvelopeVersion = 1 | 2;

/** Reads the envelope/receipt/bundle/prekey version from its `schema` field (no verification). */
export function pqObjectVersion(value: unknown): PqEnvelopeVersion | null {
  if (!isPlainObject(value) || typeof value.schema !== "string") return null;
  const m = /^WLS_PQ_(?:ENVELOPE|RECEIPT|DEVICE_BUNDLE|PREKEY)\/([12])$/.exec(value.schema);
  return m ? (Number(m[1]) as PqEnvelopeVersion) : null;
}

/**
 * Negotiation rule (spec §8): version 2 only when this device has a v2 bundle AND the
 * peer has published a v2 bundle (and, for sessions, a v2 prekey); otherwise version 1.
 */
export function selectPqEnvelopeVersion(params: {
  localHasV2: boolean;
  peerV2Bundle: unknown;
  peerV2Prekey?: unknown;
  requirePrekey?: boolean;
}): PqEnvelopeVersion {
  if (!params.localHasV2) return 1;
  if (pqObjectVersion(params.peerV2Bundle) !== 2) return 1;
  if (params.requirePrekey && pqObjectVersion(params.peerV2Prekey) !== 2) return 1;
  return 2;
}

// ============================================================================
// Device bundles
// ============================================================================

export function pqV2BundleSigningBytes(unsigned: UnsignedPqV2DevicePublicBundle): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_V2_BUNDLE_SIGN_DOMAIN, unsigned]));
}

async function buildV2Identity(
  signing: { address: string; signerKeyId: string; publicKeyHex: string; secretKey: string; createdAt: string },
  kemSeed: Uint8Array,
): Promise<PqV2DeviceIdentity> {
  const pair = xwingKeygen(kemSeed);
  try {
    const kemPublicKey = toBase64Url(pair.publicKey);
    const unsigned: UnsignedPqV2DevicePublicBundle = {
      schema: WLS_PQ_BUNDLE_V2_SCHEMA,
      address: signing.address,
      signerKeyId: signing.signerKeyId,
      kemKeyId: await computeXWingKeyId(kemPublicKey),
      signingScheme: WLS_PQ_V2_SIGN_SCHEME,
      kemScheme: WLS_PQ_V2_KEM_SCHEME,
      custody: SELF_CUSTODIAL_CUSTODY,
      publicKey: toBase64Url(fromHex(signing.publicKeyHex, "publicKey")),
      kemPublicKey,
      createdAt: signing.createdAt,
    };
    const sig = ml_dsa65.sign(pqV2BundleSigningBytes(unsigned), fromHex(signing.secretKey, "secretKey"));
    return { ...unsigned, bundleSignature: toBase64Url(sig), secretKey: signing.secretKey, kemSecretKey: toBase64Url(pair.secretKey) };
  } finally {
    wipeBytes(pair.secretKey);
  }
}

/**
 * Adds an X-Wing key to an existing ML-DSA-65 identity (same `wls1` address and
 * signer as its v1 bundle). `kemSeed` (32 bytes) is optional; a fresh random seed is
 * used otherwise. The caller keeps its v1 identity unchanged.
 */
export async function attachXWingToIdentity(
  identity: { address: string; publicKey: string; secretKey: string; createdAt: string },
  kemSeed?: Uint8Array,
): Promise<PqV2DeviceIdentity> {
  if (!/^[a-f0-9]{3904}$/.test(identity.publicKey) || !SECRET_KEY_HEX_RE.test(identity.secretKey)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 device identity.");
  }
  const [address, signerKeyId] = await Promise.all([
    deriveDeviceAddress(identity.publicKey),
    computeDeviceKeyId(identity.publicKey),
  ]);
  if (address !== identity.address) {
    throw new WlsPqEnvelopeError("Device identity address does not match its ML-DSA-65 public key.");
  }
  const createdAt = isIsoUtc(identity.createdAt) ? identity.createdAt : new Date().toISOString();
  const seed = kemSeed ?? randomBytes(XWING_SECRET_KEY_BYTES);
  try {
    return await buildV2Identity(
      { address, signerKeyId, publicKeyHex: identity.publicKey, secretKey: identity.secretKey, createdAt },
      seed,
    );
  } finally {
    if (seed !== kemSeed) wipeBytes(seed);
  }
}

/**
 * Generates a v2 identity. With `signingSeed` (32 bytes) and no `kemSeed`, the X-Wing
 * seed is HKDF(signingSeed, address, "NEXUS-WLS-PQ-XWING-SEED-V2", 32).
 */
export async function generatePqV2DeviceIdentity(options?: {
  signingSeed?: Uint8Array;
  kemSeed?: Uint8Array;
  createdAt?: string;
}): Promise<PqV2DeviceIdentity> {
  const signing = await generateDeviceIdentity(options?.signingSeed);
  const createdAt = options?.createdAt ?? signing.createdAt;
  if (!isIsoUtc(createdAt)) throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  let seed: Uint8Array;
  if (options?.kemSeed !== undefined) seed = options.kemSeed;
  else if (options?.signingSeed !== undefined) {
    seed = await hkdfSha256(options.signingSeed, utf8.encode(signing.address), WLS_PQ_V2_KEM_SEED_INFO, XWING_SECRET_KEY_BYTES);
  } else seed = randomBytes(XWING_SECRET_KEY_BYTES);
  try {
    return await buildV2Identity(
      { address: signing.address, signerKeyId: signing.signerKeyId, publicKeyHex: signing.publicKey, secretKey: signing.secretKey, createdAt },
      seed,
    );
  } finally {
    if (seed !== options?.kemSeed) wipeBytes(seed);
  }
}

export function toPqV2PublicBundle(identity: PqV2DeviceIdentity): PqV2DevicePublicBundle {
  return {
    schema: identity.schema,
    address: identity.address,
    signerKeyId: identity.signerKeyId,
    kemKeyId: identity.kemKeyId,
    signingScheme: identity.signingScheme,
    kemScheme: identity.kemScheme,
    custody: identity.custody,
    publicKey: identity.publicKey,
    kemPublicKey: identity.kemPublicKey,
    createdAt: identity.createdAt,
    bundleSignature: identity.bundleSignature,
  };
}

const BUNDLE_KEYS = [
  "address", "bundleSignature", "createdAt", "custody", "kemKeyId", "kemPublicKey",
  "kemScheme", "publicKey", "schema", "signerKeyId", "signingScheme",
] as const;

/** Cheap structural check (exact key set, schema, field lengths). No signature verification. */
export function isPqV2PublicBundleShape(value: unknown): value is PqV2DevicePublicBundle {
  return (
    isPlainObject(value) &&
    sameKeys(value, BUNDLE_KEYS) &&
    value.schema === WLS_PQ_BUNDLE_V2_SCHEMA &&
    value.signingScheme === WLS_PQ_V2_SIGN_SCHEME &&
    value.kemScheme === WLS_PQ_V2_KEM_SCHEME &&
    value.custody === SELF_CUSTODIAL_CUSTODY &&
    typeof value.address === "string" && DEVICE_ADDR_RE.test(value.address) &&
    typeof value.signerKeyId === "string" && HEX64_RE.test(value.signerKeyId) &&
    typeof value.kemKeyId === "string" && HEX64_RE.test(value.kemKeyId) &&
    isB64uOfLength(value.publicKey, ML_DSA65_PUBLIC_KEY_BYTES) &&
    isB64uOfLength(value.kemPublicKey, XWING_PUBLIC_KEY_BYTES) &&
    isB64uOfLength(value.bundleSignature, ML_DSA65_SIGNATURE_BYTES) &&
    isIsoUtc(value.createdAt)
  );
}

/** Verifies a `WLS_PQ_DEVICE_BUNDLE/2` offline: exact shape, derived IDs and the ML-DSA-65 binding signature. */
export async function verifyPqV2PublicBundle(
  bundle: unknown,
): Promise<{ ok: true; address: string; signerKeyId: string; kemKeyId: string; publicKeyHex: string }> {
  if (!isPqV2PublicBundleShape(bundle)) {
    throw new WlsPqEnvelopeError("Invalid WLS_PQ_DEVICE_BUNDLE/2 structure or field encoding.");
  }
  const publicKeyHex = mlDsaPublicKeyHex(bundle.publicKey, "publicKey");
  const [address, signerKeyId, kemKeyId] = await Promise.all([
    deriveDeviceAddress(publicKeyHex),
    computeDeviceKeyId(publicKeyHex),
    computeXWingKeyId(bundle.kemPublicKey),
  ]);
  if (bundle.address !== address) throw new WlsPqEnvelopeError("Bundle address does not match its ML-DSA-65 public key.");
  if (bundle.signerKeyId !== signerKeyId) throw new WlsPqEnvelopeError("Bundle signerKeyId does not match its ML-DSA-65 public key.");
  if (bundle.kemKeyId !== kemKeyId) throw new WlsPqEnvelopeError("Bundle kemKeyId does not match its X-Wing public key.");
  const { bundleSignature, ...unsigned } = bundle;
  let ok = false;
  try {
    ok = ml_dsa65.verify(
      fromBase64Url(bundleSignature, "bundleSignature", ML_DSA65_SIGNATURE_BYTES),
      pqV2BundleSigningBytes(unsigned as UnsignedPqV2DevicePublicBundle),
      fromHex(publicKeyHex, "publicKey"),
    );
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new WlsPqEnvelopeError("Bundle ML-DSA-65 signature verification failed: X-Wing key is not authenticated to this device address.");
  }
  return { ok: true, address, signerKeyId, kemKeyId, publicKeyHex };
}

// ============================================================================
// Prekeys
// ============================================================================

export function pqV2PrekeySigningBytes(unsigned: UnsignedPqV2SignedPrekeyPublic): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_V2_PREKEY_SIGN_DOMAIN, unsigned]));
}

const PREKEY_KEYS = [
  "createdAt", "kemKeyId", "kemPublicKey", "kemScheme", "ownerAddress", "ownerPublicKey",
  "prekeyId", "schema", "signature", "signingScheme",
] as const;

export function isPqV2SignedPrekeyShape(value: unknown): value is PqV2SignedPrekeyPublic {
  return (
    isPlainObject(value) &&
    sameKeys(value, PREKEY_KEYS) &&
    value.schema === WLS_PQ_PREKEY_V2_SCHEMA &&
    value.signingScheme === WLS_PQ_V2_SIGN_SCHEME &&
    value.kemScheme === WLS_PQ_V2_KEM_SCHEME &&
    typeof value.ownerAddress === "string" && DEVICE_ADDR_RE.test(value.ownerAddress) &&
    isB64uOfLength(value.ownerPublicKey, ML_DSA65_PUBLIC_KEY_BYTES) &&
    isB64uOfLength(value.kemPublicKey, XWING_PUBLIC_KEY_BYTES) &&
    typeof value.kemKeyId === "string" && HEX64_RE.test(value.kemKeyId) &&
    value.prekeyId === value.kemKeyId &&
    isB64uOfLength(value.signature, ML_DSA65_SIGNATURE_BYTES) &&
    isIsoUtc(value.createdAt)
  );
}

/** Generates a single-use, ML-DSA-65-signed X-Wing session prekey (`WLS_PQ_PREKEY/2`). */
export async function generatePqV2SessionPrekey(
  identity: Pick<PqV2DeviceIdentity, "address" | "publicKey" | "secretKey">,
  options?: { kemSeed?: Uint8Array; createdAt?: string },
): Promise<PqV2SessionPrekey> {
  const publicKeyHex = mlDsaPublicKeyHex(identity.publicKey, "publicKey");
  if (!SECRET_KEY_HEX_RE.test(identity.secretKey)) throw new WlsPqEnvelopeError("Invalid ML-DSA-65 identity for prekey generation.");
  if ((await deriveDeviceAddress(publicKeyHex)) !== identity.address) {
    throw new WlsPqEnvelopeError("Identity address does not match its ML-DSA-65 public key.");
  }
  const createdAt = options?.createdAt ?? new Date().toISOString();
  if (!isIsoUtc(createdAt)) throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  const pair = xwingKeygen(options?.kemSeed);
  try {
    const kemPublicKey = toBase64Url(pair.publicKey);
    const kemKeyId = await computeXWingKeyId(kemPublicKey);
    const unsigned: UnsignedPqV2SignedPrekeyPublic = {
      schema: WLS_PQ_PREKEY_V2_SCHEMA,
      prekeyId: kemKeyId,
      ownerAddress: identity.address,
      ownerPublicKey: identity.publicKey,
      signingScheme: WLS_PQ_V2_SIGN_SCHEME,
      kemScheme: WLS_PQ_V2_KEM_SCHEME,
      kemPublicKey,
      kemKeyId,
      createdAt,
    };
    const sig = ml_dsa65.sign(pqV2PrekeySigningBytes(unsigned), fromHex(identity.secretKey, "secretKey"));
    return { publicPrekey: { ...unsigned, signature: toBase64Url(sig) }, kemSecretKeyBytes: pair.secretKey, consumed: false };
  } catch (err) {
    wipeBytes(pair.secretKey);
    throw err;
  }
}

export async function verifyPqV2SignedPrekey(
  prekey: unknown,
  expectedOwner?: { address: string; publicKey: string },
): Promise<{ ok: true; ownerAddress: string; kemKeyId: string; prekeyId: string }> {
  if (!isPqV2SignedPrekeyShape(prekey)) {
    throw new WlsPqEnvelopeError("Invalid WLS_PQ_PREKEY/2 structure or field encoding.");
  }
  const ownerHex = mlDsaPublicKeyHex(prekey.ownerPublicKey, "ownerPublicKey");
  const [address, kemKeyId] = await Promise.all([deriveDeviceAddress(ownerHex), computeXWingKeyId(prekey.kemPublicKey)]);
  if (prekey.ownerAddress !== address) throw new WlsPqEnvelopeError("Prekey ownerAddress does not match ownerPublicKey.");
  if (prekey.kemKeyId !== kemKeyId) throw new WlsPqEnvelopeError("Prekey kemKeyId does not match kemPublicKey.");
  if (expectedOwner && (prekey.ownerAddress !== expectedOwner.address || prekey.ownerPublicKey !== expectedOwner.publicKey)) {
    throw new WlsPqEnvelopeError("Signed PQ prekey does not belong to the expected peer bundle.");
  }
  const { signature, ...unsigned } = prekey;
  let ok = false;
  try {
    ok = ml_dsa65.verify(
      fromBase64Url(signature, "signature", ML_DSA65_SIGNATURE_BYTES),
      pqV2PrekeySigningBytes(unsigned as UnsignedPqV2SignedPrekeyPublic),
      fromHex(ownerHex, "ownerPublicKey"),
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new WlsPqEnvelopeError("PQ prekey ML-DSA-65 signature verification failed.");
  return { ok: true, ownerAddress: address, kemKeyId, prekeyId: kemKeyId };
}

// ============================================================================
// Lanes, AAD, AES-256-GCM
// ============================================================================

function laneCoords(c: WlsCoordinate): { vCoord: WlsCoordinate; hCoord: WlsCoordinate } {
  return {
    vCoord: { wdm: c.wdm, oam: c.oam, pol: "V", dir: c.dir },
    hCoord: { wdm: c.wdm, oam: c.oam, pol: "H", dir: c.dir },
  };
}

async function deriveLaneKeys(
  frameKey: Uint8Array,
  p: { sessionId: string; epoch: number; counter: number; wdm: number; oam: number; dir: WlsPropagationDir },
): Promise<{ hKeyBytes: Uint8Array; vKeyBytes: Uint8Array }> {
  const salt = utf8.encode(portableCanonical([WLS_PQ_ENVELOPE_V2_SCHEMA, p.sessionId, p.epoch, p.counter, p.wdm, p.oam, p.dir]));
  const [hKeyBytes, vKeyBytes] = await Promise.all([
    hkdfSha256(frameKey, salt, WLS_PQ_V2_HKDF_H_LANE_INFO, 32),
    hkdfSha256(frameKey, salt, WLS_PQ_V2_HKDF_V_LANE_INFO, 32),
  ]);
  return { hKeyBytes, vKeyBytes };
}

function buildLaneAad(p: {
  lane: WlsPolarisation;
  mode: PqV2EnvelopeMode;
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  recipientKemKeyId: string;
  kemCiphertext: string | null;
  envelopeCoordinate: WlsCoordinate;
  laneCoordinate: WlsCoordinate;
  vLaneCommitment?: { iv: string; ciphertext: string };
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      WLS_PQ_V2_AAD_DOMAIN, WLS_PQ_ENVELOPE_V2_SCHEMA, p.lane, p.mode, p.sessionId, p.epoch, p.counter,
      p.fromAddress, p.toAddress, p.recipientKemKeyId, p.kemCiphertext, p.envelopeCoordinate,
      p.laneCoordinate, p.vLaneCommitment ?? null,
    ]),
  );
}

async function aesGcmEncrypt(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<{ iv: string; ciphertext: string }> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "AES-GCM" }, false, ["encrypt"]);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(aad), tagLength: 128 }, k, asBuf(plaintext));
  return { iv: toBase64Url(iv), ciphertext: toBase64Url(new Uint8Array(ct)) };
}

async function aesGcmDecrypt(key: Uint8Array, ivB64u: string, ciphertextB64u: string, aad: Uint8Array): Promise<Uint8Array> {
  const iv = fromBase64Url(ivB64u, "iv", AES_GCM_IV_BYTES);
  const ct = fromBase64Url(ciphertextB64u, "ciphertext");
  if (ct.length < AES_GCM_TAG_BYTES) throw new WlsPqEnvelopeError("Invalid AES-256-GCM ciphertext encoding.");
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "AES-GCM" }, false, ["decrypt"]);
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(aad), tagLength: 128 }, k, asBuf(ct)),
    );
  } catch {
    throw new WlsPqEnvelopeError(
      "AES-256-GCM authentication failed: wrong recipient key, tampered ciphertext, or altered (wdm, oam, pol, dir) coordinates.",
    );
  }
}

export function pqV2EnvelopeSigningBytes(unsigned: UnsignedPqV2Envelope): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN, unsigned]));
}

export async function computePqV2EnvelopeId(unsigned: UnsignedPqV2Envelope): Promise<string> {
  return sha256Hex(pqV2EnvelopeSigningBytes(unsigned));
}

export function pqV2ReceiptSigningBytes(unsigned: UnsignedPqV2ReturnReceipt): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_V2_RECEIPT_SIGN_DOMAIN, unsigned]));
}

export async function computePqV2ReceiptId(unsigned: UnsignedPqV2ReturnReceipt): Promise<string> {
  return sha256Hex(pqV2ReceiptSigningBytes(unsigned));
}

// ============================================================================
// Outer envelope verification
// ============================================================================

function validateLane(lane: unknown, pol: WlsPolarisation, envelopeCoord: WlsCoordinate): PqV2EncryptedLane {
  if (!isPlainObject(lane) || !sameKeys(lane, ["ciphertext", "coord", "iv"])) {
    throw new WlsPqEnvelopeError(`Encrypted ${pol} lane has unexpected or missing fields.`);
  }
  const coord = validateWlsCoordinate(lane.coord);
  if (coord.pol !== pol || coord.wdm !== envelopeCoord.wdm || coord.oam !== envelopeCoord.oam || coord.dir !== envelopeCoord.dir) {
    throw new WlsPqEnvelopeError(`Lane ${pol} coordinate does not match the envelope coordinate.`);
  }
  if (!isB64uOfLength(lane.iv, AES_GCM_IV_BYTES)) throw new WlsPqEnvelopeError(`Invalid IV in ${pol} lane.`);
  if (typeof lane.ciphertext !== "string" || lane.ciphertext.length < base64UrlLength(AES_GCM_TAG_BYTES) || !canonicalB64u(lane.ciphertext)) {
    throw new WlsPqEnvelopeError(`Invalid ciphertext in ${pol} lane.`);
  }
  return { coord, iv: lane.iv, ciphertext: lane.ciphertext };
}

const ENVELOPE_KEYS = [
  "aeadScheme", "coordinate", "counter", "createdAt", "epoch", "fromAddress", "hLane", "kdfScheme",
  "kemCiphertext", "kemScheme", "mode", "recipientKemKeyId", "schema", "senderEphemeralKemPublicKey",
  "senderPublicKey", "sessionId", "signingScheme", "toAddress", "vLane",
] as const;

function validateUnsignedEnvelope(u: Record<string, unknown>): UnsignedPqV2Envelope {
  if (!sameKeys(u, ENVELOPE_KEYS)) throw new WlsPqEnvelopeError("PQ v2 envelope has unexpected or missing fields.");
  if (u.schema !== WLS_PQ_ENVELOPE_V2_SCHEMA) throw new WlsPqEnvelopeError("Unsupported PQ envelope schema.");
  if (u.signingScheme !== WLS_PQ_V2_SIGN_SCHEME || u.kemScheme !== WLS_PQ_V2_KEM_SCHEME ||
    u.aeadScheme !== WLS_PQ_AEAD_SCHEME || u.kdfScheme !== WLS_PQ_KDF_SCHEME) {
    throw new WlsPqEnvelopeError("Unsupported cryptographic scheme in PQ v2 envelope.");
  }
  if (u.mode !== "oneshot" && u.mode !== "ratchet") throw new WlsPqEnvelopeError('PQ envelope mode must be "oneshot" or "ratchet".');
  if (typeof u.sessionId !== "string" || !SESSION_ID_RE.test(u.sessionId)) throw new WlsPqEnvelopeError("Invalid sessionId in PQ envelope.");
  if (typeof u.epoch !== "number" || !Number.isSafeInteger(u.epoch) || u.epoch < 0) throw new WlsPqEnvelopeError("epoch must be a non-negative safe integer.");
  if (typeof u.counter !== "number" || !Number.isSafeInteger(u.counter) || u.counter < 0) throw new WlsPqEnvelopeError("counter must be a non-negative safe integer.");
  if (typeof u.fromAddress !== "string" || !DEVICE_ADDR_RE.test(u.fromAddress)) throw new WlsPqEnvelopeError("Invalid sender wls1 address.");
  if (typeof u.toAddress !== "string" || !DEVICE_ADDR_RE.test(u.toAddress)) throw new WlsPqEnvelopeError("Invalid recipient wls1 address.");
  if (!isB64uOfLength(u.senderPublicKey, ML_DSA65_PUBLIC_KEY_BYTES)) throw new WlsPqEnvelopeError("Invalid sender ML-DSA-65 public key.");
  if (u.senderEphemeralKemPublicKey !== null && !isB64uOfLength(u.senderEphemeralKemPublicKey, XWING_PUBLIC_KEY_BYTES)) {
    throw new WlsPqEnvelopeError("Invalid senderEphemeralKemPublicKey encoding.");
  }
  if (typeof u.recipientKemKeyId !== "string" || !HEX64_RE.test(u.recipientKemKeyId)) throw new WlsPqEnvelopeError("Invalid recipientKemKeyId.");
  if (u.kemCiphertext !== null && !isB64uOfLength(u.kemCiphertext, XWING_CIPHERTEXT_BYTES)) {
    throw new WlsPqEnvelopeError("Invalid X-Wing ciphertext encoding.");
  }
  if (!isIsoUtc(u.createdAt)) throw new WlsPqEnvelopeError("Invalid createdAt timestamp.");
  const coordinate = validateWlsCoordinate(u.coordinate);
  if (u.mode === "oneshot") {
    if (u.kemCiphertext === null) throw new WlsPqEnvelopeError("Oneshot PQ envelope must include kemCiphertext.");
    if (u.senderEphemeralKemPublicKey !== null || u.epoch !== 0 || u.counter !== 0) {
      throw new WlsPqEnvelopeError("Oneshot PQ v2 envelopes use epoch 0, counter 0 and no ephemeral key.");
    }
    if (coordinate.pol !== "H") throw new WlsPqEnvelopeError('Oneshot PQ v2 envelopes must use coordinate pol "H".');
  } else if (coordinate.pol !== "H" || coordinate.dir !== "+k") {
    throw new WlsPqEnvelopeError('Ratchet PQ v2 envelopes must travel on pol "H", dir "+k".');
  }
  const vLane = validateLane(u.vLane, "V", coordinate);
  const hLane = validateLane(u.hLane, "H", coordinate);
  return {
    schema: WLS_PQ_ENVELOPE_V2_SCHEMA,
    signingScheme: WLS_PQ_V2_SIGN_SCHEME,
    kemScheme: WLS_PQ_V2_KEM_SCHEME,
    aeadScheme: WLS_PQ_AEAD_SCHEME,
    kdfScheme: WLS_PQ_KDF_SCHEME,
    mode: u.mode,
    sessionId: u.sessionId,
    epoch: u.epoch,
    counter: u.counter,
    fromAddress: u.fromAddress,
    toAddress: u.toAddress,
    senderPublicKey: u.senderPublicKey,
    senderEphemeralKemPublicKey: u.senderEphemeralKemPublicKey as string | null,
    recipientKemKeyId: u.recipientKemKeyId,
    kemCiphertext: u.kemCiphertext as string | null,
    coordinate,
    vLane,
    hLane,
    createdAt: u.createdAt,
  };
}

/** Verifies a `WLS_PQ_ENVELOPE/2` offline (structure, sender binding, envelopeId, ML-DSA-65 signature). */
export async function verifyPqV2EnvelopeOuter(envelope: unknown): Promise<VerifiedPqV2EnvelopeOuter> {
  if (!isPlainObject(envelope)) throw new WlsPqEnvelopeError("Signed PQ envelope must be a JSON object.");
  const { envelopeId, signature, ...rest } = envelope;
  const unsigned = validateUnsignedEnvelope(rest);
  if (typeof envelopeId !== "string" || !HEX64_RE.test(envelopeId)) throw new WlsPqEnvelopeError("Invalid envelopeId.");
  if (!isB64uOfLength(signature, ML_DSA65_SIGNATURE_BYTES)) throw new WlsPqEnvelopeError("Invalid ML-DSA-65 signature encoding.");
  const senderHex = mlDsaPublicKeyHex(unsigned.senderPublicKey, "senderPublicKey");
  const [from, expectedId, signerKeyId] = await Promise.all([
    deriveDeviceAddress(senderHex),
    computePqV2EnvelopeId(unsigned),
    computeDeviceKeyId(senderHex),
  ]);
  if (from !== unsigned.fromAddress) throw new WlsPqEnvelopeError("fromAddress does not match senderPublicKey.");
  if (expectedId !== envelopeId) throw new WlsPqEnvelopeError("envelopeId does not match the canonical envelope body.");
  let ok = false;
  try {
    ok = await verifyMlDsa65(fromBase64Url(signature, "signature", ML_DSA65_SIGNATURE_BYTES), pqV2EnvelopeSigningBytes(unsigned), fromHex(senderHex, "senderPublicKey"));
  } catch {
    ok = false;
  }
  if (!ok) throw new WlsPqEnvelopeError("ML-DSA-65 envelope signature verification failed.");
  return {
    ok: true,
    version: 2,
    envelopeId,
    mode: unsigned.mode,
    sessionId: unsigned.sessionId,
    epoch: unsigned.epoch,
    counter: unsigned.counter,
    fromAddress: unsigned.fromAddress,
    toAddress: unsigned.toAddress,
    signerKeyId,
    recipientKemKeyId: unsigned.recipientKemKeyId,
    coordinate: unsigned.coordinate,
    createdAt: unsigned.createdAt,
    verifiedOffline: true,
  };
}

// ============================================================================
// Seal / decrypt with a frame key
// ============================================================================

async function sealWithFrameKey(p: {
  mode: PqV2EnvelopeMode;
  frameKey: Uint8Array;
  sessionId: string;
  epoch: number;
  counter: number;
  prevChainLength: number;
  sender: PqV2SigningIdentity;
  recipientAddress: string;
  recipientKemKeyId: string;
  kemCiphertext: string | null;
  senderEphemeralKemPublicKey: string | null;
  coordinate: WlsCoordinate;
  plaintext: string | Uint8Array;
  contentType: string;
  memoTag: string | null;
  createdAt: string;
}): Promise<SignedPqV2Envelope> {
  const plaintextBytes = typeof p.plaintext === "string" ? utf8.encode(p.plaintext) : p.plaintext;
  if (plaintextBytes.length > MAX_PQ_ENVELOPE_PLAINTEXT_BYTES) {
    throw new WlsPqEnvelopeError(`Payload exceeds maximum size of ${MAX_PQ_ENVELOPE_PLAINTEXT_BYTES} bytes.`);
  }
  if (typeof p.contentType !== "string" || p.contentType.length < 1 || p.contentType.length > MAX_CONTENT_TYPE_CHARS) {
    throw new WlsPqEnvelopeError("contentType must be 1-255 characters.");
  }
  if (p.memoTag !== null && (typeof p.memoTag !== "string" || p.memoTag.length > MAX_MEMO_TAG_CHARS)) {
    throw new WlsPqEnvelopeError("memoTag must be null or at most 256 characters.");
  }
  const coordinate = validateWlsCoordinate(p.coordinate);
  const { vCoord, hCoord } = laneCoords(coordinate);
  const vMeta: PqV2VerticalLaneMetadata = {
    sessionId: p.sessionId,
    epoch: p.epoch,
    counter: p.counter,
    prevChainLength: p.prevChainLength,
    payloadSha256: await sha256Hex(plaintextBytes),
    contentType: p.contentType,
    createdAt: p.createdAt,
    memoTag: p.memoTag,
  };
  const { hKeyBytes, vKeyBytes } = await deriveLaneKeys(p.frameKey, {
    sessionId: p.sessionId, epoch: p.epoch, counter: p.counter, wdm: coordinate.wdm, oam: coordinate.oam, dir: coordinate.dir,
  });
  try {
    const common = {
      mode: p.mode, sessionId: p.sessionId, epoch: p.epoch, counter: p.counter, fromAddress: p.sender.address,
      toAddress: p.recipientAddress, recipientKemKeyId: p.recipientKemKeyId, kemCiphertext: p.kemCiphertext,
      envelopeCoordinate: coordinate,
    };
    const vEnc = await aesGcmEncrypt(vKeyBytes, utf8.encode(portableCanonical(vMeta)), buildLaneAad({ ...common, lane: "V", laneCoordinate: vCoord }));
    const hEnc = await aesGcmEncrypt(hKeyBytes, plaintextBytes, buildLaneAad({ ...common, lane: "H", laneCoordinate: hCoord, vLaneCommitment: vEnc }));
    const unsigned: UnsignedPqV2Envelope = {
      schema: WLS_PQ_ENVELOPE_V2_SCHEMA,
      signingScheme: WLS_PQ_V2_SIGN_SCHEME,
      kemScheme: WLS_PQ_V2_KEM_SCHEME,
      aeadScheme: WLS_PQ_AEAD_SCHEME,
      kdfScheme: WLS_PQ_KDF_SCHEME,
      mode: p.mode,
      sessionId: p.sessionId,
      epoch: p.epoch,
      counter: p.counter,
      fromAddress: p.sender.address,
      toAddress: p.recipientAddress,
      senderPublicKey: toBase64Url(fromHex(p.sender.publicKeyHex, "publicKey")),
      senderEphemeralKemPublicKey: p.senderEphemeralKemPublicKey,
      recipientKemKeyId: p.recipientKemKeyId,
      kemCiphertext: p.kemCiphertext,
      coordinate,
      vLane: { coord: vCoord, iv: vEnc.iv, ciphertext: vEnc.ciphertext },
      hLane: { coord: hCoord, iv: hEnc.iv, ciphertext: hEnc.ciphertext },
      createdAt: p.createdAt,
    };
    const envelopeId = await computePqV2EnvelopeId(unsigned);
    const sig = await signMlDsa65(pqV2EnvelopeSigningBytes(unsigned), fromHex(p.sender.publicKeyHex, "publicKey"),
      () => fromHex(p.sender.secretKey, "secretKey"));
    return { ...unsigned, envelopeId, signature: toBase64Url(sig) };
  } finally {
    wipeBytes(hKeyBytes);
    wipeBytes(vKeyBytes);
  }
}

const VMETA_KEYS = ["contentType", "counter", "createdAt", "epoch", "memoTag", "payloadSha256", "prevChainLength", "sessionId"] as const;

/**
 * Decrypts both lanes with a 32-byte frame key and applies the exact V-lane metadata
 * check (spec §6.3): exact key set, header equality, createdAt equal to the outer
 * createdAt, bounded contentType/memoTag, and the H-lane digest.
 */
export async function decryptPqV2EnvelopeLanes(
  envelope: SignedPqV2Envelope,
  frameKey: Uint8Array,
): Promise<{ plaintextBytes: Uint8Array; plaintext: string; metadata: PqV2VerticalLaneMetadata }> {
  const { hKeyBytes, vKeyBytes } = await deriveLaneKeys(frameKey, {
    sessionId: envelope.sessionId, epoch: envelope.epoch, counter: envelope.counter,
    wdm: envelope.coordinate.wdm, oam: envelope.coordinate.oam, dir: envelope.coordinate.dir,
  });
  try {
    const common = {
      mode: envelope.mode, sessionId: envelope.sessionId, epoch: envelope.epoch, counter: envelope.counter,
      fromAddress: envelope.fromAddress, toAddress: envelope.toAddress, recipientKemKeyId: envelope.recipientKemKeyId,
      kemCiphertext: envelope.kemCiphertext, envelopeCoordinate: envelope.coordinate,
    };
    const vPlain = await aesGcmDecrypt(vKeyBytes, envelope.vLane.iv, envelope.vLane.ciphertext,
      buildLaneAad({ ...common, lane: "V", laneCoordinate: envelope.vLane.coord }));
    let meta: unknown;
    try {
      meta = JSON.parse(utf8Dec.decode(vPlain));
    } catch {
      throw new WlsPqEnvelopeError("Decrypted V-lane metadata is not valid JSON.");
    }
    if (
      !isPlainObject(meta) || !sameKeys(meta, VMETA_KEYS) ||
      meta.sessionId !== envelope.sessionId || meta.epoch !== envelope.epoch || meta.counter !== envelope.counter ||
      typeof meta.prevChainLength !== "number" || !Number.isSafeInteger(meta.prevChainLength) || meta.prevChainLength < 0 ||
      ((envelope.mode === "oneshot" || envelope.epoch === 0) && meta.prevChainLength !== 0) ||
      typeof meta.payloadSha256 !== "string" || !HEX64_RE.test(meta.payloadSha256) ||
      typeof meta.contentType !== "string" || meta.contentType.length < 1 || meta.contentType.length > MAX_CONTENT_TYPE_CHARS ||
      meta.createdAt !== envelope.createdAt ||
      (meta.memoTag !== null && (typeof meta.memoTag !== "string" || meta.memoTag.length > MAX_MEMO_TAG_CHARS))
    ) {
      throw new WlsPqEnvelopeError("Decrypted V-lane metadata does not match envelope header.");
    }
    const metadata = meta as unknown as PqV2VerticalLaneMetadata;
    const plaintextBytes = await aesGcmDecrypt(hKeyBytes, envelope.hLane.iv, envelope.hLane.ciphertext,
      buildLaneAad({ ...common, lane: "H", laneCoordinate: envelope.hLane.coord, vLaneCommitment: { iv: envelope.vLane.iv, ciphertext: envelope.vLane.ciphertext } }));
    if ((await sha256Hex(plaintextBytes)) !== metadata.payloadSha256) {
      throw new WlsPqEnvelopeError("H-lane plaintext digest does not match V-lane integrity metadata.");
    }
    return { plaintextBytes, plaintext: utf8Dec.decode(plaintextBytes), metadata };
  } finally {
    wipeBytes(hKeyBytes);
    wipeBytes(vKeyBytes);
  }
}

function signingIdentityOf(identity: PqV2DeviceIdentity): PqV2SigningIdentity {
  return {
    address: identity.address,
    signerKeyId: identity.signerKeyId,
    publicKeyHex: mlDsaPublicKeyHex(identity.publicKey, "publicKey"),
    secretKey: identity.secretKey,
  };
}

async function checkLocalIdentity(identity: PqV2DeviceIdentity, label: string): Promise<PqV2SigningIdentity> {
  if (!SECRET_KEY_HEX_RE.test(identity.secretKey)) throw new WlsPqEnvelopeError(`Invalid ${label} ML-DSA-65 identity.`);
  const signer = signingIdentityOf(identity);
  if ((await deriveDeviceAddress(signer.publicKeyHex)) !== identity.address) {
    throw new WlsPqEnvelopeError(`${label} address does not match its ML-DSA-65 public key.`);
  }
  return signer;
}

function openedFrom(outer: VerifiedPqV2EnvelopeOuter, d: { plaintext: string; plaintextBytes: Uint8Array; metadata: PqV2VerticalLaneMetadata }): OpenedPqV2Envelope {
  return { ...outer, plaintext: d.plaintext, plaintextBytes: d.plaintextBytes, contentType: d.metadata.contentType, metadata: d.metadata };
}

// ============================================================================
// One-shot seal / open
// ============================================================================

/** Seals a one-shot `WLS_PQ_ENVELOPE/2` with X-Wing + AES-256-GCM + ML-DSA-65. Coordinate pol is always "H". */
export async function sealPqV2Envelope(
  params: {
    plaintext: string | Uint8Array;
    recipient: PqV2DevicePublicBundle;
    coordinate?: { wdm?: number; oam?: number; dir?: WlsPropagationDir };
    contentType?: string;
    memoTag?: string | null;
    sessionId?: string;
    createdAt?: string;
    /** 64-byte X-Wing encapsulation randomness, for known-answer vectors only. */
    kemSeed?: Uint8Array;
  },
  sender: PqV2DeviceIdentity,
): Promise<SignedPqV2Envelope> {
  await verifyPqV2PublicBundle(params.recipient);
  const signer = await checkLocalIdentity(sender, "Sender");
  if ((params.coordinate as { pol?: unknown } | undefined)?.pol !== undefined && (params.coordinate as { pol?: unknown }).pol !== "H") {
    throw new WlsPqEnvelopeError('Oneshot PQ v2 envelopes must use coordinate pol "H".');
  }
  const coordinate = validateWlsCoordinate({
    wdm: params.coordinate?.wdm ?? 52, oam: params.coordinate?.oam ?? 3, pol: "H", dir: params.coordinate?.dir ?? "+k",
  });
  const sessionId = params.sessionId ?? toHex(randomBytes(16));
  if (!SESSION_ID_RE.test(sessionId)) throw new WlsPqEnvelopeError("sessionId must be 32-64 lowercase hex characters.");
  const createdAt = params.createdAt ?? new Date().toISOString();
  if (!isIsoUtc(createdAt)) throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  const encap = xwingEncapsulate(fromBase64Url(params.recipient.kemPublicKey, "recipient.kemPublicKey", XWING_PUBLIC_KEY_BYTES), params.kemSeed);
  try {
    return await sealWithFrameKey({
      mode: "oneshot", frameKey: encap.sharedSecret, sessionId, epoch: 0, counter: 0, prevChainLength: 0, sender: signer,
      recipientAddress: params.recipient.address, recipientKemKeyId: params.recipient.kemKeyId,
      kemCiphertext: toBase64Url(encap.cipherText), senderEphemeralKemPublicKey: null, coordinate,
      plaintext: params.plaintext, contentType: params.contentType ?? "application/json", memoTag: params.memoTag ?? null, createdAt,
    });
  } finally {
    wipeBytes(encap.sharedSecret);
  }
}

/** Opens a one-shot `WLS_PQ_ENVELOPE/2` offline. */
export async function openPqV2Envelope(envelope: unknown, recipient: PqV2DeviceIdentity): Promise<OpenedPqV2Envelope> {
  const outer = await verifyPqV2EnvelopeOuter(envelope);
  const signed = envelope as SignedPqV2Envelope;
  if (signed.mode !== "oneshot") {
    throw new WlsPqEnvelopeError("Ratchet envelopes must be opened via openPqV2ForwardPacket() or acceptPqV2RatchetSession().");
  }
  const sk = fromBase64Url(recipient.kemSecretKey, "recipient.kemSecretKey", XWING_SECRET_KEY_BYTES);
  try {
    if (signed.toAddress !== recipient.address || signed.recipientKemKeyId !== recipient.kemKeyId) {
      throw new WlsPqEnvelopeError("Envelope is addressed to a different recipient.");
    }
    const ss = xwingDecapsulate(fromBase64Url(signed.kemCiphertext!, "kemCiphertext", XWING_CIPHERTEXT_BYTES), sk);
    try {
      return openedFrom(outer, await decryptPqV2EnvelopeLanes(signed, ss));
    } finally {
      wipeBytes(ss);
    }
  } finally {
    wipeBytes(sk);
  }
}

// ============================================================================
// Ratchet
// ============================================================================

const sessionLocks = new WeakMap<WlsPqV2RatchetSession, Promise<void>>();

async function withSessionLock<T>(session: WlsPqV2RatchetSession, fn: () => Promise<T>): Promise<T> {
  const prev = sessionLocks.get(session) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => next);
  sessionLocks.set(session, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (sessionLocks.get(session) === tail) sessionLocks.delete(session);
  }
}

/** Coordinate-bound HKDF info: canonical([label, epoch, counter|null, coordinate]). */
function boundInfo(label: string, epoch: number, counter: number | null, coordinate: WlsCoordinate): string {
  return portableCanonical([label, epoch, counter, coordinate]);
}

function forwardCoordinate(session: { baseWdm: number; baseOam: number }): WlsCoordinate {
  return { wdm: session.baseWdm, oam: session.baseOam, pol: "H", dir: "+k" };
}

async function deriveInitialSessionKeys(ss: Uint8Array, sessionId: string, coordinate: WlsCoordinate) {
  const salt = utf8.encode(sessionId);
  const [rootKey, chainKey] = await Promise.all([
    hkdfSha256(ss, salt, boundInfo(WLS_PQ_V2_HKDF_ROOT_INFO, 0, null, coordinate), 32),
    hkdfSha256(ss, salt, boundInfo(WLS_PQ_V2_HKDF_CHAIN_INFO, 0, null, coordinate), 32),
  ]);
  return { rootKey, chainKey };
}

async function advanceChainKey(chainKey: Uint8Array, sessionId: string, epoch: number, counter: number, coordinate: WlsCoordinate) {
  const salt = utf8.encode(sessionId);
  const [messageKey, nextChainKey] = await Promise.all([
    hkdfSha256(chainKey, salt, boundInfo(WLS_PQ_V2_HKDF_MSG_KEY_INFO, epoch, counter, coordinate), 32),
    hkdfSha256(chainKey, salt, boundInfo(WLS_PQ_V2_HKDF_CHAIN_STEP_INFO, epoch, counter, coordinate), 32),
  ]);
  return { messageKey, nextChainKey };
}

/** Rotation is bound to the −k receipt coordinate that carried the rotation ciphertext. */
async function rotateEpochKeys(oldRootKey: Uint8Array, rotationSs: Uint8Array, sessionId: string, nextEpoch: number, receiptCoordinate: WlsCoordinate) {
  const ikm = concatBytes(oldRootKey, rotationSs);
  const salt = utf8.encode(sessionId);
  try {
    const [newRootKey, newChainKey] = await Promise.all([
      hkdfSha256(ikm, salt, boundInfo(WLS_PQ_V2_HKDF_ROTATE_INFO, nextEpoch, null, receiptCoordinate), 32),
      hkdfSha256(ikm, salt, boundInfo(WLS_PQ_V2_HKDF_CHAIN_INFO, nextEpoch, null, receiptCoordinate), 32),
    ]);
    return { newRootKey, newChainKey };
  } finally {
    wipeBytes(ikm);
  }
}

export async function computePqV2TranscriptConfirmation(p: {
  epochRootKey: Uint8Array;
  sessionId: string;
  ackedEpoch: number;
  coordinate: WlsCoordinate;
  fromAddress: string;
  toAddress: string;
  envelopeIds: readonly string[];
}): Promise<string> {
  if (p.epochRootKey.length !== 32 || p.epochRootKey.every((b) => b === 0)) {
    throw new WlsPqEnvelopeError("Transcript confirmation needs the epoch's live 32-byte root key.");
  }
  if (p.envelopeIds.length === 0) throw new WlsPqEnvelopeError("Transcript confirmation needs at least one accepted envelope.");
  for (const id of p.envelopeIds) {
    if (typeof id !== "string" || !HEX64_RE.test(id)) throw new WlsPqEnvelopeError("Transcript entries must be 64-character envelope IDs.");
  }
  const coordinate = validateWlsCoordinate(p.coordinate);
  const digest = await sha256Hex(utf8.encode(portableCanonical([WLS_PQ_V2_TRANSCRIPT_DOMAIN, [...p.envelopeIds]])));
  const info = portableCanonical([
    WLS_PQ_V2_HKDF_TRANSCRIPT_INFO, p.sessionId, p.ackedEpoch, coordinate, p.fromAddress, p.toAddress, p.envelopeIds.length, digest,
  ]);
  const out = await hkdfSha256(p.epochRootKey, utf8.encode(p.sessionId), info, 32);
  const value = toHex(out);
  out.fill(0);
  return value;
}

/** Creates a v2 initiator session by X-Wing encapsulation to the peer's signed prekey. */
export async function createPqV2RatchetInitiator(
  localIdentity: PqV2DeviceIdentity,
  peerBundle: PqV2DevicePublicBundle,
  peerSignedPrekey: PqV2SignedPrekeyPublic,
  options?: { sessionId?: string; baseWdm?: number; baseOam?: number; kemSeed?: Uint8Array; ephemeralKemSeed?: Uint8Array },
): Promise<WlsPqV2RatchetSession> {
  await verifyPqV2PublicBundle(peerBundle);
  await verifyPqV2SignedPrekey(peerSignedPrekey, peerBundle);
  const signer = await checkLocalIdentity(localIdentity, "Local");
  const sessionId = options?.sessionId ?? toHex(randomBytes(16));
  if (!SESSION_ID_RE.test(sessionId)) throw new WlsPqEnvelopeError("sessionId must be 32-64 lowercase hex characters.");
  const baseWdm = options?.baseWdm ?? 52;
  const baseOam = options?.baseOam ?? 3;
  const coordinate = validateWlsCoordinate({ wdm: baseWdm, oam: baseOam, pol: "H", dir: "+k" });
  const encap = xwingEncapsulate(fromBase64Url(peerSignedPrekey.kemPublicKey, "prekey", XWING_PUBLIC_KEY_BYTES), options?.kemSeed);
  let eph: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
  try {
    eph = xwingKeygen(options?.ephemeralKemSeed);
    const localKemPublicKey = toBase64Url(eph.publicKey);
    const { rootKey, chainKey } = await deriveInitialSessionKeys(encap.sharedSecret, sessionId, coordinate);
    return {
      version: 2,
      role: "initiator",
      sessionId,
      localSigner: signer,
      peerBundle,
      baseWdm,
      baseOam,
      epoch: 0,
      sendCounter: 0,
      recvCounter: 0,
      prevChainLength: 0,
      rootKey,
      sendChainKey: chainKey,
      recvChainKey: null,
      pendingInitialKemCiphertext: toBase64Url(encap.cipherText),
      pendingSenderEphemeralKemPublicKey: localKemPublicKey,
      localKemPublicKey,
      localKemSecretKeyBytes: eph.secretKey,
      localKemKeyId: await computeXWingKeyId(localKemPublicKey),
      peerKemPublicKey: peerSignedPrekey.kemPublicKey,
      peerKemKeyId: peerSignedPrekey.kemKeyId,
      erasedKeyCount: 1,
      sendTranscript: [],
      recvTranscript: [],
    };
  } catch (err) {
    wipeBytes(eph?.secretKey);
    throw err;
  } finally {
    wipeBytes(encap.sharedSecret);
  }
}

/** Seals the next +k frame on Ψ(baseWdm, baseOam, H, +k). */
export async function sealPqV2ForwardPacket(
  session: WlsPqV2RatchetSession,
  plaintext: string | Uint8Array,
  options?: { contentType?: string; memoTag?: string | null; createdAt?: string },
): Promise<SignedPqV2Envelope> {
  return withSessionLock(session, async () => {
    if (!session.sendChainKey) throw new WlsPqEnvelopeError("Ratchet session has no active outbound +k send chain key.");
    const counter = session.sendCounter;
    const epoch = session.epoch;
    const coordinate = forwardCoordinate(session);
    const createdAt = options?.createdAt ?? new Date().toISOString();
    if (!isIsoUtc(createdAt)) throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
    const oldChainKey = session.sendChainKey;
    const { messageKey, nextChainKey } = await advanceChainKey(oldChainKey, session.sessionId, epoch, counter, coordinate);
    let committed = false;
    try {
      const envelope = await sealWithFrameKey({
        mode: "ratchet", frameKey: messageKey, sessionId: session.sessionId, epoch, counter,
        prevChainLength: session.prevChainLength, sender: session.localSigner,
        recipientAddress: session.peerBundle.address, recipientKemKeyId: session.peerKemKeyId,
        kemCiphertext: epoch === 0 && counter === 0 ? session.pendingInitialKemCiphertext : null,
        senderEphemeralKemPublicKey: counter === 0 ? session.pendingSenderEphemeralKemPublicKey : null,
        coordinate, plaintext, contentType: options?.contentType ?? "application/json",
        memoTag: options?.memoTag ?? null, createdAt,
      });
      wipeBytes(oldChainKey);
      session.sendChainKey = nextChainKey;
      session.sendCounter = counter + 1;
      if (counter === 0) session.sendTranscript = [];
      session.sendTranscript[counter] = envelope.envelopeId;
      if (epoch === 0 && counter === 0) session.pendingInitialKemCiphertext = null;
      if (counter === 0) session.pendingSenderEphemeralKemPublicKey = null;
      session.erasedKeyCount += 2;
      committed = true;
      return envelope;
    } finally {
      wipeBytes(messageKey);
      if (!committed) wipeBytes(nextChainKey);
    }
  });
}

/** Bootstraps the responder from the first +k frame and erases the one-time prekey secret. */
export async function acceptPqV2RatchetSession(
  localIdentity: PqV2DeviceIdentity,
  localPrekey: PqV2SessionPrekey,
  peerBundle: PqV2DevicePublicBundle,
  firstEnvelope: unknown,
): Promise<{ session: WlsPqV2RatchetSession; opened: OpenedPqV2Envelope }> {
  await verifyPqV2PublicBundle(peerBundle);
  if (localPrekey.consumed) throw new WlsPqEnvelopeError("Session prekey has already been consumed and erased.");
  const signer = await checkLocalIdentity(localIdentity, "Local");
  await verifyPqV2SignedPrekey(localPrekey.publicPrekey, localIdentity);
  const outer = await verifyPqV2EnvelopeOuter(firstEnvelope);
  const signed = firstEnvelope as SignedPqV2Envelope;
  if (signed.mode !== "ratchet") throw new WlsPqEnvelopeError("Expected a ratchet-mode PQ envelope.");
  if (signed.epoch !== 0 || signed.counter !== 0) throw new WlsPqEnvelopeError("Initial ratchet packet must have epoch 0 and counter 0.");
  if (!signed.kemCiphertext) throw new WlsPqEnvelopeError("Initial ratchet packet must carry kemCiphertext.");
  if (!signed.senderEphemeralKemPublicKey) throw new WlsPqEnvelopeError("Initial ratchet packet must advertise senderEphemeralKemPublicKey.");
  if (signed.fromAddress !== peerBundle.address || signed.senderPublicKey !== peerBundle.publicKey) {
    throw new WlsPqEnvelopeError("Initial ratchet packet sender does not match expected peer bundle.");
  }
  if (signed.toAddress !== localIdentity.address || signed.recipientKemKeyId !== localPrekey.publicPrekey.kemKeyId) {
    throw new WlsPqEnvelopeError("Initial ratchet packet is addressed to a different recipient or prekey.");
  }
  const coordinate = signed.coordinate;
  const ss = xwingDecapsulate(fromBase64Url(signed.kemCiphertext, "kemCiphertext", XWING_CIPHERTEXT_BYTES), localPrekey.kemSecretKeyBytes);
  let rootKey: Uint8Array;
  let initialChainKey: Uint8Array;
  try {
    ({ rootKey, chainKey: initialChainKey } = await deriveInitialSessionKeys(ss, signed.sessionId, coordinate));
  } finally {
    wipeBytes(ss);
  }
  const { messageKey, nextChainKey } = await advanceChainKey(initialChainKey, signed.sessionId, 0, 0, coordinate);
  try {
    const decrypted = await decryptPqV2EnvelopeLanes(signed, messageKey);
    wipeBytes(localPrekey.kemSecretKeyBytes);
    localPrekey.consumed = true;
    wipeBytes(initialChainKey);
    const session: WlsPqV2RatchetSession = {
      version: 2,
      role: "responder",
      sessionId: signed.sessionId,
      localSigner: signer,
      peerBundle,
      baseWdm: coordinate.wdm,
      baseOam: coordinate.oam,
      epoch: 0,
      sendCounter: 0,
      recvCounter: 1,
      prevChainLength: 0,
      rootKey,
      sendChainKey: null,
      recvChainKey: nextChainKey,
      pendingInitialKemCiphertext: null,
      pendingSenderEphemeralKemPublicKey: null,
      localKemPublicKey: localPrekey.publicPrekey.kemPublicKey,
      localKemSecretKeyBytes: new Uint8Array(0),
      localKemKeyId: localPrekey.publicPrekey.kemKeyId,
      peerKemPublicKey: signed.senderEphemeralKemPublicKey,
      peerKemKeyId: await computeXWingKeyId(signed.senderEphemeralKemPublicKey),
      erasedKeyCount: 4,
      sendTranscript: [],
      recvTranscript: [outer.envelopeId],
    };
    return { session, opened: openedFrom(outer, decrypted) };
  } catch (err) {
    wipeBytes(rootKey);
    wipeBytes(initialChainKey);
    wipeBytes(nextChainKey);
    throw err;
  } finally {
    wipeBytes(messageKey);
  }
}

/** Opens a later +k frame; state is committed only after authentication succeeds. */
export async function openPqV2ForwardPacket(session: WlsPqV2RatchetSession, envelope: unknown): Promise<OpenedPqV2Envelope> {
  return withSessionLock(session, async () => {
    if (!session.recvChainKey) throw new WlsPqEnvelopeError("Ratchet session has no active inbound +k receive chain key.");
    const outer = await verifyPqV2EnvelopeOuter(envelope);
    const signed = envelope as SignedPqV2Envelope;
    const coordinate = forwardCoordinate(session);
    if (signed.mode !== "ratchet") throw new WlsPqEnvelopeError("Expected a ratchet-mode PQ envelope.");
    if (signed.coordinate.wdm !== coordinate.wdm || signed.coordinate.oam !== coordinate.oam) {
      throw new WlsPqEnvelopeError("Forward packet coordinate does not match this ratchet session.");
    }
    if (signed.sessionId !== session.sessionId) throw new WlsPqEnvelopeError("Envelope sessionId does not match this ratchet session.");
    if (signed.fromAddress !== session.peerBundle.address || signed.senderPublicKey !== session.peerBundle.publicKey) {
      throw new WlsPqEnvelopeError("Envelope sender does not match this ratchet session peer.");
    }
    if (signed.toAddress !== session.localSigner.address) throw new WlsPqEnvelopeError("Envelope recipient address does not match this ratchet session.");
    if (signed.epoch !== session.epoch) {
      throw new WlsPqEnvelopeError(`Ratchet epoch mismatch: session is on epoch ${session.epoch}, envelope is epoch ${signed.epoch}.`);
    }
    if (signed.recipientKemKeyId !== session.localKemKeyId) throw new WlsPqEnvelopeError("Envelope recipient KEM key ID does not match this ratchet session.");
    if (signed.counter < session.recvCounter) {
      throw new WlsPqEnvelopeError(`Replay or stale packet rejected: counter ${signed.counter} was already consumed and its key erased.`);
    }
    const skip = signed.counter - session.recvCounter;
    if (skip > MAX_PQ_RATCHET_SKIP) throw new WlsPqEnvelopeError(`Ratchet counter gap (${skip}) exceeds maximum skip window (${MAX_PQ_RATCHET_SKIP}).`);
    let cursor: Uint8Array = new Uint8Array(session.recvChainKey);
    const intermediate: Uint8Array[] = [];
    let target: Uint8Array | null = null;
    let finalNext: Uint8Array | null = null;
    try {
      for (let c = session.recvCounter; c <= signed.counter; c++) {
        const step = await advanceChainKey(cursor, session.sessionId, session.epoch, c, coordinate);
        intermediate.push(cursor);
        if (c === signed.counter) {
          target = step.messageKey;
          finalNext = step.nextChainKey;
        } else {
          wipeBytes(step.messageKey);
          cursor = step.nextChainKey;
        }
      }
      const decrypted = await decryptPqV2EnvelopeLanes(signed, target!);
      wipeBytes(session.recvChainKey);
      session.recvChainKey = finalNext!;
      session.recvCounter = signed.counter + 1;
      session.recvTranscript.push(outer.envelopeId);
      if (signed.counter === 0 && signed.senderEphemeralKemPublicKey) {
        session.peerKemPublicKey = signed.senderEphemeralKemPublicKey;
        session.peerKemKeyId = await computeXWingKeyId(signed.senderEphemeralKemPublicKey);
      }
      session.erasedKeyCount += (skip + 1) * 2;
      return openedFrom(outer, decrypted);
    } catch (err) {
      wipeBytes(finalNext);
      throw err;
    } finally {
      wipeBytes(target);
      for (const k of intermediate) wipeBytes(k);
    }
  });
}

/** Responder: signed −k receipt with transcript confirmation and X-Wing epoch rotation. */
export async function createPqV2ReturnReceipt(
  session: WlsPqV2RatchetSession,
  openedEnvelope: OpenedPqV2Envelope,
  options?: { wdm?: number; oam?: number; receivedAt?: string; rotationKemSeed?: Uint8Array; nextLocalKemSeed?: Uint8Array },
): Promise<SignedPqV2ReturnReceipt> {
  return withSessionLock(session, async () => {
    if (session.role !== "responder") throw new WlsPqEnvelopeError("Only the responder of a ratchet session creates -k return receipts.");
    if (openedEnvelope.sessionId !== session.sessionId) throw new WlsPqEnvelopeError("Cannot acknowledge an envelope from a different session.");
    if (openedEnvelope.epoch !== session.epoch) throw new WlsPqEnvelopeError("Cannot acknowledge an envelope from a non-current epoch.");
    const receivedAt = options?.receivedAt ?? new Date().toISOString();
    if (!isIsoUtc(receivedAt)) throw new WlsPqEnvelopeError("receivedAt must be a canonical ISO-8601 UTC timestamp.");
    const coordinate = validateWlsCoordinate({
      wdm: options?.wdm ?? openedEnvelope.coordinate.wdm, oam: options?.oam ?? openedEnvelope.coordinate.oam, pol: "V", dir: "-k",
    });
    const accepted = session.recvTranscript;
    if (accepted.length === 0 || accepted[accepted.length - 1] !== openedEnvelope.envelopeId) {
      throw new WlsPqEnvelopeError("A -k receipt must acknowledge the last envelope this device accepted in the current epoch.");
    }
    if (openedEnvelope.counter !== session.recvCounter - 1) {
      throw new WlsPqEnvelopeError("Acknowledged envelope counter does not match the current receive position.");
    }
    const transcriptConfirmation = await computePqV2TranscriptConfirmation({
      epochRootKey: session.rootKey, sessionId: session.sessionId, ackedEpoch: openedEnvelope.epoch, coordinate,
      fromAddress: session.localSigner.address, toAddress: session.peerBundle.address, envelopeIds: accepted,
    });
    const nextEpoch = session.epoch + 1;
    const rot = xwingEncapsulate(fromBase64Url(session.peerKemPublicKey, "peerKemPublicKey", XWING_PUBLIC_KEY_BYTES), options?.rotationKemSeed);
    let nextLocal: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
    let derived: { newRootKey: Uint8Array; newChainKey: Uint8Array } | null = null;
    let committed = false;
    try {
      nextLocal = xwingKeygen(options?.nextLocalKemSeed);
      const responderNextKemPublicKey = toBase64Url(nextLocal.publicKey);
      const responderNextKemKeyId = await computeXWingKeyId(responderNextKemPublicKey);
      derived = await rotateEpochKeys(session.rootKey, rot.sharedSecret, session.sessionId, nextEpoch, coordinate);
      const unsigned: UnsignedPqV2ReturnReceipt = {
        schema: WLS_PQ_RECEIPT_V2_SCHEMA,
        signingScheme: WLS_PQ_V2_SIGN_SCHEME,
        kemScheme: WLS_PQ_V2_KEM_SCHEME,
        kdfScheme: WLS_PQ_KDF_SCHEME,
        mode: "ratchet",
        sessionId: session.sessionId,
        fromAddress: session.localSigner.address,
        toAddress: session.peerBundle.address,
        senderPublicKey: toBase64Url(fromHex(session.localSigner.publicKeyHex, "publicKey")),
        ackedEnvelopeId: openedEnvelope.envelopeId,
        ackedEpoch: openedEnvelope.epoch,
        ackedCounter: openedEnvelope.counter,
        coordinate,
        receivedAt,
        nextEpoch,
        rotationKemCiphertext: toBase64Url(rot.cipherText),
        responderNextKemPublicKey,
        transcriptConfirmation,
      };
      const receiptId = await computePqV2ReceiptId(unsigned);
      const sig = ml_dsa65.sign(pqV2ReceiptSigningBytes(unsigned), fromHex(session.localSigner.secretKey, "secretKey"));
      wipeBytes(session.rootKey);
      wipeBytes(session.recvChainKey);
      wipeBytes(session.localKemSecretKeyBytes);
      session.prevChainLength = session.recvCounter;
      session.rootKey = derived.newRootKey;
      session.recvChainKey = derived.newChainKey;
      session.epoch = nextEpoch;
      session.recvCounter = 0;
      session.localKemPublicKey = responderNextKemPublicKey;
      session.localKemSecretKeyBytes = nextLocal.secretKey;
      session.localKemKeyId = responderNextKemKeyId;
      session.recvTranscript = [];
      session.erasedKeyCount += 4;
      committed = true;
      return { ...unsigned, receiptId, signature: toBase64Url(sig) };
    } finally {
      wipeBytes(rot.sharedSecret);
      if (!committed) {
        wipeBytes(nextLocal?.secretKey);
        wipeBytes(derived?.newRootKey);
        wipeBytes(derived?.newChainKey);
      }
    }
  });
}

/**
 * Signed −k delivery receipt for a one-shot v2 envelope (spec §7.4). It carries no
 * rotation fields: there is no session to rotate, so v2 does not self-encapsulate.
 */
export async function createPqV2OneshotReturnReceipt(
  recipient: PqV2DeviceIdentity,
  openedEnvelope: OpenedPqV2Envelope,
  options?: { senderBundle?: PqV2DevicePublicBundle; wdm?: number; oam?: number; receivedAt?: string },
): Promise<SignedPqV2ReturnReceipt> {
  const signer = await checkLocalIdentity(recipient, "Recipient");
  if (openedEnvelope.mode !== "oneshot") throw new WlsPqEnvelopeError("One-shot receipts only acknowledge one-shot envelopes.");
  if (openedEnvelope.toAddress !== recipient.address) {
    throw new WlsPqEnvelopeError("Cannot create a return receipt for an envelope addressed to a different recipient.");
  }
  if (options?.senderBundle) {
    const v = await verifyPqV2PublicBundle(options.senderBundle);
    if (v.address !== openedEnvelope.fromAddress) throw new WlsPqEnvelopeError("Provided senderBundle does not match openedEnvelope.fromAddress.");
  }
  const receivedAt = options?.receivedAt ?? new Date().toISOString();
  if (!isIsoUtc(receivedAt)) throw new WlsPqEnvelopeError("receivedAt must be a canonical ISO-8601 UTC timestamp.");
  const coordinate = validateWlsCoordinate({
    wdm: options?.wdm ?? openedEnvelope.coordinate.wdm, oam: options?.oam ?? openedEnvelope.coordinate.oam, pol: "V", dir: "-k",
  });
  const unsigned: UnsignedPqV2ReturnReceipt = {
    schema: WLS_PQ_RECEIPT_V2_SCHEMA,
    signingScheme: WLS_PQ_V2_SIGN_SCHEME,
    kemScheme: WLS_PQ_V2_KEM_SCHEME,
    kdfScheme: WLS_PQ_KDF_SCHEME,
    mode: "oneshot",
    sessionId: openedEnvelope.sessionId,
    fromAddress: recipient.address,
    toAddress: openedEnvelope.fromAddress,
    senderPublicKey: recipient.publicKey,
    ackedEnvelopeId: openedEnvelope.envelopeId,
    ackedEpoch: openedEnvelope.epoch,
    ackedCounter: openedEnvelope.counter,
    coordinate,
    receivedAt,
  };
  const receiptId = await computePqV2ReceiptId(unsigned);
  const sig = ml_dsa65.sign(pqV2ReceiptSigningBytes(unsigned), fromHex(signer.secretKey, "secretKey"));
  return { ...unsigned, receiptId, signature: toBase64Url(sig) };
}

const RECEIPT_BASE_KEYS = [
  "ackedCounter", "ackedEnvelopeId", "ackedEpoch", "coordinate", "fromAddress", "kdfScheme", "kemScheme",
  "mode", "receivedAt", "schema", "senderPublicKey", "sessionId", "signingScheme", "toAddress",
] as const;
const RECEIPT_RATCHET_KEYS = ["nextEpoch", "responderNextKemPublicKey", "rotationKemCiphertext", "transcriptConfirmation"] as const;

/** Verifies a `WLS_PQ_RECEIPT/2` offline. */
export async function verifyPqV2ReturnReceiptOffline(receipt: unknown): Promise<VerifiedPqV2ReturnReceipt> {
  if (!isPlainObject(receipt)) throw new WlsPqEnvelopeError("Return receipt must be a JSON object.");
  const { receiptId, signature, ...rest } = receipt;
  const ratchet = rest.mode === "ratchet";
  if (rest.mode !== "ratchet" && rest.mode !== "oneshot") throw new WlsPqEnvelopeError('Receipt mode must be "ratchet" or "oneshot".');
  if (!sameKeys(rest, ratchet ? [...RECEIPT_BASE_KEYS, ...RECEIPT_RATCHET_KEYS] : RECEIPT_BASE_KEYS)) {
    throw new WlsPqEnvelopeError("Return receipt has unexpected or missing fields.");
  }
  if (rest.schema !== WLS_PQ_RECEIPT_V2_SCHEMA) throw new WlsPqEnvelopeError("Unsupported return receipt schema.");
  if (rest.signingScheme !== WLS_PQ_V2_SIGN_SCHEME || rest.kemScheme !== WLS_PQ_V2_KEM_SCHEME || rest.kdfScheme !== WLS_PQ_KDF_SCHEME) {
    throw new WlsPqEnvelopeError("Unsupported cryptographic scheme in return receipt.");
  }
  if (typeof rest.sessionId !== "string" || !SESSION_ID_RE.test(rest.sessionId)) throw new WlsPqEnvelopeError("Invalid sessionId in return receipt.");
  if (typeof rest.fromAddress !== "string" || !DEVICE_ADDR_RE.test(rest.fromAddress)) throw new WlsPqEnvelopeError("Invalid receipt sender address.");
  if (typeof rest.toAddress !== "string" || !DEVICE_ADDR_RE.test(rest.toAddress)) throw new WlsPqEnvelopeError("Invalid receipt recipient address.");
  if (!isB64uOfLength(rest.senderPublicKey, ML_DSA65_PUBLIC_KEY_BYTES)) throw new WlsPqEnvelopeError("Invalid receipt sender ML-DSA-65 public key.");
  if (typeof rest.ackedEnvelopeId !== "string" || !HEX64_RE.test(rest.ackedEnvelopeId)) throw new WlsPqEnvelopeError("Invalid ackedEnvelopeId.");
  if (typeof rest.ackedEpoch !== "number" || !Number.isSafeInteger(rest.ackedEpoch) || rest.ackedEpoch < 0) throw new WlsPqEnvelopeError("Invalid ackedEpoch.");
  if (typeof rest.ackedCounter !== "number" || !Number.isSafeInteger(rest.ackedCounter) || rest.ackedCounter < 0) throw new WlsPqEnvelopeError("Invalid ackedCounter.");
  if (!isIsoUtc(rest.receivedAt)) throw new WlsPqEnvelopeError("Invalid receivedAt timestamp.");
  const coordinate = validateWlsCoordinate(rest.coordinate);
  if (coordinate.dir !== "-k" || coordinate.pol !== "V") {
    throw new WlsPqEnvelopeError('Return receipts must carry coordinate pol "V" and propagation dir "-k".');
  }
  if (ratchet) {
    if (typeof rest.nextEpoch !== "number" || rest.nextEpoch !== rest.ackedEpoch + 1) throw new WlsPqEnvelopeError("nextEpoch must equal ackedEpoch + 1.");
    if (!isB64uOfLength(rest.rotationKemCiphertext, XWING_CIPHERTEXT_BYTES)) throw new WlsPqEnvelopeError("Invalid rotationKemCiphertext.");
    if (!isB64uOfLength(rest.responderNextKemPublicKey, XWING_PUBLIC_KEY_BYTES)) throw new WlsPqEnvelopeError("Invalid responderNextKemPublicKey.");
    if (typeof rest.transcriptConfirmation !== "string" || !HEX64_RE.test(rest.transcriptConfirmation)) {
      throw new WlsPqEnvelopeError("Invalid transcriptConfirmation (expected 64 lowercase hex characters).");
    }
  } else if (rest.ackedEpoch !== 0 || rest.ackedCounter !== 0) {
    throw new WlsPqEnvelopeError("One-shot receipts acknowledge epoch 0, counter 0.");
  }
  if (typeof receiptId !== "string" || !HEX64_RE.test(receiptId)) throw new WlsPqEnvelopeError("Invalid receiptId.");
  if (!isB64uOfLength(signature, ML_DSA65_SIGNATURE_BYTES)) throw new WlsPqEnvelopeError("Invalid ML-DSA-65 receipt signature encoding.");
  const unsigned = { ...rest, coordinate } as unknown as UnsignedPqV2ReturnReceipt;
  const senderHex = mlDsaPublicKeyHex(unsigned.senderPublicKey, "senderPublicKey");
  const [from, expectedId, signerKeyId, nextKemKeyId] = await Promise.all([
    deriveDeviceAddress(senderHex),
    computePqV2ReceiptId(unsigned),
    computeDeviceKeyId(senderHex),
    ratchet ? computeXWingKeyId(unsigned.responderNextKemPublicKey!) : Promise.resolve(null),
  ]);
  if (from !== unsigned.fromAddress) throw new WlsPqEnvelopeError("Receipt fromAddress does not match senderPublicKey.");
  if (expectedId !== receiptId) throw new WlsPqEnvelopeError("receiptId does not match the canonical receipt body.");
  let ok = false;
  try {
    ok = ml_dsa65.verify(fromBase64Url(signature, "signature", ML_DSA65_SIGNATURE_BYTES), pqV2ReceiptSigningBytes(unsigned), fromHex(senderHex, "senderPublicKey"));
  } catch {
    ok = false;
  }
  if (!ok) throw new WlsPqEnvelopeError("ML-DSA-65 return receipt signature verification failed.");
  return {
    ok: true,
    version: 2,
    receiptId,
    mode: unsigned.mode,
    sessionId: unsigned.sessionId,
    fromAddress: unsigned.fromAddress,
    toAddress: unsigned.toAddress,
    signerKeyId,
    ackedEnvelopeId: unsigned.ackedEnvelopeId,
    ackedEpoch: unsigned.ackedEpoch,
    ackedCounter: unsigned.ackedCounter,
    nextEpoch: unsigned.nextEpoch ?? null,
    responderNextKemKeyId: nextKemKeyId,
    coordinate,
    receivedAt: unsigned.receivedAt,
    transcriptConfirmation: unsigned.transcriptConfirmation ?? null,
    verifiedOffline: true,
  };
}

/** Initiator: verifies the receipt and its transcript confirmation, then rotates via X-Wing. */
export async function applyPqV2ReturnReceipt(
  session: WlsPqV2RatchetSession,
  receipt: unknown,
  options?: { nextLocalKemSeed?: Uint8Array },
): Promise<AppliedPqV2ReturnReceipt> {
  return withSessionLock(session, async () => {
    if (session.role !== "initiator") throw new WlsPqEnvelopeError("Only the initiator of a ratchet session applies -k return receipts.");
    const verified = await verifyPqV2ReturnReceiptOffline(receipt);
    const signed = receipt as SignedPqV2ReturnReceipt;
    if (verified.mode !== "ratchet") throw new WlsPqEnvelopeError("One-shot receipts cannot rotate a ratchet session.");
    if (signed.sessionId !== session.sessionId) throw new WlsPqEnvelopeError("Return receipt sessionId does not match this ratchet session.");
    if (signed.fromAddress !== session.peerBundle.address || signed.senderPublicKey !== session.peerBundle.publicKey) {
      throw new WlsPqEnvelopeError("Return receipt sender does not match this ratchet session peer.");
    }
    if (signed.toAddress !== session.localSigner.address) throw new WlsPqEnvelopeError("Return receipt is addressed to a different device.");
    if (signed.ackedEpoch !== session.epoch || signed.nextEpoch !== session.epoch + 1) {
      throw new WlsPqEnvelopeError(
        `Return receipt epoch mismatch: session is on epoch ${session.epoch}, receipt acknowledges epoch ${signed.ackedEpoch}.`,
      );
    }
    const sent = session.sendTranscript;
    if (signed.ackedCounter >= session.sendCounter || sent[signed.ackedCounter] !== signed.ackedEnvelopeId) {
      throw new WlsPqEnvelopeError(
        "Return receipt acknowledges an envelope this device did not send at that position in the current epoch; epoch rotation refused.",
      );
    }
    const expectedIds = sent.slice(0, signed.ackedCounter + 1);
    if (expectedIds.length !== signed.ackedCounter + 1 || expectedIds.some((id) => typeof id !== "string")) {
      throw new WlsPqEnvelopeError("This device has no complete record of the frames sent in this epoch; epoch rotation refused.");
    }
    const expected = await computePqV2TranscriptConfirmation({
      epochRootKey: session.rootKey, sessionId: session.sessionId, ackedEpoch: signed.ackedEpoch,
      coordinate: verified.coordinate, fromAddress: signed.fromAddress, toAddress: signed.toAddress, envelopeIds: expectedIds,
    });
    if (!constantTimeEqual(expected, verified.transcriptConfirmation!)) {
      throw new WlsPqEnvelopeError(
        "Transcript confirmation mismatch: the peer did not receive exactly the frames this device sent in this epoch (missing, extra or reordered frames). Epoch rotation refused; session state unchanged.",
      );
    }
    const rotSs = xwingDecapsulate(
      fromBase64Url(signed.rotationKemCiphertext!, "rotationKemCiphertext", XWING_CIPHERTEXT_BYTES),
      session.localKemSecretKeyBytes,
    );
    let nextLocal: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
    let derived: { newRootKey: Uint8Array; newChainKey: Uint8Array } | null = null;
    let committed = false;
    try {
      nextLocal = xwingKeygen(options?.nextLocalKemSeed);
      const nextPk = toBase64Url(nextLocal.publicKey);
      const nextKeyId = await computeXWingKeyId(nextPk);
      derived = await rotateEpochKeys(session.rootKey, rotSs, session.sessionId, signed.nextEpoch!, verified.coordinate);
      wipeBytes(session.rootKey);
      wipeBytes(session.sendChainKey);
      wipeBytes(session.localKemSecretKeyBytes);
      session.prevChainLength = session.sendCounter;
      session.rootKey = derived.newRootKey;
      session.sendChainKey = derived.newChainKey;
      session.epoch = signed.nextEpoch!;
      session.sendCounter = 0;
      session.localKemPublicKey = nextPk;
      session.localKemSecretKeyBytes = nextLocal.secretKey;
      session.localKemKeyId = nextKeyId;
      session.pendingSenderEphemeralKemPublicKey = nextPk;
      session.peerKemPublicKey = signed.responderNextKemPublicKey!;
      session.peerKemKeyId = verified.responderNextKemKeyId!;
      session.sendTranscript = [];
      session.erasedKeyCount += 4;
      committed = true;
      return { ...verified, transcriptStatus: "confirmed" };
    } finally {
      wipeBytes(rotSs);
      if (!committed) {
        wipeBytes(nextLocal?.secretKey);
        wipeBytes(derived?.newRootKey);
        wipeBytes(derived?.newChainKey);
      }
    }
  });
}

/** Best-effort zeroization of a v2 session and an unconsumed v2 prekey. */
export function wipePqV2Secrets(session: WlsPqV2RatchetSession | null | undefined, prekey?: PqV2SessionPrekey | null): void {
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
