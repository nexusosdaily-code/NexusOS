import {
  MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES,
  MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES,
  MAX_PRIVATE_VAULT_PLAINTEXT_BYTES,
  PRIVATE_VAULT_CHUNKED_MAGIC,
  PRIVATE_VAULT_CHUNKED_PREFIX_BYTES,
  SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
  SELF_CUSTODIAL_PRIVATE_VAULT_KIND,
  SelfCustodialTxError,
  deriveDefaultPsiCoordinate,
  ensureDeviceKemIdentity,
  exportDevicePqPublicBundle,
  generateDeviceIdentity,
  isPrivateVaultChunkedBytes,
  sealPrivateVaultChunkedRecord,
  sealPrivateVaultRecord,
  validatePsiCoordinate,
  verifyDevicePqPublicBundle,
  type DeviceIdentity,
  type DevicePqPublicBundle,
  type OpenedPrivateVaultRecord,
  type PairedDeviceIdentity,
  type PrivateVaultByteSource,
  type PrivateVaultChunkedProgress,
  type PrivateVaultChunkedSealProgress,
  type WlsPsiCoordinate,
  type WlsPsiDirection,
  type WlsPsiPolarisation,
} from "@shared/wls-self-custodial-tx";
import { deviceIdentityV2, type AnyPrivateVaultRecipientKeyWrap } from "@shared/wave-vault-pq-v2";
import {
  isPrivateVaultChunkedV2Bytes,
  openAnyPrivateVaultChunkedRecord,
  openAnyPrivateVaultRecord,
  openAnySharedVaultChunkedRecord,
  openAnySharedVaultRecord,
  privateVaultEnvelopeVersion,
  sealPrivateVaultChunkedRecordV2,
  sealPrivateVaultRecordV2,
  wrapAnyVaultChunkedForRecipient,
  wrapAnyVaultRecordForRecipient,
  PRIVATE_VAULT_CHUNKED_V2_MAGIC,
  type AnyOpenedPrivateVaultChunkedRecord,
  type AnyPrivateVaultEnvelope,
} from "@shared/wave-vault-owner-v2";

export { exportDevicePqPublicBundle, verifyDevicePqPublicBundle };
/** Either version of recipient key wrap (v1 ML-KEM-768 or v2 X-Wing). */
type PrivateVaultRecipientKeyWrap = AnyPrivateVaultRecipientKeyWrap;
export type {
  DevicePqPublicBundle,
  PrivateVaultChunkedProgress,
  PrivateVaultChunkedSealProgress,
  PrivateVaultRecipientKeyWrap,
};

export const DEVICE_IDENTITY_STORAGE_KEY = "nexusos_device_identity_v1";
export const DEVICE_IDENTITY_LOCK_NAME = "nexusos_device_identity_v1_lock";
export const PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE = "application/vnd.wls.pq-envelope+json";
export const PRIVATE_VAULT_CHUNKED_MEDIA_TYPE = "application/vnd.wls.pq-envelope-chunked+bin";
export type PrivateVaultSealedMediaType =
  | typeof PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE
  | typeof PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;
export const MAX_SEALED_VAULT_PLAINTEXT_BYTES = MAX_PRIVATE_VAULT_CHUNKED_PLAINTEXT_BYTES;

const MAX_ENVELOPE_JSON_BYTES = 2 * 1024 * 1024; // 2 MiB ceiling for JSON envelope detection
const WAVE_PSI_RE = /Ψ\((\d+),(\d+),([HV])(?:,([+-]k))?\)/;

const utf8Enc = new TextEncoder();

/** Encryption version of an owner-only locked file: 1 (ML-KEM-768) or 2 (X-Wing). */
export type VaultEncryptionVersion = 1 | 2;

/** 1 or 2 when the bytes start a chunked locked file of that version; null otherwise. */
export function chunkedVaultVersion(bytes: Uint8Array): VaultEncryptionVersion | null {
  if (isPrivateVaultChunkedV2Bytes(bytes)) return 2;
  if (isPrivateVaultChunkedBytes(bytes)) return 1;
  return null;
}

/**
 * Encryption version of stored locked-file bytes (or a prefix of at least 12 bytes for a
 * chunked file): read from the container magic or the envelope schema. null when the
 * bytes are not a locked file.
 */
export function detectVaultEncryptionVersion(bytes: Uint8Array): VaultEncryptionVersion | null {
  return chunkedVaultVersion(bytes) ?? privateVaultEnvelopeVersion(tryParsePrivateVaultEnvelope(bytes));
}

/**
 * True when this device can lock with version 2: its X-Wing key is derived from the device
 * signing key (spec §12.1). Otherwise new files fall back to version 1.
 */
async function canSealVersion2(owner: DeviceIdentity): Promise<boolean> {
  try {
    await deviceIdentityV2(owner);
    return true;
  } catch {
    return false;
  }
}
const utf8Dec = new TextDecoder();

let inProcessLockTail: Promise<void> = Promise.resolve();

function getDefaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getDefaultLockManager(): LockManager | null {
  if (typeof navigator === "undefined") return null;
  return typeof navigator.locks?.request === "function" ? navigator.locks : null;
}

export function isPairedDeviceIdentity(
  identity: DeviceIdentity | null | undefined,
): identity is PairedDeviceIdentity {
  return Boolean(
    identity &&
      typeof identity.kemPublicKey === "string" &&
      identity.kemPublicKey.length === 2368 &&
      typeof identity.kemSecretKey === "string" &&
      identity.kemSecretKey.length === 4800 &&
      typeof identity.kemKeyId === "string" &&
      identity.kemKeyId.length === 64 &&
      typeof identity.bundleSignature === "string" &&
      identity.bundleSignature.length === 6618,
  );
}

