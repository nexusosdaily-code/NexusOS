// Best-effort erasure checks for WLS_PQ_ENVELOPE/1 (spec §9 and §11 items 1–2).
// These fixes only zero memory; they must not change any wire bytes. The committed
// known-answer vectors (scripts/wls-pq-envelope-vectors.test.ts) guard that.
import { afterEach, describe, expect, it, vi } from "vitest";

const keygenCalls = vi.hoisted(() => [] as Array<{ seed: Uint8Array | undefined; secretKey: Uint8Array }>);
const encapCalls = vi.hoisted(() => [] as Array<{ sharedSecret: Uint8Array }>);

// The library object is frozen, so record its outputs through a module wrapper.
vi.mock("@noble/post-quantum/ml-kem.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("@noble/post-quantum/ml-kem.js")>();
  const real = original.ml_kem768;
  return {
    ...original,
    ml_kem768: {
      ...real,
      keygen: (seed?: Uint8Array) => {
        const pair = real.keygen(seed);
        keygenCalls.push({ seed, secretKey: pair.secretKey });
        return pair;
      },
      encapsulate: (publicKey: Uint8Array, msg?: Uint8Array) => {
        const out = real.encapsulate(publicKey, msg);
        encapCalls.push({ sharedSecret: out.sharedSecret });
        return out;
      },
    },
  };
});

import {
  acceptPqRatchetSession,
  applyReturnReceipt,
  attachKemToDeviceIdentity,
  createPqRatchetInitiator,
  createReturnReceipt,
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  MAX_PQ_ENVELOPE_PLAINTEXT_BYTES,
  openForwardPacket,
  sealForwardPacket,
  toPqPublicBundle,
  type PqDeviceIdentity,
} from "../shared/wls-pq-envelope";
import { generateDeviceIdentity } from "../shared/wls-self-custodial-tx";

const isZero = (b: Uint8Array) => b.every((x) => x === 0);
const takeKeygens = () => keygenCalls.splice(0, keygenCalls.length);

/** Records every HKDF output buffer produced while `fn` runs. */
async function captureDerivedKeys<T>(fn: () => Promise<T>): Promise<{ result?: T; error?: unknown; derived: ArrayBuffer[] }> {
  const derived: ArrayBuffer[] = [];
  const original = crypto.subtle.deriveBits.bind(crypto.subtle);
  const spy = vi.spyOn(crypto.subtle, "deriveBits").mockImplementation(async (...args) => {
    const bits = await original(...(args as Parameters<typeof original>));
    derived.push(bits);
    return bits;
  });
  try {
    return { result: await fn(), derived };
  } catch (error) {
    return { error, derived };
  } finally {
    spy.mockRestore();
  }
}

async function makePair(): Promise<{ alice: PqDeviceIdentity; bob: PqDeviceIdentity }> {
  const alice = await generatePqDeviceIdentity();
  const bob = await generatePqDeviceIdentity();
  takeKeygens();
  return { alice, bob };
}

afterEach(() => {
  vi.restoreAllMocks();
  takeKeygens();
  encapCalls.splice(0, encapCalls.length);
});

/** Makes the next KEM key-ID digest (after a new keygen) fail once. */
function failNextKeyIdDigest(): void {
  const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
  const keygenCountBefore = keygenCalls.length;
  let failed = false;
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (...args) => {
    if (keygenCalls.length > keygenCountBefore && !failed) {
      failed = true;
      throw new Error("simulated digest failure");
    }
    return originalDigest(...(args as Parameters<typeof originalDigest>));
  });
}

