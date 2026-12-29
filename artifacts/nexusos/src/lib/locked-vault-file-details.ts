import {
  SelfCustodialTxError,
  sealPrivateVaultRecord,
  type DeviceIdentity,
  type PairedDeviceIdentity,
} from "@shared/wls-self-custodial-tx";
import {
  deviceIdentityV2,
  type AnyPrivateVaultRecipientKeyWrap as PrivateVaultRecipientKeyWrap,
} from "@shared/wave-vault-pq-v2";
import {
  openAnyPrivateVaultRecord,
  openAnySharedVaultRecord,
  sealPrivateVaultRecordV2,
  wrapAnyVaultRecordForRecipient,
} from "@shared/wave-vault-owner-v2";
import {
  LOCKED_FILE_DETAILS_SCHEMA,
  LOCKED_FILE_PLACEHOLDER_NAME,
  type LockedVaultFileDetails,
  type VaultFile,
} from "@shared/wave-vault";
import { parseAndVerifyRecipientPqBundle, resolveVaultPsiCoordinate } from "./private-vault-crypto";

/**
 * Locked file details (name + folder) for files locked on the owner's device.
 *
 * A random 32-byte details key encrypts `{name, folder}` with AES-256-GCM. The details key
 * itself is sealed to the owner's device key in a `WLS_PQ_ENVELOPE/2` record (or `/1` for older
 * files and devices that cannot derive the version 2 key), so recipients can
 * be given an ordinary recipient key wrap for it when access is granted. Renaming keeps the
 * same details key (and therefore every recipient's existing wrap) and only re-encrypts the
 * small name record.
 */
export const LOCKED_FILE_DETAILS_RECORD_TYPE = "wave_vault_file_details_key";
export { LOCKED_FILE_PLACEHOLDER_NAME };

export interface VaultFileDetails {
  name: string;
  folder: string;
}

const utf8Enc = new TextEncoder();
const utf8Dec = new TextDecoder("utf-8", { fatal: true });
const HEX_RE = /^[0-9a-f]*$/;

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !HEX_RE.test(hex)) throw new SelfCustodialTxError("Invalid hex in locked file details.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function detailsAad(keyEnvelopeId: string): Uint8Array {
  return utf8Enc.encode(JSON.stringify([LOCKED_FILE_DETAILS_SCHEMA, keyEnvelopeId]));
}

async function encryptDetails(key: Uint8Array, keyEnvelopeId: string, details: VaultFileDetails) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const aesKey = await crypto.subtle.importKey("raw", key as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const plain = utf8Enc.encode(JSON.stringify({ name: details.name, folder: details.folder }));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: detailsAad(keyEnvelopeId) as BufferSource, tagLength: 128 },
      aesKey,
      plain as BufferSource,
    ),
  );
  return { ivHex: toHex(iv), ciphertextHex: toHex(cipher) };
}

async function decryptDetails(key: Uint8Array, locked: LockedVaultFileDetails): Promise<VaultFileDetails> {
  const aesKey = await crypto.subtle.importKey("raw", key as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: fromHex(locked.ivHex) as BufferSource,
        additionalData: detailsAad(locked.keyEnvelope.envelopeId) as BufferSource,
        tagLength: 128,
      },
      aesKey,
      fromHex(locked.ciphertextHex) as BufferSource,
    );
  } catch {
    throw new SelfCustodialTxError("Locked file details could not be opened: wrong key or altered record.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Dec.decode(plain));
  } catch {
    throw new SelfCustodialTxError("Locked file details are corrupted.");
  }
  const record = parsed as Partial<VaultFileDetails> | null;
  if (!record || typeof record.name !== "string" || typeof record.folder !== "string" || !record.name.trim()) {
    throw new SelfCustodialTxError("Locked file details are incomplete.");
  }
  return { name: record.name, folder: record.folder };
}

