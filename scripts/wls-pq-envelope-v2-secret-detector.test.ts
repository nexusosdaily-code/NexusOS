/**
 * Accidental-secret detector coverage for every WLS_PQ_ENVELOPE/2 type.
 *
 * Secret-bearing exported v2 types (inventory of shared/wls-pq-envelope-v2.ts):
 *   - PqV2DeviceIdentity      secretKey (hex ML-DSA-65), kemSecretKey (base64url X-Wing seed)
 *   - PqV2SigningIdentity     secretKey (hex ML-DSA-65)
 *   - PqV2SessionPrekey       kemSecretKeyBytes (Uint8Array X-Wing seed)
 *   - WlsPqV2RatchetSession   rootKey, sendChainKey, recvChainKey, localKemSecretKeyBytes
 *                             (Uint8Array) plus localSigner.secretKey
 *
 * Public v2 types that must never be flagged: device public bundle, signed prekey
 * public, envelopes (one-shot and ratchet), return receipts (one-shot and ratchet),
 * verified/opened outer results and applied receipts.
 */
import { describe, expect, it } from "vitest";
import {
  acceptPqV2RatchetSession,
  applyPqV2ReturnReceipt,
  createPqV2OneshotReturnReceipt,
  createPqV2RatchetInitiator,
  createPqV2ReturnReceipt,
  generatePqV2DeviceIdentity,
  generatePqV2SessionPrekey,
  openPqV2Envelope,
  openPqV2ForwardPacket,
  sealPqV2Envelope,
  sealPqV2ForwardPacket,
  toBase64Url,
  toPqV2PublicBundle,
  verifyPqV2EnvelopeOuter,
  verifyPqV2ReturnReceiptOffline,
  xwingKeygen,
  type PqV2SigningIdentity,
} from "../shared/wls-pq-envelope-v2";
import { detectAccidentalSecretMaterial } from "../shared/wls-self-custodial-tx";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
/** Replaces every Uint8Array with a plain number array (a plausible custom serialiser). */
const bytesAsArray = (_k: string, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v);
const bytesAsHex = (_k: string, v: unknown) => (v instanceof Uint8Array ? hex(v) : v);
const bytesAsB64u = (_k: string, v: unknown) => (v instanceof Uint8Array ? toBase64Url(v) : v);

async function buildFixtures() {
  const alice = await generatePqV2DeviceIdentity({ signingSeed: new Uint8Array(32).fill(41) });
  const bob = await generatePqV2DeviceIdentity({ signingSeed: new Uint8Array(32).fill(42) });
  const aliceBundle = toPqV2PublicBundle(alice);
  const bobBundle = toPqV2PublicBundle(bob);

  // One-shot envelope + receipt.
  const oneshot = await sealPqV2Envelope({ plaintext: "hello", recipient: bobBundle }, alice);
  const oneshotOpened = await openPqV2Envelope(oneshot, bob);
  const oneshotReceipt = await createPqV2OneshotReturnReceipt(bob, oneshotOpened);

  // Ratchet session.
  const prekey = await generatePqV2SessionPrekey(bob);
  const prekeySnapshot = { publicPrekey: prekey.publicPrekey, kemSecretKeyBytes: new Uint8Array(prekey.kemSecretKeyBytes), consumed: false };
  const initiator = await createPqV2RatchetInitiator(alice, bobBundle, prekey.publicPrekey);
  const p0 = await sealPqV2ForwardPacket(initiator, "frame 0");
  const { session: responder } = await acceptPqV2RatchetSession(bob, prekey, aliceBundle, p0);
  const p1 = await sealPqV2ForwardPacket(initiator, "frame 1");
  const o1 = await openPqV2ForwardPacket(responder, p1);
  const ratchetReceipt = await createPqV2ReturnReceipt(responder, o1);
  const verifiedOuter = await verifyPqV2EnvelopeOuter(p1);
  const verifiedReceipt = await verifyPqV2ReturnReceiptOffline(ratchetReceipt);
  const appliedReceipt = await applyPqV2ReturnReceipt(initiator, ratchetReceipt);

  const signingIdentity: PqV2SigningIdentity = initiator.localSigner;
  return {
    alice, aliceBundle, oneshot, oneshotOpened, oneshotReceipt, prekeySnapshot, initiator, responder,
    p0, p1, o1, ratchetReceipt, verifiedOuter, verifiedReceipt, appliedReceipt, signingIdentity,
  };
}

