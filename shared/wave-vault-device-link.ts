import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { XWing } from "@noble/post-quantum/hybrid.js";
import { portableCanonical, portableDigest } from "./wls-portable-proof";
import {
  ensureDeviceKemIdentity,
  exportDevicePqPublicBundle,
  verifyDevicePqPublicBundle,
  type PairedDeviceIdentity,
} from "./wls-self-custodial-tx";

/**
 * Wave Vault "add another device" pairing (`WAVE_VAULT_DEVICE_LINK/1`).
 *
 * Design (founder choice, 9 Dec 2026): the same encryption key is copied to the
 * new device. The server only relays opaque messages and never sees the key:
 * - The existing device shows a one-time code: a server lookup ID plus an
 *   80-bit secret the server never receives (it travels by eye or QR fragment).
 * - The new device makes a throwaway ML-KEM-768 key pair and sends its public
 *   key with an HMAC keyed from the secret, so a substituted key is rejected.
 * - Both devices show a short phrase derived from the secret and that public
 *   key. The person confirms the phrases match on both devices.
 * - Only then does the existing device encrypt the key to the throwaway public
 *   key (ML-KEM-768 + HKDF-SHA256 mixed with the secret + AES-256-GCM).
 *
 * Version 2 (`WAVE_VAULT_DEVICE_LINK/2`, spec docs/wls-pq-envelope-v2-spec.md §12.3):
 * the new device also sends a throwaway X-Wing (ML-KEM-768 + X25519) public key in
 * base64url, with a second HMAC over both keys. When both devices understand version 2,
 * the key is encrypted with X-Wing; otherwise version 1 is used unchanged. The phrase
 * stays derived from the ML-KEM-768 key so older and newer devices show the same words.
 * A relay that strips the version 2 fields can only cause a version 1 transfer, which
 * is still ML-KEM-768 protected and mixed with the 80-bit code secret.
 */
export const DEVICE_LINK_SCHEMA = "WAVE_VAULT_DEVICE_LINK/1" as const;
/** Codes last ten minutes from creation and work once. */
export const DEVICE_LINK_TTL_MS = 10 * 60_000;
export const DEVICE_LINK_ID_LENGTH = 8;
export const DEVICE_LINK_SECRET_LENGTH = 16;
export const DEVICE_LINK_CODE_LENGTH = DEVICE_LINK_ID_LENGTH + DEVICE_LINK_SECRET_LENGTH;
/** Crockford base32: no I, L, O or U, so codes are easy to read aloud and type. */
export const DEVICE_LINK_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const DEVICE_LINK_ID_RE = /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/;
export const DEVICE_LINK_KEM_PUBLIC_KEY_RE = /^[a-f0-9]{2368}$/;
export const DEVICE_LINK_MAC_RE = /^[a-f0-9]{64}$/;
export const DEVICE_LINK_KEM_CIPHERTEXT_RE = /^[a-f0-9]{2176}$/;
export const DEVICE_LINK_IV_RE = /^[a-f0-9]{24}$/;
/** The sealed key is about 28 KB of JSON; hex doubles it. */
export const DEVICE_LINK_MAX_CIPHERTEXT_HEX = 96 * 1024;
export const DEVICE_LINK_CIPHERTEXT_RE = new RegExp(`^(?:[a-f0-9]{2}){17,${DEVICE_LINK_MAX_CIPHERTEXT_HEX / 2}}$`);
/** Fragment parameter used in QR links; fragments are never sent to the server. */
export const DEVICE_LINK_FRAGMENT_PARAM = "add-device";

