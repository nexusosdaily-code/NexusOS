import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { portableCanonical, portableDigest } from "./wls-portable-proof";
import {
  deriveDeviceAddress,
  openPrivateVaultChunkedRecordWithKeyWrap,
  openPrivateVaultChunkedRecordWithWrapOpener,
  openPrivateVaultRecordWithKeyWrap,
  openPrivateVaultRecordWithWrapOpener,
  validatePsiCoordinate,
  verifyDevicePqPublicBundle,
  verifyPrivateVaultRecipientKeyWrapOuter,
  withPrivateVaultChunkedWrapSource,
  withPrivateVaultRecordWrapSource,
  SelfCustodialTxError,
  type DeviceIdentity,
  type DevicePqPublicBundle,
  type OpenedPrivateVaultChunkedRecord,
  type OpenedPrivateVaultRecord,
  type PairedDeviceIdentity,
  type PrivateVaultChunkedProgress,
  type PrivateVaultWrapBinding,
  type PrivateVaultKeyWrapMode,
  type PrivateVaultRecipientKeyWrap,
  type PrivateVaultWrapSource,
  type WlsPsiCoordinate,
} from "./wls-self-custodial-tx";
import { hkdfSha256 } from "./wls-pq-envelope";
import {
  attachXWingToIdentity,
  fromBase64Url,
  toBase64Url,
  toPqV2PublicBundle,
  verifyPqV2PublicBundle,
  xwingDecapsulate,
  xwingEncapsulate,
  ML_DSA65_PUBLIC_KEY_BYTES,
  ML_DSA65_SIGNATURE_BYTES,
  WLS_PQ_V2_KEM_SCHEME,
  WLS_PQ_V2_SIGN_SCHEME,
  XWING_CIPHERTEXT_BYTES,
  XWING_SECRET_KEY_BYTES,
  type PqV2DeviceIdentity,
  type PqV2DevicePublicBundle,
} from "./wls-pq-envelope-v2";

/**
 * Wave Vault on `WLS_PQ_ENVELOPE/2` (spec: docs/wls-pq-envelope-v2-spec.md §12).
 *
 * - Every person's X-Wing key is derived from their existing device signing key, so
 *   every device and every backup that holds the version 1 key already holds the
 *   version 2 key. Nothing stored is rewritten and no new secret has to be copied.
 * - A file shared to someone who has published a `WLS_PQ_DEVICE_BUNDLE/2` gets a
 *   `WLS_PQ_VAULT_KEY_WRAP/2` (X-Wing + base64url). Everyone else keeps getting the
 *   version 1 key wrap. Both kinds keep opening.
 */
export const PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA = "WLS_PQ_VAULT_KEY_WRAP/2" as const;
export const PRIVATE_VAULT_KEY_WRAP_V2_SIGN_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-KEY-WRAP-V2" as const;
export const PRIVATE_VAULT_KEY_WRAP_V2_AAD_DOMAIN = "NEXUS-WLS-PRIVATE-VAULT-KEY-WRAP-AAD-V2" as const;
export const PRIVATE_VAULT_KEY_WRAP_V2_LANE_V_INFO = "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-V-V2" as const;
export const PRIVATE_VAULT_KEY_WRAP_V2_LANE_H_INFO = "NEXUS-WLS-PQ-VAULT-KEY-WRAP-LANE-H-V2" as const;
/** HKDF info for the X-Wing seed derived from an existing ML-DSA-65 device secret key. */
export const DEVICE_XWING_SEED_INFO = "NEXUS-WLS-PQ-XWING-FROM-DEVICE-KEY-V2" as const;

export interface PrivateVaultKeyWrapV2Lane {
  coord: WlsPsiCoordinate;
  /** base64url 12-byte IV. */
  iv: string;
  /** base64url AES-256-GCM ciphertext with tag. */
  ciphertext: string;
}