async function openDetailsKey(
  locked: LockedVaultFileDetails,
  identity: DeviceIdentity,
  keyWrap?: PrivateVaultRecipientKeyWrap | null,
): Promise<Uint8Array> {
  const opened = keyWrap && keyWrap.recipientAddress === identity.address
    ? await openAnySharedVaultRecord(locked.keyEnvelope, keyWrap, identity)
    : await openAnyPrivateVaultRecord(locked.keyEnvelope, identity);
  if (opened.recordType !== LOCKED_FILE_DETAILS_RECORD_TYPE || opened.plaintextBytes.byteLength !== 32) {
    throw new SelfCustodialTxError("This record is not a locked file details key.");
  }
  return opened.plaintextBytes;
}

/**
 * Locks a file's real name and folder on this device. Pass `existing` when renaming so the same
 * details key is kept and recipients who already have access can still read the new name.
 */
export async function lockVaultFileDetails(
  details: VaultFileDetails,
  owner: PairedDeviceIdentity,
  options?: { waveAddress?: string; existing?: LockedVaultFileDetails | null },
): Promise<LockedVaultFileDetails> {
  if (!details.name.trim()) throw new SelfCustodialTxError("A locked file still needs a name.");
  if (options?.existing) {
    const key = await openDetailsKey(options.existing, owner);
    try {
      const encrypted = await encryptDetails(key, options.existing.keyEnvelope.envelopeId, details);
      return { schema: LOCKED_FILE_DETAILS_SCHEMA, keyEnvelope: options.existing.keyEnvelope, ...encrypted };
    } finally {
      key.fill(0);
    }
  }
  const key = new Uint8Array(32);
  crypto.getRandomValues(key);
  try {
    let useV2 = true;
    try {
      await deviceIdentityV2(owner);
    } catch {
      useV2 = false;
    }
    const keyEnvelope = await (useV2 ? sealPrivateVaultRecordV2 : sealPrivateVaultRecord)(
      {
        payload: key,
        coordinate: resolveVaultPsiCoordinate(options?.waveAddress, owner.address),
        recordType: LOCKED_FILE_DETAILS_RECORD_TYPE,
        contentType: "application/octet-stream",
      },
      owner,
    );
    const encrypted = await encryptDetails(key, keyEnvelope.envelopeId, details);
    return { schema: LOCKED_FILE_DETAILS_SCHEMA, keyEnvelope, ...encrypted };
  } finally {
    key.fill(0);
  }
}

/** Opens locked file details on this device (owner key, or recipient key + key wrap). */
export async function openVaultFileDetails(
  locked: LockedVaultFileDetails,
  identity: DeviceIdentity,
  keyWrap?: PrivateVaultRecipientKeyWrap | null,
): Promise<VaultFileDetails> {
  if (locked?.schema !== LOCKED_FILE_DETAILS_SCHEMA) throw new SelfCustodialTxError("Unknown locked file details format.");
  const key = await openDetailsKey(locked, identity, keyWrap);
  try {
    return await decryptDetails(key, locked);
  } finally {
    key.fill(0);
  }
}

/** Wraps the details key for a recipient's verified encryption key when access is granted. */
export async function wrapVaultFileDetailsForRecipient(
  locked: LockedVaultFileDetails,
  owner: PairedDeviceIdentity,
  recipientBundle: unknown,
  recipientBundleV2?: unknown,
): Promise<PrivateVaultRecipientKeyWrap> {
  const verifiedBundle = await parseAndVerifyRecipientPqBundle(recipientBundle);
  // Same version as the file's own key wrap: both use the recipient's newest matching key.
  return wrapAnyVaultRecordForRecipient(locked.keyEnvelope, owner, verifiedBundle, recipientBundleV2 ?? null);
}

export type VaultFileDetailsState =
  | { status: "plain" }
  | { status: "unlocked"; name: string; folder: string }
  | { status: "locked" };

/** Returns the name and folder to show for a file, given what this device could unlock. */
export function displayVaultFileDetails(file: VaultFile, state: VaultFileDetailsState | undefined): VaultFileDetails & { locked: boolean } {
  if (!file.lockedDetails) return { name: file.name, folder: file.folder, locked: false };
  if (state?.status === "unlocked") return { name: state.name, folder: state.folder, locked: false };
  return { name: LOCKED_FILE_PLACEHOLDER_NAME, folder: "", locked: true };
}
