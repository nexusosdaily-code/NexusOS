import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { portableCanonical, portableDigest } from "./wls-portable-proof";
import { OAM_MODES, WDM_CHANNELS } from "./wnsp-model";

/**
 * Self-Custodial Device Signing & Address-Only Transaction Envelope (v1).
 *
 * Designed for the Hybrid Phone + Tiny Community Relay architecture:
 * - Keys are generated and held strictly on the user's own device (phone/browser).
 * - Public transaction envelopes carry wallet addresses only (wls1...), never
 *   usernames, emails, wave addresses, or operator account IDs.
 * - Any independent community relay or offline verifier can verify the ML-DSA-65
 *   (NIST FIPS 204) signature without contacting or trusting wnsp.io.
 * - Signed transfer intents express user-authorized intent for relay mempools;
 *   they do NOT automatically debit custodial balances on wnsp.io.
 */

export const SELF_CUSTODIAL_TX_SCHEMA = "WLS_SELF_CUSTODIAL_TX/1" as const;
export const SELF_CUSTODIAL_TX_DOMAIN = "NEXUS-WLS-SELF-CUSTODIAL-TX-V1" as const;
/**
 * Intent version 2 exists only to carry a `WLS_PQ_ENVELOPE/2` memo or invoice
 * (docs/wls-self-custodial-tx-v2-spec.md). Version 1 intents are unchanged and can
 * only carry `WLS_PQ_ENVELOPE/1`; version 2 intents must carry `WLS_PQ_ENVELOPE/2`.
 */
export const SELF_CUSTODIAL_TX_V2_SCHEMA = "WLS_SELF_CUSTODIAL_TX/2" as const;
export const SELF_CUSTODIAL_TX_V2_DOMAIN = "NEXUS-WLS-SELF-CUSTODIAL-TX-V2" as const;
export const SELF_CUSTODIAL_ADDR_DOMAIN = "NEXUS-WLS-DEVICE-ADDR-V1:" as const;
export const SELF_CUSTODIAL_SCHEME = "ML-DSA-65/FIPS-204" as const;
export const SELF_CUSTODIAL_KEM_SCHEME = "ML-KEM-768/FIPS-203" as const;
export const SELF_CUSTODIAL_CUSTODY = "device_self_custodial" as const;
export const SELF_CUSTODIAL_KEY_BACKUP_SCHEMA = "WLS_DEVICE_KEY_BACKUP/1" as const;
export const SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA = "WLS_DEVICE_KEY_BACKUP/2" as const;
export const SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT = "WLS_PQ_ENVELOPE/1" as const;
export const SELF_CUSTODIAL_DEVICE_BUNDLE_SCHEMA = "WLS_PQ_DEVICE_BUNDLE/1" as const;
export const SELF_CUSTODIAL_PRIVATE_VAULT_KIND = "private_vault_record" as const;
export const SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND = "private_vault_recipient_key_wrap" as const;
export const SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT = "WLS_PQ_CHUNKED_VAULT/1" as const;
export const SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE = "wave_vault_chunked_file" as const;
export const SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_MANIFEST_MEDIA_TYPE =
  "application/vnd.wls.pq-envelope-chunked-manifest+json" as const;
export const SELF_CUSTODIAL_PRIVATE_VAULT_CHUNK_AAD_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-CHUNK-AAD-V1" as const;
export const SELF_CUSTODIAL_BACKUP_SIGN_DOMAIN = "NEXUS-WLS-DEVICE-BACKUP-V2" as const;
export const SELF_CUSTODIAL_BACKUP_AAD_DOMAIN = "NEXUS-WLS-DEVICE-BACKUP-AAD-V2" as const;
export const SELF_CUSTODIAL_VAULT_SIGN_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-V1" as const;
export const SELF_CUSTODIAL_VAULT_AAD_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-AAD-V1" as const;
export const SELF_CUSTODIAL_VAULT_KEY_WRAP_SIGN_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-KEY-WRAP-V1" as const;
export const SELF_CUSTODIAL_VAULT_KEY_WRAP_AAD_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-KEY-WRAP-AAD-V1" as const;
export const MAX_PRIVATE_VAULT_KEY_WRAP_BYTES = 24 * 1024;
export const MAX_DEVICE_PQ_BUNDLE_BYTES = 24 * 1024;
export const RELAY_BLOCK_SCHEMA = "WLS_RELAY_BLOCK/1" as const;
export const RELAY_BLOCK_DOMAIN = "NEXUS-WLS-RELAY-BLOCK-V1" as const;
export const RELAY_GENESIS_PREV_HASH = "0".repeat(64);
export const MAX_BLOCK_TXS = 500;
export const MAX_RELAY_BLOCK_BYTES = 8 * 1024 * 1024; // 8 MiB serialized JSON limit (shared by relays & offline verifier)
export const RELAY_BLOCK_HEADER_OVERHEAD_BYTES = 16 * 1024; // reserves ML-DSA-65 sealer key + signature + header framing

export const SELF_CUSTODIAL_TX_KINDS = [
  "transfer_intent",
  "proof_anchor",
  "cosign_attestation",
  "relay_checkpoint",
] as const;

export type SelfCustodialTxKind = (typeof SELF_CUSTODIAL_TX_KINDS)[number];

export const MAX_TX_ENVELOPE_BYTES = 16 * 1024;
export const MAX_PRIVATE_VAULT_PLAINTEXT_BYTES = 256 * 1024; // 256 KiB (single-record JSON envelope)
export const DEFAULT_PRIVATE_VAULT_CHUNK_BYTES = 1024 * 1024; // 1 MiB plaintext per encrypted chunk
export const MIN_PRIVATE_VAULT_CHUNK_BYTES = 16 * 1024; // 16 KiB minimum chunk size
export const MAX_PRIVATE_VAULT_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB maximum chunk size
export const MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES = 255 * 1024 * 1024; // 255 MiB (fits within 256 MiB storage ceiling with PQ header + chunk tags)
export const MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES = 64 * 1024; // 64 KiB ceiling for chunked PQ header JSON
export const PRIVATE_VAULT_CHUNKED_MAGIC = new Uint8Array([0x57, 0x4c, 0x53, 0x50, 0x51, 0x56, 0x31, 0x00]); // "WLSPQV1\0"
export const MAX_TX_ENVELOPE_WITH_PQ_BYTES = 128 * 1024;
export const MAX_TX_TTL_MS = 7 * 86_400_000; // 7 days
export const MAX_AMOUNT_SATS = 21_000_000n * 100_000_000n; // 2.1e15 sats

const PQ_ENVELOPE_SCHEMA = "WLS_PQ_ENVELOPE/1" as const;
const PQ_ENVELOPE_SIGN_DOMAIN = "NEXUS-WLS-PQ-ENVELOPE-V1" as const;
const PQ_KEM_SCHEME = "ML-KEM-768/FIPS-203" as const;
const PQ_AEAD_SCHEME = "AES-256-GCM" as const;
const PQ_KDF_SCHEME = "HKDF-SHA256" as const;
// WLS_PQ_ENVELOPE/2 constants, restated independently of ./wls-pq-envelope-v2 so the
// intent checker does not import the envelope library (that library imports this file).
const PQ_ENVELOPE_V2_SCHEMA = "WLS_PQ_ENVELOPE/2" as const;
const PQ_ENVELOPE_V2_SIGN_DOMAIN = "NEXUS-WLS-PQ-ENVELOPE-V2" as const;
const PQ_V2_KEM_SCHEME = "X-Wing/draft-connolly-cfrg-xwing-kem-09" as const;
const V2_MLDSA_PUBLIC_KEY_BYTES = 1952;
const V2_MLDSA_SIGNATURE_BYTES = 3309;
const V2_XWING_PUBLIC_KEY_BYTES = 1216;
const V2_XWING_CIPHERTEXT_BYTES = 1120;
const V2_AES_GCM_IV_BYTES = 12;
const V2_AES_GCM_TAG_BYTES = 16;

const HEX64_RE = /^[a-f0-9]{64}$/;
const IV_HEX_RE = /^[a-f0-9]{24}$/;
const EVEN_HEX_RE = /^(?:[a-f0-9]{2})+$/;
const PUBKEY_HEX_RE = /^[a-f0-9]{3904}$/;
const SECRET_KEY_HEX_RE = /^[a-f0-9]{8064}$/;
const SIG_HEX_RE = /^[a-f0-9]{6618}$/;
const KEM_PUBKEY_HEX_RE = /^[a-f0-9]{2368}$/; // 1184 bytes
const KEM_SECRET_HEX_RE = /^[a-f0-9]{4800}$/; // 2400 bytes
const KEM_CT_HEX_RE = /^[a-f0-9]{2176}$/; // 1088 bytes
const RECORD_ID_RE = /^[a-f0-9]{32,64}$/;
const SESSION_ID_RE = /^[a-f0-9]{32,64}$/;
const DEVICE_ADDR_RE = /^wls1[a-f0-9]{40}$/;
// Accept either a self-custodial wls1... address or an existing wnsp.io address-only wallet ID (no @, no spaces, no PII)
const RECIPIENT_ADDR_RE = /^(?:wls1[a-f0-9]{40}|WLS-[A-Z0-9-]{8,64}|[a-f0-9]{32,64})$/;
const SATS_INT_RE = /^(?:0|[1-9][0-9]{0,16})$/;
const ISO_UTC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();

export type WlsPsiPolarisation = "H" | "V";
export type WlsPsiDirection = "+k" | "-k";

export interface WlsPsiCoordinate {
  wdm: number; // 0..255
  oam: number; // 0..49
  pol: WlsPsiPolarisation; // "H" | "V"
  dir: WlsPsiDirection; // "+k" | "-k"
}

export interface WlsPsiEncryptedLane {
  coord: WlsPsiCoordinate;
  ivHex: string;
  ciphertextHex: string;
}

export interface DeviceIdentity {
  scheme: typeof SELF_CUSTODIAL_SCHEME;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
  address: string;
  signerKeyId: string;
  publicKey: string;
  secretKey: string;
  createdAt: string;
  /** Optional paired ML-KEM-768 encryption keypair (FIPS 203) for WLS_PQ_ENVELOPE/1 */
  kemScheme?: typeof SELF_CUSTODIAL_KEM_SCHEME;
  kemKeyId?: string;
  kemPublicKey?: string;
  kemSecretKey?: string;
  bundleSignature?: string;
}

export interface AttachedPqEnvelopeCoordinate {
  wdm: number;
  oam: number;
  pol: "H" | "V";
  dir: "+k" | "-k";
}

export interface AttachedPqEncryptedLane {
  coord: AttachedPqEnvelopeCoordinate;
  ivHex: string;
  ciphertextHex: string;
}

/** Opaque WLS_PQ_ENVELOPE/1 attached to a self-custodial wallet intent (verified outer-only by relays). */
export interface AttachedPqEnvelope {
  schema: typeof PQ_ENVELOPE_SCHEMA;
  signingScheme: typeof SELF_CUSTODIAL_SCHEME;
  kemScheme: typeof PQ_KEM_SCHEME;
  aeadScheme: typeof PQ_AEAD_SCHEME;
  kdfScheme: typeof PQ_KDF_SCHEME;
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
  coordinate: AttachedPqEnvelopeCoordinate;
  vLane: AttachedPqEncryptedLane;
  hLane: AttachedPqEncryptedLane;
  createdAt: string;
  envelopeId: string;
  signature: string;
}

export interface AttachedPqEncryptedLaneV2 {
  coord: AttachedPqEnvelopeCoordinate;
  /** base64url 12-byte AES-GCM IV. */
  iv: string;
  /** base64url AES-GCM ciphertext including the 16-byte tag. */
  ciphertext: string;
}

/**
 * Opaque WLS_PQ_ENVELOPE/2 attached to a `WLS_SELF_CUSTODIAL_TX/2` intent (verified
 * outer-only by relays). Binary fields are canonical unpadded base64url.
 */
export interface AttachedPqEnvelopeV2 {
  schema: typeof PQ_ENVELOPE_V2_SCHEMA;
  signingScheme: typeof SELF_CUSTODIAL_SCHEME;
  kemScheme: typeof PQ_V2_KEM_SCHEME;
  aeadScheme: typeof PQ_AEAD_SCHEME;
  kdfScheme: typeof PQ_KDF_SCHEME;
  mode: "oneshot" | "ratchet";
  sessionId: string;
  epoch: number;
  counter: number;
  fromAddress: string;
  toAddress: string;
  senderPublicKey: string;
  senderEphemeralKemPublicKey: string | null;
  recipientKemKeyId: string;
  kemCiphertext: string | null;
  coordinate: AttachedPqEnvelopeCoordinate;
  vLane: AttachedPqEncryptedLaneV2;
  hLane: AttachedPqEncryptedLaneV2;
  createdAt: string;
  envelopeId: string;
  signature: string;
}

export type SelfCustodialTxSchema = typeof SELF_CUSTODIAL_TX_SCHEMA | typeof SELF_CUSTODIAL_TX_V2_SCHEMA;

export interface PairedDeviceIdentity extends DeviceIdentity {
  kemScheme: typeof SELF_CUSTODIAL_KEM_SCHEME;
  kemKeyId: string;
  kemPublicKey: string;
  kemSecretKey: string;
  bundleSignature: string;
}

export interface VerifiedAttachedPqEnvelope {
  /** 1 = WLS_PQ_ENVELOPE/1 (on a /1 intent), 2 = WLS_PQ_ENVELOPE/2 (on a /2 intent). */
  version: 1 | 2;
  envelopeId: string;
  mode: "oneshot" | "ratchet";
  sessionId: string;
  epoch: number;
  counter: number;
  recipientKemKeyId: string;
  coordinate: AttachedPqEnvelopeCoordinate;
  createdAt: string;
}

export interface UnsignedSelfCustodialTx {
  /** `/1` carries no memo or a WLS_PQ_ENVELOPE/1 memo; `/2` always carries a WLS_PQ_ENVELOPE/2 memo. */
  schema: SelfCustodialTxSchema;
  kind: SelfCustodialTxKind;
  fromAddress: string;
  toAddress: string;
  amountSats: string;
  nonce: number;
  createdAt: string;
  expiresAt: string;
  payloadHash: string | null;
  scheme: typeof SELF_CUSTODIAL_SCHEME;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
  publicKey: string;
  /**
   * Optional opaque +k envelope carrying an end-to-end encrypted memo or invoice:
   * WLS_PQ_ENVELOPE/1 on a `/1` intent, WLS_PQ_ENVELOPE/2 (required) on a `/2` intent.
   */
  pqEnvelope?: AttachedPqEnvelope | AttachedPqEnvelopeV2;
}

export interface SignedSelfCustodialTx extends UnsignedSelfCustodialTx {
  txId: string;
  signature: string;
}

export interface VerifiedSelfCustodialTx {
  ok: true;
  schema: SelfCustodialTxSchema;
  txId: string;
  kind: SelfCustodialTxKind;
  fromAddress: string;
  toAddress: string;
  amountSats: string;
  nonce: number;
  signerKeyId: string;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
  scheme: typeof SELF_CUSTODIAL_SCHEME;
  createdAt: string;
  expiresAt: string;
  payloadHash: string | null;
  pqEnvelope: VerifiedAttachedPqEnvelope | null;
  verifiedOffline: true;
}

/** Legacy v1 passphrase-encrypted device key backup (.wlskey.json). Retained for backward-compatible restore. */
export interface LegacyEncryptedDeviceKeyBackup {
  schema: typeof SELF_CUSTODIAL_KEY_BACKUP_SCHEMA;
  scheme: typeof SELF_CUSTODIAL_SCHEME;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  cipher: "AES-256-GCM";
  address: string;
  signerKeyId: string;
  saltHex: string;
  ivHex: string;
  ciphertextHex: string;
  createdAt: string;
}

/**
 * Post-quantum Ψ-bound device key backup (.wlskey.json, v2).
 * Uses the WLS_PQ_ENVELOPE/1 H/V polarisation lane architecture with PBKDF2-SHA256 + HKDF-SHA256 +
 * AES-256-GCM coordinate-bound AAD and ML-DSA-65 outer authentication, wrapping both
 * ML-DSA-65 and ML-KEM-768 device keys.
 */
export interface UnsignedEncryptedPqDeviceKeyBackup {
  schema: typeof SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA;
  envelopeFormat: typeof SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT;
  signingScheme: typeof SELF_CUSTODIAL_SCHEME;
  kemScheme: typeof SELF_CUSTODIAL_KEM_SCHEME;
  kdf: "PBKDF2-SHA256+HKDF-SHA256";
  iterations: number;
  cipher: "AES-256-GCM";
  address: string;
  signerKeyId: string;
  kemKeyId: string;
  coordinate: WlsPsiCoordinate;
  saltHex: string;
  vLane: WlsPsiEncryptedLane;
  hLane: WlsPsiEncryptedLane;
  createdAt: string;
}

export interface EncryptedPqDeviceKeyBackup extends UnsignedEncryptedPqDeviceKeyBackup {
  signature: string;
}

export type EncryptedDeviceKeyBackup = EncryptedPqDeviceKeyBackup | LegacyEncryptedDeviceKeyBackup;

/**
 * Client-side private vault record envelope (`WLS_PQ_ENVELOPE/1`).
 * Locks payloads on the user's device using ML-KEM-768 + HKDF-SHA256 + AES-256-GCM
 * with H/V polarisation lane separation, (wdm, oam, pol, dir) AAD binding, and
 * ML-DSA-65 owner signature so only the holder's key can open it.
 */
export interface UnsignedPrivateVaultEnvelope {
  schema: typeof SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT;
  envelopeKind: typeof SELF_CUSTODIAL_PRIVATE_VAULT_KIND;
  signingScheme: typeof SELF_CUSTODIAL_SCHEME;
  kemScheme: typeof SELF_CUSTODIAL_KEM_SCHEME;
  aeadScheme: "AES-256-GCM";
  kdfScheme: "HKDF-SHA256";
  recordId: string;
  ownerAddress: string;
  ownerPublicKey: string;
  ownerKemKeyId: string;
  kemCiphertextHex: string;
  coordinate: WlsPsiCoordinate;
  vLane: WlsPsiEncryptedLane;
  hLane: WlsPsiEncryptedLane;
  createdAt: string;
}

export interface PrivateVaultEnvelope extends UnsignedPrivateVaultEnvelope {
  envelopeId: string;
  signature: string;
}

export interface OpenedPrivateVaultRecord {
  ok: true;
  envelopeId: string;
  recordId: string;
  ownerAddress: string;
  ownerKemKeyId: string;
  coordinate: WlsPsiCoordinate;
  plaintext: string;
  plaintextBytes: Uint8Array;
  contentType: string;
  recordType: string;
  createdAt: string;
  verifiedOffline: true;
}

/** Shareable ML-DSA-65 + ML-KEM-768 public device bundle (`WLS_PQ_DEVICE_BUNDLE/1`). */
export interface DevicePqPublicBundle {
  schema: typeof SELF_CUSTODIAL_DEVICE_BUNDLE_SCHEMA;
  address: string;
  signerKeyId: string;
  kemKeyId: string;
  signingScheme: typeof SELF_CUSTODIAL_SCHEME;
  kemScheme: typeof SELF_CUSTODIAL_KEM_SCHEME;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
  publicKey: string;
  kemPublicKey: string;
  createdAt: string;
  bundleSignature: string;
}

export type PrivateVaultKeyWrapMode = "chunked" | "single";

/**
 * Per-recipient key wrap (`WLS_PQ_ENVELOPE/1`, kind `private_vault_recipient_key_wrap`)
 * signed by the file owner's ML-DSA-65 key and encapsulated with ML-KEM-768 to an
 * authorized grantee's verified public bundle, bound to the source sealed file's
 * envelopeId, recordId, owner identity, and Ψ coordinate.
 */
export interface UnsignedPrivateVaultRecipientKeyWrap {
  schema: typeof SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT;
  envelopeKind: typeof SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND;
  signingScheme: typeof SELF_CUSTODIAL_SCHEME;
  kemScheme: typeof SELF_CUSTODIAL_KEM_SCHEME;
  aeadScheme: "AES-256-GCM";
  kdfScheme: "HKDF-SHA256";
  wrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelopeId: string;
  sourceRecordId: string;
  ownerAddress: string;
  ownerPublicKey: string;
  ownerKemKeyId: string;
  recipientAddress: string;
  recipientKemKeyId: string;
  coordinate: WlsPsiCoordinate;
  kemCiphertextHex: string;
  vLane: WlsPsiEncryptedLane;
  hLane: WlsPsiEncryptedLane;
  createdAt: string;
}

export interface PrivateVaultRecipientKeyWrap extends UnsignedPrivateVaultRecipientKeyWrap {
  wrapId: string;
  signature: string;
}

