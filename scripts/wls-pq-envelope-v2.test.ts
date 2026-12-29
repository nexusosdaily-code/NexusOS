import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { XWing } from "@noble/post-quantum/hybrid.js";
import * as v1 from "../shared/wls-pq-envelope";
import {
  XWING_CIPHERTEXT_BYTES,
  XWING_DRAFT,
  XWING_PUBLIC_KEY_BYTES,
  acceptPqV2RatchetSession,
  applyPqV2ReturnReceipt,
  attachXWingToIdentity,
  base64UrlLength,
  createPqV2OneshotReturnReceipt,
  createPqV2RatchetInitiator,
  createPqV2ReturnReceipt,
  fromBase64Url,
  generatePqV2DeviceIdentity,
  generatePqV2SessionPrekey,
  openPqV2Envelope,
  openPqV2ForwardPacket,
  pqObjectVersion,
  sealPqV2Envelope,
  sealPqV2ForwardPacket,
  selectPqEnvelopeVersion,
  toBase64Url,
  toPqV2PublicBundle,
  verifyPqV2EnvelopeOuter,
  verifyPqV2PublicBundle,
  verifyPqV2ReturnReceiptOffline,
  verifyPqV2SignedPrekey,
  xwingDecapsulate,
  xwingEncapsulate,
  xwingKeygen,
  type SignedPqV2Envelope,
} from "../shared/wls-pq-envelope-v2";
import {
  PQ_V2_VECTORS_FORMAT,
  PQ_V2_VECTORS_PATH,
  generatePqV2EnvelopeVectors,
  serializePqV2EnvelopeVectors,
} from "./wls-pq-envelope-v2-vectors";

const SPEC_PATH = new URL("../docs/wls-pq-envelope-v2-spec.md", import.meta.url);
const XWING_VECTORS = JSON.parse(readFileSync(new URL("../docs/xwing-draft-09-vectors.json", import.meta.url), "utf8")) as {
  source: string;
  vectors: { seed: string; sk: string; pk: string; eseed: string; ct: string; ss: string }[];
};
const XWING_VECTORS_SHA256 = "dab60bb45cd1099df12d0b5a4b0dc86aafac2545c8d2e2ddf42eaefcc70632ab";
const unhex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const platformGetRandomValues = globalThis.crypto.getRandomValues;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

describe("X-Wing (draft-connolly-cfrg-xwing-kem-09) published test vectors", () => {
  it("pins the draft revision used by the specification", () => {
    expect(XWING_VECTORS.source).toContain(XWING_DRAFT);
    expect(XWING_VECTORS.vectors.length).toBe(3);
  });

  it("keeps the committed vector file byte-identical to the reviewed transcription", () => {
    // SHA-256 of docs/xwing-draft-09-vectors.json as committed. Every seed, sk,
    // pk, eseed, ct and ss value was cross-checked against Appendix C of
    // https://www.ietf.org/archive/id/draft-connolly-cfrg-xwing-kem-09.txt.
    // Do not update this hash by regenerating vectors from the library: any
    // change must be re-verified against the published draft text.
    const bytes = readFileSync(new URL("../docs/xwing-draft-09-vectors.json", import.meta.url));
    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(digest).toBe(XWING_VECTORS_SHA256);
  });

  it.each(XWING_VECTORS.vectors.map((v, i) => [i, v] as const))("vector %i: keygen, encapsulate and decapsulate match byte for byte", (_i, v) => {
    const pair = xwingKeygen(unhex(v.seed));
    expect(hex(pair.secretKey)).toBe(v.sk);
    expect(hex(pair.publicKey)).toBe(v.pk);
    const enc = xwingEncapsulate(pair.publicKey, unhex(v.eseed));
    expect(hex(enc.cipherText)).toBe(v.ct);
    expect(hex(enc.sharedSecret)).toBe(v.ss);
    expect(hex(xwingDecapsulate(unhex(v.ct), unhex(v.sk)))).toBe(v.ss);
  });

  it("uses the documented sizes", () => {
    const pair = xwingKeygen();
    expect(pair.publicKey.length).toBe(XWING_PUBLIC_KEY_BYTES);
    expect(xwingEncapsulate(pair.publicKey).cipherText.length).toBe(XWING_CIPHERTEXT_BYTES);
  });
});

