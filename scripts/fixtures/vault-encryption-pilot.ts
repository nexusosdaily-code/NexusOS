/**
 * SYNTHETIC-ONLY experiment. Never import into the application.
 * Pins and handles must arrive independently of the server being tested.
 * Not a real-user key store, recovery mechanism, or trusted-client solution.
 */
import { z } from "zod";
import { waveVaultRequest } from "../../client/src/hooks/use-wave-vault";

const VERSION = "synthetic-vault-pilot-1" as const;
const MAX_PACKET_BYTES = 64 * 1024;
const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });
const b64 = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const encode = (value: unknown) => utf8.encode(JSON.stringify(value));
const binary = z.string().min(4).max(MAX_PACKET_BYTES).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const publicSchema = z.object({ encryption: binary, signing: binary }).strict();
const packetSchema = z.object({
  version: z.literal(VERSION),
  packetId: z.string().uuid(),
  sender: fingerprint,
  recipients: z.array(z.object({ fingerprint, wrappedKey: binary }).strict()).min(1).max(2),
  iv: binary,
  ciphertext: binary,
  signature: binary,
}).strict();
export type PublicDevice = z.infer<typeof publicSchema>;
export type PilotDevice = {
  publicKeys: PublicDevice;
  fingerprint: string;
  decryptionKey: CryptoKey;
  signingKey: CryptoKey;
};
export type PilotHandle = { vaultId: string; packetId: string };
export const SYNTHETIC_FILE = Object.freeze({
  name: "SYNTHETIC-only-family-note.txt",
  folder: "SYNTHETIC-only/folder",
  mediaType: "text/plain",
  content: "SYNTHETIC FIXTURE ONLY — not a real participant's private information.",
});

export async function deviceFingerprint(keys: PublicDevice): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encode(publicSchema.parse(keys)));
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("");
}

export async function generatePilotDevice(): Promise<PilotDevice> {
  const encryption = await crypto.subtle.generateKey({
    name: "RSA-OAEP", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
  }, false, ["encrypt", "decrypt"]);
  const signing = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"],
  );
  const publicKeys = {
    encryption: b64(await crypto.subtle.exportKey("spki", encryption.publicKey)),
    signing: b64(await crypto.subtle.exportKey("spki", signing.publicKey)),
  };
  return {
    publicKeys, fingerprint: await deviceFingerprint(publicKeys),
    decryptionKey: encryption.privateKey, signingKey: signing.privateKey,
  };
}

async function checkedPublic(keys: PublicDevice, independentPin: string) {
  fingerprint.parse(independentPin);
  if (await deviceFingerprint(keys) !== independentPin) throw new Error("Independent key pin mismatch");
}
function context(packet: { version: string; packetId: string; sender: string; recipients: { fingerprint: string }[] }) {
  return encode({
    version: packet.version, packetId: packet.packetId, sender: packet.sender,
    recipients: packet.recipients.map(r => r.fingerprint),
  });
}
function parsePacket(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_PACKET_BYTES) throw new Error("Pilot packet too large");
  const packet = packetSchema.parse(JSON.parse(text.decode(bytes)));
  if (new Set(packet.recipients.map(r => r.fingerprint)).size !== packet.recipients.length)
    throw new Error("Duplicate recipient");
  if (unb64(packet.iv).length !== 12) throw new Error("Invalid IV");
  return packet;
}