export class SelfCustodialTxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SelfCustodialTxError";
  }
}

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]*$/.test(hex)) {
    throw new SelfCustodialTxError("Invalid hexadecimal encoding.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function isIsoUtc(v: unknown): v is string {
  return (
    typeof v === "string" &&
    ISO_UTC_RE.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString() === v
  );
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Deterministic key fingerprint: SHA-256 of the lowercase hex ML-DSA-65 public key. */
export async function computeDeviceKeyId(publicKeyHex: string): Promise<string> {
  if (!PUBKEY_HEX_RE.test(publicKeyHex)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 public key length or encoding.");
  }
  return portableDigest(publicKeyHex);
}

/** Deterministic address-only identifier derived strictly from the ML-DSA-65 public key. */
export async function deriveDeviceAddress(publicKeyHex: string): Promise<string> {
  if (!PUBKEY_HEX_RE.test(publicKeyHex)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 public key length or encoding.");
  }
  const digest = await portableDigest(`${SELF_CUSTODIAL_ADDR_DOMAIN}${publicKeyHex}`);
  return `wls1${digest.slice(0, 40)}`;
}

/** Generates a brand-new post-quantum ML-DSA-65 keypair strictly on the local device. */
export async function generateDeviceIdentity(seed?: Uint8Array): Promise<DeviceIdentity> {
  let entropy: Uint8Array;
  if (seed !== undefined) {
    if (!(seed instanceof Uint8Array) || seed.length !== 32) {
      throw new SelfCustodialTxError("ML-DSA-65 seed must be exactly 32 bytes.");
    }
    entropy = seed;
  } else {
    entropy = new Uint8Array(32);
    crypto.getRandomValues(entropy);
  }
  const { publicKey, secretKey } = ml_dsa65.keygen(entropy);
  const publicKeyHex = toHex(publicKey);
  const secretKeyHex = toHex(secretKey);
  const [address, signerKeyId] = await Promise.all([
    deriveDeviceAddress(publicKeyHex),
    computeDeviceKeyId(publicKeyHex),
  ]);
  return {
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    address,
    signerKeyId,
    publicKey: publicKeyHex,
    secretKey: secretKeyHex,
    createdAt: new Date().toISOString(),
  };
}

/** Exact canonical bytes signed by the device ML-DSA-65 secret key. */
export function txSigningBytes(unsigned: UnsignedSelfCustodialTx): Uint8Array {
  return utf8.encode(portableCanonical([txDomainFor(unsigned.schema), unsigned]));
}

/** Deterministic transaction ID (SHA-256 of canonical domain-separated unsigned payload). */
export async function computeSelfCustodialTxId(unsigned: UnsignedSelfCustodialTx): Promise<string> {
  return portableDigest(portableCanonical([txDomainFor(unsigned.schema), unsigned]));
}

/** `/1` keeps its original signing label; `/2` has its own so the two can never be confused. */
function txDomainFor(schema: SelfCustodialTxSchema): string {
  if (schema === SELF_CUSTODIAL_TX_SCHEMA) return SELF_CUSTODIAL_TX_DOMAIN;
  if (schema === SELF_CUSTODIAL_TX_V2_SCHEMA) return SELF_CUSTODIAL_TX_V2_DOMAIN;
  throw new SelfCustodialTxError("Unsupported transaction schema.");
}

/** Deterministic mempool root hash over an arbitrary set of admitted txIds. */
export async function computeMempoolRoot(txIds: readonly string[]): Promise<string> {
  const sorted = [...new Set(txIds)].sort();
  return portableDigest(portableCanonical(["NEXUS-WLS-MEMPOOL-ROOT-V1", sorted]));
}

function validateAttachedCoordinate(coord: unknown): AttachedPqEnvelopeCoordinate {
  if (!isPlainObject(coord)) {
    throw new SelfCustodialTxError("Attached PQ envelope coordinate must be an object.");
  }
  if (Object.keys(coord).sort().join(",") !== "dir,oam,pol,wdm") {
    throw new SelfCustodialTxError("Attached PQ envelope coordinate has unexpected or missing fields.");
  }
  if (typeof coord.wdm !== "number" || !Number.isSafeInteger(coord.wdm) || coord.wdm < 0 || coord.wdm > 255) {
    throw new SelfCustodialTxError("Attached PQ envelope WDM coordinate must be an integer in 0..255.");
  }
  if (typeof coord.oam !== "number" || !Number.isSafeInteger(coord.oam) || coord.oam < 0 || coord.oam > 49) {
    throw new SelfCustodialTxError("Attached PQ envelope OAM coordinate must be an integer in 0..49.");
  }
  if (coord.pol !== "H" && coord.pol !== "V") {
    throw new SelfCustodialTxError('Attached PQ envelope polarisation must be "H" or "V".');
  }
  if (coord.dir !== "+k" && coord.dir !== "-k") {
    throw new SelfCustodialTxError('Attached PQ envelope direction must be "+k" or "-k".');
  }
  return { wdm: coord.wdm, oam: coord.oam, pol: coord.pol, dir: coord.dir };
}

function validateAttachedLane(lane: unknown, expectedPol: "H" | "V"): AttachedPqEncryptedLane {
  if (!isPlainObject(lane)) {
    throw new SelfCustodialTxError(`Attached PQ envelope ${expectedPol} lane must be an object.`);
  }
  if (Object.keys(lane).sort().join(",") !== "ciphertextHex,coord,ivHex") {
    throw new SelfCustodialTxError(`Attached PQ envelope ${expectedPol} lane has unexpected or missing fields.`);
  }
  const coord = validateAttachedCoordinate(lane.coord);
  if (coord.pol !== expectedPol) {
    throw new SelfCustodialTxError(`Attached PQ envelope ${expectedPol} lane polarisation mismatch.`);
  }
  if (typeof lane.ivHex !== "string" || !IV_HEX_RE.test(lane.ivHex)) {
    throw new SelfCustodialTxError(`Invalid IV in attached PQ envelope ${expectedPol} lane.`);
  }
  if (typeof lane.ciphertextHex !== "string" || !EVEN_HEX_RE.test(lane.ciphertextHex) || lane.ciphertextHex.length < 32) {
    throw new SelfCustodialTxError(`Invalid ciphertext in attached PQ envelope ${expectedPol} lane.`);
  }
  return { coord, ivHex: lane.ivHex, ciphertextHex: lane.ciphertextHex };
}

function validateAttachedPqEnvelopeStructure(env: unknown): AttachedPqEnvelope {
  if (!isPlainObject(env)) {
    throw new SelfCustodialTxError("Attached pqEnvelope must be a JSON object.");
  }
  const expectedKeys = [
    "aeadScheme",
    "coordinate",
    "counter",
    "createdAt",
    "envelopeId",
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
    "signature",
    "signingScheme",
    "toAddress",
    "vLane",
  ].join(",");
  if (Object.keys(env).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Attached pqEnvelope has unexpected or missing fields.");
  }
  if (env.schema !== PQ_ENVELOPE_SCHEMA) {
    throw new SelfCustodialTxError("Unsupported attached pqEnvelope schema.");
  }
  if (
    env.signingScheme !== SELF_CUSTODIAL_SCHEME ||
    env.kemScheme !== PQ_KEM_SCHEME ||
    env.aeadScheme !== PQ_AEAD_SCHEME ||
    env.kdfScheme !== PQ_KDF_SCHEME
  ) {
    throw new SelfCustodialTxError("Unsupported cryptographic scheme in attached pqEnvelope.");
  }
  if (env.mode !== "oneshot" && env.mode !== "ratchet") {
    throw new SelfCustodialTxError('Attached pqEnvelope mode must be "oneshot" or "ratchet".');
  }
  if (typeof env.sessionId !== "string" || !SESSION_ID_RE.test(env.sessionId)) {
    throw new SelfCustodialTxError("Invalid sessionId in attached pqEnvelope.");
  }
  if (typeof env.epoch !== "number" || !Number.isSafeInteger(env.epoch) || env.epoch < 0) {
    throw new SelfCustodialTxError("Invalid epoch in attached pqEnvelope.");
  }
  if (typeof env.counter !== "number" || !Number.isSafeInteger(env.counter) || env.counter < 0) {
    throw new SelfCustodialTxError("Invalid counter in attached pqEnvelope.");
  }
  if (typeof env.fromAddress !== "string" || !DEVICE_ADDR_RE.test(env.fromAddress)) {
    throw new SelfCustodialTxError("Invalid fromAddress in attached pqEnvelope.");
  }
  if (typeof env.toAddress !== "string" || !DEVICE_ADDR_RE.test(env.toAddress)) {
    throw new SelfCustodialTxError("Invalid toAddress in attached pqEnvelope.");
  }
  if (typeof env.senderPublicKey !== "string" || !PUBKEY_HEX_RE.test(env.senderPublicKey)) {
    throw new SelfCustodialTxError("Invalid senderPublicKey in attached pqEnvelope.");
  }
  if (
    env.senderEphemeralKemPublicKey !== null &&
    (typeof env.senderEphemeralKemPublicKey !== "string" || !KEM_PUBKEY_HEX_RE.test(env.senderEphemeralKemPublicKey))
  ) {
    throw new SelfCustodialTxError("Invalid senderEphemeralKemPublicKey in attached pqEnvelope.");
  }
  if (typeof env.recipientKemKeyId !== "string" || !HEX64_RE.test(env.recipientKemKeyId)) {
    throw new SelfCustodialTxError("Invalid recipientKemKeyId in attached pqEnvelope.");
  }
  if (env.kemCiphertextHex !== null && (typeof env.kemCiphertextHex !== "string" || !KEM_CT_HEX_RE.test(env.kemCiphertextHex))) {
    throw new SelfCustodialTxError("Invalid kemCiphertextHex in attached pqEnvelope.");
  }
  if (env.mode === "oneshot" && env.kemCiphertextHex === null) {
    throw new SelfCustodialTxError("Oneshot attached pqEnvelope must include kemCiphertextHex.");
  }
  if (!isIsoUtc(env.createdAt)) {
    throw new SelfCustodialTxError("Invalid createdAt timestamp in attached pqEnvelope.");
  }
  const coordinate = validateAttachedCoordinate(env.coordinate);
  if (coordinate.dir !== "+k") {
    throw new SelfCustodialTxError('Attached wallet pqEnvelope must use outbound propagation direction "+k".');
  }
  const vLane = validateAttachedLane(env.vLane, "V");
  const hLane = validateAttachedLane(env.hLane, "H");
  if (
    vLane.coord.wdm !== coordinate.wdm ||
    vLane.coord.oam !== coordinate.oam ||
    vLane.coord.dir !== coordinate.dir ||
    hLane.coord.wdm !== coordinate.wdm ||
    hLane.coord.oam !== coordinate.oam ||
    hLane.coord.dir !== coordinate.dir
  ) {
    throw new SelfCustodialTxError("Attached pqEnvelope lane coordinates do not match envelope coordinate.");
  }
  if (typeof env.envelopeId !== "string" || !HEX64_RE.test(env.envelopeId)) {
    throw new SelfCustodialTxError("Invalid envelopeId in attached pqEnvelope.");
  }
  if (typeof env.signature !== "string" || !SIG_HEX_RE.test(env.signature)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 signature in attached pqEnvelope.");
  }

  return {
    schema: PQ_ENVELOPE_SCHEMA,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: PQ_KEM_SCHEME,
    aeadScheme: PQ_AEAD_SCHEME,
    kdfScheme: PQ_KDF_SCHEME,
    mode: env.mode,
    sessionId: env.sessionId,
    epoch: env.epoch,
    counter: env.counter,
    fromAddress: env.fromAddress,
    toAddress: env.toAddress,
    senderPublicKey: env.senderPublicKey,
    senderEphemeralKemPublicKey: env.senderEphemeralKemPublicKey,
    recipientKemKeyId: env.recipientKemKeyId,
    kemCiphertextHex: env.kemCiphertextHex,
    coordinate,
    vLane,
    hLane,
    createdAt: env.createdAt,
    envelopeId: env.envelopeId,
    signature: env.signature,
  };
}

async function verifyAttachedPqEnvelopeOuter(
  env: AttachedPqEnvelope,
  tx: { fromAddress: string; toAddress: string; publicKey: string; payloadHash: string | null },
): Promise<VerifiedAttachedPqEnvelope> {
  if (env.fromAddress !== tx.fromAddress || env.senderPublicKey !== tx.publicKey) {
    throw new SelfCustodialTxError("Attached pqEnvelope sender does not match transaction signer.");
  }
  if (env.toAddress !== tx.toAddress) {
    throw new SelfCustodialTxError("Attached pqEnvelope recipient does not match transaction toAddress.");
  }
  if (tx.payloadHash !== env.envelopeId) {
    throw new SelfCustodialTxError("Transaction payloadHash must equal attached pqEnvelope.envelopeId.");
  }
  const { envelopeId, signature, ...unsignedEnv } = env;
  const canonicalPayload = portableCanonical([PQ_ENVELOPE_SIGN_DOMAIN, unsignedEnv]);
  const expectedEnvelopeId = await portableDigest(canonicalPayload);
  if (expectedEnvelopeId !== envelopeId) {
    throw new SelfCustodialTxError("Attached pqEnvelope envelopeId does not match canonical body.");
  }
  let validSig = false;
  try {
    validSig = ml_dsa65.verify(
      fromHex(signature),
      utf8.encode(canonicalPayload),
      fromHex(env.senderPublicKey),
    );
  } catch {
    validSig = false;
  }
  if (!validSig) {
    throw new SelfCustodialTxError("Attached pqEnvelope ML-DSA-65 signature verification failed.");
  }
  return {
    version: 1,
    envelopeId,
    mode: env.mode,
    sessionId: env.sessionId,
    epoch: env.epoch,
    counter: env.counter,
    recipientKemKeyId: env.recipientKemKeyId,
    coordinate: env.coordinate,
    createdAt: env.createdAt,
  };
}

const B64U_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const B64U_RE = /^[A-Za-z0-9_-]*$/;

function b64uLength(n: number): number {
  return Math.floor(n / 3) * 4 + [0, 2, 3][n % 3];
}

/**
 * Strict canonical unpadded base64url decoder (RFC 4648 §5): no padding, no whitespace,
 * zero trailing bits, so every byte string has exactly one accepted text form.
 */
function fromBase64UrlStrict(text: string, label: string): Uint8Array {
  if (typeof text !== "string" || !B64U_RE.test(text) || text.length % 4 === 1) {
    throw new SelfCustodialTxError(`Invalid base64url encoding for ${label}.`);
  }
  const val = (i: number) => B64U_ALPHABET.indexOf(text[i]);
  const rem = text.length % 4;
  const out = new Uint8Array(Math.floor(text.length / 4) * 3 + (rem === 0 ? 0 : rem - 1));
  let o = 0;
  let i = 0;
  for (; i + 4 <= text.length; i += 4) {
    const n = (val(i) << 18) | (val(i + 1) << 12) | (val(i + 2) << 6) | val(i + 3);
    out[o++] = (n >> 16) & 255;
    out[o++] = (n >> 8) & 255;
    out[o++] = n & 255;
  }
  if (rem === 2) {
    const a = val(i);
    const b = val(i + 1);
    if ((b & 15) !== 0) throw new SelfCustodialTxError(`Non-canonical base64url encoding for ${label}.`);
    out[o++] = ((a << 2) | (b >> 4)) & 255;
  } else if (rem === 3) {
    const a = val(i);
    const b = val(i + 1);
    const c = val(i + 2);
    if ((c & 3) !== 0) throw new SelfCustodialTxError(`Non-canonical base64url encoding for ${label}.`);
    out[o++] = ((a << 2) | (b >> 4)) & 255;
    out[o++] = ((b << 4) | (c >> 2)) & 255;
  }
  return out;
}

function isCanonicalB64u(v: unknown, bytes?: number, minBytes?: number): v is string {
  if (typeof v !== "string") return false;
  if (bytes !== undefined && v.length !== b64uLength(bytes)) return false;
  try {
    const decoded = fromBase64UrlStrict(v, "value");
    if (minBytes !== undefined && decoded.length < minBytes) return false;
    return true;
  } catch {
    return false;
  }
}

function validateAttachedLaneV2(lane: unknown, expectedPol: "H" | "V"): AttachedPqEncryptedLaneV2 {
  if (!isPlainObject(lane)) {
    throw new SelfCustodialTxError(`Attached PQ v2 envelope ${expectedPol} lane must be an object.`);
  }
  if (Object.keys(lane).sort().join(",") !== "ciphertext,coord,iv") {
    throw new SelfCustodialTxError(`Attached PQ v2 envelope ${expectedPol} lane has unexpected or missing fields.`);
  }
  const coord = validateAttachedCoordinate(lane.coord);
  if (coord.pol !== expectedPol) {
    throw new SelfCustodialTxError(`Attached PQ v2 envelope ${expectedPol} lane polarisation mismatch.`);
  }
  if (!isCanonicalB64u(lane.iv, V2_AES_GCM_IV_BYTES)) {
    throw new SelfCustodialTxError(`Invalid IV in attached PQ v2 envelope ${expectedPol} lane.`);
  }
  if (!isCanonicalB64u(lane.ciphertext, undefined, V2_AES_GCM_TAG_BYTES)) {
    throw new SelfCustodialTxError(`Invalid ciphertext in attached PQ v2 envelope ${expectedPol} lane.`);
  }
  return { coord, iv: lane.iv, ciphertext: lane.ciphertext };
}

/**
 * Structural check of an attached `WLS_PQ_ENVELOPE/2` (spec: docs/wls-pq-envelope-v2-spec.md),
 * restricted to outbound +k wallet memos. Mirrors the envelope library's own outer rules.
 */
function validateAttachedPqEnvelopeV2Structure(env: unknown): AttachedPqEnvelopeV2 {
  if (!isPlainObject(env)) {
    throw new SelfCustodialTxError("Attached pqEnvelope must be a JSON object.");
  }
  const expectedKeys = [
    "aeadScheme",
    "coordinate",
    "counter",
    "createdAt",
    "envelopeId",
    "epoch",
    "fromAddress",
    "hLane",
    "kdfScheme",
    "kemCiphertext",
    "kemScheme",
    "mode",
    "recipientKemKeyId",
    "schema",
    "senderEphemeralKemPublicKey",
    "senderPublicKey",
    "sessionId",
    "signature",
    "signingScheme",
    "toAddress",
    "vLane",
  ].join(",");
  if (Object.keys(env).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Attached PQ v2 pqEnvelope has unexpected or missing fields.");
  }
  if (env.schema !== PQ_ENVELOPE_V2_SCHEMA) {
    throw new SelfCustodialTxError("Unsupported attached pqEnvelope schema.");
  }
  if (
    env.signingScheme !== SELF_CUSTODIAL_SCHEME ||
    env.kemScheme !== PQ_V2_KEM_SCHEME ||
    env.aeadScheme !== PQ_AEAD_SCHEME ||
    env.kdfScheme !== PQ_KDF_SCHEME
  ) {
    throw new SelfCustodialTxError("Unsupported cryptographic scheme in attached PQ v2 pqEnvelope.");
  }
  if (env.mode !== "oneshot" && env.mode !== "ratchet") {
    throw new SelfCustodialTxError('Attached pqEnvelope mode must be "oneshot" or "ratchet".');
  }
  if (typeof env.sessionId !== "string" || !SESSION_ID_RE.test(env.sessionId)) {
    throw new SelfCustodialTxError("Invalid sessionId in attached pqEnvelope.");
  }
  if (typeof env.epoch !== "number" || !Number.isSafeInteger(env.epoch) || env.epoch < 0) {
    throw new SelfCustodialTxError("Invalid epoch in attached pqEnvelope.");
  }
  if (typeof env.counter !== "number" || !Number.isSafeInteger(env.counter) || env.counter < 0) {
    throw new SelfCustodialTxError("Invalid counter in attached pqEnvelope.");
  }
  if (typeof env.fromAddress !== "string" || !DEVICE_ADDR_RE.test(env.fromAddress)) {
    throw new SelfCustodialTxError("Invalid fromAddress in attached pqEnvelope.");
  }
  if (typeof env.toAddress !== "string" || !DEVICE_ADDR_RE.test(env.toAddress)) {
    throw new SelfCustodialTxError("Invalid toAddress in attached pqEnvelope.");
  }
  if (!isCanonicalB64u(env.senderPublicKey, V2_MLDSA_PUBLIC_KEY_BYTES)) {
    throw new SelfCustodialTxError("Invalid senderPublicKey in attached PQ v2 pqEnvelope.");
  }
  if (env.senderEphemeralKemPublicKey !== null && !isCanonicalB64u(env.senderEphemeralKemPublicKey, V2_XWING_PUBLIC_KEY_BYTES)) {
    throw new SelfCustodialTxError("Invalid senderEphemeralKemPublicKey in attached PQ v2 pqEnvelope.");
  }
  if (typeof env.recipientKemKeyId !== "string" || !HEX64_RE.test(env.recipientKemKeyId)) {
    throw new SelfCustodialTxError("Invalid recipientKemKeyId in attached pqEnvelope.");
  }
  if (env.kemCiphertext !== null && !isCanonicalB64u(env.kemCiphertext, V2_XWING_CIPHERTEXT_BYTES)) {
    throw new SelfCustodialTxError("Invalid kemCiphertext in attached PQ v2 pqEnvelope.");
  }
  if (!isIsoUtc(env.createdAt)) {
    throw new SelfCustodialTxError("Invalid createdAt timestamp in attached pqEnvelope.");
  }
  const coordinate = validateAttachedCoordinate(env.coordinate);
  if (coordinate.dir !== "+k") {
    throw new SelfCustodialTxError('Attached wallet pqEnvelope must use outbound propagation direction "+k".');
  }
  if (coordinate.pol !== "H") {
    throw new SelfCustodialTxError('Attached PQ v2 pqEnvelope must use coordinate pol "H".');
  }
  if (env.mode === "oneshot") {
    if (env.kemCiphertext === null) {
      throw new SelfCustodialTxError("Oneshot attached PQ v2 pqEnvelope must include kemCiphertext.");
    }
    if (env.senderEphemeralKemPublicKey !== null || env.epoch !== 0 || env.counter !== 0) {
      throw new SelfCustodialTxError("Oneshot attached PQ v2 pqEnvelope must use epoch 0, counter 0 and no ephemeral key.");
    }
  }
  const vLane = validateAttachedLaneV2(env.vLane, "V");
  const hLane = validateAttachedLaneV2(env.hLane, "H");
  if (
    vLane.coord.wdm !== coordinate.wdm ||
    vLane.coord.oam !== coordinate.oam ||
    vLane.coord.dir !== coordinate.dir ||
    hLane.coord.wdm !== coordinate.wdm ||
    hLane.coord.oam !== coordinate.oam ||
    hLane.coord.dir !== coordinate.dir
  ) {
    throw new SelfCustodialTxError("Attached pqEnvelope lane coordinates do not match envelope coordinate.");
  }
  if (typeof env.envelopeId !== "string" || !HEX64_RE.test(env.envelopeId)) {
    throw new SelfCustodialTxError("Invalid envelopeId in attached pqEnvelope.");
  }
  if (!isCanonicalB64u(env.signature, V2_MLDSA_SIGNATURE_BYTES)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 signature in attached PQ v2 pqEnvelope.");
  }
  return {
    schema: PQ_ENVELOPE_V2_SCHEMA,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: PQ_V2_KEM_SCHEME,
    aeadScheme: PQ_AEAD_SCHEME,
    kdfScheme: PQ_KDF_SCHEME,
    mode: env.mode,
    sessionId: env.sessionId,
    epoch: env.epoch,
    counter: env.counter,
    fromAddress: env.fromAddress,
    toAddress: env.toAddress,
    senderPublicKey: env.senderPublicKey,
    senderEphemeralKemPublicKey: env.senderEphemeralKemPublicKey,
    recipientKemKeyId: env.recipientKemKeyId,
    kemCiphertext: env.kemCiphertext,
    coordinate,
    vLane,
    hLane,
    createdAt: env.createdAt,
    envelopeId: env.envelopeId,
    signature: env.signature,
  };
}

async function verifyAttachedPqEnvelopeV2Outer(
  env: AttachedPqEnvelopeV2,
  tx: { fromAddress: string; toAddress: string; publicKey: string; payloadHash: string | null },
): Promise<VerifiedAttachedPqEnvelope> {
  const senderPublicKeyHex = toHex(fromBase64UrlStrict(env.senderPublicKey, "senderPublicKey"));
  if (env.fromAddress !== tx.fromAddress || senderPublicKeyHex !== tx.publicKey) {
    throw new SelfCustodialTxError("Attached pqEnvelope sender does not match transaction signer.");
  }
  if (env.toAddress !== tx.toAddress) {
    throw new SelfCustodialTxError("Attached pqEnvelope recipient does not match transaction toAddress.");
  }
  if (tx.payloadHash !== env.envelopeId) {
    throw new SelfCustodialTxError("Transaction payloadHash must equal attached pqEnvelope.envelopeId.");
  }
  const { envelopeId, signature, ...unsignedEnv } = env;
  const canonicalPayload = portableCanonical([PQ_ENVELOPE_V2_SIGN_DOMAIN, unsignedEnv]);
  const expectedEnvelopeId = await portableDigest(canonicalPayload);
  if (expectedEnvelopeId !== envelopeId) {
    throw new SelfCustodialTxError("Attached pqEnvelope envelopeId does not match canonical body.");
  }
  let validSig = false;
  try {
    validSig = ml_dsa65.verify(
      fromBase64UrlStrict(signature, "signature"),
      utf8.encode(canonicalPayload),
      fromHex(senderPublicKeyHex),
    );
  } catch {
    validSig = false;
  }
  if (!validSig) {
    throw new SelfCustodialTxError("Attached pqEnvelope ML-DSA-65 signature verification failed.");
  }
  return {
    version: 2,
    envelopeId,
    mode: env.mode,
    sessionId: env.sessionId,
    epoch: env.epoch,
    counter: env.counter,
    recipientKemKeyId: env.recipientKemKeyId,
    coordinate: env.coordinate,
    createdAt: env.createdAt,
  };
}

/** Validates an attached memo envelope for the given intent schema (`/1` ↔ envelope v1, `/2` ↔ envelope v2). */
function validateAttachedForSchema(
  schema: SelfCustodialTxSchema,
  env: unknown,
): AttachedPqEnvelope | AttachedPqEnvelopeV2 {
  const envSchema = isPlainObject(env) ? env.schema : undefined;
  if (schema === SELF_CUSTODIAL_TX_V2_SCHEMA) {
    if (envSchema === PQ_ENVELOPE_SCHEMA) {
      throw new SelfCustodialTxError("WLS_SELF_CUSTODIAL_TX/2 intents carry WLS_PQ_ENVELOPE/2 memos only; use /1 for a version 1 memo.");
    }
    return validateAttachedPqEnvelopeV2Structure(env);
  }
  if (envSchema === PQ_ENVELOPE_V2_SCHEMA) {
    throw new SelfCustodialTxError("A WLS_PQ_ENVELOPE/2 memo requires a WLS_SELF_CUSTODIAL_TX/2 intent.");
  }
  return validateAttachedPqEnvelopeStructure(env);
}

function verifyAttachedOuter(
  env: AttachedPqEnvelope | AttachedPqEnvelopeV2,
  tx: { fromAddress: string; toAddress: string; publicKey: string; payloadHash: string | null },
): Promise<VerifiedAttachedPqEnvelope> {
  return env.schema === PQ_ENVELOPE_V2_SCHEMA
    ? verifyAttachedPqEnvelopeV2Outer(env, tx)
    : verifyAttachedPqEnvelopeOuter(env, tx);
}

function validateUnsignedFields(u: unknown): UnsignedSelfCustodialTx {
  if (!isPlainObject(u)) {
    throw new SelfCustodialTxError("Transaction payload must be a JSON object.");
  }
  const hasPqEnvelope = Object.prototype.hasOwnProperty.call(u, "pqEnvelope") && u.pqEnvelope !== undefined;
  const baseKeys = [
    "amountSats",
    "createdAt",
    "custody",
    "expiresAt",
    "fromAddress",
    "kind",
    "nonce",
    "payloadHash",
    "publicKey",
    "schema",
    "scheme",
    "toAddress",
  ];
  const expectedKeys = (hasPqEnvelope ? [...baseKeys, "pqEnvelope"].sort() : baseKeys).join(",");
  if (Object.keys(u).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Transaction has unexpected or missing fields (only address-only fields are allowed).");
  }
  if (u.schema !== SELF_CUSTODIAL_TX_SCHEMA && u.schema !== SELF_CUSTODIAL_TX_V2_SCHEMA) {
    throw new SelfCustodialTxError("Unsupported transaction schema.");
  }
  const schema: SelfCustodialTxSchema = u.schema;
  if (schema === SELF_CUSTODIAL_TX_V2_SCHEMA && !hasPqEnvelope) {
    throw new SelfCustodialTxError("WLS_SELF_CUSTODIAL_TX/2 intents must carry a WLS_PQ_ENVELOPE/2 memo; use /1 otherwise.");
  }
  if (typeof u.kind !== "string" || !(SELF_CUSTODIAL_TX_KINDS as readonly string[]).includes(u.kind)) {
    throw new SelfCustodialTxError("Unsupported transaction kind.");
  }
  if (typeof u.fromAddress !== "string" || !DEVICE_ADDR_RE.test(u.fromAddress)) {
    throw new SelfCustodialTxError("Invalid sender wls1 device address.");
  }
  if (typeof u.toAddress !== "string" || !RECIPIENT_ADDR_RE.test(u.toAddress)) {
    throw new SelfCustodialTxError("Recipient must be a valid wallet address (no names, emails, or wave addresses).");
  }
  if (typeof u.amountSats !== "string" || !SATS_INT_RE.test(u.amountSats)) {
    throw new SelfCustodialTxError("amountSats must be a non-negative integer string.");
  }
  const amount = BigInt(u.amountSats);
  if (amount > MAX_AMOUNT_SATS) {
    throw new SelfCustodialTxError("amountSats exceeds maximum protocol limit.");
  }
  if (u.kind !== "transfer_intent" && amount !== 0n) {
    throw new SelfCustodialTxError("Non-transfer intents must set amountSats to \"0\".");
  }
  if (typeof u.nonce !== "number" || !Number.isSafeInteger(u.nonce) || u.nonce < 0) {
    throw new SelfCustodialTxError("nonce must be a non-negative safe integer.");
  }
  if (!isIsoUtc(u.createdAt) || !isIsoUtc(u.expiresAt)) {
    throw new SelfCustodialTxError("createdAt and expiresAt must be canonical ISO-8601 UTC timestamps.");
  }
  const createdMs = Date.parse(u.createdAt);
  const expiresMs = Date.parse(u.expiresAt);
  if (expiresMs <= createdMs) {
    throw new SelfCustodialTxError("expiresAt must be strictly after createdAt.");
  }
  if (expiresMs - createdMs > MAX_TX_TTL_MS) {
    throw new SelfCustodialTxError("Transaction TTL cannot exceed 7 days.");
  }
  if (u.payloadHash !== null && (typeof u.payloadHash !== "string" || !HEX64_RE.test(u.payloadHash))) {
    throw new SelfCustodialTxError("payloadHash must be null or a 64-character lowercase SHA-256 hex digest.");
  }
  if (u.scheme !== SELF_CUSTODIAL_SCHEME) {
    throw new SelfCustodialTxError("Unsupported signature scheme.");
  }
  if (u.custody !== SELF_CUSTODIAL_CUSTODY) {
    throw new SelfCustodialTxError("Envelope must declare device_self_custodial custody.");
  }
  if (typeof u.publicKey !== "string" || !PUBKEY_HEX_RE.test(u.publicKey)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 public key.");
  }
  if (hasPqEnvelope) {
    const validatedEnv = validateAttachedForSchema(schema, u.pqEnvelope);
    return {
      schema,
      kind: u.kind as SelfCustodialTxKind,
      fromAddress: u.fromAddress,
      toAddress: u.toAddress,
      amountSats: u.amountSats,
      nonce: u.nonce,
      createdAt: u.createdAt,
      expiresAt: u.expiresAt,
      payloadHash: u.payloadHash,
      scheme: SELF_CUSTODIAL_SCHEME,
      custody: SELF_CUSTODIAL_CUSTODY,
      publicKey: u.publicKey,
      pqEnvelope: validatedEnv,
    };
  }
  return u as unknown as UnsignedSelfCustodialTx;
}

/** Signs a wallet-address-only transaction intent locally on the user's device. */
export async function signSelfCustodialTx(
  input: {
    kind: SelfCustodialTxKind;
    toAddress: string;
    amountSats?: string;
    nonce: number;
    payloadHash?: string | null;
    pqEnvelope?: AttachedPqEnvelope | AttachedPqEnvelopeV2 | null;
    ttlSeconds?: number;
    createdAt?: string;
  },
  identity: Pick<DeviceIdentity, "address" | "publicKey" | "secretKey">,
): Promise<SignedSelfCustodialTx> {
  if (!SECRET_KEY_HEX_RE.test(identity.secretKey)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 secret key.");
  }
  const derivedAddr = await deriveDeviceAddress(identity.publicKey);
  if (derivedAddr !== identity.address) {
    throw new SelfCustodialTxError("Device identity address does not match its public key.");
  }
  const createdAt = input.createdAt ?? new Date().toISOString();
  const ttlMs = Math.min(Math.max(60, Math.floor(input.ttlSeconds ?? 3600)), MAX_TX_TTL_MS / 1000) * 1000;
  const expiresAt = new Date(Date.parse(createdAt) + ttlMs).toISOString();

  const trimmedTo = input.toAddress.trim();
  const hasPq = input.pqEnvelope !== undefined && input.pqEnvelope !== null;
  // The intent version follows the memo: a WLS_PQ_ENVELOPE/2 memo needs a /2 intent;
  // no memo or a v1 memo keeps the unchanged /1 intent.
  const schema: SelfCustodialTxSchema =
    hasPq && isPlainObject(input.pqEnvelope) && input.pqEnvelope.schema === PQ_ENVELOPE_V2_SCHEMA
      ? SELF_CUSTODIAL_TX_V2_SCHEMA
      : SELF_CUSTODIAL_TX_SCHEMA;
  let resolvedPayloadHash = input.payloadHash ?? null;
  if (hasPq) {
    const validatedEnv = validateAttachedForSchema(schema, input.pqEnvelope);
    if (resolvedPayloadHash !== null && resolvedPayloadHash !== validatedEnv.envelopeId) {
      throw new SelfCustodialTxError("payloadHash must match pqEnvelope.envelopeId when pqEnvelope is attached.");
    }
    resolvedPayloadHash = validatedEnv.envelopeId;
    await verifyAttachedOuter(validatedEnv, {
      fromAddress: derivedAddr,
      toAddress: trimmedTo,
      publicKey: identity.publicKey,
      payloadHash: resolvedPayloadHash,
    });
  }

  const rawUnsigned: Record<string, unknown> = {
    schema,
    kind: input.kind,
    fromAddress: derivedAddr,
    toAddress: trimmedTo,
    amountSats: input.amountSats ?? "0",
    nonce: input.nonce,
    createdAt,
    expiresAt,
    payloadHash: resolvedPayloadHash,
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: identity.publicKey,
  };
  if (hasPq) {
    rawUnsigned.pqEnvelope = input.pqEnvelope;
  }

  const unsigned = validateUnsignedFields(rawUnsigned);

  const msg = txSigningBytes(unsigned);
  const sigBytes = ml_dsa65.sign(msg, fromHex(identity.secretKey));
  const txId = await computeSelfCustodialTxId(unsigned);

  const signed: SignedSelfCustodialTx = {
    ...unsigned,
    txId,
    signature: toHex(sigBytes),
  };
  const maxBytes = hasPq ? MAX_TX_ENVELOPE_WITH_PQ_BYTES : MAX_TX_ENVELOPE_BYTES;
  if (utf8.encode(JSON.stringify(signed)).length > maxBytes) {
    throw new SelfCustodialTxError("Signed transaction envelope exceeds maximum byte size.");
  }
  return signed;
}

/**
 * Verifies a self-custodial transaction envelope 100% offline.
 * Safe for both browser/phone clients and standalone community relays.
 */
export async function verifySelfCustodialTx(
  envelope: unknown,
  options?: { nowMs?: number; ignoreExpiry?: boolean },
): Promise<VerifiedSelfCustodialTx> {
  if (!isPlainObject(envelope)) {
    throw new SelfCustodialTxError("Signed envelope must be a JSON object.");
  }
  const hasPq = Object.prototype.hasOwnProperty.call(envelope, "pqEnvelope") && envelope.pqEnvelope !== undefined;
  const maxBytes = hasPq ? MAX_TX_ENVELOPE_WITH_PQ_BYTES : MAX_TX_ENVELOPE_BYTES;
  const serializedLen = utf8.encode(JSON.stringify(envelope)).length;
  if (serializedLen > maxBytes) {
    throw new SelfCustodialTxError("Signed transaction envelope exceeds maximum byte size.");
  }
  const { txId, signature, ...rest } = envelope;
  const unsigned = validateUnsignedFields(rest);

  if (typeof txId !== "string" || !HEX64_RE.test(txId)) {
    throw new SelfCustodialTxError("Invalid txId format.");
  }
  if (typeof signature !== "string" || !SIG_HEX_RE.test(signature)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 signature length or encoding.");
  }

  const [derivedAddress, expectedTxId, signerKeyId] = await Promise.all([
    deriveDeviceAddress(unsigned.publicKey),
    computeSelfCustodialTxId(unsigned),
    computeDeviceKeyId(unsigned.publicKey),
  ]);

  if (derivedAddress !== unsigned.fromAddress) {
    throw new SelfCustodialTxError("fromAddress does not match the embedded ML-DSA-65 public key.");
  }
  if (expectedTxId !== txId) {
    throw new SelfCustodialTxError("txId does not match the canonical unsigned transaction payload.");
  }

  if (!options?.ignoreExpiry) {
    const now = options?.nowMs ?? Date.now();
    if (now > Date.parse(unsigned.expiresAt)) {
      throw new SelfCustodialTxError("Transaction intent has expired.");
    }
  }

  let validSig = false;
  try {
    validSig = ml_dsa65.verify(
      fromHex(signature),
      txSigningBytes(unsigned),
      fromHex(unsigned.publicKey),
    );
  } catch {
    validSig = false;
  }
  if (!validSig) {
    throw new SelfCustodialTxError("ML-DSA-65 signature verification failed.");
  }

  let verifiedPqEnvelope: VerifiedAttachedPqEnvelope | null = null;
  if (unsigned.pqEnvelope) {
    verifiedPqEnvelope = await verifyAttachedOuter(unsigned.pqEnvelope, {
      fromAddress: unsigned.fromAddress,
      toAddress: unsigned.toAddress,
      publicKey: unsigned.publicKey,
      payloadHash: unsigned.payloadHash,
    });
  }

  return {
    ok: true,
    schema: unsigned.schema,
    txId,
    kind: unsigned.kind,
    fromAddress: unsigned.fromAddress,
    toAddress: unsigned.toAddress,
    amountSats: unsigned.amountSats,
    nonce: unsigned.nonce,
    signerKeyId,
    custody: SELF_CUSTODIAL_CUSTODY,
    scheme: SELF_CUSTODIAL_SCHEME,
    createdAt: unsigned.createdAt,
    expiresAt: unsigned.expiresAt,
    payloadHash: unsigned.payloadHash,
    pqEnvelope: verifiedPqEnvelope,
    verifiedOffline: true,
  };
}

/** Validates a 4D Ψ(wdm, oam, pol, dir) coordinate strictly. */
export function validatePsiCoordinate(coord: unknown): WlsPsiCoordinate {
  if (!isPlainObject(coord)) {
    throw new SelfCustodialTxError("Ψ coordinate must be an object.");
  }
  if (Object.keys(coord).sort().join(",") !== "dir,oam,pol,wdm") {
    throw new SelfCustodialTxError("Ψ coordinate must contain exactly wdm, oam, pol, and dir.");
  }
  if (typeof coord.wdm !== "number" || !Number.isSafeInteger(coord.wdm) || coord.wdm < 0 || coord.wdm >= WDM_CHANNELS) {
    throw new SelfCustodialTxError(`WDM channel must be an integer between 0 and ${WDM_CHANNELS - 1}.`);
  }
  if (typeof coord.oam !== "number" || !Number.isSafeInteger(coord.oam) || coord.oam < 0 || coord.oam >= OAM_MODES) {
    throw new SelfCustodialTxError(`OAM mode must be an integer between 0 and ${OAM_MODES - 1}.`);
  }
  if (coord.pol !== "H" && coord.pol !== "V") {
    throw new SelfCustodialTxError('Polarisation (pol) must be "H" or "V".');
  }
  if (coord.dir !== "+k" && coord.dir !== "-k") {
    throw new SelfCustodialTxError('Propagation direction (dir) must be "+k" or "-k".');
  }
  return {
    wdm: coord.wdm,
    oam: coord.oam,
    pol: coord.pol,
    dir: coord.dir,
  };
}

/** Derives a deterministic default Ψ(wdm, oam, pol, dir) coordinate from a wls1 device address. */
export function deriveDefaultPsiCoordinate(
  address: string,
  overrides?: Partial<WlsPsiCoordinate>,
): WlsPsiCoordinate {
  if (typeof address !== "string" || !DEVICE_ADDR_RE.test(address)) {
    throw new SelfCustodialTxError("Invalid wls1 device address for Ψ coordinate derivation.");
  }
  const defaultWdm = Number.parseInt(address.slice(4, 6), 16) % WDM_CHANNELS;
  const defaultOam = Number.parseInt(address.slice(6, 8), 16) % OAM_MODES;
  return validatePsiCoordinate({
    wdm: overrides?.wdm ?? defaultWdm,
    oam: overrides?.oam ?? defaultOam,
    pol: overrides?.pol ?? "H",
    dir: overrides?.dir ?? "+k",
  });
}

/** Formats a canonical Ψ(wdm,oam,pol,dir) coordinate label. */
export function formatPsiCoordinate(coord: WlsPsiCoordinate): string {
  const c = validatePsiCoordinate(coord);
  return `Ψ(${c.wdm},${c.oam},${c.pol},${c.dir})`;
}

async function hkdfSha256Bytes(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  lengthBytes: number,
): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: utf8.encode(info) as BufferSource,
    },
    baseKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return toHex(new Uint8Array(digest));
}

