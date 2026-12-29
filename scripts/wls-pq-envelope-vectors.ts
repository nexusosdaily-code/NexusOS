/**
 * Known-answer test vectors for `WLS_PQ_ENVELOPE/1`.
 *
 * Specification: docs/wls-pq-envelope-v1-spec.md
 * Committed vectors: docs/wls-pq-envelope-v1-vectors.json
 *
 * The generator drives the LIVE implementation in shared/wls-pq-envelope.ts with
 * fixed, labelled synthetic seeds (never real keys) and, in parallel, re-derives
 * every documented value independently from the specification using Node's own
 * HKDF-SHA256 and AES-256-GCM. Any disagreement between the two throws, so the
 * committed file only ever contains values on which the specification and the
 * live code agree byte for byte.
 *
 * ML-DSA-65 signing (hedged) and AES-GCM IV generation draw from the platform RNG.
 * For reproducibility the generator temporarily replaces
 * `globalThis.crypto.getRandomValues` with a documented deterministic stream and
 * records every draw. This is a test harness only; it does not change the library.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/wls-pq-envelope-vectors.ts --check
 *   node node_modules/tsx/dist/cli.mjs scripts/wls-pq-envelope-vectors.ts --write
 */
import { createDecipheriv, createHash, hkdfSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import {
  MAX_PQ_RATCHET_SKIP,
  WLS_PQ_AAD_DOMAIN,
  WLS_PQ_ENVELOPE_SCHEMA,
  WLS_PQ_ENVELOPE_SIGN_DOMAIN,
  WLS_PQ_HKDF_CHAIN_STEP_INFO,
  WLS_PQ_HKDF_H_LANE_INFO,
  WLS_PQ_HKDF_MSG_KEY_INFO,
  WLS_PQ_HKDF_ROOT_INFO,
  WLS_PQ_HKDF_ROTATE_INFO,
  WLS_PQ_HKDF_SEND_CHAIN_INFO,
  WLS_PQ_HKDF_TRANSCRIPT_INFO,
  WLS_PQ_HKDF_V_LANE_INFO,
  WLS_PQ_KEM_SEED_INFO,
  WLS_PQ_RECEIPT_SIGN_DOMAIN,
  WLS_PQ_TRANSCRIPT_DOMAIN,
  acceptPqRatchetSession,
  applyReturnReceipt,
  createPqRatchetInitiator,
  createReturnReceipt,
  generatePqDeviceIdentity,
  generatePqSessionPrekey,
  openForwardPacket,
  openPqEnvelope,
  sealForwardPacket,
  sealPqEnvelope,
  toPqPublicBundle,
  verifyPqEnvelopeOuter,
  verifyPqReturnReceiptOffline,
  type SignedPqEnvelope,
  type SignedPqReturnReceipt,
  type WlsCoordinate,
} from "../shared/wls-pq-envelope";

export const PQ_VECTORS_PATH = fileURLToPath(new URL("../docs/wls-pq-envelope-v1-vectors.json", import.meta.url));
export const PQ_VECTORS_FORMAT = "WLS_PQ_ENVELOPE/1-KAT/1";
const SEED_LABEL_PREFIX = "WLS-PQ-ENVELOPE-V1-KAT-SEED:";
const RNG_LABEL = "WLS-PQ-ENVELOPE-V1-KAT-RNG";

const utf8 = new TextEncoder();

// ---------------------------------------------------------------------------
// Independent helpers (deliberately NOT imported from the library under test)
// ---------------------------------------------------------------------------

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const unhex = (h: string): Uint8Array => new Uint8Array(Buffer.from(h, "hex"));
const sha256 = (b: Uint8Array | string): Uint8Array =>
  new Uint8Array(createHash("sha256").update(typeof b === "string" ? utf8.encode(b) : b).digest());
const u32be = (n: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
};
const concat = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));

/** SHA-256 counter-mode expansion of a label: SHA-256(label || u32be(0)) || SHA-256(label || u32be(1)) || ... */
function expand(label: string, length: number): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (let i = 0; blocks.length * 32 < length; i++) blocks.push(sha256(concat(utf8.encode(label), u32be(i))));
  return concat(...blocks).slice(0, length);
}

/** Labelled synthetic seed. Never a real key. */
const seed = (name: string, length: number): Uint8Array => expand(`${SEED_LABEL_PREFIX}${name}`, length);

