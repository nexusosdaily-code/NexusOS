/**
 * Transcript confirmation in −k return receipts (spec §7.6).
 *
 * The responder's receipt carries an HKDF value over the ordered envelope IDs it accepted in
 * the epoch. The initiator recomputes it from its own record and rotates the epoch only on a
 * match; on a mismatch it refuses with a clear error and keeps its state unchanged.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  WlsPqEnvelopeError,
  acceptPqRatchetSession,
  applyReturnReceipt,
  computePqReceiptId,
  computePqTranscriptConfirmation,
  createOneshotReturnReceipt,
  createPqRatchetInitiator,
  createReturnReceipt,
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  openForwardPacket,
  openPqEnvelope,
  pqReceiptSigningBytes,
  sealForwardPacket,
  sealPqEnvelope,
  toPqPublicBundle,
  verifyPqReturnReceiptOffline,
  type SignedPqEnvelope,
  type SignedPqReturnReceipt,
  type UnsignedPqReturnReceipt,
  type WlsPqRatchetSession,
} from "../shared/wls-pq-envelope";
import { applyP2PPqAck, createP2PPqAck } from "../shared/p2p-pq-framing";

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup(frames = 3) {
  vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("Network call attempted during offline transcript test");
  });
  const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(71) });
  const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(72) });
  const bobPrekey = await generatePqSessionPrekey(bob);
  const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), bobPrekey.publicPrekey);
  const packets: SignedPqEnvelope[] = [];
  for (let i = 0; i < frames; i++) packets.push(await sealForwardPacket(aliceSession, `frame-${i}`));
  const accepted = await acceptPqRatchetSession(bob, bobPrekey, toPqPublicBundle(alice), packets[0]);
  return { alice, bob, aliceSession, bobSession: accepted.session, opened0: accepted.opened, packets };
}

function snapshot(session: WlsPqRatchetSession) {
  return {
    epoch: session.epoch,
    sendCounter: session.sendCounter,
    rootKey: Buffer.from(session.rootKey).toString("hex"),
    sendChainKey: session.sendChainKey ? Buffer.from(session.sendChainKey).toString("hex") : null,
    localKemKeyId: session.localKemKeyId,
    peerKemKeyId: session.peerKemKeyId,
    sendTranscript: [...(session.sendTranscript ?? [])],
    erasedKeyCount: session.erasedKeyCount,
  };
}

/** Re-signs a receipt body with the responder's key (a valid signature over altered content). */
async function resign(
  unsigned: UnsignedPqReturnReceipt,
  secretKeyHex: string,
): Promise<SignedPqReturnReceipt> {
  const receiptId = await computePqReceiptId(unsigned);
  const sig = ml_dsa65.sign(pqReceiptSigningBytes(unsigned), Buffer.from(secretKeyHex, "hex"));
  return { ...unsigned, receiptId, signature: Buffer.from(sig).toString("hex") };
}

function strip(r: SignedPqReturnReceipt): UnsignedPqReturnReceipt {
  const { receiptId: _id, signature: _sig, ...rest } = r;
  return rest;
}