/**
 * Serializes device-identity reads/upgrades/writes both within this tab and across
 * tabs (via Web Locks API when available) so concurrent upgrades cannot clobber
 * each other's ML-KEM-768 decryption keys.
 */
export async function withDeviceIdentityLock<T>(
  fn: () => Promise<T>,
  lockManager: LockManager | null = getDefaultLockManager(),
): Promise<T> {
  const prev = inProcessLockTail;
  let release!: () => void;
  inProcessLockTail = new Promise<void>(resolve => {
    release = resolve;
  });
  await prev;
  try {
    if (lockManager && typeof lockManager.request === "function") {
      return await lockManager.request(DEVICE_IDENTITY_LOCK_NAME, { mode: "exclusive" }, fn);
    }
    return await fn();
  } finally {
    release();
  }
}

export function loadStoredDeviceIdentity(storage: Storage | null = getDefaultStorage()): DeviceIdentity | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DEVICE_IDENTITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DeviceIdentity;
    if (
      parsed &&
      typeof parsed.address === "string" &&
      parsed.address.startsWith("wls1") &&
      typeof parsed.publicKey === "string" &&
      typeof parsed.secretKey === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export class DeviceIdentityStorageError extends SelfCustodialTxError {
  readonly cause?: unknown;
  readonly storageDetail?: string;

  constructor(message: string, options?: { cause?: unknown; storageDetail?: string }) {
    super(message);
    this.name = "DeviceIdentityStorageError";
    this.cause = options?.cause;
    this.storageDetail = options?.storageDetail;
  }
}

export function saveStoredDeviceIdentity(
  identity: DeviceIdentity,
  storage: Storage | null = getDefaultStorage(),
): void {
  if (!storage) {
    throw new DeviceIdentityStorageError("Browser storage is unavailable on this device.");
  }
  try {
    storage.setItem(DEVICE_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
  } catch (error) {
    const detail = error instanceof Error && error.message ? error.message : String(error ?? "Unknown storage error");
    throw new DeviceIdentityStorageError(
      `Browser storage could not save your device key (${detail}).`,
      { cause: error, storageDetail: detail },
    );
  }
}

/**
 * Coordinated write that refuses to overwrite newer paired ML-KEM-768 key material
 * for the same device address with a stale signing-only or competing paired identity.
 */
export async function saveStoredDeviceIdentitySafe(
  identity: DeviceIdentity,
  storage: Storage | null = getDefaultStorage(),
  options?: { lockManager?: LockManager | null },
): Promise<DeviceIdentity> {
  return withDeviceIdentityLock(async () => {
    if (!storage) {
      throw new SelfCustodialTxError("Browser storage is unavailable on this device.");
    }
    const existing = loadStoredDeviceIdentity(storage);
    if (existing && existing.address === identity.address && isPairedDeviceIdentity(existing)) {
      if (!isPairedDeviceIdentity(identity) || existing.kemKeyId !== identity.kemKeyId) {
        return existing;
      }
    }
    saveStoredDeviceIdentity(identity, storage);
    return identity;
  }, options?.lockManager);
}

/**
 * Loads the device identity from storage and atomically upgrades legacy signing-only keys
 * to paired ML-DSA-65 + ML-KEM-768 keys under a cross-tab lock, re-reading storage inside
 * the critical section so concurrent tabs always share the same persisted KEM keypair.
 */
export async function ensureStoredPairedDeviceIdentity(
  storage: Storage | null = getDefaultStorage(),
  options?: {
    lockManager?: LockManager | null;
    upgradeIdentity?: (identity: DeviceIdentity) => Promise<PairedDeviceIdentity>;
  },
): Promise<PairedDeviceIdentity | null> {
  return withDeviceIdentityLock(async () => {
    const existing = loadStoredDeviceIdentity(storage);
    if (!existing) return null;
    if (isPairedDeviceIdentity(existing)) {
      return ensureDeviceKemIdentity(existing);
    }
    const upgrade = options?.upgradeIdentity ?? ensureDeviceKemIdentity;
    const candidate = await upgrade(existing);
    if (!storage) return candidate;

    // Re-read storage after async keygen in case another tab completed an upgrade first
    const latest = loadStoredDeviceIdentity(storage);
    if (!latest) return null;
    if (latest.address === existing.address && isPairedDeviceIdentity(latest)) {
      return ensureDeviceKemIdentity(latest);
    }
    if (latest.address !== existing.address) {
      if (isPairedDeviceIdentity(latest)) {
        return ensureDeviceKemIdentity(latest);
      }
      const latestPaired = await upgrade(latest);
      saveStoredDeviceIdentity(latestPaired, storage);
      return latestPaired;
    }

    saveStoredDeviceIdentity(candidate, storage);
    const persisted = loadStoredDeviceIdentity(storage);
    if (persisted && isPairedDeviceIdentity(persisted)) {
      return persisted;
    }
    return candidate;
  }, options?.lockManager);
}

/**
 * Atomically generates a new paired ML-DSA-65 + ML-KEM-768 device identity and saves it
 * locally, or reuses an identity already persisted by a concurrent tab.
 */
export async function createAndStoreDeviceIdentity(
  storage: Storage | null = getDefaultStorage(),
  options?: { lockManager?: LockManager | null },
): Promise<PairedDeviceIdentity> {
  return withDeviceIdentityLock(async () => {
    const existing = loadStoredDeviceIdentity(storage);
    if (existing) {
      if (isPairedDeviceIdentity(existing)) {
        return ensureDeviceKemIdentity(existing);
      }
      const upgraded = await ensureDeviceKemIdentity(existing);
      saveStoredDeviceIdentity(upgraded, storage);
      return upgraded;
    }
    const base = await generateDeviceIdentity();
    const paired = await ensureDeviceKemIdentity(base);
    if (storage) {
      const latest = loadStoredDeviceIdentity(storage);
      if (latest) {
        return isPairedDeviceIdentity(latest)
          ? ensureDeviceKemIdentity(latest)
          : ensureDeviceKemIdentity(latest).then(up => {
              saveStoredDeviceIdentity(up, storage);
              return up;
            });
      }
      saveStoredDeviceIdentity(paired, storage);
    }
    return paired;
  }, options?.lockManager);
}

/**
 * Saves a key received from another of the person's devices. Refuses to replace
 * a different key already on this device, so nothing is ever silently lost.
 * Returns "already" when this device already holds the same key.
 */
export async function storeLinkedDeviceIdentity(
  identity: PairedDeviceIdentity,
  storage: Storage | null = getDefaultStorage(),
  options?: { lockManager?: LockManager | null },
): Promise<"saved" | "already"> {
  return withDeviceIdentityLock(async () => {
    const existing = loadStoredDeviceIdentity(storage);
    if (existing) {
      if (existing.address === identity.address && (!existing.kemKeyId || existing.kemKeyId === identity.kemKeyId)) {
        if (!isPairedDeviceIdentity(existing)) saveStoredDeviceIdentity(identity, storage);
        return "already";
      }
      throw new DeviceIdentityStorageError("This device already has a different encryption key. Nothing was replaced.");
    }
    saveStoredDeviceIdentity(identity, storage);
    const persisted = loadStoredDeviceIdentity(storage);
    if (!persisted || persisted.address !== identity.address) {
      throw new DeviceIdentityStorageError("Browser storage did not keep the encryption key.");
    }
    return "saved";
  }, options?.lockManager);
}

/**
 * Removes the key from this browser only, under the same lock as every other key
 * write. It cannot reach other devices or erase files already downloaded.
 */
export async function removeStoredDeviceIdentity(
  expectedAddress: string,
  storage: Storage | null = getDefaultStorage(),
  options?: { lockManager?: LockManager | null },
): Promise<void> {
  return withDeviceIdentityLock(async () => {
    if (!storage) throw new DeviceIdentityStorageError("Browser storage is unavailable on this device.");
    const existing = loadStoredDeviceIdentity(storage);
    if (!existing) return;
    if (existing.address !== expectedAddress) {
      throw new DeviceIdentityStorageError("The key on this device changed in another tab. Reload and try again.");
    }
    try {
      storage.removeItem(DEVICE_IDENTITY_STORAGE_KEY);
    } catch (error) {
      throw new DeviceIdentityStorageError("Browser storage could not remove the key.", { cause: error });
    }
    if (loadStoredDeviceIdentity(storage)) throw new DeviceIdentityStorageError("Browser storage still holds the key.");
  }, options?.lockManager);
}

/**
 * Resolves the Ψ(wdm, oam, pol, dir) coordinate for private vault sealing.
 * Prefers the user's registered wave address Ψ coordinates when present and valid,
 * falling back to the deterministic coordinate derived from the device address.
 */
export function resolveVaultPsiCoordinate(
  waveAddress: string | undefined,
  deviceAddress: string,
  overrides?: Partial<WlsPsiCoordinate>,
): WlsPsiCoordinate {
  let base: WlsPsiCoordinate | null = null;
  if (typeof waveAddress === "string") {
    const match = WAVE_PSI_RE.exec(waveAddress);
    if (match) {
      const candidate = {
        wdm: Number.parseInt(match[1], 10),
        oam: Number.parseInt(match[2], 10),
        pol: match[3] as WlsPsiPolarisation,
        dir: (match[4] ?? "+k") as WlsPsiDirection,
      };
      try {
        base = validatePsiCoordinate(candidate);
      } catch {
        base = null;
      }
    }
  }
  if (!base) {
    base = deriveDefaultPsiCoordinate(deviceAddress);
  }
  if (!overrides) return base;
  return validatePsiCoordinate({
    wdm: overrides.wdm ?? base.wdm,
    oam: overrides.oam ?? base.oam,
    pol: overrides.pol ?? base.pol,
    dir: overrides.dir ?? base.dir,
  });
}

export function isSealedVaultMediaType(mediaType: string | undefined): boolean {
  return mediaType === PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE || mediaType === PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;
}

export function isChunkedSealedVaultMediaType(mediaType: string | undefined): boolean {
  return mediaType === PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;
}

/**
 * Detects whether raw bytes contain a JSON-serialized owner-only private vault record
 * (WLS_PQ_ENVELOPE/1 or /2). Returns null for historical/plain binary or non-envelope files.
 */
export function tryParsePrivateVaultEnvelope(bytes: Uint8Array): AnyPrivateVaultEnvelope | null {
  if (bytes.byteLength < 2 || bytes.byteLength > MAX_ENVELOPE_JSON_BYTES) return null;
  // Skip leading ASCII whitespace
  let start = 0;
  while (
    start < bytes.byteLength &&
    (bytes[start] === 0x20 || bytes[start] === 0x09 || bytes[start] === 0x0a || bytes[start] === 0x0d)
  ) {
    start++;
  }
  if (start >= bytes.byteLength || bytes[start] !== 0x7b) return null; // '{'
  try {
    const parsed = JSON.parse(utf8Dec.decode(bytes)) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      privateVaultEnvelopeVersion(parsed) !== null
    ) {
      return parsed as unknown as AnyPrivateVaultEnvelope;
    }
    return null;
  } catch {
    return null;
  }
}

export interface SealedVaultUpload {
  blob: Blob;
  bytes: Uint8Array;
  size: number;
  mediaType: PrivateVaultSealedMediaType;
  envelope: AnyPrivateVaultEnvelope;
  /** 2 when locked with X-Wing (version 2), 1 when this device fell back to version 1. */
  encryptionVersion: VaultEncryptionVersion;
  chunked: boolean;
  chunkCount: number;
}

export interface SealableVaultFile {
  name: string;
  type?: string;
  size?: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice?(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/**
 * Seals a file client-side bound to the user's Ψ coordinates before any bytes leave the
 * device. New files use `WLS_PQ_ENVELOPE/2` (X-Wing to the device's derived key, spec
 * §12.4) and fall back to `WLS_PQ_ENVELOPE/1` only when that key cannot be derived:
 * - Files up to 256 KiB use a single-record JSON envelope.
 * - Files larger than 256 KiB (up to 255 MiB) use chunked AES-256-GCM encryption with a
 *   per-file key inside a Ψ-bound header (`WLS_PQ_CHUNKED_VAULT/2` or `/1`).
 */
export async function sealVaultFileForUpload(
  file: SealableVaultFile,
  options: {
    owner: PairedDeviceIdentity;
    waveAddress?: string;
    coordinate?: Partial<WlsPsiCoordinate>;
    chunkSize?: number;
    maxPlaintextBytes?: number;
    signal?: AbortSignal;
    onProgress?: (progress: PrivateVaultChunkedSealProgress) => void;
  },
): Promise<SealedVaultUpload> {
  if (options.signal?.aborted) throw createAbortError();
  const maxPlaintextBytes = Math.min(
    options.maxPlaintextBytes ?? MAX_SEALED_VAULT_PLAINTEXT_BYTES,
    MAX_SEALED_VAULT_PLAINTEXT_BYTES,
  );
  if (typeof file.size === "number" && file.size > maxPlaintextBytes) {
    throw new SelfCustodialTxError(
      `On-device WLS_PQ_ENVELOPE sealing supports up to ${Math.floor(maxPlaintextBytes / (1024 * 1024))} MiB per file.`,
    );
  }

  const coordinate = resolveVaultPsiCoordinate(options.waveAddress, options.owner.address, options.coordinate);
  const contentType = file.type || "application/octet-stream";
  const encryptionVersion: VaultEncryptionVersion = (await canSealVersion2(options.owner)) ? 2 : 1;
  const sealChunked = encryptionVersion === 2 ? sealPrivateVaultChunkedRecordV2 : sealPrivateVaultChunkedRecord;
  const sealSingle = encryptionVersion === 2 ? sealPrivateVaultRecordV2 : sealPrivateVaultRecord;
  const chunkedOptions = {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
  };

  // Stream slices directly from browser File/Blob for files larger than 256 KiB
  if (
    typeof file.size === "number" &&
    file.size > MAX_PRIVATE_VAULT_PLAINTEXT_BYTES &&
    typeof file.slice === "function"
  ) {
    const fileSize = file.size;
    const sealed = await sealChunked(
      {
        payload: {
          byteLength: fileSize,
          readSlice: async (start, end) => new Uint8Array(await file.slice!(start, end).arrayBuffer()),
        },
        coordinate,
        contentType,
        chunkSize: options.chunkSize,
      },
      options.owner,
      chunkedOptions,
    );
    const blob = new Blob([sealed.prefixBytes, sealed.headerBytes, ...sealed.encryptedChunks] as BlobPart[], {
      type: "application/octet-stream",
    });
    let cachedBytes: Uint8Array | null = null;
    return {
      blob,
      get bytes(): Uint8Array {
        if (!cachedBytes) {
          cachedBytes = sealed.toUint8Array();
        }
        return cachedBytes;
      },
      size: sealed.totalBytes,
      mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
      envelope: sealed.headerEnvelope,
      encryptionVersion,
      chunked: true,
      chunkCount: sealed.chunkCount,
    };
  }

  const buffer = await file.arrayBuffer();
  if (options.signal?.aborted) throw createAbortError();
  const plaintextBytes = new Uint8Array(buffer);
  if (plaintextBytes.byteLength > maxPlaintextBytes) {
    throw new SelfCustodialTxError(
      `On-device WLS_PQ_ENVELOPE sealing supports up to ${Math.floor(maxPlaintextBytes / (1024 * 1024))} MiB per file.`,
    );
  }

  if (plaintextBytes.byteLength <= MAX_PRIVATE_VAULT_PLAINTEXT_BYTES) {
    const envelope = await sealSingle(
      {
        payload: plaintextBytes,
        coordinate,
        recordType: "wave_vault_file",
        contentType,
      },
      options.owner,
    );
    const encoded = utf8Enc.encode(JSON.stringify(envelope));
    return {
      blob: new Blob([encoded], { type: "application/octet-stream" }),
      bytes: encoded,
      size: encoded.byteLength,
      mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
      envelope,
      encryptionVersion,
      chunked: false,
      chunkCount: 1,
    };
  }

  const sealed = await sealChunked(
    {
      payload: plaintextBytes,
      coordinate,
      contentType,
      chunkSize: options.chunkSize,
    },
    options.owner,
    chunkedOptions,
  );
  const blob = new Blob([sealed.prefixBytes, sealed.headerBytes, ...sealed.encryptedChunks] as BlobPart[], {
    type: "application/octet-stream",
  });
  let cachedBytes: Uint8Array | null = null;
  return {
    blob,
    get bytes(): Uint8Array {
      if (!cachedBytes) {
        cachedBytes = sealed.toUint8Array();
      }
      return cachedBytes;
    },
    size: sealed.totalBytes,
    mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
    envelope: sealed.headerEnvelope,
    encryptionVersion,
    chunked: true,
    chunkCount: sealed.chunkCount,
  };
}

export interface OpenedVaultResponse {
  blob: Blob;
  contentType: string;
  wasSealed: boolean;
  chunked?: boolean;
  chunkCount?: number;
  opened?: OpenedPrivateVaultRecord;
  openedChunked?: AnyOpenedPrivateVaultChunkedRecord;
  /** Encryption version of a locked file; absent for historical unencrypted files. */
  encryptionVersion?: VaultEncryptionVersion;
}

export interface OpenedVaultDownload extends OpenedVaultResponse {
  bytes: Uint8Array;
}

export interface OpenDownloadedVaultOptions {
  mediaType?: string;
  owner: DeviceIdentity | null;
  expectedCoordinate?: WlsPsiCoordinate;
  signal?: AbortSignal;
  keyWrap?: PrivateVaultRecipientKeyWrap | null;
  onProgress?: (progress: PrivateVaultChunkedProgress) => void;
}

export interface DownloadableVaultResponse {
  body?: ReadableStream<Uint8Array> | null;
  bodyUsed?: boolean;
  blob?(): Promise<Blob>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

export interface SliceableVaultBlob {
  readonly size: number;
  readonly type?: string;
  slice(start?: number, end?: number, contentType?: string): Blob;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  if (chunks.length === 1 && chunks[0].byteLength === totalBytes) {
    return chunks[0];
  }
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function extractLeadingBytes(chunks: readonly Uint8Array[], maxBytes: number): Uint8Array {
  let available = 0;
  for (const chunk of chunks) {
    available += chunk.byteLength;
    if (available >= maxBytes) break;
  }
  const len = Math.min(available, maxBytes);
  const out = new Uint8Array(len);
  let written = 0;
  for (const chunk of chunks) {
    if (written >= len) break;
    const take = Math.min(chunk.byteLength, len - written);
    out.set(chunk.subarray(0, take), written);
    written += take;
  }
  return out;
}

function mightBeJsonObjectStart(chunks: readonly Uint8Array[]): boolean {
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.byteLength; i++) {
      const b = chunk[i];
      if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
      return b === 0x7b; // '{'
    }
  }
  return false;
}

function createPrefixedReadableStream(
  headChunks: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
  initialDone: boolean,
): ReadableStream<Uint8Array> {
  let headIndex = 0;
  let streamDone = initialDone;
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) return;
      if (headIndex < headChunks.length) {
        const chunk = headChunks[headIndex];
        headChunks[headIndex] = undefined as unknown as Uint8Array;
        headIndex++;
        controller.enqueue(chunk);
        if (headIndex === headChunks.length && streamDone) {
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
          controller.close();
        }
        return;
      }
      if (streamDone) {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        controller.close();
        return;
      }
      while (!streamDone && !cancelled) {
        const next = await reader.read();
        if (cancelled) return;
        if (next.done) {
          streamDone = true;
          try {
            reader.releaseLock();
          } catch {
            // ignore
          }
          controller.close();
          return;
        }
        if (next.value && next.value.byteLength > 0) {
          controller.enqueue(next.value);
          return;
        }
      }
    },
    async cancel(reason) {
      cancelled = true;
      headChunks.length = 0;
      if (!streamDone) {
        streamDone = true;
        try {
          await reader.cancel(reason);
        } catch {
          // ignore
        }
      }
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    },
  }, { highWaterMark: 0 });
}

function createAbortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

/**
 * Reads downloaded private vault bytes.
 * - If the record is a chunked `WLS_PQ_CHUNKED_VAULT/1` container, verifies its Ψ-bound
 *   `WLS_PQ_ENVELOPE/1` header and decrypts + authenticates every chunk client-side.
 * - If the record is a single-record sealed `WLS_PQ_ENVELOPE/1` JSON envelope, opens it
 *   client-side with `openPrivateVaultRecord`.
 * - If the record is an existing historical unencrypted file, returns its original
 *   bytes unchanged without requiring a device key.
 */
export async function openDownloadedVaultBytes(
  bytes: Uint8Array,
  options: OpenDownloadedVaultOptions,
): Promise<OpenedVaultDownload> {
  const markedSingleSealed = options.mediaType === PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE;
  const markedChunkedSealed = options.mediaType === PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;
  const chunkedVersion = chunkedVaultVersion(bytes);
  const hasChunkedMagic = chunkedVersion !== null;

  if (markedChunkedSealed || (!markedSingleSealed && hasChunkedMagic)) {
    if (chunkedVersion === null) {
      throw new SelfCustodialTxError(
        "This sealed private vault record is corrupted or not a valid WLS_PQ_CHUNKED_VAULT container.",
      );
    }
    if (!options.owner) {
      throw new SelfCustodialTxError(
        "This file is locked on-device. Restore or load your device key on this device to open it.",
      );
    }
    const useKeyWrap =
      Boolean(options.keyWrap) && options.owner.address !== options.keyWrap!.ownerAddress;
    const chunkedOptions = {
      ...(options.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    };
    const openedChunked = useKeyWrap
      ? await openAnySharedVaultChunkedRecord(
          bytes,
          options.keyWrap!,
          options.owner,
          chunkedOptions,
        )
      : await openAnyPrivateVaultChunkedRecord(bytes, options.owner, chunkedVersion, chunkedOptions);
    const contentType = openedChunked.contentType || "application/octet-stream";
    return {
      blob: new Blob(openedChunked.plaintextChunks as BlobPart[], { type: contentType }),
      get bytes(): Uint8Array {
        return openedChunked.plaintextBytes;
      },
      contentType,
      wasSealed: true,
      encryptionVersion: chunkedVersion,
      chunked: true,
      chunkCount: openedChunked.chunkCount,
      openedChunked,
    };
  }

  const parsedEnvelope = tryParsePrivateVaultEnvelope(bytes);

  if (!markedSingleSealed && !parsedEnvelope) {
    const contentType = options.mediaType || "application/octet-stream";
    return {
      blob: new Blob([bytes.slice()], { type: contentType }),
      bytes,
      contentType,
      wasSealed: false,
      chunked: false,
    };
  }

  if (markedSingleSealed && !parsedEnvelope) {
    throw new SelfCustodialTxError(
      "This sealed private vault record is corrupted or not a valid WLS_PQ_ENVELOPE envelope.",
    );
  }

  if (!options.owner) {
    throw new SelfCustodialTxError(
      "This file is locked on-device. Restore or load your device key on this device to open it.",
    );
  }

  const useKeyWrap =
    Boolean(options.keyWrap) && options.owner.address !== options.keyWrap!.ownerAddress;
  const opened = useKeyWrap
    ? await openAnySharedVaultRecord(
        parsedEnvelope,
        options.keyWrap!,
        options.owner,
        options.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : undefined,
      )
    : await openAnyPrivateVaultRecord(
        parsedEnvelope,
        options.owner,
        options.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : undefined,
      );
  const contentType = opened.contentType || "application/octet-stream";
  return {
    blob: new Blob([opened.plaintextBytes.slice()], { type: contentType }),
    bytes: opened.plaintextBytes,
    contentType,
    wasSealed: true,
    encryptionVersion: privateVaultEnvelopeVersion(parsedEnvelope) ?? 1,
    chunked: false,
    chunkCount: 1,
    opened,
  };
}

/**
 * Opens a downloaded private vault `Blob` incrementally without calling `blob.arrayBuffer()`
 * on the full encrypted container. For chunked `WLS_PQ_CHUNKED_VAULT/1` records, reads only
 * the header and one encrypted chunk slice at a time via `blob.slice()`.
 */
export async function openDownloadedVaultBlob(
  blob: Blob | SliceableVaultBlob,
  options: OpenDownloadedVaultOptions,
): Promise<OpenedVaultResponse> {
  if (options.signal?.aborted) throw createAbortError();
  const markedSingleSealed = options.mediaType === PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE;
  const markedChunkedSealed = options.mediaType === PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;

  const prefixLen = Math.min(blob.size, PRIVATE_VAULT_CHUNKED_PREFIX_BYTES);
  const prefixBytes =
    prefixLen > 0 ? new Uint8Array(await blob.slice(0, prefixLen).arrayBuffer()) : new Uint8Array(0);
  const chunkedVersion = chunkedVaultVersion(prefixBytes);
  const hasChunkedMagic = chunkedVersion !== null;

  if (markedChunkedSealed || (!markedSingleSealed && hasChunkedMagic)) {
    if (chunkedVersion === null) {
      throw new SelfCustodialTxError(
        "This sealed private vault record is corrupted or not a valid WLS_PQ_CHUNKED_VAULT container.",
      );
    }
    if (!options.owner) {
      throw new SelfCustodialTxError(
        "This file is locked on-device. Restore or load your device key on this device to open it.",
      );
    }
    const useKeyWrap =
      Boolean(options.keyWrap) && options.owner.address !== options.keyWrap!.ownerAddress;
    const chunkedOptions = {
      ...(options.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    };
    const openedChunked = useKeyWrap
      ? await openAnySharedVaultChunkedRecord(
          new Uint8Array(await blob.arrayBuffer()),
          options.keyWrap!,
          options.owner,
          chunkedOptions,
        )
      : await openAnyPrivateVaultChunkedRecord(
          {
            byteLength: blob.size,
            readSlice: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
          },
          options.owner,
          chunkedVersion,
          chunkedOptions,
        );
    const contentType = openedChunked.contentType || "application/octet-stream";
    return {
      blob: new Blob(openedChunked.plaintextChunks as BlobPart[], { type: contentType }),
      contentType,
      wasSealed: true,
      encryptionVersion: chunkedVersion,
      chunked: true,
      chunkCount: openedChunked.chunkCount,
      openedChunked,
    };
  }

  if (markedSingleSealed) {
    if (blob.size > MAX_ENVELOPE_JSON_BYTES) {
      throw new SelfCustodialTxError(
        "This sealed private vault record is corrupted or not a valid WLS_PQ_ENVELOPE envelope.",
      );
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return openDownloadedVaultBytes(bytes, options);
  }

  if (blob.size <= MAX_ENVELOPE_JSON_BYTES && mightBeJsonObjectStart([prefixBytes])) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return openDownloadedVaultBytes(bytes, options);
  }

  const contentType = options.mediaType || "application/octet-stream";
  const outputBlob =
    blob instanceof Blob && blob.type === contentType ? blob : blob.slice(0, blob.size, contentType);
  return {
    blob: outputBlob,
    contentType,
    wasSealed: false,
    chunked: false,
  };
}

/**
 * Opens a downloaded private vault HTTP `Response` incrementally without buffering a full
 * contiguous `ArrayBuffer` copy of the encrypted container in memory:
 * 1. Prefers streaming `response.body` (`ReadableStream<Uint8Array>`) chunk-by-chunk.
 * 2. Falls back to `response.blob()` slice-by-slice reading when `response.body` is unavailable.
 * 3. Falls back to `response.arrayBuffer()` only for minimal environments/mocks lacking both.
 */
export async function openDownloadedVaultResponse(
  response: DownloadableVaultResponse,
  options: OpenDownloadedVaultOptions,
): Promise<OpenedVaultResponse> {
  if (options.signal?.aborted) {
    if (!response.bodyUsed && response.body && typeof response.body.cancel === "function") {
      await response.body.cancel(createAbortError()).catch(() => {});
    }
    throw createAbortError();
  }

  if (!response.bodyUsed && response.body && typeof response.body.getReader === "function") {
    const markedSingleSealed = options.mediaType === PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE;
    const markedChunkedSealed = options.mediaType === PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;

    const reader = response.body.getReader();
    const headChunks: Uint8Array[] = [];
    let headBytes = 0;
    let streamDone = false;
    let handedOff = false;
    let cancelPromise: Promise<void> | null = null;

    const cancelReader = (reason?: unknown): Promise<void> => {
      if (!cancelPromise) {
        streamDone = true;
        cancelPromise = reader.cancel(reason).catch(() => {});
      }
      return cancelPromise;
    };

    const onAbort = () => {
      if (handedOff) return;
      void cancelReader(createAbortError());
    };

    options.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      while (headBytes < PRIVATE_VAULT_CHUNKED_PREFIX_BYTES && !streamDone) {
        if (options.signal?.aborted) throw createAbortError();
        const { value, done } = await reader.read();
        if (options.signal?.aborted) throw createAbortError();
        if (done) {
          streamDone = true;
          break;
        }
        if (value && value.byteLength > 0) {
          headChunks.push(value);
          headBytes += value.byteLength;
        }
      }

      const prefixBytes = extractLeadingBytes(headChunks, PRIVATE_VAULT_CHUNKED_PREFIX_BYTES);
      const chunkedVersion = chunkedVaultVersion(prefixBytes);
      const hasChunkedMagic = chunkedVersion !== null;

      if (markedChunkedSealed || (!markedSingleSealed && hasChunkedMagic)) {
        if (chunkedVersion === null) {
          throw new SelfCustodialTxError(
            "This sealed private vault record is corrupted or not a valid WLS_PQ_CHUNKED_VAULT container.",
          );
        }
        if (!options.owner) {
          throw new SelfCustodialTxError(
            "This file is locked on-device. Restore or load your device key on this device to open it.",
          );
        }
        const useKeyWrap =
          Boolean(options.keyWrap) && options.owner.address !== options.keyWrap!.ownerAddress;
        let openedChunked: AnyOpenedPrivateVaultChunkedRecord;
        const chunkedOptions = {
          ...(options.expectedCoordinate ? { expectedCoordinate: options.expectedCoordinate } : {}),
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        };
        if (useKeyWrap) {
          while (!streamDone) {
            if (options.signal?.aborted) throw createAbortError();
            const { value, done } = await reader.read();
            if (options.signal?.aborted) throw createAbortError();
            if (done) {
              streamDone = true;
              break;
            }
            if (value && value.byteLength > 0) {
              headChunks.push(value);
              headBytes += value.byteLength;
            }
          }
          if (options.signal?.aborted) throw createAbortError();
          const containerBytes = concatChunks(headChunks, headBytes);
          openedChunked = await openAnySharedVaultChunkedRecord(
            containerBytes,
            options.keyWrap!,
            options.owner,
            chunkedOptions,
          );
        } else {
          options.signal?.removeEventListener("abort", onAbort);
          const stream = createPrefixedReadableStream(headChunks, reader, streamDone);
          handedOff = true;
          openedChunked = await openAnyPrivateVaultChunkedRecord(stream, options.owner, chunkedVersion, chunkedOptions);
        }
        const contentType = openedChunked.contentType || "application/octet-stream";
        return {
          blob: new Blob(openedChunked.plaintextChunks as BlobPart[], { type: contentType }),
          contentType,
          wasSealed: true,
          encryptionVersion: chunkedVersion,
          chunked: true,
          chunkCount: openedChunked.chunkCount,
          openedChunked,
        };
      }

      if (markedSingleSealed || mightBeJsonObjectStart(headChunks)) {
        while (!streamDone && headBytes <= MAX_ENVELOPE_JSON_BYTES) {
          if (options.signal?.aborted) throw createAbortError();
          const { value, done } = await reader.read();
          if (options.signal?.aborted) throw createAbortError();
          if (done) {
            streamDone = true;
            break;
          }
          if (value && value.byteLength > 0) {
            headChunks.push(value);
            headBytes += value.byteLength;
          }
        }
        if (options.signal?.aborted) throw createAbortError();
        if (headBytes <= MAX_ENVELOPE_JSON_BYTES) {
          const bytes = concatChunks(headChunks, headBytes);
          return openDownloadedVaultBytes(bytes, options);
        }
        if (markedSingleSealed) {
          throw new SelfCustodialTxError(
            "This sealed private vault record is corrupted or not a valid WLS_PQ_ENVELOPE envelope.",
          );
        }
      }

      while (!streamDone) {
        if (options.signal?.aborted) throw createAbortError();
        const { value, done } = await reader.read();
        if (options.signal?.aborted) throw createAbortError();
        if (done) {
          streamDone = true;
          break;
        }
        if (value && value.byteLength > 0) {
          headChunks.push(value);
          headBytes += value.byteLength;
        }
      }
      if (options.signal?.aborted) throw createAbortError();

      const contentType = options.mediaType || "application/octet-stream";
      return {
        blob: new Blob(headChunks as BlobPart[], { type: contentType }),
        contentType,
        wasSealed: false,
        chunked: false,
      };
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
      if (!handedOff) {
        if (cancelPromise) {
          await cancelPromise;
        } else if (!streamDone) {
          await cancelReader();
        }
        try {
          reader.releaseLock();
        } catch {
          // ignore lock release errors
        }
      }
    }
  }

  if (typeof response.blob === "function") {
    const blob = await response.blob();
    return openDownloadedVaultBlob(blob, options);
  }

  if (typeof response.arrayBuffer === "function") {
    const rawBytes = new Uint8Array(await response.arrayBuffer());
    return openDownloadedVaultBytes(rawBytes, options);
  }

  throw new SelfCustodialTxError("Download response did not expose a readable body.");
}

/**
 * Parses and cryptographically verifies a recipient's `WLS_PQ_DEVICE_BUNDLE/1`
 * public bundle (JSON string or object) before wrapping any vault file key to it.
 */
export async function parseAndVerifyRecipientPqBundle(
  input: string | unknown,
): Promise<DevicePqPublicBundle> {
  let candidate: unknown = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new SelfCustodialTxError("Paste the recipient's WLS_PQ_DEVICE_BUNDLE/1 public bundle JSON.");
    }
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      throw new SelfCustodialTxError("Recipient PQ public bundle must be valid JSON.");
    }
  }
  const verified = await verifyDevicePqPublicBundle(candidate);
  return verified.bundle;
}