export interface UnsignedPrivateVaultRecipientKeyWrapV2 {
  schema: typeof PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA;
  signingScheme: typeof WLS_PQ_V2_SIGN_SCHEME;
  kemScheme: typeof WLS_PQ_V2_KEM_SCHEME;
  aeadScheme: "AES-256-GCM";
  kdfScheme: "HKDF-SHA256";
  wrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelopeId: string;
  sourceRecordId: string;
  ownerAddress: string;
  /** base64url ML-DSA-65 public key of the file owner. */
  ownerPublicKey: string;
  /** The owner's KEM key ID that sealed the source file (hex): ML-KEM-768 for a version 1 file, X-Wing for a version 2 file. */
  ownerKemKeyId: string;
  recipientAddress: string;
  /** The recipient's X-Wing key ID (hex SHA-256 of the raw public key). */
  recipientKemKeyId: string;
  coordinate: WlsPsiCoordinate;
  /** base64url X-Wing ciphertext (1120 bytes). */
  kemCiphertext: string;
  vLane: PrivateVaultKeyWrapV2Lane;
  hLane: PrivateVaultKeyWrapV2Lane;
  createdAt: string;
}

export interface PrivateVaultRecipientKeyWrapV2 extends UnsignedPrivateVaultRecipientKeyWrapV2 {
  /** Lowercase hex SHA-256 of the canonical signing input. */
  wrapId: string;
  /** base64url ML-DSA-65 signature. */
  signature: string;
}

export type AnyPrivateVaultRecipientKeyWrap = PrivateVaultRecipientKeyWrap | PrivateVaultRecipientKeyWrapV2;

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();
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
    throw new SelfCustodialTxError(`Invalid ${label} encoding in version 2 key wrap.`);
  }
}

// ============================================================================
// Version 2 identity derived from the version 1 device key
// ============================================================================

/**
 * Derives the person's X-Wing seed from their existing ML-DSA-65 device secret key:
 * HKDF-SHA256(ikm = secret key bytes, salt = wls1 address, info = DEVICE_XWING_SEED_INFO, 32).
 * Deterministic, so every device and backup holding the version 1 key yields the same
 * version 2 key. Key separation comes from the distinct HKDF label.
 */
export async function deriveDeviceXWingSeed(identity: Pick<DeviceIdentity, "address" | "secretKey">): Promise<Uint8Array> {
  const secret = fromHex(identity.secretKey);
  try {
    return await hkdfSha256(secret, utf8.encode(identity.address), DEVICE_XWING_SEED_INFO, XWING_SECRET_KEY_BYTES);
  } finally {
    secret.fill(0);
  }
}

const v2IdentityCache = new Map<string, Promise<PqV2DeviceIdentity>>();

/**
 * The person's version 2 (X-Wing) identity for this device key. Same `wls1` address
 * and signer as version 1. Results are cached per key in memory only.
 */
export function deviceIdentityV2(identity: Pick<DeviceIdentity, "address" | "publicKey" | "secretKey" | "createdAt">): Promise<PqV2DeviceIdentity> {
  const cacheKey = `${identity.address}|${identity.publicKey.slice(0, 64)}|${identity.createdAt}`;
  let pending = v2IdentityCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const seed = await deriveDeviceXWingSeed(identity);
      try {
        return await attachXWingToIdentity(identity, seed);
      } finally {
        seed.fill(0);
      }
    })();
    pending.catch(() => v2IdentityCache.delete(cacheKey));
    if (v2IdentityCache.size > 16) v2IdentityCache.clear();
    v2IdentityCache.set(cacheKey, pending);
  }
  return pending;
}

/** Public `WLS_PQ_DEVICE_BUNDLE/2` for this device key (never contains a secret). */
export async function exportDevicePqV2PublicBundle(identity: PairedDeviceIdentity): Promise<PqV2DevicePublicBundle> {
  return toPqV2PublicBundle(await deviceIdentityV2(identity));
}

/**
 * Verifies a version 2 bundle and that it belongs to the same device as a verified
 * version 1 bundle (same address and signer). Returns null when it does not.
 */
export async function verifyMatchingV2Bundle(
  v1Bundle: DevicePqPublicBundle,
  v2Bundle: unknown,
): Promise<PqV2DevicePublicBundle | null> {
  if (v2Bundle === null || v2Bundle === undefined) return null;
  try {
    const verified = await verifyPqV2PublicBundle(v2Bundle);
    if (verified.address !== v1Bundle.address || verified.signerKeyId !== v1Bundle.signerKeyId ||
      verified.publicKeyHex !== v1Bundle.publicKey) return null;
    return v2Bundle as PqV2DevicePublicBundle;
  } catch {
    return null;
  }
}

// ============================================================================
// Key wrap version 2: create
// ============================================================================