describe("WLS_PQ_ENVELOPE/1 best-effort erasure of library-returned secrets", () => {
  it("zeroes the long-term KEM secret array and an internally generated seed after hex encoding", async () => {
    const identity = await generatePqDeviceIdentity();
    const [call] = takeKeygens();
    expect(identity.kemSecretKey).toMatch(/^[0-9a-f]+$/);
    expect(isZero(call.secretKey)).toBe(true);
    expect(call.seed && isZero(call.seed)).toBe(true);

    const attached = await attachKemToDeviceIdentity(await generateDeviceIdentity());
    const [attachCall] = takeKeygens();
    expect(attached.kemSecretKey).toMatch(/^[0-9a-f]+$/);
    expect(isZero(attachCall.secretKey)).toBe(true);
    expect(attachCall.seed && isZero(attachCall.seed)).toBe(true);
  });

  it("leaves a caller-supplied KEM seed untouched", async () => {
    const seed = new Uint8Array(64).fill(7);
    await generatePqDeviceIdentity({ kemSeed: seed });
    const signer = await generatePqDeviceIdentity();
    takeKeygens();
    const prekeySeed = new Uint8Array(64).fill(9);
    await generatePqSessionPrekey(signer, { kemSeed: prekeySeed });
    expect(seed.every((x) => x === 7)).toBe(true);
    expect(prekeySeed.every((x) => x === 9)).toBe(true);
  });

  it("keeps the library's own prekey secret array, so consuming the prekey zeroes the original", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    const [prekeyCall] = takeKeygens();
    expect(prekey.kemSecretKeyBytes).toBe(prekeyCall.secretKey);
    expect(prekeyCall.seed && isZero(prekeyCall.seed)).toBe(true);
    expect(isZero(prekey.kemSecretKeyBytes)).toBe(false);

    const session = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey);
    const pkt0 = await sealForwardPacket(session, "hello");
    await acceptPqRatchetSession(bob, prekey, toPqPublicBundle(alice), pkt0);
    expect(isZero(prekeyCall.secretKey)).toBe(true);
  });

  it("zeroes the original ephemeral KEM arrays and seeds on both sides of an epoch rotation", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    takeKeygens();

    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey);
    const [aliceEpoch0] = takeKeygens();
    expect(aliceSession.localKemSecretKeyBytes).toBe(aliceEpoch0.secretKey);
    expect(aliceEpoch0.seed && isZero(aliceEpoch0.seed)).toBe(true);

    const pkt0 = await sealForwardPacket(aliceSession, "hello");
    const { session: bobSession, opened } = await acceptPqRatchetSession(bob, prekey, toPqPublicBundle(alice), pkt0);

    const receipt = await createReturnReceipt(bobSession, opened);
    const [bobEpoch1] = takeKeygens();
    expect(bobSession.localKemSecretKeyBytes).toBe(bobEpoch1.secretKey);
    expect(bobEpoch1.seed && isZero(bobEpoch1.seed)).toBe(true);

    await applyReturnReceipt(aliceSession, receipt);
    const [aliceEpoch1] = takeKeygens();
    expect(isZero(aliceEpoch0.secretKey)).toBe(true);
    expect(aliceSession.localKemSecretKeyBytes).toBe(aliceEpoch1.secretKey);
    expect(aliceEpoch1.seed && isZero(aliceEpoch1.seed)).toBe(true);

    // Bob's epoch-1 secret is the one wiped at his next rotation.
    const pkt1 = await sealForwardPacket(aliceSession, "epoch 1");
    const opened1 = await openForwardPacket(bobSession, pkt1);
    await createReturnReceipt(bobSession, opened1);
    expect(isZero(bobEpoch1.secretKey)).toBe(true);
  });
});

