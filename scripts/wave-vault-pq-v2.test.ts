import { describe, expect, it } from "vitest";
import {
  ensureDeviceKemIdentity,
  exportDevicePqPublicBundle,
  generateDeviceIdentity,
  openPrivateVaultChunkedRecordWithKeyWrap,
  openPrivateVaultRecordWithKeyWrap,
  sealPrivateVaultChunkedRecord,
  sealPrivateVaultRecord,
  wrapPrivateVaultChunkedKeyForRecipient,
  wrapPrivateVaultRecordKeyForRecipient,
} from "../shared/wls-self-custodial-tx";
import {
  chooseVaultWrapBundle,
  deviceIdentityV2,
  exportDevicePqV2PublicBundle,
  openSharedVaultChunkedRecord,
  openSharedVaultRecord,
  privateVaultKeyWrapVersion,
  verifyAnyPrivateVaultRecipientKeyWrapOuter,
  wrapPrivateVaultChunkedKeyForRecipientV2,
  wrapPrivateVaultRecordKeyForRecipientV2,
} from "../shared/wave-vault-pq-v2";
import { verifyPqV2PublicBundle } from "../shared/wls-pq-envelope-v2";

const paired = async () => ensureDeviceKemIdentity(await generateDeviceIdentity());

describe("Wave Vault key wrap version 2 (X-Wing)", () => {
  it("derives the same X-Wing key on every device holding the same device key", async () => {
    const owner = await paired();
    const copy = JSON.parse(JSON.stringify(owner));
    const a = await exportDevicePqV2PublicBundle(owner);
    const b = await exportDevicePqV2PublicBundle(copy);
    expect(a.kemPublicKey).toBe(b.kemPublicKey);
    expect(a.kemKeyId).toBe(b.kemKeyId);
    expect(a.address).toBe(owner.address);
    await expect(verifyPqV2PublicBundle(a)).resolves.toMatchObject({ ok: true });
    const other = await exportDevicePqV2PublicBundle(await paired());
    expect(other.kemPublicKey).not.toBe(a.kemPublicKey);
  });

  it("wraps and opens chunked and single files, and version 1 wraps still open", async () => {
    const owner = await paired();
    const friend = await paired();
    const friendV1 = exportDevicePqPublicBundle(friend);
    const friendV2 = await exportDevicePqV2PublicBundle(friend);
    const bytes = new TextEncoder().encode("private file ".repeat(5000));
    const sealed = await sealPrivateVaultChunkedRecord({ payload: bytes, chunkSize: 16_384 }, owner);
    const container = sealed.toUint8Array();

    const wrap2 = await wrapPrivateVaultChunkedKeyForRecipientV2(container, owner, friendV2);
    expect(privateVaultKeyWrapVersion(wrap2)).toBe(2);
    expect((await verifyAnyPrivateVaultRecipientKeyWrapOuter(JSON.parse(JSON.stringify(wrap2)))).version).toBe(2);
    const opened2 = await openSharedVaultChunkedRecord(container, wrap2, friend);
    expect(opened2.plaintextBytes).toEqual(bytes);

    const wrap1 = await wrapPrivateVaultChunkedKeyForRecipient(container, owner, friendV1);
    expect(privateVaultKeyWrapVersion(wrap1)).toBe(1);
    expect((await openSharedVaultChunkedRecord(container, wrap1, friend)).plaintextBytes).toEqual(bytes);
    expect((await openPrivateVaultChunkedRecordWithKeyWrap(container, wrap1, friend)).plaintextBytes).toEqual(bytes);

    // Version 2 wraps are smaller than version 1 wraps (base64url instead of hex).
    const size2 = JSON.stringify(wrap2).length;
    const size1 = JSON.stringify(wrap1).length;
    expect(size2).toBeLessThan(size1 * 0.8);

    const envelope = await sealPrivateVaultRecord({ payload: "a small locked note" }, owner);
    const single2 = await wrapPrivateVaultRecordKeyForRecipientV2(envelope, owner, friendV2);
    expect((await openSharedVaultRecord(envelope, single2, friend)).plaintext).toBe("a small locked note");
    const single1 = await wrapPrivateVaultRecordKeyForRecipient(envelope, owner, friendV1);
    expect((await openPrivateVaultRecordWithKeyWrap(envelope, single1, friend)).plaintext).toBe("a small locked note");
  });

  it("refuses tampering, the wrong recipient and the wrong file", async () => {
    const owner = await paired();
    const friend = await paired();
    const stranger = await paired();
    const friendV2 = await exportDevicePqV2PublicBundle(friend);
    const envelope = await sealPrivateVaultRecord({ payload: "secret" }, owner);
    const other = await sealPrivateVaultRecord({ payload: "other" }, owner);
    const wrap = await wrapPrivateVaultRecordKeyForRecipientV2(envelope, owner, friendV2);

    await expect(openSharedVaultRecord(envelope, wrap, stranger)).rejects.toThrow(/different device key/);
    await expect(openSharedVaultRecord(other, wrap, friend)).rejects.toThrow(/not bound/);
    const flipped = wrap.kemCiphertext[10] === "A" ? "B" : "A";
    const tampered = { ...wrap, kemCiphertext: wrap.kemCiphertext.slice(0, 10) + flipped + wrap.kemCiphertext.slice(11) };
    await expect(verifyAnyPrivateVaultRecipientKeyWrapOuter(tampered)).rejects.toThrow();
    await expect(verifyAnyPrivateVaultRecipientKeyWrapOuter({ ...wrap, coordinate: { ...wrap.coordinate, oam: wrap.coordinate.oam + 1 } })).rejects.toThrow();
    await expect(verifyAnyPrivateVaultRecipientKeyWrapOuter({ ...wrap, extra: 1 })).rejects.toThrow(/unexpected/);
    await expect(wrapPrivateVaultRecordKeyForRecipientV2(envelope, owner, { ...friendV2, kemKeyId: "0".repeat(64) })).rejects.toThrow();
  });

  it("negotiates version 2 only for a matching, verified version 2 bundle", async () => {
    const friend = await paired();
    const v1 = exportDevicePqPublicBundle(friend);
    const v2 = await exportDevicePqV2PublicBundle(friend);
    expect((await chooseVaultWrapBundle(v1, null)).version).toBe(1);
    expect((await chooseVaultWrapBundle(v1, v2)).version).toBe(2);
    const otherV2 = await exportDevicePqV2PublicBundle(await paired());
    expect((await chooseVaultWrapBundle(v1, otherV2)).version).toBe(1);
    expect((await chooseVaultWrapBundle(v1, { ...v2, bundleSignature: otherV2.bundleSignature })).version).toBe(1);
    expect((await deviceIdentityV2(friend)).kemKeyId).toBe(v2.kemKeyId);
  });
});