const MAC_INFO = "NEXUS-WAVE-VAULT-DEVICE-LINK-MAC-V1";
const PHRASE_INFO = "NEXUS-WAVE-VAULT-DEVICE-LINK-PHRASE-V1";
const TRANSFER_INFO = "NEXUS-WAVE-VAULT-DEVICE-LINK-TRANSFER-V1";
export const DEVICE_LINK_SCHEMA_V2 = "WAVE_VAULT_DEVICE_LINK/2" as const;
const TRANSFER_INFO_V2 = "NEXUS-WAVE-VAULT-DEVICE-LINK-TRANSFER-V2";
/** X-Wing public key (1216 bytes) as unpadded base64url. */
export const DEVICE_LINK_KEM_PUBLIC_KEY_V2_RE = /^[A-Za-z0-9_-]{1622}$/;
/** X-Wing ciphertext (1120 bytes) as unpadded base64url. */
export const DEVICE_LINK_KEM_CIPHERTEXT_V2_RE = /^[A-Za-z0-9_-]{1494}$/;
export const DEVICE_LINK_IV_V2_RE = /^[A-Za-z0-9_-]{16}$/;
export const DEVICE_LINK_MAX_CIPHERTEXT_B64U = 64 * 1024;
export const DEVICE_LINK_CIPHERTEXT_V2_RE = new RegExp(`^[A-Za-z0-9_-]{23,${DEVICE_LINK_MAX_CIPHERTEXT_B64U}}$`);

/** 64 short, distinct words: four words give a 24-bit phrase for one-shot comparison. */
export const DEVICE_LINK_WORDS = [
  "apple", "arrow", "badge", "beach", "berry", "bread", "brick", "cabin",
  "candle", "cedar", "chalk", "cloud", "coral", "crane", "daisy", "delta",
  "eagle", "ember", "fern", "flame", "frost", "garden", "glass", "grape",
  "harbor", "hazel", "honey", "island", "jacket", "kettle", "lemon", "lily",
  "maple", "meadow", "mint", "moon", "nectar", "ocean", "olive", "orbit",
  "pearl", "pepper", "pine", "planet", "quartz", "rain", "river", "robin",
  "salt", "shell", "silver", "spruce", "stone", "sugar", "tiger", "tulip",
  "valley", "violet", "walnut", "willow", "winter", "yarrow", "zebra", "zinc",
] as const;

export class DeviceLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeviceLinkError";
  }
}

export interface DeviceLinkCode {
  linkId: string;
  secret: string;
}

export interface DeviceLinkJoin {
  kemPublicKey: string;
  mac: string;
  /** Version 2: throwaway X-Wing public key, base64url. */
  kemPublicKeyV2?: string;
  /** Version 2: HMAC over both public keys. */
  macV2?: string;
}

export interface DeviceLinkJoiner {
  kemPublicKey: string;
  /** Throwaway ML-KEM-768 secret key; wipe with `wipeDeviceLinkJoiner` when done. */
  kemSecretKey: Uint8Array;
  kemPublicKeyV2?: string;
  /** Throwaway X-Wing 32-byte secret seed. */
  kemSecretKeyV2?: Uint8Array;
}

export interface DeviceLinkPayloadV1 {
  kemCiphertextHex: string;
  ivHex: string;
  ciphertextHex: string;
}

export interface DeviceLinkPayloadV2 {
  schema: typeof DEVICE_LINK_SCHEMA_V2;
  /** base64url X-Wing ciphertext. */
  kemCiphertext: string;
  iv: string;
  ciphertext: string;
}

export type DeviceLinkPayload = DeviceLinkPayloadV1 | DeviceLinkPayloadV2;