describe("WLS_PQ_ENVELOPE/2 known-answer vectors", () => {
  it("regenerates every committed vector byte for byte from the live implementation", async () => {
    const committedText = readFileSync(PQ_V2_VECTORS_PATH, "utf8");
    expect(JSON.parse(committedText).format).toBe(PQ_V2_VECTORS_FORMAT);
    const regenerated = serializePqV2EnvelopeVectors(await generatePqV2EnvelopeVectors());
    expect(regenerated === committedText, "v2 vectors drifted; the v2 wire format must not change silently").toBe(true);
  }, 120_000);

  it("restores the platform RNG after generation", () => {
    expect(globalThis.crypto.getRandomValues).toBe(platformGetRandomValues);
  });

  it("documents every label, the pinned draft and the vector file in the specification", () => {
    const spec = readFileSync(SPEC_PATH, "utf8");
    const committed = JSON.parse(readFileSync(PQ_V2_VECTORS_PATH, "utf8"));
    const labels: string[] = [
      ...Object.values(committed.constants.hkdfInfoLabels as Record<string, string>),
      committed.constants.aadDomain,
      committed.constants.envelopeSignDomain,
      committed.constants.receiptSignDomain,
      committed.constants.bundleSignDomain,
      committed.constants.prekeySignDomain,
      committed.constants.transcriptDomain,
    ];
    for (const label of labels) expect(spec).toContain(label);
    expect(spec).toContain(XWING_DRAFT);
    expect(spec).toContain("docs/wls-pq-envelope-v2-vectors.json");
    expect(spec).toContain("docs/xwing-draft-09-vectors.json");
  });
});

describe("base64url encoding", () => {
  it("round-trips every remainder length and matches Node's encoder", () => {
    for (let n = 0; n < 40; n++) {
      const bytes = crypto.getRandomValues(new Uint8Array(n));
      const text = toBase64Url(bytes);
      expect(text).toBe(Buffer.from(bytes).toString("base64url"));
      expect(text.length).toBe(base64UrlLength(n));
      expect(hex(fromBase64Url(text, "t", n))).toBe(hex(bytes));
    }
  });

  it("rejects padding, standard-alphabet characters, whitespace and non-canonical trailing bits", () => {
    expect(() => fromBase64Url("AA==", "t")).toThrow();
    expect(() => fromBase64Url("A+/A", "t")).toThrow();
    expect(() => fromBase64Url("AA AA", "t")).toThrow();
    expect(() => fromBase64Url("AB", "t")).toThrow(/Non-canonical/);
    expect(() => fromBase64Url("AAB", "t")).toThrow(/Non-canonical/);
    expect(() => fromBase64Url("A", "t")).toThrow();
    expect(() => fromBase64Url("AAAA", "t", 4)).toThrow(/length/);
  });
});

