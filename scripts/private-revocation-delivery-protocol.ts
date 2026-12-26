/** OFFLINE SYNTHETIC ONLY. No transport or real key custody. */
import { createCipheriv, createDecipheriv, createHash, createPublicKey, randomBytes, sign, verify,
  type KeyObject } from "node:crypto";
import { publicKeyPin } from "./private-client-trust";
import type { RevocationPolicy } from "./private-revocation-notices";

export const DELIVERY_LIMITS = Object.freeze({
  rows: 16, attempts: 8, retentionMs: 7 * 86_400_000, baseRetryMs: 1000,
  maxRetryMs: 60_000, frameBytes: 16_384, stateBytes: 65_536, revisions: 4096,
});
export type DeliveryPolicy = RevocationPolicy & Readonly<{ receiptPin: string }>;
export const refused = (): never => { throw new Error("Synthetic revocation delivery refused"); };
export const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export function exact(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return refused();
  const obj = value as Record<string, unknown>;
  if (Object.keys(obj).length !== fields.length ||
      fields.some(field => !Object.prototype.hasOwnProperty.call(obj, field))) return refused();
  return obj;
}
export function identifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) refused();
}
export function hex(value: unknown, length = 64): asserts value is string {
  if (typeof value !== "string" || value.length !== length || !/^[a-f0-9]+$/.test(value)) refused();
}
export function time(value: unknown): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) refused();
}
export function policy(value: unknown): DeliveryPolicy {
  const p = { ...exact(value, ["subjectId", "recipientId", "targetDevicePin", "authorityPin", "receiptPin"]) };
  identifier(p.subjectId); identifier(p.recipientId);
  hex(p.targetDevicePin); hex(p.authorityPin); hex(p.receiptPin);
  if (p.subjectId === p.recipientId ||
      new Set([p.targetDevicePin, p.authorityPin, p.receiptPin]).size !== 3) return refused();
  return Object.freeze({
    subjectId: p.subjectId, recipientId: p.recipientId, targetDevicePin: p.targetDevicePin,
    authorityPin: p.authorityPin, receiptPin: p.receiptPin,
  });
}
export const samePolicy = (a: DeliveryPolicy, b: DeliveryPolicy) => JSON.stringify(a) === JSON.stringify(b);
export const nonce = () => randomBytes(32).toString("hex");
export function bytes(value: Uint8Array, limit: number): Buffer {
  if (!(value instanceof Uint8Array) || !value.length || value.length > limit) return refused();
  return Buffer.from(value);
}
export function json(value: Uint8Array, limit: number): unknown {
  try { return JSON.parse(bytes(value, limit).toString("utf8")); } catch { return refused(); }
}
export function canonical(value: unknown, input: Uint8Array) {
  if (!Buffer.from(JSON.stringify(value)).equals(Buffer.from(input))) refused();
}
function localKey(value: Uint8Array) {
  if (!(value instanceof Uint8Array) || value.length !== 32) return refused();
  return Buffer.from(value);
}
/** Fixed, direction-specific domains prevent reflected packets being accepted. */
export function seal(keyInput: Uint8Array, domain: string, value: unknown, limit: number): Uint8Array {
  const key = localKey(keyInput), plaintext = Buffer.from(JSON.stringify(value));
  try {
    if (plaintext.length > limit) return refused();
    const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(domain));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return new Uint8Array(bytes(Buffer.from(JSON.stringify({
      schema: 1, iv: iv.toString("hex"), ciphertext: ciphertext.toString("base64"),
      tag: cipher.getAuthTag().toString("hex"),
    })), limit));
  } finally { key.fill(0); plaintext.fill(0); }
}
export function unseal(keyInput: Uint8Array, domain: string, input: Uint8Array, limit: number): unknown {
  const key = localKey(keyInput);
  let plaintext: Buffer | undefined;
  try {
    const copy = bytes(input, limit);
    const packet = exact(json(copy, limit), ["schema", "iv", "ciphertext", "tag"]);
    hex(packet.iv, 24); hex(packet.tag, 32);
    if (packet.schema !== 1 || typeof packet.ciphertext !== "string") return refused();
    const ciphertext = Buffer.from(packet.ciphertext, "base64");
    if (ciphertext.toString("base64") !== packet.ciphertext || !ciphertext.length) return refused();
    canonical(packet, copy);
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(packet.iv, "hex"));
    decipher.setAAD(Buffer.from(domain)); decipher.setAuthTag(Buffer.from(packet.tag, "hex"));
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return json(plaintext, limit);
  } catch { return refused(); }
  finally { key.fill(0); plaintext?.fill(0); }
}
export const linkDomain = (direction: "to-recipient" | "to-authority") =>
  `wnsp-offline-revocation-link-v1:${direction}`;