export function deviceLinkPayloadVersion(payload: DeviceLinkPayload): 1 | 2 {
  return "schema" in payload && payload.schema === DEVICE_LINK_SCHEMA_V2 ? 2 : 1;
}

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]*$/.test(hex)) throw new DeviceLinkError("Invalid encoding.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const asBuf = (bytes: Uint8Array) => bytes as BufferSource;

function toB64u(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64u(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) throw new DeviceLinkError("Invalid encoding.");
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (toB64u(out) !== text) throw new DeviceLinkError("Invalid encoding.");
  return out;
}

async function hkdf(ikm: Uint8Array, salt: string, info: string, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", asBuf(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: asBuf(utf8.encode(salt)), info: asBuf(utf8.encode(info)) },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

function randomChars(length: number): string {
  // 256 is a multiple of 32, so masking keeps every character equally likely.
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) out += DEVICE_LINK_ALPHABET[byte & 31];
  return out;
}

/** Random lookup ID made by the server. It is not secret. */
export function createDeviceLinkId(): string {
  return randomChars(DEVICE_LINK_ID_LENGTH);
}

/** Random 80-bit secret made on the existing device. The server never receives it. */
export function createDeviceLinkSecret(): string {
  return randomChars(DEVICE_LINK_SECRET_LENGTH);
}

/** Formats the code as six groups of four, e.g. `ABCD-EFGH-…`. */
export function formatDeviceLinkCode(code: DeviceLinkCode): string {
  const raw = code.linkId + code.secret;
  if (raw.length !== DEVICE_LINK_CODE_LENGTH || !new RegExp(`^[${DEVICE_LINK_ALPHABET}]+$`).test(raw)) {
    throw new DeviceLinkError("Invalid device code.");
  }
  return raw.match(/.{4}/g)!.join("-");
}

/**
 * Reads a typed or scanned code. Accepts spaces/dashes, lower case, and the
 * common look-alikes O→0 and I/L→1. Also accepts a full QR link.
 */
export function parseDeviceLinkCode(input: string): DeviceLinkCode {
  let text = typeof input === "string" ? input.trim() : "";
  const fragment = text.match(new RegExp(`[#&]${DEVICE_LINK_FRAGMENT_PARAM}=([^&\\s]+)`));
  if (fragment) text = decodeURIComponent(fragment[1]);
  const cleaned = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (cleaned.length !== DEVICE_LINK_CODE_LENGTH) {
    throw new DeviceLinkError(`The code should have ${DEVICE_LINK_CODE_LENGTH} letters and numbers.`);
  }
  if (!new RegExp(`^[${DEVICE_LINK_ALPHABET}]+$`).test(cleaned)) {
    throw new DeviceLinkError("The code has a character that isn't used in device codes.");
  }
  return { linkId: cleaned.slice(0, DEVICE_LINK_ID_LENGTH), secret: cleaned.slice(DEVICE_LINK_ID_LENGTH) };
}

/** QR link: the code rides in the URL fragment, which browsers never send to the server. */
export function deviceLinkUrl(origin: string, code: DeviceLinkCode): string {
  return `${origin.replace(/\/+$/, "")}/wave-vault#${DEVICE_LINK_FRAGMENT_PARAM}=${formatDeviceLinkCode(code)}`;
}

async function macKey(code: DeviceLinkCode): Promise<CryptoKey> {
  const raw = await hkdf(utf8.encode(code.secret), code.linkId, MAC_INFO, 32);
  return crypto.subtle.importKey("raw", asBuf(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function joinBytes(linkId: string, kemPublicKey: string): Uint8Array {
  return utf8.encode(portableCanonical([DEVICE_LINK_SCHEMA, "join", linkId, kemPublicKey]));
}

function joinBytesV2(linkId: string, kemPublicKey: string, kemPublicKeyV2: string): Uint8Array {
  return utf8.encode(portableCanonical([DEVICE_LINK_SCHEMA_V2, "join", linkId, kemPublicKey, kemPublicKeyV2]));
}

/**
 * New device: makes throwaway ML-KEM-768 and X-Wing key pairs and the join message.
 * Pass `{ version: 1 }` only to imitate an older device in tests.
 */
export async function createDeviceLinkJoin(
  code: DeviceLinkCode,
  options?: { version?: 1 | 2 },
): Promise<{ join: DeviceLinkJoin; joiner: DeviceLinkJoiner }> {
  const seed = new Uint8Array(64);
  crypto.getRandomValues(seed);
  const pair = ml_kem768.keygen(seed);
  seed.fill(0);
  const key = await macKey(code);
  const kemPublicKey = toHex(pair.publicKey);
  const mac = toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, asBuf(joinBytes(code.linkId, kemPublicKey)))));
  if (options?.version === 1) return { join: { kemPublicKey, mac }, joiner: { kemPublicKey, kemSecretKey: pair.secretKey } };
  const seedV2 = new Uint8Array(32);
  crypto.getRandomValues(seedV2);
  const kemPublicKeyV2 = toB64u(XWing.keygen(seedV2).publicKey);
  const macV2 = toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, asBuf(joinBytesV2(code.linkId, kemPublicKey, kemPublicKeyV2)))));
  return {
    join: { kemPublicKey, mac, kemPublicKeyV2, macV2 },
    joiner: { kemPublicKey, kemSecretKey: pair.secretKey, kemPublicKeyV2, kemSecretKeyV2: seedV2 },
  };
}

