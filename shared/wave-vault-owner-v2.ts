import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { portableCanonical, portableDigest } from "./wls-portable-proof";
import { hkdfSha256 } from "./wls-pq-envelope";
import {
  createChunkedContainerReader,
  createPrivateVaultRecipientKeyWrapFromSource,
  deriveDefaultPsiCoordinate,
  deriveDeviceAddress,
  openPrivateVaultChunkedRecord,
  openPrivateVaultRecipientKeyWrapPayload,
  openPrivateVaultRecord,
  validatePsiCoordinate,
  verifyPrivateVaultEnvelopeOuter,
  wrapPrivateVaultChunkedKeyForRecipient,
  wrapPrivateVaultRecordKeyForRecipient,
  MAX_PRIVATE_VAULT_CHUNK_BYTES,
  MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES,
  MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES,
  MAX_PRIVATE_VAULT_PLAINTEXT_BYTES,
  MIN_PRIVATE_VAULT_CHUNK_BYTES,
  DEFAULT_PRIVATE_VAULT_CHUNK_BYTES,
  SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_MANIFEST_MEDIA_TYPE,
  SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE,
  SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
  SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
  SelfCustodialTxError,
  type ChunkedContainerReader,
  type DeviceIdentity,
  type DevicePqPublicBundle,
  type OpenedPrivateVaultChunkedRecord,
  type OpenedPrivateVaultRecord,
  type PairedDeviceIdentity,
  type PrivateVaultByteSource,
  type PrivateVaultChunkedInput,
  type PrivateVaultChunkedProgress,
  type PrivateVaultChunkedSealProgress,
  type PrivateVaultEnvelope,
  type PrivateVaultWrapBinding,
  type PrivateVaultWrapSource,
  type WlsPsiCoordinate,
} from "./wls-self-custodial-tx";
import {
  fromBase64Url,
  toBase64Url,
  xwingDecapsulate,
  xwingEncapsulate,
  ML_DSA65_PUBLIC_KEY_BYTES,
  ML_DSA65_SIGNATURE_BYTES,
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_V2_KEM_SCHEME,
  WLS_PQ_V2_SIGN_SCHEME,
  XWING_CIPHERTEXT_BYTES,
  XWING_SECRET_KEY_BYTES,
  type PqV2DevicePublicBundle,
} from "./wls-pq-envelope-v2";
import {
  chooseVaultWrapBundle,
  createKeyWrapV2,
  deviceIdentityV2,
  openKeyWrapV2Payload,
  openSharedVaultChunkedRecord,
  openSharedVaultRecord,
  privateVaultKeyWrapVersion,
  verifyPrivateVaultRecipientKeyWrapV2Outer,
  wrapPrivateVaultChunkedKeyForRecipientV2,
  wrapPrivateVaultRecordKeyForRecipientV2,
  type AnyPrivateVaultRecipientKeyWrap,
} from "./wave-vault-pq-v2";

/**
 * Owner-only Wave Vault records on `WLS_PQ_ENVELOPE/2` (spec: docs/wls-pq-envelope-v2-spec.md §12.4).
 *
 * A file a person locks for themselves is sealed with X-Wing (ML-KEM-768 + X25519) to the
 * X-Wing key derived from their own device key (§12.1). Binary fields are base64url.
 * Version 1 files keep opening unchanged; nothing stored is rewritten. Files larger than
 * 256 KiB use the `WLS_PQ_CHUNKED_VAULT/2` container (magic `WLSPQV2\0`), whose header is a
 * version 2 record. Both kinds can be shared with version 1 or version 2 key wraps.
 */
export const PRIVATE_VAULT_V2_SIGN_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-V2" as const;
export const PRIVATE_VAULT_V2_AAD_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-AAD-V2" as const;
export const PRIVATE_VAULT_V2_LANE_V_INFO = "NEXUS-WLS-PQ-VAULT-LANE-V-V2" as const;
export const PRIVATE_VAULT_V2_LANE_H_INFO = "NEXUS-WLS-PQ-VAULT-LANE-H-V2" as const;
export const PRIVATE_VAULT_CHUNKED_V2_FORMAT = "WLS_PQ_CHUNKED_VAULT/2" as const;
export const PRIVATE_VAULT_CHUNK_KEY_V2_INFO = "NEXUS-WLS-PQ-VAULT-CHUNK-KEY-V2" as const;
export const PRIVATE_VAULT_CHUNK_AAD_V2_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-CHUNK-AAD-V2" as const;
/** "WLSPQV2\0" */
export const PRIVATE_VAULT_CHUNKED_V2_MAGIC = new Uint8Array([0x57, 0x4c, 0x53, 0x50, 0x51, 0x56, 0x32, 0x00]);
export const PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES = PRIVATE_VAULT_CHUNKED_V2_MAGIC.byteLength + 4;

const CHUNK_IV_BYTES = 12;
const CHUNK_TAG_BYTES = 16;
const CHUNK_OVERHEAD_BYTES = CHUNK_IV_BYTES + CHUNK_TAG_BYTES;

export interface PrivateVaultEnvelopeV2Lane {
  coord: WlsPsiCoordinate;
  /** base64url 12-byte IV. */
  iv: string;
  /** base64url AES-256-GCM ciphertext with tag. */
  ciphertext: string;
}

export interface UnsignedPrivateVaultEnvelopeV2 {
  schema: typeof WLS_PQ_ENVELOPE_V2_SCHEMA;
  envelopeKind: typeof SELF_CUSTODIAL_PRIVATE_VAULT_KIND;
  signingScheme: typeof WLS_PQ_V2_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_V2_KEM_SCHEME;
  aeadScheme: "AES-256-GCM";
  kdfScheme: "HKDF-SHA256";
  recordId: string;
  ownerAddress: string;
  /** base64url ML-DSA-65 public key. */
  ownerPublicKey: string;
  /** The owner's derived X-Wing key ID (hex SHA-256 of the raw public key). */
  ownerKemKeyId: string;
  /** base64url X-Wing ciphertext (1120 bytes). */
  kemCiphertext: string;
  coordinate: WlsPsiCoordinate;
  vLane: PrivateVaultEnvelopeV2Lane;
  hLane: PrivateVaultEnvelopeV2Lane;
  createdAt: string;
}

export interface PrivateVaultEnvelopeV2 extends UnsignedPrivateVaultEnvelopeV2 {
  /** Lowercase hex SHA-256 of the canonical signing input. */
  envelopeId: string;
  /** base64url ML-DSA-65 signature. */
  signature: string;
}

export type AnyPrivateVaultEnvelope = PrivateVaultEnvelope | PrivateVaultEnvelopeV2;

export interface PrivateVaultChunkedManifestV2 {
  format: typeof PRIVATE_VAULT_CHUNKED_V2_FORMAT;
  cipher: "AES-256-GCM";
  kdf: "HKDF-SHA256";
  contentKeyHex: string;
  contentType: string;
  plaintextSize: number;
  chunkSize: number;
  chunkCount: number;
}