async function aesGcmEncryptWithAad(
  keyBytes: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<{ ivHex: string; ciphertextHex: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    key,
    plaintext as BufferSource,
  );
  return {
    ivHex: toHex(iv),
    ciphertextHex: toHex(new Uint8Array(cipherBuf)),
  };
}

async function aesGcmDecryptWithAad(
  keyBytes: Uint8Array,
  ivHex: string,
  ciphertextHex: string,
  aad: Uint8Array,
  errorMessage: string,
): Promise<Uint8Array> {
  if (!IV_HEX_RE.test(ivHex) || !EVEN_HEX_RE.test(ciphertextHex) || ciphertextHex.length < 32) {
    throw new SelfCustodialTxError(errorMessage);
  }
  const iv = fromHex(ivHex);
  const ciphertext = fromHex(ciphertextHex);
  const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
      key,
      ciphertext as BufferSource,
    );
    return new Uint8Array(plainBuf);
  } catch {
    throw new SelfCustodialTxError(errorMessage);
  }
}

function validateEncryptedLane(
  lane: unknown,
  expectedCoord: WlsPsiCoordinate,
  label: string,
): WlsPsiEncryptedLane {
  if (!isPlainObject(lane) || Object.keys(lane).sort().join(",") !== "ciphertextHex,coord,ivHex") {
    throw new SelfCustodialTxError(`Invalid ${label} structure.`);
  }
  const coord = validatePsiCoordinate(lane.coord);
  if (
    coord.wdm !== expectedCoord.wdm ||
    coord.oam !== expectedCoord.oam ||
    coord.pol !== expectedCoord.pol ||
    coord.dir !== expectedCoord.dir
  ) {
    throw new SelfCustodialTxError(`${label} Ψ coordinate does not match envelope coordinate binding.`);
  }
  if (typeof lane.ivHex !== "string" || !IV_HEX_RE.test(lane.ivHex)) {
    throw new SelfCustodialTxError(`Invalid ${label} AES-256-GCM IV.`);
  }
  if (typeof lane.ciphertextHex !== "string" || !EVEN_HEX_RE.test(lane.ciphertextHex) || lane.ciphertextHex.length < 32) {
    throw new SelfCustodialTxError(`Invalid ${label} AES-256-GCM ciphertext.`);
  }
  return {
    coord,
    ivHex: lane.ivHex,
    ciphertextHex: lane.ciphertextHex,
  };
}

/** Deterministic ML-KEM-768 key fingerprint: SHA-256 of the lowercase hex ML-KEM-768 public key. */
export async function computeDeviceKemKeyId(kemPublicKeyHex: string): Promise<string> {
  if (!KEM_PUBKEY_HEX_RE.test(kemPublicKeyHex)) {
    throw new SelfCustodialTxError("Invalid ML-KEM-768 public key length or encoding.");
  }
  return portableDigest(kemPublicKeyHex);
}

function signPqDeviceBundleBinding(params: {
  address: string;
  signerKeyId: string;
  kemKeyId: string;
  publicKey: string;
  kemPublicKey: string;
  createdAt: string;
  secretKey: string;
}): string {
  const unsignedBundle = {
    schema: "WLS_PQ_DEVICE_BUNDLE/1",
    address: params.address,
    signerKeyId: params.signerKeyId,
    kemKeyId: params.kemKeyId,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: params.publicKey,
    kemPublicKey: params.kemPublicKey,
    createdAt: params.createdAt,
  };
  const msg = utf8.encode(portableCanonical(["NEXUS-WLS-PQ-BUNDLE-V1", unsignedBundle]));
  return toHex(ml_dsa65.sign(msg, fromHex(params.secretKey)));
}

/**
 * Ensures a device identity carries paired ML-DSA-65 + ML-KEM-768 keys and an
 * authenticated ML-DSA-65 bundle binding. Existing KEM keys are validated and preserved.
 */
export async function ensureDeviceKemIdentity(
  identity: DeviceIdentity,
  kemSeed?: Uint8Array,
): Promise<PairedDeviceIdentity> {
  if (!PUBKEY_HEX_RE.test(identity.publicKey) || !SECRET_KEY_HEX_RE.test(identity.secretKey)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 device identity.");
  }
  const [derivedAddress, derivedSignerKeyId] = await Promise.all([
    deriveDeviceAddress(identity.publicKey),
    computeDeviceKeyId(identity.publicKey),
  ]);
  if (derivedAddress !== identity.address) {
    throw new SelfCustodialTxError("Device identity address does not match its ML-DSA-65 public key.");
  }

  let kemPublicKey = identity.kemPublicKey;
  let kemSecretKey = identity.kemSecretKey;

  if (kemPublicKey !== undefined || kemSecretKey !== undefined) {
    if (
      typeof kemPublicKey !== "string" ||
      !KEM_PUBKEY_HEX_RE.test(kemPublicKey) ||
      typeof kemSecretKey !== "string" ||
      !KEM_SECRET_HEX_RE.test(kemSecretKey)
    ) {
      throw new SelfCustodialTxError("Invalid paired ML-KEM-768 key material on device identity.");
    }
  } else {
    let kemEntropy: Uint8Array;
    if (kemSeed !== undefined) {
      if (!(kemSeed instanceof Uint8Array) || kemSeed.length !== 64) {
        throw new SelfCustodialTxError("ML-KEM-768 seed must be exactly 64 bytes.");
      }
      kemEntropy = kemSeed;
    } else {
      kemEntropy = new Uint8Array(64);
      crypto.getRandomValues(kemEntropy);
    }
    const kemPair = ml_kem768.keygen(kemEntropy);
    kemPublicKey = toHex(kemPair.publicKey);
    kemSecretKey = toHex(kemPair.secretKey);
  }

  const kemKeyId = await computeDeviceKemKeyId(kemPublicKey);
  const createdAt = isIsoUtc(identity.createdAt) ? identity.createdAt : new Date().toISOString();
  const bundleSignature =
    typeof identity.bundleSignature === "string" && SIG_HEX_RE.test(identity.bundleSignature)
      ? identity.bundleSignature
      : signPqDeviceBundleBinding({
          address: derivedAddress,
          signerKeyId: derivedSignerKeyId,
          kemKeyId,
          publicKey: identity.publicKey,
          kemPublicKey,
          createdAt,
          secretKey: identity.secretKey,
        });

  return {
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    address: derivedAddress,
    signerKeyId: derivedSignerKeyId,
    publicKey: identity.publicKey,
    secretKey: identity.secretKey,
    createdAt,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    kemKeyId,
    kemPublicKey,
    kemSecretKey,
    bundleSignature,
  };
}

/** Extracts the shareable `WLS_PQ_DEVICE_BUNDLE/1` public bundle (never includes secret keys). */
export function exportDevicePqPublicBundle(identity: PairedDeviceIdentity): DevicePqPublicBundle {
  return {
    schema: SELF_CUSTODIAL_DEVICE_BUNDLE_SCHEMA,
    address: identity.address,
    signerKeyId: identity.signerKeyId,
    kemKeyId: identity.kemKeyId,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: identity.publicKey,
    kemPublicKey: identity.kemPublicKey,
    createdAt: identity.createdAt,
    bundleSignature: identity.bundleSignature,
  };
}

/**
 * Verifies a shareable `WLS_PQ_DEVICE_BUNDLE/1` public bundle offline:
 * exact schema/key set, address derivation, key IDs, and ML-DSA-65 `bundleSignature`
 * binding the ML-KEM-768 public key to the device address.
 */
export async function verifyDevicePqPublicBundle(
  bundle: unknown,
): Promise<{ ok: true; bundle: DevicePqPublicBundle }> {
  if (!isPlainObject(bundle)) {
    throw new SelfCustodialTxError("Recipient PQ public bundle must be a JSON object.");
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
    throw new SelfCustodialTxError("Recipient PQ public bundle has unexpected or missing fields.");
  }
  if (bundle.schema !== SELF_CUSTODIAL_DEVICE_BUNDLE_SCHEMA) {
    throw new SelfCustodialTxError("Unsupported recipient PQ public bundle schema.");
  }
  if (bundle.signingScheme !== SELF_CUSTODIAL_SCHEME || bundle.kemScheme !== SELF_CUSTODIAL_KEM_SCHEME) {
    throw new SelfCustodialTxError("Unsupported cryptographic suite in recipient PQ public bundle.");
  }
  if (bundle.custody !== SELF_CUSTODIAL_CUSTODY) {
    throw new SelfCustodialTxError("Recipient PQ public bundle must declare device_self_custodial custody.");
  }
  if (
    typeof bundle.address !== "string" ||
    !DEVICE_ADDR_RE.test(bundle.address) ||
    typeof bundle.signerKeyId !== "string" ||
    !HEX64_RE.test(bundle.signerKeyId) ||
    typeof bundle.kemKeyId !== "string" ||
    !HEX64_RE.test(bundle.kemKeyId) ||
    typeof bundle.publicKey !== "string" ||
    !PUBKEY_HEX_RE.test(bundle.publicKey) ||
    typeof bundle.kemPublicKey !== "string" ||
    !KEM_PUBKEY_HEX_RE.test(bundle.kemPublicKey) ||
    typeof bundle.bundleSignature !== "string" ||
    !SIG_HEX_RE.test(bundle.bundleSignature) ||
    !isIsoUtc(bundle.createdAt)
  ) {
    throw new SelfCustodialTxError("Invalid field encoding in recipient PQ public bundle.");
  }

  const [derivedAddress, derivedSignerKeyId, derivedKemKeyId] = await Promise.all([
    deriveDeviceAddress(bundle.publicKey),
    computeDeviceKeyId(bundle.publicKey),
    computeDeviceKemKeyId(bundle.kemPublicKey),
  ]);
  if (bundle.address !== derivedAddress) {
    throw new SelfCustodialTxError("Recipient PQ bundle address does not match its ML-DSA-65 public key.");
  }
  if (bundle.signerKeyId !== derivedSignerKeyId) {
    throw new SelfCustodialTxError("Recipient PQ bundle signerKeyId does not match its ML-DSA-65 public key.");
  }
  if (bundle.kemKeyId !== derivedKemKeyId) {
    throw new SelfCustodialTxError("Recipient PQ bundle kemKeyId does not match its ML-KEM-768 public key.");
  }

  const unsignedBundle = {
    schema: SELF_CUSTODIAL_DEVICE_BUNDLE_SCHEMA,
    address: derivedAddress,
    signerKeyId: derivedSignerKeyId,
    kemKeyId: derivedKemKeyId,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    publicKey: bundle.publicKey,
    kemPublicKey: bundle.kemPublicKey,
    createdAt: bundle.createdAt,
  };
  let sigValid = false;
  try {
    sigValid = ml_dsa65.verify(
      fromHex(bundle.bundleSignature),
      utf8.encode(portableCanonical(["NEXUS-WLS-PQ-BUNDLE-V1", unsignedBundle])),
      fromHex(bundle.publicKey),
    );
  } catch {
    sigValid = false;
  }
  if (!sigValid) {
    throw new SelfCustodialTxError(
      "Recipient PQ bundle ML-DSA-65 signature verification failed: ML-KEM-768 public key is not authenticated.",
    );
  }

  return {
    ok: true,
    bundle: {
      ...unsignedBundle,
      bundleSignature: bundle.bundleSignature,
    },
  };
}

