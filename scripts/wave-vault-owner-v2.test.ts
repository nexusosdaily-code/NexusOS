import { describe, expect, it } from "vitest";
import {
  decryptDeviceKeyBackup,
  encryptDeviceKeyBackup,
  ensureDeviceKemIdentity,
  exportDevicePqPublicBundle,
  generateDeviceIdentity,
  isPrivateVaultChunkedBytes,
  openPrivateVaultChunkedRecord,
  openPrivateVaultRecord,
  sealPrivateVaultChunkedRecord,
  sealPrivateVaultRecord,
  type PairedDeviceIdentity,
} from "../shared/wls-self-custodial-tx";
import {
  PRIVATE_VAULT_CHUNKED_V2_FORMAT,
  extractChunkedV2Header,
  isPrivateVaultChunkedV2Bytes,
  openAnyPrivateVaultChunkedRecord,
  openAnyPrivateVaultRecord,
  openAnySharedVaultChunkedRecord,
  openAnySharedVaultRecord,
  openPrivateVaultChunkedRecordV2,
  openPrivateVaultRecordV2,
  privateVaultEnvelopeVersion,
  sealPrivateVaultChunkedRecordV2,
  sealPrivateVaultRecordV2,
  verifyAnyPrivateVaultEnvelopeOuter,
  wrapAnyVaultChunkedForRecipient,
  wrapAnyVaultRecordForRecipient,
} from "../shared/wave-vault-owner-v2";
import { deviceIdentityV2, exportDevicePqV2PublicBundle, privateVaultKeyWrapVersion } from "../shared/wave-vault-pq-v2";
import { WLS_PQ_ENVELOPE_V2_SCHEMA } from "../shared/wls-pq-envelope-v2";
import { SEALED_VAULT_VERSION_PROBE_BYTES, sealedVaultVersionLabel } from "../shared/wave-vault";

const paired = async () => ensureDeviceKemIdentity(await generateDeviceIdentity()) as Promise<PairedDeviceIdentity>;
const coordinate = { wdm: 44, oam: 9, pol: "V" as const, dir: "+k" as const };
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const bytesOf = (n: number, k: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * k + 7) & 0xff;
  return out;
};