export interface SealedPrivateVaultChunkedRecordV2 {
  format: typeof PRIVATE_VAULT_CHUNKED_V2_FORMAT;
  headerEnvelope: PrivateVaultEnvelopeV2;
  headerBytes: Uint8Array;
  prefixBytes: Uint8Array;
  encryptedChunks: Uint8Array[];
  chunkSize: number;
  chunkCount: number;
  plaintextSize: number;
  totalBytes: number;
  toUint8Array(): Uint8Array;
}

export type OpenedPrivateVaultChunkedRecordV2 = Omit<OpenedPrivateVaultChunkedRecord, "format"> & {
  format: typeof PRIVATE_VAULT_CHUNKED_V2_FORMAT;
};
export type AnyOpenedPrivateVaultChunkedRecord = OpenedPrivateVaultChunkedRecord | OpenedPrivateVaultChunkedRecordV2;

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();
const utf8Strict = new TextDecoder("utf-8", { fatal: true });
const HEX64_RE = /^[a-f0-9]{64}$/;
const DEVICE_ADDR_RE = /^wls1[a-f0-9]{40}$/;
const RECORD_ID_RE = /^[a-f0-9]{32,64}$/;
const ISO_UTC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const asBuf = (b: Uint8Array) => b as BufferSource;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}
function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}
function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]*$/.test(hex)) throw new SelfCustodialTxError("Invalid hex encoding.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", asBuf(bytes))));
}
function coordsEqual(a: WlsPsiCoordinate, b: WlsPsiCoordinate): boolean {
  return a.wdm === b.wdm && a.oam === b.oam && a.pol === b.pol && a.dir === b.dir;
}
function laneCoord(c: WlsPsiCoordinate, pol: "V" | "H"): WlsPsiCoordinate {
  return { wdm: c.wdm, oam: c.oam, pol, dir: c.dir };
}
function b64u(text: unknown, label: string, bytes?: number): Uint8Array {
  if (typeof text !== "string") throw new SelfCustodialTxError(`Invalid ${label}.`);
  try {
    return fromBase64Url(text, label, bytes);
  } catch {
    throw new SelfCustodialTxError(`Invalid ${label} encoding in version 2 locked file.`);
  }
}
function createAbortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("The operation was aborted.", "AbortError");
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}
function concat(parts: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}
async function gcmEncrypt(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<{ iv: string; ciphertext: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "AES-GCM" }, false, ["encrypt"]);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(aad), tagLength: 128 }, k, asBuf(plaintext));
  return { iv: toBase64Url(iv), ciphertext: toBase64Url(new Uint8Array(ct)) };
}
async function gcmDecrypt(key: Uint8Array, lane: PrivateVaultEnvelopeV2Lane, aad: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "AES-GCM" }, false, ["decrypt"]);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBuf(b64u(lane.iv, "iv", 12)), additionalData: asBuf(aad), tagLength: 128 },
      k,
      asBuf(b64u(lane.ciphertext, "ciphertext")),
    ));
  } catch (error) {
    if (error instanceof SelfCustodialTxError) throw error;
    throw new SelfCustodialTxError(
      "Private vault AES-256-GCM decryption failed: wrong holder key, tampered ciphertext, or altered Ψ coordinate.",
    );
  }
}

// ============================================================================
// Detection
// ============================================================================

/** 1 or 2 for an owner-only private vault record, from its schema; null otherwise. No verification. */
export function privateVaultEnvelopeVersion(value: unknown): 1 | 2 | null {
  if (!isPlainObject(value) || value.envelopeKind !== SELF_CUSTODIAL_PRIVATE_VAULT_KIND) return null;
  if (value.schema === WLS_PQ_ENVELOPE_V2_SCHEMA) return 2;
  if (value.schema === SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT) return 1;
  return null;
}

/** True when the bytes begin with the `WLS_PQ_CHUNKED_VAULT/2` magic and a length field. */
export function isPrivateVaultChunkedV2Bytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES) return false;
  for (let i = 0; i < PRIVATE_VAULT_CHUNKED_V2_MAGIC.byteLength; i++) {
    if (bytes[i] !== PRIVATE_VAULT_CHUNKED_V2_MAGIC[i]) return false;
  }
  return true;
}

// ============================================================================
// Single record: key schedule
// ============================================================================

type EnvelopeHead = Pick<
  UnsignedPrivateVaultEnvelopeV2,
  "recordId" | "ownerAddress" | "ownerKemKeyId" | "kemCiphertext" | "coordinate"
>;

function recordSigningText(unsigned: UnsignedPrivateVaultEnvelopeV2): string {
  return portableCanonical([PRIVATE_VAULT_V2_SIGN_DOMAIN, unsigned]);
}
function recordHkdfSalt(h: EnvelopeHead): Uint8Array {
  return utf8.encode(portableCanonical([
    WLS_PQ_ENVELOPE_V2_SCHEMA, SELF_CUSTODIAL_PRIVATE_VAULT_KIND, h.recordId, h.ownerAddress, h.ownerKemKeyId,
    h.coordinate.wdm, h.coordinate.oam, h.coordinate.pol, h.coordinate.dir,
  ]));
}
function recordLaneInfo(label: string, c: WlsPsiCoordinate): string {
  return `${label}|${portableCanonical([c.wdm, c.oam, c.pol, c.dir])}`;
}
async function recordLaneKeys(sharedSecret: Uint8Array, h: EnvelopeHead): Promise<{ v: Uint8Array; h: Uint8Array }> {
  const salt = recordHkdfSalt(h);
  const [v, hk] = await Promise.all([
    hkdfSha256(sharedSecret, salt, recordLaneInfo(PRIVATE_VAULT_V2_LANE_V_INFO, laneCoord(h.coordinate, "V")), 32),
    hkdfSha256(sharedSecret, salt, recordLaneInfo(PRIVATE_VAULT_V2_LANE_H_INFO, laneCoord(h.coordinate, "H")), 32),
  ]);
  return { v, h: hk };
}
function recordLaneAad(lane: "V" | "H", h: EnvelopeHead, vLaneCommitment?: { iv: string; ciphertext: string }): Uint8Array {
  return utf8.encode(portableCanonical([
    PRIVATE_VAULT_V2_AAD_DOMAIN, WLS_PQ_ENVELOPE_V2_SCHEMA, lane, h.recordId, h.ownerAddress, h.ownerKemKeyId,
    h.kemCiphertext, h.coordinate, laneCoord(h.coordinate, lane), vLaneCommitment ?? null,
  ]));
}
function recordMetaText(p: {
  recordId: string; recordType: string; contentType: string; payloadSha256: string; coordinate: WlsPsiCoordinate; createdAt: string;
}): string {
  return portableCanonical({
    recordId: p.recordId, recordType: p.recordType, contentType: p.contentType,
    payloadSha256: p.payloadSha256, coordinate: p.coordinate, createdAt: p.createdAt,
  });
}