describe("WLS_PQ_RECEIPT/1 transcript confirmation (spec §7.6)", () => {
  it("matching transcripts: confirmed receipt rotates both sides, signed field covered by ML-DSA-65", async () => {
    const { aliceSession, bobSession, packets } = await setup(3);
    await openForwardPacket(bobSession, packets[1]);
    const opened2 = await openForwardPacket(bobSession, packets[2]);

    const ids = packets.map((p) => p.envelopeId);
    const expected = await computePqTranscriptConfirmation({
      epochRootKey: aliceSession.rootKey,
      sessionId: aliceSession.sessionId,
      ackedEpoch: 0,
      coordinate: { wdm: opened2.coordinate.wdm, oam: opened2.coordinate.oam, pol: "V", dir: "-k" },
      fromAddress: bobSession.localSigner.address,
      toAddress: aliceSession.localSigner.address,
      envelopeIds: ids,
    });

    const receipt = await createReturnReceipt(bobSession, opened2);
    expect(receipt.transcriptConfirmation).toBe(expected);
    expect(receipt.transcriptConfirmation).toMatch(/^[a-f0-9]{64}$/);
    // Not a plain hash of any key or of the transcript.
    expect(receipt.transcriptConfirmation).not.toBe(
      Buffer.from(await crypto.subtle.digest("SHA-256", aliceSession.rootKey)).toString("hex"),
    );
    expect(bobSession.recvTranscript).toEqual([]);

    const offline = await verifyPqReturnReceiptOffline(receipt);
    expect(offline.transcriptConfirmation).toBe(expected);

    const applied = await applyReturnReceipt(aliceSession, receipt);
    expect(applied.transcriptStatus).toBe("confirmed");
    expect(aliceSession.epoch).toBe(1);
    expect(aliceSession.sendTranscript).toEqual([]);
    expect(aliceSession.transcriptConfirmedSeen).toBe(true);

    // The next epoch confirms its own (new) transcript.
    const next = await sealForwardPacket(aliceSession, "epoch-1 frame-0");
    const openedNext = await openForwardPacket(bobSession, next);
    const receipt2 = await createReturnReceipt(bobSession, openedNext);
    expect((await applyReturnReceipt(aliceSession, receipt2)).transcriptStatus).toBe("confirmed");
    expect(aliceSession.epoch).toBe(2);
  });

  it("missing frame: a frame skipped by the receiver makes the sender refuse the rotation and keep its state", async () => {
    const { aliceSession, bobSession, packets } = await setup(3);
    // Frame 1 is lost; frame 2 is accepted through the skip window.
    const opened2 = await openForwardPacket(bobSession, packets[2]);
    expect(bobSession.recvTranscript).toEqual([packets[0].envelopeId, packets[2].envelopeId]);
    const receipt = await createReturnReceipt(bobSession, opened2);

    const before = snapshot(aliceSession);
    await expect(applyReturnReceipt(aliceSession, receipt)).rejects.toThrow(/Transcript confirmation mismatch/);
    expect(snapshot(aliceSession)).toEqual(before);
  });

  it("reordered frame: a receiver record in a different order does not confirm", async () => {
    const { aliceSession, bobSession, packets } = await setup(3);
    await openForwardPacket(bobSession, packets[1]);
    const opened2 = await openForwardPacket(bobSession, packets[2]);
    bobSession.recvTranscript = [packets[1].envelopeId, packets[0].envelopeId, packets[2].envelopeId];
    const receipt = await createReturnReceipt(bobSession, opened2);

    const before = snapshot(aliceSession);
    await expect(applyReturnReceipt(aliceSession, receipt)).rejects.toThrow(WlsPqEnvelopeError);
    await expect(applyReturnReceipt(aliceSession, receipt)).rejects.toThrow(/missing, extra or reordered/);
    expect(snapshot(aliceSession)).toEqual(before);
  });

  it("extra frame: a frame the sender never sent in this epoch does not confirm", async () => {
    const { aliceSession, bobSession, packets } = await setup(2);
    const opened1 = await openForwardPacket(bobSession, packets[1]);
    const injected = "ab".repeat(32);
    bobSession.recvTranscript = [packets[0].envelopeId, injected, packets[1].envelopeId];
    const receipt = await createReturnReceipt(bobSession, opened1);

    const before = snapshot(aliceSession);
    await expect(applyReturnReceipt(aliceSession, receipt)).rejects.toThrow(/Transcript confirmation mismatch/);
    expect(snapshot(aliceSession)).toEqual(before);
  });

  it("tampered value: a changed confirmation fails the signature; a re-signed wrong value fails the transcript check", async () => {
    const { aliceSession, bob, bobSession, packets } = await setup(2);
    const opened1 = await openForwardPacket(bobSession, packets[1]);
    const receipt = await createReturnReceipt(bobSession, opened1);
    const flipped = receipt.transcriptConfirmation!.replace(/^./, (c) => (c === "0" ? "1" : "0"));

    const before = snapshot(aliceSession);
    // Direct change: receiptId and ML-DSA-65 signature cover the field.
    await expect(
      applyReturnReceipt(aliceSession, { ...receipt, transcriptConfirmation: flipped }),
    ).rejects.toThrow(/receiptId does not match|signature verification failed/);
    // Removing the field from a confirmed receipt also breaks the signature (no silent downgrade).
    const { transcriptConfirmation: _drop, ...withoutField } = receipt;
    await expect(
      applyReturnReceipt(aliceSession, withoutField, { allowUnconfirmedLegacyReceipt: true }),
    ).rejects.toThrow(/receiptId does not match|signature verification failed/);
    // Malformed value.
    await expect(
      applyReturnReceipt(aliceSession, { ...receipt, transcriptConfirmation: "XYZ" }),
    ).rejects.toThrow(/Invalid transcriptConfirmation/);
    // Correctly signed by the peer, but with a wrong value.
    const resigned = await resign({ ...strip(receipt), transcriptConfirmation: flipped }, bob.secretKey);
    await verifyPqReturnReceiptOffline(resigned);
    await expect(applyReturnReceipt(aliceSession, resigned)).rejects.toThrow(/Transcript confirmation mismatch/);
    expect(snapshot(aliceSession)).toEqual(before);

    // The genuine receipt still applies afterwards.
    expect((await applyReturnReceipt(aliceSession, receipt)).transcriptStatus).toBe("confirmed");
  });

  it("acknowledging an envelope the sender did not send at that position is refused before rotation", async () => {
    const { aliceSession, bob, bobSession, packets } = await setup(2);
    const opened1 = await openForwardPacket(bobSession, packets[1]);
    const receipt = await createReturnReceipt(bobSession, opened1);
    const wrongPos = await resign({ ...strip(receipt), ackedCounter: 0 }, bob.secretKey);
    const before = snapshot(aliceSession);
    await expect(applyReturnReceipt(aliceSession, wrongPos)).rejects.toThrow(/did not send at that position/);
    expect(snapshot(aliceSession)).toEqual(before);
  });

  it("responder refuses to acknowledge anything but the last envelope it accepted", async () => {
    const { bobSession, opened0, packets } = await setup(2);
    await openForwardPacket(bobSession, packets[1]);
    await expect(createReturnReceipt(bobSession, opened0 as OpenedPqEnvelope)).rejects.toThrow(
      /last envelope this device accepted/,
    );
  });

  it("older peer: a receipt without the value is refused by default, accepted only when allowed and marked unconfirmed", async () => {
    const { aliceSession, bobSession, packets } = await setup(2);
    const opened1 = await openForwardPacket(bobSession, packets[1]);
    const legacy = await createReturnReceipt(bobSession, opened1, { legacyOmitTranscriptConfirmation: true });
    expect("transcriptConfirmation" in legacy).toBe(false);
    expect((await verifyPqReturnReceiptOffline(legacy)).transcriptConfirmation).toBeNull();

    const before = snapshot(aliceSession);
    await expect(applyReturnReceipt(aliceSession, legacy)).rejects.toThrow(/no transcript confirmation/);
    expect(snapshot(aliceSession)).toEqual(before);

    const applied = await applyReturnReceipt(aliceSession, legacy, { allowUnconfirmedLegacyReceipt: true });
    expect(applied.transcriptStatus).toBe("unconfirmed");
    expect(aliceSession.epoch).toBe(1);
    expect(aliceSession.transcriptConfirmedSeen).toBe(false);
  });

  it("older peer upgrade is sticky: after one confirmed receipt, an unconfirmed one is refused even when legacy is allowed", async () => {
    const { aliceSession, bobSession, opened0 } = await setup(1);
    const r1 = await createReturnReceipt(bobSession, opened0);
    expect((await applyP2PPqAck(aliceSession, r1)).transcriptStatus).toBe("confirmed");

    const next = await sealForwardPacket(aliceSession, "epoch-1");
    const openedNext = await openForwardPacket(bobSession, next);
    const legacy = await createReturnReceipt(bobSession, openedNext, { legacyOmitTranscriptConfirmation: true });
    const before = snapshot(aliceSession);
    await expect(applyP2PPqAck(aliceSession, legacy)).rejects.toThrow(/already sent confirmed receipts/);
    expect(snapshot(aliceSession)).toEqual(before);
  });

  it("P2P framing: createP2PPqAck emits confirmed receipts and applyP2PPqAck accepts an older receiver as unconfirmed", async () => {
    const { aliceSession, bobSession, packets } = await setup(2);
    const opened1 = await openForwardPacket(bobSession, packets[1]);
    const legacy = await createReturnReceipt(bobSession, opened1, { legacyOmitTranscriptConfirmation: true });
    expect((await applyP2PPqAck(aliceSession, legacy)).transcriptStatus).toBe("unconfirmed");

    const next = await sealForwardPacket(aliceSession, "epoch-1");
    const openedNext = await openForwardPacket(bobSession, next);
    const confirmed = await createP2PPqAck(bobSession, openedNext);
    expect(confirmed.transcriptConfirmation).toMatch(/^[a-f0-9]{64}$/);
    expect((await applyP2PPqAck(aliceSession, confirmed)).transcriptStatus).toBe("confirmed");
  });

  it("one-shot receipts carry no confirmation and verify offline as unconfirmed", async () => {
    const alice = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(73) });
    const bob = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(74) });
    const env = await sealPqEnvelope(
      { plaintext: "one-shot", recipient: toPqPublicBundle(bob), coordinate: { wdm: 10, oam: 2, pol: "H", dir: "+k" } },
      alice,
    );
    const opened = await openPqEnvelope(env, bob);
    const r = await createOneshotReturnReceipt(bob, opened, { senderBundle: toPqPublicBundle(alice) });
    expect("transcriptConfirmation" in r).toBe(false);
    expect((await verifyPqReturnReceiptOffline(r)).transcriptConfirmation).toBeNull();
  });
});

