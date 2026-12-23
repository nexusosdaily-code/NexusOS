import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { signMlDsa65, verifyMlDsa65 } from "./wls-ml-dsa-native";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { portableCanonical, portableDigest } from "./wls-portable-proof";
import {
  computeDeviceKeyId,
  deriveDeviceAddress,
  generateDeviceIdentity,
  SELF_CUSTODIAL_CUSTODY,
  SELF_CUSTODIAL_SCHEME,
  type DeviceIdentity,
} from "./wls-self-custodial-tx";
import { OAM_MODES, WDM_CHANNELS } from "./wnsp-model";

/**
 * Dynamic Post-Quantum WLS Envelope Core (`WLS_PQ_ENVELOPE/1`).
 *
 * Security model (honest cryptographic boundaries):
 * - Confidentiality & key encapsulation: NIST ML-KEM-768 (FIPS 203) + AES-256-GCM.
 * - Authenticity & non-repudiation: NIST ML-DSA-65 (FIPS 204).
 * - Key derivation & ratcheting: HKDF-SHA256 (Web Crypto API, zero network calls).
 * - Dynamic Polarisation (`H`/`V`): cryptographic lane separation between the
 *   encrypted payload lane (`H`) and the encrypted ratchet header / integrity
 *   metadata lane (`V`), each derived with an independent HKDF domain key and
 *   bound to its `(wdm, oam, pol, dir)` coordinates in AES-256-GCM AAD.
 * - Dynamic Propagation (`+k`/`-k`): outbound `+k` frames advance a one-way
 *   chain ratchet and erase consumed key material for forward secrecy; return
 *   `-k` frames carry ML-DSA-65 signed delivery receipts and fresh ML-KEM-768
 *   rotation material for epoch advancement.
 *
 * Coordinate encoding (`wdm`, `oam`, `pol`, `dir`) does NOT replace standard
 * cryptography; it provides authenticated lane separation, tamper binding via
 * AES-GCM AAD, and directional ratchet state transitions.
 */

export const WLS_PQ_ENVELOPE_SCHEMA = "WLS_PQ_ENVELOPE/1" as const;
export const WLS_PQ_RECEIPT_SCHEMA = "WLS_PQ_RECEIPT/1" as const;
export const WLS_PQ_BUNDLE_SCHEMA = "WLS_PQ_DEVICE_BUNDLE/1" as const;
export const WLS_PQ_PREKEY_SCHEMA = "WLS_PQ_PREKEY/1" as const;

export const WLS_PQ_KEM_SCHEME = "ML-KEM-768/FIPS-203" as const;
export const WLS_PQ_SIGN_SCHEME = SELF_CUSTODIAL_SCHEME;
export const WLS_PQ_AEAD_SCHEME = "AES-256-GCM" as const;
export const WLS_PQ_KDF_SCHEME = "HKDF-SHA256" as const;

export const WLS_PQ_ENVELOPE_SIGN_DOMAIN = "NEXUS-WLS-PQ-ENVELOPE-V1" as const;
export const WLS_PQ_RECEIPT_SIGN_DOMAIN = "NEXUS-WLS-PQ-RECEIPT-V1" as const;
export const WLS_PQ_BUNDLE_SIGN_DOMAIN = "NEXUS-WLS-PQ-BUNDLE-V1" as const;
export const WLS_PQ_PREKEY_SIGN_DOMAIN = "NEXUS-WLS-PQ-PREKEY-V1" as const;
export const WLS_PQ_AAD_DOMAIN = "NEXUS-WLS-PQ-AAD-V1" as const;
export const WLS_PQ_KEM_SEED_INFO = "NEXUS-WLS-PQ-KEM-SEED-V1" as const;
export const WLS_PQ_HKDF_ROOT_INFO = "NEXUS-WLS-PQ-ROOT-V1" as const;
export const WLS_PQ_HKDF_SEND_CHAIN_INFO = "NEXUS-WLS-PQ-SEND-CHAIN-V1" as const;
export const WLS_PQ_HKDF_H_LANE_INFO = "NEXUS-WLS-PQ-LANE-H-V1" as const;
export const WLS_PQ_HKDF_V_LANE_INFO = "NEXUS-WLS-PQ-LANE-V-V1" as const;
export const WLS_PQ_HKDF_MSG_KEY_INFO = "NEXUS-WLS-PQ-MSG-KEY-V1" as const;
export const WLS_PQ_HKDF_CHAIN_STEP_INFO = "NEXUS-WLS-PQ-RATCHET-STEP-V1" as const;
export const WLS_PQ_HKDF_ROTATE_INFO = "NEXUS-WLS-PQ-RATCHET-ROTATE-V1" as const;
/** HKDF info label for the −k receipt transcript confirmation (spec §5 row 10, §7.6). */
export const WLS_PQ_HKDF_TRANSCRIPT_INFO = "NEXUS-WLS-PQ-TRANSCRIPT-CONFIRM-V1" as const;
/** Domain tag of the ordered envelope-ID list hashed into the transcript confirmation. */
export const WLS_PQ_TRANSCRIPT_DOMAIN = "WLS_PQ_TRANSCRIPT/1" as const;

export const ML_KEM768_PUBLIC_KEY_BYTES = 1184;
export const ML_KEM768_SECRET_KEY_BYTES = 2400;
export const ML_KEM768_CIPHERTEXT_BYTES = 1088;
export const ML_KEM768_SHARED_SECRET_BYTES = 32;
export const ML_KEM768_SEED_BYTES = 64;

export const MAX_PQ_ENVELOPE_PLAINTEXT_BYTES = 256 * 1024; // 256 KiB
export const MAX_PQ_RATCHET_SKIP = 64;

export const WLS_POLARISATIONS = ["H", "V"] as const;
export type WlsPolarisation = (typeof WLS_POLARISATIONS)[number];

export const WLS_PROPAGATION_DIRS = ["+k", "-k"] as const;
export type WlsPropagationDir = (typeof WLS_PROPAGATION_DIRS)[number];

export interface WlsCoordinate {
  wdm: number; // 0..255
  oam: number; // 0..49
  pol: WlsPolarisation; // "H" | "V"
  dir: WlsPropagationDir; // "+k" | "-k"
}

export interface UnsignedPqDevicePublicBundle {
  schema: typeof WLS_PQ_BUNDLE_SCHEMA;
  address: string;
  signerKeyId: string;
  kemKeyId: string;
  signingScheme: typeof WLS_PQ_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_KEM_SCHEME;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
  publicKey: string;
  kemPublicKey: string;
  createdAt: string;
}

export interface PqDevicePublicBundle extends UnsignedPqDevicePublicBundle {
  bundleSignature: string;
}

export interface PqDeviceIdentity extends PqDevicePublicBundle {
  secretKey: string;
  kemSecretKey: string;
}

/** Minimal ML-DSA-65 signing identity retained by ratchet sessions (never retains long-lived kemSecretKey). */
export interface PqSigningIdentity {
  address: string;
  signerKeyId: string;
  publicKey: string;
  secretKey: string;
}

export interface UnsignedPqSignedPrekeyPublic {
  schema: typeof WLS_PQ_PREKEY_SCHEMA;
  prekeyId: string;
  ownerAddress: string;
  ownerPublicKey: string;
  signingScheme: typeof WLS_PQ_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_KEM_SCHEME;
  kemPublicKey: string;
  kemKeyId: string;
  createdAt: string;
}

export interface PqSignedPrekeyPublic extends UnsignedPqSignedPrekeyPublic {
  signature: string;
}

/** Independently generated, single-use erasable ML-KEM-768 session prekey. */
export interface PqSessionPrekey {
  readonly publicPrekey: PqSignedPrekeyPublic;
  /** Mutable 2400-byte ML-KEM-768 secret key; zeroed in place immediately upon session bootstrap. */
  readonly kemSecretKeyBytes: Uint8Array;
  consumed: boolean;
}

export interface PqEncryptedLane {
  coord: WlsCoordinate;
  ivHex: string;
  ciphertextHex: string;
}

/** Plaintext structure sealed inside the V (Vertical) polarisation lane. */
export interface PqVerticalLaneMetadata {
  sessionId: string;
  epoch: number;
  counter: number;
  prevChainLength: number;
  payloadSha256: string;
  contentType: string;
  createdAt: string;
  memoTag: string | null;
}

export interface UnsignedPqEnvelope {
  schema: typeof WLS_PQ_ENVELOPE_SCHEMA;
  signingScheme: typeof WLS_PQ_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_KEM_SCHEME;
  aeadScheme: typeof WLS_PQ_AEAD_SCHEME;
  kdfScheme: typeof WLS_PQ_KDF_SCHEME;
  mode: "oneshot" | "ratchet";
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  senderPublicKey: string;
  senderEphemeralKemPublicKey: string | null;
  recipientKemKeyId: string;
  kemCiphertextHex: string | null;
  coordinate: WlsCoordinate;
  vLane: PqEncryptedLane;
  hLane: PqEncryptedLane;
  createdAt: string;
}

export interface SignedPqEnvelope extends UnsignedPqEnvelope {
  envelopeId: string;
  signature: string;
}

export interface VerifiedPqEnvelopeOuter {
  ok: true;
  envelopeId: string;
  mode: "oneshot" | "ratchet";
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

export interface OpenedPqEnvelope {
  ok: true;
  envelopeId: string;
  mode: "oneshot" | "ratchet";
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  signerKeyId: string;
  recipientKemKeyId: string;
  coordinate: WlsCoordinate;
  plaintext: string;
  plaintextBytes: Uint8Array;
  contentType: string;
  metadata: PqVerticalLaneMetadata;
  createdAt: string;
  verifiedOffline: true;
}

export interface UnsignedPqReturnReceipt {
  schema: typeof WLS_PQ_RECEIPT_SCHEMA;
  signingScheme: typeof WLS_PQ_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_KEM_SCHEME;
  kdfScheme: typeof WLS_PQ_KDF_SCHEME;
  sessionId: string;
  fromAddress: string;
  toAddress: string;
  senderPublicKey: string;
  ackedEnvelopeId: string;
  ackedEpoch: number;
  ackedCounter: number;
  nextEpoch: number;
  rotationKemCiphertextHex: string;
  responderNextKemPublicKey: string;
  coordinate: WlsCoordinate; // must have pol: "V", dir: "-k"
  receivedAt: string;
  /**
   * HKDF transcript confirmation over the ordered envelope IDs the responder accepted
   * in `ackedEpoch` (spec §7.6). Signed when present. Absent on older (legacy) receipts
   * and on one-shot receipts, which have no shared epoch key material.
   */
  transcriptConfirmation?: string;
}

export interface SignedPqReturnReceipt extends UnsignedPqReturnReceipt {
  receiptId: string;
  signature: string;
}

export interface VerifiedPqReturnReceipt {
  ok: true;
  receiptId: string;
  sessionId: string;
  fromAddress: string;
  toAddress: string;
  signerKeyId: string;
  ackedEnvelopeId: string;
  ackedEpoch: number;
  ackedCounter: number;
  nextEpoch: number;
  responderNextKemKeyId: string;
  coordinate: WlsCoordinate;
  receivedAt: string;
  /** Signed transcript confirmation, or `null` for an older receipt that does not carry one. */
  transcriptConfirmation: string | null;
  verifiedOffline: true;
}

/**
 * Result of applying a −k receipt on the initiator. `"confirmed"` means the receipt's
 * transcript confirmation matched this device's own record of the epoch's frames.
 * `"unconfirmed"` means an older receipt without the value was accepted under the
 * explicit legacy policy; the epoch's frames were NOT confirmed.
 */
export type PqReceiptTranscriptStatus = "confirmed" | "unconfirmed";

export interface AppliedPqReturnReceipt extends VerifiedPqReturnReceipt {
  transcriptStatus: PqReceiptTranscriptStatus;
}

export interface WlsPqRatchetSession {
  readonly role: "initiator" | "responder";
  readonly sessionId: string;
  /** Signing-only identity (ML-DSA-65). Long-lived device kemSecretKey is never retained in a session. */
  readonly localSigner: PqSigningIdentity;
  readonly peerBundle: PqDevicePublicBundle;
  readonly baseWdm: number;
  readonly baseOam: number;
  epoch: number;
  sendCounter: number;
  recvCounter: number;
  prevChainLength: number;
  rootKey: Uint8Array;
  sendChainKey: Uint8Array | null;
  recvChainKey: Uint8Array | null;
  /** Initial ML-KEM-768 ciphertext attached to epoch-0 counter-0 packet so responder can bootstrap offline. */
  pendingInitialKemCiphertextHex: string | null;
  /** Fresh ephemeral ML-KEM-768 public key advertised on counter-0 of an epoch for return -k rotation. */
  pendingSenderEphemeralKemPublicKey: string | null;
  /** Current ephemeral ML-KEM-768 keypair (wiped in place and rotated on every return -k receipt). */
  localKemPublicKey: string;
  localKemSecretKeyBytes: Uint8Array;
  localKemKeyId: string;
  /** Peer's latest ephemeral/prekey ML-KEM-768 public key (updates on counter-0 packets and -k receipts). */
  peerKemPublicKey: string;
  peerKemKeyId: string;
  /** Count of consumed keys erased via zeroing (auditable forward-secrecy counter). */
  erasedKeyCount: number;
  /** Initiator: ordered envelope IDs sealed in the current epoch (index = counter). Reset on rotation. */
  sendTranscript?: string[];
  /** Responder: ordered envelope IDs accepted in the current epoch. Reset on rotation. */
  recvTranscript?: string[];
  /** Set once this session has applied a confirmed receipt; later unconfirmed receipts are refused. */
  transcriptConfirmedSeen?: boolean;
}

export class WlsPqEnvelopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WlsPqEnvelopeError";
  }
}