// ============================================================================
// Single record: seal, verify, open
// ============================================================================

/**
 * Seals an owner-only record with `WLS_PQ_ENVELOPE/2`: X-Wing to the owner's derived key,
 * HKDF-SHA256 V/H lane keys bound to the full Ψ coordinate, AES-256-GCM, ML-DSA-65 signature.
 */
export async function sealPrivateVaultRecordV2(
  params: {
    payload: string | Uint8Array | Record<string, unknown>;
    coordinate?: Partial<WlsPsiCoordinate>;
    recordType?: string;
    contentType?: string;
    recordId?: string;
    createdAt?: string;
    /** 64-byte X-Wing encapsulation seed; known-answer tests only. */
    eseed?: Uint8Array;
  },
  owner: DeviceIdentity,
): Promise<PrivateVaultEnvelopeV2> {
  if (typeof owner?.secretKey !== "string" || typeof owner.publicKey !== "string") {
    throw new SelfCustodialTxError("Version 2 locking needs this device's own key.");
  }
  const mine = await deviceIdentityV2(owner);
  const coordinate = deriveDefaultPsiCoordinate(owner.address, params.coordinate);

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
  if (!RECORD_ID_RE.test(recordId)) throw new SelfCustodialTxError("recordId must be 32-64 lowercase hex characters.");
  const createdAt = params.createdAt ?? new Date().toISOString();
  if (!ISO_UTC_RE.test(createdAt)) throw new SelfCustodialTxError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  const recordType = (params.recordType ?? "vault_record").trim().slice(0, 64) || "vault_record";

  const encap = xwingEncapsulate(b64u(mine.kemPublicKey, "owner X-Wing public key"), params.eseed);
  const head: EnvelopeHead = {
    recordId,
    ownerAddress: owner.address,
    ownerKemKeyId: mine.kemKeyId,
    kemCiphertext: toBase64Url(encap.cipherText),
    coordinate,
  };
  const keys = await recordLaneKeys(encap.sharedSecret, head);
  try {
    const payloadSha256 = await sha256Hex(plaintextBytes);
    const vPlain = utf8.encode(recordMetaText({ recordId, recordType, contentType, payloadSha256, coordinate, createdAt }));
    const vEnc = await gcmEncrypt(keys.v, vPlain, recordLaneAad("V", head));
    const hEnc = await gcmEncrypt(keys.h, plaintextBytes, recordLaneAad("H", head, vEnc));
    const unsigned: UnsignedPrivateVaultEnvelopeV2 = {
      schema: WLS_PQ_ENVELOPE_V2_SCHEMA,
      envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
      signingScheme: WLS_PQ_V2_SIGN_SCHEME,
      kemScheme: WLS_PQ_V2_KEM_SCHEME,
      aeadScheme: "AES-256-GCM",
      kdfScheme: "HKDF-SHA256",
      recordId,
      ownerAddress: owner.address,
      ownerPublicKey: toBase64Url(fromHex(owner.publicKey)),
      ownerKemKeyId: mine.kemKeyId,
      kemCiphertext: head.kemCiphertext,
      coordinate,
      vLane: { coord: laneCoord(coordinate, "V"), ...vEnc },
      hLane: { coord: laneCoord(coordinate, "H"), ...hEnc },
      createdAt,
    };
    const text = recordSigningText(unsigned);
    const envelopeId = await portableDigest(text);
    const signature = toBase64Url(ml_dsa65.sign(utf8.encode(text), fromHex(owner.secretKey)));
    return { ...unsigned, envelopeId, signature };
  } finally {
    encap.sharedSecret.fill(0);
    keys.v.fill(0);
    keys.h.fill(0);
  }
}

const ENVELOPE_V2_KEYS = [
  "aeadScheme", "coordinate", "createdAt", "envelopeId", "envelopeKind", "hLane", "kdfScheme", "kemCiphertext",
  "kemScheme", "ownerAddress", "ownerKemKeyId", "ownerPublicKey", "recordId", "schema", "signature", "signingScheme", "vLane",
].join(",");

function validateLane(lane: unknown, coord: WlsPsiCoordinate, label: string): PrivateVaultEnvelopeV2Lane {
  if (!isPlainObject(lane) || Object.keys(lane).sort().join(",") !== "ciphertext,coord,iv") {
    throw new SelfCustodialTxError(`Invalid ${label} in version 2 locked file.`);
  }
  const c = validatePsiCoordinate(lane.coord);
  if (!coordsEqual(c, coord)) throw new SelfCustodialTxError(`${label} coordinate does not match the locked file.`);
  b64u(lane.iv, `${label} iv`, 12);
  // At least the 16-byte AES-GCM tag: an empty locked file has a tag-only payload lane (as in version 1).
  if (b64u(lane.ciphertext, `${label} ciphertext`).length < 16) throw new SelfCustodialTxError(`Invalid ${label} ciphertext.`);
  return { coord: c, iv: lane.iv as string, ciphertext: lane.ciphertext as string };
}

/** Checks the shape, owner address, envelopeId and owner signature of a version 2 record offline. */
export async function verifyPrivateVaultEnvelopeV2Outer(envelope: unknown): Promise<PrivateVaultEnvelopeV2> {
  if (!isPlainObject(envelope)) throw new SelfCustodialTxError("Private vault envelope must be a JSON object.");
  if (Object.keys(envelope).sort().join(",") !== ENVELOPE_V2_KEYS) {
    throw new SelfCustodialTxError("Version 2 private vault envelope has unexpected or missing fields.");
  }
  const e = envelope;
  if (e.schema !== WLS_PQ_ENVELOPE_V2_SCHEMA || e.envelopeKind !== SELF_CUSTODIAL_PRIVATE_VAULT_KIND ||
    e.signingScheme !== WLS_PQ_V2_SIGN_SCHEME || e.kemScheme !== WLS_PQ_V2_KEM_SCHEME ||
    e.aeadScheme !== "AES-256-GCM" || e.kdfScheme !== "HKDF-SHA256") {
    throw new SelfCustodialTxError("Unsupported version 2 private vault schema or cryptographic suite.");
  }
  const str = (v: unknown, re: RegExp) => typeof v === "string" && re.test(v);
  if (!str(e.recordId, RECORD_ID_RE) || !str(e.ownerAddress, DEVICE_ADDR_RE) || !str(e.ownerKemKeyId, HEX64_RE) ||
    !str(e.envelopeId, HEX64_RE) || !str(e.createdAt, ISO_UTC_RE)) {
    throw new SelfCustodialTxError("Invalid field encoding in version 2 private vault envelope.");
  }
  const ownerPublicKey = b64u(e.ownerPublicKey, "owner public key", ML_DSA65_PUBLIC_KEY_BYTES);
  b64u(e.kemCiphertext, "X-Wing ciphertext", XWING_CIPHERTEXT_BYTES);
  const signature = b64u(e.signature, "signature", ML_DSA65_SIGNATURE_BYTES);
  const coordinate = validatePsiCoordinate(e.coordinate);
  const unsigned: UnsignedPrivateVaultEnvelopeV2 = {
    schema: WLS_PQ_ENVELOPE_V2_SCHEMA,
    envelopeKind: SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
    signingScheme: WLS_PQ_V2_SIGN_SCHEME,
    kemScheme: WLS_PQ_V2_KEM_SCHEME,
    aeadScheme: "AES-256-GCM",
    kdfScheme: "HKDF-SHA256",
    recordId: e.recordId as string,
    ownerAddress: e.ownerAddress as string,
    ownerPublicKey: e.ownerPublicKey as string,
    ownerKemKeyId: e.ownerKemKeyId as string,
    kemCiphertext: e.kemCiphertext as string,
    coordinate,
    vLane: validateLane(e.vLane, laneCoord(coordinate, "V"), "vLane"),
    hLane: validateLane(e.hLane, laneCoord(coordinate, "H"), "hLane"),
    createdAt: e.createdAt as string,
  };
  if ((await deriveDeviceAddress(toHex(ownerPublicKey))) !== unsigned.ownerAddress) {
    throw new SelfCustodialTxError("ownerAddress does not match ownerPublicKey.");
  }
  const text = recordSigningText(unsigned);
  if ((await portableDigest(text)) !== e.envelopeId) {
    throw new SelfCustodialTxError("Version 2 private vault envelopeId mismatch (possible tampering).");
  }
  let ok = false;
  try {
    ok = ml_dsa65.verify(signature, utf8.encode(text), ownerPublicKey);
  } catch {
    ok = false;
  }
  if (!ok) throw new SelfCustodialTxError("Version 2 private vault ML-DSA-65 signature verification failed.");
  return { ...unsigned, envelopeId: e.envelopeId as string, signature: e.signature as string };
}