/**
 * Reads only the 12-byte prefix and `WLS_PQ_ENVELOPE/1` or `/2` header from a streaming
 * chunked vault HTTP response so owners can wrap a large file's per-file key for a
 * grantee without downloading the encrypted body chunks.
 */
export async function readChunkedVaultHeaderPrefix(response: Response): Promise<Uint8Array> {
  const prefixSize = PRIVATE_VAULT_CHUNKED_PREFIX_BYTES;
  // Both container versions share the same prefix layout (8-byte magic + uint32BE header length).
  if (PRIVATE_VAULT_CHUNKED_V2_MAGIC.byteLength !== PRIVATE_VAULT_CHUNKED_MAGIC.byteLength) {
    throw new SelfCustodialTxError("Unexpected chunked container prefix layout.");
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    return new Uint8Array(await response.arrayBuffer());
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let collected = 0;
  let targetBytes: number | null = null;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        collected += value.byteLength;
        if (targetBytes === null && collected >= prefixSize) {
          const head = new Uint8Array(prefixSize);
          let off = 0;
          for (const part of chunks) {
            const take = Math.min(part.byteLength, prefixSize - off);
            head.set(part.subarray(0, take), off);
            off += take;
            if (off >= prefixSize) break;
          }
          if (chunkedVaultVersion(head) === null) {
            targetBytes = prefixSize + MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES;
          } else {
            const headerLen = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(
              PRIVATE_VAULT_CHUNKED_MAGIC.byteLength,
              false,
            );
            if (headerLen < 2 || headerLen > MAX_PRIVATE_VAULT_CHUNKED_HEADER_BYTES) {
              throw new SelfCustodialTxError("Invalid WLS_PQ_CHUNKED_VAULT header length.");
            }
            targetBytes = prefixSize + headerLen;
          }
        }
        if (targetBytes !== null && collected >= targetBytes) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore if already released
    }
  }
  const out = new Uint8Array(targetBytes !== null ? Math.min(collected, targetBytes) : collected);
  let offset = 0;
  for (const part of chunks) {
    const remaining = out.byteLength - offset;
    if (remaining <= 0) break;
    const slice = part.byteLength > remaining ? part.subarray(0, remaining) : part;
    out.set(slice, offset);
    offset += slice.byteLength;
  }
  return out;
}