describe("WLS_PQ_ENVELOPE/2 behaviour", () => {
  it("keeps the same wls1 address and signer as the v1 identity when attaching X-Wing", async () => {
    const id1 = await v1.generatePqDeviceIdentity();
    const id2 = await attachXWingToIdentity(id1);
    expect(id2.address).toBe(id1.address);
    expect(id2.signerKeyId).toBe(id1.signerKeyId);
    expect(id2.secretKey).toBe(id1.secretKey);
    expect(hex(fromBase64Url(id2.publicKey, "pk"))).toBe(id1.publicKey);
    await verifyPqV2PublicBundle(toPqV2PublicBundle(id2));
  });

  it("rejects a bundle whose X-Wing key was swapped", async () => {
    const a = await generatePqV2DeviceIdentity();
    const b = await generatePqV2DeviceIdentity();
    const forged = { ...toPqV2PublicBundle(a), kemPublicKey: b.kemPublicKey, kemKeyId: b.kemKeyId };
    await expect(verifyPqV2PublicBundle(forged)).rejects.toThrow(/signature/);
  });

  it("one-shot: seal, open, receipt; rejects wrong recipient, tampering and pol V", async () => {
    const alice = await generatePqV2DeviceIdentity();
    const bob = await generatePqV2DeviceIdentity();
    const carol = await generatePqV2DeviceIdentity();
    const env = await sealPqV2Envelope({ plaintext: "hello v2", recipient: toPqV2PublicBundle(bob) }, alice);
    expect(env.schema).toBe("WLS_PQ_ENVELOPE/2");
    expect(env.coordinate.pol).toBe("H");
    const opened = await openPqV2Envelope(env, bob);
    expect(opened.plaintext).toBe("hello v2");
    await expect(openPqV2Envelope(env, carol)).rejects.toThrow(/different recipient/);

    const tampered = clone(env);
    tampered.coordinate.wdm = 99;
    await expect(verifyPqV2EnvelopeOuter(tampered)).rejects.toThrow();

    await expect(
      sealPqV2Envelope({ plaintext: "x", recipient: toPqV2PublicBundle(bob), coordinate: { pol: "V" } as never }, alice),
    ).rejects.toThrow(/pol "H"/);

    const receipt = await createPqV2OneshotReturnReceipt(bob, opened);
    const verified = await verifyPqV2ReturnReceiptOffline(receipt);
    expect(verified.mode).toBe("oneshot");
    expect(verified.nextEpoch).toBeNull();
    expect("rotationKemCiphertext" in receipt).toBe(false);
    const withRotation = { ...clone(receipt), nextEpoch: 1 };
    await expect(verifyPqV2ReturnReceiptOffline(withRotation)).rejects.toThrow(/unexpected or missing/);
  });

  it("ratchet: X-Wing bootstrap, two frames, confirmed -k rotation, next epoch, replay rejected", async () => {
    const alice = await generatePqV2DeviceIdentity();
    const bob = await generatePqV2DeviceIdentity();
    const prekey = await generatePqV2SessionPrekey(bob);
    await verifyPqV2SignedPrekey(prekey.publicPrekey, toPqV2PublicBundle(bob));
    const as = await createPqV2RatchetInitiator(alice, toPqV2PublicBundle(bob), prekey.publicPrekey, { baseWdm: 60, baseOam: 5 });
    const p0 = await sealPqV2ForwardPacket(as, "zero");
    const p1 = await sealPqV2ForwardPacket(as, "one");
    const { session: bs, opened } = await acceptPqV2RatchetSession(bob, prekey, toPqV2PublicBundle(alice), p0);
    expect(opened.plaintext).toBe("zero");
    expect(prekey.consumed).toBe(true);
    const o1 = await openPqV2ForwardPacket(bs, p1);
    await expect(openPqV2ForwardPacket(bs, p1)).rejects.toThrow(/Replay/);
    const receipt = await createPqV2ReturnReceipt(bs, o1);
    expect(receipt.mode).toBe("ratchet");
    const applied = await applyPqV2ReturnReceipt(as, receipt);
    expect(applied.transcriptStatus).toBe("confirmed");
    expect(as.epoch).toBe(1);
    const p2 = await sealPqV2ForwardPacket(as, "two");
    expect((await openPqV2ForwardPacket(bs, p2)).plaintext).toBe("two");
  });

  it("binds the coordinate into the chain: a frame re-sealed for another session coordinate cannot open", async () => {
    const alice = await generatePqV2DeviceIdentity();
    const bob = await generatePqV2DeviceIdentity();
    const prekey = await generatePqV2SessionPrekey(bob);
    const as = await createPqV2RatchetInitiator(alice, toPqV2PublicBundle(bob), prekey.publicPrekey, { baseWdm: 60, baseOam: 5 });
    const p0 = await sealPqV2ForwardPacket(as, "zero");
    const { session: bs } = await acceptPqV2RatchetSession(bob, prekey, toPqV2PublicBundle(alice), p0);
    // A receiver that believes the session coordinate is different derives different chain keys.
    (bs as { baseWdm: number }).baseWdm = 61;
    const p1 = await sealPqV2ForwardPacket(as, "one");
    await expect(openPqV2ForwardPacket(bs, p1)).rejects.toThrow(/coordinate/);
  });

  it("rejects a receipt whose transcript does not match what was sent", async () => {
    const alice = await generatePqV2DeviceIdentity();
    const bob = await generatePqV2DeviceIdentity();
    const prekey = await generatePqV2SessionPrekey(bob);
    const as = await createPqV2RatchetInitiator(alice, toPqV2PublicBundle(bob), prekey.publicPrekey);
    const p0 = await sealPqV2ForwardPacket(as, "zero");
    await sealPqV2ForwardPacket(as, "one");
    const { session: bs, opened } = await acceptPqV2RatchetSession(bob, prekey, toPqV2PublicBundle(alice), p0);
    const receipt = await createPqV2ReturnReceipt(bs, opened);
    // Receipt acks counter 0, which the initiator did send; transcript covers only frame 0 — valid.
    await expect(applyPqV2ReturnReceipt(as, receipt)).resolves.toMatchObject({ transcriptStatus: "confirmed" });
    const forged = clone(receipt);
    forged.transcriptConfirmation = "0".repeat(64);
    await expect(verifyPqV2ReturnReceiptOffline(forged)).rejects.toThrow();
  });

  it("rejects ratchet receipts that omit the transcript confirmation (no legacy allowance in v2)", async () => {
    const alice = await generatePqV2DeviceIdentity();
    const bob = await generatePqV2DeviceIdentity();
    const prekey = await generatePqV2SessionPrekey(bob);
    const as = await createPqV2RatchetInitiator(alice, toPqV2PublicBundle(bob), prekey.publicPrekey);
    const { session: bs, opened } = await acceptPqV2RatchetSession(bob, prekey, toPqV2PublicBundle(alice), await sealPqV2ForwardPacket(as, "z"));
    const receipt = clone(await createPqV2ReturnReceipt(bs, opened)) as Record<string, unknown>;
    delete receipt.transcriptConfirmation;
    await expect(verifyPqV2ReturnReceiptOffline(receipt)).rejects.toThrow(/unexpected or missing/);
  });
});