/** Verifies either version of owner-only private vault record offline. */
export async function verifyAnyPrivateVaultEnvelopeOuter(
  envelope: unknown,
): Promise<{ version: 1 | 2; envelope: AnyPrivateVaultEnvelope }> {
  if (privateVaultEnvelopeVersion(envelope) === 2) {
    return { version: 2, envelope: await verifyPrivateVaultEnvelopeV2Outer(envelope) };
  }
  return { version: 1, envelope: await verifyPrivateVaultEnvelopeOuter(envelope) };
}

function checkExpectedCoordinate(actual: WlsPsiCoordinate, expected?: WlsPsiCoordinate): void {
  if (expected !== undefined && !coordsEqual(actual, validatePsiCoordinate(expected))) {
    throw new SelfCustodialTxError("Private vault Ψ coordinate does not match the expected coordinate.");
  }
}

/** The binding a recipient key wrap carries for a version 2 source (owner public key in hex). */
function wrapBindingOf(env: PrivateVaultEnvelopeV2): PrivateVaultWrapBinding {
  return {
    envelopeId: env.envelopeId,
    recordId: env.recordId,
    ownerAddress: env.ownerAddress,
    ownerPublicKey: toHex(b64u(env.ownerPublicKey, "owner public key", ML_DSA65_PUBLIC_KEY_BYTES)),
    ownerKemKeyId: env.ownerKemKeyId,
    coordinate: env.coordinate,
  };
}

/** Decapsulates with the owner's derived X-Wing key and returns the V/H lane keys. */
async function ownerLaneKeys(env: PrivateVaultEnvelopeV2, owner: DeviceIdentity): Promise<{ v: Uint8Array; h: Uint8Array }> {
  if (typeof owner?.secretKey !== "string") {
    throw new SelfCustodialTxError("This file is locked with encryption version 2. Load your device key on this device to open it.");
  }
  const mine = await deviceIdentityV2(owner);
  if (env.ownerAddress !== mine.address || env.ownerKemKeyId !== mine.kemKeyId) {
    throw new SelfCustodialTxError("Private vault envelope belongs to a different device key.");
  }
  const secret = fromBase64Url(mine.kemSecretKey, "X-Wing secret key", XWING_SECRET_KEY_BYTES);
  const sharedSecret = xwingDecapsulate(b64u(env.kemCiphertext, "X-Wing ciphertext", XWING_CIPHERTEXT_BYTES), secret);
  secret.fill(0);
  try {
    return await recordLaneKeys(sharedSecret, env);
  } finally {
    sharedSecret.fill(0);
  }
}

/** Decrypts both lanes of a verified version 2 record with its lane keys. */
async function decryptRecordV2(env: PrivateVaultEnvelopeV2, keys: { v: Uint8Array; h: Uint8Array }): Promise<OpenedPrivateVaultRecord> {
  const vPlain = await gcmDecrypt(keys.v, env.vLane, recordLaneAad("V", env));
  const payload = await gcmDecrypt(keys.h, env.hLane, recordLaneAad("H", env, { iv: env.vLane.iv, ciphertext: env.vLane.ciphertext }));
  let meta: { recordType?: unknown; contentType?: unknown };
  try {
    meta = JSON.parse(utf8Strict.decode(vPlain)) as typeof meta;
  } catch {
    throw new SelfCustodialTxError("Version 2 private vault V-lane metadata integrity check failed.");
  }
  if (typeof meta?.recordType !== "string" || typeof meta.contentType !== "string") {
    throw new SelfCustodialTxError("Version 2 private vault V-lane metadata integrity check failed.");
  }
  const expected = recordMetaText({
    recordId: env.recordId, recordType: meta.recordType, contentType: meta.contentType,
    payloadSha256: await sha256Hex(payload), coordinate: env.coordinate, createdAt: env.createdAt,
  });
  // Version 2 checks the whole V-lane metadata record exactly.
  if (utf8Dec.decode(vPlain) !== expected) {
    payload.fill(0);
    throw new SelfCustodialTxError("Version 2 private vault V-lane metadata integrity check failed.");
  }
  return {
    ok: true,
    envelopeId: env.envelopeId,
    recordId: env.recordId,
    ownerAddress: env.ownerAddress,
    ownerKemKeyId: env.ownerKemKeyId,
    coordinate: env.coordinate,
    plaintext: utf8Dec.decode(payload),
    plaintextBytes: payload,
    contentType: meta.contentType,
    recordType: meta.recordType,
    createdAt: env.createdAt,
    verifiedOffline: true,
  };
}

/** Opens a version 2 owner-only record with the owner's own device key, offline. */
export async function openPrivateVaultRecordV2(
  envelope: unknown,
  owner: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  const env = await verifyPrivateVaultEnvelopeV2Outer(envelope);
  checkExpectedCoordinate(env.coordinate, options?.expectedCoordinate);
  const keys = await ownerLaneKeys(env, owner);
  try {
    return await decryptRecordV2(env, keys);
  } finally {
    keys.v.fill(0);
    keys.h.fill(0);
  }
}