const HEX64_RE = /^[a-f0-9]{64}$/;
const IV_HEX_RE = /^[a-f0-9]{24}$/; // 12-byte AES-GCM IV
const EVEN_HEX_RE = /^(?:[a-f0-9]{2})+$/;
const PUBKEY_HEX_RE = /^[a-f0-9]{3904}$/;
const SECRET_KEY_HEX_RE = /^[a-f0-9]{8064}$/;
const SIG_HEX_RE = /^[a-f0-9]{6618}$/;
const KEM_PUBKEY_HEX_RE = new RegExp(`^[a-f0-9]{${ML_KEM768_PUBLIC_KEY_BYTES * 2}}$`);
const KEM_SECRET_HEX_RE = new RegExp(`^[a-f0-9]{${ML_KEM768_SECRET_KEY_BYTES * 2}}$`);
const KEM_CT_HEX_RE = new RegExp(`^[a-f0-9]{${ML_KEM768_CIPHERTEXT_BYTES * 2}}$`);
const DEVICE_ADDR_RE = /^wls1[a-f0-9]{40}$/;
const SESSION_ID_RE = /^[a-f0-9]{32,64}$/;
const ISO_UTC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();

function asBuf(bytes: Uint8Array): BufferSource {
  return bytes as BufferSource;
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function fromHex(hex: string, label = "hex"): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[a-f0-9]*$/.test(hex)) {
    throw new WlsPqEnvelopeError(`Invalid hexadecimal encoding for ${label}.`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function wipeBytes(buf: Uint8Array | null | undefined): void {
  if (buf) buf.fill(0);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isIsoUtc(v: unknown): v is string {
  return (
    typeof v === "string" &&
    ISO_UTC_RE.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString() === v
  );
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", asBuf(bytes));
  return toHex(new Uint8Array(digest));
}

/** Deterministic HKDF-SHA256 key derivation via Web Crypto API (browser & Node, zero network). */
export async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string | Uint8Array,
  lengthBytes: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(lengthBytes) || lengthBytes < 1 || lengthBytes > 255 * 32) {
    throw new WlsPqEnvelopeError("HKDF output length must be between 1 and 8160 bytes.");
  }
  const baseKey = await crypto.subtle.importKey("raw", asBuf(ikm), "HKDF", false, ["deriveBits"]);
  const infoBytes = typeof info === "string" ? utf8.encode(info) : info;
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: asBuf(salt),
      info: asBuf(infoBytes),
    },
    baseKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

/** Deterministic key fingerprint: SHA-256 of the lowercase hex ML-KEM-768 public key. */
export async function computeKemKeyId(kemPublicKeyHex: string): Promise<string> {
  if (!KEM_PUBKEY_HEX_RE.test(kemPublicKeyHex)) {
    throw new WlsPqEnvelopeError("Invalid ML-KEM-768 public key length or encoding.");
  }
  return portableDigest(kemPublicKeyHex);
}

/** Validates `(wdm, oam, pol, dir)` coordinates strictly. */
export function validateWlsCoordinate(coord: unknown): WlsCoordinate {
  if (!isPlainObject(coord)) {
    throw new WlsPqEnvelopeError("WLS coordinate must be an object.");
  }
  if (Object.keys(coord).sort().join(",") !== "dir,oam,pol,wdm") {
    throw new WlsPqEnvelopeError("WLS coordinate must contain exactly wdm, oam, pol, and dir.");
  }
  if (typeof coord.wdm !== "number" || !Number.isSafeInteger(coord.wdm) || coord.wdm < 0 || coord.wdm >= WDM_CHANNELS) {
    throw new WlsPqEnvelopeError(`WDM channel must be an integer between 0 and ${WDM_CHANNELS - 1}.`);
  }
  if (typeof coord.oam !== "number" || !Number.isSafeInteger(coord.oam) || coord.oam < 0 || coord.oam >= OAM_MODES) {
    throw new WlsPqEnvelopeError(`OAM mode must be an integer between 0 and ${OAM_MODES - 1}.`);
  }
  if (coord.pol !== "H" && coord.pol !== "V") {
    throw new WlsPqEnvelopeError('Polarisation (pol) must be "H" or "V".');
  }
  if (coord.dir !== "+k" && coord.dir !== "-k") {
    throw new WlsPqEnvelopeError('Propagation direction (dir) must be "+k" or "-k".');
  }
  return {
    wdm: coord.wdm,
    oam: coord.oam,
    pol: coord.pol,
    dir: coord.dir,
  };
}

/** Formats a 4D coordinate as canonical `Ψ(wdm,oam,pol,dir)`. */
export function formatWlsCoordinate(coord: WlsCoordinate): string {
  const c = validateWlsCoordinate(coord);
  return `Ψ(${c.wdm},${c.oam},${c.pol},${c.dir})`;
}

/** Exact canonical bytes signed by the device ML-DSA-65 key to authenticate its ML-KEM-768 binding. */
export function pqBundleSigningBytes(unsigned: UnsignedPqDevicePublicBundle): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_BUNDLE_SIGN_DOMAIN, unsigned]));
}

function signPqPublicBundle(unsigned: UnsignedPqDevicePublicBundle, secretKeyHex: string): string {
  const sig = ml_dsa65.sign(pqBundleSigningBytes(unsigned), fromHex(secretKeyHex, "secretKey"));
  return toHex(sig);
}

/**
 * Generates a paired post-quantum device identity bundle:
 * - ML-DSA-65 (FIPS 204) for signing & `wls1...` address derivation
 * - ML-KEM-768 (FIPS 203) for post-quantum key encapsulation
 * - ML-DSA-65 `bundleSignature` authenticating the ML-KEM-768 public key to the device address
 *
 * When `signingSeed` (32 bytes) is provided without `kemSeed`, the 64-byte ML-KEM-768
 * seed is deterministically derived via HKDF-SHA256 from `signingSeed`.
 */
export async function generatePqDeviceIdentity(options?: {
  signingSeed?: Uint8Array;
  kemSeed?: Uint8Array;
  createdAt?: string;
}): Promise<PqDeviceIdentity> {
  const signingIdentity = await generateDeviceIdentity(options?.signingSeed);
  let kemEntropy: Uint8Array;
  if (options?.kemSeed !== undefined) {
    if (!(options.kemSeed instanceof Uint8Array) || options.kemSeed.length !== ML_KEM768_SEED_BYTES) {
      throw new WlsPqEnvelopeError(`ML-KEM-768 seed must be exactly ${ML_KEM768_SEED_BYTES} bytes.`);
    }
    kemEntropy = options.kemSeed;
  } else if (options?.signingSeed !== undefined) {
    kemEntropy = await hkdfSha256(
      options.signingSeed,
      utf8.encode(signingIdentity.address),
      WLS_PQ_KEM_SEED_INFO,
      ML_KEM768_SEED_BYTES,
    );
  } else {
    kemEntropy = randomBytes(ML_KEM768_SEED_BYTES);
  }

  const kemPair = ml_kem768.keygen(kemEntropy);
  const kemPublicKey = toHex(kemPair.publicKey);
  const kemSecretKey = toHex(kemPair.secretKey);
  // Best-effort erasure (§9): the long-term secret is kept as hex, so the library's
  // byte array and any seed this function produced itself are zeroed now. A
  // caller-supplied kemSeed belongs to the caller and is left untouched.
  wipeBytes(kemPair.secretKey);
  if (kemEntropy !== options?.kemSeed) wipeBytes(kemEntropy);
  const kemKeyId = await computeKemKeyId(kemPublicKey);
  const createdAt = options?.createdAt ?? signingIdentity.createdAt;
  if (!isIsoUtc(createdAt)) {
    throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  }

  const unsignedBundle: UnsignedPqDevicePublicBundle = {
    schema: WLS_PQ_BUNDLE_SCHEMA,
    address: signingIdentity.address,
    signerKeyId: signingIdentity.signerKeyId,
    kemKeyId,
    signingScheme: WLS_PQ_SIGN_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: signingIdentity.publicKey,
    kemPublicKey,
    createdAt,
  };
  const bundleSignature = signPqPublicBundle(unsignedBundle, signingIdentity.secretKey);

  return {
    ...unsignedBundle,
    bundleSignature,
    secretKey: signingIdentity.secretKey,
    kemSecretKey,
  };
}

/** Upgrades an existing ML-DSA-65 DeviceIdentity by attaching an ML-KEM-768 keypair and signing the binding. */
export async function attachKemToDeviceIdentity(
  identity: DeviceIdentity,
  kemSeed?: Uint8Array,
): Promise<PqDeviceIdentity> {
  if (!PUBKEY_HEX_RE.test(identity.publicKey) || !SECRET_KEY_HEX_RE.test(identity.secretKey)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 device identity.");
  }
  const derivedAddress = await deriveDeviceAddress(identity.publicKey);
  if (derivedAddress !== identity.address) {
    throw new WlsPqEnvelopeError("Device identity address does not match its ML-DSA-65 public key.");
  }
  let kemEntropy: Uint8Array;
  if (kemSeed !== undefined) {
    if (!(kemSeed instanceof Uint8Array) || kemSeed.length !== ML_KEM768_SEED_BYTES) {
      throw new WlsPqEnvelopeError(`ML-KEM-768 seed must be exactly ${ML_KEM768_SEED_BYTES} bytes.`);
    }
    kemEntropy = kemSeed;
  } else {
    kemEntropy = randomBytes(ML_KEM768_SEED_BYTES);
  }
  const kemPair = ml_kem768.keygen(kemEntropy);
  const kemPublicKey = toHex(kemPair.publicKey);
  const kemSecretKey = toHex(kemPair.secretKey);
  // Best-effort erasure (§9): see generatePqDeviceIdentity.
  wipeBytes(kemPair.secretKey);
  if (kemEntropy !== kemSeed) wipeBytes(kemEntropy);
  const kemKeyId = await computeKemKeyId(kemPublicKey);
  const unsignedBundle: UnsignedPqDevicePublicBundle = {
    schema: WLS_PQ_BUNDLE_SCHEMA,
    address: identity.address,
    signerKeyId: identity.signerKeyId,
    kemKeyId,
    signingScheme: WLS_PQ_SIGN_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: identity.publicKey,
    kemPublicKey,
    createdAt: identity.createdAt,
  };
  const bundleSignature = signPqPublicBundle(unsignedBundle, identity.secretKey);
  return {
    ...unsignedBundle,
    bundleSignature,
    secretKey: identity.secretKey,
    kemSecretKey,
  };
}

/** Extracts the shareable public bundle (never includes secretKey or kemSecretKey). */
export function toPqPublicBundle(identity: PqDeviceIdentity): PqDevicePublicBundle {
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

/** Verifies a shareable public PQ device bundle offline (address, key IDs, and ML-DSA-65 KEM binding signature). */
export async function verifyPqPublicBundle(
  bundle: unknown,
): Promise<{ ok: true; address: string; signerKeyId: string; kemKeyId: string }> {
  if (!isPlainObject(bundle)) {
    throw new WlsPqEnvelopeError("Public PQ device bundle must be a JSON object.");
  }
  const expectedKeys = [
    "address",
    "bundleSignature",
    "createdAt",
    "custody",
    "kemKeyId",
    "kemPublicKey",
    "kemScheme",
    "publicKey",
    "schema",
    "signerKeyId",
    "signingScheme",
  ].join(",");
  if (Object.keys(bundle).sort().join(",") !== expectedKeys) {
    throw new WlsPqEnvelopeError("Public PQ device bundle has unexpected or missing fields.");
  }
  if (bundle.schema !== WLS_PQ_BUNDLE_SCHEMA) {
    throw new WlsPqEnvelopeError("Unsupported PQ device bundle schema.");
  }
  if (bundle.signingScheme !== WLS_PQ_SIGN_SCHEME || bundle.kemScheme !== WLS_PQ_KEM_SCHEME) {
    throw new WlsPqEnvelopeError("Unsupported cryptographic scheme in PQ device bundle.");
  }
  if (bundle.custody !== SELF_CUSTODIAL_CUSTODY) {
    throw new WlsPqEnvelopeError("PQ device bundle must declare device_self_custodial custody.");
  }
  if (typeof bundle.publicKey !== "string" || !PUBKEY_HEX_RE.test(bundle.publicKey)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 public key in PQ device bundle.");
  }
  if (typeof bundle.kemPublicKey !== "string" || !KEM_PUBKEY_HEX_RE.test(bundle.kemPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid ML-KEM-768 public key in PQ device bundle.");
  }
  if (typeof bundle.bundleSignature !== "string" || !SIG_HEX_RE.test(bundle.bundleSignature)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 bundleSignature in PQ device bundle.");
  }
  if (!isIsoUtc(bundle.createdAt)) {
    throw new WlsPqEnvelopeError("Invalid createdAt timestamp in PQ device bundle.");
  }

  const [derivedAddress, derivedSignerKeyId, derivedKemKeyId] = await Promise.all([
    deriveDeviceAddress(bundle.publicKey),
    computeDeviceKeyId(bundle.publicKey),
    computeKemKeyId(bundle.kemPublicKey),
  ]);
  if (bundle.address !== derivedAddress) {
    throw new WlsPqEnvelopeError("Bundle address does not match its ML-DSA-65 public key.");
  }
  if (bundle.signerKeyId !== derivedSignerKeyId) {
    throw new WlsPqEnvelopeError("Bundle signerKeyId does not match its ML-DSA-65 public key.");
  }
  if (bundle.kemKeyId !== derivedKemKeyId) {
    throw new WlsPqEnvelopeError("Bundle kemKeyId does not match its ML-KEM-768 public key.");
  }

  const unsignedBundle: UnsignedPqDevicePublicBundle = {
    schema: WLS_PQ_BUNDLE_SCHEMA,
    address: derivedAddress,
    signerKeyId: derivedSignerKeyId,
    kemKeyId: derivedKemKeyId,
    signingScheme: WLS_PQ_SIGN_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: bundle.publicKey,
    kemPublicKey: bundle.kemPublicKey,
    createdAt: bundle.createdAt,
  };
  let sigValid = false;
  try {
    sigValid = ml_dsa65.verify(
      fromHex(bundle.bundleSignature, "bundleSignature"),
      pqBundleSigningBytes(unsignedBundle),
      fromHex(bundle.publicKey, "publicKey"),
    );
  } catch {
    sigValid = false;
  }
  if (!sigValid) {
    throw new WlsPqEnvelopeError(
      "Bundle ML-DSA-65 signature verification failed: ML-KEM-768 public key is not authenticated to this device address.",
    );
  }

  return {
    ok: true,
    address: derivedAddress,
    signerKeyId: derivedSignerKeyId,
    kemKeyId: derivedKemKeyId,
  };
}

/** Exact canonical bytes signed by the device ML-DSA-65 key to authenticate a one-time session prekey. */
export function pqPrekeySigningBytes(unsigned: UnsignedPqSignedPrekeyPublic): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_PREKEY_SIGN_DOMAIN, unsigned]));
}