describe("version 1 compatibility and negotiation", () => {
  it("still seals and opens version 1 envelopes unchanged", async () => {
    const a = await v1.generatePqDeviceIdentity();
    const b = await v1.generatePqDeviceIdentity();
    const env = await v1.sealPqEnvelope({ plaintext: "v1 still works", recipient: v1.toPqPublicBundle(b) }, a);
    expect(env.schema).toBe("WLS_PQ_ENVELOPE/1");
    expect((await v1.openPqEnvelope(env, b)).plaintext).toBe("v1 still works");
    expect(pqObjectVersion(env)).toBe(1);
  });

  it("the two versions refuse each other's envelopes rather than misreading them", async () => {
    const a1 = await v1.generatePqDeviceIdentity();
    const b1 = await v1.generatePqDeviceIdentity();
    const env1 = await v1.sealPqEnvelope({ plaintext: "x", recipient: v1.toPqPublicBundle(b1) }, a1);
    await expect(verifyPqV2EnvelopeOuter(env1)).rejects.toThrow();
    const a2 = await attachXWingToIdentity(a1);
    const b2 = await attachXWingToIdentity(b1);
    const env2 = await sealPqV2Envelope({ plaintext: "y", recipient: toPqV2PublicBundle(b2) }, a2);
    await expect(v1.verifyPqEnvelopeOuter(env2)).rejects.toThrow();
    expect(pqObjectVersion(env2)).toBe(2);
    // Same device keeps both: a v1 envelope to b1 still opens after b2 exists.
    expect((await v1.openPqEnvelope(env1, b1)).plaintext).toBe("x");
    expect((await openPqV2Envelope(env2, b2)).plaintext).toBe("y");
  });

  it("negotiates version 2 only when both sides have a version 2 bundle", async () => {
    const peer = toPqV2PublicBundle(await generatePqV2DeviceIdentity());
    const prekey = (await generatePqV2SessionPrekey(await generatePqV2DeviceIdentity())).publicPrekey;
    expect(selectPqEnvelopeVersion({ localHasV2: true, peerV2Bundle: peer })).toBe(2);
    expect(selectPqEnvelopeVersion({ localHasV2: false, peerV2Bundle: peer })).toBe(1);
    expect(selectPqEnvelopeVersion({ localHasV2: true, peerV2Bundle: null })).toBe(1);
    expect(selectPqEnvelopeVersion({ localHasV2: true, peerV2Bundle: { schema: "WLS_PQ_DEVICE_BUNDLE/1" } })).toBe(1);
    expect(selectPqEnvelopeVersion({ localHasV2: true, peerV2Bundle: peer, requirePrekey: true })).toBe(1);
    expect(selectPqEnvelopeVersion({ localHasV2: true, peerV2Bundle: peer, peerV2Prekey: prekey, requirePrekey: true })).toBe(2);
  });
});