/** Unwraps a recipient key wrap (version 1 or 2) bound to a version 2 source and returns its payload. */
async function openAnyWrapPayloadForV2Source(p: {
  keyWrap: unknown;
  expectedWrapMode: "single" | "chunked";
  source: PrivateVaultEnvelopeV2;
  recipient: DeviceIdentity;
  expectedCoordinate?: WlsPsiCoordinate;
}): Promise<Uint8Array> {
  const binding = wrapBindingOf(p.source);
  if (privateVaultKeyWrapVersion(p.keyWrap) === 2) {
    return openKeyWrapV2Payload({
      keyWrap: await verifyPrivateVaultRecipientKeyWrapV2Outer(p.keyWrap),
      expectedWrapMode: p.expectedWrapMode,
      sourceEnvelope: binding,
      recipient: p.recipient,
      expectedCoordinate: p.expectedCoordinate,
    });
  }
  return openPrivateVaultRecipientKeyWrapPayload({
    keyWrap: p.keyWrap,
    expectedWrapMode: p.expectedWrapMode,
    sourceEnvelope: binding,
    recipient: p.recipient,
    expectedCoordinate: p.expectedCoordinate,
  });
}

function parseLaneKeyPayload(bytes: Uint8Array): { v: Uint8Array; h: Uint8Array } {
  let parsed: { vKeyHex?: unknown; hKeyHex?: unknown };
  try {
    parsed = JSON.parse(utf8Dec.decode(bytes)) as typeof parsed;
  } catch {
    throw new SelfCustodialTxError("Corrupted lane key payload inside private vault recipient key wrap.");
  } finally {
    bytes.fill(0);
  }
  if (!isPlainObject(parsed) || Object.keys(parsed).sort().join(",") !== "hKeyHex,vKeyHex" ||
    typeof parsed.vKeyHex !== "string" || !HEX64_RE.test(parsed.vKeyHex) ||
    typeof parsed.hKeyHex !== "string" || !HEX64_RE.test(parsed.hKeyHex)) {
    throw new SelfCustodialTxError("Invalid lane key material inside private vault recipient key wrap.");
  }
  return { v: fromHex(parsed.vKeyHex), h: fromHex(parsed.hKeyHex) };
}

/** Opens a shared version 2 single-record file with a version 1 or version 2 key wrap. */
export async function openSharedPrivateVaultRecordV2(
  envelope: unknown,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  const env = await verifyPrivateVaultEnvelopeV2Outer(envelope);
  const payload = await openAnyWrapPayloadForV2Source({
    keyWrap, expectedWrapMode: "single", source: env, recipient, expectedCoordinate: options?.expectedCoordinate,
  });
  const keys = parseLaneKeyPayload(payload);
  try {
    return await decryptRecordV2(env, keys);
  } finally {
    keys.v.fill(0);
    keys.h.fill(0);
  }
}

/**
 * Opens a version 2 single record with the owner's key and hands its lane-key payload to
 * `wrap`. The source carries the owner's X-Wing key ID, which every key wrap binds to.
 */
export async function withPrivateVaultRecordV2WrapSource<T>(
  envelope: unknown,
  owner: PairedDeviceIdentity,
  options: { expectedCoordinate?: WlsPsiCoordinate } | undefined,
  wrap: (source: PrivateVaultWrapSource) => Promise<T>,
): Promise<T> {
  const env = await verifyPrivateVaultEnvelopeV2Outer(envelope);
  checkExpectedCoordinate(env.coordinate, options?.expectedCoordinate);
  const keys = await ownerLaneKeys(env, owner);
  let payloadBytes: Uint8Array | null = null;
  try {
    // The owner must be able to open the record before its keys are shared.
    const opened = await decryptRecordV2(env, keys);
    opened.plaintextBytes.fill(0);
    payloadBytes = utf8.encode(JSON.stringify({ vKeyHex: toHex(keys.v), hKeyHex: toHex(keys.h) }));
    return await wrap({
      wrapMode: "single",
      sourceEnvelopeId: env.envelopeId,
      sourceRecordId: env.recordId,
      coordinate: env.coordinate,
      owner,
      ownerKemKeyId: env.ownerKemKeyId,
      wrappedKeyPayloadBytes: payloadBytes,
    });
  } finally {
    keys.v.fill(0);
    keys.h.fill(0);
    payloadBytes?.fill(0);
  }
}

// ============================================================================
// Chunked container (WLS_PQ_CHUNKED_VAULT/2)
// ============================================================================

function chunkHkdfSalt(h: PrivateVaultEnvelopeV2): Uint8Array {
  return utf8.encode(portableCanonical([
    PRIVATE_VAULT_CHUNKED_V2_FORMAT, h.envelopeId, h.recordId, h.ownerAddress, h.ownerKemKeyId,
    h.coordinate.wdm, h.coordinate.oam, h.coordinate.pol, h.coordinate.dir,
  ]));
}
function chunkAad(h: PrivateVaultEnvelopeV2, chunkIndex: number, chunkCount: number, length: number): Uint8Array {
  return utf8.encode(portableCanonical([
    PRIVATE_VAULT_CHUNK_AAD_V2_DOMAIN, PRIVATE_VAULT_CHUNKED_V2_FORMAT, h.envelopeId, h.recordId, h.ownerAddress,
    h.ownerKemKeyId, h.coordinate, chunkIndex, chunkCount, chunkIndex === chunkCount - 1, length,
  ]));
}
async function chunkAesKey(contentKey: Uint8Array, header: PrivateVaultEnvelopeV2, usage: KeyUsage): Promise<CryptoKey> {
  const raw = await hkdfSha256(contentKey, chunkHkdfSalt(header), PRIVATE_VAULT_CHUNK_KEY_V2_INFO, 32);
  try {
    return await crypto.subtle.importKey("raw", asBuf(raw), { name: "AES-GCM" }, false, [usage]);
  } finally {
    raw.fill(0);
  }
}

const MANIFEST_KEYS = "chunkCount,chunkSize,cipher,contentKeyHex,contentType,format,kdf,plaintextSize";

function parseManifestV2(plaintext: string): PrivateVaultChunkedManifestV2 {
  let m: Record<string, unknown>;
  try {
    const parsed = JSON.parse(plaintext);
    if (!isPlainObject(parsed)) throw new Error("not an object");
    m = parsed;
  } catch {
    throw new SelfCustodialTxError("Corrupted chunk manifest inside WLS_PQ_CHUNKED_VAULT/2 header.");
  }
  if (Object.keys(m).sort().join(",") !== MANIFEST_KEYS) {
    throw new SelfCustodialTxError("Chunked private vault manifest has unexpected or missing fields.");
  }
  const int = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
  if (m.format !== PRIVATE_VAULT_CHUNKED_V2_FORMAT || m.cipher !== "AES-256-GCM" || m.kdf !== "HKDF-SHA256" ||
    typeof m.contentKeyHex !== "string" || !HEX64_RE.test(m.contentKeyHex) ||
    typeof m.contentType !== "string" || m.contentType.length === 0 ||
    !int(m.plaintextSize) || m.plaintextSize < 1 || m.plaintextSize > MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES ||
    !int(m.chunkSize) || m.chunkSize < MIN_PRIVATE_VAULT_CHUNK_BYTES || m.chunkSize > MAX_PRIVATE_VAULT_CHUNK_BYTES ||
    !int(m.chunkCount) || m.chunkCount !== Math.ceil(m.plaintextSize / m.chunkSize)) {
    throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/2 chunk manifest parameters.");
  }
  return {
    format: PRIVATE_VAULT_CHUNKED_V2_FORMAT, cipher: "AES-256-GCM", kdf: "HKDF-SHA256",
    contentKeyHex: m.contentKeyHex, contentType: m.contentType,
    plaintextSize: m.plaintextSize, chunkSize: m.chunkSize, chunkCount: m.chunkCount,
  };
}

