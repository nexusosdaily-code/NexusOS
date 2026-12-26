import { beforeAll, describe, expect, it } from "vitest";
import {
  generatePilotDevice, sealSyntheticFile, openSyntheticFile, SYNTHETIC_FILE,
  type PilotDevice,
} from "./fixtures/vault-encryption-pilot";

let sender: PilotDevice, recipient: PilotDevice, operator: PilotDevice;
let bytes: Uint8Array, packet: any;
const decode = (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data));
const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
const changeByte = (value: string) => {
  const data = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  data[0] ^= 1;
  return btoa(String.fromCharCode(...data));
};
beforeAll(async () => {
  [sender, recipient, operator] = await Promise.all([
    generatePilotDevice(), generatePilotDevice(), generatePilotDevice(),
  ]);
  bytes = await sealSyntheticFile(sender, recipient.publicKeys, recipient.fingerprint);
  packet = decode(bytes);
});
const open = (data = bytes, device = recipient, keys = sender.publicKeys, pin = sender.fingerprint, id = packet.packetId) =>
  openSyntheticFile(data, device, keys, pin, id);

describe("isolated participant-held synthetic encryption", () => {
  it("allows only the two participant devices to read the exact synthetic payload and labels", async () => {
    expect(await open()).toEqual(SYNTHETIC_FILE);
    expect(await open(bytes, sender)).toEqual(SYNTHETIC_FILE);
    const visible = new TextDecoder().decode(bytes);
    for (const value of Object.values(SYNTHETIC_FILE)) expect(visible).not.toContain(value);
    expect(visible).not.toContain("PRIVATE KEY");
  });

  it("makes device private keys non-exportable, with no recovery/escrow envelope", async () => {
    for (const device of [sender, recipient]) {
      expect(device.decryptionKey.extractable).toBe(false);
      expect(device.signingKey.extractable).toBe(false);
      await expect(crypto.subtle.exportKey("pkcs8", device.decryptionKey)).rejects.toThrow();
      await expect(crypto.subtle.exportKey("pkcs8", device.signingKey)).rejects.toThrow();
    }
    expect(packet.recipients.map((r: any) => r.fingerprint)).toEqual([sender.fingerprint, recipient.fingerprint]);
  });

  it("rejects recipient encryption-key substitution before producing ciphertext", async () => {
    await expect(sealSyntheticFile(sender, operator.publicKeys, recipient.fingerprint)).rejects.toThrow("pin mismatch");
    await expect(sealSyntheticFile(sender,
      { ...recipient.publicKeys, signing: operator.publicKeys.signing }, recipient.fingerprint)).rejects.toThrow("pin mismatch");
  });

  it("rejects sender-key substitution and an operator-signed replacement file", async () => {
    await expect(open(bytes, recipient, operator.publicKeys)).rejects.toThrow("pin mismatch");
    const replaced = await sealSyntheticFile(operator, recipient.publicKeys, recipient.fingerprint);
    await expect(open(replaced)).rejects.toThrow("File context mismatch");
  });

  it("cannot decrypt using server-visible public keys or an unrelated server-held private key", async () => {
    await expect(open(bytes, operator)).rejects.toThrow("No participant envelope");
    // Pretending to have the recipient fingerprint does not provide its private key.
    await expect(open(bytes, { ...operator, fingerprint: recipient.fingerprint })).rejects.toThrow();
    const publicBytes = Uint8Array.from(atob(recipient.publicKeys.encryption), c => c.charCodeAt(0));
    await expect(crypto.subtle.importKey("spki", publicBytes,
      { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"])).rejects.toThrow();
  });

  it("treats lost keys and a replacement device as permanent fixture loss", async () => {
    const replacement = await generatePilotDevice();
    await expect(open(bytes, replacement)).rejects.toThrow("No participant envelope");
    await expect(open(bytes, { ...replacement, fingerprint: recipient.fingerprint })).rejects.toThrow();
  });

  for (const field of ["ciphertext", "iv", "signature"] as const) {
    it(`rejects a changed ${field}`, async () => {
      const modified = structuredClone(packet);
      modified[field] = changeByte(modified[field]);
      await expect(open(encode(modified))).rejects.toThrow();
    });
  }
  it("rejects a replaced recipient envelope, membership changes and downgrade", async () => {
    const modified = structuredClone(packet);
    modified.recipients[1].wrappedKey = changeByte(modified.recipients[1].wrappedKey);
    await expect(open(encode(modified))).rejects.toThrow("signature");
    await expect(open(encode({ ...packet, recipients: packet.recipients.slice(1) }))).rejects.toThrow("signature");
    await expect(open(encode({ ...packet, version: "legacy" }))).rejects.toThrow();
  });
  it("rejects cross-file replay against an independently retained file handle", async () => {
    await expect(open(bytes, recipient, sender.publicKeys, sender.fingerprint, crypto.randomUUID())).rejects.toThrow("context");
    const second = await sealSyntheticFile(sender, recipient.publicKeys, recipient.fingerprint);
    expect(decode(second).iv).not.toEqual(packet.iv);
    expect(decode(second).ciphertext).not.toEqual(packet.ciphertext);
    await expect(open(second)).rejects.toThrow("context");
  });
  it("rejects malformed, oversized, duplicated and unknown packet fields", async () => {
    for (const data of [
      new Uint8Array(65537), encode({ ...packet, unexpected: true }),
      encode({ ...packet, recipients: [packet.recipients[0], packet.recipients[0]] }),
      encode({ ...packet, iv: "AA==" }), bytes.slice(0, -1),
    ]) await expect(open(data)).rejects.toThrow();
  });
  it("authenticates encrypted content even when a tampering fixture has a valid sender signature", async () => {
    const { signature: _oldSignature, ...modified } = structuredClone(packet);
    modified.ciphertext = changeByte(modified.ciphertext);
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, sender.signingKey, encode(modified),
    );
    await expect(open(encode({
      ...modified, signature: btoa(String.fromCharCode(...new Uint8Array(signature))),
    }))).rejects.toThrow();
  });
});