function backupV2SigningBytes(unsigned: UnsignedEncryptedPqDeviceKeyBackup): Uint8Array {
  return utf8.encode(portableCanonical([SELF_CUSTODIAL_BACKUP_SIGN_DOMAIN, unsigned]));
}

function buildBackupLaneAad(params: {
  lane: WlsPsiPolarisation;
  address: string;
  signerKeyId: string;
  kemKeyId: string;
  iterations: number;
  saltHex: string;
  coordinate: WlsPsiCoordinate;
  laneCoord: WlsPsiCoordinate;
  vLaneCommitment?: { ivHex: string; ciphertextHex: string };
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_BACKUP_AAD_DOMAIN,
      SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      params.lane,
      params.address,
      params.signerKeyId,
      params.kemKeyId,
      params.iterations,
      params.saltHex,
      params.coordinate,
      params.laneCoord,
      params.vLaneCommitment ?? null,
    ]),
  );
}

/**
 * Encrypts a paired ML-DSA-65 + ML-KEM-768 device identity into a versioned,
 * Ψ-coordinate-bound post-quantum `.wlskey.json` envelope (`WLS_DEVICE_KEY_BACKUP/2`,
 * using the `WLS_PQ_ENVELOPE/1` H/V lane architecture).
 */
export async function encryptDeviceKeyBackup(
  identity: Pick<
    DeviceIdentity,
    "address" | "signerKeyId" | "publicKey" | "secretKey" | "createdAt" | "kemPublicKey" | "kemSecretKey" | "kemKeyId" | "bundleSignature"
  >,
  passphrase: string,
  options?: { coordinate?: Partial<WlsPsiCoordinate>; kemSeed?: Uint8Array },
): Promise<EncryptedPqDeviceKeyBackup> {
  if (typeof passphrase !== "string" || passphrase.length < 8) {
    throw new SelfCustodialTxError("Passphrase must be at least 8 characters to protect your local key backup.");
  }
  if (
    (identity.kemPublicKey !== undefined || identity.kemSecretKey !== undefined) &&
    (!identity.kemPublicKey || !identity.kemSecretKey || !KEM_PUBKEY_HEX_RE.test(identity.kemPublicKey) || !KEM_SECRET_HEX_RE.test(identity.kemSecretKey))
  ) {
    throw new SelfCustodialTxError("Invalid ML-KEM-768 keypair in device identity.");
  }
  const paired = await ensureDeviceKemIdentity(
    {
      scheme: SELF_CUSTODIAL_SCHEME,
      custody: SELF_CUSTODIAL_CUSTODY,
      ...identity,
    },
    options?.kemSeed,
  );
  const coordinate = deriveDefaultPsiCoordinate(paired.address, options?.coordinate);
  const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = toHex(salt);
  const iterations = 210_000;

  const baseKey = await crypto.subtle.importKey("raw", utf8.encode(passphrase) as BufferSource, "PBKDF2", false, ["deriveBits"]);
  const masterBits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    baseKey,
    256,
  );
  const masterKey = new Uint8Array(masterBits);
  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      paired.address,
      paired.signerKeyId,
      paired.kemKeyId,
      saltHex,
      coordinate.wdm,
      coordinate.oam,
      coordinate.dir,
    ]),
  );

  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(masterKey, hkdfSalt, "NEXUS-WLS-PQ-BACKUP-LANE-V-V2", 32),
    hkdfSha256Bytes(masterKey, hkdfSalt, "NEXUS-WLS-PQ-BACKUP-LANE-H-V2", 32),
  ]);

  try {
    const hPlaintext = utf8.encode(
      JSON.stringify({
        publicKey: paired.publicKey,
        secretKey: paired.secretKey,
        kemPublicKey: paired.kemPublicKey,
        kemSecretKey: paired.kemSecretKey,
        bundleSignature: paired.bundleSignature,
        createdAt: paired.createdAt,
      }),
    );
    const payloadSha256 = await sha256BytesHex(hPlaintext);
    const vPlaintext = utf8.encode(
      JSON.stringify({
        address: paired.address,
        signerKeyId: paired.signerKeyId,
        kemKeyId: paired.kemKeyId,
        payloadSha256,
        contentType: "application/vnd.wls.device-key-pair+json",
        coordinate,
        createdAt: paired.createdAt,
      }),
    );

    const vAad = buildBackupLaneAad({
      lane: "V",
      address: paired.address,
      signerKeyId: paired.signerKeyId,
      kemKeyId: paired.kemKeyId,
      iterations,
      saltHex,
      coordinate,
      laneCoord: vCoord,
    });
    const vEnc = await aesGcmEncryptWithAad(vKeyBytes, vPlaintext, vAad);
    const vLane: WlsPsiEncryptedLane = { coord: vCoord, ivHex: vEnc.ivHex, ciphertextHex: vEnc.ciphertextHex };

    const hAad = buildBackupLaneAad({
      lane: "H",
      address: paired.address,
      signerKeyId: paired.signerKeyId,
      kemKeyId: paired.kemKeyId,
      iterations,
      saltHex,
      coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: vLane.ivHex, ciphertextHex: vLane.ciphertextHex },
    });
    const hEnc = await aesGcmEncryptWithAad(hKeyBytes, hPlaintext, hAad);
    const hLane: WlsPsiEncryptedLane = { coord: hCoord, ivHex: hEnc.ivHex, ciphertextHex: hEnc.ciphertextHex };

    const unsigned: UnsignedEncryptedPqDeviceKeyBackup = {
      schema: SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
      envelopeFormat: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      signingScheme: SELF_CUSTODIAL_SCHEME,
      kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
      kdf: "PBKDF2-SHA256+HKDF-SHA256",
      iterations,
      cipher: "AES-256-GCM",
      address: paired.address,
      signerKeyId: paired.signerKeyId,
      kemKeyId: paired.kemKeyId,
      coordinate,
      saltHex,
      vLane,
      hLane,
      createdAt: paired.createdAt,
    };
    const signature = toHex(ml_dsa65.sign(backupV2SigningBytes(unsigned), fromHex(paired.secretKey)));

    return {
      ...unsigned,
      signature,
    };
  } finally {
    masterKey.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

async function decryptLegacyDeviceKeyBackupV1(
  backup: Record<string, unknown>,
  passphrase: string,
): Promise<DeviceIdentity> {
  if (
    backup.kdf !== "PBKDF2-SHA256" ||
    backup.cipher !== "AES-256-GCM" ||
    typeof backup.iterations !== "number" ||
    backup.iterations < 100_000 ||
    backup.iterations > 2_000_000 ||
    typeof backup.saltHex !== "string" ||
    typeof backup.ivHex !== "string" ||
    typeof backup.ciphertextHex !== "string"
  ) {
    throw new SelfCustodialTxError("Invalid key backup encryption parameters.");
  }
  const salt = fromHex(backup.saltHex);
  const iv = fromHex(backup.ivHex);
  const ciphertext = fromHex(backup.ciphertextHex);

  const baseKey = await crypto.subtle.importKey("raw", utf8.encode(passphrase) as BufferSource, "PBKDF2", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: backup.iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );

  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, aesKey, ciphertext as BufferSource);
  } catch {
    throw new SelfCustodialTxError("Wrong passphrase or corrupted key backup file.");
  }

  const parsed = JSON.parse(utf8Dec.decode(new Uint8Array(plainBuf))) as {
    publicKey?: string;
    secretKey?: string;
    createdAt?: string;
  };
  if (
    typeof parsed.publicKey !== "string" ||
    !PUBKEY_HEX_RE.test(parsed.publicKey) ||
    typeof parsed.secretKey !== "string" ||
    !SECRET_KEY_HEX_RE.test(parsed.secretKey)
  ) {
    throw new SelfCustodialTxError("Decrypted key backup is malformed.");
  }
  const [address, signerKeyId] = await Promise.all([
    deriveDeviceAddress(parsed.publicKey),
    computeDeviceKeyId(parsed.publicKey),
  ]);
  if (typeof backup.address === "string" && backup.address !== address) {
    throw new SelfCustodialTxError("Restored key does not match the backup address.");
  }
  return {
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
    address,
    signerKeyId,
    publicKey: parsed.publicKey,
    secretKey: parsed.secretKey,
    createdAt: isIsoUtc(parsed.createdAt) ? parsed.createdAt : new Date().toISOString(),
  };
}

async function decryptPqDeviceKeyBackupV2(
  backup: Record<string, unknown>,
  passphrase: string,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<PairedDeviceIdentity> {
  const expectedKeys = [
    "address",
    "cipher",
    "coordinate",
    "createdAt",
    "envelopeFormat",
    "hLane",
    "iterations",
    "kdf",
    "kemKeyId",
    "kemScheme",
    "saltHex",
    "schema",
    "signature",
    "signerKeyId",
    "signingScheme",
    "vLane",
  ].join(",");
  if (Object.keys(backup).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Post-quantum key backup has unexpected or missing fields.");
  }
  if (
    backup.envelopeFormat !== SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT ||
    backup.signingScheme !== SELF_CUSTODIAL_SCHEME ||
    backup.kemScheme !== SELF_CUSTODIAL_KEM_SCHEME ||
    backup.kdf !== "PBKDF2-SHA256+HKDF-SHA256" ||
    backup.cipher !== "AES-256-GCM" ||
    typeof backup.iterations !== "number" ||
    !Number.isSafeInteger(backup.iterations) ||
    backup.iterations < 100_000 ||
    backup.iterations > 2_000_000 ||
    typeof backup.address !== "string" ||
    !DEVICE_ADDR_RE.test(backup.address) ||
    typeof backup.signerKeyId !== "string" ||
    !HEX64_RE.test(backup.signerKeyId) ||
    typeof backup.kemKeyId !== "string" ||
    !HEX64_RE.test(backup.kemKeyId) ||
    typeof backup.saltHex !== "string" ||
    !/^[a-f0-9]{32}$/.test(backup.saltHex) ||
    typeof backup.signature !== "string" ||
    !SIG_HEX_RE.test(backup.signature) ||
    !isIsoUtc(backup.createdAt)
  ) {
    throw new SelfCustodialTxError("Invalid post-quantum key backup parameters.");
  }

  const coordinate = validatePsiCoordinate(backup.coordinate);
  if (options?.expectedCoordinate !== undefined) {
    const exp = validatePsiCoordinate(options.expectedCoordinate);
    if (
      coordinate.wdm !== exp.wdm ||
      coordinate.oam !== exp.oam ||
      coordinate.pol !== exp.pol ||
      coordinate.dir !== exp.dir
    ) {
      throw new SelfCustodialTxError("Backup Ψ coordinate does not match the expected coordinate.");
    }
  }
  const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };
  const vLane = validateEncryptedLane(backup.vLane, vCoord, "vLane");
  const hLane = validateEncryptedLane(backup.hLane, hCoord, "hLane");

  const salt = fromHex(backup.saltHex);
  const baseKey = await crypto.subtle.importKey("raw", utf8.encode(passphrase) as BufferSource, "PBKDF2", false, ["deriveBits"]);
  const masterBits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: backup.iterations, hash: "SHA-256" },
    baseKey,
    256,
  );
  const masterKey = new Uint8Array(masterBits);
  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      backup.address,
      backup.signerKeyId,
      backup.kemKeyId,
      backup.saltHex,
      coordinate.wdm,
      coordinate.oam,
      coordinate.dir,
    ]),
  );
  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(masterKey, hkdfSalt, "NEXUS-WLS-PQ-BACKUP-LANE-V-V2", 32),
    hkdfSha256Bytes(masterKey, hkdfSalt, "NEXUS-WLS-PQ-BACKUP-LANE-H-V2", 32),
  ]);

  try {
    const vAad = buildBackupLaneAad({
      lane: "V",
      address: backup.address,
      signerKeyId: backup.signerKeyId,
      kemKeyId: backup.kemKeyId,
      iterations: backup.iterations,
      saltHex: backup.saltHex,
      coordinate,
      laneCoord: vCoord,
    });
    const vPlainBytes = await aesGcmDecryptWithAad(
      vKeyBytes,
      vLane.ivHex,
      vLane.ciphertextHex,
      vAad,
      "Wrong passphrase, tampered Ψ coordinate, or corrupted key backup file.",
    );

    const hAad = buildBackupLaneAad({
      lane: "H",
      address: backup.address,
      signerKeyId: backup.signerKeyId,
      kemKeyId: backup.kemKeyId,
      iterations: backup.iterations,
      saltHex: backup.saltHex,
      coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: vLane.ivHex, ciphertextHex: vLane.ciphertextHex },
    });
    const hPlainBytes = await aesGcmDecryptWithAad(
      hKeyBytes,
      hLane.ivHex,
      hLane.ciphertextHex,
      hAad,
      "Wrong passphrase, tampered Ψ coordinate, or corrupted key backup file.",
    );

    const vMeta = JSON.parse(utf8Dec.decode(vPlainBytes)) as {
      address?: string;
      signerKeyId?: string;
      kemKeyId?: string;
      payloadSha256?: string;
      coordinate?: WlsPsiCoordinate;
      createdAt?: string;
    };
    const actualPayloadSha256 = await sha256BytesHex(hPlainBytes);
    if (
      vMeta.address !== backup.address ||
      vMeta.signerKeyId !== backup.signerKeyId ||
      vMeta.kemKeyId !== backup.kemKeyId ||
      vMeta.payloadSha256 !== actualPayloadSha256
    ) {
      throw new SelfCustodialTxError("Backup V-lane metadata integrity check failed.");
    }
    const vMetaCoord = validatePsiCoordinate(vMeta.coordinate);
    if (
      vMetaCoord.wdm !== coordinate.wdm ||
      vMetaCoord.oam !== coordinate.oam ||
      vMetaCoord.pol !== coordinate.pol ||
      vMetaCoord.dir !== coordinate.dir
    ) {
      throw new SelfCustodialTxError("Backup V-lane Ψ coordinate mismatch.");
    }

    const parsed = JSON.parse(utf8Dec.decode(hPlainBytes)) as {
      publicKey?: string;
      secretKey?: string;
      kemPublicKey?: string;
      kemSecretKey?: string;
      bundleSignature?: string;
      createdAt?: string;
    };
    if (
      typeof parsed.publicKey !== "string" ||
      !PUBKEY_HEX_RE.test(parsed.publicKey) ||
      typeof parsed.secretKey !== "string" ||
      !SECRET_KEY_HEX_RE.test(parsed.secretKey) ||
      typeof parsed.kemPublicKey !== "string" ||
      !KEM_PUBKEY_HEX_RE.test(parsed.kemPublicKey) ||
      typeof parsed.kemSecretKey !== "string" ||
      !KEM_SECRET_HEX_RE.test(parsed.kemSecretKey) ||
      typeof parsed.bundleSignature !== "string" ||
      !SIG_HEX_RE.test(parsed.bundleSignature)
    ) {
      throw new SelfCustodialTxError("Decrypted post-quantum key backup is malformed.");
    }

    const [address, signerKeyId, kemKeyId] = await Promise.all([
      deriveDeviceAddress(parsed.publicKey),
      computeDeviceKeyId(parsed.publicKey),
      computeDeviceKemKeyId(parsed.kemPublicKey),
    ]);
    if (address !== backup.address || signerKeyId !== backup.signerKeyId || kemKeyId !== backup.kemKeyId) {
      throw new SelfCustodialTxError("Restored keys do not match the backup address or key fingerprints.");
    }

    const unsigned: UnsignedEncryptedPqDeviceKeyBackup = {
      schema: SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
      envelopeFormat: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      signingScheme: SELF_CUSTODIAL_SCHEME,
      kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
      kdf: "PBKDF2-SHA256+HKDF-SHA256",
      iterations: backup.iterations,
      cipher: "AES-256-GCM",
      address: backup.address,
      signerKeyId: backup.signerKeyId,
      kemKeyId: backup.kemKeyId,
      coordinate,
      saltHex: backup.saltHex,
      vLane,
      hLane,
      createdAt: backup.createdAt,
    };
    const sigValid = ml_dsa65.verify(
      fromHex(backup.signature),
      backupV2SigningBytes(unsigned),
      fromHex(parsed.publicKey),
    );
    if (!sigValid) {
      throw new SelfCustodialTxError("ML-DSA-65 backup signature verification failed.");
    }

    return {
      scheme: SELF_CUSTODIAL_SCHEME,
      custody: SELF_CUSTODIAL_CUSTODY,
      address,
      signerKeyId,
      publicKey: parsed.publicKey,
      secretKey: parsed.secretKey,
      createdAt: isIsoUtc(parsed.createdAt) ? parsed.createdAt : backup.createdAt,
      kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
      kemKeyId,
      kemPublicKey: parsed.kemPublicKey,
      kemSecretKey: parsed.kemSecretKey,
      bundleSignature: parsed.bundleSignature,
    };
  } finally {
    masterKey.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

/**
 * Decrypts a local `.wlskey.json` backup strictly on the user's device and verifies key derivation.
 * Supports both the upgraded post-quantum Ψ-bound `WLS_DEVICE_KEY_BACKUP/2` format and
 * legacy `WLS_DEVICE_KEY_BACKUP/1` backups cleanly.
 */
export async function decryptDeviceKeyBackup(
  backup: unknown,
  passphrase: string,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<DeviceIdentity> {
  if (!isPlainObject(backup)) {
    throw new SelfCustodialTxError("Not a supported WLS_DEVICE_KEY_BACKUP/2 or WLS_DEVICE_KEY_BACKUP/1 file.");
  }
  if (backup.schema === SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA) {
    return decryptPqDeviceKeyBackupV2(backup, passphrase, options);
  }
  if (backup.schema === SELF_CUSTODIAL_KEY_BACKUP_SCHEMA) {
    return decryptLegacyDeviceKeyBackupV1(backup, passphrase);
  }
  throw new SelfCustodialTxError("Not a supported WLS_DEVICE_KEY_BACKUP/2 or WLS_DEVICE_KEY_BACKUP/1 file.");
}

// ----------------------------------------------------------------------------
// Client-Side Private Vault Record Envelopes (`WLS_PQ_ENVELOPE/1`)
// ----------------------------------------------------------------------------

function privateVaultSigningBytes(unsigned: UnsignedPrivateVaultEnvelope): Uint8Array {
  return utf8.encode(portableCanonical([SELF_CUSTODIAL_VAULT_SIGN_DOMAIN, unsigned]));
}

async function computePrivateVaultEnvelopeId(unsigned: UnsignedPrivateVaultEnvelope): Promise<string> {
  return portableDigest(portableCanonical([SELF_CUSTODIAL_VAULT_SIGN_DOMAIN, unsigned]));
}

function buildPrivateVaultLaneAad(params: {
  lane: WlsPsiPolarisation;
  recordId: string;
  ownerAddress: string;
  ownerKemKeyId: string;
  kemCiphertextHex: string;
  coordinate: WlsPsiCoordinate;
  laneCoord: WlsPsiCoordinate;
  vLaneCommitment?: { ivHex: string; ciphertextHex: string };
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_VAULT_AAD_DOMAIN,
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
      params.lane,
      params.recordId,
      params.ownerAddress,
      params.ownerKemKeyId,
      params.kemCiphertextHex,
      params.coordinate,
      params.laneCoord,
      params.vLaneCommitment ?? null,
    ]),
  );
}

/**
 * Locks a private vault record strictly on the user's device using `WLS_PQ_ENVELOPE/1`:
 * ML-KEM-768 encapsulation to the owner's device key + HKDF-SHA256 H/V lane keys +
 * AES-256-GCM bound to the owner's Ψ(wdm, oam, pol, dir) coordinates + ML-DSA-65 signature.
 * Requires an already-paired ML-DSA-65 + ML-KEM-768 identity so decryption keys can never
 * be silently generated and discarded. Only the holder's device key can open the envelope,
 * and any tampered Ψ coordinate fails decryption immediately.
 */