/** Existing device: true only when the join was made by someone holding this exact code. */
export async function verifyDeviceLinkJoin(code: DeviceLinkCode, join: DeviceLinkJoin): Promise<boolean> {
  if (!DEVICE_LINK_KEM_PUBLIC_KEY_RE.test(join.kemPublicKey) || !DEVICE_LINK_MAC_RE.test(join.mac)) return false;
  if ((join.kemPublicKeyV2 === undefined) !== (join.macV2 === undefined)) return false;
  const key = await macKey(code);
  if (!await crypto.subtle.verify("HMAC", key, asBuf(fromHex(join.mac)), asBuf(joinBytes(code.linkId, join.kemPublicKey)))) return false;
  if (join.kemPublicKeyV2 === undefined) return true;
  // Version 2 fields, when present, must also be genuine; a forged pair is refused outright.
  return Boolean(join.kemPublicKeyV2 && DEVICE_LINK_KEM_PUBLIC_KEY_V2_RE.test(join.kemPublicKeyV2) &&
    join.macV2 && DEVICE_LINK_MAC_RE.test(join.macV2)) &&
    crypto.subtle.verify("HMAC", key, asBuf(fromHex(join.macV2!)), asBuf(joinBytesV2(code.linkId, join.kemPublicKey, join.kemPublicKeyV2!)));
}

/** 2 when the verified join carries a version 2 (X-Wing) key, otherwise 1. */
export function deviceLinkJoinVersion(join: DeviceLinkJoin): 1 | 2 {
  return join.kemPublicKeyV2 && join.macV2 ? 2 : 1;
}

/** The phrase both devices show. It changes if anyone swaps the new device's public key. */
export async function deviceLinkPhrase(code: DeviceLinkCode, kemPublicKey: string): Promise<string[]> {
  const keyDigest = await portableDigest(kemPublicKey);
  const bytes = await hkdf(utf8.encode(code.secret), code.linkId, `${PHRASE_INFO}|${keyDigest}`, 4);
  return Array.from(bytes, byte => DEVICE_LINK_WORDS[byte & 63]);
}

async function transferKey(sharedSecret: Uint8Array, code: DeviceLinkCode, info: string = TRANSFER_INFO): Promise<CryptoKey> {
  const ikm = new Uint8Array(sharedSecret.length + DEVICE_LINK_SECRET_LENGTH);
  ikm.set(sharedSecret, 0);
  ikm.set(utf8.encode(code.secret), sharedSecret.length);
  const raw = await hkdf(ikm, code.linkId, info, 32);
  ikm.fill(0);
  const key = await crypto.subtle.importKey("raw", asBuf(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
  raw.fill(0);
  return key;
}

async function transferAad(linkId: string, kemPublicKey: string): Promise<Uint8Array> {
  return utf8.encode(portableCanonical([DEVICE_LINK_SCHEMA, "transfer", linkId, await portableDigest(kemPublicKey)]));
}

async function transferAadV2(linkId: string, kemPublicKey: string, kemPublicKeyV2: string): Promise<Uint8Array> {
  return utf8.encode(portableCanonical([
    DEVICE_LINK_SCHEMA_V2, "transfer", linkId, await portableDigest(kemPublicKey), await portableDigest(kemPublicKeyV2),
  ]));
}

const IDENTITY_FIELDS = [
  "scheme", "custody", "address", "signerKeyId", "publicKey", "secretKey", "createdAt",
  "kemScheme", "kemKeyId", "kemPublicKey", "kemSecretKey", "bundleSignature",
] as const;

/**
 * Existing device: encrypts its encryption key to the new device's verified throwaway key.
 * Pass the whole verified join to use version 2 (X-Wing) when the new device offered it;
 * a bare ML-KEM-768 public key always uses version 1.
 */
export async function sealDeviceLinkPayload(
  code: DeviceLinkCode,
  joiner: string | DeviceLinkJoin,
  identity: PairedDeviceIdentity,
): Promise<DeviceLinkPayload> {
  if (typeof joiner !== "string") {
    if (!await verifyDeviceLinkJoin(code, joiner)) throw new DeviceLinkError("The new device's key is not valid.");
    if (deviceLinkJoinVersion(joiner) === 2) return sealDeviceLinkPayloadV2(code, joiner, identity);
  }
  const joinerKemPublicKey = typeof joiner === "string" ? joiner : joiner.kemPublicKey;
  if (!DEVICE_LINK_KEM_PUBLIC_KEY_RE.test(joinerKemPublicKey)) throw new DeviceLinkError("The new device's key is not valid.");
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(fromHex(joinerKemPublicKey));
  const key = await transferKey(sharedSecret, code);
  sharedSecret.fill(0);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const body: Record<string, string> = {};
  for (const field of IDENTITY_FIELDS) body[field] = identity[field] as string;
  const plaintext = utf8.encode(portableCanonical([DEVICE_LINK_SCHEMA, body]));
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(await transferAad(code.linkId, joinerKemPublicKey)) },
    key,
    asBuf(plaintext),
  ));
  plaintext.fill(0);
  return { kemCiphertextHex: toHex(cipherText), ivHex: toHex(iv), ciphertextHex: toHex(sealed) };
}