describe("measured size reduction (spec §9)", () => {
  it("records encoded sizes for v1 and v2 one-shot envelopes and bundles", async () => {
    const a1 = await v1.generatePqDeviceIdentity();
    const b1 = await v1.generatePqDeviceIdentity();
    const a2 = await attachXWingToIdentity(a1);
    const b2 = await attachXWingToIdentity(b1);
    const payload = "x".repeat(1024);
    const e1 = JSON.stringify(await v1.sealPqEnvelope({ plaintext: payload, recipient: v1.toPqPublicBundle(b1) }, a1));
    const e2 = JSON.stringify(await sealPqV2Envelope({ plaintext: payload, recipient: toPqV2PublicBundle(b2) }, a2));
    const bundle1 = JSON.stringify(v1.toPqPublicBundle(b1));
    const bundle2 = JSON.stringify(toPqV2PublicBundle(b2));
    const ratio = e2.length / e1.length;
    // Documented in the spec: ~0.67 of v1 for a 1 KiB payload; X-Wing adds 32 bytes of ciphertext.
    expect(ratio).toBeLessThan(0.7);
    expect(ratio).toBeGreaterThan(0.6);
    expect(bundle2.length / bundle1.length).toBeLessThan(0.7);
    // Binary overhead: base64url is 4/3 vs hex 2/1.
    expect(base64UrlLength(3309) / (3309 * 2)).toBeCloseTo(2 / 3, 2);
    console.info(`[pq-size] oneshot 1KiB v1=${e1.length} v2=${e2.length} ratio=${ratio.toFixed(3)}; bundle v1=${bundle1.length} v2=${bundle2.length}`);
  });

  it("encodes a 1 KiB v2 envelope below the documented ceiling", async () => {
    const a = await generatePqV2DeviceIdentity();
    const b = await generatePqV2DeviceIdentity();
    const env: SignedPqV2Envelope = await sealPqV2Envelope({ plaintext: "x".repeat(1024), recipient: toPqV2PublicBundle(b) }, a);
    expect(JSON.stringify(env).length).toBeLessThan(11_500);
    expect(XWing.lengths.publicKey).toBe(XWING_PUBLIC_KEY_BYTES);
  });
});