function wrapSigningBytes(unsigned: UnsignedPrivateVaultRecipientKeyWrapV2): Uint8Array {
  return utf8.encode(portableCanonical([PRIVATE_VAULT_KEY_WRAP_V2_SIGN_DOMAIN, unsigned]));
}
function wrapIdOf(unsigned: UnsignedPrivateVaultRecipientKeyWrapV2): Promise<string> {
  return portableDigest(portableCanonical([PRIVATE_VAULT_KEY_WRAP_V2_SIGN_DOMAIN, unsigned]));
}
function wrapHkdfSalt(p: {
  wrapMode: PrivateVaultKeyWrapMode; sourceEnvelopeId: string; sourceRecordId: string; ownerAddress: string;
  ownerKemKeyId: string; recipientAddress: string; recipientKemKeyId: string; coordinate: WlsPsiCoordinate;
}): Uint8Array {
  return utf8.encode(portableCanonical([
    PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA, p.wrapMode, p.sourceEnvelopeId, p.sourceRecordId, p.ownerAddress,
    p.ownerKemKeyId, p.recipientAddress, p.recipientKemKeyId,
    p.coordinate.wdm, p.coordinate.oam, p.coordinate.pol, p.coordinate.dir,
  ]));
}
/** Version 2 binds the coordinate tuple into the HKDF info strings as well. */
function laneInfo(label: string, c: WlsPsiCoordinate): string {
  return `${label}|${portableCanonical([c.wdm, c.oam, c.pol, c.dir])}`;
}
function laneAad(p: {
  lane: "V" | "H"; unsigned: Omit<UnsignedPrivateVaultRecipientKeyWrapV2, "vLane" | "hLane" | "createdAt">;
  vLaneCommitment?: { iv: string; ciphertext: string };
}): Uint8Array {
  const u = p.unsigned;
  return utf8.encode(portableCanonical([
    PRIVATE_VAULT_KEY_WRAP_V2_AAD_DOMAIN, PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA, p.lane, u.wrapMode, u.sourceEnvelopeId,
    u.sourceRecordId, u.ownerAddress, u.ownerKemKeyId, u.recipientAddress, u.recipientKemKeyId, u.kemCiphertext,
    u.coordinate, laneCoord(u.coordinate, p.lane), p.vLaneCommitment ?? null,
  ]));
}
async function laneKeys(sharedSecret: Uint8Array, salt: Uint8Array, c: WlsPsiCoordinate) {
  const [v, h] = await Promise.all([
    hkdfSha256(sharedSecret, salt, laneInfo(PRIVATE_VAULT_KEY_WRAP_V2_LANE_V_INFO, laneCoord(c, "V")), 32),
    hkdfSha256(sharedSecret, salt, laneInfo(PRIVATE_VAULT_KEY_WRAP_V2_LANE_H_INFO, laneCoord(c, "H")), 32),
  ]);
  return { v, h };
}
async function gcmEncrypt(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<{ iv: string; ciphertext: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "AES-GCM" }, false, ["encrypt"]);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(aad), tagLength: 128 }, k, asBuf(plaintext));
  return { iv: toBase64Url(iv), ciphertext: toBase64Url(new Uint8Array(ct)) };
}
async function gcmDecrypt(key: Uint8Array, lane: PrivateVaultKeyWrapV2Lane, aad: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", asBuf(key), { name: "AES-GCM" }, false, ["decrypt"]);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: asBuf(b64u(lane.iv, "iv", 12)), additionalData: asBuf(aad), tagLength: 128 },
      k,
      asBuf(b64u(lane.ciphertext, "ciphertext")),
    ));
  } catch (error) {
    if (error instanceof SelfCustodialTxError) throw error;
    throw new SelfCustodialTxError("This shared file key could not be opened: wrong key, or the key wrap was changed.");
  }
}

