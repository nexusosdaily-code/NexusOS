import { describe, expect, it } from "vitest";
import { ensureDeviceKemIdentity, generateDeviceIdentity, type PairedDeviceIdentity } from "@shared/wls-self-custodial-tx";
import {
  DEVICE_LINK_CIPHERTEXT_RE,
  DEVICE_LINK_KEM_CIPHERTEXT_RE,
  DEVICE_LINK_TTL_MS,
  createDeviceLinkJoin,
  createDeviceLinkSecret,
  deviceLinkPhrase,
  deviceLinkUrl,
  formatDeviceLinkCode,
  openDeviceLinkPayload,
  parseDeviceLinkCode,
  sealDeviceLinkPayload,
  verifyDeviceLinkJoin,
  verifyTransferredIdentity,
  deviceLinkJoinVersion,
  deviceLinkPayloadVersion,
  DEVICE_LINK_KEM_CIPHERTEXT_V2_RE,
  DEVICE_LINK_SCHEMA_V2,
  type DeviceLinkCode,
  type DeviceLinkPayloadV1,
  type DeviceLinkPayloadV2,
} from "@shared/wave-vault-device-link";
import { DeviceLinkRelay } from "./wave-vault-device-links";

async function identity(seed: number): Promise<PairedDeviceIdentity> {
  return ensureDeviceKemIdentity(await generateDeviceIdentity(new Uint8Array(32).fill(seed)), new Uint8Array(64).fill(seed + 1));
}
const code = (linkId = "ABCD2345"): DeviceLinkCode => ({ linkId, secret: createDeviceLinkSecret() });
const flip = (hex: string, at = 40) => hex.slice(0, at) + (hex[at] === "0" ? "1" : "0") + hex.slice(at + 1);