function identityPlaintext(identity: PairedDeviceIdentity): Uint8Array {
  const body: Record<string, string> = {};
  for (const field of IDENTITY_FIELDS) body[field] = identity[field] as string;
  return utf8.encode(portableCanonical([DEVICE_LINK_SCHEMA, body]));
}

async function sealDeviceLinkPayloadV2(
  code: DeviceLinkCode,
  join: DeviceLinkJoin,
  identity: PairedDeviceIdentity,
): Promise<DeviceLinkPayloadV2> {
  const { cipherText, sharedSecret } = XWing.encapsulate(fromB64u(join.kemPublicKeyV2!));
  const key = await transferKey(sharedSecret, code, TRANSFER_INFO_V2);
  sharedSecret.fill(0);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = identityPlaintext(identity);
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: asBuf(iv), additionalData: asBuf(await transferAadV2(code.linkId, join.kemPublicKey, join.kemPublicKeyV2!)) },
    key,
    asBuf(plaintext),
  ));
  plaintext.fill(0);
  return { schema: DEVICE_LINK_SCHEMA_V2, kemCiphertext: toB64u(cipherText), iv: toB64u(iv), ciphertext: toB64u(sealed) };
}

/**
 * Checks that a received key is whole and self-consistent: address and key IDs
 * derive from the public keys, the bundle signature verifies, and both secret
 * keys actually work with their public keys.
 */
export async function verifyTransferredIdentity(candidate: unknown): Promise<PairedDeviceIdentity> {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new DeviceLinkError("The received key is not valid.");
  const record = candidate as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== [...IDENTITY_FIELDS].sort().join(",") ||
    IDENTITY_FIELDS.some(field => typeof record[field] !== "string")) {
    throw new DeviceLinkError("The received key is incomplete.");
  }
  const input = record as unknown as PairedDeviceIdentity;
  let paired: PairedDeviceIdentity;
  try {
    paired = await ensureDeviceKemIdentity(input);
    await verifyDevicePqPublicBundle(exportDevicePqPublicBundle(paired));
  } catch {
    throw new DeviceLinkError("The received key failed its signature check.");
  }
  if (paired.kemKeyId !== input.kemKeyId || paired.signerKeyId !== input.signerKeyId || paired.bundleSignature !== input.bundleSignature) {
    throw new DeviceLinkError("The received key does not match its own key IDs.");
  }
  const probe = utf8.encode(`${DEVICE_LINK_SCHEMA}|probe`);
  const signature = ml_dsa65.sign(probe, fromHex(paired.secretKey));
  if (!ml_dsa65.verify(signature, probe, fromHex(paired.publicKey))) {
    throw new DeviceLinkError("The received signing key does not match its public key.");
  }
  const kemPublic = fromHex(paired.kemPublicKey);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(kemPublic);
  const opened = ml_kem768.decapsulate(cipherText, fromHex(paired.kemSecretKey));
  const same = opened.length === sharedSecret.length && opened.every((byte, i) => byte === sharedSecret[i]);
  opened.fill(0);
  sharedSecret.fill(0);
  if (!same) throw new DeviceLinkError("The received encryption key does not match its public key.");
  return paired;
}