/** Creates a version 2 key wrap from an opened wrap source (version 1 or version 2 source file). */
export async function createKeyWrapV2(
  source: PrivateVaultWrapSource,
  recipientBundle: PqV2DevicePublicBundle,
  options?: { createdAt?: string; eseed?: Uint8Array },
): Promise<PrivateVaultRecipientKeyWrapV2> {
  const createdAt = options?.createdAt ?? new Date().toISOString();
  if (!ISO_UTC_RE.test(createdAt)) throw new SelfCustodialTxError("createdAt must be a canonical ISO-8601 UTC timestamp.");
  const encap = xwingEncapsulate(b64u(recipientBundle.kemPublicKey, "recipient X-Wing public key"), options?.eseed);
  const coordinate = source.coordinate;
  const head = {
    schema: PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA,
    signingScheme: WLS_PQ_V2_SIGN_SCHEME,
    kemScheme: WLS_PQ_V2_KEM_SCHEME,
    aeadScheme: "AES-256-GCM" as const,
    kdfScheme: "HKDF-SHA256" as const,
    wrapMode: source.wrapMode,
    sourceEnvelopeId: source.sourceEnvelopeId,
    sourceRecordId: source.sourceRecordId,
    ownerAddress: source.owner.address,
    ownerPublicKey: toBase64Url(fromHex(source.owner.publicKey)),
    ownerKemKeyId: source.ownerKemKeyId ?? source.owner.kemKeyId,
    recipientAddress: recipientBundle.address,
    recipientKemKeyId: recipientBundle.kemKeyId,
    coordinate,
    kemCiphertext: toBase64Url(encap.cipherText),
  };
  const keys = await laneKeys(encap.sharedSecret, wrapHkdfSalt(head), coordinate);
  try {
    const payloadSha256 = await sha256Hex(source.wrappedKeyPayloadBytes);
    const vPlain = utf8.encode(portableCanonical({
      wrapMode: head.wrapMode, sourceEnvelopeId: head.sourceEnvelopeId, sourceRecordId: head.sourceRecordId,
      recipientAddress: head.recipientAddress, recipientKemKeyId: head.recipientKemKeyId, payloadSha256, coordinate, createdAt,
    }));
    const vEnc = await gcmEncrypt(keys.v, vPlain, laneAad({ lane: "V", unsigned: head }));
    const hEnc = await gcmEncrypt(keys.h, source.wrappedKeyPayloadBytes,
      laneAad({ lane: "H", unsigned: head, vLaneCommitment: vEnc }));
    const unsigned: UnsignedPrivateVaultRecipientKeyWrapV2 = {
      ...head,
      vLane: { coord: laneCoord(coordinate, "V"), ...vEnc },
      hLane: { coord: laneCoord(coordinate, "H"), ...hEnc },
      createdAt,
    };
    const wrapId = await wrapIdOf(unsigned);
    const signature = toBase64Url(ml_dsa65.sign(wrapSigningBytes(unsigned), fromHex(source.owner.secretKey)));
    return { ...unsigned, wrapId, signature };
  } finally {
    encap.sharedSecret.fill(0);
    keys.v.fill(0);
    keys.h.fill(0);
  }
}

async function requireV2Bundle(recipientBundle: unknown): Promise<PqV2DevicePublicBundle> {
  try {
    await verifyPqV2PublicBundle(recipientBundle);
  } catch {
    throw new SelfCustodialTxError("The recipient's version 2 encryption key failed its signature check.");
  }
  return recipientBundle as PqV2DevicePublicBundle;
}

/** Version 2 counterpart of `wrapPrivateVaultChunkedKeyForRecipient`. */
export async function wrapPrivateVaultChunkedKeyForRecipientV2(
  containerOrPrefix: Uint8Array,
  owner: PairedDeviceIdentity,
  recipientBundleV2: unknown,
  options?: { expectedCoordinate?: WlsPsiCoordinate; createdAt?: string; eseed?: Uint8Array },
): Promise<PrivateVaultRecipientKeyWrapV2> {
  const bundle = await requireV2Bundle(recipientBundleV2);
  return withPrivateVaultChunkedWrapSource(containerOrPrefix, owner, options, source => createKeyWrapV2(source, bundle, options));
}

/** Version 2 counterpart of `wrapPrivateVaultRecordKeyForRecipient`. */
export async function wrapPrivateVaultRecordKeyForRecipientV2(
  envelope: unknown,
  owner: PairedDeviceIdentity,
  recipientBundleV2: unknown,
  options?: { expectedCoordinate?: WlsPsiCoordinate; createdAt?: string; eseed?: Uint8Array },
): Promise<PrivateVaultRecipientKeyWrapV2> {
  const bundle = await requireV2Bundle(recipientBundleV2);
  return withPrivateVaultRecordWrapSource(envelope, owner, options, source => createKeyWrapV2(source, bundle, options));
}

