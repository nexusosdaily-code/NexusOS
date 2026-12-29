/**
 * OFFLINE SYNTHETIC EXPERIMENT ONLY. Never import into the application.
 * No storage, network, identity enrolment, grants, signing keys or real file input.
 * This candidate format is not independently reviewed or authorised for real use.
 * Uses native WebCrypto in both Node tests and the separate-context browser harness.
 * The harness transports disposable bytes locally; it is not a custody/export UI.
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const FILE_VERSION = "synthetic-recovery-file-1";
const BACKUP_VERSION = "synthetic-recovery-backup-1";
export const RECOVERY_MAX_BYTES = 16_384;
export const RECOVERY_FIXTURE = Object.freeze({
  name: "SYNTHETIC-recovery-note.txt",
  folder: "SYNTHETIC-private-folder",
  mediaType: "text/plain",
  content: "SYNTHETIC recovery only. Never use participant data.",
});
export type RecoveryBinding = Readonly<{ participantPin: string; fileId: string }>;
type Packet = { version: string; participantPin: string; fileId: string; iv: string; ciphertext: string };
const encode = (value: unknown) => encoder.encode(JSON.stringify(value));
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const fail = (): never => { throw new Error("Synthetic recovery refused"); };
function fromHex(value: unknown, length?: number): Uint8Array {
  if (typeof value !== "string" || !/^(?:[a-f0-9]{2})+$/.test(value) ||
      (length !== undefined && value.length !== length * 2)) return fail();
  return Uint8Array.from(value.match(/../g)!, byte => parseInt(byte, 16));
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length ||
      keys.some(key => !Object.prototype.hasOwnProperty.call(record, key))) return fail();
  return record;
}
function checkedBinding(value: RecoveryBinding): RecoveryBinding {
  const record = object(value, ["participantPin", "fileId"]);
  if (typeof record.participantPin !== "string" || !/^[a-f0-9]{64}$/.test(record.participantPin) ||
      typeof record.fileId !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(record.fileId)) return fail();
  return Object.freeze({ participantPin: record.participantPin, fileId: record.fileId });
}
function snapshot(bytes: Uint8Array): Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > RECOVERY_MAX_BYTES) return fail();
  return new Uint8Array(bytes);
}
function parse(bytes: Uint8Array, version: string, expected: RecoveryBinding): Packet {
  let value: unknown;
  try { value = JSON.parse(decoder.decode(bytes)); } catch { return fail(); }
  const record = object(value, ["version", "participantPin", "fileId", "iv", "ciphertext"]);
  if (record.version !== version || record.participantPin !== expected.participantPin ||
      record.fileId !== expected.fileId) return fail();
  fromHex(record.iv, 12);
  const ciphertext = fromHex(record.ciphertext);
  if (ciphertext.length < 16) return fail();
  return record as Packet;
}
function aad(version: string, binding: RecoveryBinding) {
  return encode(["wnsp-synthetic-file-recovery", version, "file-decryption-only",
    binding.participantPin, binding.fileId]);
}
async function key(raw: Uint8Array, usage: "encrypt" | "decrypt") {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [usage]);
}
async function digest(bytes: Uint8Array) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}
async function seal(
  version: string, binding: RecoveryBinding, raw: Uint8Array, plaintext: Uint8Array,
): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(version, binding), tagLength: 128 },
    await key(raw, "encrypt"), plaintext,
  );
  return encode({ version, ...binding, iv: hex(iv), ciphertext: hex(new Uint8Array(ciphertext)) });
}
async function open(packet: Packet, binding: RecoveryBinding, raw: Uint8Array) {
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(fromHex(packet.iv, 12)),
      additionalData: aad(packet.version, binding), tagLength: 128 },
    await key(raw, "decrypt"), new Uint8Array(fromHex(packet.ciphertext)),
  ));
}

/** Creates only the fixed fixture. Secret is returned locally, never persisted or printed. */
export async function createSyntheticRecovery(participantPin: string) {
  const binding = checkedBinding({ participantPin, fileId: crypto.randomUUID() });
  const fileKey = crypto.getRandomValues(new Uint8Array(32));
  const recoverySecret = crypto.getRandomValues(new Uint8Array(32));
  let manifest: Uint8Array | undefined;
  try {
    const file = await seal(FILE_VERSION, binding, fileKey, encode(RECOVERY_FIXTURE));
    manifest = encode({
      scope: "file-decryption-only", ...binding, fileKey: hex(fileKey), fileSha256: await digest(file),
    });
    const backup = await seal(BACKUP_VERSION, binding, recoverySecret, manifest);
    return { binding, file, backup, recoverySecret };
  } catch {
    recoverySecret.fill(0);
    return fail();
  } finally {
    fileKey.fill(0);
    manifest?.fill(0);
  }
}

/**
 * Restores only fixed synthetic content, not a device identity or service rights.
 * Caller must retain ciphertext, backup, secret and independently trusted context.
 * All mutable inputs are snapshotted before the first await.
 */
export async function recoverSyntheticFile(
  backupBytes: Uint8Array, fileBytes: Uint8Array, secret: Uint8Array, expected: RecoveryBinding,
): Promise<typeof RECOVERY_FIXTURE> {
  const binding = checkedBinding(expected);
  const backup = snapshot(backupBytes), file = snapshot(fileBytes);
  if (!(secret instanceof Uint8Array) || secret.length !== 32) return fail();
  const localSecret = new Uint8Array(secret);
  let plaintext: Uint8Array | undefined;
  let rawKey: Uint8Array | undefined;
  let content: Uint8Array | undefined;
  try {
    const backupPacket = parse(backup, BACKUP_VERSION, binding);
    const filePacket = parse(file, FILE_VERSION, binding);
    plaintext = await open(backupPacket, binding, localSecret);
    const manifest = object(JSON.parse(decoder.decode(plaintext)),
      ["scope", "participantPin", "fileId", "fileKey", "fileSha256"]);
    if (manifest.scope !== "file-decryption-only" || manifest.participantPin !== binding.participantPin ||
        manifest.fileId !== binding.fileId || manifest.fileSha256 !== await digest(file)) return fail();
    rawKey = new Uint8Array(fromHex(manifest.fileKey, 32));
    content = await open(filePacket, binding, rawKey);
    const decoded = object(JSON.parse(decoder.decode(content)), Object.keys(RECOVERY_FIXTURE));
    for (const field of Object.keys(RECOVERY_FIXTURE) as (keyof typeof RECOVERY_FIXTURE)[]) {
      if (decoded[field] !== RECOVERY_FIXTURE[field]) return fail();
    }
    return Object.freeze({ ...RECOVERY_FIXTURE });
  } catch {
    return fail();
  } finally {
    localSecret.fill(0); plaintext?.fill(0); rawKey?.fill(0); content?.fill(0);
    // Best effort only: JS strings, WebCrypto and runtime copies cannot be erased reliably.
  }
}