export async function sealPrivateVaultRecord(
  params: {
    payload: string | Uint8Array | Record<string, unknown>;
    coordinate?: Partial<WlsPsiCoordinate>;
    recordType?: string;
    contentType?: string;
    recordId?: string;
    createdAt?: string;
    kemSeed?: Uint8Array;
  },
  owner: PairedDeviceIdentity,
): Promise<PrivateVaultEnvelope> {
  if (
    typeof owner?.kemPublicKey !== "string" ||
    !KEM_PUBKEY_HEX_RE.test(owner.kemPublicKey) ||
    typeof owner?.kemSecretKey !== "string" ||
    !KEM_SECRET_HEX_RE.test(owner.kemSecretKey)
  ) {
    throw new SelfCustodialTxError(
      "Private vault sealing requires a paired ML-DSA-65 + ML-KEM-768 device identity. Call ensureDeviceKemIdentity() and save or back up the paired identity before sealing.",
    );
  }
  const paired = await ensureDeviceKemIdentity(owner);
  const coordinate = deriveDefaultPsiCoordinate(paired.address, params.coordinate);
  const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };

  let plaintextBytes: Uint8Array;
  let contentType: string;
  if (params.payload instanceof Uint8Array) {
    plaintextBytes = params.payload;
    contentType = params.contentType ?? "application/octet-stream";
  } else if (typeof params.payload === "string") {
    plaintextBytes = utf8.encode(params.payload);
    contentType = params.contentType ?? "text/plain; charset=utf-8";
  } else if (isPlainObject(params.payload)) {
    plaintextBytes = utf8.encode(JSON.stringify(params.payload));
    contentType = params.contentType ?? "application/json";
  } else {
    throw new SelfCustodialTxError("Private vault payload must be a string, Uint8Array, or JSON object.");
  }

  if (plaintextBytes.length > MAX_PRIVATE_VAULT_PLAINTEXT_BYTES) {
    throw new SelfCustodialTxError(`Private vault payload exceeds ${MAX_PRIVATE_VAULT_PLAINTEXT_BYTES} bytes.`);
  }

  let recordId = params.recordId;
  if (recordId === undefined) {
    const rnd = new Uint8Array(16);
    crypto.getRandomValues(rnd);
    recordId = toHex(rnd);
  }
  if (!RECORD_ID_RE.test(recordId)) {
    throw new SelfCustodialTxError("recordId must be 32-64 lowercase hex characters.");
  }
  const createdAt = params.createdAt ?? new Date().toISOString();
  if (!isIsoUtc(createdAt)) {
    throw new SelfCustodialTxError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  }
  const recordType = (params.recordType ?? "vault_record").trim().slice(0, 64) || "vault_record";

  const ownerKemPk = fromHex(paired.kemPublicKey);
  const encap = params.kemSeed
    ? ml_kem768.encapsulate(ownerKemPk, params.kemSeed)
    : ml_kem768.encapsulate(ownerKemPk);
  const kemCiphertextHex = toHex(encap.cipherText);

  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
      recordId,
      paired.address,
      paired.kemKeyId,
      coordinate.wdm,
      coordinate.oam,
      coordinate.dir,
    ]),
  );
  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(encap.sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-LANE-V-V1", 32),
    hkdfSha256Bytes(encap.sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-LANE-H-V1", 32),
  ]);

  try {
    const payloadSha256 = await sha256BytesHex(plaintextBytes);
    const vPlainBytes = utf8.encode(
      JSON.stringify({
        recordId,
        recordType,
        contentType,
        payloadSha256,
        coordinate,
        createdAt,
      }),
    );

    const vAad = buildPrivateVaultLaneAad({
      lane: "V",
      recordId,
      ownerAddress: paired.address,
      ownerKemKeyId: paired.kemKeyId,
      kemCiphertextHex,
      coordinate,
      laneCoord: vCoord,
    });
    const vEnc = await aesGcmEncryptWithAad(vKeyBytes, vPlainBytes, vAad);
    const vLane: WlsPsiEncryptedLane = { coord: vCoord, ivHex: vEnc.ivHex, ciphertextHex: vEnc.ciphertextHex };

    const hAad = buildPrivateVaultLaneAad({
      lane: "H",
      recordId,
      ownerAddress: paired.address,
      ownerKemKeyId: paired.kemKeyId,
      kemCiphertextHex,
      coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: vLane.ivHex, ciphertextHex: vLane.ciphertextHex },
    });
    const hEnc = await aesGcmEncryptWithAad(hKeyBytes, plaintextBytes, hAad);
    const hLane: WlsPsiEncryptedLane = { coord: hCoord, ivHex: hEnc.ivHex, ciphertextHex: hEnc.ciphertextHex };

    const unsigned: UnsignedPrivateVaultEnvelope = {
      schema: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
      signingScheme: SELF_CUSTODIAL_SCHEME,
      kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
      aeadScheme: "AES-256-GCM",
      kdfScheme: "HKDF-SHA256",
      recordId,
      ownerAddress: paired.address,
      ownerPublicKey: paired.publicKey,
      ownerKemKeyId: paired.kemKeyId,
      kemCiphertextHex,
      coordinate,
      vLane,
      hLane,
      createdAt,
    };

    const envelopeId = await computePrivateVaultEnvelopeId(unsigned);
    const signature = toHex(ml_dsa65.sign(privateVaultSigningBytes(unsigned), fromHex(paired.secretKey)));

    return {
      ...unsigned,
      envelopeId,
      signature,
    };
  } finally {
    encap.sharedSecret.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

/**
 * Opens a client-side private vault record envelope (`WLS_PQ_ENVELOPE/1`) strictly offline.
 * Verifies the owner's ML-DSA-65 signature, decapsulates the ML-KEM-768 shared secret,
 * and authenticates + decrypts both V (metadata) and H (payload) lanes bound to Ψ coordinates.
 */
export async function openPrivateVaultRecord(
  envelope: unknown,
  owner: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  if (!isPlainObject(envelope)) {
    throw new SelfCustodialTxError("Private vault envelope must be a JSON object.");
  }
  const expectedKeys = [
    "aeadScheme",
    "coordinate",
    "createdAt",
    "envelopeId",
    "envelopeKind",
    "hLane",
    "kdfScheme",
    "kemCiphertextHex",
    "kemScheme",
    "ownerAddress",
    "ownerKemKeyId",
    "ownerPublicKey",
    "recordId",
    "schema",
    "signature",
    "signingScheme",
    "vLane",
  ].join(",");
  if (Object.keys(envelope).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Private vault envelope has unexpected or missing fields.");
  }
  if (
    envelope.schema !== SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT ||
    envelope.envelopeKind !== SELF_CUSTODIAL_PRIVATE_VAULT_KIND ||
    envelope.signingScheme !== SELF_CUSTODIAL_SCHEME ||
    envelope.kemScheme !== SELF_CUSTODIAL_KEM_SCHEME ||
    envelope.aeadScheme !== "AES-256-GCM" ||
    envelope.kdfScheme !== "HKDF-SHA256"
  ) {
    throw new SelfCustodialTxError("Unsupported private vault envelope schema or cryptographic suite.");
  }
  if (
    typeof envelope.recordId !== "string" ||
    !RECORD_ID_RE.test(envelope.recordId) ||
    typeof envelope.ownerAddress !== "string" ||
    !DEVICE_ADDR_RE.test(envelope.ownerAddress) ||
    typeof envelope.ownerPublicKey !== "string" ||
    !PUBKEY_HEX_RE.test(envelope.ownerPublicKey) ||
    typeof envelope.ownerKemKeyId !== "string" ||
    !HEX64_RE.test(envelope.ownerKemKeyId) ||
    typeof envelope.kemCiphertextHex !== "string" ||
    !KEM_CT_HEX_RE.test(envelope.kemCiphertextHex) ||
    typeof envelope.envelopeId !== "string" ||
    !HEX64_RE.test(envelope.envelopeId) ||
    typeof envelope.signature !== "string" ||
    !SIG_HEX_RE.test(envelope.signature) ||
    !isIsoUtc(envelope.createdAt)
  ) {
    throw new SelfCustodialTxError("Invalid private vault envelope field encoding.");
  }

  if (typeof owner.kemSecretKey !== "string" || !KEM_SECRET_HEX_RE.test(owner.kemSecretKey)) {
    throw new SelfCustodialTxError("Owner device identity does not have a valid ML-KEM-768 secret key.");
  }
  const ownerKemKeyId =
    owner.kemKeyId ?? (owner.kemPublicKey ? await computeDeviceKemKeyId(owner.kemPublicKey) : null);
  if (envelope.ownerAddress !== owner.address || envelope.ownerKemKeyId !== ownerKemKeyId) {
    throw new SelfCustodialTxError("Private vault envelope belongs to a different device key.");
  }

  const coordinate = validatePsiCoordinate(envelope.coordinate);
  if (options?.expectedCoordinate !== undefined) {
    const exp = validatePsiCoordinate(options.expectedCoordinate);
    if (
      coordinate.wdm !== exp.wdm ||
      coordinate.oam !== exp.oam ||
      coordinate.pol !== exp.pol ||
      coordinate.dir !== exp.dir
    ) {
      throw new SelfCustodialTxError("Private vault Ψ coordinate does not match the expected coordinate.");
    }
  }
  const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };
  const vLane = validateEncryptedLane(envelope.vLane, vCoord, "vLane");
  const hLane = validateEncryptedLane(envelope.hLane, hCoord, "hLane");

  const derivedOwnerAddr = await deriveDeviceAddress(envelope.ownerPublicKey);
  if (derivedOwnerAddr !== envelope.ownerAddress) {
    throw new SelfCustodialTxError("ownerAddress does not match ownerPublicKey.");
  }

  const unsigned: UnsignedPrivateVaultEnvelope = {
    schema: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
    envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    aeadScheme: "AES-256-GCM",
    kdfScheme: "HKDF-SHA256",
    recordId: envelope.recordId,
    ownerAddress: envelope.ownerAddress,
    ownerPublicKey: envelope.ownerPublicKey,
    ownerKemKeyId: envelope.ownerKemKeyId,
    kemCiphertextHex: envelope.kemCiphertextHex,
    coordinate,
    vLane,
    hLane,
    createdAt: envelope.createdAt,
  };

  const expectedEnvelopeId = await computePrivateVaultEnvelopeId(unsigned);
  if (expectedEnvelopeId !== envelope.envelopeId) {
    throw new SelfCustodialTxError("Private vault envelopeId mismatch (possible tampering).");
  }
  const sigValid = ml_dsa65.verify(
    fromHex(envelope.signature),
    privateVaultSigningBytes(unsigned),
    fromHex(envelope.ownerPublicKey),
  );
  if (!sigValid) {
    throw new SelfCustodialTxError("Private vault ML-DSA-65 signature verification failed.");
  }

  const sharedSecret = ml_kem768.decapsulate(
    fromHex(envelope.kemCiphertextHex),
    fromHex(owner.kemSecretKey),
  );
  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
      envelope.recordId,
      envelope.ownerAddress,
      envelope.ownerKemKeyId,
      coordinate.wdm,
      coordinate.oam,
      coordinate.dir,
    ]),
  );
  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-LANE-V-V1", 32),
    hkdfSha256Bytes(sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-LANE-H-V1", 32),
  ]);

  try {
    const vAad = buildPrivateVaultLaneAad({
      lane: "V",
      recordId: envelope.recordId,
      ownerAddress: envelope.ownerAddress,
      ownerKemKeyId: envelope.ownerKemKeyId,
      kemCiphertextHex: envelope.kemCiphertextHex,
      coordinate,
      laneCoord: vCoord,
    });
    const vPlainBytes = await aesGcmDecryptWithAad(
      vKeyBytes,
      vLane.ivHex,
      vLane.ciphertextHex,
      vAad,
      "Private vault AES-256-GCM decryption failed: wrong holder key, tampered ciphertext, or altered Ψ coordinate.",
    );

    const hAad = buildPrivateVaultLaneAad({
      lane: "H",
      recordId: envelope.recordId,
      ownerAddress: envelope.ownerAddress,
      ownerKemKeyId: envelope.ownerKemKeyId,
      kemCiphertextHex: envelope.kemCiphertextHex,
      coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: vLane.ivHex, ciphertextHex: vLane.ciphertextHex },
    });
    const hPlainBytes = await aesGcmDecryptWithAad(
      hKeyBytes,
      hLane.ivHex,
      hLane.ciphertextHex,
      hAad,
      "Private vault AES-256-GCM decryption failed: wrong holder key, tampered ciphertext, or altered Ψ coordinate.",
    );

    const vMeta = JSON.parse(utf8Dec.decode(vPlainBytes)) as {
      recordId?: string;
      recordType?: string;
      contentType?: string;
      payloadSha256?: string;
      coordinate?: WlsPsiCoordinate;
      createdAt?: string;
    };
    const actualPayloadSha256 = await sha256BytesHex(hPlainBytes);
    if (
      vMeta.recordId !== envelope.recordId ||
      vMeta.payloadSha256 !== actualPayloadSha256 ||
      typeof vMeta.contentType !== "string" ||
      typeof vMeta.recordType !== "string"
    ) {
      throw new SelfCustodialTxError("Private vault V-lane metadata integrity check failed.");
    }
    const vMetaCoord = validatePsiCoordinate(vMeta.coordinate);
    if (
      vMetaCoord.wdm !== coordinate.wdm ||
      vMetaCoord.oam !== coordinate.oam ||
      vMetaCoord.pol !== coordinate.pol ||
      vMetaCoord.dir !== coordinate.dir
    ) {
      throw new SelfCustodialTxError("Private vault V-lane Ψ coordinate mismatch.");
    }

    return {
      ok: true,
      envelopeId: expectedEnvelopeId,
      recordId: envelope.recordId,
      ownerAddress: envelope.ownerAddress,
      ownerKemKeyId: envelope.ownerKemKeyId,
      coordinate,
      plaintext: utf8Dec.decode(hPlainBytes),
      plaintextBytes: hPlainBytes,
      contentType: vMeta.contentType,
      recordType: vMeta.recordType,
      createdAt: envelope.createdAt,
      verifiedOffline: true,
    };
  } finally {
    sharedSecret.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

// ----------------------------------------------------------------------------
// Chunked Hybrid Private Vault Sealing & Opening (WLS_PQ_CHUNKED_VAULT/1)
// ----------------------------------------------------------------------------

const PRIVATE_VAULT_CHUNK_IV_BYTES = 12;
const PRIVATE_VAULT_CHUNK_TAG_BYTES = 16;
const PRIVATE_VAULT_CHUNK_OVERHEAD_BYTES = PRIVATE_VAULT_CHUNK_IV_BYTES + PRIVATE_VAULT_CHUNK_TAG_BYTES;
export const PRIVATE_VAULT_CHUNKED_PREFIX_BYTES = PRIVATE_VAULT_CHUNKED_MAGIC.byteLength + 4; // 8-byte magic + 4-byte uint32BE header length

export interface PrivateVaultChunkedManifest {
  format: typeof SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT;
  cipher: "AES-256-GCM";
  kdf: "HKDF-SHA256";
  contentKeyHex: string;
  contentType: string;
  plaintextSize: number;
  chunkSize: number;
  chunkCount: number;
}

export interface PrivateVaultByteSource {
  byteLength: number;
  readSlice(start: number, end: number): Promise<Uint8Array> | Uint8Array;
}

export type PrivateVaultChunkedInput =
  | Uint8Array
  | PrivateVaultByteSource
  | ReadableStream<Uint8Array>;

export interface SealedPrivateVaultChunkedRecord {
  format: typeof SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT;
  headerEnvelope: PrivateVaultEnvelope;
  headerBytes: Uint8Array;
  prefixBytes: Uint8Array;
  encryptedChunks: Uint8Array[];
  chunkSize: number;
  chunkCount: number;
  plaintextSize: number;
  totalBytes: number;
  toUint8Array(): Uint8Array;
}

export interface PrivateVaultChunkedProgress {
  chunksDecrypted: number;
  totalChunks: number;
  bytesDecrypted: number;
  totalBytes: number;
}

export interface PrivateVaultChunkedSealProgress {
  chunksEncrypted: number;
  totalChunks: number;
  bytesEncrypted: number;
  totalBytes: number;
}

export interface OpenedPrivateVaultChunkedRecord {
  ok: true;
  format: typeof SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT;
  envelopeId: string;
  recordId: string;
  ownerAddress: string;
  ownerKemKeyId: string;
  coordinate: WlsPsiCoordinate;
  contentType: string;
  recordType: string;
  createdAt: string;
  chunkSize: number;
  chunkCount: number;
  plaintextSize: number;
  plaintextChunks: Uint8Array[];
  plaintextBytes: Uint8Array;
  verifiedOffline: true;
}

/** Returns true when raw bytes begin with the 8-byte WLS_PQ_CHUNKED_VAULT/1 magic prefix (`WLSPQV1\0`). */
export function isPrivateVaultChunkedBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PRIVATE_VAULT_CHUNKED_PREFIX_BYTES) return false;
  for (let i = 0; i < PRIVATE_VAULT_CHUNKED_MAGIC.byteLength; i++) {
    if (bytes[i] !== PRIVATE_VAULT_CHUNKED_MAGIC[i]) return false;
  }
  return true;
}

function buildPrivateVaultChunkHkdfSalt(header: {
  envelopeId: string;
  recordId: string;
  ownerAddress: string;
  ownerKemKeyId: string;
  coordinate: WlsPsiCoordinate;
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
      header.envelopeId,
      header.recordId,
      header.ownerAddress,
      header.ownerKemKeyId,
      header.coordinate.wdm,
      header.coordinate.oam,
      header.coordinate.pol,
      header.coordinate.dir,
    ]),
  );
}

function buildPrivateVaultChunkAad(params: {
  envelopeId: string;
  recordId: string;
  ownerAddress: string;
  ownerKemKeyId: string;
  coordinate: WlsPsiCoordinate;
  chunkIndex: number;
  chunkCount: number;
  expectedPlaintextLength: number;
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PRIVATE_VAULT_CHUNK_AAD_DOMAIN,
      SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
      params.envelopeId,
      params.recordId,
      params.ownerAddress,
      params.ownerKemKeyId,
      params.coordinate,
      params.chunkIndex,
      params.chunkCount,
      params.chunkIndex === params.chunkCount - 1,
      params.expectedPlaintextLength,
    ]),
  );
}

function concatUint8Arrays(parts: readonly Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/**
 * Seals an arbitrarily large private vault file (up to 255 MiB) strictly on-device:
 * 1. Generates a fresh 256-bit per-file content key.
 * 2. Wraps the per-file content key and chunk manifest inside a Ψ-bound `WLS_PQ_ENVELOPE/1`
 *    header signed with ML-DSA-65 and encapsulated with ML-KEM-768.
 * 3. Derives a header-bound AES-256-GCM key via HKDF-SHA256 and encrypts each chunk with
 *    a fresh 12-byte IV and AAD binding the header envelopeId, Ψ coordinate, chunk index,
 *    chunk count, final-chunk flag, and exact chunk length.
 */
export async function sealPrivateVaultChunkedRecord(
  params: {
    payload: Uint8Array | PrivateVaultByteSource;
    coordinate?: Partial<WlsPsiCoordinate>;
    contentType?: string;
    chunkSize?: number;
    recordId?: string;
    createdAt?: string;
    kemSeed?: Uint8Array;
  },
  owner: PairedDeviceIdentity,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: PrivateVaultChunkedSealProgress) => void;
  },
): Promise<SealedPrivateVaultChunkedRecord> {
  if (options?.signal?.aborted) throw createAbortError();
  const source: PrivateVaultByteSource =
    params.payload instanceof Uint8Array
      ? {
          byteLength: params.payload.byteLength,
          readSlice: (start, end) => (params.payload as Uint8Array).subarray(start, end),
        }
      : params.payload;

  const plaintextSize = source.byteLength;
  if (!Number.isSafeInteger(plaintextSize) || plaintextSize < 1) {
    throw new SelfCustodialTxError("Chunked private vault payload must be at least 1 byte.");
  }
  if (plaintextSize > MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES) {
    throw new SelfCustodialTxError(
      `Private vault chunked payload exceeds ${Math.floor(MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES / (1024 * 1024))} MiB.`,
    );
  }

  const chunkSize = params.chunkSize ?? DEFAULT_PRIVATE_VAULT_CHUNK_BYTES;
  if (
    !Number.isSafeInteger(chunkSize) ||
    chunkSize < MIN_PRIVATE_VAULT_CHUNK_BYTES ||
    chunkSize > MAX_PRIVATE_VAULT_CHUNK_BYTES
  ) {
    throw new SelfCustodialTxError(
      `Private vault chunk size must be between ${MIN_PRIVATE_VAULT_CHUNK_BYTES} and ${MAX_PRIVATE_VAULT_CHUNK_BYTES} bytes.`,
    );
  }

  const chunkCount = Math.ceil(plaintextSize / chunkSize);
  const contentType = (params.contentType ?? "application/octet-stream").trim() || "application/octet-stream";

  const contentKey = new Uint8Array(32);
  crypto.getRandomValues(contentKey);
  let chunkKeyBytes: Uint8Array | null = null;

  try {
    const manifest: PrivateVaultChunkedManifest = {
      format: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
      cipher: "AES-256-GCM",
      kdf: "HKDF-SHA256",
      contentKeyHex: toHex(contentKey),
      contentType,
      plaintextSize,
      chunkSize,
      chunkCount,
    };

    const headerEnvelope = await sealPrivateVaultRecord(
      {
        payload: manifest as unknown as Record<string, unknown>,
        coordinate: params.coordinate,
        recordType: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE,
        contentType: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_MANIFEST_MEDIA_TYPE,
        recordId: params.recordId,
        createdAt: params.createdAt,
        kemSeed: params.kemSeed,
      },
      owner,
    );

    const headerBytes = utf8.encode(JSON.stringify(headerEnvelope));
    if (headerBytes.byteLength > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES) {
      throw new SelfCustodialTxError("Chunked private vault header exceeds maximum allowed size.");
    }

    const prefixBytes = new Uint8Array(PRIVATE_VAULT_CHUNKED_PREFIX_BYTES);
    prefixBytes.set(PRIVATE_VAULT_CHUNKED_MAGIC, 0);
    new DataView(prefixBytes.buffer, prefixBytes.byteOffset, prefixBytes.byteLength).setUint32(
      PRIVATE_VAULT_CHUNKED_MAGIC.byteLength,
      headerBytes.byteLength,
      false,
    );

    const chunkHkdfSalt = buildPrivateVaultChunkHkdfSalt(headerEnvelope);
    chunkKeyBytes = await hkdfSha256Bytes(contentKey, chunkHkdfSalt, "NEXUS-WLS-PQ-VAULT-CHUNK-KEY-V1", 32);
    const aesKey = await crypto.subtle.importKey(
      "raw",
      chunkKeyBytes as BufferSource,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );

    const encryptedChunks: Uint8Array[] = [];
    let bytesEncrypted = 0;
    if (!options?.signal?.aborted) {
      options?.onProgress?.({
        chunksEncrypted: 0,
        totalChunks: chunkCount,
        bytesEncrypted: 0,
        totalBytes: plaintextSize,
      });
    }
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
      if (options?.signal?.aborted) throw createAbortError();
      const start = chunkIndex * chunkSize;
      const end = Math.min(start + chunkSize, plaintextSize);
      const expectedPlainLen = end - start;
      const plainSlice = await source.readSlice(start, end);
      if (options?.signal?.aborted) throw createAbortError();
      if (plainSlice.byteLength !== expectedPlainLen) {
        throw new SelfCustodialTxError(
          `Private vault source read truncated at chunk ${chunkIndex}: expected ${expectedPlainLen} bytes, got ${plainSlice.byteLength}.`,
        );
      }
      const iv = new Uint8Array(PRIVATE_VAULT_CHUNK_IV_BYTES);
      crypto.getRandomValues(iv);
      const aad = buildPrivateVaultChunkAad({
        envelopeId: headerEnvelope.envelopeId,
        recordId: headerEnvelope.recordId,
        ownerAddress: headerEnvelope.ownerAddress,
        ownerKemKeyId: headerEnvelope.ownerKemKeyId,
        coordinate: headerEnvelope.coordinate,
        chunkIndex,
        chunkCount,
        expectedPlaintextLength: expectedPlainLen,
      });
      const cipherBuf = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
        aesKey,
        plainSlice as BufferSource,
      );
      const cipherBytes = new Uint8Array(cipherBuf);
      const frame = new Uint8Array(PRIVATE_VAULT_CHUNK_IV_BYTES + cipherBytes.byteLength);
      frame.set(iv, 0);
      frame.set(cipherBytes, PRIVATE_VAULT_CHUNK_IV_BYTES);
      encryptedChunks.push(frame);
      bytesEncrypted += expectedPlainLen;
      if (!options?.signal?.aborted) {
        options?.onProgress?.({
          chunksEncrypted: chunkIndex + 1,
          totalChunks: chunkCount,
          bytesEncrypted,
          totalBytes: plaintextSize,
        });
      }
    }
    if (options?.signal?.aborted) throw createAbortError();

    const totalBytes =
      prefixBytes.byteLength +
      headerBytes.byteLength +
      plaintextSize +
      chunkCount * PRIVATE_VAULT_CHUNK_OVERHEAD_BYTES;

    return {
      format: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
      headerEnvelope,
      headerBytes,
      prefixBytes,
      encryptedChunks,
      chunkSize,
      chunkCount,
      plaintextSize,
      totalBytes,
      toUint8Array() {
        return concatUint8Arrays([prefixBytes, headerBytes, ...encryptedChunks], totalBytes);
      },
    };
  } finally {
    contentKey.fill(0);
    chunkKeyBytes?.fill(0);
  }
}

export interface ChunkedContainerReader {
  readonly knownByteLength: number | null;
  readExact(length: number): Promise<Uint8Array | null>;
  hasTrailingBytes(): Promise<boolean>;
  close(cancel: boolean): Promise<void>;
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function isReadableByteStream(value: unknown): value is ReadableStream<Uint8Array> {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as ReadableStream<Uint8Array>).getReader === "function",
  );
}

function isPrivateVaultByteSource(value: unknown): value is PrivateVaultByteSource {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof (value as PrivateVaultByteSource).byteLength === "number" &&
      typeof (value as PrivateVaultByteSource).readSlice === "function",
  );
}

export function createChunkedContainerReader(
  container: PrivateVaultChunkedInput,
  signal?: AbortSignal,
): ChunkedContainerReader {
  if (container instanceof Uint8Array) {
    let offset = 0;
    return {
      knownByteLength: container.byteLength,
      async readExact(length: number): Promise<Uint8Array | null> {
        if (signal?.aborted) throw createAbortError();
        if (length < 0 || offset + length > container.byteLength) return null;
        const slice = container.subarray(offset, offset + length);
        offset += length;
        return slice;
      },
      async hasTrailingBytes(): Promise<boolean> {
        if (signal?.aborted) throw createAbortError();
        return offset < container.byteLength;
      },
      async close(): Promise<void> {
        // nothing to release
      },
    };
  }

  if (isReadableByteStream(container)) {
    const reader = container.getReader();
    const queue: Uint8Array[] = [];
    let bufferedBytes = 0;
    let eof = false;
    let closed = false;
    let cancelPromise: Promise<void> | null = null;

    const cancelReader = (reason?: unknown): Promise<void> => {
      if (!cancelPromise) {
        eof = true;
        cancelPromise = reader.cancel(reason).catch(() => {});
      }
      return cancelPromise;
    };

    const onAbort = () => {
      if (closed) return;
      void cancelReader(createAbortError());
    };

    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener("abort", onAbort, { once: true });
    }

    const toUint8 = (chunk: unknown): Uint8Array => {
      if (chunk instanceof Uint8Array) return chunk;
      if (ArrayBuffer.isView(chunk)) {
        return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      }
      throw new SelfCustodialTxError("Invalid non-binary chunk in WLS_PQ_CHUNKED_VAULT/1 stream.");
    };

    return {
      knownByteLength: null,
      async readExact(length: number): Promise<Uint8Array | null> {
        if (signal?.aborted) throw createAbortError();
        if (length === 0) return new Uint8Array(0);
        if (length < 0) return null;
        while (bufferedBytes < length && !eof) {
          if (signal?.aborted) throw createAbortError();
          const { value, done } = await reader.read();
          if (signal?.aborted) throw createAbortError();
          if (done) {
            eof = true;
            break;
          }
          if (value !== undefined && value !== null) {
            const bytes = toUint8(value);
            if (bytes.byteLength > 0) {
              queue.push(bytes);
              bufferedBytes += bytes.byteLength;
            }
          }
        }
        if (signal?.aborted) throw createAbortError();
        if (bufferedBytes < length) return null;

        const first = queue[0];
        if (first.byteLength === length) {
          queue.shift();
          bufferedBytes -= length;
          return first;
        }
        if (first.byteLength > length) {
          const out = first.subarray(0, length);
          queue[0] = first.subarray(length);
          bufferedBytes -= length;
          return out;
        }

        const out = new Uint8Array(length);
        let written = 0;
        while (written < length) {
          const head = queue[0];
          const needed = length - written;
          if (head.byteLength <= needed) {
            out.set(head, written);
            written += head.byteLength;
            queue.shift();
          } else {
            out.set(head.subarray(0, needed), written);
            queue[0] = head.subarray(needed);
            written += needed;
          }
        }
        bufferedBytes -= length;
        return out;
      },
      async hasTrailingBytes(): Promise<boolean> {
        if (signal?.aborted) throw createAbortError();
        if (bufferedBytes > 0) return true;
        while (!eof) {
          if (signal?.aborted) throw createAbortError();
          const { value, done } = await reader.read();
          if (signal?.aborted) throw createAbortError();
          if (done) {
            eof = true;
            return false;
          }
          if (value !== undefined && value !== null) {
            const bytes = toUint8(value);
            if (bytes.byteLength > 0) return true;
          }
        }
        return false;
      },
      async close(cancel: boolean): Promise<void> {
        if (closed) return;
        closed = true;
        signal?.removeEventListener("abort", onAbort);
        queue.length = 0;
        bufferedBytes = 0;
        if (cancelPromise) {
          await cancelPromise;
        } else if (cancel && !eof) {
          await cancelReader();
        }
        try {
          reader.releaseLock();
        } catch {
          // ignore lock release errors
        }
      },
    };
  }

  if (isPrivateVaultByteSource(container)) {
    const byteLength = container.byteLength;
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
      throw new SelfCustodialTxError("Invalid or corrupted WLS_PQ_CHUNKED_VAULT/1 container header.");
    }
    let offset = 0;
    return {
      knownByteLength: byteLength,
      async readExact(length: number): Promise<Uint8Array | null> {
        if (signal?.aborted) throw createAbortError();
        if (length < 0 || offset + length > byteLength) return null;
        const slice = await container.readSlice(offset, offset + length);
        if (signal?.aborted) throw createAbortError();
        if (!(slice instanceof Uint8Array) || slice.byteLength !== length) {
          return null;
        }
        offset += length;
        return slice;
      },
      async hasTrailingBytes(): Promise<boolean> {
        if (signal?.aborted) throw createAbortError();
        return offset < byteLength;
      },
      async close(): Promise<void> {
        // nothing to release
      },
    };
  }

  throw new SelfCustodialTxError("Invalid or corrupted WLS_PQ_CHUNKED_VAULT/1 container header.");
}