/**
 * Generates an independently-seeded, ML-DSA-65-signed, single-use erasable ML-KEM-768
 * session prekey (`WLS_PQ_PREKEY/1`) for forward-secret ratchet bootstrap.
 * Its secret key is completely independent of `identity.kemSecretKey` and is zeroed
 * in place immediately upon session bootstrap.
 */
export async function generatePqSessionPrekey(
  identity: Pick<PqDeviceIdentity, "address" | "publicKey" | "secretKey">,
  options?: { kemSeed?: Uint8Array; createdAt?: string },
): Promise<PqSessionPrekey> {
  if (!PUBKEY_HEX_RE.test(identity.publicKey) || !SECRET_KEY_HEX_RE.test(identity.secretKey)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 identity for prekey generation.");
  }
  const derivedAddress = await deriveDeviceAddress(identity.publicKey);
  if (derivedAddress !== identity.address) {
    throw new WlsPqEnvelopeError("Identity address does not match its ML-DSA-65 public key.");
  }
  let kemEntropy: Uint8Array;
  if (options?.kemSeed !== undefined) {
    if (!(options.kemSeed instanceof Uint8Array) || options.kemSeed.length !== ML_KEM768_SEED_BYTES) {
      throw new WlsPqEnvelopeError(`ML-KEM-768 prekey seed must be exactly ${ML_KEM768_SEED_BYTES} bytes.`);
    }
    kemEntropy = options.kemSeed;
  } else {
    kemEntropy = randomBytes(ML_KEM768_SEED_BYTES);
  }
  const createdAt = options?.createdAt ?? new Date().toISOString();
  if (!isIsoUtc(createdAt)) {
    throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  }

  const kemPair = ml_kem768.keygen(kemEntropy);
  // The seed is copied into the secret key by the library; a seed produced here is
  // zeroed now (best-effort, §9). A caller-supplied kemSeed is left untouched.
  if (kemEntropy !== options?.kemSeed) wipeBytes(kemEntropy);
  const kemPublicKey = toHex(kemPair.publicKey);
  try {
    const kemKeyId = await computeKemKeyId(kemPublicKey);

    const unsigned: UnsignedPqSignedPrekeyPublic = {
      schema: WLS_PQ_PREKEY_SCHEMA,
      prekeyId: kemKeyId,
      ownerAddress: derivedAddress,
      ownerPublicKey: identity.publicKey,
      signingScheme: WLS_PQ_SIGN_SCHEME,
      kemScheme: WLS_PQ_KEM_SCHEME,
      kemPublicKey,
      kemKeyId,
      createdAt,
    };
    const sigBytes = ml_dsa65.sign(pqPrekeySigningBytes(unsigned), fromHex(identity.secretKey, "secretKey"));

    return {
      publicPrekey: {
        ...unsigned,
        signature: toHex(sigBytes),
      },
      // The library's own array is kept (no copy), so wiping kemSecretKeyBytes on
      // acceptance zeroes the only copy this code created.
      kemSecretKeyBytes: kemPair.secretKey,
      consumed: false,
    };
  } catch (err) {
    wipeBytes(kemPair.secretKey);
    throw err;
  }
}

/** Verifies a signed one-time session prekey (`WLS_PQ_PREKEY/1`) offline. */
export async function verifyPqSignedPrekey(
  prekey: unknown,
  expectedOwnerBundle?: PqDevicePublicBundle,
): Promise<{ ok: true; ownerAddress: string; kemKeyId: string; prekeyId: string }> {
  if (!isPlainObject(prekey)) {
    throw new WlsPqEnvelopeError("Signed PQ prekey must be a JSON object.");
  }
  const { signature, ...rest } = prekey;
  const expectedKeys = [
    "createdAt",
    "kemKeyId",
    "kemPublicKey",
    "kemScheme",
    "ownerAddress",
    "ownerPublicKey",
    "prekeyId",
    "schema",
    "signingScheme",
  ].join(",");
  if (Object.keys(rest).sort().join(",") !== expectedKeys) {
    throw new WlsPqEnvelopeError("Signed PQ prekey has unexpected or missing fields.");
  }
  if (rest.schema !== WLS_PQ_PREKEY_SCHEMA) {
    throw new WlsPqEnvelopeError("Unsupported PQ prekey schema.");
  }
  if (rest.signingScheme !== WLS_PQ_SIGN_SCHEME || rest.kemScheme !== WLS_PQ_KEM_SCHEME) {
    throw new WlsPqEnvelopeError("Unsupported cryptographic scheme in PQ prekey.");
  }
  if (typeof rest.ownerAddress !== "string" || !DEVICE_ADDR_RE.test(rest.ownerAddress)) {
    throw new WlsPqEnvelopeError("Invalid ownerAddress in PQ prekey.");
  }
  if (typeof rest.ownerPublicKey !== "string" || !PUBKEY_HEX_RE.test(rest.ownerPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid ownerPublicKey in PQ prekey.");
  }
  if (typeof rest.kemPublicKey !== "string" || !KEM_PUBKEY_HEX_RE.test(rest.kemPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid kemPublicKey in PQ prekey.");
  }
  if (typeof rest.kemKeyId !== "string" || !HEX64_RE.test(rest.kemKeyId)) {
    throw new WlsPqEnvelopeError("Invalid kemKeyId in PQ prekey.");
  }
  if (typeof rest.prekeyId !== "string" || rest.prekeyId !== rest.kemKeyId) {
    throw new WlsPqEnvelopeError("Invalid prekeyId in PQ prekey.");
  }
  if (!isIsoUtc(rest.createdAt)) {
    throw new WlsPqEnvelopeError("Invalid createdAt timestamp in PQ prekey.");
  }
  if (typeof signature !== "string" || !SIG_HEX_RE.test(signature)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 signature encoding in PQ prekey.");
  }

  const [derivedAddress, derivedKemKeyId] = await Promise.all([
    deriveDeviceAddress(rest.ownerPublicKey),
    computeKemKeyId(rest.kemPublicKey),
  ]);
  if (rest.ownerAddress !== derivedAddress) {
    throw new WlsPqEnvelopeError("Prekey ownerAddress does not match ownerPublicKey.");
  }
  if (rest.kemKeyId !== derivedKemKeyId) {
    throw new WlsPqEnvelopeError("Prekey kemKeyId does not match kemPublicKey.");
  }
  if (expectedOwnerBundle) {
    if (
      rest.ownerAddress !== expectedOwnerBundle.address ||
      rest.ownerPublicKey !== expectedOwnerBundle.publicKey
    ) {
      throw new WlsPqEnvelopeError("Signed PQ prekey does not belong to the expected peer bundle.");
    }
  }

  const unsigned: UnsignedPqSignedPrekeyPublic = {
    schema: WLS_PQ_PREKEY_SCHEMA,
    prekeyId: rest.prekeyId,
    ownerAddress: derivedAddress,
    ownerPublicKey: rest.ownerPublicKey,
    signingScheme: WLS_PQ_SIGN_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    kemPublicKey: rest.kemPublicKey,
    kemKeyId: derivedKemKeyId,
    createdAt: rest.createdAt,
  };
  let sigValid = false;
  try {
    sigValid = ml_dsa65.verify(
      fromHex(signature, "signature"),
      pqPrekeySigningBytes(unsigned),
      fromHex(rest.ownerPublicKey, "ownerPublicKey"),
    );
  } catch {
    sigValid = false;
  }
  if (!sigValid) {
    throw new WlsPqEnvelopeError("PQ prekey ML-DSA-65 signature verification failed.");
  }

  return {
    ok: true,
    ownerAddress: derivedAddress,
    kemKeyId: derivedKemKeyId,
    prekeyId: derivedKemKeyId,
  };
}

// ============================================================================
// Dynamic Polarisation (H/V) Lane Key Derivation & Coordinate-Bound AES-256-GCM
// ============================================================================

async function deriveLaneKeys(
  frameKeyMaterial: Uint8Array,
  params: {
    sessionId: string;
    epoch: number;
    counter: number;
    wdm: number;
    oam: number;
    dir: WlsPropagationDir;
  },
): Promise<{ hKeyBytes: Uint8Array; vKeyBytes: Uint8Array }> {
  const salt = utf8.encode(
    portableCanonical([
      WLS_PQ_ENVELOPE_SCHEMA,
      params.sessionId,
      params.epoch,
      params.counter,
      params.wdm,
      params.oam,
      params.dir,
    ]),
  );
  const [hKeyBytes, vKeyBytes] = await Promise.all([
    hkdfSha256(frameKeyMaterial, salt, WLS_PQ_HKDF_H_LANE_INFO, 32),
    hkdfSha256(frameKeyMaterial, salt, WLS_PQ_HKDF_V_LANE_INFO, 32),
  ]);
  return { hKeyBytes, vKeyBytes };
}

function buildLaneAad(params: {
  lane: WlsPolarisation;
  mode: "oneshot" | "ratchet";
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  recipientKemKeyId: string;
  kemCiphertextHex: string | null;
  envelopeCoordinate: WlsCoordinate;
  laneCoordinate: WlsCoordinate;
  vLaneCommitment?: { ivHex: string; ciphertextHex: string };
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      WLS_PQ_AAD_DOMAIN,
      WLS_PQ_ENVELOPE_SCHEMA,
      params.lane,
      params.mode,
      params.sessionId,
      params.epoch,
      params.counter,
      params.fromAddress,
      params.toAddress,
      params.recipientKemKeyId,
      params.kemCiphertextHex,
      params.envelopeCoordinate,
      params.laneCoordinate,
      params.vLaneCommitment ?? null,
    ]),
  );
}

async function aesGcmEncrypt(
  keyBytes: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
  iv?: Uint8Array,
): Promise<{ ivHex: string; ciphertextHex: string }> {
  const nonce = iv ?? randomBytes(12);
  if (nonce.length !== 12) {
    throw new WlsPqEnvelopeError("AES-256-GCM IV must be exactly 12 bytes.");
  }
  const key = await crypto.subtle.importKey("raw", asBuf(keyBytes), { name: "AES-GCM" }, false, ["encrypt"]);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asBuf(nonce), additionalData: asBuf(aad), tagLength: 128 },
    key,
    asBuf(plaintext),
  );
  return {
    ivHex: toHex(nonce),
    ciphertextHex: toHex(new Uint8Array(cipherBuf)),
  };
}

async function aesGcmDecrypt(
  keyBytes: Uint8Array,
  ivHex: string,
  ciphertextHex: string,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (!IV_HEX_RE.test(ivHex)) {
    throw new WlsPqEnvelopeError("Invalid AES-256-GCM IV encoding.");
  }
  if (!EVEN_HEX_RE.test(ciphertextHex) || ciphertextHex.length < 32) {
    throw new WlsPqEnvelopeError("Invalid AES-256-GCM ciphertext encoding.");
  }
  const iv = fromHex(ivHex, "iv");
  const ciphertext = fromHex(ciphertextHex, "ciphertext");
  const key = await crypto.subtle.importKey("raw", asBuf(keyBytes), { name: "AES-GCM" }, false, ["decrypt"]);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(aad), tagLength: 128 },
      key,
      asBuf(ciphertext),
    );
    return new Uint8Array(plainBuf);
  } catch {
    throw new WlsPqEnvelopeError(
      "AES-256-GCM authentication failed: wrong recipient key, tampered ciphertext, or altered (wdm, oam, pol, dir) coordinates.",
    );
  }
}

export function pqEnvelopeSigningBytes(unsigned: UnsignedPqEnvelope): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_ENVELOPE_SIGN_DOMAIN, unsigned]));
}

export async function computePqEnvelopeId(unsigned: UnsignedPqEnvelope): Promise<string> {
  return portableDigest(portableCanonical([WLS_PQ_ENVELOPE_SIGN_DOMAIN, unsigned]));
}

export function pqReceiptSigningBytes(unsigned: UnsignedPqReturnReceipt): Uint8Array {
  return utf8.encode(portableCanonical([WLS_PQ_RECEIPT_SIGN_DOMAIN, unsigned]));
}

export async function computePqReceiptId(unsigned: UnsignedPqReturnReceipt): Promise<string> {
  return portableDigest(portableCanonical([WLS_PQ_RECEIPT_SIGN_DOMAIN, unsigned]));
}

function validateEncryptedLane(lane: unknown, expectedPol: WlsPolarisation): PqEncryptedLane {
  if (!isPlainObject(lane)) {
    throw new WlsPqEnvelopeError(`Encrypted ${expectedPol} lane must be an object.`);
  }
  if (Object.keys(lane).sort().join(",") !== "ciphertextHex,coord,ivHex") {
    throw new WlsPqEnvelopeError(`Encrypted ${expectedPol} lane has unexpected or missing fields.`);
  }
  const coord = validateWlsCoordinate(lane.coord);
  if (coord.pol !== expectedPol) {
    throw new WlsPqEnvelopeError(`Lane polarisation mismatch: expected "${expectedPol}", got "${coord.pol}".`);
  }
  if (typeof lane.ivHex !== "string" || !IV_HEX_RE.test(lane.ivHex)) {
    throw new WlsPqEnvelopeError(`Invalid IV in ${expectedPol} lane.`);
  }
  if (typeof lane.ciphertextHex !== "string" || !EVEN_HEX_RE.test(lane.ciphertextHex) || lane.ciphertextHex.length < 32) {
    throw new WlsPqEnvelopeError(`Invalid ciphertext in ${expectedPol} lane.`);
  }
  return {
    coord,
    ivHex: lane.ivHex,
    ciphertextHex: lane.ciphertextHex,
  };
}

