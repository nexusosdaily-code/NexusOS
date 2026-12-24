// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  MAX_PRIVATE_VAULT_PLAINTEXT_BYTES,
  SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
  SELF_CUSTODIAL_PRIVATE_VAULT_CHUNKED_FORMAT,
  SelfCustodialTxError,
  ensureDeviceKemIdentity,
  generateDeviceIdentity,
  isPrivateVaultChunkedBytes,
  openPrivateVaultChunkedRecord,
  sealPrivateVaultChunkedRecord,
  type PrivateVaultByteSource,
  type PrivateVaultChunkedSealProgress,
} from "@shared/wls-self-custodial-tx";
import {
  DEVICE_IDENTITY_STORAGE_KEY,
  DeviceIdentityStorageError,
  MAX_SEALED_VAULT_PLAINTEXT_BYTES,
  PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
  PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
  createAndStoreDeviceIdentity,
  ensureStoredPairedDeviceIdentity,
  isSealedVaultMediaType,
  loadStoredDeviceIdentity,
  openDownloadedVaultBlob,
  openDownloadedVaultBytes,
  openDownloadedVaultResponse,
  resolveVaultPsiCoordinate,
  saveStoredDeviceIdentity,
  saveStoredDeviceIdentitySafe,
  sealVaultFileForUpload,
  tryParsePrivateVaultEnvelope,
  exportDevicePqPublicBundle,
  parseAndVerifyRecipientPqBundle,
  readChunkedVaultHeaderPrefix,
  verifyDevicePqPublicBundle,
  wrapVaultFileBytesForRecipient,
} from "./private-vault-crypto";
import {
  PRIVATE_VAULT_CHUNKED_V2_FORMAT,
  isPrivateVaultChunkedV2Bytes,
  openPrivateVaultChunkedRecordV2,
} from "@shared/wave-vault-owner-v2";
import { WLS_PQ_ENVELOPE_V2_SCHEMA } from "@shared/wls-pq-envelope-v2";


