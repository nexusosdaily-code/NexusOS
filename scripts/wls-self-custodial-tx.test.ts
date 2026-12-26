import { describe, it, expect, afterEach } from "vitest";
import type { AddressInfo } from "node:net";
import {
  generateDeviceIdentity,
  ensureDeviceKemIdentity,
  deriveDeviceAddress,
  signSelfCustodialTx,
  verifySelfCustodialTx,
  encryptDeviceKeyBackup,
  decryptDeviceKeyBackup,
  sealPrivateVaultRecord,
  openPrivateVaultRecord,
  detectAccidentalSecretMaterial,
  computeMempoolRoot,
  sealRelayBlock,
  verifyRelayBlock,
  RELAY_GENESIS_PREV_HASH,
  SELF_CUSTODIAL_KEY_BACKUP_SCHEMA,
  SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA,
  SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT,
  SELF_CUSTODIAL_SCHEME,
  SelfCustodialTxError,
} from "../shared/wls-self-custodial-tx";
import {
  generatePqDeviceIdentity,
  toPqPublicBundle,
  sealPqEnvelope,
  openPqEnvelope,
  createOneshotReturnReceipt,
  verifyPqReturnReceiptOffline,
  verifyPqEnvelopeOuter,
} from "../shared/wls-pq-envelope";
// @ts-ignore — standalone ESM relay module
import { createCommunityRelay } from "../scripts/wls-community-relay/relay.mjs";

const openServers: Array<{ close: () => void }> = [];

afterEach(() => {
  while (openServers.length) {
    try {
      openServers.pop()?.close();
    } catch {
      // ignore
    }
  }
});