/** Canonical JSON per spec §3: JSON.stringify with object keys sorted recursively by UTF-16 code units. */
function canonical(value: unknown): string {
  const order = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(order);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
          .map((k) => [k, order((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(order(value));
}

function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, length = 32): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", ikm, salt, utf8.encode(info), length));
}

function gcmOpen(key: Uint8Array, ivHex: string, ciphertextHex: string, aad: Uint8Array): Uint8Array {
  const ct = Buffer.from(ciphertextHex, "hex");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAAD(aad);
  decipher.setAuthTag(ct.subarray(ct.length - 16));
  return new Uint8Array(Buffer.concat([decipher.update(ct.subarray(0, ct.length - 16)), decipher.final()]));
}

function expectEqual(label: string, actual: unknown, expected: unknown): void {
  const a = actual instanceof Uint8Array ? hex(actual) : actual;
  const e = expected instanceof Uint8Array ? hex(expected) : expected;
  if (canonical(a) !== canonical(e)) {
    throw new Error(`Specification and live code disagree: ${label}\n  live: ${canonical(a)}\n  spec: ${canonical(e)}`);
  }
}

function expectZeroed(label: string, buf: Uint8Array): void {
  if (!buf.every((b) => b === 0)) throw new Error(`Expected best-effort erasure of ${label}, but it is not zeroed.`);
}

// --- Spec derivations (spec §5, §6, §7) ------------------------------------

function laneSalt(p: { sessionId: string; epoch: number; counter: number; wdm: number; oam: number; dir: string }): string {
  return canonical([WLS_PQ_ENVELOPE_SCHEMA, p.sessionId, p.epoch, p.counter, p.wdm, p.oam, p.dir]);
}

function laneAad(
  lane: "H" | "V",
  env: SignedPqEnvelope,
  laneCoordinate: WlsCoordinate,
  vLaneCommitment: { ivHex: string; ciphertextHex: string } | null,
): string {
  return canonical([
    WLS_PQ_AAD_DOMAIN,
    WLS_PQ_ENVELOPE_SCHEMA,
    lane,
    env.mode,
    env.sessionId,
    env.epoch,
    env.counter,
    env.fromAddress,
    env.toAddress,
    env.recipientKemKeyId,
    env.kemCiphertextHex,
    env.coordinate,
    laneCoordinate,
    vLaneCommitment,
  ]);
}

/** Opens both lanes of a live envelope purely from the specification. */
function specOpen(env: SignedPqEnvelope, frameKey: Uint8Array) {
  const salt = laneSalt({
    sessionId: env.sessionId,
    epoch: env.epoch,
    counter: env.counter,
    wdm: env.coordinate.wdm,
    oam: env.coordinate.oam,
    dir: env.coordinate.dir,
  });
  const hKey = hkdf(frameKey, utf8.encode(salt), WLS_PQ_HKDF_H_LANE_INFO);
  const vKey = hkdf(frameKey, utf8.encode(salt), WLS_PQ_HKDF_V_LANE_INFO);
  const vAad = laneAad("V", env, env.vLane.coord, null);
  const hAad = laneAad("H", env, env.hLane.coord, { ivHex: env.vLane.ivHex, ciphertextHex: env.vLane.ciphertextHex });
  const vPlain = gcmOpen(vKey, env.vLane.ivHex, env.vLane.ciphertextHex, utf8.encode(vAad));
  const hPlain = gcmOpen(hKey, env.hLane.ivHex, env.hLane.ciphertextHex, utf8.encode(hAad));
  const vText = Buffer.from(vPlain).toString("utf8");
  const meta = JSON.parse(vText) as { payloadSha256: string };
  expectEqual("V-lane metadata is canonical JSON", vText, canonical(meta));
  expectEqual("payloadSha256 commits to the H-lane plaintext", meta.payloadSha256, hex(sha256(hPlain)));
  return { salt, hKey, vKey, vAad, hAad, vText, hPlain };
}

function unsignedEnvelope(env: SignedPqEnvelope): Record<string, unknown> {
  const { envelopeId: _id, signature: _sig, ...rest } = env;
  return rest;
}

function unsignedReceipt(r: SignedPqReturnReceipt): Record<string, unknown> {
  const { receiptId: _id, signature: _sig, ...rest } = r;
  return rest;
}

function checkSignedEnvelope(label: string, env: SignedPqEnvelope): { signingSha256: string } {
  const signing = canonical([WLS_PQ_ENVELOPE_SIGN_DOMAIN, unsignedEnvelope(env)]);
  expectEqual(`${label}: envelopeId = SHA-256(canonical signing string)`, env.envelopeId, hex(sha256(signing)));
  if (!ml_dsa65.verify(unhex(env.signature), utf8.encode(signing), unhex(env.senderPublicKey))) {
    throw new Error(`${label}: ML-DSA-65 signature does not verify over the documented signing bytes.`);
  }
  return { signingSha256: hex(sha256(signing)) };
}

// ---------------------------------------------------------------------------
// Deterministic RNG harness
// ---------------------------------------------------------------------------

interface RngDraw {
  index: number;
  purpose: string;
  bytes: number;
  hex: string;
}

function installDeterministicRng() {
  const target = globalThis.crypto as Crypto & { getRandomValues: Crypto["getRandomValues"] };
  const hadOwn = Object.prototype.hasOwnProperty.call(target, "getRandomValues");
  const original = target.getRandomValues;
  const draws: RngDraw[] = [];
  let purpose = "unlabelled";
  let block = 0;
  let pool = new Uint8Array(0);
  const take = (n: number): Uint8Array => {
    while (pool.length < n) pool = concat(pool, sha256(concat(utf8.encode(RNG_LABEL), u32be(block++))));
    const out = pool.slice(0, n);
    pool = pool.slice(n);
    return out;
  };
  Object.defineProperty(target, "getRandomValues", {
    configurable: true,
    writable: true,
    value: <T extends ArrayBufferView | null>(array: T): T => {
      if (!array) return array;
      const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      const bytes = take(view.length);
      view.set(bytes);
      draws.push({ index: draws.length, purpose, bytes: bytes.length, hex: hex(bytes) });
      return array;
    },
  });
  return {
    draws,
    label(p: string) {
      purpose = p;
    },
    restore() {
      if (hadOwn) Object.defineProperty(target, "getRandomValues", { configurable: true, writable: true, value: original });
      else delete (target as unknown as Record<string, unknown>).getRandomValues;
    },
  };
}

// ---------------------------------------------------------------------------
// Vector generation
// ---------------------------------------------------------------------------

const CREATED_AT = "2026-12-09T00:00:00.000Z";
const ONESHOT_SESSION_ID = hex(seed("oneshot-session-id", 16));
const RATCHET_SESSION_ID = hex(seed("ratchet-session-id", 16));

export async function generatePqEnvelopeVectors(): Promise<Record<string, unknown>> {
  const rng = installDeterministicRng();
  try {
    const seeds = {
      aliceSigningSeed: seed("alice-signing", 32),
      bobSigningSeed: seed("bob-signing", 32),
      bobPrekeyKemSeed: seed("bob-prekey-kem", 64),
      oneshotEncapsulationM: seed("oneshot-encapsulation", 32),
      ratchetEncapsulationM: seed("ratchet-encapsulation", 32),
      aliceEpoch0EphemeralKemSeed: seed("alice-epoch0-ephemeral-kem", 64),
      rotationEncapsulationM: seed("rotation-encapsulation", 32),
      bobEpoch1KemSeed: seed("bob-epoch1-kem", 64),
      aliceEpoch1EphemeralKemSeed: seed("alice-epoch1-ephemeral-kem", 64),
      rotation2EncapsulationM: seed("rotation2-encapsulation", 32),
      bobEpoch2KemSeed: seed("bob-epoch2-kem", 64),
      aliceEpoch2EphemeralKemSeed: seed("alice-epoch2-ephemeral-kem", 64),
    };

    // --- Identities -------------------------------------------------------
    rng.label("alice bundle ML-DSA-65 signature rnd");
    const alice = await generatePqDeviceIdentity({ signingSeed: seeds.aliceSigningSeed, createdAt: CREATED_AT });
    rng.label("bob bundle ML-DSA-65 signature rnd");
    const bob = await generatePqDeviceIdentity({ signingSeed: seeds.bobSigningSeed, createdAt: CREATED_AT });
    for (const [name, who, s] of [
      ["alice", alice, seeds.aliceSigningSeed],
      ["bob", bob, seeds.bobSigningSeed],
    ] as const) {
      const kemSeed = hkdf(s, utf8.encode(who.address), WLS_PQ_KEM_SEED_INFO, 64);
      expectEqual(`${name} ML-KEM-768 public key from HKDF-derived seed`, who.kemPublicKey, hex(ml_kem768.keygen(kemSeed).publicKey));
      expectEqual(`${name} kemKeyId`, who.kemKeyId, hex(sha256(who.kemPublicKey)));
    }

    // --- One-shot envelope (lane keys, AAD, complete envelope) ------------
    const oneshotPlaintext = "WLS_PQ_ENVELOPE/1 known-answer one-shot payload (synthetic).";
    const oneshotCoordinate: WlsCoordinate = { wdm: 128, oam: 17, pol: "H", dir: "+k" };
    rng.label("one-shot: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const oneshot = await sealPqEnvelope(
      {
        plaintext: oneshotPlaintext,
        recipient: toPqPublicBundle(bob),
        coordinate: oneshotCoordinate,
        contentType: "text/plain; charset=utf-8",
        memoTag: "kat-oneshot",
        sessionId: ONESHOT_SESSION_ID,
        createdAt: CREATED_AT,
        kemSeed: seeds.oneshotEncapsulationM,
      },
      alice,
    );
    const oneshotEncap = ml_kem768.encapsulate(unhex(bob.kemPublicKey), seeds.oneshotEncapsulationM);
    expectEqual("one-shot KEM ciphertext", oneshot.kemCiphertextHex, hex(oneshotEncap.cipherText));
    expectEqual(
      "one-shot shared secret via recipient decapsulation",
      ml_kem768.decapsulate(unhex(oneshot.kemCiphertextHex!), unhex(bob.kemSecretKey)),
      oneshotEncap.sharedSecret,
    );
    const oneshotSpec = specOpen(oneshot, oneshotEncap.sharedSecret);
    expectEqual("one-shot H-lane plaintext", Buffer.from(oneshotSpec.hPlain).toString("utf8"), oneshotPlaintext);
    const oneshotSig = checkSignedEnvelope("one-shot", oneshot);
    await verifyPqEnvelopeOuter(oneshot);
    const oneshotOpened = await openPqEnvelope(oneshot, bob);
    expectEqual("live openPqEnvelope plaintext", oneshotOpened.plaintext, oneshotPlaintext);

    // --- Ratchet bootstrap and one +k chain step ---------------------------
    rng.label("bob prekey ML-DSA-65 signature rnd");
    const bobPrekey = await generatePqSessionPrekey(bob, { kemSeed: seeds.bobPrekeyKemSeed, createdAt: CREATED_AT });
    const aliceSession = await createPqRatchetInitiator(alice, toPqPublicBundle(bob), bobPrekey.publicPrekey, {
      sessionId: RATCHET_SESSION_ID,
      baseWdm: 77,
      baseOam: 19,
      kemSeed: seeds.ratchetEncapsulationM,
      ephemeralKemSeed: seeds.aliceEpoch0EphemeralKemSeed,
    });
    const ratchetSalt = utf8.encode(RATCHET_SESSION_ID);
    const bootstrapEncap = ml_kem768.encapsulate(unhex(bobPrekey.publicPrekey.kemPublicKey), seeds.ratchetEncapsulationM);
    const rootKey0 = hkdf(bootstrapEncap.sharedSecret, ratchetSalt, `${WLS_PQ_HKDF_ROOT_INFO}:0`);
    const chainKey0 = hkdf(bootstrapEncap.sharedSecret, ratchetSalt, `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:0`);
    expectEqual("initiator rootKey (epoch 0)", aliceSession.rootKey, rootKey0);
    expectEqual("initiator sendChainKey (epoch 0, counter 0)", aliceSession.sendChainKey, chainKey0);
    const aliceEph0 = ml_kem768.keygen(seeds.aliceEpoch0EphemeralKemSeed);
    expectEqual("initiator epoch-0 ephemeral KEM public key", aliceSession.localKemPublicKey, hex(aliceEph0.publicKey));

    const chainKeyBufferBeforeStep = aliceSession.sendChainKey!;
    const messageKey00 = hkdf(chainKey0, ratchetSalt, `${WLS_PQ_HKDF_MSG_KEY_INFO}:0:0`);
    const nextChainKey00 = hkdf(chainKey0, ratchetSalt, `${WLS_PQ_HKDF_CHAIN_STEP_INFO}:0:0`);
    const packet0Plaintext = "WLS_PQ_ENVELOPE/1 known-answer ratchet packet 0 (synthetic).";
    rng.label("ratchet packet 0: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const packet0 = await sealForwardPacket(aliceSession, packet0Plaintext, {
      contentType: "text/plain; charset=utf-8",
      memoTag: "kat-ratchet-0",
      createdAt: CREATED_AT,
    });
    expectZeroed("consumed epoch-0 counter-0 chain key", chainKeyBufferBeforeStep);
    expectEqual("initiator next chain key after +k step", aliceSession.sendChainKey, nextChainKey00);
    expectEqual("packet 0 carries bootstrap KEM ciphertext", packet0.kemCiphertextHex, hex(bootstrapEncap.cipherText));
    const packet0Spec = specOpen(packet0, messageKey00);
    expectEqual("packet 0 plaintext", Buffer.from(packet0Spec.hPlain).toString("utf8"), packet0Plaintext);
    const packet0Sig = checkSignedEnvelope("ratchet packet 0", packet0);

    const { session: bobSession, opened: opened0 } = await acceptPqRatchetSession(
      bob,
      bobPrekey,
      toPqPublicBundle(alice),
      packet0,
    );
    expectZeroed("consumed single-use prekey secret", bobPrekey.kemSecretKeyBytes);
    expectEqual("responder rootKey (epoch 0)", bobSession.rootKey, rootKey0);
    expectEqual("responder recvChainKey after packet 0", bobSession.recvChainKey, nextChainKey00);

    // --- One -k receipt and epoch rotation ---------------------------------
    const oldRootBuffer = bobSession.rootKey;
    const rotationEncap = ml_kem768.encapsulate(aliceEph0.publicKey, seeds.rotationEncapsulationM);
    const rotationIkm = concat(rootKey0, rotationEncap.sharedSecret);
    const rootKey1 = hkdf(rotationIkm, ratchetSalt, `${WLS_PQ_HKDF_ROTATE_INFO}:1`);
    const chainKey1 = hkdf(rotationIkm, ratchetSalt, `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:1`);
    rng.label("receipt: ML-DSA-65 receipt signature rnd");
    const receipt = await createReturnReceipt(bobSession, opened0, {
      receivedAt: CREATED_AT,
      rotationKemSeed: seeds.rotationEncapsulationM,
      nextLocalKemSeed: seeds.bobEpoch1KemSeed,
      // Kept in the pre-§7.6 (legacy) shape so this section stays byte-identical.
      legacyOmitTranscriptConfirmation: true,
    });
    expectZeroed("responder epoch-0 rootKey after rotation", oldRootBuffer);
    expectEqual("receipt rotation ciphertext", receipt.rotationKemCiphertextHex, hex(rotationEncap.cipherText));
    expectEqual(
      "rotation shared secret via initiator decapsulation",
      ml_kem768.decapsulate(rotationEncap.cipherText, aliceEph0.secretKey),
      rotationEncap.sharedSecret,
    );
    expectEqual(
      "receipt responderNextKemPublicKey",
      receipt.responderNextKemPublicKey,
      hex(ml_kem768.keygen(seeds.bobEpoch1KemSeed).publicKey),
    );
    expectEqual("responder rootKey (epoch 1)", bobSession.rootKey, rootKey1);
    expectEqual("responder recvChainKey (epoch 1)", bobSession.recvChainKey, chainKey1);
    const receiptSigning = canonical([WLS_PQ_RECEIPT_SIGN_DOMAIN, unsignedReceipt(receipt)]);
    expectEqual("receiptId = SHA-256(canonical signing string)", receipt.receiptId, hex(sha256(receiptSigning)));
    if (!ml_dsa65.verify(unhex(receipt.signature), utf8.encode(receiptSigning), unhex(receipt.senderPublicKey))) {
      throw new Error("Receipt ML-DSA-65 signature does not verify over the documented signing bytes.");
    }
    await verifyPqReturnReceiptOffline(receipt);

    const aliceRootBufferBefore = aliceSession.rootKey;
    const legacyApplied = await applyReturnReceipt(aliceSession, receipt, {
      nextLocalKemSeed: seeds.aliceEpoch1EphemeralKemSeed,
      allowUnconfirmedLegacyReceipt: true,
    });
    expectEqual("legacy receipt is marked unconfirmed", legacyApplied.transcriptStatus, "unconfirmed");
    const initiatorEpoch1EphemeralKemPublicKey = aliceSession.localKemPublicKey;
    expectZeroed("initiator epoch-0 rootKey after rotation", aliceRootBufferBefore);
    expectEqual("initiator rootKey (epoch 1)", aliceSession.rootKey, rootKey1);
    expectEqual("initiator sendChainKey (epoch 1)", aliceSession.sendChainKey, chainKey1);
    expectEqual(
      "initiator epoch-1 ephemeral KEM public key",
      aliceSession.localKemPublicKey,
      hex(ml_kem768.keygen(seeds.aliceEpoch1EphemeralKemSeed).publicKey),
    );

    // --- Epoch 1: two +k frames, then a confirmed -k receipt (spec §7.6) ----
    rng.label("epoch-1 packet 0: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const e1p0 = await sealForwardPacket(aliceSession, "WLS_PQ_ENVELOPE/1 known-answer epoch-1 packet 0 (synthetic).", {
      contentType: "text/plain; charset=utf-8",
      memoTag: "kat-transcript-0",
      createdAt: CREATED_AT,
    });
    rng.label("epoch-1 packet 1: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const e1p1 = await sealForwardPacket(aliceSession, "WLS_PQ_ENVELOPE/1 known-answer epoch-1 packet 1 (synthetic).", {
      contentType: "text/plain; charset=utf-8",
      memoTag: "kat-transcript-1",
      createdAt: CREATED_AT,
    });
    await openForwardPacket(bobSession, e1p0);
    const openedE1p1 = await openForwardPacket(bobSession, e1p1);
    const transcriptIds = [e1p0.envelopeId, e1p1.envelopeId];
    const transcriptListUtf8 = canonical([WLS_PQ_TRANSCRIPT_DOMAIN, transcriptIds]);
    const transcriptDigest = hex(sha256(transcriptListUtf8));
    const confirmCoordinate: WlsCoordinate = { wdm: e1p1.coordinate.wdm, oam: e1p1.coordinate.oam, pol: "V", dir: "-k" };
    const transcriptInfo = canonical([
      WLS_PQ_HKDF_TRANSCRIPT_INFO,
      RATCHET_SESSION_ID,
      1,
      confirmCoordinate,
      bob.address,
      alice.address,
      transcriptIds.length,
      transcriptDigest,
    ]);
    const transcriptConfirmation = hex(hkdf(rootKey1, ratchetSalt, transcriptInfo));
    rng.label("confirmed receipt: ML-DSA-65 receipt signature rnd");
    const confirmedReceipt = await createReturnReceipt(bobSession, openedE1p1, {
      receivedAt: CREATED_AT,
      rotationKemSeed: seeds.rotation2EncapsulationM,
      nextLocalKemSeed: seeds.bobEpoch2KemSeed,
    });
    expectEqual("receipt transcriptConfirmation", confirmedReceipt.transcriptConfirmation, transcriptConfirmation);
    const confirmedSigning = canonical([WLS_PQ_RECEIPT_SIGN_DOMAIN, unsignedReceipt(confirmedReceipt)]);
    expectEqual("confirmed receiptId = SHA-256(canonical signing string)", confirmedReceipt.receiptId, hex(sha256(confirmedSigning)));
    if (!ml_dsa65.verify(unhex(confirmedReceipt.signature), utf8.encode(confirmedSigning), unhex(confirmedReceipt.senderPublicKey))) {
      throw new Error("Confirmed receipt ML-DSA-65 signature does not cover the documented signing bytes.");
    }
    const offlineConfirmed = await verifyPqReturnReceiptOffline(confirmedReceipt);
    expectEqual("offline verifier reports the confirmation", offlineConfirmed.transcriptConfirmation, transcriptConfirmation);
    const confirmedApplied = await applyReturnReceipt(aliceSession, confirmedReceipt, {
      nextLocalKemSeed: seeds.aliceEpoch2EphemeralKemSeed,
    });
    expectEqual("initiator transcript status", confirmedApplied.transcriptStatus, "confirmed");
    expectEqual("initiator epoch after confirmed receipt", aliceSession.epoch, 2);

    const laneVector = (env: SignedPqEnvelope, spec: ReturnType<typeof specOpen>, frameKey: Uint8Array) => ({
      frameKeyMaterialHex: hex(frameKey),
      saltUtf8: spec.salt,
      saltHex: hex(utf8.encode(spec.salt)),
      hLaneInfo: WLS_PQ_HKDF_H_LANE_INFO,
      vLaneInfo: WLS_PQ_HKDF_V_LANE_INFO,
      hLaneKeyHex: hex(spec.hKey),
      vLaneKeyHex: hex(spec.vKey),
      vLaneAadUtf8: spec.vAad,
      vLaneAadHex: hex(utf8.encode(spec.vAad)),
      hLaneAadUtf8: spec.hAad,
      hLaneAadHex: hex(utf8.encode(spec.hAad)),
      vLanePlaintextUtf8: spec.vText,
      hLanePlaintextHex: hex(spec.hPlain),
      envelopeId: env.envelopeId,
    });

    return {
      format: PQ_VECTORS_FORMAT,
      schema: WLS_PQ_ENVELOPE_SCHEMA,
      specification: "docs/wls-pq-envelope-v1-spec.md",
      notice:
        "Synthetic known-answer vectors. Every seed is derived from a public label; none of these keys protect anything. Regenerated and compared byte for byte by scripts/wls-pq-envelope-vectors.test.ts.",
      constants: {
        maxRatchetSkip: MAX_PQ_RATCHET_SKIP,
        hkdfInfo: {
          kemSeed: WLS_PQ_KEM_SEED_INFO,
          root: WLS_PQ_HKDF_ROOT_INFO,
          sendChain: WLS_PQ_HKDF_SEND_CHAIN_INFO,
          hLane: WLS_PQ_HKDF_H_LANE_INFO,
          vLane: WLS_PQ_HKDF_V_LANE_INFO,
          messageKey: WLS_PQ_HKDF_MSG_KEY_INFO,
          chainStep: WLS_PQ_HKDF_CHAIN_STEP_INFO,
          rotate: WLS_PQ_HKDF_ROTATE_INFO,
          transcriptConfirm: WLS_PQ_HKDF_TRANSCRIPT_INFO,
        },
        transcriptDomain: WLS_PQ_TRANSCRIPT_DOMAIN,
        aadDomain: WLS_PQ_AAD_DOMAIN,
        envelopeSignDomain: WLS_PQ_ENVELOPE_SIGN_DOMAIN,
        receiptSignDomain: WLS_PQ_RECEIPT_SIGN_DOMAIN,
      },
      seeds: {
        derivation: `first N bytes of SHA-256(UTF8("${SEED_LABEL_PREFIX}" + name) || u32be(0)) || SHA-256(... || u32be(1)) || ...`,
        createdAt: CREATED_AT,
        oneshotSessionId: ONESHOT_SESSION_ID,
        ratchetSessionId: RATCHET_SESSION_ID,
        ...Object.fromEntries(Object.entries(seeds).map(([k, v]) => [`${k}Hex`, hex(v)])),
      },
      deterministicRng: {
        derivation: `stream = SHA-256(UTF8("${RNG_LABEL}") || u32be(0)) || SHA-256(... || u32be(1)) || ...; each getRandomValues call consumes the next bytes`,
        draws: rng.draws,
      },
      identities: Object.fromEntries(
        (
          [
            ["alice", alice],
            ["bob", bob],
          ] as const
        ).map(([name, id]) => [
          name,
          {
            address: id.address,
            signerKeyId: id.signerKeyId,
            kemKeyId: id.kemKeyId,
            publicKey: id.publicKey,
            kemPublicKey: id.kemPublicKey,
            bundleSignature: id.bundleSignature,
          },
        ]),
      ),
      laneKeyDerivationAndAad: {
        description: "One-shot envelope: lane keys from the ML-KEM-768 shared secret, and the exact AAD bytes of both lanes.",
        ...laneVector(oneshot, oneshotSpec, oneshotEncap.sharedSecret),
      },
      chainStep: {
        description: "Epoch-0 bootstrap from the single-use prekey, then one +k chain step (counter 0).",
        sessionId: RATCHET_SESSION_ID,
        saltUtf8: RATCHET_SESSION_ID,
        prekeyKemPublicKey: bobPrekey.publicPrekey.kemPublicKey,
        prekeySignature: bobPrekey.publicPrekey.signature,
        bootstrapKemCiphertextHex: hex(bootstrapEncap.cipherText),
        bootstrapSharedSecretHex: hex(bootstrapEncap.sharedSecret),
        rootKeyInfo: `${WLS_PQ_HKDF_ROOT_INFO}:0`,
        rootKey0Hex: hex(rootKey0),
        chainKeyInfo: `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:0`,
        chainKey0Hex: hex(chainKey0),
        messageKeyInfo: `${WLS_PQ_HKDF_MSG_KEY_INFO}:0:0`,
        messageKeyHex: hex(messageKey00),
        nextChainKeyInfo: `${WLS_PQ_HKDF_CHAIN_STEP_INFO}:0:0`,
        nextChainKeyHex: hex(nextChainKey00),
        initiatorEphemeralKemPublicKey: hex(aliceEph0.publicKey),
        packet0Lanes: laneVector(packet0, packet0Spec, messageKey00),
        packet0SigningStringSha256: packet0Sig.signingSha256,
        packet0,
      },
      epochRotation: {
        description: "One -k receipt (V/-k) from the responder, rotating both sessions from epoch 0 to epoch 1.",
        oldRootKeyHex: hex(rootKey0),
        rotationKemCiphertextHex: hex(rotationEncap.cipherText),
        rotationSharedSecretHex: hex(rotationEncap.sharedSecret),
        ikmHex: hex(rotationIkm),
        rootKeyInfo: `${WLS_PQ_HKDF_ROTATE_INFO}:1`,
        newRootKeyHex: hex(rootKey1),
        chainKeyInfo: `${WLS_PQ_HKDF_SEND_CHAIN_INFO}:1`,
        newChainKeyHex: hex(chainKey1),
        responderNextKemPublicKey: receipt.responderNextKemPublicKey,
        initiatorEpoch1EphemeralKemPublicKey,
        receiptSigningStringSha256: hex(sha256(receiptSigning)),
        receipt,
      },
      transcriptConfirmation: {
        description:
          "Epoch 1: two +k frames accepted by the responder, then a -k receipt carrying the signed transcript confirmation (spec §7.6). The epochRotation receipt above is the older shape without it.",
        epochRootKeyHex: hex(rootKey1),
        saltUtf8: RATCHET_SESSION_ID,
        envelopeIds: transcriptIds,
        transcriptListUtf8,
        transcriptDigestHex: transcriptDigest,
        infoUtf8: transcriptInfo,
        transcriptConfirmationHex: transcriptConfirmation,
        receiptSigningStringSha256: hex(sha256(confirmedSigning)),
        packets: [e1p0, e1p1],
        receipt: confirmedReceipt,
      },
      oneshotEnvelope: {
        description: "A complete signed one-shot WLS_PQ_ENVELOPE/1 (H/+k payload lane, V/+k metadata lane).",
        plaintextUtf8: oneshotPlaintext,
        signingStringSha256: oneshotSig.signingSha256,
        envelope: oneshot,
      },
    };
  } finally {
    rng.restore();
  }
}

export function serializePqEnvelopeVectors(vectors: unknown): string {
  return `${JSON.stringify(vectors, null, 2)}\n`;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const mode = process.argv[2];
  if (mode !== "--write" && mode !== "--check") {
    console.error("Usage: wls-pq-envelope-vectors.ts --write|--check");
    process.exit(2);
  }
  const text = serializePqEnvelopeVectors(await generatePqEnvelopeVectors());
  if (mode === "--write") {
    writeFileSync(PQ_VECTORS_PATH, text);
    console.log(`Wrote ${PQ_VECTORS_PATH} (SHA-256 ${hex(sha256(text))})`);
  } else if (readFileSync(PQ_VECTORS_PATH, "utf8") !== text) {
    console.error("Committed PQ envelope vectors differ from the live implementation.");
    process.exit(1);
  } else {
    console.log("PQ envelope vectors match the live implementation.");
  }
}