export const sealFrame = (key: Uint8Array, direction: "to-recipient" | "to-authority", value: unknown) =>
  seal(key, linkDomain(direction), value, DELIVERY_LIMITS.frameBytes);
export const openFrame = (key: Uint8Array, direction: "to-recipient" | "to-authority", value: Uint8Array) =>
  unseal(key, linkDomain(direction), value, DELIVERY_LIMITS.frameBytes);

export type Acceptance = Readonly<{
  schema: 1; action: "revoked"; deliveryId: string; attemptId: string; noticeDigest: string;
  policy: DeliveryPolicy; acceptedAt: number; invalidatedSessions: number; cleanupFailures: number;
  cleanupScope: "this-acceptance-only";
}>;
export type SignedAcceptance = Readonly<{ body: Acceptance; publicKeyDerHex: string; signature: string }>;
function acceptance(value: unknown): Acceptance {
  const a = exact(value, ["schema", "action", "deliveryId", "attemptId", "noticeDigest", "policy",
    "acceptedAt", "invalidatedSessions", "cleanupFailures", "cleanupScope"]);
  hex(a.deliveryId); hex(a.attemptId); hex(a.noticeDigest); time(a.acceptedAt);
  time(a.invalidatedSessions); time(a.cleanupFailures);
  if (a.schema !== 1 || a.action !== "revoked" || a.cleanupScope !== "this-acceptance-only" ||
      a.invalidatedSessions > 32 || a.cleanupFailures > a.invalidatedSessions) return refused();
  return Object.freeze({
    schema: 1, action: "revoked", deliveryId: a.deliveryId, attemptId: a.attemptId,
    noticeDigest: a.noticeDigest, policy: policy(a.policy), acceptedAt: a.acceptedAt,
    invalidatedSessions: a.invalidatedSessions, cleanupFailures: a.cleanupFailures,
    cleanupScope: "this-acceptance-only",
  });
}
const receiptBytes = (body: Acceptance) =>
  Buffer.from(JSON.stringify(["wnsp-offline-revocation-receipt-v1", body]));
export function signAcceptance(input: Acceptance, privateKey: KeyObject): SignedAcceptance {
  try {
    const body = acceptance(input);
    if (privateKey.type !== "private" || privateKey.asymmetricKeyType !== "ed25519") return refused();
    const publicKey = createPublicKey(privateKey);
    if (publicKeyPin(publicKey) !== body.policy.receiptPin) return refused();
    return Object.freeze({
      body, publicKeyDerHex: publicKey.export({ type: "spki", format: "der" }).toString("hex"),
      signature: sign(null, receiptBytes(body), privateKey).toString("hex"),
    });
  } catch { return refused(); }
}
export function verifyAcceptance(input: unknown, expected: DeliveryPolicy): SignedAcceptance {
  try {
    const packet = exact(input, ["body", "publicKeyDerHex", "signature"]), body = acceptance(packet.body);
    hex(packet.publicKeyDerHex, 88); hex(packet.signature, 128);
    const key = createPublicKey({ key: Buffer.from(packet.publicKeyDerHex, "hex"), type: "spki", format: "der" });
    if (!samePolicy(body.policy, expected) || publicKeyPin(key) !== expected.receiptPin ||
        !verify(null, receiptBytes(body), key, Buffer.from(packet.signature, "hex"))) return refused();
    return Object.freeze({ body, publicKeyDerHex: packet.publicKeyDerHex, signature: packet.signature });
  } catch { return refused(); }
}