/**
 * Opens and authenticates a chunked `WLS_PQ_CHUNKED_VAULT/1` private vault container offline.
 * Accepts a `Uint8Array`, a sliceable `PrivateVaultByteSource`, or a `ReadableStream<Uint8Array>`
 * so large containers can be verified and decrypted incrementally without buffering a full copy.
 * Verifies the Ψ-bound `WLS_PQ_ENVELOPE/1` header (ML-DSA-65 + ML-KEM-768 + AES-256-GCM),
 * validates exact container framing length, and decrypts + authenticates every chunk in order.
 * Fails closed on any wrong key, coordinate mismatch, reordering, truncation, trailing bytes, or bit flip.
 */
export async function openPrivateVaultChunkedRecord(
  container: PrivateVaultChunkedInput,
  owner: DeviceIdentity,
  options?: {
    expectedCoordinate?: WlsPsiCoordinate;
    signal?: AbortSignal;
    onProgress?: (progress: PrivateVaultChunkedProgress) => void;
  },
): Promise<OpenedPrivateVaultChunkedRecord> {
  const reader = createChunkedContainerReader(container, options?.signal);
  let completed = false;
  try {
    if (options?.signal?.aborted) throw createAbortError();
    const prefix = await reader.readExact(PRIVATE_VAULT_CHUNKED_PREFIX_BYTES);
    if (!prefix || !isPrivateVaultChunkedBytes(prefix)) {
      throw new SelfCustodialTxError("Invalid or corrupted WLS_PQ_CHUNKED_VAULT/1 container header.");
    }

    const headerLength = new DataView(
      prefix.buffer,
      prefix.byteOffset,
      prefix.byteLength,
    ).getUint32(PRIVATE_VAULT_CHUNKED_MAGIC.byteLength, false);

    if (
      headerLength < 2 ||
      headerLength > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES ||
      (reader.knownByteLength !== null && PRIVATE_VAULT_CHUNKED_PREFIX_BYTES + headerLength > reader.knownByteLength)
    ) {
      throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/1 header length.");
    }

    if (options?.signal?.aborted) throw createAbortError();
    const headerSlice = await reader.readExact(headerLength);
    if (!headerSlice) {
      throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/1 header length.");
    }
    let headerEnvelope: unknown;
    try {
      headerEnvelope = JSON.parse(utf8Dec.decode(headerSlice));
    } catch {
      throw new SelfCustodialTxError("Corrupted JSON in WLS_PQ_CHUNKED_VAULT/1 header.");
    }

    const openedHeader = await openPrivateVaultRecord(
      headerEnvelope,
      owner,
      options?.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : undefined,
    );
    if (openedHeader.recordType !== SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE) {
      throw new SelfCustodialTxError("Unexpected recordType in WLS_PQ_CHUNKED_VAULT/1 header.");
    }

    let manifest: Record<string, unknown>;
    try {
      const parsed = JSON.parse(openedHeader.plaintext);
      if (!isPlainObject(parsed)) {
        throw new Error("not an object");
      }
      manifest = parsed;
    } catch {
      throw new SelfCustodialTxError("Corrupted chunk manifest inside WLS_PQ_CHUNKED_VAULT/1 header.");
    }

    const expectedManifestKeys = [
      "chunkCount",
      "chunkSize",
      "cipher",
      "contentKeyHex",
      "contentType",
      "format",
      "kdf",
      "plaintextSize",
    ].join(",");
    if (Object.keys(manifest).sort().join(",") !== expectedManifestKeys) {
      throw new SelfCustodialTxError("Chunked private vault manifest has unexpected or missing fields.");
    }
    if (
      manifest.format !== SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT ||
      manifest.cipher !== "AES-256-GCM" ||
      manifest.kdf !== "HKDF-SHA256" ||
      typeof manifest.contentKeyHex !== "string" ||
      !HEX64_RE.test(manifest.contentKeyHex) ||
      typeof manifest.contentType !== "string" ||
      manifest.contentType.length === 0 ||
      typeof manifest.plaintextSize !== "number" ||
      !Number.isSafeInteger(manifest.plaintextSize) ||
      manifest.plaintextSize < 1 ||
      manifest.plaintextSize > MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES ||
      typeof manifest.chunkSize !== "number" ||
      !Number.isSafeInteger(manifest.chunkSize) ||
      manifest.chunkSize < MIN_PRIVATE_VAULT_CHUNK_BYTES ||
      manifest.chunkSize > MAX_PRIVATE_VAULT_CHUNK_BYTES ||
      typeof manifest.chunkCount !== "number" ||
      !Number.isSafeInteger(manifest.chunkCount) ||
      manifest.chunkCount !== Math.ceil(manifest.plaintextSize / manifest.chunkSize)
    ) {
      throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/1 chunk manifest parameters.");
    }

    const plaintextSize = manifest.plaintextSize;
    const chunkSize = manifest.chunkSize;
    const chunkCount = manifest.chunkCount;
    const contentType = manifest.contentType;

    const expectedTotalBytes =
      PRIVATE_VAULT_CHUNKED_PREFIX_BYTES +
      headerLength +
      plaintextSize +
      chunkCount * PRIVATE_VAULT_CHUNK_OVERHEAD_BYTES;
    if (reader.knownByteLength !== null && reader.knownByteLength !== expectedTotalBytes) {
      throw new SelfCustodialTxError(
        "Chunked private vault container length does not match authenticated header (truncated or modified).",
      );
    }

    const contentKey = fromHex(manifest.contentKeyHex);
    let chunkKeyBytes: Uint8Array | null = null;
    try {
      const chunkHkdfSalt = buildPrivateVaultChunkHkdfSalt(openedHeader);
      chunkKeyBytes = await hkdfSha256Bytes(contentKey, chunkHkdfSalt, "NEXUS-WLS-PQ-VAULT-CHUNK-KEY-V1", 32);
      const aesKey = await crypto.subtle.importKey(
        "raw",
        chunkKeyBytes as BufferSource,
        { name: "AES-GCM" },
        false,
        ["decrypt"],
      );

      const plaintextChunks: Uint8Array[] = [];
      let bytesDecrypted = 0;
      if (!options?.signal?.aborted) {
        options?.onProgress?.({
          chunksDecrypted: 0,
          totalChunks: chunkCount,
          bytesDecrypted: 0,
          totalBytes: plaintextSize,
        });
      }
      for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
        if (options?.signal?.aborted) throw createAbortError();
        const remaining = plaintextSize - chunkIndex * chunkSize;
        const expectedPlainLen = Math.min(chunkSize, remaining);
        const frameLen = PRIVATE_VAULT_CHUNK_IV_BYTES + expectedPlainLen + PRIVATE_VAULT_CHUNK_TAG_BYTES;
        const frame = await reader.readExact(frameLen);
        if (!frame) {
          throw new SelfCustodialTxError(
            "Chunked private vault container length does not match authenticated header (truncated or modified).",
          );
        }
        const iv = frame.subarray(0, PRIVATE_VAULT_CHUNK_IV_BYTES);
        const ciphertextWithTag = frame.subarray(PRIVATE_VAULT_CHUNK_IV_BYTES, frameLen);

        const aad = buildPrivateVaultChunkAad({
          envelopeId: openedHeader.envelopeId,
          recordId: openedHeader.recordId,
          ownerAddress: openedHeader.ownerAddress,
          ownerKemKeyId: openedHeader.ownerKemKeyId,
          coordinate: openedHeader.coordinate,
          chunkIndex,
          chunkCount,
          expectedPlaintextLength: expectedPlainLen,
        });

        let plainBuf: ArrayBuffer;
        try {
          plainBuf = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
            aesKey,
            ciphertextWithTag as BufferSource,
          );
        } catch {
          throw new SelfCustodialTxError(
            `Chunked private vault AES-256-GCM authentication failed at chunk ${chunkIndex}: tampered, reordered, or corrupted ciphertext.`,
          );
        }
        const plainChunk = new Uint8Array(plainBuf);
        if (plainChunk.byteLength !== expectedPlainLen) {
          throw new SelfCustodialTxError(`Chunked private vault decrypted length mismatch at chunk ${chunkIndex}.`);
        }
        plaintextChunks.push(plainChunk);
        bytesDecrypted += plainChunk.byteLength;
        if (!options?.signal?.aborted) {
          options?.onProgress?.({
            chunksDecrypted: chunkIndex + 1,
            totalChunks: chunkCount,
            bytesDecrypted,
            totalBytes: plaintextSize,
          });
        }
      }

      if (options?.signal?.aborted) throw createAbortError();
      if (await reader.hasTrailingBytes()) {
        throw new SelfCustodialTxError(
          "Chunked private vault container length does not match authenticated header (truncated or modified).",
        );
      }

      completed = true;
      let cachedPlaintextBytes: Uint8Array | null = null;
      return {
        ok: true,
        format: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
        envelopeId: openedHeader.envelopeId,
        recordId: openedHeader.recordId,
        ownerAddress: openedHeader.ownerAddress,
        ownerKemKeyId: openedHeader.ownerKemKeyId,
        coordinate: openedHeader.coordinate,
        contentType,
        recordType: openedHeader.recordType,
        createdAt: openedHeader.createdAt,
        chunkSize,
        chunkCount,
        plaintextSize,
        plaintextChunks,
        get plaintextBytes(): Uint8Array {
          if (!cachedPlaintextBytes) {
            cachedPlaintextBytes = concatUint8Arrays(plaintextChunks, plaintextSize);
          }
          return cachedPlaintextBytes;
        },
        verifiedOffline: true,
      };
    } finally {
      contentKey.fill(0);
      chunkKeyBytes?.fill(0);
    }
  } finally {
    await reader.close(!completed);
  }
}

// ----------------------------------------------------------------------------
// Per-Recipient Key Wrapping for Shared Sealed Private Vault Files
// ----------------------------------------------------------------------------

function psiCoordsEqual(a: WlsPsiCoordinate, b: WlsPsiCoordinate): boolean {
  return a.wdm === b.wdm && a.oam === b.oam && a.pol === b.pol && a.dir === b.dir;
}

function privateVaultKeyWrapSigningBytes(unsigned: UnsignedPrivateVaultRecipientKeyWrap): Uint8Array {
  return utf8.encode(portableCanonical([SELF_CUSTODIAL_VAULT_KEY_WRAP_SIGN_DOMAIN, unsigned]));
}

async function computePrivateVaultKeyWrapId(unsigned: UnsignedPrivateVaultRecipientKeyWrap): Promise<string> {
  return portableDigest(portableCanonical([SELF_CUSTODIAL_VAULT_KEY_WRAP_SIGN_DOMAIN, unsigned]));
}

function buildPrivateVaultKeyWrapLaneAad(params: {
  lane: WlsPsiPolarisation;
  wrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelopeId: string;
  sourceRecordId: string;
  ownerAddress: string;
  ownerKemKeyId: string;
  recipientAddress: string;
  recipientKemKeyId: string;
  kemCiphertextHex: string;
  coordinate: WlsPsiCoordinate;
  laneCoord: WlsPsiCoordinate;
  vLaneCommitment?: { ivHex: string; ciphertextHex: string };
}): Uint8Array {
  return utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_VAULT_KEY_WRAP_AAD_DOMAIN,
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND,
      params.lane,
      params.wrapMode,
      params.sourceEnvelopeId,
      params.sourceRecordId,
      params.ownerAddress,
      params.ownerKemKeyId,
      params.recipientAddress,
      params.recipientKemKeyId,
      params.kemCiphertextHex,
      params.coordinate,
      params.laneCoord,
      params.vLaneCommitment ?? null,
    ]),
  );
}

function parseValidatedChunkedManifest(plaintext: string): PrivateVaultChunkedManifest {
  let manifest: Record<string, unknown>;
  try {
    const parsed = JSON.parse(plaintext);
    if (!isPlainObject(parsed)) {
      throw new Error("not an object");
    }
    manifest = parsed;
  } catch {
    throw new SelfCustodialTxError("Corrupted chunk manifest inside WLS_PQ_CHUNKED_VAULT/1 header.");
  }

  const expectedManifestKeys = [
    "chunkCount",
    "chunkSize",
    "cipher",
    "contentKeyHex",
    "contentType",
    "format",
    "kdf",
    "plaintextSize",
  ].join(",");
  if (Object.keys(manifest).sort().join(",") !== expectedManifestKeys) {
    throw new SelfCustodialTxError("Chunked private vault manifest has unexpected or missing fields.");
  }
  if (
    manifest.format !== SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT ||
    manifest.cipher !== "AES-256-GCM" ||
    manifest.kdf !== "HKDF-SHA256" ||
    typeof manifest.contentKeyHex !== "string" ||
    !HEX64_RE.test(manifest.contentKeyHex) ||
    typeof manifest.contentType !== "string" ||
    manifest.contentType.length === 0 ||
    typeof manifest.plaintextSize !== "number" ||
    !Number.isSafeInteger(manifest.plaintextSize) ||
    manifest.plaintextSize < 1 ||
    manifest.plaintextSize > MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES ||
    typeof manifest.chunkSize !== "number" ||
    !Number.isSafeInteger(manifest.chunkSize) ||
    manifest.chunkSize < MIN_PRIVATE_VAULT_CHUNK_BYTES ||
    manifest.chunkSize > MAX_PRIVATE_VAULT_CHUNK_BYTES ||
    typeof manifest.chunkCount !== "number" ||
    !Number.isSafeInteger(manifest.chunkCount) ||
    manifest.chunkCount !== Math.ceil(manifest.plaintextSize / manifest.chunkSize)
  ) {
    throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/1 chunk manifest parameters.");
  }

  return {
    format: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
    cipher: "AES-256-GCM",
    kdf: "HKDF-SHA256",
    contentKeyHex: manifest.contentKeyHex,
    contentType: manifest.contentType,
    plaintextSize: manifest.plaintextSize,
    chunkSize: manifest.chunkSize,
    chunkCount: manifest.chunkCount,
  };
}

function extractChunkedContainerHeader(containerOrPrefix: Uint8Array): {
  headerLength: number;
  headerEnvelope: unknown;
} {
  if (!(containerOrPrefix instanceof Uint8Array) || !isPrivateVaultChunkedBytes(containerOrPrefix)) {
    throw new SelfCustodialTxError("Invalid or corrupted WLS_PQ_CHUNKED_VAULT/1 container header.");
  }
  const headerLength = new DataView(
    containerOrPrefix.buffer,
    containerOrPrefix.byteOffset,
    containerOrPrefix.byteLength,
  ).getUint32(PRIVATE_VAULT_CHUNKED_MAGIC.byteLength, false);
  if (
    headerLength < 2 ||
    headerLength > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES ||
    PRIVATE_VAULT_CHUNKED_PREFIX_BYTES + headerLength > containerOrPrefix.byteLength
  ) {
    throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/1 header length.");
  }
  const headerSlice = containerOrPrefix.subarray(
    PRIVATE_VAULT_CHUNKED_PREFIX_BYTES,
    PRIVATE_VAULT_CHUNKED_PREFIX_BYTES + headerLength,
  );
  let headerEnvelope: unknown;
  try {
    headerEnvelope = JSON.parse(utf8Dec.decode(headerSlice));
  } catch {
    throw new SelfCustodialTxError("Corrupted JSON in WLS_PQ_CHUNKED_VAULT/1 header.");
  }
  return { headerLength, headerEnvelope };
}

/**
 * Verifies the public outer structure, owner address derivation, envelopeId,
 * and ML-DSA-65 signature of a `WLS_PQ_ENVELOPE/1` private vault record without
 * needing the owner's secret key.
 */
export async function verifyPrivateVaultEnvelopeOuter(envelope: unknown): Promise<PrivateVaultEnvelope> {
  if (!isPlainObject(envelope)) {
    throw new SelfCustodialTxError("Private vault envelope must be a JSON object.");
  }
  const expectedKeys = [
    "aeadScheme",
    "coordinate",
    "createdAt",
    "envelopeId",
    "envelopeKind",
    "hLane",
    "kdfScheme",
    "kemCiphertextHex",
    "kemScheme",
    "ownerAddress",
    "ownerKemKeyId",
    "ownerPublicKey",
    "recordId",
    "schema",
    "signature",
    "signingScheme",
    "vLane",
  ].join(",");
  if (Object.keys(envelope).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Private vault envelope has unexpected or missing fields.");
  }
  if (
    envelope.schema !== SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT ||
    envelope.envelopeKind !== SELF_CUSTODIAL_PRIVATE_VAULT_KIND ||
    envelope.signingScheme !== SELF_CUSTODIAL_SCHEME ||
    envelope.kemScheme !== SELF_CUSTODIAL_KEM_SCHEME ||
    envelope.aeadScheme !== "AES-256-GCM" ||
    envelope.kdfScheme !== "HKDF-SHA256"
  ) {
    throw new SelfCustodialTxError("Unsupported private vault envelope schema or cryptographic suite.");
  }
  if (
    typeof envelope.recordId !== "string" ||
    !RECORD_ID_RE.test(envelope.recordId) ||
    typeof envelope.ownerAddress !== "string" ||
    !DEVICE_ADDR_RE.test(envelope.ownerAddress) ||
    typeof envelope.ownerPublicKey !== "string" ||
    !PUBKEY_HEX_RE.test(envelope.ownerPublicKey) ||
    typeof envelope.ownerKemKeyId !== "string" ||
    !HEX64_RE.test(envelope.ownerKemKeyId) ||
    typeof envelope.kemCiphertextHex !== "string" ||
    !KEM_CT_HEX_RE.test(envelope.kemCiphertextHex) ||
    typeof envelope.envelopeId !== "string" ||
    !HEX64_RE.test(envelope.envelopeId) ||
    typeof envelope.signature !== "string" ||
    !SIG_HEX_RE.test(envelope.signature) ||
    !isIsoUtc(envelope.createdAt)
  ) {
    throw new SelfCustodialTxError("Invalid private vault envelope field encoding.");
  }

  const coordinate = validatePsiCoordinate(envelope.coordinate);
  const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };
  const vLane = validateEncryptedLane(envelope.vLane, vCoord, "vLane");
  const hLane = validateEncryptedLane(envelope.hLane, hCoord, "hLane");

  const derivedOwnerAddr = await deriveDeviceAddress(envelope.ownerPublicKey);
  if (derivedOwnerAddr !== envelope.ownerAddress) {
    throw new SelfCustodialTxError("ownerAddress does not match ownerPublicKey.");
  }

  const unsigned: UnsignedPrivateVaultEnvelope = {
    schema: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
    envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    aeadScheme: "AES-256-GCM",
    kdfScheme: "HKDF-SHA256",
    recordId: envelope.recordId,
    ownerAddress: envelope.ownerAddress,
    ownerPublicKey: envelope.ownerPublicKey,
    ownerKemKeyId: envelope.ownerKemKeyId,
    kemCiphertextHex: envelope.kemCiphertextHex,
    coordinate,
    vLane,
    hLane,
    createdAt: envelope.createdAt,
  };

  const expectedEnvelopeId = await computePrivateVaultEnvelopeId(unsigned);
  if (expectedEnvelopeId !== envelope.envelopeId) {
    throw new SelfCustodialTxError("Private vault envelopeId mismatch (possible tampering).");
  }
  const sigValid = ml_dsa65.verify(
    fromHex(envelope.signature),
    privateVaultSigningBytes(unsigned),
    fromHex(envelope.ownerPublicKey),
  );
  if (!sigValid) {
    throw new SelfCustodialTxError("Private vault ML-DSA-65 signature verification failed.");
  }

  return {
    ...unsigned,
    envelopeId: expectedEnvelopeId,
    signature: envelope.signature,
  };
}

/**
 * Verifies the public outer structure, owner address derivation, wrapId, and
 * owner's ML-DSA-65 signature of a `PrivateVaultRecipientKeyWrap` offline
 * (usable both server-side when storing a grant and client-side before decryption).
 */
export async function verifyPrivateVaultRecipientKeyWrapOuter(
  keyWrap: unknown,
): Promise<PrivateVaultRecipientKeyWrap> {
  if (!isPlainObject(keyWrap)) {
    throw new SelfCustodialTxError("Private vault recipient key wrap must be a JSON object.");
  }
  const expectedKeys = [
    "aeadScheme",
    "coordinate",
    "createdAt",
    "envelopeKind",
    "hLane",
    "kdfScheme",
    "kemCiphertextHex",
    "kemScheme",
    "ownerAddress",
    "ownerKemKeyId",
    "ownerPublicKey",
    "recipientAddress",
    "recipientKemKeyId",
    "schema",
    "signature",
    "signingScheme",
    "sourceEnvelopeId",
    "sourceRecordId",
    "vLane",
    "wrapId",
    "wrapMode",
  ].join(",");
  if (Object.keys(keyWrap).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Private vault recipient key wrap has unexpected or missing fields.");
  }
  if (
    keyWrap.schema !== SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT ||
    keyWrap.envelopeKind !== SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND ||
    keyWrap.signingScheme !== SELF_CUSTODIAL_SCHEME ||
    keyWrap.kemScheme !== SELF_CUSTODIAL_KEM_SCHEME ||
    keyWrap.aeadScheme !== "AES-256-GCM" ||
    keyWrap.kdfScheme !== "HKDF-SHA256" ||
    (keyWrap.wrapMode !== "chunked" && keyWrap.wrapMode !== "single")
  ) {
    throw new SelfCustodialTxError("Unsupported private vault recipient key wrap schema or cryptographic suite.");
  }
  if (
    typeof keyWrap.sourceEnvelopeId !== "string" ||
    !HEX64_RE.test(keyWrap.sourceEnvelopeId) ||
    typeof keyWrap.sourceRecordId !== "string" ||
    !RECORD_ID_RE.test(keyWrap.sourceRecordId) ||
    typeof keyWrap.ownerAddress !== "string" ||
    !DEVICE_ADDR_RE.test(keyWrap.ownerAddress) ||
    typeof keyWrap.ownerPublicKey !== "string" ||
    !PUBKEY_HEX_RE.test(keyWrap.ownerPublicKey) ||
    typeof keyWrap.ownerKemKeyId !== "string" ||
    !HEX64_RE.test(keyWrap.ownerKemKeyId) ||
    typeof keyWrap.recipientAddress !== "string" ||
    !DEVICE_ADDR_RE.test(keyWrap.recipientAddress) ||
    typeof keyWrap.recipientKemKeyId !== "string" ||
    !HEX64_RE.test(keyWrap.recipientKemKeyId) ||
    typeof keyWrap.kemCiphertextHex !== "string" ||
    !KEM_CT_HEX_RE.test(keyWrap.kemCiphertextHex) ||
    typeof keyWrap.wrapId !== "string" ||
    !HEX64_RE.test(keyWrap.wrapId) ||
    typeof keyWrap.signature !== "string" ||
    !SIG_HEX_RE.test(keyWrap.signature) ||
    !isIsoUtc(keyWrap.createdAt)
  ) {
    throw new SelfCustodialTxError("Invalid field encoding in private vault recipient key wrap.");
  }

  const coordinate = validatePsiCoordinate(keyWrap.coordinate);
  const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
  const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };
  const vLane = validateEncryptedLane(keyWrap.vLane, vCoord, "vLane");
  const hLane = validateEncryptedLane(keyWrap.hLane, hCoord, "hLane");

  const derivedOwnerAddr = await deriveDeviceAddress(keyWrap.ownerPublicKey);
  if (derivedOwnerAddr !== keyWrap.ownerAddress) {
    throw new SelfCustodialTxError("Key wrap ownerAddress does not match ownerPublicKey.");
  }

  const unsigned: UnsignedPrivateVaultRecipientKeyWrap = {
    schema: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
    envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND,
    signingScheme: SELF_CUSTODIAL_SCHEME,
    kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
    aeadScheme: "AES-256-GCM",
    kdfScheme: "HKDF-SHA256",
    wrapMode: keyWrap.wrapMode,
    sourceEnvelopeId: keyWrap.sourceEnvelopeId,
    sourceRecordId: keyWrap.sourceRecordId,
    ownerAddress: keyWrap.ownerAddress,
    ownerPublicKey: keyWrap.ownerPublicKey,
    ownerKemKeyId: keyWrap.ownerKemKeyId,
    recipientAddress: keyWrap.recipientAddress,
    recipientKemKeyId: keyWrap.recipientKemKeyId,
    coordinate,
    kemCiphertextHex: keyWrap.kemCiphertextHex,
    vLane,
    hLane,
    createdAt: keyWrap.createdAt,
  };

  const expectedWrapId = await computePrivateVaultKeyWrapId(unsigned);
  if (expectedWrapId !== keyWrap.wrapId) {
    throw new SelfCustodialTxError("Private vault recipient key wrapId mismatch (possible tampering).");
  }
  let sigValid = false;
  try {
    sigValid = ml_dsa65.verify(
      fromHex(keyWrap.signature),
      privateVaultKeyWrapSigningBytes(unsigned),
      fromHex(keyWrap.ownerPublicKey),
    );
  } catch {
    sigValid = false;
  }
  if (!sigValid) {
    throw new SelfCustodialTxError("Private vault recipient key wrap ML-DSA-65 signature verification failed.");
  }

  return {
    ...unsigned,
    wrapId: expectedWrapId,
    signature: keyWrap.signature,
  };
}