// ============================================================================
// Key wrap version 2: verify and open
// ============================================================================

const WRAP_V2_KEYS = [
  "aeadScheme", "coordinate", "createdAt", "hLane", "kdfScheme", "kemCiphertext", "kemScheme", "ownerAddress",
  "ownerKemKeyId", "ownerPublicKey", "recipientAddress", "recipientKemKeyId", "schema", "signature", "signingScheme",
  "sourceEnvelopeId", "sourceRecordId", "vLane", "wrapId", "wrapMode",
].join(",");

function validateLane(lane: unknown, coord: WlsPsiCoordinate, label: string): PrivateVaultKeyWrapV2Lane {
  if (!isPlainObject(lane) || Object.keys(lane).sort().join(",") !== "ciphertext,coord,iv") {
    throw new SelfCustodialTxError(`Invalid ${label} in version 2 key wrap.`);
  }
  const c = validatePsiCoordinate(lane.coord);
  if (!coordsEqual(c, coord)) throw new SelfCustodialTxError(`${label} coordinate does not match the key wrap.`);
  b64u(lane.iv, `${label} iv`, 12);
  if (b64u(lane.ciphertext, `${label} ciphertext`).length < 17) throw new SelfCustodialTxError(`Invalid ${label} ciphertext.`);
  return { coord: c, iv: lane.iv as string, ciphertext: lane.ciphertext as string };
}

/** Checks the shape, owner address, wrapId and owner signature of a version 2 key wrap offline. */
export async function verifyPrivateVaultRecipientKeyWrapV2Outer(keyWrap: unknown): Promise<PrivateVaultRecipientKeyWrapV2> {
  if (!isPlainObject(keyWrap)) throw new SelfCustodialTxError("Private vault recipient key wrap must be a JSON object.");
  if (Object.keys(keyWrap).sort().join(",") !== WRAP_V2_KEYS) {
    throw new SelfCustodialTxError("Version 2 key wrap has unexpected or missing fields.");
  }
  const w = keyWrap;
  if (w.schema !== PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA || w.signingScheme !== WLS_PQ_V2_SIGN_SCHEME ||
    w.kemScheme !== WLS_PQ_V2_KEM_SCHEME || w.aeadScheme !== "AES-256-GCM" || w.kdfScheme !== "HKDF-SHA256" ||
    (w.wrapMode !== "chunked" && w.wrapMode !== "single")) {
    throw new SelfCustodialTxError("Unsupported version 2 key wrap schema or cryptographic suite.");
  }
  const str = (v: unknown, re: RegExp) => typeof v === "string" && re.test(v);
  if (!str(w.sourceEnvelopeId, HEX64_RE) || !str(w.sourceRecordId, RECORD_ID_RE) || !str(w.ownerAddress, DEVICE_ADDR_RE) ||
    !str(w.ownerKemKeyId, HEX64_RE) || !str(w.recipientAddress, DEVICE_ADDR_RE) || !str(w.recipientKemKeyId, HEX64_RE) ||
    !str(w.wrapId, HEX64_RE) || !str(w.createdAt, ISO_UTC_RE)) {
    throw new SelfCustodialTxError("Invalid field encoding in version 2 key wrap.");
  }
  const ownerPublicKey = b64u(w.ownerPublicKey, "owner public key", ML_DSA65_PUBLIC_KEY_BYTES);
  b64u(w.kemCiphertext, "X-Wing ciphertext", XWING_CIPHERTEXT_BYTES);
  const signature = b64u(w.signature, "signature", ML_DSA65_SIGNATURE_BYTES);
  if (toBase64Url(ownerPublicKey) !== w.ownerPublicKey || toBase64Url(signature) !== w.signature) {
    throw new SelfCustodialTxError("Non-canonical base64url in version 2 key wrap.");
  }
  const coordinate = validatePsiCoordinate(w.coordinate);
  const unsigned: UnsignedPrivateVaultRecipientKeyWrapV2 = {
    schema: PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA,
    signingScheme: WLS_PQ_V2_SIGN_SCHEME,
    kemScheme: WLS_PQ_V2_KEM_SCHEME,
    aeadScheme: "AES-256-GCM",
    kdfScheme: "HKDF-SHA256",
    wrapMode: w.wrapMode,
    sourceEnvelopeId: w.sourceEnvelopeId as string,
    sourceRecordId: w.sourceRecordId as string,
    ownerAddress: w.ownerAddress as string,
    ownerPublicKey: w.ownerPublicKey as string,
    ownerKemKeyId: w.ownerKemKeyId as string,
    recipientAddress: w.recipientAddress as string,
    recipientKemKeyId: w.recipientKemKeyId as string,
    coordinate,
    kemCiphertext: w.kemCiphertext as string,
    vLane: validateLane(w.vLane, laneCoord(coordinate, "V"), "vLane"),
    hLane: validateLane(w.hLane, laneCoord(coordinate, "H"), "hLane"),
    createdAt: w.createdAt as string,
  };
  if ((await deriveDeviceAddress(toHex(ownerPublicKey))) !== unsigned.ownerAddress) {
    throw new SelfCustodialTxError("Key wrap ownerAddress does not match ownerPublicKey.");
  }
  if ((await wrapIdOf(unsigned)) !== w.wrapId) {
    throw new SelfCustodialTxError("Version 2 key wrap wrapId mismatch (possible tampering).");
  }
  let ok = false;
  try {
    ok = ml_dsa65.verify(signature, wrapSigningBytes(unsigned), ownerPublicKey);
  } catch {
    ok = false;
  }
  if (!ok) throw new SelfCustodialTxError("Version 2 key wrap ML-DSA-65 signature verification failed.");
  return { ...unsigned, wrapId: w.wrapId as string, signature: w.signature as string };
}