describe("Owner-only Wave Vault records on WLS_PQ_ENVELOPE/2", () => {
  it("seals a single record to the owner's derived X-Wing key and opens it only with that device key", async () => {
    const owner = await paired();
    const other = await paired();
    const env = await sealPrivateVaultRecordV2({ payload: "private note", coordinate, contentType: "text/plain" }, owner);
    expect(env.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(privateVaultEnvelopeVersion(env)).toBe(2);
    expect(env.ownerKemKeyId).toBe((await deviceIdentityV2(owner)).kemKeyId);
    expect(JSON.stringify(env)).not.toContain("private note");
    const opened = await openPrivateVaultRecordV2(env, owner, { expectedCoordinate: coordinate });
    expect(new TextDecoder().decode(opened.plaintextBytes)).toBe("private note");
    await expect(openPrivateVaultRecordV2(env, other)).rejects.toThrow();
    await expect(verifyAnyPrivateVaultEnvelopeOuter(env)).resolves.toBeTruthy();
    // A copy of the device key (for example on a second device) derives the same X-Wing key.
    const copy = JSON.parse(JSON.stringify(owner));
    await expect(openAnyPrivateVaultRecord(env, copy)).resolves.toMatchObject({ contentType: "text/plain" });
  });

  it("seals, opens and shares an empty (0-byte) version 2 locked file", async () => {
    const owner = await paired();
    const recipient = await paired();
    const env = await sealPrivateVaultRecordV2({ payload: new Uint8Array(0), coordinate, contentType: "text/plain" }, owner);
    await expect(verifyAnyPrivateVaultEnvelopeOuter(env)).resolves.toBeTruthy();
    expect((await openAnyPrivateVaultRecord(env, owner)).plaintextBytes.byteLength).toBe(0);
    const wrap = await wrapAnyVaultRecordForRecipient(env, owner, await exportDevicePqPublicBundle(recipient), await exportDevicePqV2PublicBundle(recipient));
    expect((await openAnySharedVaultRecord(env, wrap, recipient)).plaintextBytes.byteLength).toBe(0);
  });

  it("rejects a tampered version 2 record, a wrong coordinate and a changed lane", async () => {
    const owner = await paired();
    const env = await sealPrivateVaultRecordV2({ payload: "integrity", coordinate }, owner);
    const flipped = JSON.parse(JSON.stringify(env));
    const ct: string = flipped.vLane.ciphertext;
    flipped.vLane.ciphertext = (ct[0] === "A" ? "B" : "A") + ct.slice(1);
    await expect(openPrivateVaultRecordV2(flipped, owner)).rejects.toThrow();
    const swapped = { ...JSON.parse(JSON.stringify(env)), vLane: env.hLane, hLane: env.vLane };
    await expect(openPrivateVaultRecordV2(swapped, owner)).rejects.toThrow();
    await expect(openPrivateVaultRecordV2(env, owner, { expectedCoordinate: { ...coordinate, oam: 10 } })).rejects.toThrow();
    const relabelled = { ...JSON.parse(JSON.stringify(env)), schema: "WLS_PQ_ENVELOPE/1" };
    await expect(openAnyPrivateVaultRecord(relabelled, owner)).rejects.toThrow();
  });

  it("seals and opens a chunked version 2 container from bytes, slices and a stream, failing closed on tampering", async () => {
    const owner = await paired();
    const payload = bytesOf(300 * 1024 + 11, 29);
    const sealed = await sealPrivateVaultChunkedRecordV2({ payload, coordinate, contentType: "video/mp4", chunkSize: 64 * 1024 }, owner);
    const container = sealed.toUint8Array();
    expect(sealed.format).toBe(PRIVATE_VAULT_CHUNKED_V2_FORMAT);
    expect(isPrivateVaultChunkedV2Bytes(container)).toBe(true);
    expect(isPrivateVaultChunkedBytes(container)).toBe(false);
    expect(sealed.headerEnvelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(sealed.chunkCount).toBe(5);

    const fromBytes = await openPrivateVaultChunkedRecordV2(container, owner, { expectedCoordinate: coordinate });
    expect(fromBytes.plaintextBytes).toEqual(payload);
    expect(fromBytes.format).toBe(PRIVATE_VAULT_CHUNKED_V2_FORMAT);
    const fromSlices = await openAnyPrivateVaultChunkedRecord(
      { byteLength: container.byteLength, readSlice: async (s, e) => container.slice(s, e) }, owner, 2);
    expect(fromSlices.plaintextBytes).toEqual(payload);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < container.byteLength; i += 10_000) controller.enqueue(container.slice(i, i + 10_000));
        controller.close();
      },
    });
    expect((await openPrivateVaultChunkedRecordV2(stream, owner)).plaintextBytes).toEqual(payload);

    const flipped = container.slice();
    flipped[flipped.byteLength - 40] ^= 1;
    await expect(openPrivateVaultChunkedRecordV2(flipped, owner)).rejects.toThrow();
    await expect(openPrivateVaultChunkedRecordV2(container.slice(0, -1), owner)).rejects.toThrow();
    await expect(openPrivateVaultChunkedRecordV2(container, await paired())).rejects.toThrow();
  });

  it("keeps existing version 1 files opening unchanged through the version-aware paths", async () => {
    const owner = await paired();
    const v1 = await sealPrivateVaultRecord({ payload: "older file", coordinate }, owner);
    expect(privateVaultEnvelopeVersion(v1)).toBe(1);
    const v1Before = JSON.stringify(v1);
    const opened = await openAnyPrivateVaultRecord(v1, owner);
    expect(new TextDecoder().decode(opened.plaintextBytes)).toBe("older file");
    expect((await openPrivateVaultRecord(v1, owner)).plaintextBytes).toEqual(opened.plaintextBytes);
    expect(JSON.stringify(v1)).toBe(v1Before);

    const payload = bytesOf(200 * 1024, 13);
    const chunked = (await sealPrivateVaultChunkedRecord({ payload, coordinate, chunkSize: 64 * 1024 }, owner)).toUint8Array();
    expect(isPrivateVaultChunkedBytes(chunked)).toBe(true);
    expect(isPrivateVaultChunkedV2Bytes(chunked)).toBe(false);
    expect((await openAnyPrivateVaultChunkedRecord(chunked, owner, 1)).plaintextBytes).toEqual(payload);
    expect((await openPrivateVaultChunkedRecord(chunked, owner)).plaintextBytes).toEqual(payload);
  });

  it("shares a version 2 source file with version 1 and version 2 key wraps, chosen by the recipient's published keys", async () => {
    const owner = await paired();
    const v1Recipient = await paired();
    const v2Recipient = await paired();
    const v1Bundle = await exportDevicePqPublicBundle(v1Recipient);
    const v2Bundles = [await exportDevicePqPublicBundle(v2Recipient), await exportDevicePqV2PublicBundle(v2Recipient)] as const;

    const env = await sealPrivateVaultRecordV2({ payload: "shared note", coordinate }, owner);
    const wrap1 = await wrapAnyVaultRecordForRecipient(env, owner, v1Bundle, null);
    const wrap2 = await wrapAnyVaultRecordForRecipient(env, owner, v2Bundles[0], v2Bundles[1]);
    expect(privateVaultKeyWrapVersion(wrap1)).toBe(1);
    expect(privateVaultKeyWrapVersion(wrap2)).toBe(2);
    expect(new TextDecoder().decode((await openAnySharedVaultRecord(env, wrap1, v1Recipient)).plaintextBytes)).toBe("shared note");
    expect(new TextDecoder().decode((await openAnySharedVaultRecord(env, wrap2, v2Recipient)).plaintextBytes)).toBe("shared note");
    await expect(openAnySharedVaultRecord(env, wrap1, v2Recipient)).rejects.toThrow();
    // A wrap for one file cannot open a different file of the same owner.
    const otherEnv = await sealPrivateVaultRecordV2({ payload: "different", coordinate }, owner);
    await expect(openAnySharedVaultRecord(otherEnv, wrap2, v2Recipient)).rejects.toThrow();

    const payload = bytesOf(280 * 1024, 7);
    const container = (await sealPrivateVaultChunkedRecordV2({ payload, coordinate, chunkSize: 64 * 1024 }, owner)).toUint8Array();
    const { headerLength } = extractChunkedV2Header(container);
    const prefix = container.slice(0, 12 + headerLength);
    const cwrap1 = await wrapAnyVaultChunkedForRecipient(prefix, owner, v1Bundle, null);
    const cwrap2 = await wrapAnyVaultChunkedForRecipient(container, owner, v2Bundles[0], v2Bundles[1]);
    expect(privateVaultKeyWrapVersion(cwrap1)).toBe(1);
    expect(privateVaultKeyWrapVersion(cwrap2)).toBe(2);
    expect((await openAnySharedVaultChunkedRecord(container, cwrap1, v1Recipient)).plaintextBytes).toEqual(payload);
    expect((await openAnySharedVaultChunkedRecord(container, cwrap2, v2Recipient)).plaintextBytes).toEqual(payload);
    // The owner still opens their own file directly.
    expect((await openPrivateVaultChunkedRecordV2(container, owner)).plaintextBytes).toEqual(payload);
    // Someone without the owner's device key cannot create a wrap.
    await expect(wrapAnyVaultRecordForRecipient(env, v1Recipient as PairedDeviceIdentity, v1Bundle, null)).rejects.toThrow();
  });

  it("opens version 2 files after restoring the device key from a recovery file", async () => {
    const owner = await paired();
    const env = await sealPrivateVaultRecordV2({ payload: "recover me", coordinate }, owner);
    const container = (await sealPrivateVaultChunkedRecordV2({ payload: bytesOf(270 * 1024, 3), coordinate, chunkSize: 64 * 1024 }, owner)).toUint8Array();
    const backup = await encryptDeviceKeyBackup(owner, "correct horse battery staple");
    const restored = await decryptDeviceKeyBackup(JSON.parse(JSON.stringify(backup)), "correct horse battery staple");
    expect(new TextDecoder().decode((await openAnyPrivateVaultRecord(env, restored)).plaintextBytes)).toBe("recover me");
    expect((await openPrivateVaultChunkedRecordV2(container, restored)).plaintextBytes).toEqual(bytesOf(270 * 1024, 3));
  });

  it("labels each stored file's version from its first bytes without reading anything else", async () => {
    const owner = await paired();
    const head = (bytes: Uint8Array) => bytes.slice(0, SEALED_VAULT_VERSION_PROBE_BYTES);
    expect(sealedVaultVersionLabel(head(json(await sealPrivateVaultRecordV2({ payload: "a", coordinate }, owner))))).toBe(2);
    expect(sealedVaultVersionLabel(head(json(await sealPrivateVaultRecord({ payload: "a", coordinate }, owner))))).toBe(1);
    expect(sealedVaultVersionLabel(head((await sealPrivateVaultChunkedRecordV2({ payload: bytesOf(10, 1), coordinate }, owner)).toUint8Array()))).toBe(2);
    expect(sealedVaultVersionLabel(head((await sealPrivateVaultChunkedRecord({ payload: bytesOf(10, 1), coordinate }, owner)).toUint8Array()))).toBe(1);
    expect(sealedVaultVersionLabel(new TextEncoder().encode('{"schema":"WLS_PQ_ENVELOPE/3"}'))).toBeNull();
    expect(sealedVaultVersionLabel(new TextEncoder().encode("plain text"))).toBeNull();
    expect(sealedVaultVersionLabel(new Uint8Array(0))).toBeNull();
  });
});