async function createSignedRecipientKeyWrap(params: {
  wrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelopeId: string;
  sourceRecordId: string;
  coordinate: WlsPsiCoordinate;
  owner: PairedDeviceIdentity;
  ownerKemKeyId?: string;
  recipientBundle: DevicePqPublicBundle;
  wrappedKeyPayloadBytes: Uint8Array;
  createdAt?: string;
  kemSeed?: Uint8Array;
}): Promise<PrivateVaultRecipientKeyWrap> {
  // The owner KEM key that sealed the source file: the version 1 key unless the source says otherwise.
  const ownerKemKeyId = params.ownerKemKeyId ?? params.owner.kemKeyId;
  const createdAt = params.createdAt ?? new Date().toISOString();
  if (!isIsoUtc(createdAt)) {
    throw new SelfCustodialTxError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  }

  const vCoord: WlsPsiCoordinate = {
    wdm: params.coordinate.wdm,
    oam: params.coordinate.oam,
    pol: "V",
    dir: params.coordinate.dir,
  };
  const hCoord: WlsPsiCoordinate = {
    wdm: params.coordinate.wdm,
    oam: params.coordinate.oam,
    pol: "H",
    dir: params.coordinate.dir,
  };

  const recipientKemPk = fromHex(params.recipientBundle.kemPublicKey);
  const encap = params.kemSeed
    ? ml_kem768.encapsulate(recipientKemPk, params.kemSeed)
    : ml_kem768.encapsulate(recipientKemPk);
  const kemCiphertextHex = toHex(encap.cipherText);

  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND,
      params.wrapMode,
      params.sourceEnvelopeId,
      params.sourceRecordId,
      params.owner.address,
      ownerKemKeyId,
      params.recipientBundle.address,
      params.recipientBundle.kemKeyId,
      params.coordinate.wdm,
      params.coordinate.oam,
      params.coordinate.dir,
    ]),
  );
  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(encap.sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-V-V1", 32),
    hkdfSha256Bytes(encap.sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-H-V1", 32),
  ]);

  try {
    const payloadSha256 = await sha256BytesHex(params.wrappedKeyPayloadBytes);
    const vPlainBytes = utf8.encode(
      JSON.stringify({
        wrapMode: params.wrapMode,
        sourceEnvelopeId: params.sourceEnvelopeId,
        sourceRecordId: params.sourceRecordId,
        recipientAddress: params.recipientBundle.address,
        recipientKemKeyId: params.recipientBundle.kemKeyId,
        payloadSha256,
        coordinate: params.coordinate,
        createdAt,
      }),
    );

    const vAad = buildPrivateVaultKeyWrapLaneAad({
      lane: "V",
      wrapMode: params.wrapMode,
      sourceEnvelopeId: params.sourceEnvelopeId,
      sourceRecordId: params.sourceRecordId,
      ownerAddress: params.owner.address,
      ownerKemKeyId: ownerKemKeyId,
      recipientAddress: params.recipientBundle.address,
      recipientKemKeyId: params.recipientBundle.kemKeyId,
      kemCiphertextHex,
      coordinate: params.coordinate,
      laneCoord: vCoord,
    });
    const vEnc = await aesGcmEncryptWithAad(vKeyBytes, vPlainBytes, vAad);
    const vLane: WlsPsiEncryptedLane = { coord: vCoord, ivHex: vEnc.ivHex, ciphertextHex: vEnc.ciphertextHex };

    const hAad = buildPrivateVaultKeyWrapLaneAad({
      lane: "H",
      wrapMode: params.wrapMode,
      sourceEnvelopeId: params.sourceEnvelopeId,
      sourceRecordId: params.sourceRecordId,
      ownerAddress: params.owner.address,
      ownerKemKeyId: ownerKemKeyId,
      recipientAddress: params.recipientBundle.address,
      recipientKemKeyId: params.recipientBundle.kemKeyId,
      kemCiphertextHex,
      coordinate: params.coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: vLane.ivHex, ciphertextHex: vLane.ciphertextHex },
    });
    const hEnc = await aesGcmEncryptWithAad(hKeyBytes, params.wrappedKeyPayloadBytes, hAad);
    const hLane: WlsPsiEncryptedLane = { coord: hCoord, ivHex: hEnc.ivHex, ciphertextHex: hEnc.ciphertextHex };

    const unsigned: UnsignedPrivateVaultRecipientKeyWrap = {
      schema: SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND,
      signingScheme: SELF_CUSTODIAL_SCHEME,
      kemScheme: SELF_CUSTODIAL_KEM_SCHEME,
      aeadScheme: "AES-256-GCM",
      kdfScheme: "HKDF-SHA256",
      wrapMode: params.wrapMode,
      sourceEnvelopeId: params.sourceEnvelopeId,
      sourceRecordId: params.sourceRecordId,
      ownerAddress: params.owner.address,
      ownerPublicKey: params.owner.publicKey,
      ownerKemKeyId: ownerKemKeyId,
      recipientAddress: params.recipientBundle.address,
      recipientKemKeyId: params.recipientBundle.kemKeyId,
      coordinate: params.coordinate,
      kemCiphertextHex,
      vLane,
      hLane,
      createdAt,
    };

    const wrapId = await computePrivateVaultKeyWrapId(unsigned);
    const signature = toHex(ml_dsa65.sign(privateVaultKeyWrapSigningBytes(unsigned), fromHex(params.owner.secretKey)));
    return { ...unsigned, wrapId, signature };
  } finally {
    encap.sharedSecret.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

/** The fields of a sealed source file a recipient key wrap is bound to (owner public key in hex). */
export type PrivateVaultWrapBinding = Pick<
  PrivateVaultEnvelope,
  "envelopeId" | "recordId" | "ownerAddress" | "ownerPublicKey" | "ownerKemKeyId" | "coordinate"
>;

/**
 * Creates a version 1 recipient key wrap from an already-opened wrap source. Used for
 * version 2 owner-only source files, whose source carries its own `ownerKemKeyId`.
 */
export async function createPrivateVaultRecipientKeyWrapFromSource(
  source: PrivateVaultWrapSource,
  recipientBundle: unknown,
  options?: { createdAt?: string; kemSeed?: Uint8Array },
): Promise<PrivateVaultRecipientKeyWrap> {
  const verifiedRecipient = await verifyDevicePqPublicBundle(recipientBundle);
  return createSignedRecipientKeyWrap({
    ...source,
    recipientBundle: verifiedRecipient.bundle,
    createdAt: options?.createdAt,
    kemSeed: options?.kemSeed,
  });
}

/** Verifies a version 1 recipient key wrap and returns its payload for a given source binding. */
export async function openPrivateVaultRecipientKeyWrapPayload(params: {
  keyWrap: unknown;
  expectedWrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelope: PrivateVaultWrapBinding;
  recipient: DeviceIdentity;
  expectedCoordinate?: WlsPsiCoordinate;
}): Promise<Uint8Array> {
  return openSignedRecipientKeyWrapPayload({
    ...params,
    keyWrap: await verifyPrivateVaultRecipientKeyWrapOuter(params.keyWrap),
  });
}

async function openSignedRecipientKeyWrapPayload(params: {
  keyWrap: PrivateVaultRecipientKeyWrap;
  expectedWrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelope: PrivateVaultWrapBinding;
  recipient: DeviceIdentity;
  expectedCoordinate?: WlsPsiCoordinate;
}): Promise<Uint8Array> {
  const { keyWrap, sourceEnvelope, recipient } = params;
  if (keyWrap.wrapMode !== params.expectedWrapMode) {
    throw new SelfCustodialTxError("Private vault recipient key wrap mode does not match this sealed file.");
  }
  if (
    keyWrap.sourceEnvelopeId !== sourceEnvelope.envelopeId ||
    keyWrap.sourceRecordId !== sourceEnvelope.recordId ||
    keyWrap.ownerAddress !== sourceEnvelope.ownerAddress ||
    keyWrap.ownerPublicKey !== sourceEnvelope.ownerPublicKey ||
    keyWrap.ownerKemKeyId !== sourceEnvelope.ownerKemKeyId ||
    !psiCoordsEqual(keyWrap.coordinate, sourceEnvelope.coordinate)
  ) {
    throw new SelfCustodialTxError("Private vault recipient key wrap is not bound to this sealed file.");
  }
  if (params.expectedCoordinate !== undefined) {
    const exp = validatePsiCoordinate(params.expectedCoordinate);
    if (!psiCoordsEqual(sourceEnvelope.coordinate, exp)) {
      throw new SelfCustodialTxError("Private vault Ψ coordinate does not match the expected coordinate.");
    }
  }
  if (typeof recipient.kemSecretKey !== "string" || !KEM_SECRET_HEX_RE.test(recipient.kemSecretKey)) {
    throw new SelfCustodialTxError("Recipient device identity does not have a valid ML-KEM-768 secret key.");
  }
  const recipientKemKeyId =
    recipient.kemKeyId ?? (recipient.kemPublicKey ? await computeDeviceKemKeyId(recipient.kemPublicKey) : null);
  if (keyWrap.recipientAddress !== recipient.address || keyWrap.recipientKemKeyId !== recipientKemKeyId) {
    throw new SelfCustodialTxError("This shared sealed file was wrapped for a different device key.");
  }

  const sharedSecret = ml_kem768.decapsulate(
    fromHex(keyWrap.kemCiphertextHex),
    fromHex(recipient.kemSecretKey),
  );
  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KEY_WRAP_KIND,
      keyWrap.wrapMode,
      keyWrap.sourceEnvelopeId,
      keyWrap.sourceRecordId,
      keyWrap.ownerAddress,
      keyWrap.ownerKemKeyId,
      keyWrap.recipientAddress,
      keyWrap.recipientKemKeyId,
      keyWrap.coordinate.wdm,
      keyWrap.coordinate.oam,
      keyWrap.coordinate.dir,
    ]),
  );
  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-V-V1", 32),
    hkdfSha256Bytes(sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-H-V1", 32),
  ]);

  try {
    const vCoord: WlsPsiCoordinate = {
      wdm: keyWrap.coordinate.wdm,
      oam: keyWrap.coordinate.oam,
      pol: "V",
      dir: keyWrap.coordinate.dir,
    };
    const hCoord: WlsPsiCoordinate = {
      wdm: keyWrap.coordinate.wdm,
      oam: keyWrap.coordinate.oam,
      pol: "H",
      dir: keyWrap.coordinate.dir,
    };

    const vAad = buildPrivateVaultKeyWrapLaneAad({
      lane: "V",
      wrapMode: keyWrap.wrapMode,
      sourceEnvelopeId: keyWrap.sourceEnvelopeId,
      sourceRecordId: keyWrap.sourceRecordId,
      ownerAddress: keyWrap.ownerAddress,
      ownerKemKeyId: keyWrap.ownerKemKeyId,
      recipientAddress: keyWrap.recipientAddress,
      recipientKemKeyId: keyWrap.recipientKemKeyId,
      kemCiphertextHex: keyWrap.kemCiphertextHex,
      coordinate: keyWrap.coordinate,
      laneCoord: vCoord,
    });
    const vPlainBytes = await aesGcmDecryptWithAad(
      vKeyBytes,
      keyWrap.vLane.ivHex,
      keyWrap.vLane.ciphertextHex,
      vAad,
      "Recipient key wrap AES-256-GCM decryption failed: wrong recipient device key or tampered key wrap.",
    );

    const hAad = buildPrivateVaultKeyWrapLaneAad({
      lane: "H",
      wrapMode: keyWrap.wrapMode,
      sourceEnvelopeId: keyWrap.sourceEnvelopeId,
      sourceRecordId: keyWrap.sourceRecordId,
      ownerAddress: keyWrap.ownerAddress,
      ownerKemKeyId: keyWrap.ownerKemKeyId,
      recipientAddress: keyWrap.recipientAddress,
      recipientKemKeyId: keyWrap.recipientKemKeyId,
      kemCiphertextHex: keyWrap.kemCiphertextHex,
      coordinate: keyWrap.coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: keyWrap.vLane.ivHex, ciphertextHex: keyWrap.vLane.ciphertextHex },
    });
    const hPlainBytes = await aesGcmDecryptWithAad(
      hKeyBytes,
      keyWrap.hLane.ivHex,
      keyWrap.hLane.ciphertextHex,
      hAad,
      "Recipient key wrap AES-256-GCM decryption failed: wrong recipient device key or tampered key wrap.",
    );

    const vMeta = JSON.parse(utf8Dec.decode(vPlainBytes)) as {
      wrapMode?: string;
      sourceEnvelopeId?: string;
      sourceRecordId?: string;
      recipientAddress?: string;
      recipientKemKeyId?: string;
      payloadSha256?: string;
      coordinate?: WlsPsiCoordinate;
    };
    const actualPayloadSha256 = await sha256BytesHex(hPlainBytes);
    if (
      vMeta.wrapMode !== keyWrap.wrapMode ||
      vMeta.sourceEnvelopeId !== keyWrap.sourceEnvelopeId ||
      vMeta.sourceRecordId !== keyWrap.sourceRecordId ||
      vMeta.recipientAddress !== keyWrap.recipientAddress ||
      vMeta.recipientKemKeyId !== keyWrap.recipientKemKeyId ||
      vMeta.payloadSha256 !== actualPayloadSha256 ||
      !psiCoordsEqual(validatePsiCoordinate(vMeta.coordinate), keyWrap.coordinate)
    ) {
      throw new SelfCustodialTxError("Recipient key wrap V-lane metadata integrity check failed.");
    }

    return hPlainBytes;
  } finally {
    sharedSecret.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

/**
 * Wraps the per-file symmetric key and chunk manifest of an existing chunked
 * `WLS_PQ_CHUNKED_VAULT/1` file for an authorized grantee's verified ML-KEM-768
 * public bundle (`WLS_PQ_DEVICE_BUNDLE/1`), without re-encrypting or re-uploading
 * the encrypted file body. Accepts either the full container or just its header prefix.
 */
export async function wrapPrivateVaultChunkedKeyForRecipient(
  containerOrPrefix: Uint8Array,
  owner: PairedDeviceIdentity,
  recipientBundle: unknown,
  options?: { expectedCoordinate?: WlsPsiCoordinate; createdAt?: string; kemSeed?: Uint8Array },
): Promise<PrivateVaultRecipientKeyWrap> {
  const verifiedRecipient = await verifyDevicePqPublicBundle(recipientBundle);
  return withPrivateVaultChunkedWrapSource(containerOrPrefix, owner, options, source =>
    createSignedRecipientKeyWrap({
      ...source,
      recipientBundle: verifiedRecipient.bundle,
      createdAt: options?.createdAt,
      kemSeed: options?.kemSeed,
    }),
  );
}

/** What a recipient key wrap carries for one sealed file: its binding and the secret payload. */
export interface PrivateVaultWrapSource {
  wrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelopeId: string;
  sourceRecordId: string;
  coordinate: WlsPsiCoordinate;
  owner: PairedDeviceIdentity;
  /** KEM key ID that sealed the source; omitted for version 1 sources (the owner's ML-KEM-768 key). */
  ownerKemKeyId?: string;
  wrappedKeyPayloadBytes: Uint8Array;
}

/**
 * Opens a chunked file header with the owner's key and hands its manifest payload to
 * `wrap`; the payload is wiped afterwards. Shared by the version 1 and version 2 key wraps.
 */
export async function withPrivateVaultChunkedWrapSource<T>(
  containerOrPrefix: Uint8Array,
  owner: PairedDeviceIdentity,
  options: { expectedCoordinate?: WlsPsiCoordinate } | undefined,
  wrap: (source: PrivateVaultWrapSource) => Promise<T>,
): Promise<T> {
  const pairedOwner = await ensureDeviceKemIdentity(owner);
  const { headerEnvelope } = extractChunkedContainerHeader(containerOrPrefix);
  const openedHeader = await openPrivateVaultRecord(
    headerEnvelope,
    pairedOwner,
    options?.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : undefined,
  );
  if (openedHeader.recordType !== SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE) {
    throw new SelfCustodialTxError("Unexpected recordType in WLS_PQ_CHUNKED_VAULT/1 header.");
  }
  const manifest = parseValidatedChunkedManifest(openedHeader.plaintext);
  const payloadBytes = utf8.encode(JSON.stringify(manifest));
  try {
    return await wrap({
      wrapMode: "chunked",
      sourceEnvelopeId: openedHeader.envelopeId,
      sourceRecordId: openedHeader.recordId,
      coordinate: openedHeader.coordinate,
      owner: pairedOwner,
      wrappedKeyPayloadBytes: payloadBytes,
    });
  } finally {
    payloadBytes.fill(0);
  }
}

/**
 * Wraps the per-record symmetric V/H lane keys of an existing single-record
 * `WLS_PQ_ENVELOPE/1` private vault file for an authorized grantee's verified
 * ML-KEM-768 public bundle (`WLS_PQ_DEVICE_BUNDLE/1`) without re-uploading the file body.
 */
export async function wrapPrivateVaultRecordKeyForRecipient(
  envelope: unknown,
  owner: PairedDeviceIdentity,
  recipientBundle: unknown,
  options?: { expectedCoordinate?: WlsPsiCoordinate; createdAt?: string; kemSeed?: Uint8Array },
): Promise<PrivateVaultRecipientKeyWrap> {
  const verifiedRecipient = await verifyDevicePqPublicBundle(recipientBundle);
  return withPrivateVaultRecordWrapSource(envelope, owner, options, source =>
    createSignedRecipientKeyWrap({
      ...source,
      recipientBundle: verifiedRecipient.bundle,
      createdAt: options?.createdAt,
      kemSeed: options?.kemSeed,
    }),
  );
}

/**
 * Opens a single-record file with the owner's key and hands its lane-key payload to
 * `wrap`; every secret is wiped afterwards. Shared by the version 1 and version 2 key wraps.
 */
export async function withPrivateVaultRecordWrapSource<T>(
  envelope: unknown,
  owner: PairedDeviceIdentity,
  options: { expectedCoordinate?: WlsPsiCoordinate } | undefined,
  wrap: (source: PrivateVaultWrapSource) => Promise<T>,
): Promise<T> {
  const pairedOwner = await ensureDeviceKemIdentity(owner);
  const verifiedEnvelope = await verifyPrivateVaultEnvelopeOuter(envelope);
  if (
    verifiedEnvelope.ownerAddress !== pairedOwner.address ||
    verifiedEnvelope.ownerKemKeyId !== pairedOwner.kemKeyId
  ) {
    throw new SelfCustodialTxError("Private vault envelope belongs to a different device key.");
  }
  if (options?.expectedCoordinate !== undefined) {
    const exp = validatePsiCoordinate(options.expectedCoordinate);
    if (!psiCoordsEqual(verifiedEnvelope.coordinate, exp)) {
      throw new SelfCustodialTxError("Private vault Ψ coordinate does not match the expected coordinate.");
    }
  }

  // Verify the owner can actually open the envelope before wrapping its lane keys
  await openPrivateVaultRecord(verifiedEnvelope, pairedOwner, options);

  const sharedSecret = ml_kem768.decapsulate(
    fromHex(verifiedEnvelope.kemCiphertextHex),
    fromHex(pairedOwner.kemSecretKey),
  );
  const hkdfSalt = utf8.encode(
    portableCanonical([
      SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
      SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
      verifiedEnvelope.recordId,
      verifiedEnvelope.ownerAddress,
      verifiedEnvelope.ownerKemKeyId,
      verifiedEnvelope.coordinate.wdm,
      verifiedEnvelope.coordinate.oam,
      verifiedEnvelope.coordinate.dir,
    ]),
  );
  const [vKeyBytes, hKeyBytes] = await Promise.all([
    hkdfSha256Bytes(sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-LANE-V-V1", 32),
    hkdfSha256Bytes(sharedSecret, hkdfSalt, "NEXUS-WLS-PQ-VAULT-LANE-H-V1", 32),
  ]);
  const payloadBytes = utf8.encode(
    JSON.stringify({
      vKeyHex: toHex(vKeyBytes),
      hKeyHex: toHex(hKeyBytes),
    }),
  );
  try {
    return await wrap({
      wrapMode: "single",
      sourceEnvelopeId: verifiedEnvelope.envelopeId,
      sourceRecordId: verifiedEnvelope.recordId,
      coordinate: verifiedEnvelope.coordinate,
      owner: pairedOwner,
      wrappedKeyPayloadBytes: payloadBytes,
    });
  } finally {
    sharedSecret.fill(0);
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
    payloadBytes.fill(0);
  }
}

/**
 * Opens and authenticates a shared chunked `WLS_PQ_CHUNKED_VAULT/1` private vault file
 * client-side using a grantee's own ML-KEM-768 device key and the owner-signed
 * `PrivateVaultRecipientKeyWrap`.
 */
export async function openPrivateVaultChunkedRecordWithKeyWrap(
  container: Uint8Array,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: {
    expectedCoordinate?: WlsPsiCoordinate;
    signal?: AbortSignal;
    onProgress?: (progress: PrivateVaultChunkedProgress) => void;
  },
): Promise<OpenedPrivateVaultChunkedRecord> {
  return openPrivateVaultChunkedRecordWithWrapOpener(
    container,
    async verifiedHeader => {
      const verifiedWrap = await verifyPrivateVaultRecipientKeyWrapOuter(keyWrap);
      return openSignedRecipientKeyWrapPayload({
        keyWrap: verifiedWrap,
        expectedWrapMode: "chunked",
        sourceEnvelope: verifiedHeader,
        recipient,
        expectedCoordinate: options?.expectedCoordinate,
      });
    },
    options,
  );
}

/**
 * Shared body of every recipient-side chunked open: `openWrapPayload` receives the
 * verified file header and returns the unwrapped manifest bytes. Used by the
 * `WLS_PQ_ENVELOPE/1` key wrap above and the version 2 (X-Wing) key wrap.
 */
export async function openPrivateVaultChunkedRecordWithWrapOpener(
  container: Uint8Array,
  openWrapPayload: (verifiedHeader: PrivateVaultEnvelope) => Promise<Uint8Array>,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: PrivateVaultChunkedProgress) => void;
  },
): Promise<OpenedPrivateVaultChunkedRecord> {
  if (options?.signal?.aborted) throw createAbortError();
  const { headerLength, headerEnvelope } = extractChunkedContainerHeader(container);
  const verifiedHeader = await verifyPrivateVaultEnvelopeOuter(headerEnvelope);
  const manifestBytes = await openWrapPayload(verifiedHeader);

  let manifest: PrivateVaultChunkedManifest;
  try {
    manifest = parseValidatedChunkedManifest(utf8Dec.decode(manifestBytes));
  } finally {
    manifestBytes.fill(0);
  }

  const { plaintextSize, chunkSize, chunkCount, contentType } = manifest;
  const expectedTotalBytes =
    PRIVATE_VAULT_CHUNKED_PREFIX_BYTES +
    headerLength +
    plaintextSize +
    chunkCount * PRIVATE_VAULT_CHUNK_OVERHEAD_BYTES;
  if (container.byteLength !== expectedTotalBytes) {
    throw new SelfCustodialTxError(
      "Chunked private vault container length does not match authenticated header (truncated or modified).",
    );
  }

  const contentKey = fromHex(manifest.contentKeyHex);
  let chunkKeyBytes: Uint8Array | null = null;
  try {
    const chunkHkdfSalt = buildPrivateVaultChunkHkdfSalt(verifiedHeader);
    chunkKeyBytes = await hkdfSha256Bytes(contentKey, chunkHkdfSalt, "NEXUS-WLS-PQ-VAULT-CHUNK-KEY-V1", 32);
    const aesKey = await crypto.subtle.importKey(
      "raw",
      chunkKeyBytes as BufferSource,
      { name: "AES-GCM" },
      false,
      ["decrypt"],
    );

    const plaintextChunks: Uint8Array[] = [];
    let bytesDecrypted = 0;
    if (!options?.signal?.aborted) {
      options?.onProgress?.({
        chunksDecrypted: 0,
        totalChunks: chunkCount,
        bytesDecrypted: 0,
        totalBytes: plaintextSize,
      });
    }
    let offset = PRIVATE_VAULT_CHUNKED_PREFIX_BYTES + headerLength;
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
      if (options?.signal?.aborted) throw createAbortError();
      const remaining = plaintextSize - chunkIndex * chunkSize;
      const expectedPlainLen = Math.min(chunkSize, remaining);
      const frameLen = PRIVATE_VAULT_CHUNK_IV_BYTES + expectedPlainLen + PRIVATE_VAULT_CHUNK_TAG_BYTES;
      const iv = container.subarray(offset, offset + PRIVATE_VAULT_CHUNK_IV_BYTES);
      const ciphertextWithTag = container.subarray(offset + PRIVATE_VAULT_CHUNK_IV_BYTES, offset + frameLen);
      offset += frameLen;

      const aad = buildPrivateVaultChunkAad({
        envelopeId: verifiedHeader.envelopeId,
        recordId: verifiedHeader.recordId,
        ownerAddress: verifiedHeader.ownerAddress,
        ownerKemKeyId: verifiedHeader.ownerKemKeyId,
        coordinate: verifiedHeader.coordinate,
        chunkIndex,
        chunkCount,
        expectedPlaintextLength: expectedPlainLen,
      });

      let plainBuf: ArrayBuffer;
      try {
        plainBuf = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
          aesKey,
          ciphertextWithTag as BufferSource,
        );
      } catch {
        throw new SelfCustodialTxError(
          `Chunked private vault AES-256-GCM authentication failed at chunk ${chunkIndex}: tampered, reordered, or corrupted ciphertext.`,
        );
      }
      const plainChunk = new Uint8Array(plainBuf);
      if (plainChunk.byteLength !== expectedPlainLen) {
        throw new SelfCustodialTxError(`Chunked private vault decrypted length mismatch at chunk ${chunkIndex}.`);
      }
      plaintextChunks.push(plainChunk);
      bytesDecrypted += plainChunk.byteLength;
      if (!options?.signal?.aborted) {
        options?.onProgress?.({
          chunksDecrypted: chunkIndex + 1,
          totalChunks: chunkCount,
          bytesDecrypted,
          totalBytes: plaintextSize,
        });
      }
    }

    let cachedPlaintextBytes: Uint8Array | null = null;
    return {
      ok: true,
      format: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
      envelopeId: verifiedHeader.envelopeId,
      recordId: verifiedHeader.recordId,
      ownerAddress: verifiedHeader.ownerAddress,
      ownerKemKeyId: verifiedHeader.ownerKemKeyId,
      coordinate: verifiedHeader.coordinate,
      contentType,
      recordType: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE,
      createdAt: verifiedHeader.createdAt,
      chunkSize,
      chunkCount,
      plaintextSize,
      plaintextChunks,
      get plaintextBytes(): Uint8Array {
        if (!cachedPlaintextBytes) {
          cachedPlaintextBytes = concatUint8Arrays(plaintextChunks, plaintextSize);
        }
        return cachedPlaintextBytes;
      },
      verifiedOffline: true,
    };
  } finally {
    contentKey.fill(0);
    chunkKeyBytes?.fill(0);
  }
}