/** Opens a verified version 2 key wrap for a source binding and returns its payload. */
export async function openKeyWrapV2Payload(p: {
  keyWrap: PrivateVaultRecipientKeyWrapV2;
  expectedWrapMode: PrivateVaultKeyWrapMode;
  sourceEnvelope: PrivateVaultWrapBinding;
  recipient: DeviceIdentity;
  expectedCoordinate?: WlsPsiCoordinate;
}): Promise<Uint8Array> {
  const { keyWrap: w, sourceEnvelope: src } = p;
  if (w.wrapMode !== p.expectedWrapMode) {
    throw new SelfCustodialTxError("Private vault recipient key wrap mode does not match this sealed file.");
  }
  if (w.sourceEnvelopeId !== src.envelopeId || w.sourceRecordId !== src.recordId || w.ownerAddress !== src.ownerAddress ||
    toHex(b64u(w.ownerPublicKey, "owner public key")) !== src.ownerPublicKey || w.ownerKemKeyId !== src.ownerKemKeyId ||
    !coordsEqual(w.coordinate, src.coordinate)) {
    throw new SelfCustodialTxError("Private vault recipient key wrap is not bound to this sealed file.");
  }
  if (p.expectedCoordinate !== undefined && !coordsEqual(src.coordinate, validatePsiCoordinate(p.expectedCoordinate))) {
    throw new SelfCustodialTxError("Private vault Ψ coordinate does not match the expected coordinate.");
  }
  const mine = await deviceIdentityV2(p.recipient);
  if (w.recipientAddress !== mine.address || w.recipientKemKeyId !== mine.kemKeyId) {
    throw new SelfCustodialTxError("This shared sealed file was wrapped for a different device key.");
  }
  const secret = fromBase64Url(mine.kemSecretKey, "X-Wing secret key", XWING_SECRET_KEY_BYTES);
  const sharedSecret = xwingDecapsulate(b64u(w.kemCiphertext, "X-Wing ciphertext", XWING_CIPHERTEXT_BYTES), secret);
  secret.fill(0);
  const keys = await laneKeys(sharedSecret, wrapHkdfSalt(w), w.coordinate);
  sharedSecret.fill(0);
  try {
    const vPlain = await gcmDecrypt(keys.v, w.vLane, laneAad({ lane: "V", unsigned: w }));
    const payload = await gcmDecrypt(keys.h, w.hLane,
      laneAad({ lane: "H", unsigned: w, vLaneCommitment: { iv: w.vLane.iv, ciphertext: w.vLane.ciphertext } }));
    const expectedMeta = portableCanonical({
      wrapMode: w.wrapMode, sourceEnvelopeId: w.sourceEnvelopeId, sourceRecordId: w.sourceRecordId,
      recipientAddress: w.recipientAddress, recipientKemKeyId: w.recipientKemKeyId,
      payloadSha256: await sha256Hex(payload), coordinate: w.coordinate, createdAt: w.createdAt,
    });
    // Version 2 checks the whole V-lane metadata record exactly.
    if (utf8Dec.decode(vPlain) !== expectedMeta) {
      payload.fill(0);
      throw new SelfCustodialTxError("Version 2 key wrap V-lane metadata integrity check failed.");
    }
    return payload;
  } finally {
    keys.v.fill(0);
    keys.h.fill(0);
  }
}