/** Seals a large owner-only file into a `WLS_PQ_CHUNKED_VAULT/2` container on this device. */
export async function sealPrivateVaultChunkedRecordV2(
  params: {
    payload: Uint8Array | PrivateVaultByteSource;
    coordinate?: Partial<WlsPsiCoordinate>;
    contentType?: string;
    chunkSize?: number;
    recordId?: string;
    createdAt?: string;
    eseed?: Uint8Array;
  },
  owner: DeviceIdentity,
  options?: { signal?: AbortSignal; onProgress?: (progress: PrivateVaultChunkedSealProgress) => void },
): Promise<SealedPrivateVaultChunkedRecordV2> {
  if (options?.signal?.aborted) throw createAbortError();
  const source: PrivateVaultByteSource = params.payload instanceof Uint8Array
    ? { byteLength: params.payload.byteLength, readSlice: (s, e) => (params.payload as Uint8Array).subarray(s, e) }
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
  if (!Number.isSafeInteger(chunkSize) || chunkSize < MIN_PRIVATE_VAULT_CHUNK_BYTES || chunkSize > MAX_PRIVATE_VAULT_CHUNK_BYTES) {
    throw new SelfCustodialTxError(
      `Private vault chunk size must be between ${MIN_PRIVATE_VAULT_CHUNK_BYTES} and ${MAX_PRIVATE_VAULT_CHUNK_BYTES} bytes.`,
    );
  }
  const chunkCount = Math.ceil(plaintextSize / chunkSize);
  const contentType = (params.contentType ?? "application/octet-stream").trim() || "application/octet-stream";
  const contentKey = new Uint8Array(32);
  crypto.getRandomValues(contentKey);
  const manifestBytes = utf8.encode(JSON.stringify({
    format: PRIVATE_VAULT_CHUNKED_V2_FORMAT, cipher: "AES-256-GCM", kdf: "HKDF-SHA256",
    contentKeyHex: toHex(contentKey), contentType, plaintextSize, chunkSize, chunkCount,
  } satisfies PrivateVaultChunkedManifestV2));
  try {
    const headerEnvelope = await sealPrivateVaultRecordV2({
      payload: manifestBytes,
      coordinate: params.coordinate,
      recordType: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE,
      contentType: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_MANIFEST_MEDIA_TYPE,
      recordId: params.recordId,
      createdAt: params.createdAt,
      eseed: params.eseed,
    }, owner);
    const headerBytes = utf8.encode(JSON.stringify(headerEnvelope));
    if (headerBytes.byteLength > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES) {
      throw new SelfCustodialTxError("Chunked private vault header exceeds maximum allowed size.");
    }
    const prefixBytes = new Uint8Array(PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES);
    prefixBytes.set(PRIVATE_VAULT_CHUNKED_V2_MAGIC, 0);
    new DataView(prefixBytes.buffer).setUint32(PRIVATE_VAULT_CHUNKED_V2_MAGIC.byteLength, headerBytes.byteLength, false);
    const aesKey = await chunkAesKey(contentKey, headerEnvelope, "encrypt");

    const encryptedChunks: Uint8Array[] = [];
    let bytesEncrypted = 0;
    options?.onProgress?.({ chunksEncrypted: 0, totalChunks: chunkCount, bytesEncrypted: 0, totalBytes: plaintextSize });
    for (let i = 0; i < chunkCount; i++) {
      if (options?.signal?.aborted) throw createAbortError();
      const start = i * chunkSize;
      const end = Math.min(start + chunkSize, plaintextSize);
      const plain = await source.readSlice(start, end);
      if (options?.signal?.aborted) throw createAbortError();
      if (plain.byteLength !== end - start) {
        throw new SelfCustodialTxError(
          `Private vault source read truncated at chunk ${i}: expected ${end - start} bytes, got ${plain.byteLength}.`,
        );
      }
      const iv = new Uint8Array(CHUNK_IV_BYTES);
      crypto.getRandomValues(iv);
      const ct = new Uint8Array(await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(chunkAad(headerEnvelope, i, chunkCount, end - start)), tagLength: 128 },
        aesKey,
        asBuf(plain),
      ));
      const frame = new Uint8Array(CHUNK_IV_BYTES + ct.byteLength);
      frame.set(iv, 0);
      frame.set(ct, CHUNK_IV_BYTES);
      encryptedChunks.push(frame);
      bytesEncrypted += end - start;
      if (!options?.signal?.aborted) {
        options?.onProgress?.({ chunksEncrypted: i + 1, totalChunks: chunkCount, bytesEncrypted, totalBytes: plaintextSize });
      }
    }
    if (options?.signal?.aborted) throw createAbortError();
    const totalBytes = prefixBytes.byteLength + headerBytes.byteLength + plaintextSize + chunkCount * CHUNK_OVERHEAD_BYTES;
    return {
      format: PRIVATE_VAULT_CHUNKED_V2_FORMAT,
      headerEnvelope, headerBytes, prefixBytes, encryptedChunks, chunkSize, chunkCount, plaintextSize, totalBytes,
      toUint8Array: () => concat([prefixBytes, headerBytes, ...encryptedChunks], totalBytes),
    };
  } finally {
    contentKey.fill(0);
    manifestBytes.fill(0);
  }
}

/** Reads the prefix and version 2 header of a chunked container (or just its header prefix). */
export function extractChunkedV2Header(containerOrPrefix: Uint8Array): { headerLength: number; headerEnvelope: unknown } {
  if (!(containerOrPrefix instanceof Uint8Array) || !isPrivateVaultChunkedV2Bytes(containerOrPrefix)) {
    throw new SelfCustodialTxError("Invalid or corrupted WLS_PQ_CHUNKED_VAULT/2 container header.");
  }
  const headerLength = new DataView(containerOrPrefix.buffer, containerOrPrefix.byteOffset, containerOrPrefix.byteLength)
    .getUint32(PRIVATE_VAULT_CHUNKED_V2_MAGIC.byteLength, false);
  if (headerLength < 2 || headerLength > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES ||
    PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES + headerLength > containerOrPrefix.byteLength) {
    throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/2 header length.");
  }
  try {
    return {
      headerLength,
      headerEnvelope: JSON.parse(utf8Dec.decode(containerOrPrefix.subarray(
        PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES, PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES + headerLength,
      ))),
    };
  } catch {
    throw new SelfCustodialTxError("Corrupted JSON in WLS_PQ_CHUNKED_VAULT/2 header.");
  }
}