/**
 * Opens and authenticates a shared single-record `WLS_PQ_ENVELOPE/1` private vault file
 * client-side using a grantee's own ML-KEM-768 device key and the owner-signed
 * `PrivateVaultRecipientKeyWrap`.
 */
export async function openPrivateVaultRecordWithKeyWrap(
  envelope: unknown,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  return openPrivateVaultRecordWithWrapOpener(envelope, async verifiedEnvelope => {
    const verifiedWrap = await verifyPrivateVaultRecipientKeyWrapOuter(keyWrap);
    return openSignedRecipientKeyWrapPayload({
      keyWrap: verifiedWrap,
      expectedWrapMode: "single",
      sourceEnvelope: verifiedEnvelope,
      recipient,
      expectedCoordinate: options?.expectedCoordinate,
    });
  });
}

/**
 * Shared body of every recipient-side single-record open: `openWrapPayload` receives
 * the verified envelope and returns the unwrapped lane-key payload bytes.
 */
export async function openPrivateVaultRecordWithWrapOpener(
  envelope: unknown,
  openWrapPayload: (verifiedEnvelope: PrivateVaultEnvelope) => Promise<Uint8Array>,
): Promise<OpenedPrivateVaultRecord> {
  const verifiedEnvelope = await verifyPrivateVaultEnvelopeOuter(envelope);
  const laneKeyPayloadBytes = await openWrapPayload(verifiedEnvelope);

  let parsedKeys: { vKeyHex?: string; hKeyHex?: string };
  try {
    parsedKeys = JSON.parse(utf8Dec.decode(laneKeyPayloadBytes)) as { vKeyHex?: string; hKeyHex?: string };
  } catch {
    throw new SelfCustodialTxError("Corrupted lane key payload inside private vault recipient key wrap.");
  } finally {
    laneKeyPayloadBytes.fill(0);
  }
  if (
    typeof parsedKeys?.vKeyHex !== "string" ||
    !HEX64_RE.test(parsedKeys.vKeyHex) ||
    typeof parsedKeys?.hKeyHex !== "string" ||
    !HEX64_RE.test(parsedKeys.hKeyHex)
  ) {
    throw new SelfCustodialTxError("Invalid lane key material inside private vault recipient key wrap.");
  }

  const vKeyBytes = fromHex(parsedKeys.vKeyHex);
  const hKeyBytes = fromHex(parsedKeys.hKeyHex);
  try {
    const coordinate = verifiedEnvelope.coordinate;
    const vCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "V", dir: coordinate.dir };
    const hCoord: WlsPsiCoordinate = { wdm: coordinate.wdm, oam: coordinate.oam, pol: "H", dir: coordinate.dir };

    const vAad = buildPrivateVaultLaneAad({
      lane: "V",
      recordId: verifiedEnvelope.recordId,
      ownerAddress: verifiedEnvelope.ownerAddress,
      ownerKemKeyId: verifiedEnvelope.ownerKemKeyId,
      kemCiphertextHex: verifiedEnvelope.kemCiphertextHex,
      coordinate,
      laneCoord: vCoord,
    });
    const vPlainBytes = await aesGcmDecryptWithAad(
      vKeyBytes,
      verifiedEnvelope.vLane.ivHex,
      verifiedEnvelope.vLane.ciphertextHex,
      vAad,
      "Private vault AES-256-GCM decryption failed: wrong key, tampered ciphertext, or altered Ψ coordinate.",
    );

    const hAad = buildPrivateVaultLaneAad({
      lane: "H",
      recordId: verifiedEnvelope.recordId,
      ownerAddress: verifiedEnvelope.ownerAddress,
      ownerKemKeyId: verifiedEnvelope.ownerKemKeyId,
      kemCiphertextHex: verifiedEnvelope.kemCiphertextHex,
      coordinate,
      laneCoord: hCoord,
      vLaneCommitment: { ivHex: verifiedEnvelope.vLane.ivHex, ciphertextHex: verifiedEnvelope.vLane.ciphertextHex },
    });
    const hPlainBytes = await aesGcmDecryptWithAad(
      hKeyBytes,
      verifiedEnvelope.hLane.ivHex,
      verifiedEnvelope.hLane.ciphertextHex,
      hAad,
      "Private vault AES-256-GCM decryption failed: wrong key, tampered ciphertext, or altered Ψ coordinate.",
    );

    const vMeta = JSON.parse(utf8Dec.decode(vPlainBytes)) as {
      recordId?: string;
      recordType?: string;
      contentType?: string;
      payloadSha256?: string;
      coordinate?: WlsPsiCoordinate;
      createdAt?: string;
    };
    const actualPayloadSha256 = await sha256BytesHex(hPlainBytes);
    if (
      vMeta.recordId !== verifiedEnvelope.recordId ||
      vMeta.payloadSha256 !== actualPayloadSha256 ||
      typeof vMeta.contentType !== "string" ||
      typeof vMeta.recordType !== "string"
    ) {
      throw new SelfCustodialTxError("Private vault V-lane metadata integrity check failed.");
    }
    if (!psiCoordsEqual(validatePsiCoordinate(vMeta.coordinate), coordinate)) {
      throw new SelfCustodialTxError("Private vault V-lane Ψ coordinate mismatch.");
    }

    return {
      ok: true,
      envelopeId: verifiedEnvelope.envelopeId,
      recordId: verifiedEnvelope.recordId,
      ownerAddress: verifiedEnvelope.ownerAddress,
      ownerKemKeyId: verifiedEnvelope.ownerKemKeyId,
      coordinate,
      plaintext: utf8Dec.decode(hPlainBytes),
      plaintextBytes: hPlainBytes,
      contentType: vMeta.contentType,
      recordType: vMeta.recordType,
      createdAt: verifiedEnvelope.createdAt,
      verifiedOffline: true,
    };
  } finally {
    vKeyBytes.fill(0);
    hKeyBytes.fill(0);
  }
}

// ----------------------------------------------------------------------------
// Deterministic Relay Block Sealing & Offline Finality Verification (v1)
// ----------------------------------------------------------------------------

export interface RelayBlockHeader {
  schema: typeof RELAY_BLOCK_SCHEMA;
  height: number;
  previousBlockHash: string;
  merkleRoot: string;
  txCount: number;
  sealedAt: string;
  sealerAddress: string;
  sealerPublicKey: string;
  scheme: typeof SELF_CUSTODIAL_SCHEME;
  custody: typeof SELF_CUSTODIAL_CUSTODY;
}

export interface SignedRelayBlock extends RelayBlockHeader {
  transactions: SignedSelfCustodialTx[];
  blockHash: string;
  signature: string;
}

export interface VerifiedRelayBlock {
  ok: true;
  height: number;
  blockHash: string;
  previousBlockHash: string;
  merkleRoot: string;
  txCount: number;
  pqEnvelopeCount: number;
  sealedAt: string;
  sealerAddress: string;
  sealerKeyId: string;
  txIds: string[];
  verifiedOffline: true;
}

export function relayBlockSigningBytes(header: RelayBlockHeader): Uint8Array {
  return utf8.encode(portableCanonical([RELAY_BLOCK_DOMAIN, header]));
}

export async function computeRelayBlockHash(header: RelayBlockHeader): Promise<string> {
  return portableDigest(portableCanonical([RELAY_BLOCK_DOMAIN, header]));
}

/**
 * Seals an ordered batch of verified WLS_SELF_CUSTODIAL_TX/1 intents into a
 * deterministic, hash-chained WLS_RELAY_BLOCK/1 signed by an ML-DSA-65 sealer key.
 */
export async function sealRelayBlock(
  params: {
    height: number;
    previousBlockHash: string;
    transactions: readonly SignedSelfCustodialTx[];
    sealedAt?: string;
  },
  sealer: DeviceIdentity,
): Promise<SignedRelayBlock> {
  if (!Number.isSafeInteger(params.height) || params.height < 0) {
    throw new SelfCustodialTxError("Block height must be a non-negative safe integer.");
  }
  if (!HEX64_RE.test(params.previousBlockHash)) {
    throw new SelfCustodialTxError("previousBlockHash must be a 64-char lowercase hex SHA-256.");
  }
  if (!Array.isArray(params.transactions) || params.transactions.length === 0) {
    throw new SelfCustodialTxError("Cannot seal an empty block (at least 1 verified transaction required).");
  }
  if (params.transactions.length > MAX_BLOCK_TXS) {
    throw new SelfCustodialTxError(`Block exceeds maximum of ${MAX_BLOCK_TXS} transactions.`);
  }
  if (!PUBKEY_HEX_RE.test(sealer.publicKey) || !SECRET_KEY_HEX_RE.test(sealer.secretKey)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 sealer identity.");
  }
  const derivedSealerAddr = await deriveDeviceAddress(sealer.publicKey);
  if (sealer.address !== derivedSealerAddr) {
    throw new SelfCustodialTxError("Sealer address does not match its ML-DSA-65 public key.");
  }

  const seenIds = new Set<string>();
  const verifiedTxs: SignedSelfCustodialTx[] = [];
  for (const tx of params.transactions) {
    const v = await verifySelfCustodialTx(tx);
    if (seenIds.has(v.txId)) {
      throw new SelfCustodialTxError(`Duplicate transaction in block: ${v.txId}`);
    }
    seenIds.add(v.txId);
    verifiedTxs.push(tx);
  }
  // Canonical deterministic ordering by txId ascending
  verifiedTxs.sort((a, b) => (a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0));

  const txIds = verifiedTxs.map((t) => t.txId);
  const merkleRoot = await computeMempoolRoot(txIds);
  const sealedAt = params.sealedAt ?? new Date().toISOString();
  if (!isIsoUtc(sealedAt)) {
    throw new SelfCustodialTxError("sealedAt must be a canonical ISO-8601 UTC timestamp.");
  }

  const header: RelayBlockHeader = {
    schema: RELAY_BLOCK_SCHEMA,
    height: params.height,
    previousBlockHash: params.previousBlockHash,
    merkleRoot,
    txCount: verifiedTxs.length,
    sealedAt,
    sealerAddress: derivedSealerAddr,
    sealerPublicKey: sealer.publicKey,
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
  };

  const blockHash = await computeRelayBlockHash(header);
  const sigBytes = ml_dsa65.sign(relayBlockSigningBytes(header), fromHex(sealer.secretKey));
  const block: SignedRelayBlock = {
    ...header,
    transactions: verifiedTxs,
    blockHash,
    signature: toHex(sigBytes),
  };
  if (utf8.encode(JSON.stringify(block)).length > MAX_RELAY_BLOCK_BYTES) {
    throw new SelfCustodialTxError(`Sealed relay block exceeds maximum size of ${MAX_RELAY_BLOCK_BYTES} bytes.`);
  }
  return block;
}

/**
 * Verifies a WLS_RELAY_BLOCK/1 completely offline:
 * - Strict schema & field whitelist
 * - Every included transaction's ML-DSA-65 signature and canonical txId
 * - Canonical ordering & deterministic merkleRoot
 * - Deterministic blockHash & previousBlockHash continuity
 * - Sealer's ML-DSA-65 signature and wls1... address binding
 */
export async function verifyRelayBlock(
  input: unknown,
  options?: { expectedPreviousBlockHash?: string; nowMs?: number },
): Promise<VerifiedRelayBlock> {
  if (!isPlainObject(input)) {
    throw new SelfCustodialTxError("Relay block must be a JSON object.");
  }
  if (utf8.encode(JSON.stringify(input)).length > MAX_RELAY_BLOCK_BYTES) {
    throw new SelfCustodialTxError(`Relay block exceeds maximum size of ${MAX_RELAY_BLOCK_BYTES} bytes.`);
  }
  const expectedKeys = [
    "blockHash",
    "custody",
    "height",
    "merkleRoot",
    "previousBlockHash",
    "schema",
    "scheme",
    "sealedAt",
    "sealerAddress",
    "sealerPublicKey",
    "signature",
    "transactions",
    "txCount",
  ].join(",");
  if (Object.keys(input).sort().join(",") !== expectedKeys) {
    throw new SelfCustodialTxError("Relay block has unexpected or missing fields.");
  }
  if (input.schema !== RELAY_BLOCK_SCHEMA) {
    throw new SelfCustodialTxError("Unsupported relay block schema.");
  }
  if (typeof input.height !== "number" || !Number.isSafeInteger(input.height) || input.height < 0) {
    throw new SelfCustodialTxError("Invalid block height.");
  }
  if (typeof input.previousBlockHash !== "string" || !HEX64_RE.test(input.previousBlockHash)) {
    throw new SelfCustodialTxError("Invalid previousBlockHash.");
  }
  if (
    options?.expectedPreviousBlockHash !== undefined &&
    input.previousBlockHash !== options.expectedPreviousBlockHash
  ) {
    throw new SelfCustodialTxError("Block previousBlockHash does not match expected parent block.");
  }
  if (typeof input.merkleRoot !== "string" || !HEX64_RE.test(input.merkleRoot)) {
    throw new SelfCustodialTxError("Invalid merkleRoot.");
  }
  if (!isIsoUtc(input.sealedAt)) {
    throw new SelfCustodialTxError("Invalid sealedAt timestamp.");
  }
  if (input.scheme !== SELF_CUSTODIAL_SCHEME || input.custody !== SELF_CUSTODIAL_CUSTODY) {
    throw new SelfCustodialTxError("Unsupported block signing scheme or custody.");
  }
  if (typeof input.sealerPublicKey !== "string" || !PUBKEY_HEX_RE.test(input.sealerPublicKey)) {
    throw new SelfCustodialTxError("Invalid sealer ML-DSA-65 public key.");
  }
  if (typeof input.sealerAddress !== "string" || !DEVICE_ADDR_RE.test(input.sealerAddress)) {
    throw new SelfCustodialTxError("Invalid sealer wls1 address.");
  }
  const derivedSealerAddr = await deriveDeviceAddress(input.sealerPublicKey);
  if (input.sealerAddress !== derivedSealerAddr) {
    throw new SelfCustodialTxError("sealerAddress does not match sealerPublicKey.");
  }
  if (typeof input.blockHash !== "string" || !HEX64_RE.test(input.blockHash)) {
    throw new SelfCustodialTxError("Invalid blockHash.");
  }
  if (typeof input.signature !== "string" || !SIG_HEX_RE.test(input.signature)) {
    throw new SelfCustodialTxError("Invalid ML-DSA-65 block signature encoding.");
  }
  if (!Array.isArray(input.transactions) || input.transactions.length === 0 || input.transactions.length > MAX_BLOCK_TXS) {
    throw new SelfCustodialTxError("Block must contain between 1 and 500 transactions.");
  }
  if (input.txCount !== input.transactions.length) {
    throw new SelfCustodialTxError("txCount does not match transactions length.");
  }

  const txIds: string[] = [];
  let pqEnvelopeCount = 0;
  let prevId = "";
  for (const tx of input.transactions) {
    const verified = await verifySelfCustodialTx(tx, { nowMs: options?.nowMs });
    if (prevId && verified.txId <= prevId) {
      throw new SelfCustodialTxError("Block transactions must be strictly ordered by ascending txId without duplicates.");
    }
    if (verified.pqEnvelope) pqEnvelopeCount++;
    prevId = verified.txId;
    txIds.push(verified.txId);
  }

  const expectedMerkle = await computeMempoolRoot(txIds);
  if (input.merkleRoot !== expectedMerkle) {
    throw new SelfCustodialTxError("Block merkleRoot does not match included transactions.");
  }

  const header: RelayBlockHeader = {
    schema: RELAY_BLOCK_SCHEMA,
    height: input.height,
    previousBlockHash: input.previousBlockHash,
    merkleRoot: input.merkleRoot,
    txCount: input.txCount,
    sealedAt: input.sealedAt,
    sealerAddress: input.sealerAddress,
    sealerPublicKey: input.sealerPublicKey,
    scheme: SELF_CUSTODIAL_SCHEME,
    custody: SELF_CUSTODIAL_CUSTODY,
  };

  const expectedHash = await computeRelayBlockHash(header);
  if (input.blockHash !== expectedHash) {
    throw new SelfCustodialTxError("Block blockHash does not match canonical header.");
  }

  const sigValid = ml_dsa65.verify(
    fromHex(input.signature),
    relayBlockSigningBytes(header),
    fromHex(input.sealerPublicKey),
  );
  if (!sigValid) {
    throw new SelfCustodialTxError("ML-DSA-65 block sealer signature verification failed.");
  }

  const sealerKeyId = await computeDeviceKeyId(input.sealerPublicKey);
  return {
    ok: true,
    height: header.height,
    blockHash: expectedHash,
    previousBlockHash: header.previousBlockHash,
    merkleRoot: header.merkleRoot,
    txCount: header.txCount,
    pqEnvelopeCount,
    sealedAt: header.sealedAt,
    sealerAddress: header.sealerAddress,
    sealerKeyId,
    txIds,
    verifiedOffline: true,
  };
}

const PEM_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const NOSTR_NSEC_RE = /\bnsec1[02-9ac-hj-np-z]{58}\b/;
const BTC_WIF_UNCOMPRESSED_RE = /\b5[HJK][1-9A-HJ-NP-Za-km-z]{49}\b/;
const BTC_WIF_COMPRESSED_RE = /\b[KL][1-9A-HJ-NP-Za-km-z]{51}\b/;
// Hex (v1 ML-DSA-65 / ML-KEM-768) or base64/base64url (v2 X-Wing seed) secrets.
const RAW_SECRET_KEY_JSON_RE = /"(?:secretKey|kemSecretKey)"\s*:\s*"[A-Za-z0-9_\-+/]{32,}={0,2}"/;
// Encryption session state (v1/v2 ratchet sessions and session prekeys) holds raw key
// bytes under these names. JSON.stringify turns a Uint8Array into {"0":n,"1":n,...};
// a custom serialiser might emit a number array or a hex/base64 string instead.
// secretKey/kemSecretKey are included so their byte-encoded forms (e.g. JSON.stringify(xwingKeygen())) are caught too.
const SESSION_SECRET_FIELD = '"(?:secretKey|kemSecretKey|kemSecretKeyBytes|localKemSecretKeyBytes|rootKey|sendChainKey|recvChainKey)"\\s*:\\s*';
const SESSION_SECRET_JSON_RE = new RegExp(
  SESSION_SECRET_FIELD +
    "(?:" +
    '"[A-Za-z0-9_\\-+/]{32,}={0,2}"' + // hex / base64 / base64url string
    '|\\{\\s*"0"\\s*:\\s*\\d{1,3}\\s*,\\s*"1"\\s*:\\s*\\d{1,3}' + // JSON.stringify(Uint8Array)
    "|\\[\\s*\\d{1,3}(?:\\s*,\\s*\\d{1,3}){15,}\\s*\\]" + // plain byte array (16+ bytes)
    ")",
);

/**
 * Checks whether a user accidentally pasted private key material or a key backup
 * into a public form or verification box. Returns a plain-language reason if detected,
 * or null when the text looks safe. Never echoes the detected secret.
 */
export function detectAccidentalSecretMaterial(text: string): string | null {
  if (typeof text !== "string" || !text.trim()) return null;
  if (
    text.includes(SELF_CUSTODIAL_KEY_BACKUP_SCHEMA) ||
    text.includes(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA)
  ) {
    return "This looks like an encrypted device key backup (.wlskey.json). Keep backups private and only use them in Restore Backup.";
  }
  if (RAW_SECRET_KEY_JSON_RE.test(text)) {
    return "This looks like a raw private key (secretKey). Never paste private keys into public forms or verifiers.";
  }
  if (SESSION_SECRET_JSON_RE.test(text)) {
    return "This looks like private encryption session state (secret session keys). Never paste private keys into public forms or verifiers.";
  }
  if (PEM_PRIVATE_KEY_RE.test(text)) {
    return "This looks like a PEM private key. Never paste private keys into public forms or verifiers.";
  }
  if (NOSTR_NSEC_RE.test(text)) {
    return "This looks like a Nostr secret key (nsec). Never paste private keys into public forms or verifiers.";
  }
  if (BTC_WIF_UNCOMPRESSED_RE.test(text) || BTC_WIF_COMPRESSED_RE.test(text)) {
    return "This looks like a Bitcoin WIF private key. Never paste private keys into public forms or verifiers.";
  }
  return null;
}