// ============================================================================
// Version-aware helpers used by the app and the server
// ============================================================================

/** 1 or 2 from the key wrap's schema; null when it is neither. No verification. */
export function privateVaultKeyWrapVersion(keyWrap: unknown): 1 | 2 | null {
  if (!isPlainObject(keyWrap)) return null;
  if (keyWrap.schema === PRIVATE_VAULT_KEY_WRAP_V2_SCHEMA) return 2;
  if (keyWrap.schema === "WLS_PQ_ENVELOPE/1" && keyWrap.envelopeKind === "private_vault_recipient_key_wrap") return 1;
  return null;
}

/** Verifies either version of recipient key wrap offline. */
export async function verifyAnyPrivateVaultRecipientKeyWrapOuter(
  keyWrap: unknown,
): Promise<{ version: 1 | 2; wrap: AnyPrivateVaultRecipientKeyWrap }> {
  if (privateVaultKeyWrapVersion(keyWrap) === 2) {
    return { version: 2, wrap: await verifyPrivateVaultRecipientKeyWrapV2Outer(keyWrap) };
  }
  return { version: 1, wrap: await verifyPrivateVaultRecipientKeyWrapOuter(keyWrap) };
}

/** Opens a shared chunked file with either version of key wrap. */
export async function openSharedVaultChunkedRecord(
  container: Uint8Array,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: {
    expectedCoordinate?: WlsPsiCoordinate;
    signal?: AbortSignal;
    onProgress?: (progress: PrivateVaultChunkedProgress) => void;
  },
): Promise<OpenedPrivateVaultChunkedRecord> {
  if (privateVaultKeyWrapVersion(keyWrap) !== 2) {
    return openPrivateVaultChunkedRecordWithKeyWrap(container, keyWrap, recipient, options);
  }
  return openPrivateVaultChunkedRecordWithWrapOpener(container, async sourceEnvelope => openKeyWrapV2Payload({
    keyWrap: await verifyPrivateVaultRecipientKeyWrapV2Outer(keyWrap),
    expectedWrapMode: "chunked",
    sourceEnvelope,
    recipient,
    expectedCoordinate: options?.expectedCoordinate,
  }), options);
}

/** Opens a shared single-record file with either version of key wrap. */
export async function openSharedVaultRecord(
  envelope: unknown,
  keyWrap: unknown,
  recipient: DeviceIdentity,
  options?: { expectedCoordinate?: WlsPsiCoordinate },
): Promise<OpenedPrivateVaultRecord> {
  if (privateVaultKeyWrapVersion(keyWrap) !== 2) {
    return openPrivateVaultRecordWithKeyWrap(envelope, keyWrap, recipient, options);
  }
  return openPrivateVaultRecordWithWrapOpener(envelope, async sourceEnvelope => openKeyWrapV2Payload({
    keyWrap: await verifyPrivateVaultRecipientKeyWrapV2Outer(keyWrap),
    expectedWrapMode: "single",
    sourceEnvelope,
    recipient,
    expectedCoordinate: options?.expectedCoordinate,
  }));
}

/**
 * Negotiation for a vault share (spec §8): version 2 only when the recipient has
 * published a version 2 bundle that verifies and matches their version 1 bundle.
 * The owner needs no X-Wing key of their own to wrap, only to receive.
 */
export async function chooseVaultWrapBundle(
  v1Bundle: unknown,
  v2Bundle: unknown,
): Promise<{ version: 1; bundle: DevicePqPublicBundle } | { version: 2; bundle: PqV2DevicePublicBundle }> {
  const v1 = (await verifyDevicePqPublicBundle(v1Bundle)).bundle;
  const v2 = await verifyMatchingV2Bundle(v1, v2Bundle);
  return v2 ? { version: 2, bundle: v2 } : { version: 1, bundle: v1 };
}