/** New device: opens the payload with its throwaway key and checks the key inside. */
export async function openDeviceLinkPayload(
  code: DeviceLinkCode,
  joiner: DeviceLinkJoiner,
  payload: DeviceLinkPayload,
): Promise<PairedDeviceIdentity> {
  let plaintext: Uint8Array;
  if (deviceLinkPayloadVersion(payload) === 2) {
    const v2 = payload as DeviceLinkPayloadV2;
    if (!joiner.kemSecretKeyV2 || !joiner.kemPublicKeyV2) {
      throw new DeviceLinkError("The key transfer used version 2, but this device did not offer it.");
    }
    if (Object.keys(v2).sort().join(",") !== "ciphertext,iv,kemCiphertext,schema" ||
      !DEVICE_LINK_KEM_CIPHERTEXT_V2_RE.test(v2.kemCiphertext) || !DEVICE_LINK_IV_V2_RE.test(v2.iv) ||
      !DEVICE_LINK_CIPHERTEXT_V2_RE.test(v2.ciphertext)) {
      throw new DeviceLinkError("The key transfer was damaged.");
    }
    const sharedSecret = XWing.decapsulate(fromB64u(v2.kemCiphertext), joiner.kemSecretKeyV2);
    const key = await transferKey(sharedSecret, code, TRANSFER_INFO_V2);
    sharedSecret.fill(0);
    try {
      plaintext = new Uint8Array(await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: asBuf(fromB64u(v2.iv)), additionalData: asBuf(await transferAadV2(code.linkId, joiner.kemPublicKey, joiner.kemPublicKeyV2)) },
        key,
        asBuf(fromB64u(v2.ciphertext)),
      ));
    } catch {
      throw new DeviceLinkError("The key transfer could not be opened on this device.");
    }
  } else {
    const v1 = payload as DeviceLinkPayloadV1;
    if (!DEVICE_LINK_KEM_CIPHERTEXT_RE.test(v1.kemCiphertextHex) || !DEVICE_LINK_IV_RE.test(v1.ivHex) ||
      !DEVICE_LINK_CIPHERTEXT_RE.test(v1.ciphertextHex)) {
      throw new DeviceLinkError("The key transfer was damaged.");
    }
    const sharedSecret = ml_kem768.decapsulate(fromHex(v1.kemCiphertextHex), joiner.kemSecretKey);
    const key = await transferKey(sharedSecret, code);
    sharedSecret.fill(0);
    try {
      plaintext = new Uint8Array(await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: asBuf(fromHex(v1.ivHex)), additionalData: asBuf(await transferAad(code.linkId, joiner.kemPublicKey)) },
        key,
        asBuf(fromHex(v1.ciphertextHex)),
      ));
    } catch {
      throw new DeviceLinkError("The key transfer could not be opened on this device.");
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Dec.decode(plaintext));
  } catch {
    throw new DeviceLinkError("The key transfer was damaged.");
  } finally {
    plaintext.fill(0);
  }
  if (!Array.isArray(parsed) || parsed.length !== 2 || parsed[0] !== DEVICE_LINK_SCHEMA) {
    throw new DeviceLinkError("The key transfer used an unknown format.");
  }
  return verifyTransferredIdentity(parsed[1]);
}

export function wipeDeviceLinkJoiner(joiner: DeviceLinkJoiner | null | undefined): void {
  joiner?.kemSecretKey.fill(0);
  joiner?.kemSecretKeyV2?.fill(0);
}