describe("WLS_PQ_ENVELOPE/1 erasure on failure before commit", () => {
  it("zeroes nextChainKey and the message key when sealForwardPacket fails after the chain step", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    const session = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey);
    const chainBefore = Uint8Array.from(session.sendChainKey!);

    const oversized = new Uint8Array(MAX_PQ_ENVELOPE_PLAINTEXT_BYTES + 1);
    const { error, derived } = await captureDerivedKeys(() => sealForwardPacket(session, oversized));
    expect(String(error)).toMatch(/maximum size/i);
    // messageKey and nextChainKey were derived; both must now be zero.
    expect(derived.length).toBeGreaterThanOrEqual(2);
    for (const buf of derived) expect(isZero(new Uint8Array(buf))).toBe(true);

    // Session state is untouched and still works.
    expect(session.sendCounter).toBe(0);
    expect(Buffer.from(session.sendChainKey!).equals(Buffer.from(chainBefore))).toBe(true);
    const pkt0 = await sealForwardPacket(session, "after failure");
    const accepted = await acceptPqRatchetSession(bob, prekey, toPqPublicBundle(alice), pkt0);
    expect(accepted.opened.plaintext).toBe("after failure");
  });

  it("zeroes the unused next-epoch keys and KEM secret when createReturnReceipt fails before commit", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey);
    const pkt0 = await sealForwardPacket(aliceSession, "hello");
    const { session: bobSession, opened } = await acceptPqRatchetSession(bob, prekey, toPqPublicBundle(alice), pkt0);
    takeKeygens();

    const goodSigner = bobSession.localSigner;
    // An unusable signing key makes the receipt fail after the next-epoch keys exist.
    bobSession.localSigner = { ...goodSigner, secretKey: "zz" };
    const rootBefore = Uint8Array.from(bobSession.rootKey);
    const { error, derived } = await captureDerivedKeys(() => createReturnReceipt(bobSession, opened));
    expect(error).toBeDefined();
    const [nextKem] = takeKeygens();
    expect(isZero(nextKem.secretKey)).toBe(true);
    expect(derived.length).toBeGreaterThanOrEqual(2);
    for (const buf of derived) expect(isZero(new Uint8Array(buf))).toBe(true);
    expect(bobSession.epoch).toBe(0);
    expect(Buffer.from(bobSession.rootKey).equals(Buffer.from(rootBefore))).toBe(true);

    bobSession.localSigner = goodSigner;
    const receipt = await createReturnReceipt(bobSession, opened);
    await applyReturnReceipt(aliceSession, receipt);
    expect(aliceSession.epoch).toBe(1);
  });

  it("zeroes the unused next KEM secret when applyReturnReceipt fails before commit", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey);
    const pkt0 = await sealForwardPacket(aliceSession, "hello");
    const { session: bobSession, opened } = await acceptPqRatchetSession(bob, prekey, toPqPublicBundle(alice), pkt0);
    const receipt = await createReturnReceipt(bobSession, opened);
    takeKeygens();

    // Fail the key-ID digest computed after the next KEM pair is generated.
    failNextKeyIdDigest();
    await expect(applyReturnReceipt(aliceSession, receipt)).rejects.toThrow(/simulated digest failure/);
    vi.restoreAllMocks();

    const [nextKem] = takeKeygens();
    expect(isZero(nextKem.secretKey)).toBe(true);
    expect(nextKem.seed && isZero(nextKem.seed)).toBe(true);
    expect(aliceSession.epoch).toBe(0);
    expect(isZero(aliceSession.localKemSecretKeyBytes)).toBe(false);

    await applyReturnReceipt(aliceSession, receipt);
    expect(aliceSession.epoch).toBe(1);
  });

  it("zeroes the prekey secret when building the signed prekey fails", async () => {
    const { bob } = await makePair();
    failNextKeyIdDigest();
    await expect(generatePqSessionPrekey(bob)).rejects.toThrow(/simulated digest failure/);
    const [prekeyCall] = takeKeygens();
    expect(isZero(prekeyCall.secretKey)).toBe(true);
    expect(prekeyCall.seed && isZero(prekeyCall.seed)).toBe(true);
  });

  it("zeroes the bootstrap shared secret when the initiator's ephemeral seed is invalid", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    encapCalls.splice(0, encapCalls.length);
    await expect(
      createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey, {
        ephemeralKemSeed: new Uint8Array(3),
      }),
    ).rejects.toThrow();
    const [encap] = encapCalls;
    expect(encap && isZero(encap.sharedSecret)).toBe(true);
  });

  it("zeroes the rotation shared secret when a receipt's next KEM seed is invalid", async () => {
    const { alice, bob } = await makePair();
    const prekey = await generatePqSessionPrekey(bob);
    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), prekey.publicPrekey);
    const pkt0 = await sealForwardPacket(aliceSession, "hello");
    const { session: bobSession, opened } = await acceptPqRatchetSession(bob, prekey, toPqPublicBundle(alice), pkt0);
    encapCalls.splice(0, encapCalls.length);
    await expect(createReturnReceipt(bobSession, opened, { nextLocalKemSeed: new Uint8Array(3) })).rejects.toThrow();
    const [encap] = encapCalls;
    expect(encap && isZero(encap.sharedSecret)).toBe(true);
    expect(bobSession.epoch).toBe(0);

    const receipt = await createReturnReceipt(bobSession, opened);
    await expect(applyReturnReceipt(aliceSession, receipt, { nextLocalKemSeed: new Uint8Array(3) })).rejects.toThrow();
    expect(aliceSession.epoch).toBe(0);
    await applyReturnReceipt(aliceSession, receipt);
    expect(aliceSession.epoch).toBe(1);
  });
});