describe("accidental secret detector over WLS_PQ_ENVELOPE/2 types", async () => {
  const fx = await buildFixtures();
  // Session state without the signer, so the session's own key fields must trigger the warning.
  const sessionKeysOnly = (s: typeof fx.initiator) => {
    const { localSigner: _omit, ...rest } = s;
    return rest;
  };

  const secretCases: Array<[string, () => string]> = [
    ["PqV2DeviceIdentity", () => JSON.stringify(fx.alice)],
    ["PqV2DeviceIdentity (pretty)", () => JSON.stringify(fx.alice, null, 2)],
    ["PqV2DeviceIdentity secretKey only", () => JSON.stringify({ secretKey: fx.alice.secretKey })],
    ["PqV2DeviceIdentity kemSecretKey only", () => JSON.stringify({ kemSecretKey: fx.alice.kemSecretKey })],
    ["PqV2SigningIdentity", () => JSON.stringify(fx.signingIdentity)],
    ["PqV2SessionPrekey (Uint8Array)", () => JSON.stringify(fx.prekeySnapshot)],
    ["PqV2SessionPrekey (pretty)", () => JSON.stringify(fx.prekeySnapshot, null, 2)],
    ["PqV2SessionPrekey (byte array)", () => JSON.stringify(fx.prekeySnapshot, bytesAsArray)],
    ["PqV2SessionPrekey (hex)", () => JSON.stringify(fx.prekeySnapshot, bytesAsHex)],
    ["PqV2SessionPrekey (base64url)", () => JSON.stringify(fx.prekeySnapshot, bytesAsB64u)],
    ["WlsPqV2RatchetSession initiator", () => JSON.stringify(fx.initiator)],
    ["WlsPqV2RatchetSession responder", () => JSON.stringify(fx.responder)],
    ["WlsPqV2RatchetSession keys without signer", () => JSON.stringify(sessionKeysOnly(fx.initiator))],
    ["WlsPqV2RatchetSession keys without signer (pretty)", () => JSON.stringify(sessionKeysOnly(fx.responder), null, 2)],
    ["WlsPqV2RatchetSession keys without signer (byte array)", () => JSON.stringify(sessionKeysOnly(fx.initiator), bytesAsArray)],
    ["WlsPqV2RatchetSession keys without signer (hex)", () => JSON.stringify(sessionKeysOnly(fx.initiator), bytesAsHex)],
    ["WlsPqV2RatchetSession keys without signer (base64url)", () => JSON.stringify(sessionKeysOnly(fx.initiator), bytesAsB64u)],
    ["rootKey alone", () => JSON.stringify({ rootKey: fx.initiator.rootKey })],
    ["sendChainKey alone", () => JSON.stringify({ sendChainKey: fx.initiator.sendChainKey })],
    ["recvChainKey alone", () => JSON.stringify({ recvChainKey: fx.responder.recvChainKey })],
    ["X-Wing key pair (Uint8Array secretKey)", () => JSON.stringify(xwingKeygen(new Uint8Array(32).fill(7)))],
    ["X-Wing key pair (byte-array secretKey)", () => JSON.stringify(xwingKeygen(new Uint8Array(32).fill(7)), bytesAsArray)],
    ["localKemSecretKeyBytes alone", () => JSON.stringify({ localKemSecretKeyBytes: fx.responder.localKemSecretKeyBytes })],
  ];

  it.each(secretCases)("flags %s", (_label, make) => {
    const text = make();
    const warning = detectAccidentalSecretMaterial(text);
    expect(warning).toMatch(/private key/i);
    // The warning never echoes secret material.
    expect(warning).not.toContain(fx.alice.kemSecretKey);
    expect(warning).not.toContain(hex(fx.initiator.rootKey));
  });

  const publicCases: Array<[string, () => unknown]> = [
    ["PqV2DevicePublicBundle", () => fx.aliceBundle],
    ["PqV2SignedPrekeyPublic", () => fx.prekeySnapshot.publicPrekey],
    ["SignedPqV2Envelope (one-shot)", () => fx.oneshot],
    ["SignedPqV2Envelope (ratchet first frame)", () => fx.p0],
    ["SignedPqV2Envelope (ratchet)", () => fx.p1],
    ["SignedPqV2ReturnReceipt (one-shot)", () => fx.oneshotReceipt],
    ["SignedPqV2ReturnReceipt (ratchet)", () => fx.ratchetReceipt],
    ["VerifiedPqV2EnvelopeOuter", () => fx.verifiedOuter],
    ["VerifiedPqV2ReturnReceipt", () => fx.verifiedReceipt],
    ["AppliedPqV2ReturnReceipt", () => fx.appliedReceipt],
    ["OpenedPqV2Envelope (byte array)", () => JSON.parse(JSON.stringify(fx.o1, bytesAsArray))],
  ];

  it.each(publicCases)("does not flag %s", (_label, make) => {
    const obj = make();
    expect(detectAccidentalSecretMaterial(JSON.stringify(obj))).toBeNull();
    expect(detectAccidentalSecretMaterial(JSON.stringify(obj, null, 2))).toBeNull();
  });

  it("does not flag empty or wiped-to-null session key fields", () => {
    expect(detectAccidentalSecretMaterial(JSON.stringify({ sendChainKey: null, recvChainKey: null }))).toBeNull();
    expect(detectAccidentalSecretMaterial(JSON.stringify({ rootKey: "short" }))).toBeNull();
  });
});