/**
 * Shared body of every version 2 chunked open: reads the header, lets `openManifest`
 * return the manifest bytes (owner key or recipient key wrap), then decrypts every chunk.
 */
async function openChunkedV2(
  container: PrivateVaultChunkedInput,
  openManifest: (header: PrivateVaultEnvelopeV2) => Promise<Uint8Array>,
  options?: { expectedCoordinate?: WlsPsiCoordinate; signal?: AbortSignal; onProgress?: (p: PrivateVaultChunkedProgress) => void },
): Promise<OpenedPrivateVaultChunkedRecordV2> {
  const reader: ChunkedContainerReader = createChunkedContainerReader(container, options?.signal);
  let completed = false;
  try {
    if (options?.signal?.aborted) throw createAbortError();
    const prefix = await reader.readExact(PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES);
    if (!prefix || !isPrivateVaultChunkedV2Bytes(prefix)) {
      throw new SelfCustodialTxError("Invalid or corrupted WLS_PQ_CHUNKED_VAULT/2 container header.");
    }
    const headerLength = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength)
      .getUint32(PRIVATE_VAULT_CHUNKED_V2_MAGIC.byteLength, false);
    if (headerLength < 2 || headerLength > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES ||
      (reader.knownByteLength !== null && PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES + headerLength > reader.knownByteLength)) {
      throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/2 header length.");
    }
    const headerSlice = await reader.readExact(headerLength);
    if (!headerSlice) throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT/2 header length.");
    let headerJson: unknown;
    try {
      headerJson = JSON.parse(utf8Dec.decode(headerSlice));
    } catch {
      throw new SelfCustodialTxError("Corrupted JSON in WLS_PQ_CHUNKED_VAULT/2 header.");
    }
    const header = await verifyPrivateVaultEnvelopeV2Outer(headerJson);
    checkExpectedCoordinate(header.coordinate, options?.expectedCoordinate);
    const manifestBytes = await openManifest(header);
    let manifest: PrivateVaultChunkedManifestV2;
    try {
      manifest = parseManifestV2(utf8Dec.decode(manifestBytes));
    } finally {
      manifestBytes.fill(0);
    }
    const { plaintextSize, chunkSize, chunkCount, contentType } = manifest;
    const expectedTotal = PRIVATE_VAULT_CHUNKED_V2_PREFIX_BYTES + headerLength + plaintextSize + chunkCount * CHUNK_OVERHEAD_BYTES;
    if (reader.knownByteLength !== null && reader.knownByteLength !== expectedTotal) {
      throw new SelfCustodialTxError(
        "Chunked private vault container length does not match authenticated header (truncated or modified).",
      );
    }
    const contentKey = fromHex(manifest.contentKeyHex);
    let aesKey: CryptoKey;
    try {
      aesKey = await chunkAesKey(contentKey, header, "decrypt");
    } finally {
      contentKey.fill(0);
    }
    const plaintextChunks: Uint8Array[] = [];
    let bytesDecrypted = 0;
    if (!options?.signal?.aborted) {
      options?.onProgress?.({ chunksDecrypted: 0, totalChunks: chunkCount, bytesDecrypted: 0, totalBytes: plaintextSize });
    }
    for (let i = 0; i < chunkCount; i++) {
      if (options?.signal?.aborted) throw createAbortError();
      const len = Math.min(chunkSize, plaintextSize - i * chunkSize);
      const frameLen = CHUNK_IV_BYTES + len + CHUNK_TAG_BYTES;
      const frame = await reader.readExact(frameLen);
      if (!frame) {
        throw new SelfCustodialTxError(
          "Chunked private vault container length does not match authenticated header (truncated or modified).",
        );
      }
      let plainBuf: ArrayBuffer;
      try {
        plainBuf = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: asBuf(frame.subarray(0, CHUNK_IV_BYTES)), additionalData: asBuf(chunkAad(header, i, chunkCount, len)), tagLength: 128 },
          aesKey,
          asBuf(frame.subarray(CHUNK_IV_BYTES, frameLen)),
        );
      } catch {
        throw new SelfCustodialTxError(
          `Chunked private vault AES-256-GCM authentication failed at chunk ${i}: tampered, reordered, or corrupted ciphertext.`,
        );
      }
      const plain = new Uint8Array(plainBuf);
      if (plain.byteLength !== len) throw new SelfCustodialTxError(`Chunked private vault decrypted length mismatch at chunk ${i}.`);
      plaintextChunks.push(plain);
      bytesDecrypted += len;
      if (!options?.signal?.aborted) {
        options?.onProgress?.({ chunksDecrypted: i + 1, totalChunks: chunkCount, bytesDecrypted, totalBytes: plaintextSize });
      }
    }
    if (options?.signal?.aborted) throw createAbortError();
    if (await reader.hasTrailingBytes()) {
      throw new SelfCustodialTxError(
        "Chunked private vault container length does not match authenticated header (truncated or modified).",
      );
    }
    completed = true;
    let cached: Uint8Array | null = null;
    return {
      ok: true,
      format: PRIVATE_VAULT_CHUNKED_V2_FORMAT,
      envelopeId: header.envelopeId,
      recordId: header.recordId,
      ownerAddress: header.ownerAddress,
      ownerKemKeyId: header.ownerKemKeyId,
      coordinate: header.coordinate,
      contentType,
      recordType: SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE,
      createdAt: header.createdAt,
      chunkSize,
      chunkCount,
      plaintextSize,
      plaintextChunks,
      get plaintextBytes(): Uint8Array {
        if (!cached) cached = concat(plaintextChunks, plaintextSize);
        return cached;
      },
      verifiedOffline: true,
    };
  } finally {
    await reader.close(!completed);
  }
}

async function openOwnerChunkedHeader(header: PrivateVaultEnvelopeV2, owner: DeviceIdentity): Promise<Uint8Array> {
  const keys = await ownerLaneKeys(header, owner);
  try {
    const opened = await decryptRecordV2(header, keys);
    if (opened.recordType !== SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_RECORD_TYPE) {
      opened.plaintextBytes.fill(0);
      throw new SelfCustodialTxError("Unexpected recordType in WLS_PQ_CHUNKED_VAULT/2 header.");
    }
    return opened.plaintextBytes;
  } finally {
    keys.v.fill(0);
    keys.h.fill(0);
  }
}