/** No arbitrary file input: only the fixed, explicitly synthetic fixture. */
export async function sealSyntheticFile(
  sender: PilotDevice, recipientKeys: PublicDevice, independentRecipientPin: string,
): Promise<Uint8Array> {
  await checkedPublic(recipientKeys, independentRecipientPin);
  await checkedPublic(sender.publicKeys, sender.fingerprint);
  if (sender.fingerprint === independentRecipientPin) throw new Error("Use two distinct fixture devices");
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  try {
    const contentKey = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
    const recipients = [];
    for (const [keys, pin] of [
      [sender.publicKeys, sender.fingerprint], [recipientKeys, independentRecipientPin],
    ] as const) {
      const publicKey = await crypto.subtle.importKey("spki", unb64(keys.encryption),
        { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
      recipients.push({
        fingerprint: pin,
        wrappedKey: b64(await crypto.subtle.encrypt({ name: "RSA-OAEP", label: utf8.encode(VERSION) }, publicKey, rawKey)),
      });
    }
    const header = { version: VERSION, packetId: crypto.randomUUID(), sender: sender.fingerprint, recipients };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: context(header), tagLength: 128 },
      contentKey, encode(SYNTHETIC_FILE),
    );
    const unsigned = { ...header, iv: b64(iv), ciphertext: b64(ciphertext) };
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, sender.signingKey, encode(unsigned),
    );
    return encode({ ...unsigned, signature: b64(signature) });
  } finally {
    // Best effort only; WebCrypto/runtime copies are not guaranteed erased.
    rawKey.fill(0);
  }
}

export async function openSyntheticFile(
  bytes: Uint8Array, device: PilotDevice, senderKeys: PublicDevice,
  independentSenderPin: string, expectedPacketId: string,
): Promise<typeof SYNTHETIC_FILE> {
  await checkedPublic(senderKeys, independentSenderPin);
  const packet = parsePacket(bytes);
  if (packet.packetId !== expectedPacketId || packet.sender !== independentSenderPin)
    throw new Error("File context mismatch");
  const { signature, ...unsigned } = packet;
  const verifyKey = await crypto.subtle.importKey("spki", unb64(senderKeys.signing),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" },
    verifyKey, unb64(signature), encode(unsigned))) throw new Error("Invalid sender signature");
  const envelope = packet.recipients.find(r => r.fingerprint === device.fingerprint);
  if (!envelope) throw new Error("No participant envelope");
  const rawKey = new Uint8Array(await crypto.subtle.decrypt(
    { name: "RSA-OAEP", label: utf8.encode(VERSION) }, device.decryptionKey, unb64(envelope.wrappedKey),
  ));
  try {
    const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(packet.iv), additionalData: context(packet), tagLength: 128 },
      key, unb64(packet.ciphertext),
    );
    const decoded = JSON.parse(text.decode(plaintext));
    if (JSON.stringify(decoded) !== JSON.stringify(SYNTHETIC_FILE)) throw new Error("Not the synthetic fixture");
    return decoded;
  } finally { rawKey.fill(0); }
}

/** Exercise the existing client request helper and vault binary boundary. */
export async function uploadSyntheticPacket(bytes: Uint8Array): Promise<PilotHandle> {
  const packet = parsePacket(bytes);
  const created = await waveVaultRequest<{ file: { id: string }; uploadUrl: string }>("/api/wave-vault", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: `${packet.packetId}.bin`, folder: "", mediaType: "application/octet-stream", size: bytes.length }),
  });
  const expectedUrl = `/api/wave-vault/${encodeURIComponent(created.file.id)}/content`;
  if (created.uploadUrl !== expectedUrl) throw new Error("Unexpected upload destination");
  await waveVaultRequest(expectedUrl, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Blob([bytes]),
  });
  return { vaultId: created.file.id, packetId: packet.packetId };
}

export async function downloadSyntheticPacket(handle: PilotHandle): Promise<Uint8Array> {
  const response = await fetch(`/api/wave-vault/${encodeURIComponent(handle.vaultId)}/content`, {
    credentials: "include", cache: "no-store",
  });
  if (!response.ok) throw new Error(`Pilot download rejected (${response.status})`);
  const size = Number(response.headers.get("Content-Length"));
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_PACKET_BYTES) throw new Error("Invalid pilot download size");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== size) throw new Error("Incomplete pilot download");
  parsePacket(bytes);
  return bytes;
}