async function listenRelay(relay: ReturnType<typeof createCommunityRelay>): Promise<string> {
  await new Promise<void>((resolve) => relay.server.listen(0, "127.0.0.1", () => resolve()));
  openServers.push(relay.server);
  const addr = relay.server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

describe("Self-Custodial Device Signing (ML-DSA-65) & Hybrid Community Relays", () => {
  it("generates deterministic wls1 addresses and verifies signed intents 100% offline", async () => {
    const seed = new Uint8Array(32).fill(7);
    const alice = await generateDeviceIdentity(seed);
    const bob = await generateDeviceIdentity(new Uint8Array(32).fill(9));

    expect(alice.address).toMatch(/^wls1[a-f0-9]{40}$/);
    expect(await deriveDeviceAddress(alice.publicKey)).toBe(alice.address);
    expect(alice.address).not.toBe(bob.address);

    const signed = await signSelfCustodialTx(
      {
        kind: "transfer_intent",
        toAddress: bob.address,
        amountSats: "25000",
        nonce: 0,
        payloadHash: "a".repeat(64),
      },
      alice,
    );

    const verified = await verifySelfCustodialTx(signed);
    expect(verified.ok).toBe(true);
    expect(verified.verifiedOffline).toBe(true);
    expect(verified.fromAddress).toBe(alice.address);
    expect(verified.toAddress).toBe(bob.address);
    expect(verified.amountSats).toBe("25000");
    expect(verified.custody).toBe("device_self_custodial");
  });

  it("rejects tampered amounts, forged sender addresses, extra PII fields, expired TTL, and bad signatures", async () => {
    const alice = await generateDeviceIdentity(new Uint8Array(32).fill(11));
    const bob = await generateDeviceIdentity(new Uint8Array(32).fill(13));
    const signed = await signSelfCustodialTx(
      { kind: "transfer_intent", toAddress: bob.address, amountSats: "5000", nonce: 1 },
      alice,
    );

    // Tampered amount
    await expect(verifySelfCustodialTx({ ...signed, amountSats: "999999" })).rejects.toThrow(SelfCustodialTxError);

    // Forged sender address
    await expect(verifySelfCustodialTx({ ...signed, fromAddress: bob.address })).rejects.toThrow(SelfCustodialTxError);

    // Extra PII field (username / wave address leak attempt)
    await expect(verifySelfCustodialTx({ ...signed, username: "alice_private" })).rejects.toThrow(/unexpected or missing fields/i);

    // Expired timestamp
    const futureMs = Date.parse(signed.expiresAt) + 5000;
    await expect(verifySelfCustodialTx(signed, { nowMs: futureMs })).rejects.toThrow(/expired/i);

    // Corrupted ML-DSA-65 signature (flip last hex char)
    const badSig = signed.signature.slice(0, -1) + (signed.signature.endsWith("0") ? "1" : "0");
    await expect(verifySelfCustodialTx({ ...signed, signature: badSig })).rejects.toThrow(/signature verification failed/i);
  });

  it("encrypts and restores post-quantum Ψ-bound v2 device key backups (ML-DSA-65 + ML-KEM-768)", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(21)),
      new Uint8Array(64).fill(22),
    );
    const coord = { wdm: 108, oam: 17, pol: "V" as const, dir: "-k" as const };
    const backup = await encryptDeviceKeyBackup(alice, "my-strong-local-passphrase", { coordinate: coord });

    expect(backup.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
    expect(backup.envelopeFormat).toBe(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    expect(backup.address).toBe(alice.address);
    expect(backup.signerKeyId).toBe(alice.signerKeyId);
    expect(backup.kemKeyId).toBe(alice.kemKeyId);
    expect(backup.coordinate).toEqual(coord);
    expect(backup.vLane.coord).toEqual({ wdm: 108, oam: 17, pol: "V", dir: "-k" });
    expect(backup.hLane.coord).toEqual({ wdm: 108, oam: 17, pol: "H", dir: "-k" });

    const serialized = JSON.stringify(backup);
    expect(serialized).not.toContain(alice.secretKey);
    expect(serialized).not.toContain(alice.kemSecretKey);
    expect(detectAccidentalSecretMaterial(serialized)).toMatch(/encrypted device key backup/i);

    const restored = await decryptDeviceKeyBackup(backup, "my-strong-local-passphrase", {
      expectedCoordinate: coord,
    });
    expect(restored.address).toBe(alice.address);
    expect(restored.publicKey).toBe(alice.publicKey);
    expect(restored.secretKey).toBe(alice.secretKey);
    expect(restored.kemPublicKey).toBe(alice.kemPublicKey);
    expect(restored.kemSecretKey).toBe(alice.kemSecretKey);
    expect(restored.kemKeyId).toBe(alice.kemKeyId);

    // Wrong passphrase fails immediately
    await expect(decryptDeviceKeyBackup(backup, "wrong-passphrase")).rejects.toThrow(/Wrong passphrase/i);

    // Tampered Ψ coordinates fail immediately (wdm, oam, pol, dir)
    const tamperedWdm = {
      ...backup,
      coordinate: { ...coord, wdm: 109 },
      vLane: { ...backup.vLane, coord: { ...backup.vLane.coord, wdm: 109 } },
      hLane: { ...backup.hLane, coord: { ...backup.hLane.coord, wdm: 109 } },
    };
    await expect(decryptDeviceKeyBackup(tamperedWdm, "my-strong-local-passphrase")).rejects.toThrow(SelfCustodialTxError);

    const tamperedPol = { ...backup, coordinate: { ...coord, pol: "H" as const } };
    await expect(decryptDeviceKeyBackup(tamperedPol, "my-strong-local-passphrase")).rejects.toThrow(SelfCustodialTxError);

    const tamperedDir = {
      ...backup,
      coordinate: { ...coord, dir: "+k" as const },
      vLane: { ...backup.vLane, coord: { ...backup.vLane.coord, dir: "+k" as const } },
      hLane: { ...backup.hLane, coord: { ...backup.hLane.coord, dir: "+k" as const } },
    };
    await expect(decryptDeviceKeyBackup(tamperedDir, "my-strong-local-passphrase")).rejects.toThrow(SelfCustodialTxError);

    // Expected coordinate mismatch fails immediately
    await expect(
      decryptDeviceKeyBackup(backup, "my-strong-local-passphrase", {
        expectedCoordinate: { ...coord, oam: 18 },
      }),
    ).rejects.toThrow(/expected coordinate/i);
  });

  it("restores legacy WLS_DEVICE_KEY_BACKUP/1 backups cleanly without breaking existing users", async () => {
    const legacyAlice = await generateDeviceIdentity(new Uint8Array(32).fill(25));
    const passphrase = "legacy-user-passphrase";
    const salt = new Uint8Array(16).fill(3);
    const iv = new Uint8Array(12).fill(4);
    const iterations = 100_000;
    const baseKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    const aesKey = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    const plaintext = new TextEncoder().encode(
      JSON.stringify({
        publicKey: legacyAlice.publicKey,
        secretKey: legacyAlice.secretKey,
        createdAt: legacyAlice.createdAt,
      }),
    );
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, plaintext);
    const toHexLocal = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

    const legacyV1Backup = {
      schema: SELF_CUSTODIAL_KEY_BACKUP_SCHEMA,
      scheme: SELF_CUSTODIAL_SCHEME,
      kdf: "PBKDF2-SHA256" as const,
      iterations,
      cipher: "AES-256-GCM" as const,
      address: legacyAlice.address,
      signerKeyId: legacyAlice.signerKeyId,
      saltHex: toHexLocal(salt),
      ivHex: toHexLocal(iv),
      ciphertextHex: toHexLocal(new Uint8Array(cipherBuf)),
      createdAt: legacyAlice.createdAt,
    };

    expect(detectAccidentalSecretMaterial(JSON.stringify(legacyV1Backup))).toMatch(/encrypted device key backup/i);

    const restored = await decryptDeviceKeyBackup(legacyV1Backup, passphrase);
    expect(restored.address).toBe(legacyAlice.address);
    expect(restored.publicKey).toBe(legacyAlice.publicKey);
    expect(restored.secretKey).toBe(legacyAlice.secretKey);
    expect(restored.kemPublicKey).toBeUndefined();

    // Wrong passphrase on legacy v1 still fails cleanly
    await expect(decryptDeviceKeyBackup(legacyV1Backup, "wrong-passphrase")).rejects.toThrow(/Wrong passphrase/i);

    // Re-exporting a legacy restored identity upgrades cleanly to PQ v2 with paired ML-KEM-768 keys
    const upgraded = await encryptDeviceKeyBackup(restored, "upgraded-passphrase");
    expect(upgraded.schema).toBe(SELF_CUSTODIAL_KEY_BACKUP_V2_SCHEMA);
    const restoredUpgraded = await decryptDeviceKeyBackup(upgraded, "upgraded-passphrase");
    expect(restoredUpgraded.address).toBe(legacyAlice.address);
    expect(restoredUpgraded.kemPublicKey).toMatch(/^[a-f0-9]{2368}$/);
    expect(restoredUpgraded.kemSecretKey).toMatch(/^[a-f0-9]{4800}$/);
  });

  it("seals and opens client-side WLS_PQ_ENVELOPE/1 private vault records and rejects wrong holders or tampered Ψ coordinates", async () => {
    const alice = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(51)),
      new Uint8Array(64).fill(52),
    );
    const bob = await ensureDeviceKemIdentity(
      await generateDeviceIdentity(new Uint8Array(32).fill(53)),
      new Uint8Array(64).fill(54),
    );
    const coord = { wdm: 77, oam: 12, pol: "H" as const, dir: "+k" as const };
    const secretPayload = { note: "private family trust document key", custody: "device_only" };

    const sealed = await sealPrivateVaultRecord(
      {
        payload: secretPayload,
        coordinate: coord,
        recordType: "private_file_key",
      },
      alice,
    );

    expect(sealed.schema).toBe(SELF_CUSTODIAL_PQ_ENVELOPE_FORMAT);
    expect(sealed.ownerAddress).toBe(alice.address);
    expect(sealed.ownerKemKeyId).toBe(alice.kemKeyId);
    expect(sealed.coordinate).toEqual(coord);
    expect(JSON.stringify(sealed)).not.toContain("private family trust document key");

    const opened = await openPrivateVaultRecord(sealed, alice, { expectedCoordinate: coord });
    expect(opened.ok).toBe(true);
    expect(opened.verifiedOffline).toBe(true);
    expect(opened.recordType).toBe("private_file_key");
    expect(opened.contentType).toBe("application/json");
    expect(JSON.parse(opened.plaintext)).toEqual(secretPayload);

    // Another user cannot open Alice's private vault record
    await expect(openPrivateVaultRecord(sealed, bob)).rejects.toThrow(/different device key/i);

    // Tampered Ψ coordinates fail immediately (wdm, oam, pol, dir)
    await expect(
      openPrivateVaultRecord(
        {
          ...sealed,
          coordinate: { ...coord, wdm: 78 },
          vLane: { ...sealed.vLane, coord: { ...sealed.vLane.coord, wdm: 78 } },
          hLane: { ...sealed.hLane, coord: { ...sealed.hLane.coord, wdm: 78 } },
        },
        alice,
      ),
    ).rejects.toThrow(SelfCustodialTxError);

    await expect(
      openPrivateVaultRecord({ ...sealed, coordinate: { ...coord, pol: "V" as const } }, alice),
    ).rejects.toThrow(SelfCustodialTxError);

    await expect(
      openPrivateVaultRecord(
        {
          ...sealed,
          coordinate: { ...coord, dir: "-k" as const },
          vLane: { ...sealed.vLane, coord: { ...sealed.vLane.coord, dir: "-k" as const } },
          hLane: { ...sealed.hLane, coord: { ...sealed.hLane.coord, dir: "-k" as const } },
        },
        alice,
      ),
    ).rejects.toThrow(SelfCustodialTxError);

    // Expected coordinate mismatch fails immediately
    await expect(
      openPrivateVaultRecord(sealed, alice, { expectedCoordinate: { ...coord, oam: 13 } }),
    ).rejects.toThrow(/expected coordinate/i);
  });

  it("refuses to seal private vault records with an unpaired legacy identity and preserves upgraded keys across storage reload", async () => {
    const legacyUnpaired = await generateDeviceIdentity(new Uint8Array(32).fill(61));
    expect(legacyUnpaired.kemPublicKey).toBeUndefined();
    expect(legacyUnpaired.kemSecretKey).toBeUndefined();

    // Must fail fast instead of silently generating a disposable KEM key that would make the record unrecoverable
    await expect(
      sealPrivateVaultRecord(
        { payload: "must-not-be-unrecoverable" },
        legacyUnpaired as unknown as Parameters<typeof sealPrivateVaultRecord>[1],
      ),
    ).rejects.toThrow(/paired ML-DSA-65 \+ ML-KEM-768 device identity/i);

    // Simulate legacy browser storage migration across reload:
    // 1. Legacy signing-only identity is stored in browser storage
    const storage = new Map<string, string>();
    const STORAGE_KEY = "nexusos_device_identity_v1";
    storage.set(STORAGE_KEY, JSON.stringify(legacyUnpaired));

    // 2. Upgrade & persist back to storage before sealing
    const loadedLegacy = JSON.parse(storage.get(STORAGE_KEY)!) as typeof legacyUnpaired;
    const upgraded = await ensureDeviceKemIdentity(loadedLegacy, new Uint8Array(64).fill(62));
    storage.set(STORAGE_KEY, JSON.stringify(upgraded));

    const coord = { wdm: 91, oam: 23, pol: "H" as const, dir: "+k" as const };
    const sealed = await sealPrivateVaultRecord(
      { payload: { secret: "survives-browser-reload" }, coordinate: coord },
      upgraded,
    );

    // 3. Reload from storage in a fresh session and confirm decryption still succeeds
    const reloaded = JSON.parse(storage.get(STORAGE_KEY)!) as typeof upgraded;
    expect(reloaded.address).toBe(legacyUnpaired.address);
    expect(reloaded.kemKeyId).toBe(upgraded.kemKeyId);
    const opened = await openPrivateVaultRecord(sealed, reloaded, { expectedCoordinate: coord });
    expect(JSON.parse(opened.plaintext)).toEqual({ secret: "survives-browser-reload" });
  });

  it("admits valid device-signed tx on Relay A, rejects tampered tx, and syncs + independently re-verifies on Relay B", async () => {
    const alice = await generateDeviceIdentity(new Uint8Array(32).fill(31));
    const bob = await generateDeviceIdentity(new Uint8Array(32).fill(37));

    const tx = await signSelfCustodialTx(
      { kind: "proof_anchor", toAddress: bob.address, amountSats: "0", nonce: 0, payloadHash: "f".repeat(64) },
      alice,
    );

    const relayA = createCommunityRelay({ label: "Relay A", allowLocalPeers: true });
    const urlA = await listenRelay(relayA);

    const relayB = createCommunityRelay({ label: "Relay B", peers: [urlA], allowLocalPeers: true });
    const urlB = await listenRelay(relayB);

    // 1. Tampered tx is rejected by Relay A with HTTP 400
    const badRes = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...tx, nonce: 99 }),
    });
    expect(badRes.status).toBe(400);

    // 2. Valid device-signed tx is admitted by Relay A with HTTP 201
    const okRes = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tx),
    });
    expect(okRes.status).toBe(201);
    const okBody = await okRes.json();
    expect(okBody.txId).toBe(tx.txId);
    expect(okBody.mempoolRoot).toBe(await computeMempoolRoot([tx.txId]));

    // 3. Relay B delta-syncs from Relay A via /mempool/ids and independently verifies ML-DSA-65 signature
    const syncRes = await fetch(`${urlB}/mempool/sync`, { method: "POST" });
    expect(syncRes.status).toBe(200);
    const syncBody = await syncRes.json();
    expect(syncBody.imported).toBe(1);
    expect(syncBody.rejected).toBe(0);
    expect(syncBody.skippedUnchanged).toBe(0);
    expect(syncBody.mempoolRoot).toBe(okBody.mempoolRoot);

    // 4. Second delta-sync immediately short-circuits because mempoolRoot already matches
    const syncRes2 = await fetch(`${urlB}/mempool/sync`, { method: "POST" });
    const syncBody2 = await syncRes2.json();
    expect(syncBody2.skippedUnchanged).toBe(1);
    expect(syncBody2.imported).toBe(0);

    // 5. Phone can query Relay B directly for txId without touching wnsp.io
    const lookupRes = await fetch(`${urlB}/mempool/tx/${tx.txId}`);
    expect(lookupRes.status).toBe(200);
    const lookupBody = await lookupRes.json();
    expect(lookupBody.transaction.fromAddress).toBe(alice.address);
    expect(lookupBody.transaction.txId).toBe(tx.txId);
  });

  it("pushes newly admitted transactions immediately to peers and heals via background auto-sync", async () => {
    const alice = await generateDeviceIdentity(new Uint8Array(32).fill(41));
    const bob = await generateDeviceIdentity(new Uint8Array(32).fill(43));

    const tx = await signSelfCustodialTx(
      { kind: "transfer_intent", toAddress: bob.address, amountSats: "750", nonce: 2 },
      alice,
    );

    // Relay B is listening first so Relay A can push to it immediately on admit
    const relayB = createCommunityRelay({ label: "Relay B (Push Target)", allowLocalPeers: true });
    const urlB = await listenRelay(relayB);

    const relayA = createCommunityRelay({ label: "Relay A (Push Source)", peers: [urlB], allowLocalPeers: true });
    const urlA = await listenRelay(relayA);

    // Submit ONLY to Relay A — Relay B should receive it automatically via push-on-admit
    const resA = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tx),
    });
    expect(resA.status).toBe(201);
    const bodyA = await resA.json();

    // Poll briefly for async push delivery to Relay B
    let foundOnB = false;
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${urlB}/mempool/tx/${tx.txId}`);
      if (r.status === 200) {
        foundOnB = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(foundOnB).toBe(true);
    expect(relayB.idsSnapshot().mempoolRoot).toBe(bodyA.mempoolRoot);

    // Now start Relay C with background auto-sync pointing at Relay B (initially empty)
    const relayC = createCommunityRelay({
      label: "Relay C (Auto-Sync)",
      peers: [urlB],
      allowLocalPeers: true,
      syncIntervalMs: 250,
    });
    const urlC = await listenRelay(relayC);

    let syncedOnC = false;
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${urlC}/mempool/ids`);
      const b = await r.json();
      if (b.mempoolRoot === bodyA.mempoolRoot && b.count === 1) {
        syncedOnC = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(syncedOnC).toBe(true);
  });

  it("Piece 2: seals deterministic WLS_RELAY_BLOCK/1 blocks and rejects tampered blocks offline", async () => {
    const phone = await generateDeviceIdentity();
    const recipient = await generateDeviceIdentity();
    const sealer = await generateDeviceIdentity();

    const tx0 = await signSelfCustodialTx(
      { kind: "transfer_intent", toAddress: recipient.address, amountSats: "2500", nonce: 0, payloadHash: null },
      phone,
    );
    const tx1 = await signSelfCustodialTx(
      { kind: "proof_anchor", toAddress: recipient.address, amountSats: "0", nonce: 1, payloadHash: "a".repeat(64) },
      phone,
    );

    const block0 = await sealRelayBlock(
      { height: 0, previousBlockHash: RELAY_GENESIS_PREV_HASH, transactions: [tx1, tx0] },
      sealer,
    );
    const verified = await verifyRelayBlock(block0, { expectedPreviousBlockHash: RELAY_GENESIS_PREV_HASH });
    expect(verified.ok).toBe(true);
    expect(verified.height).toBe(0);
    expect(verified.txCount).toBe(2);
    expect(verified.sealerAddress).toBe(sealer.address);
    expect(verified.verifiedOffline).toBe(true);

    // Tampering with an included transaction amount must fail offline verification
    const tamperedTxBlock = {
      ...block0,
      transactions: block0.transactions.map((t, i) => (i === 0 ? { ...t, amountSats: "999999" } : t)),
    };
    await expect(verifyRelayBlock(tamperedTxBlock)).rejects.toThrow();

    // Wrong parent block hash must fail continuity check
    await expect(
      verifyRelayBlock(block0, { expectedPreviousBlockHash: "f".repeat(64) }),
    ).rejects.toThrow(/previousBlockHash/i);
  });

  it("Piece 3: live 2-node relay field test — phone sign → Relay A → gossip to Relay B → seal block → gossip block → offline verify", async () => {
    const phone = await generateDeviceIdentity();
    const recipient = await generateDeviceIdentity();
    const tx = await signSelfCustodialTx(
      { kind: "transfer_intent", toAddress: recipient.address, amountSats: "7777", nonce: 0, payloadHash: null },
      phone,
    );

    // Start Relay B first, then Relay A pointing to Relay B
    const relayB = createCommunityRelay({ label: "Live Field Node B", allowLocalPeers: true });
    const urlB = await listenRelay(relayB);

    const relayA = createCommunityRelay({ label: "Live Field Node A", peers: [urlB], allowLocalPeers: true });
    const urlA = await listenRelay(relayA);

    // 1. Phone submits signed intent directly to Relay A
    const postRes = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tx),
    });
    expect(postRes.status).toBe(201);
    const postBody = await postRes.json();

    // 2. Confirm automatic gossip delivered intent to Relay B with matching mempoolRoot
    let syncedOnB = false;
    for (let i = 0; i < 20; i++) {
      const hRes = await fetch(`${urlB}/health`);
      const h = await hRes.json();
      if (h.mempoolCount === 1 && h.mempoolRoot === postBody.mempoolRoot) {
        syncedOnB = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(syncedOnB).toBe(true);

    // 3. Seal block #0 on Relay A via POST /blocks/seal
    const sealRes = await fetch(`${urlA}/blocks/seal`, { method: "POST" });
    expect(sealRes.status).toBe(201);
    const sealBody = await sealRes.json();
    expect(sealBody.sealed).toBe(true);
    expect(sealBody.block.height).toBe(0);
    expect(sealBody.gossipPushed).toBe(1);

    // 4. Confirm Relay B received & verified the gossiped block with matching latestBlockHash
    const latestBRes = await fetch(`${urlB}/blocks/latest`);
    expect(latestBRes.status).toBe(200);
    const latestB = await latestBRes.json();
    expect(latestB.height).toBe(1);
    expect(latestB.latestBlockHash).toBe(sealBody.block.blockHash);

    // 5. Verify the sealed block retrieved from Relay B 100% offline using shared verifyRelayBlock()
    const offlineVerified = await verifyRelayBlock(latestB.block, {
      expectedPreviousBlockHash: RELAY_GENESIS_PREV_HASH,
    });
    expect(offlineVerified.ok).toBe(true);
    expect(offlineVerified.blockHash).toBe(sealBody.block.blockHash);
    expect(offlineVerified.txIds).toEqual([tx.txId]);
    expect(offlineVerified.verifiedOffline).toBe(true);
  });

  it("Task 1695: paired ML-DSA-65 + ML-KEM-768 backup/restore, encrypted wallet intent relay passthrough, block sealing, local decrypt & signed -k receipt", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(71) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(73) });
    const charlie = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(79) });

    // 1. Encrypted backup preserves BOTH ML-DSA-65 and ML-KEM-768 secret keys without leaking either in plaintext
    const backup = await encryptDeviceKeyBackup(bob, "bob-paired-pq-passphrase");
    const backupText = JSON.stringify(backup);
    expect(backup.kemKeyId).toBe(bob.kemKeyId);
    expect(backupText).not.toContain(bob.secretKey);
    expect(backupText).not.toContain(bob.kemSecretKey);

    const restoredBob = await decryptDeviceKeyBackup(backup, "bob-paired-pq-passphrase");
    expect(restoredBob.address).toBe(bob.address);
    expect(restoredBob.kemPublicKey).toBe(bob.kemPublicKey);
    expect(restoredBob.kemSecretKey).toBe(bob.kemSecretKey);
    expect(restoredBob.kemKeyId).toBe(bob.kemKeyId);

    // 2. Alice seals a private invoice (H/V + +k) for Bob and attaches it to a WLS_SELF_CUSTODIAL_TX/1 intent
    const secretInvoice = JSON.stringify({
      type: "wls_wallet_invoice",
      invoiceRef: "INV-2026-991",
      amountSats: "12500",
      note: "Private settlement memo — relays must never read this",
    });
    const pqEnvelope = await sealPqEnvelope(
      {
        plaintext: secretInvoice,
        recipient: toPqPublicBundle(bob),
        coordinate: { wdm: 96, oam: 14, pol: "H", dir: "+k" },
        contentType: "application/json",
        memoTag: "wallet-invoice",
      },
      alice,
    );

    const txWithPq = await signSelfCustodialTx(
      {
        kind: "transfer_intent",
        toAddress: bob.address,
        amountSats: "12500",
        nonce: 0,
        pqEnvelope,
      },
      alice,
    );

    // Opaque envelope must never leak invoice plaintext or PII
    const serializedTx = JSON.stringify(txWithPq);
    expect(serializedTx).not.toContain("INV-2026-991");
    expect(serializedTx).not.toContain("relays must never read this");
    expect(txWithPq.payloadHash).toBe(pqEnvelope.envelopeId);

    // Offline outer verification succeeds without secret keys
    const verifiedTx = await verifySelfCustodialTx(txWithPq);
    expect(verifiedTx.ok).toBe(true);
    expect(verifiedTx.pqEnvelope?.envelopeId).toBe(pqEnvelope.envelopeId);
    expect(verifiedTx.pqEnvelope?.coordinate).toEqual({ wdm: 96, oam: 14, pol: "H", dir: "+k" });

    // Rejects mismatched recipient or direction tampering on attached pqEnvelope
    const wrongDirEnv = await sealPqEnvelope(
      {
        plaintext: "wrong-dir",
        recipient: toPqPublicBundle(bob),
        coordinate: { wdm: 96, oam: 14, pol: "H", dir: "-k" },
      },
      alice,
    );
    await expect(
      signSelfCustodialTx(
        { kind: "transfer_intent", toAddress: bob.address, amountSats: "100", nonce: 1, pqEnvelope: wrongDirEnv },
        alice,
      ),
    ).rejects.toThrow(/\+k/);

    // 3. Community relays A & B outer-verify, pass through opaquely, gossip, and seal into WLS_RELAY_BLOCK/1
    const relayB = createCommunityRelay({ label: "PQ Relay B", allowLocalPeers: true });
    const urlB = await listenRelay(relayB);
    const relayA = createCommunityRelay({ label: "PQ Relay A", peers: [urlB], allowLocalPeers: true });
    const urlA = await listenRelay(relayA);

    // Tampered pqEnvelope ciphertext must be rejected by Relay A with HTTP 400
    const tamperedPqTx = {
      ...txWithPq,
      pqEnvelope: {
        ...pqEnvelope,
        hLane: {
          ...pqEnvelope.hLane,
          ciphertextHex:
            (pqEnvelope.hLane.ciphertextHex.startsWith("a") ? "b" : "a") + pqEnvelope.hLane.ciphertextHex.slice(1),
        },
      },
    };
    const badRes = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tamperedPqTx),
    });
    expect(badRes.status).toBe(400);

    // Valid encrypted intent is admitted by Relay A, gossiped to Relay B, and sealed in block #0
    const okRes = await fetch(`${urlA}/mempool/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(txWithPq),
    });
    expect(okRes.status).toBe(201);

    let syncedOnB = false;
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${urlB}/mempool/tx/${txWithPq.txId}`);
      if (r.status === 200) {
        syncedOnB = true;
        break;
      }
      await new Promise((res) => setTimeout(res, 25));
    }
    expect(syncedOnB).toBe(true);

    const sealRes = await fetch(`${urlA}/blocks/seal`, { method: "POST" });
    expect(sealRes.status).toBe(201);
    const latestB = await (await fetch(`${urlB}/blocks/latest`)).json();

    // 4. Offline verifier verifies the sealed block & opaque PQ attachment count
    const verifiedBlock = await verifyRelayBlock(latestB.block, {
      expectedPreviousBlockHash: RELAY_GENESIS_PREV_HASH,
    });
    expect(verifiedBlock.ok).toBe(true);
    expect(verifiedBlock.pqEnvelopeCount).toBe(1);

    const relayedPqEnvelope = latestB.block.transactions[0].pqEnvelope;
    const outerCheck = await verifyPqEnvelopeOuter(relayedPqEnvelope);
    expect(outerCheck.ok).toBe(true);
    expect(outerCheck.envelopeId).toBe(pqEnvelope.envelopeId);

    // 5. Recipient Bob decrypts locally from the relayed block using his restored key & generates signed -k receipt
    const bobFromBackup = {
      ...bob,
      publicKey: restoredBob.publicKey,
      secretKey: restoredBob.secretKey,
      kemPublicKey: restoredBob.kemPublicKey!,
      kemSecretKey: restoredBob.kemSecretKey!,
    };
    const opened = await openPqEnvelope(relayedPqEnvelope, bobFromBackup);
    expect(opened.ok).toBe(true);
    expect(opened.plaintext).toBe(secretInvoice);
    expect(opened.metadata.memoTag).toBe("wallet-invoice");

    // Charlie (wrong recipient) cannot decrypt
    await expect(openPqEnvelope(relayedPqEnvelope, charlie)).rejects.toThrow(/different recipient/i);

    // Bob generates a signed -k return receipt locally, verifiable 100% offline
    const returnReceipt = await createOneshotReturnReceipt(bobFromBackup, opened, {
      senderBundle: toPqPublicBundle(alice),
    });
    expect(returnReceipt.coordinate).toEqual({ wdm: 96, oam: 14, pol: "V", dir: "-k" });

    const verifiedReceipt = await verifyPqReturnReceiptOffline(returnReceipt);
    expect(verifiedReceipt.ok).toBe(true);
    expect(verifiedReceipt.verifiedOffline).toBe(true);
    expect(verifiedReceipt.ackedEnvelopeId).toBe(pqEnvelope.envelopeId);
    expect(verifiedReceipt.fromAddress).toBe(bob.address);
    expect(verifiedReceipt.toAddress).toBe(alice.address);
  });

  it("bounds relay block sealing by serialized bytes so multi-tx large PQ blocks and their successors propagate and verify cleanly", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(83) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(89) });
    const bobBundle = toPqPublicBundle(bob);

    // Create 3 valid large (~80 KiB serialized) PQ-bearing transactions
    const largeTxs = [];
    for (let i = 0; i < 3; i++) {
      const largeMemo = JSON.stringify({
        type: "wls_wallet_invoice",
        seq: i,
        padding: "P".repeat(26 * 1024), // ~52 KiB hex ciphertext + ~26 KiB ML-DSA/KEM overhead ≈ ~78 KiB each
      });
      const env = await sealPqEnvelope(
        {
          plaintext: largeMemo,
          recipient: bobBundle,
          coordinate: { wdm: 40 + i, oam: 5 + i, pol: "H", dir: "+k" },
          memoTag: `large-pq-${i}`,
        },
        alice,
      );
      const tx = await signSelfCustodialTx(
        {
          kind: "transfer_intent",
          toAddress: bob.address,
          amountSats: String(1000 + i),
          nonce: i,
          pqEnvelope: env,
        },
        alice,
      );
      largeTxs.push(tx);
    }

    // Configure both relays with a tight 200 KiB block byte budget:
    // 2 txs (~156 KiB + ~16 KiB header overhead) fit in block #0, while 3 txs (~234 KiB) must split into block #1.
    const blockBudget = 200 * 1024;
    const relayB = createCommunityRelay({ label: "Budget Relay B", allowLocalPeers: true, maxBlockBytes: blockBudget });
    const urlB = await listenRelay(relayB);
    const relayA = createCommunityRelay({
      label: "Budget Relay A",
      peers: [urlB],
      allowLocalPeers: true,
      maxBlockBytes: blockBudget,
    });
    const urlA = await listenRelay(relayA);

    for (const tx of largeTxs) {
      const res = await fetch(`${urlA}/mempool/tx`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tx),
      });
      expect(res.status).toBe(201);
    }

    // Seal block #0 — must respect byte budget and gossip cleanly to Relay B
    const seal0Res = await fetch(`${urlA}/blocks/seal`, { method: "POST" });
    expect(seal0Res.status).toBe(201);
    const seal0 = await seal0Res.json();
    expect(seal0.sealed).toBe(true);
    expect(seal0.block.height).toBe(0);
    expect(seal0.block.txCount).toBe(2);
    expect(seal0.gossipPushed).toBe(1);
    expect(new TextEncoder().encode(JSON.stringify(seal0.block)).length).toBeLessThanOrEqual(blockBudget);

    // Seal successor block #1 for the remaining large PQ transaction — must also gossip cleanly to Relay B
    const seal1Res = await fetch(`${urlA}/blocks/seal`, { method: "POST" });
    expect(seal1Res.status).toBe(201);
    const seal1 = await seal1Res.json();
    expect(seal1.sealed).toBe(true);
    expect(seal1.block.height).toBe(1);
    expect(seal1.block.txCount).toBe(1);
    expect(seal1.block.previousBlockHash).toBe(seal0.block.blockHash);
    expect(seal1.gossipPushed).toBe(1);
    expect(new TextEncoder().encode(JSON.stringify(seal1.block)).length).toBeLessThanOrEqual(blockBudget);

    // Confirm Relay B accepted BOTH blocks in order with identical chain tip
    const blocksB = await (await fetch(`${urlB}/blocks`)).json();
    expect(blocksB.count).toBe(2);
    expect(blocksB.latestBlockHash).toBe(seal1.block.blockHash);

    // Verify both sealed blocks offline with strict parent-hash continuity
    const v0 = await verifyRelayBlock(blocksB.blocks[0], { expectedPreviousBlockHash: RELAY_GENESIS_PREV_HASH });
    expect(v0.ok).toBe(true);
    expect(v0.pqEnvelopeCount).toBe(2);

    const v1 = await verifyRelayBlock(blocksB.blocks[1], { expectedPreviousBlockHash: v0.blockHash });
    expect(v1.ok).toBe(true);
    expect(v1.pqEnvelopeCount).toBe(1);
  });
});