// @vitest-environment happy-dom

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("private-vault-crypto", () => {
  it("resolves Ψ coordinates from a registered wave address and falls back to device address defaults", async () => {
    const owner = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(11)),
      new Uint8Array(64).fill(12),
    );

    expect(resolveVaultPsiCoordinate("wnsp://Ψ(52,3,H)/alice", owner.address)).toEqual({
      wdm: 52,
      oam: 3,
      pol: "H",
      dir: "+k",
    });

    expect(resolveVaultPsiCoordinate("wnsp://Ψ(19,7,V,-k)/alice", owner.address)).toEqual({
      wdm: 19,
      oam: 7,
      pol: "V",
      dir: "-k",
    });

    // Out-of-range wave address falls back cleanly to deterministic device Ψ coordinate
    const fallback = resolveVaultPsiCoordinate("wnsp://Ψ(999,999,H)/invalid", owner.address);
    expect(fallback.wdm).toBeGreaterThanOrEqual(0);
    expect(fallback.wdm).toBeLessThan(256);
    expect(fallback.oam).toBeGreaterThanOrEqual(0);
    expect(fallback.oam).toBeLessThan(50);
  });

  it("seals a private vault upload client-side bound to Ψ coordinates and opens it with the holder's device key", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(21)),
      new Uint8Array(64).fill(22),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(23)),
      new Uint8Array(64).fill(24),
    );

    const secretText = "Confidential family trust record — device-only plaintext";
    const secretBytes = new TextEncoder().encode(secretText);
    const fakeFile = {
      name: "trust-record.txt",
      type: "text/plain; charset=utf-8",
      size: secretBytes.byteLength,
      arrayBuffer: async () => secretBytes.buffer.slice(0),
    };

    const sealed = await sealVaultFileForUpload(fakeFile, {
      owner: alice,
      waveAddress: "wnsp://Ψ(44,9,V)/alice",
    });

    expect(sealed.mediaType).toBe(PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE);
    expect(sealed.size).toBe(sealed.bytes.byteLength);
    expect(sealed.envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(sealed.encryptionVersion).toBe(2);
    expect(sealed.envelope.coordinate).toEqual({ wdm: 44, oam: 9, pol: "V", dir: "+k" });
    // Plaintext must never appear in the bytes sent to storage
    expect(new TextDecoder().decode(sealed.bytes)).not.toContain("Confidential family trust record");

    // Holder can open the sealed record client-side
    const opened = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner: alice,
      expectedCoordinate: { wdm: 44, oam: 9, pol: "V", dir: "+k" },
    });
    expect(opened.wasSealed).toBe(true);
    expect(opened.contentType).toBe("text/plain; charset=utf-8");
    expect(new TextDecoder().decode(opened.bytes)).toBe(secretText);

    // A different device key cannot open it
    await expect(
      openDownloadedVaultBytes(sealed.bytes, { mediaType: sealed.mediaType, owner: bob }),
    ).rejects.toThrow(/different device key/i);

    // Missing device key fails closed
    await expect(
      openDownloadedVaultBytes(sealed.bytes, { mediaType: sealed.mediaType, owner: null }),
    ).rejects.toThrow(/device key/i);
  });

  it("preserves exact binary bytes across seal and open", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(31)),
      new Uint8Array(64).fill(32),
    );
    const rawBinary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x42]);
    const fakePng = {
      name: "badge.png",
      type: "image/png",
      size: rawBinary.byteLength,
      arrayBuffer: async () => rawBinary.buffer.slice(0),
    };

    const sealed = await sealVaultFileForUpload(fakePng, {
      owner: alice,
      waveAddress: "wnsp://Ψ(12,5,H)/alice",
    });
    const opened = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner: alice,
    });
    expect(opened.wasSealed).toBe(true);
    expect(opened.contentType).toBe("image/png");
    expect(Array.from(opened.bytes)).toEqual(Array.from(rawBinary));
  });

  it("keeps existing historical unencrypted records readable without a device key", async () => {
    const historicalText = new TextEncoder().encode("Legacy unencrypted note saved before on-device sealing");
    const openedText = await openDownloadedVaultBytes(historicalText, {
      mediaType: "text/plain",
      owner: null,
    });
    expect(openedText.wasSealed).toBe(false);
    expect(openedText.contentType).toBe("text/plain");
    expect(new TextDecoder().decode(openedText.bytes)).toBe("Legacy unencrypted note saved before on-device sealing");

    const historicalJson = new TextEncoder().encode(JSON.stringify({ hello: "world", version: 1 }));
    const openedJson = await openDownloadedVaultBytes(historicalJson, {
      mediaType: "application/json",
      owner: null,
    });
    expect(openedJson.wasSealed).toBe(false);
    expect(JSON.parse(new TextDecoder().decode(openedJson.bytes))).toEqual({ hello: "world", version: 1 });
  });

  it("fails closed when a record marked as a sealed envelope is corrupted", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(41)),
      new Uint8Array(64).fill(42),
    );
    const corrupted = new TextEncoder().encode("not-a-valid-envelope");
    expect(tryParsePrivateVaultEnvelope(corrupted)).toBeNull();
    await expect(
      openDownloadedVaultBytes(corrupted, {
        mediaType: PRIVATE_VAULT_ENVELOPE_MEDIA_TYPE,
        owner: alice,
      }),
    ).rejects.toThrow(SelfCustodialTxError);
  });

  it("seals files larger than 256 KiB with chunked hybrid encryption wrapped in a Ψ-bound WLS_PQ_ENVELOPE/1 header", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(51)),
      new Uint8Array(64).fill(52),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(53)),
      new Uint8Array(64).fill(54),
    );

    // 320 KiB payload (> 256 KiB single-record threshold), sealed into 64 KiB chunks (5 chunks)
    const size = 320 * 1024 + 137;
    const largePlaintext = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      largePlaintext[i] = (i * 31 + 17) & 0xff;
    }
    const marker = new TextEncoder().encode("SECRET-LARGE-VAULT-MARKER-NEVER-LEAK");
    largePlaintext.set(marker, 1024);
    largePlaintext.set(marker, size - marker.byteLength - 64);

    let sliceCalls = 0;
    const fakeLargeFile = {
      name: "field-recording.mp4",
      type: "video/mp4",
      size: largePlaintext.byteLength,
      arrayBuffer: async () => {
        throw new Error("Expected slice-based chunk reading for large files");
      },
      slice: (start = 0, end = largePlaintext.byteLength) => {
        sliceCalls++;
        return {
          arrayBuffer: async () => largePlaintext.slice(start, end).buffer,
        };
      },
    };

    const sealed = await sealVaultFileForUpload(fakeLargeFile, {
      owner: alice,
      waveAddress: "wnsp://Ψ(33,11,V)/alice",
      chunkSize: 64 * 1024,
    });

    expect(sliceCalls).toBe(6); // ceil(327817 / 65536) = 6 chunks
    expect(sealed.chunked).toBe(true);
    expect(sealed.chunkCount).toBe(6);
    expect(sealed.mediaType).toBe(PRIVATE_VAULT_CHUNKED_MEDIA_TYPE);
    expect(isSealedVaultMediaType(sealed.mediaType)).toBe(true);
    expect(sealed.size).toBe(sealed.bytes.byteLength);
    expect(isPrivateVaultChunkedV2Bytes(sealed.bytes)).toBe(true);
    expect(isPrivateVaultChunkedBytes(sealed.bytes)).toBe(false);
    expect(sealed.envelope.schema).toBe(WLS_PQ_ENVELOPE_V2_SCHEMA);
    expect(sealed.envelope.coordinate).toEqual({ wdm: 33, oam: 11, pol: "V", dir: "+k" });
    // Plaintext marker must never appear in the sealed container
    expect(new TextDecoder().decode(sealed.bytes)).not.toContain("SECRET-LARGE-VAULT-MARKER-NEVER-LEAK");

    // Holder can decrypt and authenticate every chunk client-side
    const opened = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner: alice,
      expectedCoordinate: { wdm: 33, oam: 11, pol: "V", dir: "+k" },
    });
    expect(opened.wasSealed).toBe(true);
    expect(opened.chunked).toBe(true);
    expect(opened.chunkCount).toBe(6);
    expect(opened.openedChunked?.format).toBe(PRIVATE_VAULT_CHUNKED_V2_FORMAT);
    expect(opened.encryptionVersion).toBe(2);
    expect(opened.contentType).toBe("video/mp4");
    expect(opened.bytes.byteLength).toBe(largePlaintext.byteLength);
    expect(opened.bytes).toEqual(largePlaintext);

    // Even when mediaType is generic application/octet-stream, magic bytes trigger sealed open
    const openedByMagic = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: "application/octet-stream",
      owner: alice,
    });
    expect(openedByMagic.wasSealed).toBe(true);
    expect(openedByMagic.chunked).toBe(true);
    expect(openedByMagic.bytes).toEqual(largePlaintext);

    // Wrong key fails closed
    await expect(
      openDownloadedVaultBytes(sealed.bytes, { mediaType: sealed.mediaType, owner: bob }),
    ).rejects.toThrow(/different device key/i);

    // Missing key fails closed
    await expect(
      openDownloadedVaultBytes(sealed.bytes, { mediaType: sealed.mediaType, owner: null }),
    ).rejects.toThrow(/device key/i);

    // Wrong expected Ψ coordinate fails closed
    await expect(
      openDownloadedVaultBytes(sealed.bytes, {
        mediaType: sealed.mediaType,
        owner: alice,
        expectedCoordinate: { wdm: 34, oam: 11, pol: "V", dir: "+k" },
      }),
    ).rejects.toThrow(/coordinate/i);
  });

  it("fails closed on chunked container bit-flips, chunk reordering, truncation, trailing bytes, and oversized files", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(55)),
      new Uint8Array(64).fill(56),
    );
    const chunkSize = 64 * 1024;
    const payload = new Uint8Array(MAX_PRIVATE_VAULT_PLAINTEXT_BYTES + 2048);
    for (let i = 0; i < payload.byteLength; i++) payload[i] = i & 0xff;

    const sealed = await sealVaultFileForUpload(
      {
        name: "archive.bin",
        type: "application/octet-stream",
        size: payload.byteLength,
        arrayBuffer: async () => payload.buffer.slice(0),
      },
      { owner: alice, waveAddress: "wnsp://Ψ(7,2,H)/alice", chunkSize },
    );

    const headerLen = new DataView(sealed.bytes.buffer, sealed.bytes.byteOffset, sealed.bytes.byteLength).getUint32(
      8,
      false,
    );
    const chunkStart = 12 + headerLen;
    const fullChunkFrameLen = 12 + chunkSize + 16;

    // 1. Bit flip inside chunk 1 ciphertext
    const flipped = sealed.bytes.slice();
    flipped[chunkStart + fullChunkFrameLen + 20] ^= 0x01;
    await expect(
      openDownloadedVaultBytes(flipped, { mediaType: sealed.mediaType, owner: alice }),
    ).rejects.toThrow(/authentication failed at chunk 1/i);

    // 2. Reordered chunks (swap chunk 0 and chunk 1)
    const reordered = sealed.bytes.slice();
    const chunk0 = sealed.bytes.slice(chunkStart, chunkStart + fullChunkFrameLen);
    const chunk1 = sealed.bytes.slice(chunkStart + fullChunkFrameLen, chunkStart + fullChunkFrameLen * 2);
    reordered.set(chunk1, chunkStart);
    reordered.set(chunk0, chunkStart + fullChunkFrameLen);
    await expect(
      openDownloadedVaultBytes(reordered, { mediaType: sealed.mediaType, owner: alice }),
    ).rejects.toThrow(/authentication failed at chunk 0/i);

    // 3. Truncated container
    const truncated = sealed.bytes.slice(0, sealed.bytes.byteLength - 1);
    await expect(
      openDownloadedVaultBytes(truncated, { mediaType: sealed.mediaType, owner: alice }),
    ).rejects.toThrow(/length does not match/i);

    // 4. Appended trailing byte
    const extended = new Uint8Array(sealed.bytes.byteLength + 1);
    extended.set(sealed.bytes, 0);
    extended[extended.byteLength - 1] = 0x42;
    await expect(
      openDownloadedVaultBytes(extended, { mediaType: sealed.mediaType, owner: alice }),
    ).rejects.toThrow(/length does not match/i);

    // 5. Corrupted bytes marked with chunked mediaType
    await expect(
      openDownloadedVaultBytes(new TextEncoder().encode("corrupted"), {
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        owner: alice,
      }),
    ).rejects.toThrow(SelfCustodialTxError);

    // 6. Files exceeding the 255 MiB sealed plaintext ceiling are rejected before reading
    await expect(
      sealVaultFileForUpload(
        {
          name: "huge.bin",
          type: "application/octet-stream",
          size: MAX_SEALED_VAULT_PLAINTEXT_BYTES + 1,
          arrayBuffer: async () => {
            throw new Error("Should reject before reading oversized file");
          },
        },
        { owner: alice, waveAddress: "wnsp://Ψ(7,2,H)/alice" },
      ),
    ).rejects.toThrow(/255 MiB/i);
  });

  it("upgrades legacy signing-only stored identities to paired KEM identities and persists them", async () => {
    const storage = createMemoryStorage();
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(61));
    expect(legacy.kemPublicKey).toBeUndefined();
    saveStoredDeviceIdentity(legacy, storage);

    const paired = await ensureStoredPairedDeviceIdentity(storage);
    expect(paired).not.toBeNull();
    expect(paired!.address).toBe(legacy.address);
    expect(paired!.kemPublicKey).toMatch(/^[a-f0-9]{2368}$/);
    expect(paired!.kemSecretKey).toMatch(/^[a-f0-9]{4800}$/);

    // Reload from storage to confirm the upgraded KEM key was persisted
    const reloaded = loadStoredDeviceIdentity(storage);
    expect(reloaded?.kemKeyId).toBe(paired!.kemKeyId);
    expect(storage.getItem(DEVICE_IDENTITY_STORAGE_KEY)).toContain(paired!.kemKeyId);

    // Fresh generation also persists a paired identity
    const freshStorage = createMemoryStorage();
    const fresh = await createAndStoreDeviceIdentity(freshStorage);
    expect(loadStoredDeviceIdentity(freshStorage)?.kemKeyId).toBe(fresh.kemKeyId);
  });

  it("serializes concurrent legacy-key upgrades so every sealed upload opens with the reloaded identity", async () => {
    const storage = createMemoryStorage();
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(91));
    saveStoredDeviceIdentity(legacy, storage);

    // Simulate two concurrent tabs upgrading the same legacy signing-only identity
    // using a shared LockManager (Web Locks API)
    let lockChain = Promise.resolve();
    const mockLockManager = {
      request: async <T,>(_name: string, _opts: LockOptions, cb: () => Promise<T>): Promise<T> => {
        const prev = lockChain;
        let release!: () => void;
        lockChain = new Promise<void>(resolve => {
          release = resolve;
        });
        await prev;
        try {
          return await cb();
        } finally {
          release();
        }
      },
    } as unknown as LockManager;

    let upgradeCalls = 0;
    const [tabAIdentity, tabBIdentity] = await Promise.all([
      ensureStoredPairedDeviceIdentity(storage, {
        lockManager: mockLockManager,
        upgradeIdentity: async id => {
          upgradeCalls++;
          await new Promise(resolve => setTimeout(resolve, 10));
          return ensureDeviceKemIdentity(id, new Uint8Array(64).fill(92 + upgradeCalls));
        },
      }),
      ensureStoredPairedDeviceIdentity(storage, {
        lockManager: mockLockManager,
        upgradeIdentity: async id => {
          upgradeCalls++;
          return ensureDeviceKemIdentity(id, new Uint8Array(64).fill(95 + upgradeCalls));
        },
      }),
    ]);

    expect(upgradeCalls).toBe(1);
    expect(tabAIdentity).not.toBeNull();
    expect(tabBIdentity).not.toBeNull();
    expect(tabAIdentity!.kemKeyId).toBe(tabBIdentity!.kemKeyId);
    expect(tabAIdentity!.kemSecretKey).toBe(tabBIdentity!.kemSecretKey);

    // Both tabs seal distinct files with their resolved identities
    const textA = "Tab A private vault record";
    const textB = "Tab B private vault record";
    const [sealedA, sealedB] = await Promise.all([
      sealVaultFileForUpload(
        {
          name: "a.txt",
          type: "text/plain",
          arrayBuffer: async () => new TextEncoder().encode(textA).buffer.slice(0),
        },
        { owner: tabAIdentity!, waveAddress: "wnsp://Ψ(52,3,H)/alice" },
      ),
      sealVaultFileForUpload(
        {
          name: "b.txt",
          type: "text/plain",
          arrayBuffer: async () => new TextEncoder().encode(textB).buffer.slice(0),
        },
        { owner: tabBIdentity!, waveAddress: "wnsp://Ψ(52,3,H)/alice" },
      ),
    ]);

    // After closing both tabs, reloading from storage opens BOTH envelopes cleanly
    const reloaded = loadStoredDeviceIdentity(storage);
    expect(reloaded?.kemKeyId).toBe(tabAIdentity!.kemKeyId);

    const openedA = await openDownloadedVaultBytes(sealedA.bytes, {
      mediaType: sealedA.mediaType,
      owner: reloaded,
    });
    const openedB = await openDownloadedVaultBytes(sealedB.bytes, {
      mediaType: sealedB.mediaType,
      owner: reloaded,
    });
    expect(new TextDecoder().decode(openedA.bytes)).toBe(textA);
    expect(new TextDecoder().decode(openedB.bytes)).toBe(textB);
  });

  it("adopts an already-persisted paired identity on post-keygen race and refuses stale Device Signer overwrites", async () => {
    const storage = createMemoryStorage();
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(97));
    saveStoredDeviceIdentity(legacy, storage);

    const winnerPaired = await ensureDeviceKemIdentity(legacy, new Uint8Array(64).fill(98));

    // Simulate another tab persisting winnerPaired while this tab is mid-upgrade without Web Locks
    const resolved = await ensureStoredPairedDeviceIdentity(storage, {
      lockManager: null,
      upgradeIdentity: async id => {
        saveStoredDeviceIdentity(winnerPaired, storage);
        return ensureDeviceKemIdentity(id, new Uint8Array(64).fill(99));
      },
    });
    expect(resolved?.kemKeyId).toBe(winnerPaired.kemKeyId);
    expect(loadStoredDeviceIdentity(storage)?.kemKeyId).toBe(winnerPaired.kemKeyId);

    // Stale signing-only write from Device Signer must not clobber newer KEM material
    const afterStaleWrite = await saveStoredDeviceIdentitySafe(legacy, storage, { lockManager: null });
    expect(afterStaleWrite.kemKeyId).toBe(winnerPaired.kemKeyId);
    expect(loadStoredDeviceIdentity(storage)?.kemKeyId).toBe(winnerPaired.kemKeyId);

    // Competing paired identity for the same address must also not clobber already-persisted KEM material
    const competingPaired = await ensureDeviceKemIdentity(legacy, new Uint8Array(64).fill(100));
    expect(competingPaired.kemKeyId).not.toBe(winnerPaired.kemKeyId);
    const afterCompetingWrite = await saveStoredDeviceIdentitySafe(competingPaired, storage, { lockManager: null });
    expect(afterCompetingWrite.kemKeyId).toBe(winnerPaired.kemKeyId);
    expect(loadStoredDeviceIdentity(storage)?.kemKeyId).toBe(winnerPaired.kemKeyId);
  });

  it("propagates storage.setItem failures during legacy upgrade without corrupting stored legacy material or deadlocking subsequent writes", async () => {
    const backing = createMemoryStorage();
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(107));
    saveStoredDeviceIdentity(legacy, backing);

    let failWrites = true;
    const flakyStorage: Storage = {
      get length() {
        return backing.length;
      },
      clear: () => backing.clear(),
      getItem: key => backing.getItem(key),
      key: index => backing.key(index),
      removeItem: key => backing.removeItem(key),
      setItem: (key, value) => {
        if (failWrites) {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        backing.setItem(key, value);
      },
    };

    // Upgrade fails loudly with DeviceIdentityStorageError when storage rejects writes
    const upgradeError = await ensureStoredPairedDeviceIdentity(flakyStorage, { lockManager: null }).catch(
      (err: unknown) => err,
    );
    expect(upgradeError).toBeInstanceOf(DeviceIdentityStorageError);
    expect((upgradeError as Error).message).toMatch(/quota/i);

    // Original legacy v1 key in storage remains intact
    const stillLegacy = loadStoredDeviceIdentity(flakyStorage);
    expect(stillLegacy?.address).toBe(legacy.address);
    expect(stillLegacy?.publicKey).toBe(legacy.publicKey);
    expect(stillLegacy?.kemPublicKey).toBeUndefined();

    // Direct safe save also propagates storage write errors
    const inMemoryUpgraded = await ensureDeviceKemIdentity(legacy, new Uint8Array(64).fill(108));
    await expect(
      saveStoredDeviceIdentitySafe(inMemoryUpgraded, flakyStorage, { lockManager: null }),
    ).rejects.toThrow(/quota/i);
    expect(loadStoredDeviceIdentity(flakyStorage)?.kemPublicKey).toBeUndefined();

    // Once storage is writable again, the in-process lock was released and saving the in-memory upgraded key succeeds
    failWrites = false;
    const persisted = await saveStoredDeviceIdentitySafe(inMemoryUpgraded, flakyStorage, { lockManager: null });
    expect(persisted.kemKeyId).toBe(inMemoryUpgraded.kemKeyId);
    expect(loadStoredDeviceIdentity(flakyStorage)?.kemKeyId).toBe(inMemoryUpgraded.kemKeyId);
  });

  it("opens chunked containers incrementally from PrivateVaultByteSource and ReadableStream without full-container buffering", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(101)),
      new Uint8Array(64).fill(102),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(103)),
      new Uint8Array(64).fill(104),
    );

    const chunkSize = 64 * 1024;
    const payload = new Uint8Array(300 * 1024 + 519);
    for (let i = 0; i < payload.byteLength; i++) {
      payload[i] = (i * 29 + 3) & 0xff;
    }

    const sealed = await sealVaultFileForUpload(
      {
        name: "lecture.mp4",
        type: "video/mp4",
        size: payload.byteLength,
        arrayBuffer: async () => payload.buffer.slice(0),
      },
      { owner: alice, waveAddress: "wnsp://Ψ(21,4,H)/alice", chunkSize },
    );
    const containerBytes = sealed.bytes;

    // 1. Direct PrivateVaultByteSource slicing (never reads entire container in one slice)
    const sliceSizes: number[] = [];
    const sliceSource: PrivateVaultByteSource = {
      byteLength: containerBytes.byteLength,
      readSlice: async (start, end) => {
        sliceSizes.push(end - start);
        return containerBytes.slice(start, end);
      },
    };
    const openedFromSlice = await openPrivateVaultChunkedRecordV2(sliceSource, alice, {
      expectedCoordinate: { wdm: 21, oam: 4, pol: "H", dir: "+k" },
    });
    expect(openedFromSlice.contentType).toBe("video/mp4");
    expect(openedFromSlice.chunkCount).toBe(5);
    expect(openedFromSlice.plaintextBytes).toEqual(payload);
    // Prefix (12) + header + 5 chunk frames = 7 incremental slices, none equal to full container
    expect(sliceSizes.length).toBe(7);
    expect(Math.max(...sliceSizes)).toBeLessThan(containerBytes.byteLength);

    // 2. Direct ReadableStream with uneven network chunk sizes (including 0-byte chunks)
    const makeStream = (bytes: Uint8Array, netSizes: number[], onCancel?: () => void): ReadableStream<Uint8Array> => {
      let offset = 0;
      let idx = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.byteLength) {
            controller.close();
            return;
          }
          const step = netSizes[idx % netSizes.length];
          idx++;
          if (step === 0) {
            controller.enqueue(new Uint8Array(0));
            return;
          }
          const end = Math.min(offset + step, bytes.byteLength);
          controller.enqueue(bytes.slice(offset, end));
          offset = end;
        },
        cancel() {
          onCancel?.();
        },
      });
    };

    const openedFromStream = await openPrivateVaultChunkedRecordV2(
      makeStream(containerBytes, [5, 0, 7, 1024, 17389, 65536]),
      alice,
      { expectedCoordinate: { wdm: 21, oam: 4, pol: "H", dir: "+k" } },
    );
    expect(openedFromStream.plaintextBytes).toEqual(payload);

    // 3. openDownloadedVaultResponse streams response.body without calling response.arrayBuffer() or response.blob()
    const openedResponse = await openDownloadedVaultResponse(
      {
        body: makeStream(containerBytes, [4, 16, 4096, 32768]),
        blob: async () => {
          throw new Error("Should prefer response.body stream over response.blob()");
        },
        arrayBuffer: async () => {
          throw new Error("Should not call response.arrayBuffer() when streaming");
        },
      },
      { mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE, owner: alice },
    );
    expect(openedResponse.wasSealed).toBe(true);
    expect(openedResponse.chunked).toBe(true);
    expect(openedResponse.contentType).toBe("video/mp4");
    expect(new Uint8Array(await openedResponse.blob.arrayBuffer())).toEqual(payload);

    // 4. Generic mediaType still detects chunked magic on response.body stream without full buffering
    const openedByMagicStream = await openDownloadedVaultResponse(
      {
        body: makeStream(containerBytes, [3, 9, 8192, 65536]),
        arrayBuffer: async () => {
          throw new Error("Should not call response.arrayBuffer()");
        },
      },
      { mediaType: "application/octet-stream", owner: alice },
    );
    expect(openedByMagicStream.wasSealed).toBe(true);
    expect(openedByMagicStream.chunked).toBe(true);
    expect(new Uint8Array(await openedByMagicStream.blob.arrayBuffer())).toEqual(payload);

    // 5. Fallback to response.blob() slices incrementally without calling full blob.arrayBuffer()
    let blobSliceCalls = 0;
    const fakeBlob = {
      size: containerBytes.byteLength,
      type: "application/octet-stream",
      arrayBuffer: async () => {
        throw new Error("Should not call full blob.arrayBuffer() for chunked containers");
      },
      slice: (start = 0, end = containerBytes.byteLength, type?: string) => {
        blobSliceCalls++;
        return new Blob([containerBytes.slice(start, end)], { type });
      },
    };
    const openedFromBlobResp = await openDownloadedVaultResponse(
      {
        body: null,
        blob: async () => fakeBlob as unknown as Blob,
        arrayBuffer: async () => {
          throw new Error("Should prefer response.blob() over response.arrayBuffer()");
        },
      },
      { mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE, owner: alice },
    );
    expect(openedFromBlobResp.wasSealed).toBe(true);
    expect(openedFromBlobResp.chunked).toBe(true);
    expect(blobSliceCalls).toBe(8); // 1 prefix peek + 1 prefix read + 1 header + 5 chunks
    expect(new Uint8Array(await openedFromBlobResp.blob.arrayBuffer())).toEqual(payload);

    // 6. Fail-closed checks on streaming path: bit-flip, truncation, trailing byte, wrong key, missing key (with stream cancel)
    const headerLen = new DataView(
      containerBytes.buffer,
      containerBytes.byteOffset,
      containerBytes.byteLength,
    ).getUint32(8, false);
    const chunkStart = 12 + headerLen;
    const fullChunkFrameLen = 12 + chunkSize + 16;

    const flipped = containerBytes.slice();
    flipped[chunkStart + fullChunkFrameLen + 25] ^= 0x80;
    let cancelledOnTamper = false;
    await expect(
      openPrivateVaultChunkedRecordV2(
        makeStream(flipped, [4096], () => {
          cancelledOnTamper = true;
        }),
        alice,
      ),
    ).rejects.toThrow(/authentication failed at chunk 1/i);
    expect(cancelledOnTamper).toBe(true);

    // Truncated stream (missing last byte)
    const truncated = containerBytes.slice(0, containerBytes.byteLength - 1);
    await expect(
      openPrivateVaultChunkedRecordV2(makeStream(truncated, [16384]), alice),
    ).rejects.toThrow(/length does not match/i);

    // Trailing byte after final chunk
    const extended = new Uint8Array(containerBytes.byteLength + 1);
    extended.set(containerBytes, 0);
    extended[extended.byteLength - 1] = 0x99;
    await expect(
      openPrivateVaultChunkedRecordV2(makeStream(extended, [16384]), alice),
    ).rejects.toThrow(/length does not match/i);

    // Wrong key cancels stream early
    let cancelledOnWrongKey = false;
    await expect(
      openPrivateVaultChunkedRecordV2(
        makeStream(containerBytes, [4096], () => {
          cancelledOnWrongKey = true;
        }),
        bob,
      ),
    ).rejects.toThrow(/different device key/i);
    expect(cancelledOnWrongKey).toBe(true);

    // Missing key cancels response.body stream early
    let cancelledOnMissingKey = false;
    await expect(
      openDownloadedVaultResponse(
        {
          body: makeStream(containerBytes, [4096], () => {
            cancelledOnMissingKey = true;
          }),
        },
        { mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE, owner: null },
      ),
    ).rejects.toThrow(/device key/i);
    expect(cancelledOnMissingKey).toBe(true);

    // Blob slicing path also fails closed on truncation and trailing bytes
    await expect(
      openDownloadedVaultBlob(new Blob([truncated]), {
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        owner: alice,
      }),
    ).rejects.toThrow(/length does not match/i);
    await expect(
      openDownloadedVaultBlob(new Blob([extended]), {
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        owner: alice,
      }),
    ).rejects.toThrow(/length does not match/i);
  }, 20000);

  it("wraps a chunked sealed file's per-file key from its header prefix for a verified recipient bundle and decrypts client-side", async () => {
    const owner = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(111)),
      new Uint8Array(64).fill(112),
    );
    const grantee = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(113)),
      new Uint8Array(64).fill(114),
    );
    const outsider = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(115)),
      new Uint8Array(64).fill(116),
    );

    const payload = new Uint8Array(MAX_PRIVATE_VAULT_PLAINTEXT_BYTES + 24_576);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 41 + 19) & 0xff;
    const file = new File([payload], "shared-chunked-report.bin", { type: "application/pdf" });

    const sealed = await sealVaultFileForUpload(file, {
      owner,
      waveAddress: "wnsp://Ψ(52,3,H)/owner",
      chunkSize: 64 * 1024,
    });
    expect(sealed.chunked).toBe(true);

    // Export and verify the grantee's WLS_PQ_DEVICE_BUNDLE/1 public bundle
    const granteeBundle = exportDevicePqPublicBundle(grantee);
    const verified = await verifyDevicePqPublicBundle(granteeBundle);
    expect(verified.ok).toBe(true);
    expect(verified.bundle.address).toBe(grantee.address);

    // Tampered bundle must fail closed before wrapping
    await expect(
      parseAndVerifyRecipientPqBundle(JSON.stringify({ ...granteeBundle, kemPublicKey: "00".repeat(1184) })),
    ).rejects.toThrow(SelfCustodialTxError);

    // Stream only the header prefix (without downloading body chunks) and wrap the per-file key
    let chunksPulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let offset = 0; offset < sealed.bytes.byteLength; offset += 8192) {
          chunksPulled++;
          controller.enqueue(sealed.bytes.subarray(offset, Math.min(offset + 8192, sealed.bytes.byteLength)));
        }
        controller.close();
      },
    });
    const headerPrefix = await readChunkedVaultHeaderPrefix(new Response(stream));
    expect(headerPrefix.byteLength).toBeLessThan(sealed.bytes.byteLength);
    expect(chunksPulled).toBeGreaterThan(0);

    const keyWrap = await wrapVaultFileBytesForRecipient(headerPrefix, {
      mediaType: sealed.mediaType,
      owner,
      recipientBundle: JSON.stringify(granteeBundle),
    });
    expect(keyWrap.wrapMode).toBe("chunked");
    expect(keyWrap.sourceEnvelopeId).toBe(sealed.envelope.envelopeId);
    expect(keyWrap.recipientAddress).toBe(grantee.address);
    expect(keyWrap.recipientKemKeyId).toBe(grantee.kemKeyId);

    // Authorized grantee decrypts the original ciphertext body using their own ML-KEM-768 device key
    const openedByGrantee = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner: grantee,
      keyWrap,
    });
    expect(openedByGrantee.wasSealed).toBe(true);
    expect(openedByGrantee.chunked).toBe(true);
    expect(openedByGrantee.contentType).toBe("application/pdf");
    expect(openedByGrantee.bytes).toEqual(payload);

    // Unauthorized third party cannot open even with the grantee's keyWrap
    await expect(
      openDownloadedVaultBytes(sealed.bytes, {
        mediaType: sealed.mediaType,
        owner: outsider,
        keyWrap,
      }),
    ).rejects.toThrow(/different device key/i);

    // Cross-file substitution fails closed
    const otherSealed = await sealVaultFileForUpload(
      new File([new Uint8Array(MAX_PRIVATE_VAULT_PLAINTEXT_BYTES + 1024).fill(7)], "other.bin"),
      { owner, chunkSize: 64 * 1024 },
    );
    await expect(
      openDownloadedVaultBytes(otherSealed.bytes, {
        mediaType: otherSealed.mediaType,
        owner: grantee,
        keyWrap,
      }),
    ).rejects.toThrow(/not bound to this sealed file/i);

    // Tampered chunk body fails closed
    const tamperedContainer = sealed.bytes.slice();
    tamperedContainer[tamperedContainer.byteLength - 10] ^= 0xff;
    await expect(
      openDownloadedVaultBytes(tamperedContainer, {
        mediaType: sealed.mediaType,
        owner: grantee,
        keyWrap,
      }),
    ).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // Owner-only opening of the original sealed file remains completely unchanged
    const openedByOwner = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner,
    });
    expect(openedByOwner.bytes).toEqual(payload);
  });

  it("wraps a single-record sealed file for a verified recipient bundle and preserves owner-only access", async () => {
    const owner = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(121)),
      new Uint8Array(64).fill(122),
    );
    const grantee = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(123)),
      new Uint8Array(64).fill(124),
    );

    const plaintext = "Confidential single-record encrypted note for shared grantee";
    const file = new File([plaintext], "shared-note.txt", { type: "text/plain" });
    const sealed = await sealVaultFileForUpload(file, {
      owner,
      waveAddress: "wnsp://Ψ(52,3,H)/owner",
    });
    expect(sealed.chunked).toBe(false);

    const keyWrap = await wrapVaultFileBytesForRecipient(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner,
      recipientBundle: exportDevicePqPublicBundle(grantee),
    });
    expect(keyWrap.wrapMode).toBe("single");

    const openedByGrantee = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner: grantee,
      keyWrap,
    });
    expect(new TextDecoder().decode(openedByGrantee.bytes)).toBe(plaintext);
    expect(openedByGrantee.contentType).toBe("text/plain");

    // Owner can still open without keyWrap
    const openedByOwner = await openDownloadedVaultBytes(sealed.bytes, {
      mediaType: sealed.mediaType,
      owner,
    });
    expect(new TextDecoder().decode(openedByOwner.bytes)).toBe(plaintext);
  });

  it("degrades cleanly when storage is null or the window.localStorage getter throws SecurityError", async () => {
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(131));

    // 1. Explicit null storage
    expect(loadStoredDeviceIdentity(null)).toBeNull();
    expect(await ensureStoredPairedDeviceIdentity(null, { lockManager: null })).toBeNull();
    expect(() => saveStoredDeviceIdentity(legacy, null)).toThrow(SelfCustodialTxError);
    await expect(saveStoredDeviceIdentitySafe(legacy, null, { lockManager: null })).rejects.toThrow(
      /Browser storage is unavailable/i,
    );

    const inMemoryFromNull = await createAndStoreDeviceIdentity(null, { lockManager: null });
    expect(inMemoryFromNull.address).toMatch(/^wls1[a-f0-9]{40}$/);
    expect(inMemoryFromNull.kemPublicKey).toMatch(/^[a-f0-9]{2368}$/);
    expect(inMemoryFromNull.kemSecretKey).toMatch(/^[a-f0-9]{4800}$/);

    // 2. Blocked window.localStorage getter (SecurityError on every access)
    const localStorageGetterSpy = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Access is denied for this document.", "SecurityError");
    });

    try {
      expect(loadStoredDeviceIdentity()).toBeNull();
      expect(await ensureStoredPairedDeviceIdentity(undefined, { lockManager: null })).toBeNull();
      expect(() => saveStoredDeviceIdentity(legacy)).toThrow(SelfCustodialTxError);
      await expect(saveStoredDeviceIdentitySafe(legacy, undefined, { lockManager: null })).rejects.toThrow(
        /Browser storage is unavailable/i,
      );

      const inMemoryPaired = await createAndStoreDeviceIdentity(undefined, { lockManager: null });
      expect(inMemoryPaired.address).toMatch(/^wls1[a-f0-9]{40}$/);
      expect(inMemoryPaired.kemPublicKey).toMatch(/^[a-f0-9]{2368}$/);
      expect(inMemoryPaired.kemSecretKey).toMatch(/^[a-f0-9]{4800}$/);

      // The in-memory paired key remains fully usable for client-side vault sealing and opening
      const noteText = "In-memory vault record when browser storage is completely blocked";
      const sealed = await sealVaultFileForUpload(
        new File([noteText], "blocked-storage-note.txt", { type: "text/plain" }),
        { owner: inMemoryPaired, waveAddress: "wnsp://Ψ(52,3,H)/private" },
      );
      const opened = await openDownloadedVaultBytes(sealed.bytes, {
        mediaType: sealed.mediaType,
        owner: inMemoryPaired,
      });
      expect(opened.wasSealed).toBe(true);
      expect(new TextDecoder().decode(opened.bytes)).toBe(noteText);
    } finally {
      localStorageGetterSpy.mockRestore();
    }

    // Confirm the in-process lock was cleanly released after the blocked-storage errors
    const recoveryStorage = createMemoryStorage();
    const persisted = await saveStoredDeviceIdentitySafe(inMemoryFromNull, recoveryStorage, { lockManager: null });
    expect(persisted.kemKeyId).toBe(inMemoryFromNull.kemKeyId);
    expect(loadStoredDeviceIdentity(recoveryStorage)?.kemKeyId).toBe(inMemoryFromNull.kemKeyId);
  });

  it("aborts an in-flight chunked ReadableStream mid-chunk via AbortSignal, cancels the underlying stream, and rejects with AbortError", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(131)),
      new Uint8Array(64).fill(132),
    );

    const chunkSize = 64 * 1024;
    const chunkFrameLen = 12 + chunkSize + 16;
    const chunkCiphertextWithTagLen = chunkSize + 16;
    const payload = new Uint8Array(300 * 1024 + 97);
    for (let i = 0; i < payload.byteLength; i++) {
      payload[i] = (i * 19 + 5) & 0xff;
    }

    const sealed = await sealVaultFileForUpload(
      {
        name: "large-stream.bin",
        type: "application/octet-stream",
        size: payload.byteLength,
        arrayBuffer: async () => payload.buffer.slice(0),
      },
      { owner: alice, waveAddress: "wnsp://Ψ(52,3,H)/alice", chunkSize },
    );
    const containerBytes = sealed.bytes;
    const headerLen = new DataView(
      containerBytes.buffer,
      containerBytes.byteOffset,
      containerBytes.byteLength,
    ).getUint32(8, false);
    const headerEnd = 12 + headerLen;
    const chunk0End = headerEnd + chunkFrameLen;

    // Demand-driven segments: prefix, header, exact chunk 0, two small partial pieces of chunk 1, then stall
    const segments = [
      containerBytes.slice(0, 12),
      containerBytes.slice(12, headerEnd),
      containerBytes.slice(headerEnd, chunk0End),
      containerBytes.slice(chunk0End, chunk0End + 512),
      containerBytes.slice(chunk0End + 512, chunk0End + 1024),
    ];

    const createPausedChunkedStream = () => {
      let segmentIndex = 0;
      let cancelled = false;
      let resolvePaused!: () => void;
      const pausedMidChunk = new Promise<void>(resolve => {
        resolvePaused = resolve;
      });
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (segmentIndex < segments.length) {
              controller.enqueue(segments[segmentIndex++]);
              return;
            }
            resolvePaused();
            return new Promise<void>(() => {
              // Keep the stream paused mid-chunk 1 until cancelled by AbortSignal
            });
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );
      return { stream, pausedMidChunk, isCancelled: () => cancelled };
    };

    const waitForChunk0AndPausedChunk1 = () => {
      let decryptedChunks = 0;
      let resolveChunk0!: () => void;
      const chunk0Authenticated = new Promise<void>(resolve => {
        resolveChunk0 = resolve;
      });
      const origDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
      const decryptSpy = vi.spyOn(crypto.subtle, "decrypt").mockImplementation(async (algorithm, key, data) => {
        const result = await origDecrypt(algorithm, key, data);
        if (ArrayBuffer.isView(data) ? data.byteLength === chunkCiphertextWithTagLen : data.byteLength === chunkCiphertextWithTagLen) {
          decryptedChunks++;
          if (decryptedChunks === 1) resolveChunk0();
        }
        return result;
      });
      return {
        chunk0Authenticated,
        getDecryptedChunks: () => decryptedChunks,
        restore: () => decryptSpy.mockRestore(),
      };
    };

    // 1. Direct openPrivateVaultChunkedRecord abort while blocked reading partial chunk 1 after chunk 0 authenticates
    const direct = createPausedChunkedStream();
    const directCheckpoint = waitForChunk0AndPausedChunk1();
    try {
      const directAbort = new AbortController();
      const directPromise = openPrivateVaultChunkedRecordV2(direct.stream, alice, {
        signal: directAbort.signal,
      });
      await Promise.all([directCheckpoint.chunk0Authenticated, direct.pausedMidChunk]);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(directCheckpoint.getDecryptedChunks()).toBe(1);

      directAbort.abort();
      await expect(directPromise).rejects.toMatchObject({ name: "AbortError" });
      expect(direct.isCancelled()).toBe(true);
      expect(directCheckpoint.getDecryptedChunks()).toBe(1);
    } finally {
      directCheckpoint.restore();
    }

    // 2. openDownloadedVaultResponse abort while blocked reading partial chunk 1 after chunk 0 authenticates
    const viaResponse = createPausedChunkedStream();
    const responseCheckpoint = waitForChunk0AndPausedChunk1();
    try {
      const responseAbort = new AbortController();
      const responsePromise = openDownloadedVaultResponse(
        { body: viaResponse.stream },
        {
          mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
          owner: alice,
          signal: responseAbort.signal,
        },
      );
      await Promise.all([responseCheckpoint.chunk0Authenticated, viaResponse.pausedMidChunk]);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(responseCheckpoint.getDecryptedChunks()).toBe(1);

      responseAbort.abort();
      await expect(responsePromise).rejects.toMatchObject({ name: "AbortError" });
      expect(viaResponse.isCancelled()).toBe(true);
      expect(responseCheckpoint.getDecryptedChunks()).toBe(1);
    } finally {
      responseCheckpoint.restore();
    }
  });

  it("reports live chunk and byte decryption progress via onProgress across streaming, blob, and key-wrapped paths", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(131)),
      new Uint8Array(64).fill(132),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(133)),
      new Uint8Array(64).fill(134),
    );

    const chunkSize = 64 * 1024;
    const payload = new Uint8Array(280 * 1024 + 333); // 5 chunks (> 256 KiB single-record threshold)
    for (let i = 0; i < payload.byteLength; i++) payload[i] = (i * 19 + 5) & 0xff;

    const sealed = await sealVaultFileForUpload(
      {
        name: "progress-demo.mp4",
        type: "video/mp4",
        size: payload.byteLength,
        arrayBuffer: async () => payload.buffer.slice(0),
      },
      { owner: alice, waveAddress: "wnsp://Ψ(21,4,H)/alice", chunkSize },
    );
    expect(sealed.chunked).toBe(true);
    const containerBytes = sealed.bytes;

    // 1. Direct openPrivateVaultChunkedRecord reports 0..5 chunks monotonically
    const directEvents: Array<{ chunksDecrypted: number; totalChunks: number; bytesDecrypted: number; totalBytes: number }> = [];
    const openedDirect = await openPrivateVaultChunkedRecordV2(containerBytes, alice, {
      onProgress: progress => directEvents.push({ ...progress }),
    });
    expect(openedDirect.plaintextBytes).toEqual(payload);
    expect(directEvents).toEqual([
      { chunksDecrypted: 0, totalChunks: 5, bytesDecrypted: 0, totalBytes: payload.byteLength },
      { chunksDecrypted: 1, totalChunks: 5, bytesDecrypted: chunkSize, totalBytes: payload.byteLength },
      { chunksDecrypted: 2, totalChunks: 5, bytesDecrypted: chunkSize * 2, totalBytes: payload.byteLength },
      { chunksDecrypted: 3, totalChunks: 5, bytesDecrypted: chunkSize * 3, totalBytes: payload.byteLength },
      { chunksDecrypted: 4, totalChunks: 5, bytesDecrypted: chunkSize * 4, totalBytes: payload.byteLength },
      { chunksDecrypted: 5, totalChunks: 5, bytesDecrypted: payload.byteLength, totalBytes: payload.byteLength },
    ]);

    // 2. openDownloadedVaultResponse over a ReadableStream forwards onProgress
    const streamEvents: Array<{ chunksDecrypted: number; totalChunks: number; bytesDecrypted: number; totalBytes: number }> = [];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const step = 32 * 1024;
        for (let offset = 0; offset < containerBytes.byteLength; offset += step) {
          controller.enqueue(containerBytes.slice(offset, Math.min(offset + step, containerBytes.byteLength)));
        }
        controller.close();
      },
    });
    const openedStream = await openDownloadedVaultResponse(
      { body: stream },
      {
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        owner: alice,
        onProgress: progress => streamEvents.push({ ...progress }),
      },
    );
    expect(new Uint8Array(await openedStream.blob.arrayBuffer())).toEqual(payload);
    expect(streamEvents).toEqual(directEvents);

    // 3. openDownloadedVaultResponse over keyWrap forwards onProgress
    const keyWrap = await wrapVaultFileBytesForRecipient(containerBytes, {
      mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
      owner: alice,
      recipientBundle: exportDevicePqPublicBundle(bob),
    });
    const wrappedEvents: Array<{ chunksDecrypted: number; totalChunks: number; bytesDecrypted: number; totalBytes: number }> = [];
    const openedWrapped = await openDownloadedVaultResponse(
      { arrayBuffer: async () => containerBytes.buffer.slice(0) },
      {
        mediaType: PRIVATE_VAULT_CHUNKED_MEDIA_TYPE,
        owner: bob,
        keyWrap,
        onProgress: progress => wrappedEvents.push({ ...progress }),
      },
    );
    expect(new Uint8Array(await openedWrapped.blob.arrayBuffer())).toEqual(payload);
    expect(wrappedEvents).toEqual(directEvents);

    // 4. Aborting mid-decryption stops emitting further progress
    const abortController = new AbortController();
    const abortedEvents: number[] = [];
    await expect(
      openPrivateVaultChunkedRecordV2(containerBytes, alice, {
        signal: abortController.signal,
        onProgress: progress => {
          abortedEvents.push(progress.chunksDecrypted);
          if (progress.chunksDecrypted === 2) {
            abortController.abort();
          }
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(abortedEvents).toEqual([0, 1, 2]);
  }, 15_000);

  it("reports live chunk and byte encryption progress via onProgress and respects AbortSignal during sealing", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(141)),
      new Uint8Array(64).fill(142),
    );

    const chunkSize = 64 * 1024;
    const payload = new Uint8Array(280 * 1024 + 211); // 5 chunks (> 256 KiB single-record threshold)
    for (let i = 0; i < payload.byteLength; i++) payload[i] = (i * 23 + 7) & 0xff;

    const expectedEvents: PrivateVaultChunkedSealProgress[] = [
      { chunksEncrypted: 0, totalChunks: 5, bytesEncrypted: 0, totalBytes: payload.byteLength },
      { chunksEncrypted: 1, totalChunks: 5, bytesEncrypted: chunkSize, totalBytes: payload.byteLength },
      { chunksEncrypted: 2, totalChunks: 5, bytesEncrypted: chunkSize * 2, totalBytes: payload.byteLength },
      { chunksEncrypted: 3, totalChunks: 5, bytesEncrypted: chunkSize * 3, totalBytes: payload.byteLength },
      { chunksEncrypted: 4, totalChunks: 5, bytesEncrypted: chunkSize * 4, totalBytes: payload.byteLength },
      { chunksEncrypted: 5, totalChunks: 5, bytesEncrypted: payload.byteLength, totalBytes: payload.byteLength },
    ];

    // 1. Direct sealPrivateVaultChunkedRecord reports 0..5 chunks monotonically
    const directEvents: PrivateVaultChunkedSealProgress[] = [];
    const sealedDirect = await sealPrivateVaultChunkedRecord(
      {
        payload,
        coordinate: { wdm: 21, oam: 4, pol: "H", dir: "+k" },
        contentType: "video/mp4",
        chunkSize,
      },
      alice,
      { onProgress: progress => directEvents.push({ ...progress }) },
    );
    expect(directEvents).toEqual(expectedEvents);
    const openedDirect = await openPrivateVaultChunkedRecord(sealedDirect.toUint8Array(), alice);
    expect(openedDirect.plaintextBytes).toEqual(payload);

    // 2. sealVaultFileForUpload slice-streaming path forwards onProgress
    const sliceEvents: PrivateVaultChunkedSealProgress[] = [];
    const sealedSlice = await sealVaultFileForUpload(
      {
        name: "field-recording.mp4",
        type: "video/mp4",
        size: payload.byteLength,
        arrayBuffer: async () => payload.buffer.slice(0),
        slice: (start = 0, end = payload.byteLength) => ({
          arrayBuffer: async () => payload.slice(start, end).buffer,
        }),
      },
      {
        owner: alice,
        waveAddress: "wnsp://Ψ(21,4,H)/alice",
        chunkSize,
        onProgress: progress => sliceEvents.push({ ...progress }),
      },
    );
    expect(sealedSlice.chunked).toBe(true);
    expect(sliceEvents).toEqual(expectedEvents);

    // 3. sealVaultFileForUpload arrayBuffer fallback path (no slice) forwards onProgress
    const bufferEvents: PrivateVaultChunkedSealProgress[] = [];
    const sealedBuffer = await sealVaultFileForUpload(
      {
        name: "field-recording-noslice.mp4",
        type: "video/mp4",
        size: payload.byteLength,
        arrayBuffer: async () => payload.buffer.slice(0),
      },
      {
        owner: alice,
        waveAddress: "wnsp://Ψ(21,4,H)/alice",
        chunkSize,
        onProgress: progress => bufferEvents.push({ ...progress }),
      },
    );
    expect(sealedBuffer.chunked).toBe(true);
    expect(bufferEvents).toEqual(expectedEvents);

    // 4. Aborting mid-sealing stops emitting further progress and rejects with AbortError
    const abortController = new AbortController();
    const abortedEvents: number[] = [];
    await expect(
      sealVaultFileForUpload(
        {
          name: "abort-demo.mp4",
          type: "video/mp4",
          size: payload.byteLength,
          arrayBuffer: async () => payload.buffer.slice(0),
          slice: (start = 0, end = payload.byteLength) => ({
            arrayBuffer: async () => payload.slice(start, end).buffer,
          }),
        },
        {
          owner: alice,
          waveAddress: "wnsp://Ψ(21,4,H)/alice",
          chunkSize,
          signal: abortController.signal,
          onProgress: progress => {
            abortedEvents.push(progress.chunksEncrypted);
            if (progress.chunksEncrypted === 2) {
              abortController.abort();
            }
          },
        },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(abortedEvents).toEqual([0, 1, 2]);
  }, 15_000);
});