function validateUnsignedPqEnvelope(u: unknown): UnsignedPqEnvelope {
  if (!isPlainObject(u)) {
    throw new WlsPqEnvelopeError("PQ envelope must be a JSON object.");
  }
  const expectedKeys = [
    "aeadScheme",
    "coordinate",
    "counter",
    "createdAt",
    "epoch",
    "fromAddress",
    "hLane",
    "kdfScheme",
    "kemCiphertextHex",
    "kemScheme",
    "mode",
    "recipientKemKeyId",
    "schema",
    "senderEphemeralKemPublicKey",
    "senderPublicKey",
    "sessionId",
    "signingScheme",
    "toAddress",
    "vLane",
  ].join(",");
  if (Object.keys(u).sort().join(",") !== expectedKeys) {
    throw new WlsPqEnvelopeError("PQ envelope has unexpected or missing fields.");
  }
  if (u.schema !== WLS_PQ_ENVELOPE_SCHEMA) {
    throw new WlsPqEnvelopeError("Unsupported PQ envelope schema.");
  }
  if (
    u.signingScheme !== WLS_PQ_SIGN_SCHEME ||
    u.kemScheme !== WLS_PQ_KEM_SCHEME ||
    u.aeadScheme !== WLS_PQ_AEAD_SCHEME ||
    u.kdfScheme !== WLS_PQ_KDF_SCHEME
  ) {
    throw new WlsPqEnvelopeError("Unsupported cryptographic scheme in PQ envelope.");
  }
  if (u.mode !== "oneshot" && u.mode !== "ratchet") {
    throw new WlsPqEnvelopeError('PQ envelope mode must be "oneshot" or "ratchet".');
  }
  if (typeof u.sessionId !== "string" || !SESSION_ID_RE.test(u.sessionId)) {
    throw new WlsPqEnvelopeError("Invalid sessionId in PQ envelope.");
  }
  if (typeof u.epoch !== "number" || !Number.isSafeInteger(u.epoch) || u.epoch < 0) {
    throw new WlsPqEnvelopeError("epoch must be a non-negative safe integer.");
  }
  if (typeof u.counter !== "number" || !Number.isSafeInteger(u.counter) || u.counter < 0) {
    throw new WlsPqEnvelopeError("counter must be a non-negative safe integer.");
  }
  if (typeof u.fromAddress !== "string" || !DEVICE_ADDR_RE.test(u.fromAddress)) {
    throw new WlsPqEnvelopeError("Invalid sender wls1 address.");
  }
  if (typeof u.toAddress !== "string" || !DEVICE_ADDR_RE.test(u.toAddress)) {
    throw new WlsPqEnvelopeError("Invalid recipient wls1 address.");
  }
  if (typeof u.senderPublicKey !== "string" || !PUBKEY_HEX_RE.test(u.senderPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid sender ML-DSA-65 public key.");
  }
  if (
    u.senderEphemeralKemPublicKey !== null &&
    (typeof u.senderEphemeralKemPublicKey !== "string" || !KEM_PUBKEY_HEX_RE.test(u.senderEphemeralKemPublicKey))
  ) {
    throw new WlsPqEnvelopeError("Invalid senderEphemeralKemPublicKey encoding.");
  }
  if (typeof u.recipientKemKeyId !== "string" || !HEX64_RE.test(u.recipientKemKeyId)) {
    throw new WlsPqEnvelopeError("Invalid recipientKemKeyId.");
  }
  if (u.kemCiphertextHex !== null && (typeof u.kemCiphertextHex !== "string" || !KEM_CT_HEX_RE.test(u.kemCiphertextHex))) {
    throw new WlsPqEnvelopeError("Invalid ML-KEM-768 ciphertext encoding.");
  }
  if (u.mode === "oneshot" && u.kemCiphertextHex === null) {
    throw new WlsPqEnvelopeError("Oneshot PQ envelope must include kemCiphertextHex.");
  }
  if (!isIsoUtc(u.createdAt)) {
    throw new WlsPqEnvelopeError("Invalid createdAt timestamp.");
  }
  const coordinate = validateWlsCoordinate(u.coordinate);
  const vLane = validateEncryptedLane(u.vLane, "V");
  const hLane = validateEncryptedLane(u.hLane, "H");
  if (
    vLane.coord.wdm !== coordinate.wdm ||
    vLane.coord.oam !== coordinate.oam ||
    vLane.coord.dir !== coordinate.dir ||
    hLane.coord.wdm !== coordinate.wdm ||
    hLane.coord.oam !== coordinate.oam ||
    hLane.coord.dir !== coordinate.dir
  ) {
    throw new WlsPqEnvelopeError("Lane coordinates (wdm, oam, dir) do not match the envelope coordinate.");
  }

  return {
    schema: WLS_PQ_ENVELOPE_SCHEMA,
    signingScheme: WLS_PQ_SIGN_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    aeadScheme: WLS_PQ_AEAD_SCHEME,
    kdfScheme: WLS_PQ_KDF_SCHEME,
    mode: u.mode,
    sessionId: u.sessionId,
    epoch: u.epoch,
    counter: u.counter,
    fromAddress: u.fromAddress,
    toAddress: u.toAddress,
    senderPublicKey: u.senderPublicKey,
    senderEphemeralKemPublicKey: u.senderEphemeralKemPublicKey,
    recipientKemKeyId: u.recipientKemKeyId,
    kemCiphertextHex: u.kemCiphertextHex,
    coordinate,
    vLane,
    hLane,
    createdAt: u.createdAt,
  };
}

/**
 * Verifies the outer ML-DSA-65 signature, schema, coordinates, and sender address binding
 * of a `WLS_PQ_ENVELOPE/1` completely offline without decrypting the payload.
 * Suitable for community relays and `wls-verify.live`.
 */
export async function verifyPqEnvelopeOuter(envelope: unknown): Promise<VerifiedPqEnvelopeOuter> {
  if (!isPlainObject(envelope)) {
    throw new WlsPqEnvelopeError("Signed PQ envelope must be a JSON object.");
  }
  const { envelopeId, signature, ...rest } = envelope;
  const unsigned = validateUnsignedPqEnvelope(rest);

  if (typeof envelopeId !== "string" || !HEX64_RE.test(envelopeId)) {
    throw new WlsPqEnvelopeError("Invalid envelopeId.");
  }
  if (typeof signature !== "string" || !SIG_HEX_RE.test(signature)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 signature encoding.");
  }

  const [derivedFrom, expectedEnvelopeId, signerKeyId] = await Promise.all([
    deriveDeviceAddress(unsigned.senderPublicKey),
    computePqEnvelopeId(unsigned),
    computeDeviceKeyId(unsigned.senderPublicKey),
  ]);
  if (derivedFrom !== unsigned.fromAddress) {
    throw new WlsPqEnvelopeError("fromAddress does not match senderPublicKey.");
  }
  if (expectedEnvelopeId !== envelopeId) {
    throw new WlsPqEnvelopeError("envelopeId does not match the canonical envelope body.");
  }

  let validSig = false;
  try {
    validSig = await verifyMlDsa65(
      fromHex(signature, "signature"),
      pqEnvelopeSigningBytes(unsigned),
      fromHex(unsigned.senderPublicKey, "senderPublicKey"),
    );
  } catch {
    validSig = false;
  }
  if (!validSig) {
    throw new WlsPqEnvelopeError("ML-DSA-65 envelope signature verification failed.");
  }

  return {
    ok: true,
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

async function sealEnvelopeWithFrameKey(params: {
  mode: "oneshot" | "ratchet";
  frameKeyMaterial: Uint8Array;
  sessionId: string;
  epoch: number;
  counter: number;
  prevChainLength: number;
  sender: PqSigningIdentity;
  recipientAddress: string;
  recipientKemKeyId: string;
  kemCiphertextHex: string | null;
  senderEphemeralKemPublicKey: string | null;
  coordinate: WlsCoordinate;
  plaintext: string | Uint8Array;
  contentType: string;
  memoTag: string | null;
  createdAt: string;
  vIv?: Uint8Array;
  hIv?: Uint8Array;
}): Promise<SignedPqEnvelope> {
  const plaintextBytes = typeof params.plaintext === "string" ? utf8.encode(params.plaintext) : params.plaintext;
  if (plaintextBytes.length > MAX_PQ_ENVELOPE_PLAINTEXT_BYTES) {
    throw new WlsPqEnvelopeError(`Payload exceeds maximum size of ${MAX_PQ_ENVELOPE_PLAINTEXT_BYTES} bytes.`);
  }
  const coordinate = validateWlsCoordinate(params.coordinate);
  const vCoord: WlsCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };

  const payloadSha256 = await sha256Hex(plaintextBytes);
  const vMeta: PqVerticalLaneMetadata = {
    sessionId: params.sessionId,
    epoch: params.epoch,
    counter: params.counter,
    prevChainLength: params.prevChainLength,
    payloadSha256,
    contentType: params.contentType,
    createdAt: params.createdAt,
    memoTag: params.memoTag,
  };
  const vPlainBytes = utf8.encode(portableCanonical(vMeta));

  const { hKeyBytes, vKeyBytes } = await deriveLaneKeys(params.frameKeyMaterial, {
    sessionId: params.sessionId,
    epoch: params.epoch,
    counter: params.counter,
    wdm: coordinate.wdm,
    oam: coordinate.oam,
    dir: coordinate.dir,
  });

  try {
    const vAad = buildLaneAad({
      lane: "V",
      mode: params.mode,
      sessionId: params.sessionId,
      epoch: params.epoch,
      counter: params.counter,
      fromAddress: params.sender.address,
      toAddress: params.recipientAddress,
      recipientKemKeyId: params.recipientKemKeyId,
      kemCiphertextHex: params.kemCiphertextHex,
      envelopeCoordinate: coordinate,
      laneCoordinate: vCoord,
    });
    const vEnc = await aesGcmEncrypt(vKeyBytes, vPlainBytes, vAad, params.vIv);

    const hAad = buildLaneAad({
      lane: "H",
      mode: params.mode,
      sessionId: params.sessionId,
      epoch: params.epoch,
      counter: params.counter,
      fromAddress: params.sender.address,
      toAddress: params.recipientAddress,
      recipientKemKeyId: params.recipientKemKeyId,
      kemCiphertextHex: params.kemCiphertextHex,
      envelopeCoordinate: coordinate,
      laneCoordinate: hCoord,
      vLaneCommitment: vEnc,
    });
    const hEnc = await aesGcmEncrypt(hKeyBytes, plaintextBytes, hAad, params.hIv);

    const unsigned: UnsignedPqEnvelope = {
      schema: WLS_PQ_ENVELOPE_SCHEMA,
      signingScheme: WLS_PQ_SIGN_SCHEME,
      kemScheme: WLS_PQ_KEM_SCHEME,
      aeadScheme: WLS_PQ_AEAD_SCHEME,
      kdfScheme: WLS_PQ_KDF_SCHEME,
      mode: params.mode,
      sessionId: params.sessionId,
      epoch: params.epoch,
      counter: params.counter,
      fromAddress: params.sender.address,
      toAddress: params.recipientAddress,
      senderPublicKey: params.sender.publicKey,
      senderEphemeralKemPublicKey: params.senderEphemeralKemPublicKey,
      recipientKemKeyId: params.recipientKemKeyId,
      kemCiphertextHex: params.kemCiphertextHex,
      coordinate,
      vLane: { coord: vCoord, ivHex: vEnc.ivHex, ciphertextHex: vEnc.ciphertextHex },
      hLane: { coord: hCoord, ivHex: hEnc.ivHex, ciphertextHex: hEnc.ciphertextHex },
      createdAt: params.createdAt,
    };

    const envelopeId = await computePqEnvelopeId(unsigned);
    const sigBytes = await signMlDsa65(pqEnvelopeSigningBytes(unsigned), fromHex(params.sender.publicKey, "publicKey"),
      () => fromHex(params.sender.secretKey, "secretKey"));

    return {
      ...unsigned,
      envelopeId,
      signature: toHex(sigBytes),
    };
  } finally {
    wipeBytes(hKeyBytes);
    wipeBytes(vKeyBytes);
  }
}

/**
 * Low-level lane decryption using an already-derived 32-byte frame key.
 * Verifies AES-256-GCM authentication tags on both `V` and `H` lanes with full
 * `(wdm, oam, pol, dir)` coordinate AAD binding and `payloadSha256` integrity.
 */
export async function decryptPqEnvelopeLanes(
  envelope: SignedPqEnvelope,
  frameKeyMaterial: Uint8Array,
): Promise<{ plaintextBytes: Uint8Array; plaintext: string; metadata: PqVerticalLaneMetadata }> {
  const { hKeyBytes, vKeyBytes } = await deriveLaneKeys(frameKeyMaterial, {
    sessionId: envelope.sessionId,
    epoch: envelope.epoch,
    counter: envelope.counter,
    wdm: envelope.coordinate.wdm,
    oam: envelope.coordinate.oam,
    dir: envelope.coordinate.dir,
  });

  try {
    const vAad = buildLaneAad({
      lane: "V",
      mode: envelope.mode,
      sessionId: envelope.sessionId,
      epoch: envelope.epoch,
      counter: envelope.counter,
      fromAddress: envelope.fromAddress,
      toAddress: envelope.toAddress,
      recipientKemKeyId: envelope.recipientKemKeyId,
      kemCiphertextHex: envelope.kemCiphertextHex,
      envelopeCoordinate: envelope.coordinate,
      laneCoordinate: envelope.vLane.coord,
    });
    const vPlainBytes = await aesGcmDecrypt(vKeyBytes, envelope.vLane.ivHex, envelope.vLane.ciphertextHex, vAad);
    let metadata: PqVerticalLaneMetadata;
    try {
      metadata = JSON.parse(utf8Dec.decode(vPlainBytes)) as PqVerticalLaneMetadata;
    } catch {
      throw new WlsPqEnvelopeError("Decrypted V-lane metadata is not valid JSON.");
    }
    if (
      !isPlainObject(metadata) ||
      metadata.sessionId !== envelope.sessionId ||
      metadata.epoch !== envelope.epoch ||
      metadata.counter !== envelope.counter ||
      typeof metadata.payloadSha256 !== "string" ||
      !HEX64_RE.test(metadata.payloadSha256)
    ) {
      throw new WlsPqEnvelopeError("Decrypted V-lane metadata does not match envelope header.");
    }

    const hAad = buildLaneAad({
      lane: "H",
      mode: envelope.mode,
      sessionId: envelope.sessionId,
      epoch: envelope.epoch,
      counter: envelope.counter,
      fromAddress: envelope.fromAddress,
      toAddress: envelope.toAddress,
      recipientKemKeyId: envelope.recipientKemKeyId,
      kemCiphertextHex: envelope.kemCiphertextHex,
      envelopeCoordinate: envelope.coordinate,
      laneCoordinate: envelope.hLane.coord,
      vLaneCommitment: { ivHex: envelope.vLane.ivHex, ciphertextHex: envelope.vLane.ciphertextHex },
    });
    const plaintextBytes = await aesGcmDecrypt(hKeyBytes, envelope.hLane.ivHex, envelope.hLane.ciphertextHex, hAad);
    const actualSha = await sha256Hex(plaintextBytes);
    if (actualSha !== metadata.payloadSha256) {
      throw new WlsPqEnvelopeError("H-lane plaintext digest does not match V-lane integrity metadata.");
    }

    return {
      plaintextBytes,
      plaintext: utf8Dec.decode(plaintextBytes),
      metadata,
    };
  } finally {
    wipeBytes(hKeyBytes);
    wipeBytes(vKeyBytes);
  }
}

// ============================================================================
// One-Shot Offline Seal / Open (`WLS_PQ_ENVELOPE/1`)
// ============================================================================

/**
 * Seals a payload offline for a recipient using ML-KEM-768 + AES-256-GCM + ML-DSA-65
 * with `H`/`V` polarisation lane separation and `(wdm, oam, pol, dir)` AAD binding.
 */
export async function sealPqEnvelope(
  params: {
    plaintext: string | Uint8Array;
    recipient: PqDevicePublicBundle;
    coordinate?: Partial<WlsCoordinate>;
    contentType?: string;
    memoTag?: string | null;
    sessionId?: string;
    createdAt?: string;
    kemSeed?: Uint8Array;
  },
  sender: PqDeviceIdentity,
): Promise<SignedPqEnvelope> {
  await verifyPqPublicBundle(params.recipient);
  if (!SECRET_KEY_HEX_RE.test(sender.secretKey) || !PUBKEY_HEX_RE.test(sender.publicKey)) {
    throw new WlsPqEnvelopeError("Invalid sender ML-DSA-65 identity.");
  }
  const derivedSender = await deriveDeviceAddress(sender.publicKey);
  if (derivedSender !== sender.address) {
    throw new WlsPqEnvelopeError("Sender address does not match its ML-DSA-65 public key.");
  }

  const coordinate = validateWlsCoordinate({
    wdm: params.coordinate?.wdm ?? 52,
    oam: params.coordinate?.oam ?? 3,
    pol: params.coordinate?.pol ?? "H",
    dir: params.coordinate?.dir ?? "+k",
  });
  const sessionId = params.sessionId ?? toHex(randomBytes(16));
  if (!SESSION_ID_RE.test(sessionId)) {
    throw new WlsPqEnvelopeError("sessionId must be 32-64 lowercase hex characters.");
  }
  const createdAt = params.createdAt ?? new Date().toISOString();
  if (!isIsoUtc(createdAt)) {
    throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  }

  const recipientKemPk = fromHex(params.recipient.kemPublicKey, "recipient.kemPublicKey");
  const encap = params.kemSeed
    ? ml_kem768.encapsulate(recipientKemPk, params.kemSeed)
    : ml_kem768.encapsulate(recipientKemPk);

  try {
    return await sealEnvelopeWithFrameKey({
      mode: "oneshot",
      frameKeyMaterial: encap.sharedSecret,
      sessionId,
      epoch: 0,
      counter: 0,
      prevChainLength: 0,
      sender,
      recipientAddress: params.recipient.address,
      recipientKemKeyId: params.recipient.kemKeyId,
      kemCiphertextHex: toHex(encap.cipherText),
      senderEphemeralKemPublicKey: null,
      coordinate,
      plaintext: params.plaintext,
      contentType: params.contentType ?? "application/json",
      memoTag: params.memoTag ?? null,
      createdAt,
    });
  } finally {
    wipeBytes(encap.sharedSecret);
  }
}

/**
 * Opens a one-shot `WLS_PQ_ENVELOPE/1` completely offline:
 * verifies the sender's ML-DSA-65 signature, decapsulates the ML-KEM-768 shared secret,
 * and authenticates + decrypts both the `V` metadata lane and `H` payload lane.
 */
export async function openPqEnvelope(
  envelope: unknown,
  recipient: PqDeviceIdentity,
): Promise<OpenedPqEnvelope> {
  const outer = await verifyPqEnvelopeOuter(envelope);
  const signed = envelope as SignedPqEnvelope;

  if (signed.mode !== "oneshot") {
    throw new WlsPqEnvelopeError('Ratchet envelopes must be opened via openForwardPacket() or acceptPqRatchetSession().');
  }
  if (!KEM_SECRET_HEX_RE.test(recipient.kemSecretKey)) {
    throw new WlsPqEnvelopeError("Invalid recipient ML-KEM-768 secret key.");
  }
  if (signed.toAddress !== recipient.address || signed.recipientKemKeyId !== recipient.kemKeyId) {
    throw new WlsPqEnvelopeError("Envelope is addressed to a different recipient.");
  }
  if (!signed.kemCiphertextHex) {
    throw new WlsPqEnvelopeError("Missing ML-KEM-768 ciphertext.");
  }

  const sharedSecret = ml_kem768.decapsulate(
    fromHex(signed.kemCiphertextHex, "kemCiphertextHex"),
    fromHex(recipient.kemSecretKey, "recipient.kemSecretKey"),
  );
  try {
    const decrypted = await decryptPqEnvelopeLanes(signed, sharedSecret);
    return {
      ok: true,
      envelopeId: outer.envelopeId,
      mode: outer.mode,
      sessionId: outer.sessionId,
      epoch: outer.epoch,
      counter: outer.counter,
      fromAddress: outer.fromAddress,
      toAddress: outer.toAddress,
      signerKeyId: outer.signerKeyId,
      recipientKemKeyId: outer.recipientKemKeyId,
      coordinate: outer.coordinate,
      plaintext: decrypted.plaintext,
      plaintextBytes: decrypted.plaintextBytes,
      contentType: decrypted.metadata.contentType,
      metadata: decrypted.metadata,
      createdAt: outer.createdAt,
      verifiedOffline: true,
    };
  } finally {
    wipeBytes(sharedSecret);
  }
}

// ============================================================================
// Dynamic Propagation (+k / -k) One-Way Ratchet & Signed Return Receipts
// ============================================================================

const sessionLocks = new WeakMap<WlsPqRatchetSession, Promise<void>>();

/**
 * Serializes asynchronous state transitions on a ratchet session so overlapping
 * sends, receives, or receipt rotations never reuse a counter or race replay checks.
 */
async function withSessionLock<T>(
  session: WlsPqRatchetSession,
  fn: () => Promise<T>,
): Promise<T> {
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
    if (sessionLocks.get(session) === tail) {
      sessionLocks.delete(session);
    }
  }
}

/**
 * Derives `rootKey` and the epoch-0 `chainKey` as independent sibling HKDF outputs
 * directly from the erasable ML-KEM-768 `sharedSecret`. Because `chainKey` is NOT
 * derived from `rootKey`, compromising the retained `rootKey` later in epoch 0 cannot
 * reconstruct the initial chain or recover consumed message keys.
 */
async function deriveInitialSessionKeys(
  sharedSecret: Uint8Array,
  sessionId: string,
): Promise<{ rootKey: Uint8Array; chainKey: Uint8Array }> {
  const salt = utf8.encode(sessionId);
  const [rootKey, chainKey] = await Promise.all([
    hkdfSha256(sharedSecret, salt, `${WLS_PQ_HKDF_ROOT_INFO}:0`, 32),
    hkdfSha256(sharedSecret, salt, `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:0`, 32),
  ]);
  return { rootKey, chainKey };
}

async function advanceChainKey(
  chainKey: Uint8Array,
  sessionId: string,
  epoch: number,
  counter: number,
): Promise<{ messageKey: Uint8Array; nextChainKey: Uint8Array }> {
  const salt = utf8.encode(sessionId);
  const [messageKey, nextChainKey] = await Promise.all([
    hkdfSha256(chainKey, salt, `${WLS_PQ_HKDF_MSG_KEY_INFO}:${epoch}:${counter}`, 32),
    hkdfSha256(chainKey, salt, `${WLS_PQ_HKDF_CHAIN_STEP_INFO}:${epoch}:${counter}`, 32),
  ]);
  return { messageKey, nextChainKey };
}

/**
 * Derives the next epoch's `newRootKey` and `newChainKey` as independent sibling HKDF
 * outputs from `concat(oldRootKey, rotationSharedSecret)`, then immediately wipes `ikm`.
 * Retaining `newRootKey` for future rotations therefore cannot reconstruct `newChainKey`.
 */
async function rotateEpochKeys(
  oldRootKey: Uint8Array,
  rotationSharedSecret: Uint8Array,
  sessionId: string,
  nextEpoch: number,
): Promise<{ newRootKey: Uint8Array; newChainKey: Uint8Array }> {
  const ikm = concatBytes(oldRootKey, rotationSharedSecret);
  const salt = utf8.encode(sessionId);
  try {
    const [newRootKey, newChainKey] = await Promise.all([
      hkdfSha256(ikm, salt, `${WLS_PQ_HKDF_ROTATE_INFO}:${nextEpoch}`, 32),
      hkdfSha256(ikm, salt, `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:${nextEpoch}`, 32),
    ]);
    return { newRootKey, newChainKey };
  } finally {
    wipeBytes(ikm);
  }
}

/**
 * Transcript confirmation for a −k receipt (spec §7.6):
 *
 *   transcriptDigest = hex(SHA-256(UTF8(canonical(["WLS_PQ_TRANSCRIPT/1", envelopeIds]))))
 *   info = canonical(["NEXUS-WLS-PQ-TRANSCRIPT-CONFIRM-V1", sessionId, ackedEpoch, coordinate,
 *                     fromAddress, toAddress, envelopeIds.length, transcriptDigest])
 *   transcriptConfirmation = hex(HKDF(epochRootKey, UTF8(sessionId), info, 32))
 *
 * `epochRootKey` is the root key of `ackedEpoch`, which both ends hold and neither
 * discloses. The output is an HKDF (PRF) value, never a plain hash of a key.
 */
export async function computePqTranscriptConfirmation(params: {
  epochRootKey: Uint8Array;
  sessionId: string;
  ackedEpoch: number;
  coordinate: WlsCoordinate;
  fromAddress: string;
  toAddress: string;
  envelopeIds: readonly string[];
}): Promise<string> {
  if (params.epochRootKey.length !== 32 || params.epochRootKey.every((b) => b === 0)) {
    throw new WlsPqEnvelopeError("Transcript confirmation needs the epoch's live 32-byte root key.");
  }
  if (params.envelopeIds.length === 0) {
    throw new WlsPqEnvelopeError("Transcript confirmation needs at least one accepted envelope.");
  }
  for (const id of params.envelopeIds) {
    if (typeof id !== "string" || !HEX64_RE.test(id)) {
      throw new WlsPqEnvelopeError("Transcript entries must be 64-character envelope IDs.");
    }
  }
  const coordinate = validateWlsCoordinate(params.coordinate);
  const transcriptDigest = await sha256Hex(
    utf8.encode(portableCanonical([WLS_PQ_TRANSCRIPT_DOMAIN, [...params.envelopeIds]])),
  );
  const info = portableCanonical([
    WLS_PQ_HKDF_TRANSCRIPT_INFO,
    params.sessionId,
    params.ackedEpoch,
    coordinate,
    params.fromAddress,
    params.toAddress,
    params.envelopeIds.length,
    transcriptDigest,
  ]);
  const out = await hkdfSha256(params.epochRootKey, utf8.encode(params.sessionId), info, 32);
  const value = toHex(out);
  // Best-effort erasure: only the hex copy (which is published in the receipt) is kept.
  out.fill(0);
  return value;
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function extractSigningIdentity(identity: PqDeviceIdentity): PqSigningIdentity {
  return {
    address: identity.address,
    signerKeyId: identity.signerKeyId,
    publicKey: identity.publicKey,
    secretKey: identity.secretKey,
  };
}

/**
 * Creates a `+k` ratchet initiator session offline by encapsulating an initial
 * ML-KEM-768 shared secret to the peer's signed single-use prekey (`WLS_PQ_PREKEY/1`),
 * generating a fresh ephemeral local ML-KEM-768 keypair for return `-k` rotation,
 * and deriving the epoch-0 root and forward chain keys.
 * Long-lived `localIdentity.kemSecretKey` is never retained in the session.
 */
export async function createPqRatchetInitiator(
  localIdentity: PqDeviceIdentity,
  peerBundle: PqDevicePublicBundle,
  peerSignedPrekey: PqSignedPrekeyPublic,
  options?: {
    sessionId?: string;
    baseWdm?: number;
    baseOam?: number;
    kemSeed?: Uint8Array;
    ephemeralKemSeed?: Uint8Array;
  },
): Promise<WlsPqRatchetSession> {
  await verifyPqPublicBundle(peerBundle);
  await verifyPqSignedPrekey(peerSignedPrekey, peerBundle);
  const sessionId = options?.sessionId ?? toHex(randomBytes(16));
  if (!SESSION_ID_RE.test(sessionId)) {
    throw new WlsPqEnvelopeError("sessionId must be 32-64 lowercase hex characters.");
  }
  const baseWdm = options?.baseWdm ?? 52;
  const baseOam = options?.baseOam ?? 3;
  validateWlsCoordinate({ wdm: baseWdm, oam: baseOam, pol: "H", dir: "+k" });

  const peerPrekeyPk = fromHex(peerSignedPrekey.kemPublicKey, "peerSignedPrekey.kemPublicKey");
  const encap = options?.kemSeed
    ? ml_kem768.encapsulate(peerPrekeyPk, options.kemSeed)
    : ml_kem768.encapsulate(peerPrekeyPk);

  let initEphKem: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
  try {
    const ephSeed = options?.ephemeralKemSeed ?? randomBytes(ML_KEM768_SEED_BYTES);
    try {
      initEphKem = ml_kem768.keygen(ephSeed);
    } finally {
      // Best-effort erasure (§9): a seed produced here is zeroed once the library has
      // copied it into the secret key; a caller-supplied seed is left untouched.
      if (ephSeed !== options?.ephemeralKemSeed) wipeBytes(ephSeed);
    }
    const localKemPublicKey = toHex(initEphKem.publicKey);
    const localKemKeyId = await computeKemKeyId(localKemPublicKey);
    const { rootKey, chainKey } = await deriveInitialSessionKeys(encap.sharedSecret, sessionId);
    return {
      role: "initiator",
      sessionId,
      localSigner: extractSigningIdentity(localIdentity),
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
      pendingInitialKemCiphertextHex: toHex(encap.cipherText),
      pendingSenderEphemeralKemPublicKey: localKemPublicKey,
      localKemPublicKey,
      // The library's own array is kept (no copy), so the rotation wipe zeroes it.
      localKemSecretKeyBytes: initEphKem.secretKey,
      localKemKeyId,
      peerKemPublicKey: peerSignedPrekey.kemPublicKey,
      peerKemKeyId: peerSignedPrekey.kemKeyId,
      erasedKeyCount: 1, // initial sharedSecret wiped
      sendTranscript: [],
      recvTranscript: [],
      transcriptConfirmedSeen: false,
    };
  } catch (err) {
    wipeBytes(initEphKem?.secretKey);
    throw err;
  } finally {
    wipeBytes(encap.sharedSecret);
  }
}

/**
 * Seals an outbound `+k` ratchet packet, advancing the one-way chain key and
 * erasing the consumed chain key and per-message key for forward secrecy.
 */
export async function sealForwardPacket(
  session: WlsPqRatchetSession,
  plaintext: string | Uint8Array,
  options?: {
    wdm?: number;
    oam?: number;
    contentType?: string;
    memoTag?: string | null;
    createdAt?: string;
  },
): Promise<SignedPqEnvelope> {
  return withSessionLock(session, async () => {
    if (!session.sendChainKey) {
      throw new WlsPqEnvelopeError("Ratchet session has no active outbound +k send chain key.");
    }
    const counter = session.sendCounter;
    const epoch = session.epoch;
    const coordinate = validateWlsCoordinate({
      wdm: options?.wdm ?? session.baseWdm,
      oam: options?.oam ?? session.baseOam,
      pol: "H",
      dir: "+k",
    });
    const createdAt = options?.createdAt ?? new Date().toISOString();
    if (!isIsoUtc(createdAt)) {
      throw new WlsPqEnvelopeError("createdAt must be a canonical ISO-8601 UTC timestamp.");
    }

    const oldChainKey = session.sendChainKey;
    const { messageKey, nextChainKey } = await advanceChainKey(oldChainKey, session.sessionId, epoch, counter);
    const kemCiphertextHex = epoch === 0 && counter === 0 ? session.pendingInitialKemCiphertextHex : null;
    const senderEphemeralKemPublicKey = counter === 0 ? session.pendingSenderEphemeralKemPublicKey : null;

    let committed = false;
    try {
      const envelope = await sealEnvelopeWithFrameKey({
        mode: "ratchet",
        frameKeyMaterial: messageKey,
        sessionId: session.sessionId,
        epoch,
        counter,
        prevChainLength: session.prevChainLength,
        sender: session.localSigner,
        recipientAddress: session.peerBundle.address,
        recipientKemKeyId: session.peerKemKeyId,
        kemCiphertextHex,
        senderEphemeralKemPublicKey,
        coordinate,
        plaintext,
        contentType: options?.contentType ?? "application/json",
        memoTag: options?.memoTag ?? null,
        createdAt,
      });

      // Commit forward ratchet advancement and erase consumed keys for forward secrecy
      wipeBytes(oldChainKey);
      session.sendChainKey = nextChainKey;
      session.sendCounter = counter + 1;
      if (!session.sendTranscript || counter === 0) session.sendTranscript = [];
      session.sendTranscript[counter] = envelope.envelopeId;
      if (epoch === 0 && counter === 0) {
        session.pendingInitialKemCiphertextHex = null;
      }
      if (counter === 0) {
        session.pendingSenderEphemeralKemPublicKey = null;
      }
      session.erasedKeyCount += 2; // oldChainKey + messageKey
      committed = true;
      return envelope;
    } finally {
      wipeBytes(messageKey);
      // A failed seal leaves the session on oldChainKey; the unused next chain key
      // is zeroed so it does not linger (best-effort, §9).
      if (!committed) wipeBytes(nextChainKey);
    }
  });
}

/**
 * Accepts the first `+k` ratchet packet on the responder device using a single-use
 * erasable session prekey (`PqSessionPrekey`), bootstraps the session, opens the packet,
 * and immediately zeroes `localPrekey.kemSecretKeyBytes` in place so a later full
 * device + session compromise cannot replay bootstrap or recover epoch-0 messages.
 */
export async function acceptPqRatchetSession(
  localIdentity: PqDeviceIdentity,
  localPrekey: PqSessionPrekey,
  peerBundle: PqDevicePublicBundle,
  firstEnvelope: unknown,
): Promise<{ session: WlsPqRatchetSession; opened: OpenedPqEnvelope }> {
  await verifyPqPublicBundle(peerBundle);
  if (localPrekey.consumed) {
    throw new WlsPqEnvelopeError("Session prekey has already been consumed and erased.");
  }
  await verifyPqSignedPrekey(localPrekey.publicPrekey, localIdentity);
  const outer = await verifyPqEnvelopeOuter(firstEnvelope);
  const signed = firstEnvelope as SignedPqEnvelope;

  if (signed.mode !== "ratchet") {
    throw new WlsPqEnvelopeError("Expected a ratchet-mode PQ envelope.");
  }
  if (signed.coordinate.dir !== "+k") {
    throw new WlsPqEnvelopeError('Forward ratchet packets must use propagation direction "+k".');
  }
  if (signed.epoch !== 0 || signed.counter !== 0) {
    throw new WlsPqEnvelopeError("Initial ratchet packet must have epoch 0 and counter 0.");
  }
  if (!signed.kemCiphertextHex) {
    throw new WlsPqEnvelopeError("Initial ratchet packet must carry kemCiphertextHex.");
  }
  if (!signed.senderEphemeralKemPublicKey) {
    throw new WlsPqEnvelopeError("Initial ratchet packet must advertise senderEphemeralKemPublicKey.");
  }
  if (signed.fromAddress !== peerBundle.address || signed.senderPublicKey !== peerBundle.publicKey) {
    throw new WlsPqEnvelopeError("Initial ratchet packet sender does not match expected peer bundle.");
  }
  if (
    signed.toAddress !== localIdentity.address ||
    signed.recipientKemKeyId !== localPrekey.publicPrekey.kemKeyId
  ) {
    throw new WlsPqEnvelopeError("Initial ratchet packet is addressed to a different recipient or prekey.");
  }

  const sharedSecret = ml_kem768.decapsulate(
    fromHex(signed.kemCiphertextHex, "kemCiphertextHex"),
    localPrekey.kemSecretKeyBytes,
  );
  let rootKey: Uint8Array;
  let initialChainKey: Uint8Array;
  try {
    const derived = await deriveInitialSessionKeys(sharedSecret, signed.sessionId);
    rootKey = derived.rootKey;
    initialChainKey = derived.chainKey;
  } finally {
    wipeBytes(sharedSecret);
  }

  const { messageKey, nextChainKey } = await advanceChainKey(initialChainKey, signed.sessionId, 0, 0);
  try {
    const decrypted = await decryptPqEnvelopeLanes(signed, messageKey);

    // Decryption & authentication succeeded: erase the one-time prekey secret in place!
    wipeBytes(localPrekey.kemSecretKeyBytes);
    localPrekey.consumed = true;
    wipeBytes(initialChainKey);

    const peerEphKemKeyId = await computeKemKeyId(signed.senderEphemeralKemPublicKey);
    const session: WlsPqRatchetSession = {
      role: "responder",
      sessionId: signed.sessionId,
      localSigner: extractSigningIdentity(localIdentity),
      peerBundle,
      baseWdm: signed.coordinate.wdm,
      baseOam: signed.coordinate.oam,
      epoch: 0,
      sendCounter: 0,
      recvCounter: 1,
      prevChainLength: 0,
      rootKey,
      sendChainKey: null,
      recvChainKey: nextChainKey,
      pendingInitialKemCiphertextHex: null,
      pendingSenderEphemeralKemPublicKey: null,
      localKemPublicKey: localPrekey.publicPrekey.kemPublicKey,
      localKemSecretKeyBytes: new Uint8Array(0), // prekey secret already erased; fresh KEM generated on -k rotation
      localKemKeyId: localPrekey.publicPrekey.kemKeyId,
      peerKemPublicKey: signed.senderEphemeralKemPublicKey,
      peerKemKeyId: peerEphKemKeyId,
      erasedKeyCount: 4, // prekeySecret + sharedSecret + initialChainKey + messageKey
      sendTranscript: [],
      recvTranscript: [outer.envelopeId],
      transcriptConfirmedSeen: false,
    };
    const opened: OpenedPqEnvelope = {
      ok: true,
      envelopeId: outer.envelopeId,
      mode: outer.mode,
      sessionId: outer.sessionId,
      epoch: outer.epoch,
      counter: outer.counter,
      fromAddress: outer.fromAddress,
      toAddress: outer.toAddress,
      signerKeyId: outer.signerKeyId,
      recipientKemKeyId: outer.recipientKemKeyId,
      coordinate: outer.coordinate,
      plaintext: decrypted.plaintext,
      plaintextBytes: decrypted.plaintextBytes,
      contentType: decrypted.metadata.contentType,
      metadata: decrypted.metadata,
      createdAt: outer.createdAt,
      verifiedOffline: true,
    };
    return { session, opened };
  } catch (err) {
    wipeBytes(rootKey);
    wipeBytes(initialChainKey);
    wipeBytes(nextChainKey);
    throw err;
  } finally {
    wipeBytes(messageKey);
  }
}

/**
 * Opens a subsequent `+k` ratchet packet on an established session, advancing the
 * receive chain key and erasing consumed keys only after authentication succeeds.
 */
export async function openForwardPacket(
  session: WlsPqRatchetSession,
  envelope: unknown,
): Promise<OpenedPqEnvelope> {
  return withSessionLock(session, async () => {
    if (!session.recvChainKey) {
      throw new WlsPqEnvelopeError("Ratchet session has no active inbound +k receive chain key.");
    }
    const outer = await verifyPqEnvelopeOuter(envelope);
    const signed = envelope as SignedPqEnvelope;

    if (signed.mode !== "ratchet") {
      throw new WlsPqEnvelopeError("Expected a ratchet-mode PQ envelope.");
    }
    if (signed.coordinate.dir !== "+k") {
      throw new WlsPqEnvelopeError('Forward ratchet packets must use propagation direction "+k".');
    }
    if (signed.sessionId !== session.sessionId) {
      throw new WlsPqEnvelopeError("Envelope sessionId does not match this ratchet session.");
    }
    if (signed.fromAddress !== session.peerBundle.address || signed.senderPublicKey !== session.peerBundle.publicKey) {
      throw new WlsPqEnvelopeError("Envelope sender does not match this ratchet session peer.");
    }
    if (signed.toAddress !== session.localSigner.address) {
      throw new WlsPqEnvelopeError("Envelope recipient address does not match this ratchet session.");
    }
    if (signed.epoch !== session.epoch) {
      throw new WlsPqEnvelopeError(
        `Ratchet epoch mismatch: session is on epoch ${session.epoch}, envelope is epoch ${signed.epoch}.`,
      );
    }
    if (signed.recipientKemKeyId !== session.localKemKeyId) {
      throw new WlsPqEnvelopeError("Envelope recipient KEM key ID does not match this ratchet session.");
    }
    if (signed.counter < session.recvCounter) {
      throw new WlsPqEnvelopeError(
        `Replay or stale packet rejected: counter ${signed.counter} was already consumed and its key erased.`,
      );
    }
    const skip = signed.counter - session.recvCounter;
    if (skip > MAX_PQ_RATCHET_SKIP) {
      throw new WlsPqEnvelopeError(`Ratchet counter gap (${skip}) exceeds maximum skip window (${MAX_PQ_RATCHET_SKIP}).`);
    }

    // Speculatively step a copy of recvChainKey so a tampered packet never corrupts session state.
    let cursorChain: Uint8Array = new Uint8Array(session.recvChainKey);
    const intermediateKeys: Uint8Array[] = [];
    let targetMessageKey: Uint8Array | null = null;
    let finalNextChain: Uint8Array | null = null;

    try {
      for (let c = session.recvCounter; c <= signed.counter; c++) {
        const step = await advanceChainKey(cursorChain, session.sessionId, session.epoch, c);
        intermediateKeys.push(cursorChain);
        if (c === signed.counter) {
          targetMessageKey = step.messageKey;
          finalNextChain = step.nextChainKey;
        } else {
          wipeBytes(step.messageKey);
          cursorChain = step.nextChainKey;
        }
      }

      const decrypted = await decryptPqEnvelopeLanes(signed, targetMessageKey!);

      // Authentication succeeded — commit ratchet advancement and erase old keys.
      wipeBytes(session.recvChainKey);
      session.recvChainKey = finalNextChain!;
      session.recvCounter = signed.counter + 1;
      if (!session.recvTranscript) session.recvTranscript = [];
      session.recvTranscript.push(outer.envelopeId);
      if (signed.counter === 0 && signed.senderEphemeralKemPublicKey) {
        session.peerKemPublicKey = signed.senderEphemeralKemPublicKey;
        session.peerKemKeyId = await computeKemKeyId(signed.senderEphemeralKemPublicKey);
      }
      session.erasedKeyCount += (skip + 1) * 2;

      return {
        ok: true,
        envelopeId: outer.envelopeId,
        mode: outer.mode,
        sessionId: outer.sessionId,
        epoch: outer.epoch,
        counter: outer.counter,
        fromAddress: outer.fromAddress,
        toAddress: outer.toAddress,
        signerKeyId: outer.signerKeyId,
        recipientKemKeyId: outer.recipientKemKeyId,
        coordinate: outer.coordinate,
        plaintext: decrypted.plaintext,
        plaintextBytes: decrypted.plaintextBytes,
        contentType: decrypted.metadata.contentType,
        metadata: decrypted.metadata,
        createdAt: outer.createdAt,
        verifiedOffline: true,
      };
    } catch (err) {
      wipeBytes(finalNextChain);
      throw err;
    } finally {
      wipeBytes(targetMessageKey);
      for (const k of intermediateKeys) wipeBytes(k);
    }
  });
}

/**
 * Creates a return `-k` signed delivery receipt on the responder device and rotates
 * the ratchet session to `epoch + 1` using a fresh ML-KEM-768 encapsulation to the
 * initiator's ephemeral KEM public key.
 */
export async function createReturnReceipt(
  session: WlsPqRatchetSession,
  openedEnvelope: OpenedPqEnvelope,
  options?: {
    wdm?: number;
    oam?: number;
    receivedAt?: string;
    rotationKemSeed?: Uint8Array;
    nextLocalKemSeed?: Uint8Array;
    /**
     * Emulates an older peer by leaving out `transcriptConfirmation` (pre-§7.6 receipt shape).
     * For compatibility tests and known-answer vectors only; updated peers never set it.
     */
    legacyOmitTranscriptConfirmation?: boolean;
  },
): Promise<SignedPqReturnReceipt> {
  return withSessionLock(session, async () => {
    if (session.role !== "responder") {
      throw new WlsPqEnvelopeError("Only the responder of a ratchet session creates -k return receipts.");
    }
    if (openedEnvelope.sessionId !== session.sessionId) {
      throw new WlsPqEnvelopeError("Cannot acknowledge an envelope from a different session.");
    }
    if (openedEnvelope.epoch !== session.epoch) {
      throw new WlsPqEnvelopeError("Cannot acknowledge an envelope from a non-current epoch.");
    }
    const receivedAt = options?.receivedAt ?? new Date().toISOString();
    if (!isIsoUtc(receivedAt)) {
      throw new WlsPqEnvelopeError("receivedAt must be a canonical ISO-8601 UTC timestamp.");
    }
    const coordinate = validateWlsCoordinate({
      wdm: options?.wdm ?? openedEnvelope.coordinate.wdm,
      oam: options?.oam ?? openedEnvelope.coordinate.oam,
      pol: "V",
      dir: "-k",
    });

    const accepted = session.recvTranscript ?? [];
    if (accepted.length === 0 || accepted[accepted.length - 1] !== openedEnvelope.envelopeId) {
      throw new WlsPqEnvelopeError(
        "A -k receipt must acknowledge the last envelope this device accepted in the current epoch.",
      );
    }
    if (openedEnvelope.counter !== session.recvCounter - 1) {
      throw new WlsPqEnvelopeError("Acknowledged envelope counter does not match the current receive position.");
    }
    // Computed from the current epoch's root key BEFORE it is rotated and wiped.
    const transcriptConfirmation = options?.legacyOmitTranscriptConfirmation
      ? null
      : await computePqTranscriptConfirmation({
          epochRootKey: session.rootKey,
          sessionId: session.sessionId,
          ackedEpoch: openedEnvelope.epoch,
          coordinate,
          fromAddress: session.localSigner.address,
          toAddress: session.peerBundle.address,
          envelopeIds: accepted,
        });

    const nextEpoch = session.epoch + 1;
    const peerKemPk = fromHex(session.peerKemPublicKey, "session.peerKemPublicKey");
    const rotEncap = options?.rotationKemSeed
      ? ml_kem768.encapsulate(peerKemPk, options.rotationKemSeed)
      : ml_kem768.encapsulate(peerKemPk);

    let nextLocalKem: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
    let derived: { newRootKey: Uint8Array; newChainKey: Uint8Array } | null = null;
    let committed = false;
    try {
      const nextKemSeed = options?.nextLocalKemSeed ?? randomBytes(ML_KEM768_SEED_BYTES);
      try {
        nextLocalKem = ml_kem768.keygen(nextKemSeed);
      } finally {
        // Best-effort erasure (§9): a seed produced here is zeroed once the library has
        // copied it into the secret key; a caller-supplied seed is left untouched.
        if (nextKemSeed !== options?.nextLocalKemSeed) wipeBytes(nextKemSeed);
      }
      const responderNextKemPublicKey = toHex(nextLocalKem.publicKey);
      const responderNextKemKeyId = await computeKemKeyId(responderNextKemPublicKey);
      derived = await rotateEpochKeys(session.rootKey, rotEncap.sharedSecret, session.sessionId, nextEpoch);
      const { newRootKey, newChainKey } = derived;

      const unsigned: UnsignedPqReturnReceipt = {
        schema: WLS_PQ_RECEIPT_SCHEMA,
        signingScheme: WLS_PQ_SIGN_SCHEME,
        kemScheme: WLS_PQ_KEM_SCHEME,
        kdfScheme: WLS_PQ_KDF_SCHEME,
        sessionId: session.sessionId,
        fromAddress: session.localSigner.address,
        toAddress: session.peerBundle.address,
        senderPublicKey: session.localSigner.publicKey,
        ackedEnvelopeId: openedEnvelope.envelopeId,
        ackedEpoch: openedEnvelope.epoch,
        ackedCounter: openedEnvelope.counter,
        nextEpoch,
        rotationKemCiphertextHex: toHex(rotEncap.cipherText),
        responderNextKemPublicKey,
        coordinate,
        receivedAt,
        ...(transcriptConfirmation === null ? {} : { transcriptConfirmation }),
      };

      const receiptId = await computePqReceiptId(unsigned);
      const sigBytes = ml_dsa65.sign(
        pqReceiptSigningBytes(unsigned),
        fromHex(session.localSigner.secretKey, "localSigner.secretKey"),
      );

      // Commit epoch rotation and erase old epoch keys
      wipeBytes(session.rootKey);
      wipeBytes(session.recvChainKey);
      wipeBytes(session.localKemSecretKeyBytes);
      session.prevChainLength = session.recvCounter;
      session.rootKey = newRootKey;
      session.recvChainKey = newChainKey;
      session.epoch = nextEpoch;
      session.recvCounter = 0;
      session.localKemPublicKey = responderNextKemPublicKey;
      // The library's own array is kept (no copy), so the next rotation wipe zeroes it.
      session.localKemSecretKeyBytes = nextLocalKem.secretKey;
      session.localKemKeyId = responderNextKemKeyId;
      session.recvTranscript = [];
      session.erasedKeyCount += 4; // oldRootKey + oldRecvChainKey + oldLocalKemSecret + rotSharedSecret
      committed = true;

      return {
        ...unsigned,
        receiptId,
        signature: toHex(sigBytes),
      };
    } finally {
      wipeBytes(rotEncap.sharedSecret);
      if (!committed) {
        // Failed before commit: the session keeps its old epoch, so every unused
        // next-epoch secret is zeroed (best-effort, §9).
        wipeBytes(nextLocalKem?.secretKey);
        wipeBytes(derived?.newRootKey);
        wipeBytes(derived?.newChainKey);
      }
    }
  });
}

/**
 * Creates a signed return `-k` delivery receipt (`WLS_PQ_RECEIPT/1`, `pol: "V", dir: "-k"`)
 * for a decrypted oneshot wallet envelope (`openPqEnvelope`), without requiring an
 * interactive ratchet session. If the sender's verified `PqDevicePublicBundle` is provided,
 * the receipt's `rotationKemCiphertextHex` is encapsulated to the sender's ML-KEM-768 key;
 * otherwise it encapsulates a fresh ML-KEM-768 commitment to the recipient's own KEM key.
 */
export async function createOneshotReturnReceipt(
  recipient: PqDeviceIdentity,
  openedEnvelope: OpenedPqEnvelope,
  options?: {
    senderBundle?: PqDevicePublicBundle;
    wdm?: number;
    oam?: number;
    receivedAt?: string;
    rotationKemSeed?: Uint8Array;
  },
): Promise<SignedPqReturnReceipt> {
  if (!SECRET_KEY_HEX_RE.test(recipient.secretKey) || !PUBKEY_HEX_RE.test(recipient.publicKey)) {
    throw new WlsPqEnvelopeError("Invalid recipient ML-DSA-65 identity.");
  }
  if (!KEM_PUBKEY_HEX_RE.test(recipient.kemPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid recipient ML-KEM-768 public key.");
  }
  const derivedRecipient = await deriveDeviceAddress(recipient.publicKey);
  if (derivedRecipient !== recipient.address) {
    throw new WlsPqEnvelopeError("Recipient address does not match its ML-DSA-65 public key.");
  }
  if (openedEnvelope.toAddress !== recipient.address) {
    throw new WlsPqEnvelopeError("Cannot create a return receipt for an envelope addressed to a different recipient.");
  }
  if (options?.senderBundle) {
    const verifiedSender = await verifyPqPublicBundle(options.senderBundle);
    if (verifiedSender.address !== openedEnvelope.fromAddress) {
      throw new WlsPqEnvelopeError("Provided senderBundle does not match openedEnvelope.fromAddress.");
    }
  }
  const receivedAt = options?.receivedAt ?? new Date().toISOString();
  if (!isIsoUtc(receivedAt)) {
    throw new WlsPqEnvelopeError("receivedAt must be a canonical ISO-8601 UTC timestamp.");
  }
  const coordinate = validateWlsCoordinate({
    wdm: options?.wdm ?? openedEnvelope.coordinate.wdm,
    oam: options?.oam ?? openedEnvelope.coordinate.oam,
    pol: "V",
    dir: "-k",
  });

  const targetKemPkHex = options?.senderBundle?.kemPublicKey ?? recipient.kemPublicKey;
  const targetKemPk = fromHex(targetKemPkHex, "targetKemPublicKey");
  const rotEncap = options?.rotationKemSeed
    ? ml_kem768.encapsulate(targetKemPk, options.rotationKemSeed)
    : ml_kem768.encapsulate(targetKemPk);

  try {
    const unsigned: UnsignedPqReturnReceipt = {
      schema: WLS_PQ_RECEIPT_SCHEMA,
      signingScheme: WLS_PQ_SIGN_SCHEME,
      kemScheme: WLS_PQ_KEM_SCHEME,
      kdfScheme: WLS_PQ_KDF_SCHEME,
      sessionId: openedEnvelope.sessionId,
      fromAddress: recipient.address,
      toAddress: openedEnvelope.fromAddress,
      senderPublicKey: recipient.publicKey,
      ackedEnvelopeId: openedEnvelope.envelopeId,
      ackedEpoch: openedEnvelope.epoch,
      ackedCounter: openedEnvelope.counter,
      nextEpoch: openedEnvelope.epoch + 1,
      rotationKemCiphertextHex: toHex(rotEncap.cipherText),
      responderNextKemPublicKey: recipient.kemPublicKey,
      coordinate,
      receivedAt,
    };

    const receiptId = await computePqReceiptId(unsigned);
    const sigBytes = ml_dsa65.sign(
      pqReceiptSigningBytes(unsigned),
      fromHex(recipient.secretKey, "recipient.secretKey"),
    );
    return {
      ...unsigned,
      receiptId,
      signature: toHex(sigBytes),
    };
  } finally {
    wipeBytes(rotEncap.sharedSecret);
  }
}

/**
 * Verifies a return `-k` `WLS_PQ_RECEIPT/1` completely offline (schema, `-k`/`V` coordinates,
 * sender address binding, and ML-DSA-65 signature).
 */
export async function verifyPqReturnReceiptOffline(receipt: unknown): Promise<VerifiedPqReturnReceipt> {
  if (!isPlainObject(receipt)) {
    throw new WlsPqEnvelopeError("Return receipt must be a JSON object.");
  }
  const { receiptId, signature, ...rest } = receipt;
  const hasTranscript = Object.prototype.hasOwnProperty.call(rest, "transcriptConfirmation");
  const expectedKeyList = [
    "ackedCounter",
    "ackedEnvelopeId",
    "ackedEpoch",
    "coordinate",
    "fromAddress",
    "kdfScheme",
    "kemScheme",
    "nextEpoch",
    "receivedAt",
    "responderNextKemPublicKey",
    "rotationKemCiphertextHex",
    "schema",
    "senderPublicKey",
    "sessionId",
    "signingScheme",
    "toAddress",
    ...(hasTranscript ? ["transcriptConfirmation"] : []),
  ];
  const expectedKeys = expectedKeyList.sort().join(",");
  if (Object.keys(rest).sort().join(",") !== expectedKeys) {
    throw new WlsPqEnvelopeError("Return receipt has unexpected or missing fields.");
  }
  if (rest.schema !== WLS_PQ_RECEIPT_SCHEMA) {
    throw new WlsPqEnvelopeError("Unsupported return receipt schema.");
  }
  if (
    rest.signingScheme !== WLS_PQ_SIGN_SCHEME ||
    rest.kemScheme !== WLS_PQ_KEM_SCHEME ||
    rest.kdfScheme !== WLS_PQ_KDF_SCHEME
  ) {
    throw new WlsPqEnvelopeError("Unsupported cryptographic scheme in return receipt.");
  }
  if (typeof rest.sessionId !== "string" || !SESSION_ID_RE.test(rest.sessionId)) {
    throw new WlsPqEnvelopeError("Invalid sessionId in return receipt.");
  }
  if (typeof rest.fromAddress !== "string" || !DEVICE_ADDR_RE.test(rest.fromAddress)) {
    throw new WlsPqEnvelopeError("Invalid receipt sender address.");
  }
  if (typeof rest.toAddress !== "string" || !DEVICE_ADDR_RE.test(rest.toAddress)) {
    throw new WlsPqEnvelopeError("Invalid receipt recipient address.");
  }
  if (typeof rest.senderPublicKey !== "string" || !PUBKEY_HEX_RE.test(rest.senderPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid receipt sender ML-DSA-65 public key.");
  }
  if (typeof rest.ackedEnvelopeId !== "string" || !HEX64_RE.test(rest.ackedEnvelopeId)) {
    throw new WlsPqEnvelopeError("Invalid ackedEnvelopeId.");
  }
  if (typeof rest.ackedEpoch !== "number" || !Number.isSafeInteger(rest.ackedEpoch) || rest.ackedEpoch < 0) {
    throw new WlsPqEnvelopeError("Invalid ackedEpoch.");
  }
  if (typeof rest.ackedCounter !== "number" || !Number.isSafeInteger(rest.ackedCounter) || rest.ackedCounter < 0) {
    throw new WlsPqEnvelopeError("Invalid ackedCounter.");
  }
  if (typeof rest.nextEpoch !== "number" || !Number.isSafeInteger(rest.nextEpoch) || rest.nextEpoch !== rest.ackedEpoch + 1) {
    throw new WlsPqEnvelopeError("nextEpoch must equal ackedEpoch + 1.");
  }
  if (typeof rest.rotationKemCiphertextHex !== "string" || !KEM_CT_HEX_RE.test(rest.rotationKemCiphertextHex)) {
    throw new WlsPqEnvelopeError("Invalid rotationKemCiphertextHex.");
  }
  if (typeof rest.responderNextKemPublicKey !== "string" || !KEM_PUBKEY_HEX_RE.test(rest.responderNextKemPublicKey)) {
    throw new WlsPqEnvelopeError("Invalid responderNextKemPublicKey.");
  }
  if (!isIsoUtc(rest.receivedAt)) {
    throw new WlsPqEnvelopeError("Invalid receivedAt timestamp.");
  }
  const coordinate = validateWlsCoordinate(rest.coordinate);
  if (coordinate.dir !== "-k" || coordinate.pol !== "V") {
    throw new WlsPqEnvelopeError('Return receipts must carry coordinate pol "V" and propagation dir "-k".');
  }
  if (hasTranscript && (typeof rest.transcriptConfirmation !== "string" || !HEX64_RE.test(rest.transcriptConfirmation))) {
    throw new WlsPqEnvelopeError("Invalid transcriptConfirmation (expected 64 lowercase hex characters).");
  }
  if (typeof receiptId !== "string" || !HEX64_RE.test(receiptId)) {
    throw new WlsPqEnvelopeError("Invalid receiptId.");
  }
  if (typeof signature !== "string" || !SIG_HEX_RE.test(signature)) {
    throw new WlsPqEnvelopeError("Invalid ML-DSA-65 receipt signature encoding.");
  }

  const unsigned: UnsignedPqReturnReceipt = {
    schema: WLS_PQ_RECEIPT_SCHEMA,
    signingScheme: WLS_PQ_SIGN_SCHEME,
    kemScheme: WLS_PQ_KEM_SCHEME,
    kdfScheme: WLS_PQ_KDF_SCHEME,
    sessionId: rest.sessionId,
    fromAddress: rest.fromAddress,
    toAddress: rest.toAddress,
    senderPublicKey: rest.senderPublicKey,
    ackedEnvelopeId: rest.ackedEnvelopeId,
    ackedEpoch: rest.ackedEpoch,
    ackedCounter: rest.ackedCounter,
    nextEpoch: rest.nextEpoch,
    rotationKemCiphertextHex: rest.rotationKemCiphertextHex,
    responderNextKemPublicKey: rest.responderNextKemPublicKey,
    coordinate,
    receivedAt: rest.receivedAt,
    ...(hasTranscript ? { transcriptConfirmation: rest.transcriptConfirmation as string } : {}),
  };

  const [derivedFrom, expectedReceiptId, signerKeyId, responderNextKemKeyId] = await Promise.all([
    deriveDeviceAddress(unsigned.senderPublicKey),
    computePqReceiptId(unsigned),
    computeDeviceKeyId(unsigned.senderPublicKey),
    computeKemKeyId(unsigned.responderNextKemPublicKey),
  ]);
  if (derivedFrom !== unsigned.fromAddress) {
    throw new WlsPqEnvelopeError("Receipt fromAddress does not match senderPublicKey.");
  }
  if (expectedReceiptId !== receiptId) {
    throw new WlsPqEnvelopeError("receiptId does not match the canonical receipt body.");
  }

  let validSig = false;
  try {
    validSig = ml_dsa65.verify(
      fromHex(signature, "signature"),
      pqReceiptSigningBytes(unsigned),
      fromHex(unsigned.senderPublicKey, "senderPublicKey"),
    );
  } catch {
    validSig = false;
  }
  if (!validSig) {
    throw new WlsPqEnvelopeError("ML-DSA-65 return receipt signature verification failed.");
  }

  return {
    ok: true,
    receiptId,
    sessionId: unsigned.sessionId,
    fromAddress: unsigned.fromAddress,
    toAddress: unsigned.toAddress,
    signerKeyId,
    ackedEnvelopeId: unsigned.ackedEnvelopeId,
    ackedEpoch: unsigned.ackedEpoch,
    ackedCounter: unsigned.ackedCounter,
    nextEpoch: unsigned.nextEpoch,
    responderNextKemKeyId,
    coordinate: unsigned.coordinate,
    receivedAt: unsigned.receivedAt,
    transcriptConfirmation: unsigned.transcriptConfirmation ?? null,
    verifiedOffline: true,
  };
}

/**
 * Applies a verified return `-k` receipt on the initiator device, decapsulating the
 * fresh ML-KEM-768 rotation ciphertext, rotating the root & forward `+k` chain keys
 * to `nextEpoch`, and erasing the previous epoch's keys.
 */
export async function applyReturnReceipt(
  session: WlsPqRatchetSession,
  receipt: unknown,
  options?: {
    nextLocalKemSeed?: Uint8Array;
    /**
     * Accept an older receipt without `transcriptConfirmation` from a peer that predates
     * §7.6. The result is marked `transcriptStatus: "unconfirmed"`. Refused once this
     * session has applied a confirmed receipt. Default: refuse (new sessions between
     * updated peers require the value).
     */
    allowUnconfirmedLegacyReceipt?: boolean;
  },
): Promise<AppliedPqReturnReceipt> {
  return withSessionLock(session, async () => {
    if (session.role !== "initiator") {
      throw new WlsPqEnvelopeError("Only the initiator of a ratchet session applies -k return receipts.");
    }
    const verified = await verifyPqReturnReceiptOffline(receipt);
    const signed = receipt as SignedPqReturnReceipt;

    if (signed.sessionId !== session.sessionId) {
      throw new WlsPqEnvelopeError("Return receipt sessionId does not match this ratchet session.");
    }
    if (signed.fromAddress !== session.peerBundle.address || signed.senderPublicKey !== session.peerBundle.publicKey) {
      throw new WlsPqEnvelopeError("Return receipt sender does not match this ratchet session peer.");
    }
    if (signed.toAddress !== session.localSigner.address) {
      throw new WlsPqEnvelopeError("Return receipt is addressed to a different device.");
    }
    if (signed.ackedEpoch !== session.epoch || signed.nextEpoch !== session.epoch + 1) {
      throw new WlsPqEnvelopeError(
        `Return receipt epoch mismatch: session is on epoch ${session.epoch}, receipt acknowledges epoch ${signed.ackedEpoch}.`,
      );
    }

    // Transcript confirmation (spec §7.6) — checked before any state change.
    const sent = session.sendTranscript ?? [];
    if (signed.ackedCounter >= session.sendCounter || sent[signed.ackedCounter] !== signed.ackedEnvelopeId) {
      throw new WlsPqEnvelopeError(
        "Return receipt acknowledges an envelope this device did not send at that position in the current epoch; epoch rotation refused.",
      );
    }
    let transcriptStatus: PqReceiptTranscriptStatus;
    if (verified.transcriptConfirmation === null) {
      if (!options?.allowUnconfirmedLegacyReceipt) {
        throw new WlsPqEnvelopeError(
          "Return receipt has no transcript confirmation; epoch rotation refused (older receipts are only accepted when explicitly allowed for older peers).",
        );
      }
      if (session.transcriptConfirmedSeen) {
        throw new WlsPqEnvelopeError(
          "Return receipt has no transcript confirmation, but this peer already sent confirmed receipts in this session; epoch rotation refused.",
        );
      }
      transcriptStatus = "unconfirmed";
    } else {
      const expectedIds = sent.slice(0, signed.ackedCounter + 1);
      if (expectedIds.length !== signed.ackedCounter + 1 || expectedIds.some((id) => typeof id !== "string")) {
        throw new WlsPqEnvelopeError("This device has no complete record of the frames sent in this epoch; epoch rotation refused.");
      }
      const expected = await computePqTranscriptConfirmation({
        epochRootKey: session.rootKey,
        sessionId: session.sessionId,
        ackedEpoch: signed.ackedEpoch,
        coordinate: verified.coordinate,
        fromAddress: signed.fromAddress,
        toAddress: signed.toAddress,
        envelopeIds: expectedIds,
      });
      if (!constantTimeHexEqual(expected, verified.transcriptConfirmation)) {
        throw new WlsPqEnvelopeError(
          "Transcript confirmation mismatch: the peer did not receive exactly the frames this device sent in this epoch (missing, extra or reordered frames). Epoch rotation refused; session state unchanged.",
        );
      }
      transcriptStatus = "confirmed";
    }

    const rotSharedSecret = ml_kem768.decapsulate(
      fromHex(signed.rotationKemCiphertextHex, "rotationKemCiphertextHex"),
      session.localKemSecretKeyBytes,
    );
    let nextInitKem: { publicKey: Uint8Array; secretKey: Uint8Array } | null = null;
    let derived: { newRootKey: Uint8Array; newChainKey: Uint8Array } | null = null;
    let committed = false;
    try {
      const nextInitKemSeed = options?.nextLocalKemSeed ?? randomBytes(ML_KEM768_SEED_BYTES);
      try {
        nextInitKem = ml_kem768.keygen(nextInitKemSeed);
      } finally {
        // Best-effort erasure (§9): a seed produced here is zeroed once the library has
        // copied it into the secret key; a caller-supplied seed is left untouched.
        if (nextInitKemSeed !== options?.nextLocalKemSeed) wipeBytes(nextInitKemSeed);
      }
      const nextInitKemPublicKey = toHex(nextInitKem.publicKey);
      const nextInitKemKeyId = await computeKemKeyId(nextInitKemPublicKey);
      derived = await rotateEpochKeys(session.rootKey, rotSharedSecret, session.sessionId, signed.nextEpoch);
      const { newRootKey, newChainKey } = derived;

      wipeBytes(session.rootKey);
      wipeBytes(session.sendChainKey);
      wipeBytes(session.localKemSecretKeyBytes);
      session.prevChainLength = session.sendCounter;
      session.rootKey = newRootKey;
      session.sendChainKey = newChainKey;
      session.epoch = signed.nextEpoch;
      session.sendCounter = 0;
      session.localKemPublicKey = nextInitKemPublicKey;
      // The library's own array is kept (no copy), so the next rotation wipe zeroes it.
      session.localKemSecretKeyBytes = nextInitKem.secretKey;
      session.localKemKeyId = nextInitKemKeyId;
      session.pendingSenderEphemeralKemPublicKey = nextInitKemPublicKey;
      session.peerKemPublicKey = signed.responderNextKemPublicKey;
      session.peerKemKeyId = verified.responderNextKemKeyId;
      session.sendTranscript = [];
      if (transcriptStatus === "confirmed") session.transcriptConfirmedSeen = true;
      session.erasedKeyCount += 4; // oldRootKey + oldSendChainKey + oldLocalKemSecret + rotSharedSecret
      committed = true;

      return { ...verified, transcriptStatus };
    } finally {
      wipeBytes(rotSharedSecret);
      if (!committed) {
        // Failed before commit: the session keeps its old epoch, so every unused
        // next-epoch secret is zeroed (best-effort, §9).
        wipeBytes(nextInitKem?.secretKey);
        wipeBytes(derived?.newRootKey);
        wipeBytes(derived?.newChainKey);
      }
    }
  });
}