describe("device codes", () => {
  it("round-trips a code typed with spaces, lower case and look-alike letters", () => {
    const original = { linkId: "0123ABCD", secret: "1111EFGH0000JKMN" };
    const shown = formatDeviceLinkCode(original);
    expect(shown).toBe("0123-ABCD-1111-EFGH-0000-JKMN");
    expect(parseDeviceLinkCode(" 0i23 abcd-lLlL efgh-oOoO-jkmn ")).toEqual(original);
  });

  it("reads the code from a scanned QR link fragment, which is never sent to the server", () => {
    const original = code();
    const url = deviceLinkUrl("https://wnsp.io/", original);
    expect(url).toMatch(/^https:\/\/wnsp\.io\/wave-vault#add-device=/);
    expect(new URL(url).search).toBe("");
    expect(parseDeviceLinkCode(url)).toEqual(original);
  });

  it("rejects codes of the wrong length or with unused characters", () => {
    expect(() => parseDeviceLinkCode("ABCD-EFGH")).toThrow(/24/);
    expect(() => parseDeviceLinkCode("UUUU-EFGH-1111-EFGH-0000-JKMN")).toThrow(/character/);
  });

  it("makes a different 80-bit secret every time", () => {
    const secrets = new Set(Array.from({ length: 50 }, () => createDeviceLinkSecret()));
    expect(secrets.size).toBe(50);
  });
});

describe("pairing protocol", () => {
  it("copies the same key end to end after both devices derive the same words", async () => {
    const owner = await identity(7);
    const shared = code();
    const { join, joiner } = await createDeviceLinkJoin(shared);
    expect(await verifyDeviceLinkJoin(shared, join)).toBe(true);
    const existingWords = await deviceLinkPhrase(shared, join.kemPublicKey);
    const newWords = await deviceLinkPhrase(shared, joiner.kemPublicKey);
    expect(existingWords).toEqual(newWords);
    expect(existingWords).toHaveLength(4);

    const payload = await sealDeviceLinkPayload(shared, join.kemPublicKey, owner) as DeviceLinkPayloadV1;
    expect(payload.kemCiphertextHex).toMatch(DEVICE_LINK_KEM_CIPHERTEXT_RE);
    expect(payload.ciphertextHex).toMatch(DEVICE_LINK_CIPHERTEXT_RE);
    // Nothing the relay sees contains key material in the clear.
    const relayed = JSON.stringify(payload);
    expect(relayed).not.toContain(owner.secretKey.slice(0, 64));
    expect(relayed).not.toContain(owner.kemSecretKey.slice(0, 64));
    expect(relayed).not.toContain(shared.secret);

    const received = await openDeviceLinkPayload(shared, joiner, payload);
    expect(received).toEqual(owner);
  });

  it("rejects a join made without the code's secret, such as a relay swapping in its own key", async () => {
    const shared = code();
    const relayGuess = await createDeviceLinkJoin({ ...shared, secret: createDeviceLinkSecret() });
    expect(await verifyDeviceLinkJoin(shared, relayGuess.join)).toBe(false);
    const genuine = await createDeviceLinkJoin(shared);
    const swapped = { kemPublicKey: relayGuess.join.kemPublicKey, mac: genuine.join.mac };
    expect(await verifyDeviceLinkJoin(shared, swapped)).toBe(false);
    // Even if a swap got through, the two screens would show different words.
    expect(await deviceLinkPhrase(shared, relayGuess.join.kemPublicKey)).not.toEqual(await deviceLinkPhrase(shared, genuine.join.kemPublicKey));
  });

  it("cannot be opened by another throwaway key, with another code, or after tampering", async () => {
    const owner = await identity(9);
    const shared = code();
    const { join, joiner } = await createDeviceLinkJoin(shared);
    const other = await createDeviceLinkJoin(shared);
    const payload = await sealDeviceLinkPayload(shared, join.kemPublicKey, owner) as DeviceLinkPayloadV1;
    await expect(openDeviceLinkPayload(shared, other.joiner, payload)).rejects.toThrow(/could not be opened/);
    await expect(openDeviceLinkPayload({ ...shared, secret: createDeviceLinkSecret() }, joiner, payload)).rejects.toThrow(/could not be opened/);
    await expect(openDeviceLinkPayload({ ...shared, linkId: "ZZZZ9999" }, joiner, payload)).rejects.toThrow(/could not be opened/);
    await expect(openDeviceLinkPayload(shared, joiner, { ...payload, ciphertextHex: flip(payload.ciphertextHex) })).rejects.toThrow(/could not be opened/);
    await expect(openDeviceLinkPayload(shared, joiner, { ...payload, ivHex: "zz" })).rejects.toThrow(/damaged/);
  });

  it("refuses a received key whose parts don't belong together", async () => {
    const owner = await identity(11);
    const stranger = await identity(13);
    await expect(verifyTransferredIdentity({ ...owner, kemSecretKey: stranger.kemSecretKey })).rejects.toThrow(/encryption key does not match/);
    await expect(verifyTransferredIdentity({ ...owner, secretKey: stranger.secretKey })).rejects.toThrow(/signing key does not match/);
    await expect(verifyTransferredIdentity({ ...owner, kemPublicKey: stranger.kemPublicKey })).rejects.toThrow();
    await expect(verifyTransferredIdentity({ ...owner, extra: "x" })).rejects.toThrow(/incomplete/);
    const { kemSecretKey: _drop, ...partial } = owner;
    await expect(verifyTransferredIdentity(partial)).rejects.toThrow(/incomplete/);
    await expect(verifyTransferredIdentity(owner)).resolves.toEqual(owner);
  });
});

describe("pairing protocol version 2 (X-Wing)", () => {
  it("uses X-Wing and base64url when the new device offers version 2, and the phrase is unchanged", async () => {
    const owner = await identity(21);
    const shared = code();
    const { join, joiner } = await createDeviceLinkJoin(shared);
    expect(deviceLinkJoinVersion(join)).toBe(2);
    expect(await verifyDeviceLinkJoin(shared, join)).toBe(true);
    const payload = await sealDeviceLinkPayload(shared, join, owner) as DeviceLinkPayloadV2;
    expect(deviceLinkPayloadVersion(payload)).toBe(2);
    expect(payload.schema).toBe(DEVICE_LINK_SCHEMA_V2);
    expect(payload.kemCiphertext).toMatch(DEVICE_LINK_KEM_CIPHERTEXT_V2_RE);
    const v1 = await sealDeviceLinkPayload(shared, join.kemPublicKey, owner) as DeviceLinkPayloadV1;
    // base64url keeps the relayed transfer smaller than the hex version 1 transfer.
    expect(JSON.stringify(payload).length).toBeLessThan(JSON.stringify(v1).length * 0.8);
    expect(await openDeviceLinkPayload(shared, joiner, payload)).toEqual(owner);
    // A version 1 transfer to the same new device still opens.
    expect(await openDeviceLinkPayload(shared, joiner, v1)).toEqual(owner);
  });

  it("falls back to version 1 for an older new device", async () => {
    const owner = await identity(23);
    const shared = code();
    const { join, joiner } = await createDeviceLinkJoin(shared, { version: 1 });
    expect(deviceLinkJoinVersion(join)).toBe(1);
    const payload = await sealDeviceLinkPayload(shared, join, owner);
    expect(deviceLinkPayloadVersion(payload)).toBe(1);
    expect(await openDeviceLinkPayload(shared, joiner, payload)).toEqual(owner);
  });

  it("refuses a forged or half-present version 2 offer and tampered version 2 transfers", async () => {
    const owner = await identity(25);
    const shared = code();
    const { join, joiner } = await createDeviceLinkJoin(shared);
    const relay = await createDeviceLinkJoin({ ...shared, secret: createDeviceLinkSecret() });
    expect(await verifyDeviceLinkJoin(shared, { ...join, kemPublicKeyV2: relay.join.kemPublicKeyV2 })).toBe(false);
    expect(await verifyDeviceLinkJoin(shared, { kemPublicKey: join.kemPublicKey, mac: join.mac, kemPublicKeyV2: join.kemPublicKeyV2 })).toBe(false);
    await expect(sealDeviceLinkPayload(shared, { ...join, kemPublicKeyV2: relay.join.kemPublicKeyV2 }, owner)).rejects.toThrow(/not valid/);
    const payload = await sealDeviceLinkPayload(shared, join, owner) as DeviceLinkPayloadV2;
    const other = await createDeviceLinkJoin(shared);
    await expect(openDeviceLinkPayload(shared, other.joiner, payload)).rejects.toThrow(/could not be opened/);
    const c = payload.ciphertext;
    const bad = c.slice(0, 30) + (c[30] === "A" ? "B" : "A") + c.slice(31);
    await expect(openDeviceLinkPayload(shared, joiner, { ...payload, ciphertext: bad })).rejects.toThrow(/could not be opened/);
    await expect(openDeviceLinkPayload(shared, joiner, { ...payload, iv: "!!" })).rejects.toThrow(/damaged/);
    const v1Joiner = await createDeviceLinkJoin(shared, { version: 1 });
    await expect(openDeviceLinkPayload(shared, v1Joiner.joiner, payload)).rejects.toThrow(/did not offer/);
  });
});

describe("memory-only pairing relay", () => {
  const join = { kemPublicKey: "a".repeat(2368), mac: "b".repeat(64) };
  const payload = { kemCiphertextHex: "c".repeat(2176), ivHex: "d".repeat(24), ciphertextHex: "e".repeat(64) };

  it("runs once: join, confirm, deliver, collect — then the code is gone", () => {
    const relay = new DeviceLinkRelay();
    const { linkId, state } = relay.create("u1", "phone-a");
    expect(state).toBe("waiting");
    expect(relay.join("u1", "phone-b", linkId, join).state).toBe("joined");
    expect(() => relay.join("u1", "phone-c", linkId, join)).toThrow(/already used/);
    expect(() => relay.deliver("u1", "phone-a", linkId, payload)).toThrow(/Confirm/);
    expect(relay.confirm("u1", "phone-b", linkId).state).toBe("confirmed");
    expect(relay.read("u1", linkId).join).toEqual(join);
    expect(relay.deliver("u1", "phone-a", linkId, payload).state).toBe("delivered");
    expect("payload" in relay.read("u1", linkId)).toBe(false);
    expect(relay.collect("u1", "phone-b", linkId)).toEqual(payload);
    expect(() => relay.collect("u1", "phone-b", linkId)).toThrow(/expired or was already used/);
    expect(() => relay.read("u1", linkId)).toThrow(/expired or was already used/);
    expect(relay.size()).toBe(0);
  });

  it("keeps each step with the right device and account", () => {
    const relay = new DeviceLinkRelay();
    const { linkId } = relay.create("u1", "phone-a");
    expect(() => relay.read("u2", linkId)).toThrow(/expired or was already used/);
    expect(() => relay.join("u2", "intruder", linkId, join)).toThrow(/expired or was already used/);
    expect(() => relay.join("u1", "phone-a", linkId, join)).toThrow(/other device/);
    relay.join("u1", "phone-b", linkId, join);
    expect(() => relay.confirm("u1", "phone-a", linkId)).toThrow(/expired or was already used/);
    relay.confirm("u1", "phone-b", linkId);
    expect(() => relay.deliver("u1", "phone-b", linkId, payload)).toThrow(/expired or was already used/);
    relay.deliver("u1", "phone-a", linkId, payload);
    expect(() => relay.collect("u1", "phone-a", linkId)).toThrow(/expired or was already used/);
    expect(() => relay.collect("u2", "phone-b", linkId)).toThrow(/expired or was already used/);
  });

  it("expires codes after ten minutes and leaves nothing behind", () => {
    let now = 1_000_000;
    const relay = new DeviceLinkRelay(() => now);
    const { linkId } = relay.create("u1", "phone-a");
    relay.join("u1", "phone-b", linkId, join);
    relay.confirm("u1", "phone-b", linkId);
    relay.deliver("u1", "phone-a", linkId, payload);
    now += DEVICE_LINK_TTL_MS;
    expect(() => relay.collect("u1", "phone-b", linkId)).toThrow(/expired/);
    expect(relay.size()).toBe(0);
  });

  it("drops a pairing on cancel, a new code, or sign-out", () => {
    const relay = new DeviceLinkRelay();
    const first = relay.create("u1", "phone-a");
    const second = relay.create("u1", "phone-a");
    expect(() => relay.read("u1", first.linkId)).toThrow();
    relay.cancel("u2", second.linkId);
    expect(relay.read("u1", second.linkId).state).toBe("waiting");
    relay.cancel("u1", second.linkId);
    expect(relay.size()).toBe(0);
    const third = relay.create("u1", "phone-a");
    relay.join("u1", "phone-b", third.linkId, join);
    relay.dropSession("phone-b");
    expect(relay.size()).toBe(0);
    relay.create("u1", "phone-a");
    relay.dropUser("u1");
    expect(relay.size()).toBe(0);
  });
});