/**
 * Wraps the per-file symmetric key of an existing sealed vault file (chunked or single-record)
 * to a grantee's verified public bundle without re-encrypting or re-uploading the file body.
 * When the grantee has also published a matching `WLS_PQ_DEVICE_BUNDLE/2`, the wrap uses
 * version 2 (X-Wing); otherwise it uses version 1 (ML-KEM-768).
 */
export async function wrapVaultFileBytesForRecipient(
  bytes: Uint8Array,
  options: {
    mediaType?: string;
    owner: PairedDeviceIdentity;
    recipientBundle: string | unknown;
    /** Optional published version 2 bundle for the same person. */
    recipientBundleV2?: unknown;
    expectedCoordinate?: WlsPsiCoordinate;
  },
): Promise<PrivateVaultRecipientKeyWrap> {
  const verifiedBundle = await parseAndVerifyRecipientPqBundle(options.recipientBundle);
  const markedSingleSealed = options.mediaType === PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE;
  const markedChunkedSealed = options.mediaType === PRIVATE_VAULT_CHUNKED_MEDIA_TYPE;
  const hasChunkedMagic = chunkedVaultVersion(bytes) !== null;
  const wrapOptions = { expectedCoordinate: options.expectedCoordinate };

  // The wrap version follows the recipient's published keys; the file version follows the bytes.
  if (markedChunkedSealed || (!markedSingleSealed && hasChunkedMagic)) {
    if (!hasChunkedMagic) {
      throw new SelfCustodialTxError(
        "This sealed private vault record is corrupted or not a valid WLS_PQ_CHUNKED_VAULT container.",
      );
    }
    return wrapAnyVaultChunkedForRecipient(bytes, options.owner, verifiedBundle, options.recipientBundleV2 ?? null, wrapOptions);
  }

  const parsedEnvelope = tryParsePrivateVaultEnvelope(bytes);
  if (!parsedEnvelope) {
    throw new SelfCustodialTxError(
      "This file is not a valid WLS_PQ_ENVELOPE sealed record and cannot be key-wrapped.",
    );
  }
  return wrapAnyVaultRecordForRecipient(parsedEnvelope, options.owner, verifiedBundle, options.recipientBundleV2 ?? null, wrapOptions);
}
