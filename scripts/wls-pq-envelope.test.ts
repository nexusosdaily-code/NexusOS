import { describe, it, expect, vi, afterEach } from "vitest";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import {
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_RECEIPT_SCHEMA,
  WLS_PQ_BUNDLE_SCHEMA,
  WLS_PQ_PREKEY_SCHEMA,
  WLS_PQ_KEM_SCHEME,
  WLS_PQ_SIGN_SCHEME,
  WLS_PQ_AEAD_SCHEME,
  WLS_PQ_HKDF_SEND_CHAIN_INFO,
  WLS_PQ_HKDF_MSG_KEY_INFO,
  WlsPqEnvelopeError,
  hkdfSha256,
  formatWlsCoordinate,
  validateWlsCoordinate,
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  verifyPqSignedPrekey,
  attachKemToDeviceIdentity,
  toPqPublicBundle,
  verifyPqPublicBundle,
  sealPqEnvelope,
  openPqEnvelope,
  verifyPqEnvelopeOuter,
  decryptPqEnvelopeLanes,
  createPqRatchetInitiator,
  sealForwardPacket,
  acceptPqRatchetSession,
  openForwardPacket,
  createReturnReceipt,
  verifyPqReturnReceiptOffline,
  applyReturnReceipt,
  type SignedPqEnvelope,
} from "../shared/wls-pq-envelope";
import {
  generateDeviceIdentity,
  detectAccidentalSecretMaterial,
} from "../shared/wls-self-custodial-tx";

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WLS_PQ_ENVELOPE/1 — Dynamic Post-Quantum Envelope Core", () => {
  it("generates deterministic paired ML-DSA-65 + ML-KEM-768 device identities and verifies public bundles offline", async () => {
    const seedA = new Uint8Array(32).fill(5);
    const alice1 = await generatePqDeviceIdentity({
      signingSeed: seedA,
      createdAt: "2026-12-05T00:00:00.000Z",
    });
    const alice2 = await generatePqDeviceIdentity({
      signingSeed: seedA,
      createdAt: "2026-12-05T00:00:00.000Z",
    });

    expect(alice1.schema).toBe(WLS_PQ_BUNDLE_SCHEMA);
    expect(alice1.signingScheme).toBe(WLS_PQ_SIGN_SCHEME);
    expect(alice1.kemScheme).toBe(WLS_PQ_KEM_SCHEME);
    expect(alice1.address).toMatch(/^wls1[a-f0-9]{40}$/);
    expect(alice1.address).toBe(alice2.address);
    expect(alice1.kemPublicKey).toBe(alice2.kemPublicKey);
    expect(alice1.kemKeyId).toBe(alice2.kemKeyId);

    const pub = toPqPublicBundle(alice1);
    expect("secretKey" in pub).toBe(false);
    expect("kemSecretKey" in pub).toBe(false);

    const verified = await verifyPqPublicBundle(pub);
    expect(verified).toEqual({
      ok: true,
      address: alice1.address,
      signerKeyId: alice1.signerKeyId,
      kemKeyId: alice1.kemKeyId,
    });

    // Tampered kemKeyId or extra field must fail
    await expect(verifyPqPublicBundle({ ...pub, kemKeyId: "0".repeat(64) })).rejects.toThrow(WlsPqEnvelopeError);
    await expect(verifyPqPublicBundle({ ...pub, username: "alice" })).rejects.toThrow(WlsPqEnvelopeError);

    // Upgrading an existing DeviceIdentity preserves its wls1... address
    const legacy = await generateDeviceIdentity(new Uint8Array(32).fill(8));
    const upgraded = await attachKemToDeviceIdentity(legacy, new Uint8Array(64).fill(9));
    expect(upgraded.address).toBe(legacy.address);
    expect(upgraded.publicKey).toBe(legacy.publicKey);
    expect((await verifyPqPublicBundle(toPqPublicBundle(upgraded))).ok).toBe(true);

    // Deterministic HKDF-SHA256 with domain separation
    const ikm = new Uint8Array(32).fill(42);
    const salt = new Uint8Array(16).fill(7);
    const k1 = await hkdfSha256(ikm, salt, "NEXUS-DOMAIN-A", 32);
    const k2 = await hkdfSha256(ikm, salt, "NEXUS-DOMAIN-A", 32);
    const k3 = await hkdfSha256(ikm, salt, "NEXUS-DOMAIN-B", 32);
    expect(Buffer.from(k1).equals(Buffer.from(k2))).toBe(true);
    expect(Buffer.from(k1).equals(Buffer.from(k3))).toBe(false);

    // Accidental secret detector catches kemSecretKey too
    expect(detectAccidentalSecretMaterial(JSON.stringify({ kemSecretKey: alice1.kemSecretKey }))).toMatch(/private key/i);
  });

  it("seals and opens a WLS_PQ_ENVELOPE/1 offline with zero network calls and rejects wrong recipients", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("Network call attempted during offline PQ envelope operation");
    });

    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(11) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(12) });
    const charlie = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(13) });

    const secretPayload = JSON.stringify({
      type: "wls_private_transfer_note",
      amountSats: "42000",
      note: "Offline field settlement from Auckland node",
    });

    const envelope = await sealPqEnvelope(
      {
        plaintext: secretPayload,
        recipient: toPqPublicBundle(bob),
        coordinate: { wdm: 128, oam: 17, pol: "H", dir: "+k" },
        contentType: "application/json",
        memoTag: "field-test-1",
      },
      alice,
    );

    expect(envelope.schema).toBe(WLS_PQ_ENVELOPE_SCHEMA);
    expect(envelope.aeadScheme).toBe(WLS_PQ_AEAD_SCHEME);
    expect(envelope.vLane.coord).toEqual({ wdm: 128, oam: 17, pol: "V", dir: "+k" });
    expect(envelope.hLane.coord).toEqual({ wdm: 128, oam: 17, pol: "H", dir: "+k" });
    expect(formatWlsCoordinate(envelope.coordinate)).toBe("Ψ(128,17,H,+k)");

    // Ciphertext must never leak plaintext
    const serialized = JSON.stringify(envelope);
    // Check plaintext fragments containing characters that hex/base64 encodings
    // cannot produce; a bare digit string like "42000" can appear in random
    // ciphertext hex by chance (about 1 run in 100) and made this test flaky.
    expect(serialized).not.toContain("Auckland");
    expect(serialized).not.toContain('"amountSats":"42000"');
    expect(serialized).not.toContain("wls_private_transfer_note");

    // Relay/verifier can verify outer signature offline without secret keys
    const outer = await verifyPqEnvelopeOuter(envelope);
    expect(outer.ok).toBe(true);
    expect(outer.verifiedOffline).toBe(true);
    expect(outer.fromAddress).toBe(alice.address);
    expect(outer.toAddress).toBe(bob.address);

    // Bob opens offline
    const opened = await openPqEnvelope(envelope, bob);
    expect(opened.ok).toBe(true);
    expect(opened.verifiedOffline).toBe(true);
    expect(opened.plaintext).toBe(secretPayload);
    expect(opened.metadata.memoTag).toBe("field-test-1");
    expect(opened.coordinate).toEqual({ wdm: 128, oam: 17, pol: "H", dir: "+k" });

    // Charlie (wrong recipient) is rejected
    await expect(openPqEnvelope(envelope, charlie)).rejects.toThrow(/different recipient/i);

    // Even if Charlie bypasses address checks and decapsulates with his own KEM secret key,
    // ML-KEM-768 implicit rejection yields a random shared secret and AES-256-GCM fails
    const wrongSharedSecret = ml_kem768.decapsulate(
      hexToBytes(envelope.kemCiphertextHex!),
      hexToBytes(charlie.kemSecretKey),
    );
    await expect(decryptPqEnvelopeLanes(envelope, wrongSharedSecret)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("binds (wdm, oam, pol, dir) into AES-256-GCM AAD so altering any coordinate fails decryption directly", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(21) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(22) });

    const envelope = await sealPqEnvelope(
      {
        plaintext: "coordinate-bound secret message",
        recipient: toPqPublicBundle(bob),
        coordinate: { wdm: 64, oam: 12, pol: "H", dir: "+k" },
      },
      alice,
    );

    // Obtain the genuine ML-KEM-768 shared secret to test AES-256-GCM AAD directly
    // (proving that even without the outer ML-DSA-65 signature check, AES-GCM rejects coordinate tampering)
    const realSharedSecret = ml_kem768.decapsulate(
      hexToBytes(envelope.kemCiphertextHex!),
      hexToBytes(bob.kemSecretKey),
    );

    // Sanity check: unmodified envelope decrypts
    const ok = await decryptPqEnvelopeLanes(envelope, realSharedSecret);
    expect(ok.plaintext).toBe("coordinate-bound secret message");

    // 1. Alter WDM channel (64 -> 65)
    const tamperedWdm: SignedPqEnvelope = {
      ...envelope,
      coordinate: { ...envelope.coordinate, wdm: 65 },
      vLane: { ...envelope.vLane, coord: { ...envelope.vLane.coord, wdm: 65 } },
      hLane: { ...envelope.hLane, coord: { ...envelope.hLane.coord, wdm: 65 } },
    };
    await expect(decryptPqEnvelopeLanes(tamperedWdm, realSharedSecret)).rejects.toThrow(/AES-256-GCM authentication failed/i);
    await expect(openPqEnvelope(tamperedWdm, bob)).rejects.toThrow(WlsPqEnvelopeError);

    // 2. Alter OAM mode (12 -> 13)
    const tamperedOam: SignedPqEnvelope = {
      ...envelope,
      coordinate: { ...envelope.coordinate, oam: 13 },
      vLane: { ...envelope.vLane, coord: { ...envelope.vLane.coord, oam: 13 } },
      hLane: { ...envelope.hLane, coord: { ...envelope.hLane.coord, oam: 13 } },
    };
    await expect(decryptPqEnvelopeLanes(tamperedOam, realSharedSecret)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // 3. Alter Polarisation (H -> V on envelope coordinate)
    const tamperedPol: SignedPqEnvelope = {
      ...envelope,
      coordinate: { ...envelope.coordinate, pol: "V" },
    };
    await expect(decryptPqEnvelopeLanes(tamperedPol, realSharedSecret)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // 4. Alter Propagation direction (+k -> -k)
    const tamperedDir: SignedPqEnvelope = {
      ...envelope,
      coordinate: { ...envelope.coordinate, dir: "-k" },
      vLane: { ...envelope.vLane, coord: { ...envelope.vLane.coord, dir: "-k" } },
      hLane: { ...envelope.hLane, coord: { ...envelope.hLane.coord, dir: "-k" } },
    };
    await expect(decryptPqEnvelopeLanes(tamperedDir, realSharedSecret)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // 5. Polarisation lane-swap attack (swap H and V ciphertexts/IVs)
    const swappedLanes: SignedPqEnvelope = {
      ...envelope,
      vLane: { ...envelope.vLane, ivHex: envelope.hLane.ivHex, ciphertextHex: envelope.hLane.ciphertextHex },
      hLane: { ...envelope.hLane, ivHex: envelope.vLane.ivHex, ciphertextHex: envelope.vLane.ciphertextHex },
    };
    await expect(decryptPqEnvelopeLanes(swappedLanes, realSharedSecret)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // 6. Invalid coordinate bounds rejected
    expect(() => validateWlsCoordinate({ wdm: 256, oam: 0, pol: "H", dir: "+k" })).toThrow(WlsPqEnvelopeError);
    expect(() => validateWlsCoordinate({ wdm: 0, oam: 50, pol: "H", dir: "+k" })).toThrow(WlsPqEnvelopeError);
    expect(() => validateWlsCoordinate({ wdm: 0, oam: 0, pol: "X", dir: "+k" })).toThrow(WlsPqEnvelopeError);
    expect(() => validateWlsCoordinate({ wdm: 0, oam: 0, pol: "H", dir: "−k" })).toThrow(WlsPqEnvelopeError);
  });

  it("advances +k forward ratchet with key erasure (forward secrecy) and rotates epochs on -k signed receipts", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("Network call attempted during offline ratchet session");
    });

    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(31) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(32) });
    const bobPrekey = await generatePqSessionPrekey(bob);
    expect(bobPrekey.publicPrekey.schema).toBe(WLS_PQ_PREKEY_SCHEMA);
    const verifiedPrekey = await verifyPqSignedPrekey(bobPrekey.publicPrekey, toPqPublicBundle(bob));
    expect(verifiedPrekey.ok).toBe(true);

    // Alice initiates a +k ratchet session to Bob using Bob's signed single-use prekey
    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), bobPrekey.publicPrekey, {
      baseWdm: 77,
      baseOam: 19,
    });
    expect(aliceSession.epoch).toBe(0);
    expect(aliceSession.sendCounter).toBe(0);

    // Alice sends 3 outbound +k packets
    const pkt0 = await sealForwardPacket(aliceSession, "packet-0: hello bob");
    const pkt1 = await sealForwardPacket(aliceSession, "packet-1: ratchet step 1");
    const pkt2 = await sealForwardPacket(aliceSession, "packet-2: ratchet step 2", { wdm: 78, oam: 20 });

    expect(pkt0.epoch).toBe(0);
    expect(pkt0.counter).toBe(0);
    expect(pkt0.kemCiphertextHex).not.toBeNull();
    expect(pkt0.senderEphemeralKemPublicKey).not.toBeNull();
    expect(pkt0.coordinate.dir).toBe("+k");

    expect(pkt1.counter).toBe(1);
    expect(pkt1.kemCiphertextHex).toBeNull(); // subsequent packets use ratcheted chain key
    expect(pkt1.senderEphemeralKemPublicKey).toBeNull();
    expect(pkt2.counter).toBe(2);
    expect(pkt2.coordinate).toEqual({ wdm: 78, oam: 20, pol: "H", dir: "+k" });
    expect(aliceSession.sendCounter).toBe(3);
    expect(aliceSession.erasedKeyCount).toBeGreaterThanOrEqual(7);

    // Forward secrecy check: Alice's current sendChainKey CANNOT decrypt earlier packet 0 or 1
    await expect(decryptPqEnvelopeLanes(pkt0, aliceSession.sendChainKey!)).rejects.toThrow(/AES-256-GCM authentication failed/i);
    await expect(decryptPqEnvelopeLanes(pkt1, aliceSession.sendChainKey!)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // Bob bootstraps his responder session from pkt0 using his single-use prekey (erased on consume)
    const { session: bobSession, opened: opened0 } = await acceptPqRatchetSession(
      bob,
      bobPrekey,
      toPqPublicBundle(alice),
      pkt0,
    );
    expect(opened0.plaintext).toBe("packet-0: hello bob");
    expect(bobSession.epoch).toBe(0);
    expect(bobSession.recvCounter).toBe(1);
    expect(bobPrekey.consumed).toBe(true);
    expect(bobPrekey.kemSecretKeyBytes.every((b) => b === 0)).toBe(true);

    // Replay of pkt0 is rejected because its key was erased
    await expect(openForwardPacket(bobSession, pkt0)).rejects.toThrow(/already consumed/i);

    // A tampered pkt1 must fail WITHOUT advancing or corrupting bobSession
    const tamperedPkt1 = {
      ...pkt1,
      hLane: {
        ...pkt1.hLane,
        ciphertextHex:
          (pkt1.hLane.ciphertextHex.startsWith("a") ? "b" : "a") + pkt1.hLane.ciphertextHex.slice(1),
      },
    };
    await expect(openForwardPacket(bobSession, tamperedPkt1)).rejects.toThrow(WlsPqEnvelopeError);
    expect(bobSession.recvCounter).toBe(1);

    // Genuine pkt1 and pkt2 open cleanly
    const opened1 = await openForwardPacket(bobSession, pkt1);
    expect(opened1.plaintext).toBe("packet-1: ratchet step 1");
    const opened2 = await openForwardPacket(bobSession, pkt2);
    expect(opened2.plaintext).toBe("packet-2: ratchet step 2");
    expect(bobSession.recvCounter).toBe(3);

    // Bob emits a return -k signed delivery receipt with fresh ML-KEM-768 rotation to epoch 1
    const receipt = await createReturnReceipt(bobSession, opened2);
    expect(receipt.schema).toBe(WLS_PQ_RECEIPT_SCHEMA);
    expect(receipt.coordinate.dir).toBe("-k");
    expect(receipt.coordinate.pol).toBe("V");
    expect(receipt.ackedEnvelopeId).toBe(pkt2.envelopeId);
    expect(receipt.ackedEpoch).toBe(0);
    expect(receipt.ackedCounter).toBe(2);
    expect(receipt.nextEpoch).toBe(1);
    expect(bobSession.epoch).toBe(1);
    expect(bobSession.recvCounter).toBe(0);

    // Offline verification of the -k receipt works without secret keys
    const verifiedReceipt = await verifyPqReturnReceiptOffline(receipt);
    expect(verifiedReceipt.ok).toBe(true);
    expect(verifiedReceipt.verifiedOffline).toBe(true);
    expect(verifiedReceipt.nextEpoch).toBe(1);

    // Tampering with receipt direction (-k -> +k) or polarisation (V -> H) is rejected
    await expect(
      verifyPqReturnReceiptOffline({ ...receipt, coordinate: { ...receipt.coordinate, dir: "+k" } }),
    ).rejects.toThrow(/dir "-k"/i);
    await expect(
      verifyPqReturnReceiptOffline({ ...receipt, coordinate: { ...receipt.coordinate, pol: "H" } }),
    ).rejects.toThrow(/pol "V"/i);

    // Alice applies the -k receipt, rotating her session to epoch 1 with Bob's new KEM public key
    const applied = await applyReturnReceipt(aliceSession, receipt);
    expect(applied.ok).toBe(true);
    expect(aliceSession.epoch).toBe(1);
    expect(aliceSession.sendCounter).toBe(0);
    expect(aliceSession.peerKemPublicKey).toBe(receipt.responderNextKemPublicKey);

    // Alice sends an epoch-1 +k packet (carrying her fresh epoch-1 ephemeral KEM key) and Bob opens it cleanly
    const epoch1Pkt0 = await sealForwardPacket(aliceSession, "epoch-1: post-compromise rotated message");
    expect(epoch1Pkt0.epoch).toBe(1);
    expect(epoch1Pkt0.counter).toBe(0);
    expect(epoch1Pkt0.senderEphemeralKemPublicKey).not.toBeNull();
    expect(epoch1Pkt0.recipientKemKeyId).toBe(bobSession.localKemKeyId);

    const openedEpoch1 = await openForwardPacket(bobSession, epoch1Pkt0);
    expect(openedEpoch1.plaintext).toBe("epoch-1: post-compromise rotated message");
    expect(openedEpoch1.metadata.prevChainLength).toBe(3);

    // Second rotation (epoch 1 -> epoch 2) verifies fresh ephemeral KEM handoff across multiple epochs
    const receipt2 = await createReturnReceipt(bobSession, openedEpoch1);
    await applyReturnReceipt(aliceSession, receipt2);
    const epoch2Pkt0 = await sealForwardPacket(aliceSession, "epoch-2: second rotation");
    const openedEpoch2 = await openForwardPacket(bobSession, epoch2Pkt0);
    expect(openedEpoch2.plaintext).toBe("epoch-2: second rotation");
    expect(bobSession.epoch).toBe(2);

    // Stale epoch-0 packets cannot be accepted on an epoch-2 session
    await expect(openForwardPacket(bobSession, pkt2)).rejects.toThrow(/epoch mismatch/i);

    // Bounded skip: Alice sends counter 1 (dropped) and counter 2; Bob skips 1 and opens 2
    const droppedPkt = await sealForwardPacket(aliceSession, "dropped-in-transit");
    const afterSkipPkt = await sealForwardPacket(aliceSession, "arrived-after-skip");
    const openedAfterSkip = await openForwardPacket(bobSession, afterSkipPkt);
    expect(openedAfterSkip.plaintext).toBe("arrived-after-skip");
    // Late arrival of skipped packet is rejected because its key was erased
    await expect(openForwardPacket(bobSession, droppedPkt)).rejects.toThrow(/already consumed/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects recipient KEM key substitution and forged session prekeys", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(41) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(42) });
    const charlie = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(43) });
    const bobPrekey = await generatePqSessionPrekey(bob);
    const charliePrekey = await generatePqSessionPrekey(charlie);

    // Attacker substitutes Charlie's KEM public key + matching kemKeyId onto Bob's address & signing key
    const substitutedBundle = {
      ...toPqPublicBundle(bob),
      kemPublicKey: charlie.kemPublicKey,
      kemKeyId: charlie.kemKeyId,
    };

    await expect(verifyPqPublicBundle(substitutedBundle)).rejects.toThrow(/bundleSignature|signature verification failed/i);
    await expect(
      sealPqEnvelope({ plaintext: "secret for bob", recipient: substitutedBundle }, alice),
    ).rejects.toThrow(/signature verification failed/i);
    await expect(
      createPqRatchetInitiator(alice, substitutedBundle, bobPrekey.publicPrekey),
    ).rejects.toThrow(/signature verification failed/i);

    // Attacker tries to substitute Charlie's signed prekey when initiating a session to Bob
    await expect(
      createPqRatchetInitiator(alice, toPqPublicBundle(bob), charliePrekey.publicPrekey),
    ).rejects.toThrow(/does not belong to the expected peer bundle/i);

    // Attacker tampers with the KEM public key inside Bob's signed prekey
    const tamperedPrekey = {
      ...bobPrekey.publicPrekey,
      kemPublicKey: charliePrekey.publicPrekey.kemPublicKey,
      kemKeyId: charliePrekey.publicPrekey.kemKeyId,
      prekeyId: charliePrekey.publicPrekey.prekeyId,
    };
    await expect(
      createPqRatchetInitiator(alice, toPqPublicBundle(bob), tamperedPrekey),
    ).rejects.toThrow(/signature verification failed/i);
  });

  it("prevents historical plaintext recovery from EVERY retained secret (identities, prekey, sessions) before and after epoch rotation", async () => {
    const hexToBytes = (hex: string): Uint8Array => {
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      return out;
    };

    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(51) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(52) });
    const bobPrekey = await generatePqSessionPrekey(bob);

    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), bobPrekey.publicPrekey);
    const pkt0 = await sealForwardPacket(aliceSession, "epoch-0-secret-0");
    const pkt1 = await sealForwardPacket(aliceSession, "epoch-0-secret-1");
    expect(aliceSession.pendingInitialKemCiphertextHex).toBeNull();

    const { session: bobSession, opened: opened0 } = await acceptPqRatchetSession(
      bob,
      bobPrekey,
      toPqPublicBundle(alice),
      pkt0,
    );
    const opened1 = await openForwardPacket(bobSession, pkt1);
    expect(opened0.plaintext).toBe("epoch-0-secret-0");
    expect(opened1.plaintext).toBe("epoch-0-secret-1");

    // Verify neither session retains any long-lived device kemSecretKey
    expect("localIdentity" in aliceSession).toBe(false);
    expect("localIdentity" in bobSession).toBe(false);
    expect("kemSecretKey" in aliceSession.localSigner).toBe(false);
    expect("kemSecretKey" in bobSession.localSigner).toBe(false);

    // 1. BEFORE EPOCH ROTATION: attacker compromises BOTH full long-lived identities (alice, bob),
    //    the consumed bobPrekey, BOTH sessions, AND all recorded packets.
    // 1a. Replaying bootstrap with bob + consumed bobPrekey must be rejected
    await expect(
      acceptPqRatchetSession(bob, bobPrekey, toPqPublicBundle(alice), pkt0),
    ).rejects.toThrow(/already been consumed/i);
    expect(bobPrekey.kemSecretKeyBytes.every((b) => b === 0)).toBe(true);

    // 1b. Attempting direct ML-KEM-768 decapsulation of pkt0 using Bob's long-lived kemSecretKey fails
    const salt = new TextEncoder().encode(aliceSession.sessionId);
    const kemCt0 = hexToBytes(pkt0.kemCiphertextHex!);
    const wrongSharedFromLongTermBob = ml_kem768.decapsulate(kemCt0, hexToBytes(bob.kemSecretKey));
    const wrongEpoch0Chain = await hkdfSha256(wrongSharedFromLongTermBob, salt, `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:0`, 32);
    const wrongEpoch0Msg0 = await hkdfSha256(wrongEpoch0Chain, salt, `${WLS_PQ_HKDF_MSG_KEY_INFO}:0:0`, 32);
    await expect(decryptPqEnvelopeLanes(pkt0, wrongEpoch0Msg0)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // 1c. Attempting rootKey / current chainKey derivations cannot decrypt recorded epoch-0 packets
    const guessedEpoch0ChainFromRoot = await hkdfSha256(
      aliceSession.rootKey,
      salt,
      `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:0`,
      32,
    );
    const guessedMsg0KeyFromRoot = await hkdfSha256(
      guessedEpoch0ChainFromRoot,
      salt,
      `${WLS_PQ_HKDF_MSG_KEY_INFO}:0:0`,
      32,
    );
    const guessedMsg0KeyFromCurrentChain = await hkdfSha256(
      aliceSession.sendChainKey!,
      salt,
      `${WLS_PQ_HKDF_MSG_KEY_INFO}:0:0`,
      32,
    );
    await expect(decryptPqEnvelopeLanes(pkt0, guessedMsg0KeyFromRoot)).rejects.toThrow(/AES-256-GCM authentication failed/i);
    await expect(decryptPqEnvelopeLanes(pkt0, guessedMsg0KeyFromCurrentChain)).rejects.toThrow(/AES-256-GCM authentication failed/i);
    await expect(decryptPqEnvelopeLanes(pkt0, aliceSession.rootKey)).rejects.toThrow(/AES-256-GCM authentication failed/i);
    await expect(decryptPqEnvelopeLanes(pkt0, bobSession.rootKey)).rejects.toThrow(/AES-256-GCM authentication failed/i);

    // 2. AFTER EPOCH ROTATION: rotate 0 -> 1, send/open epoch-1 packet, then attempt recovery
    //    using EVERY retained secret (alice.kemSecretKey, bob.kemSecretKey, post-rotation ephemeral
    //    localKemSecretKeyBytes, rootKey, and current chain keys).
    const epoch0RootSnapshot = new Uint8Array(aliceSession.rootKey);
    const receipt = await createReturnReceipt(bobSession, opened1);
    await applyReturnReceipt(aliceSession, receipt);
    const e1pkt0 = await sealForwardPacket(aliceSession, "epoch-1-secret-0");
    await openForwardPacket(bobSession, e1pkt0);

    // 2a. Decapsulating receipt.rotationKemCiphertextHex with Alice's long-lived kemSecretKey fails
    //     (rotation was encapsulated to Alice's now-erased epoch-0 ephemeral KEM key)
    const rotCt = hexToBytes(receipt.rotationKemCiphertextHex);
    for (const candidateSecret of [
      hexToBytes(alice.kemSecretKey),
      hexToBytes(bob.kemSecretKey),
      aliceSession.localKemSecretKeyBytes, // post-rotation epoch-1 ephemeral key (epoch-0 key was wiped)
      bobSession.localKemSecretKeyBytes,
    ]) {
      const wrongRotShared = ml_kem768.decapsulate(rotCt, candidateSecret);
      const ikm = new Uint8Array(epoch0RootSnapshot.length + wrongRotShared.length);
      ikm.set(epoch0RootSnapshot, 0);
      ikm.set(wrongRotShared, epoch0RootSnapshot.length);
      const wrongE1Chain = await hkdfSha256(ikm, salt, `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:1`, 32);
      const wrongE1Msg0 = await hkdfSha256(wrongE1Chain, salt, `${WLS_PQ_HKDF_MSG_KEY_INFO}:1:0`, 32);
      await expect(decryptPqEnvelopeLanes(e1pkt0, wrongE1Msg0)).rejects.toThrow(/AES-256-GCM authentication failed/i);
    }

    // 2b. Attempting rootKey derivation at epoch 1 fails
    const guessedEpoch1ChainFromRoot = await hkdfSha256(
      aliceSession.rootKey,
      salt,
      `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:1`,
      32,
    );
    const guessedEpoch1Msg0 = await hkdfSha256(
      guessedEpoch1ChainFromRoot,
      salt,
      `${WLS_PQ_HKDF_MSG_KEY_INFO}:1:0`,
      32,
    );
    await expect(decryptPqEnvelopeLanes(e1pkt0, guessedEpoch1Msg0)).rejects.toThrow(/AES-256-GCM authentication failed/i);
  });

  it("serializes concurrent sends and prevents duplicate concurrent opens on the same ratchet session", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(61) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(62) });
    const bobPrekey = await generatePqSessionPrekey(bob);

    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), bobPrekey.publicPrekey);

    // Fire 3 overlapping sends concurrently — per-session lock must assign unique monotonic counters 0, 1, 2
    const [p0, p1, p2] = await Promise.all([
      sealForwardPacket(aliceSession, "concurrent-0"),
      sealForwardPacket(aliceSession, "concurrent-1"),
      sealForwardPacket(aliceSession, "concurrent-2"),
    ]);
    expect([p0.counter, p1.counter, p2.counter]).toEqual([0, 1, 2]);
    expect(aliceSession.sendCounter).toBe(3);

    const { session: bobSession, opened: o0 } = await acceptPqRatchetSession(
      bob,
      bobPrekey,
      toPqPublicBundle(alice),
      p0,
    );
    expect(o0.plaintext).toBe("concurrent-0");

    // Fire 2 overlapping opens of the EXACT same packet p1 — exactly one must succeed and one must reject as replay
    const results = await Promise.allSettled([
      openForwardPacket(bobSession, p1),
      openForwardPacket(bobSession, p1),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((fulfilled[0] as PromiseFulfilledResult<{ plaintext: string }>).value.plaintext).toBe("concurrent-1");
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(/already consumed/i);

    // Subsequent packet p2 still opens cleanly
    const o2 = await openForwardPacket(bobSession, p2);
    expect(o2.plaintext).toBe("concurrent-2");
    expect(bobSession.recvCounter).toBe(3);
  });
});