/** Opens a `WLS_PQ_CHUNKED_VAULT/2` container with the owner's own key (bytes, slices or a stream). */
export async function openPrivateVaultChunkedRecordV2(
  container: PrivateVaultChunkedInput,
  owner: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate; signal?: AbortSignal; onProgress?: (p: PrivateVaultChunkedProgress) => void },
): Promise<OpenedPrivateVaultChunkedRecordV2> {
  return openChunkedV2(container, header => openOwnerChunkedHeader(header, owner), options);
}

/** Opens a shared `WLS_PQ_CHUNKED_VAULT/2` container with a version 1 or version 2 key wrap. */
export async function openSharedPrivateVaultChunkedRecordV2(
  container: PrivateVaultChunkedInput,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate; signal?: AbortSignal; onProgress?: (p: PrivateVaultChunkedProgress) => void },
): Promise<OpenedPrivateVaultChunkedRecordV2> {
  return openChunkedV2(container, async header => {
    const payload = await openAnyWrapPayloadForV2Source({
      keyWrap, expectedWrapMode: "chunked", source: header, recipient, expectedCoordinate: options?.expectedCoordinate,
    });
    // The wrapped manifest must describe this file exactly.
    try {
      parseManifestV2(utf8Dec.decode(payload));
    } catch (error) {
      payload.fill(0);
      throw error;
    }
    return payload;
  }, options);
}

/** Opens a version 2 chunked header with the owner's key and hands its manifest to `wrap`. */
export async function withPrivateVaultChunkedV2WrapSource<T>(
  containerOrPrefix: Uint8Array,
  owner: PairedDeviceIdentity,
  options: { expectedCoordinate?: WlsPsiCoordinate } | undefined,
  wrap: (source: PrivateVaultWrapSource) => Promise<T>,
): Promise<T> {
  const header = await verifyPrivateVaultEnvelopeV2Outer(extractChunkedV2Header(containerOrPrefix).headerEnvelope);
  checkExpectedCoordinate(header.coordinate, options?.expectedCoordinate);
  const manifestBytes = await openOwnerChunkedHeader(header, owner);
  let payloadBytes: Uint8Array | null = null;
  try {
    payloadBytes = utf8.encode(JSON.stringify(parseManifestV2(utf8Dec.decode(manifestBytes))));
    return await wrap({
      wrapMode: "chunked",
      sourceEnvelopeId: header.envelopeId,
      sourceRecordId: header.recordId,
      coordinate: header.coordinate,
      owner,
      ownerKemKeyId: header.ownerKemKeyId,
      wrappedKeyPayloadBytes: payloadBytes,
    });
  } finally {
    manifestBytes.fill(0);
    payloadBytes?.fill(0);
  }
}

// ============================================================================
// Version-aware helpers used by the app
// ============================================================================

/** Opens an owner-only single record of either version with the owner's key. */
export async function openAnyPrivateVaultRecord(
  envelope: unknown,
  owner: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  return privateVaultEnvelopeVersion(envelope) === 2
    ? openPrivateVaultRecordV2(envelope, owner, options)
    : openPrivateVaultRecord(envelope, owner, options);
}

/** Opens a shared single record of either version with a key wrap of either version. */
export async function openAnySharedVaultRecord(
  envelope: unknown,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  return privateVaultEnvelopeVersion(envelope) === 2
    ? openSharedPrivateVaultRecordV2(envelope, keyWrap, recipient, options)
    : openSharedVaultRecord(envelope, keyWrap, recipient, options);
}

/** Opens a shared chunked container of either version with a key wrap of either version. */
export async function openAnySharedVaultChunkedRecord(
  container: Uint8Array,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate; signal?: AbortSignal; onProgress?: (p: PrivateVaultChunkedProgress) => void },
): Promise<AnyOpenedPrivateVaultChunkedRecord> {
  return isPrivateVaultChunkedV2Bytes(container)
    ? openSharedPrivateVaultChunkedRecordV2(container, keyWrap, recipient, options)
    : openSharedVaultChunkedRecord(container, keyWrap, recipient, options);
}

/**
 * Opens an owner's chunked container of either version. `version` comes from the
 * container's first bytes, which the caller has already read.
 */
export async function openAnyPrivateVaultChunkedRecord(
  container: PrivateVaultChunkedInput,
  owner: DeviceIdentity,
  version: 1 | 2,
  options?: { expectedCoordinate?: WlsPsiCoordinate; signal?: AbortSignal; onProgress?: (p: PrivateVaultChunkedProgress) => void },
): Promise<AnyOpenedPrivateVaultChunkedRecord> {
  return version === 2
    ? openPrivateVaultChunkedRecordV2(container, owner, options)
    : openPrivateVaultChunkedRecord(container, owner, options);
}

type ChosenBundle = { version: 1; bundle: DevicePqPublicBundle } | { version: 2; bundle: PqV2DevicePublicBundle };

async function wrapSourceFor(chosen: ChosenBundle, source: PrivateVaultWrapSource): Promise<AnyPrivateVaultRecipientKeyWrap> {
  return chosen.version === 2
    ? createKeyWrapV2(source, chosen.bundle)
    : createPrivateVaultRecipientKeyWrapFromSource(source, chosen.bundle);
}

/**
 * Wraps the key of an owner-only single record (either version) for a recipient. The wrap
 * version follows the recipient's published keys (spec §8), independent of the file version.
 */
export async function wrapAnyVaultRecordForRecipient(
  envelope: unknown,
  owner: PairedDeviceIdentity,
  recipientBundle: unknown,
  recipientBundleV2: unknown,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<AnyPrivateVaultRecipientKeyWrap> {
  const chosen = await chooseVaultWrapBundle(recipientBundle, recipientBundleV2 ?? null);
  if (privateVaultEnvelopeVersion(envelope) === 2) {
    return withPrivateVaultRecordV2WrapSource(envelope, owner, options, source => wrapSourceFor(chosen, source));
  }
  return chosen.version === 2
    ? wrapPrivateVaultRecordKeyForRecipientV2(envelope, owner, chosen.bundle, options)
    : wrapPrivateVaultRecordKeyForRecipient(envelope, owner, chosen.bundle, options);
}

/** Chunked counterpart of `wrapAnyVaultRecordForRecipient` (full container or header prefix). */
export async function wrapAnyVaultChunkedForRecipient(
  containerOrPrefix: Uint8Array,
  owner: PairedDeviceIdentity,
  recipientBundle: unknown,
  recipientBundleV2: unknown,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<AnyPrivateVaultRecipientKeyWrap> {
  const chosen = await chooseVaultWrapBundle(recipientBundle, recipientBundleV2 ?? null);
  if (isPrivateVaultChunkedV2Bytes(containerOrPrefix)) {
    return withPrivateVaultChunkedV2WrapSource(containerOrPrefix, owner, options, source => wrapSourceFor(chosen, source));
  }
  return chosen.version === 2
    ? wrapPrivateVaultChunkedKeyForRecipientV2(containerOrPrefix, owner, chosen.bundle, options)
    : wrapPrivateVaultChunkedKeyForRecipient(containerOrPrefix, owner, chosen.bundle, options);
}

