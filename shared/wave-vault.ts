import type { DevicePqPublicBundle } from "./wls-self-custodial-tx";
import type { AnyPrivateVaultEnvelope } from "./wave-vault-owner-v2";
import type { PqV2DevicePublicBundle } from "./wls-pq-envelope-v2";
import type { AnyPrivateVaultRecipientKeyWrap } from "./wave-vault-pq-v2";

export const WAVE_VAULT_LIMITS = {
  maxFileBytes: 256 * 1024 * 1024,
  maxAccountBytes: 1024 * 1024 * 1024,
  maxFiles: 200,
  maxSharedFiles: 200,
} as const;
/** Reserved catalogue folder. Drafts cannot be shared by a Wave Vault grant. */
export const SOCIAL_BROADCAST_DRAFT_FOLDER = ".social-broadcast-drafts";
export const SOCIAL_BROADCAST_DRAFT_LIMITS = { maxBytes: 32 * 1024 * 1024, maxFiles: 10 } as const;
/** Media types for files locked (encrypted) on the owner's device before upload. */
export const SEALED_VAULT_MEDIA_TYPES = [
  "application/vnd.wls.pq-envelope+json",
  "application/vnd.wls.pq-envelope-chunked+bin",
] as const;
/** Bytes the server keeps from the start of an upload to read a locked file's encryption version label. */
export const SEALED_VAULT_VERSION_PROBE_BYTES = 64;
const CHUNKED_MAGIC_V1 = "WLSPQV1\0";
const CHUNKED_MAGIC_V2 = "WLSPQV2\0";
const SINGLE_SCHEMA_RE = /^[\t\n\r ]*\{"schema":"WLS_PQ_ENVELOPE\/([12])"/;
/**
 * Reads the encryption version label (1 or 2) from the first bytes of a locked file: the chunked
 * container magic, or the leading `schema` field of a single-record envelope. This is a label
 * for display only. It does not verify the file; the owner's or recipient's device does that.
 */
export function sealedVaultVersionLabel(head: Uint8Array): 1 | 2 | null {
  let text = "";
  for (let i = 0; i < Math.min(head.length, SEALED_VAULT_VERSION_PROBE_BYTES); i++) text += String.fromCharCode(head[i]);
  if (text.startsWith(CHUNKED_MAGIC_V2)) return 2;
  if (text.startsWith(CHUNKED_MAGIC_V1)) return 1;
  const match = SINGLE_SCHEMA_RE.exec(text);
  return match ? (Number(match[1]) as 1 | 2) : null;
}
/**
 * Locked file details: the real name and folder of a locked file, encrypted on the
 * owner's device. The server stores only this neutral name and an empty folder.
 */
export const LOCKED_FILE_PLACEHOLDER_NAME = "Locked file";
export const LOCKED_FILE_DETAILS_SCHEMA = "WAVE_VAULT_LOCKED_DETAILS/1";
export const MAX_LOCKED_FILE_DETAILS_BYTES = 32 * 1024;
export type LockedVaultFileDetails = {
  schema: typeof LOCKED_FILE_DETAILS_SCHEMA;
  /** Owner-signed WLS_PQ_ENVELOPE/1 or /2 holding the details key; recipients get a key wrap for it. */
  keyEnvelope: AnyPrivateVaultEnvelope;
  /** AES-256-GCM encryption of {name, folder} under the details key. */
  ivHex: string;
  ciphertextHex: string;
};
export type VaultFile = {
  id: string; ownerId: string; ownerWave: string; uri: string;
  name: string; folder: string; mediaType: string; size: number;
  sha256: string | null;
  status: "pending" | "uploading" | "ready" | "failed" | "deleting";
  createdAt: string; isOwner: boolean;
  /**
   * Locked files only: encryption version read from the stored file's first bytes at upload
   * (1 = ML-KEM-768, 2 = X-Wing). A display label; devices verify the file when opening it.
   */
  encryptionVersion?: 1 | 2 | null;
  /** Version 1 (`WLS_PQ_ENVELOPE/1`) or version 2 (`WLS_PQ_VAULT_KEY_WRAP/2`) key wrap. */
  recipientKeyWrap?: AnyPrivateVaultRecipientKeyWrap | null;
  /** Present only for locked files uploaded with hidden names. */
  lockedDetails?: LockedVaultFileDetails | null;
  /** Recipient-only key wrap that opens lockedDetails on the recipient's device. */
  recipientDetailsKeyWrap?: AnyPrivateVaultRecipientKeyWrap | null;
  /** Recipient-only: the owner shared this locked file before you had a published key and must finish sharing it. */
  waitingForOwnerShare?: boolean;
};
export type VaultGrant = {
  userId: string;
  waveAddress: string;
  createdAt: string;
  hasKeyWrap?: boolean;
  recipientDeviceAddress?: string | null;
  recipientKemKeyId?: string | null;
  /** Encryption version of the stored key wrap: 1 (ML-KEM-768) or 2 (X-Wing). */
  keyWrapVersion?: 1 | 2 | null;
  /** Locked file shared before this person published a key; the owner's device finishes it later. */
  waitingForKey?: boolean;
};
/**
 * Owner-only: a locked file shared before the recipient had a published key.
 * When recipientPqBundle is present, the owner's device verifies it and wraps the
 * file key to it; the server never wraps or unlocks anything.
 */
export type WaitingVaultShare = {
  fileId: string;
  userId: string;
  waveAddress: string;
  recipientPqBundle: PublishedVaultPqBundle | null;
};
/** Whether this person has ever published a public encryption key, and their last deliberate unpublish. */
export type VaultPqPublishHistory = {
  everPublished: boolean;
  unpublishedAt: string | null;
};
export type PublishedVaultPqBundle = {
  bundle: DevicePqPublicBundle;
  /** Version 2 (X-Wing) bundle for the same device key, once the person refreshes their key. */
  bundleV2?: PqV2DevicePublicBundle | null;
  kemKeyIdV2?: string | null;
  deviceAddress: string;
  signerKeyId: string;
  kemKeyId: string;
  publishedAt: string;
  updatedAt: string;
};
export type VaultAccount = {
  address: string; storageReady: boolean; limits: typeof WAVE_VAULT_LIMITS;
  usedBytes: string; files: VaultFile[];
  publishedPqBundle?: PublishedVaultPqBundle | null;
};
