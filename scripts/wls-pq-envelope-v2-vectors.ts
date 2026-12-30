/**
 * Known-answer test vectors for `WLS_PQ_ENVELOPE/2`.
 *
 * Specification: docs/wls-pq-envelope-v2-spec.md
 * Committed vectors: docs/wls-pq-envelope-v2-vectors.json
 *
 * Same method as the v1 generator: drive the LIVE implementation in
 * shared/wls-pq-envelope-v2.ts with labelled synthetic seeds and, in parallel,
 * re-derive every documented value from the specification using Node's own
 * HKDF-SHA256, AES-256-GCM and base64url. Any disagreement throws. X-Wing itself is
 * checked separately against the draft-09 vectors (docs/xwing-draft-09-vectors.json).
 *
 * The deterministic RNG override exists only in this harness.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/wls-pq-envelope-v2-vectors.ts --check
 *   node node_modules/tsx/dist/cli.mjs scripts/wls-pq-envelope-v2-vectors.ts --write
 */
import { createDecipheriv, createHash, hkdfSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { XWing } from "@noble/post-quantum/hybrid.js";
import {
  WLS_PQ_ENVELOPE_V2_SCHEMA,
  WLS_PQ_V2_AAD_DOMAIN,
  WLS_PQ_V2_BUNDLE_SIGN_DOMAIN,
  WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN,
  WLS_PQ_V2_HKDF_CHAIN_INFO,
  WLS_PQ_V2_HKDF_CHAIN_STEP_INFO,
  WLS_PQ_V2_HKDF_H_LANE_INFO,
  WLS_PQ_V2_HKDF_MSG_KEY_INFO,
  WLS_PQ_V2_HKDF_ROOT_INFO,
  WLS_PQ_V2_HKDF_ROTATE_INFO,
  WLS_PQ_V2_HKDF_TRANSCRIPT_INFO,
  WLS_PQ_V2_HKDF_V_LANE_INFO,
  WLS_PQ_V2_KEM_SCHEME,
  WLS_PQ_V2_KEM_SEED_INFO,
  WLS_PQ_V2_PREKEY_SIGN_DOMAIN,
  WLS_PQ_V2_RECEIPT_SIGN_DOMAIN,
  WLS_PQ_V2_TRANSCRIPT_DOMAIN,
  XWING_DRAFT,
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
  toPqV2PublicBundle,
  verifyPqV2EnvelopeOuter,
  verifyPqV2PublicBundle,
  verifyPqV2ReturnReceiptOffline,
  type SignedPqV2Envelope,
  type SignedPqV2ReturnReceipt,
} from "../shared/wls-pq-envelope-v2";
import type { WlsCoordinate } from "../shared/wls-pq-envelope";

export const PQ_V2_VECTORS_PATH = fileURLToPath(new URL("../docs/wls-pq-envelope-v2-vectors.json", import.meta.url));
export const PQ_V2_VECTORS_FORMAT = "WLS_PQ_ENVELOPE/2-KAT/1";
const SEED_LABEL_PREFIX = "WLS-PQ-ENVELOPE-V2-KAT-SEED:";
const RNG_LABEL = "WLS-PQ-ENVELOPE-V2-KAT-RNG";

const utf8 = new TextEncoder();

// --- Independent helpers (not imported from the library under test) ---------

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
const unb64u = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64url"));
const sha256 = (b: Uint8Array | string): Uint8Array =>
  new Uint8Array(createHash("sha256").update(typeof b === "string" ? utf8.encode(b) : b).digest());
const u32be = (n: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
};
const concat = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));

function expand(label: string, length: number): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (let i = 0; blocks.length * 32 < length; i++) blocks.push(sha256(concat(utf8.encode(label), u32be(i))));
  return concat(...blocks).slice(0, length);
}

const seed = (name: string, length: number): Uint8Array => expand(`${SEED_LABEL_PREFIX}${name}`, length);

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

function gcmOpen(key: Uint8Array, iv: string, ciphertext: string, aad: Uint8Array): Uint8Array {
  const ct = Buffer.from(ciphertext, "base64url");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAAD(aad);
  d.setAuthTag(ct.subarray(ct.length - 16));
  return new Uint8Array(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]));
}

function expectEqual(label: string, actual: unknown, expected: unknown): void {
  const a = actual instanceof Uint8Array ? hex(actual) : actual;
  const e = expected instanceof Uint8Array ? hex(expected) : expected;
  if (canonical(a) !== canonical(e)) {
    throw new Error(`Specification and live code disagree: ${label}\n  live: ${canonical(a)}\n  spec: ${canonical(e)}`);
  }
}

/** Spec §5: coordinate-bound HKDF info. */
const boundInfo = (label: string, epoch: number, counter: number | null, c: WlsCoordinate) =>
  canonical([label, epoch, counter, c]);

function laneSalt(env: SignedPqV2Envelope): string {
  const c = env.coordinate;
  return canonical([WLS_PQ_ENVELOPE_V2_SCHEMA, env.sessionId, env.epoch, env.counter, c.wdm, c.oam, c.dir]);
}

function laneAad(lane: "H" | "V", env: SignedPqV2Envelope, commit: { iv: string; ciphertext: string } | null): string {
  return canonical([
    WLS_PQ_V2_AAD_DOMAIN, WLS_PQ_ENVELOPE_V2_SCHEMA, lane, env.mode, env.sessionId, env.epoch, env.counter,
    env.fromAddress, env.toAddress, env.recipientKemKeyId, env.kemCiphertext, env.coordinate,
    lane === "V" ? env.vLane.coord : env.hLane.coord, commit,
  ]);
}

function specOpen(env: SignedPqV2Envelope, frameKey: Uint8Array) {
  const salt = laneSalt(env);
  const hKey = hkdf(frameKey, utf8.encode(salt), WLS_PQ_V2_HKDF_H_LANE_INFO);
  const vKey = hkdf(frameKey, utf8.encode(salt), WLS_PQ_V2_HKDF_V_LANE_INFO);
  const vAad = laneAad("V", env, null);
  const hAad = laneAad("H", env, { iv: env.vLane.iv, ciphertext: env.vLane.ciphertext });
  const vText = Buffer.from(gcmOpen(vKey, env.vLane.iv, env.vLane.ciphertext, utf8.encode(vAad))).toString("utf8");
  const hPlain = gcmOpen(hKey, env.hLane.iv, env.hLane.ciphertext, utf8.encode(hAad));
  const meta = JSON.parse(vText) as { payloadSha256: string; createdAt: string };
  expectEqual("V-lane metadata is canonical JSON", vText, canonical(meta));
  expectEqual("payloadSha256 commits to the H-lane plaintext", meta.payloadSha256, hex(sha256(hPlain)));
  expectEqual("V-lane createdAt equals the outer createdAt", meta.createdAt, env.createdAt);
  return { salt, hKey, vKey, vAad, hAad, vText, hPlain };
}

function checkSigned(label: string, domain: string, obj: SignedPqV2Envelope | SignedPqV2ReturnReceipt, idField: "envelopeId" | "receiptId") {
  const { signature, ...rest } = obj as unknown as Record<string, unknown> & { signature: string };
  delete rest[idField];
  const signing = canonical([domain, rest]);
  expectEqual(`${label}: ${idField} = SHA-256(canonical signing string)`, (obj as unknown as Record<string, string>)[idField], hex(sha256(signing)));
  if (!ml_dsa65.verify(unb64u(signature), utf8.encode(signing), unb64u(obj.senderPublicKey))) {
    throw new Error(`${label}: ML-DSA-65 signature does not verify over the documented signing bytes.`);
  }
  return hex(sha256(signing));
}

// --- Deterministic RNG harness ----------------------------------------------

interface RngDraw { index: number; purpose: string; bytes: number; hex: string }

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

// --- Vector generation ------------------------------------------------------

const CREATED_AT = "2026-12-09T00:00:00.000Z";
const ONESHOT_SESSION_ID = hex(seed("oneshot-session-id", 16));
const RATCHET_SESSION_ID = hex(seed("ratchet-session-id", 16));

export async function generatePqV2EnvelopeVectors(): Promise<Record<string, unknown>> {
  const rng = installDeterministicRng();
  try {
    const seeds = {
      aliceSigningSeed: seed("alice-signing", 32),
      bobSigningSeed: seed("bob-signing", 32),
      bobPrekeyXWingSeed: seed("bob-prekey-xwing", 32),
      oneshotEncapsulationSeed: seed("oneshot-encapsulation", 64),
      ratchetEncapsulationSeed: seed("ratchet-encapsulation", 64),
      aliceEpoch0EphemeralXWingSeed: seed("alice-epoch0-ephemeral-xwing", 32),
      rotationEncapsulationSeed: seed("rotation-encapsulation", 64),
      bobEpoch1XWingSeed: seed("bob-epoch1-xwing", 32),
      aliceEpoch1EphemeralXWingSeed: seed("alice-epoch1-ephemeral-xwing", 32),
    };

    // Identities
    rng.label("alice bundle ML-DSA-65 signature rnd");
    const alice = await generatePqV2DeviceIdentity({ signingSeed: seeds.aliceSigningSeed, createdAt: CREATED_AT });
    rng.label("bob bundle ML-DSA-65 signature rnd");
    const bob = await generatePqV2DeviceIdentity({ signingSeed: seeds.bobSigningSeed, createdAt: CREATED_AT });
    for (const [name, who, s] of [["alice", alice, seeds.aliceSigningSeed], ["bob", bob, seeds.bobSigningSeed]] as const) {
      const xwSeed = hkdf(s, utf8.encode(who.address), WLS_PQ_V2_KEM_SEED_INFO, 32);
      expectEqual(`${name} X-Wing secret seed`, who.kemSecretKey, b64u(xwSeed));
      expectEqual(`${name} X-Wing public key`, who.kemPublicKey, b64u(XWing.keygen(xwSeed).publicKey));
      expectEqual(`${name} kemKeyId = SHA-256(raw X-Wing public key)`, who.kemKeyId, hex(sha256(unb64u(who.kemPublicKey))));
      const { bundleSignature, ...unsignedBundle } = toPqV2PublicBundle(who);
      if (!ml_dsa65.verify(unb64u(bundleSignature), utf8.encode(canonical([WLS_PQ_V2_BUNDLE_SIGN_DOMAIN, unsignedBundle])), unb64u(who.publicKey))) {
        throw new Error(`${name}: bundle signature does not verify over the documented bytes.`);
      }
      await verifyPqV2PublicBundle(toPqV2PublicBundle(who));
    }

    // One-shot envelope
    const oneshotPlaintext = "WLS_PQ_ENVELOPE/2 known-answer one-shot payload (synthetic).";
    rng.label("one-shot: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const oneshot = await sealPqV2Envelope(
      {
        plaintext: oneshotPlaintext,
        recipient: toPqV2PublicBundle(bob),
        coordinate: { wdm: 128, oam: 17, dir: "+k" },
        contentType: "text/plain; charset=utf-8",
        memoTag: "kat-oneshot",
        sessionId: ONESHOT_SESSION_ID,
        createdAt: CREATED_AT,
        kemSeed: seeds.oneshotEncapsulationSeed,
      },
      alice,
    );
    const oneshotEncap = XWing.encapsulate(unb64u(bob.kemPublicKey), seeds.oneshotEncapsulationSeed);
    expectEqual("one-shot X-Wing ciphertext", oneshot.kemCiphertext, b64u(oneshotEncap.cipherText));
    expectEqual("one-shot shared secret via decapsulation", XWing.decapsulate(oneshotEncap.cipherText, unb64u(bob.kemSecretKey)), oneshotEncap.sharedSecret);
    const oneshotSpec = specOpen(oneshot, oneshotEncap.sharedSecret);
    expectEqual("one-shot H-lane plaintext", Buffer.from(oneshotSpec.hPlain).toString("utf8"), oneshotPlaintext);
    const oneshotSigning = checkSigned("one-shot", WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN, oneshot, "envelopeId");
    await verifyPqV2EnvelopeOuter(oneshot);
    const oneshotOpened = await openPqV2Envelope(oneshot, bob);
    expectEqual("live open plaintext", oneshotOpened.plaintext, oneshotPlaintext);
    rng.label("one-shot receipt: ML-DSA-65 receipt signature rnd");
    const oneshotReceipt = await createPqV2OneshotReturnReceipt(bob, oneshotOpened, { receivedAt: CREATED_AT });
    const oneshotReceiptSigning = checkSigned("one-shot receipt", WLS_PQ_V2_RECEIPT_SIGN_DOMAIN, oneshotReceipt, "receiptId");
    await verifyPqV2ReturnReceiptOffline(oneshotReceipt);

    // Ratchet bootstrap and one +k chain step
    rng.label("bob prekey ML-DSA-65 signature rnd");
    const bobPrekey = await generatePqV2SessionPrekey(bob, { kemSeed: seeds.bobPrekeyXWingSeed, createdAt: CREATED_AT });
    const { signature: prekeySig, ...unsignedPrekey } = bobPrekey.publicPrekey;
    if (!ml_dsa65.verify(unb64u(prekeySig), utf8.encode(canonical([WLS_PQ_V2_PREKEY_SIGN_DOMAIN, unsignedPrekey])), unb64u(bob.publicKey))) {
      throw new Error("prekey signature does not verify over the documented bytes.");
    }
    const aliceSession = await createPqV2RatchetInitiator(alice, toPqV2PublicBundle(bob), bobPrekey.publicPrekey, {
      sessionId: RATCHET_SESSION_ID,
      baseWdm: 77,
      baseOam: 19,
      kemSeed: seeds.ratchetEncapsulationSeed,
      ephemeralKemSeed: seeds.aliceEpoch0EphemeralXWingSeed,
    });
    const fwd: WlsCoordinate = { wdm: 77, oam: 19, pol: "H", dir: "+k" };
    const salt = utf8.encode(RATCHET_SESSION_ID);
    const bootstrap = XWing.encapsulate(unb64u(bobPrekey.publicPrekey.kemPublicKey), seeds.ratchetEncapsulationSeed);
    const rootInfo0 = boundInfo(WLS_PQ_V2_HKDF_ROOT_INFO, 0, null, fwd);
    const chainInfo0 = boundInfo(WLS_PQ_V2_HKDF_CHAIN_INFO, 0, null, fwd);
    const rootKey0 = hkdf(bootstrap.sharedSecret, salt, rootInfo0);
    const chainKey0 = hkdf(bootstrap.sharedSecret, salt, chainInfo0);
    expectEqual("initiator rootKey (epoch 0)", aliceSession.rootKey, rootKey0);
    expectEqual("initiator sendChainKey (epoch 0)", aliceSession.sendChainKey, chainKey0);
    const aliceEph0 = XWing.keygen(seeds.aliceEpoch0EphemeralXWingSeed);
    expectEqual("initiator epoch-0 ephemeral X-Wing public key", aliceSession.localKemPublicKey, b64u(aliceEph0.publicKey));
    const msgInfo00 = boundInfo(WLS_PQ_V2_HKDF_MSG_KEY_INFO, 0, 0, fwd);
    const stepInfo00 = boundInfo(WLS_PQ_V2_HKDF_CHAIN_STEP_INFO, 0, 0, fwd);
    const messageKey00 = hkdf(chainKey0, salt, msgInfo00);
    const nextChainKey00 = hkdf(chainKey0, salt, stepInfo00);
    const packet0Plaintext = "WLS_PQ_ENVELOPE/2 known-answer ratchet packet 0 (synthetic).";
    rng.label("ratchet packet 0: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const packet0 = await sealPqV2ForwardPacket(aliceSession, packet0Plaintext, {
      contentType: "text/plain; charset=utf-8",
      memoTag: "kat-ratchet-0",
      createdAt: CREATED_AT,
    });
    expectEqual("initiator chain key after one step", aliceSession.sendChainKey, nextChainKey00);
    expectEqual("packet 0 bootstrap ciphertext", packet0.kemCiphertext, b64u(bootstrap.cipherText));
    const packet0Spec = specOpen(packet0, messageKey00);
    expectEqual("packet 0 H-lane plaintext", Buffer.from(packet0Spec.hPlain).toString("utf8"), packet0Plaintext);
    const packet0Signing = checkSigned("packet 0", WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN, packet0, "envelopeId");
    const { session: bobSession, opened: opened0 } = await acceptPqV2RatchetSession(bob, bobPrekey, toPqV2PublicBundle(alice), packet0);
    expectEqual("responder opened packet 0", opened0.plaintext, packet0Plaintext);
    expectEqual("prekey secret erased after bootstrap", bobPrekey.kemSecretKeyBytes.every((b) => b === 0), true);

    rng.label("ratchet packet 1: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const packet1 = await sealPqV2ForwardPacket(aliceSession, "WLS_PQ_ENVELOPE/2 known-answer ratchet packet 1 (synthetic).", {
      contentType: "text/plain; charset=utf-8",
      memoTag: "kat-ratchet-1",
      createdAt: CREATED_AT,
    });
    const opened1 = await openPqV2ForwardPacket(bobSession, packet1);

    // -k receipt: transcript confirmation + X-Wing rotation
    const transcriptIds = [packet0.envelopeId, packet1.envelopeId];
    const receiptCoordinate: WlsCoordinate = { wdm: 77, oam: 19, pol: "V", dir: "-k" };
    const transcriptListUtf8 = canonical([WLS_PQ_V2_TRANSCRIPT_DOMAIN, transcriptIds]);
    const transcriptDigest = hex(sha256(transcriptListUtf8));
    const transcriptInfo = canonical([
      WLS_PQ_V2_HKDF_TRANSCRIPT_INFO, RATCHET_SESSION_ID, 0, receiptCoordinate, bob.address, alice.address, 2, transcriptDigest,
    ]);
    const transcriptConfirmation = hex(hkdf(rootKey0, salt, transcriptInfo));
    const rotation = XWing.encapsulate(aliceEph0.publicKey, seeds.rotationEncapsulationSeed);
    const rotationIkm = concat(rootKey0, rotation.sharedSecret);
    const rotateInfo1 = boundInfo(WLS_PQ_V2_HKDF_ROTATE_INFO, 1, null, receiptCoordinate);
    const chainInfo1 = boundInfo(WLS_PQ_V2_HKDF_CHAIN_INFO, 1, null, receiptCoordinate);
    const rootKey1 = hkdf(rotationIkm, salt, rotateInfo1);
    const chainKey1 = hkdf(rotationIkm, salt, chainInfo1);
    rng.label("ratchet receipt: ML-DSA-65 receipt signature rnd");
    const receipt = await createPqV2ReturnReceipt(bobSession, opened1, {
      receivedAt: CREATED_AT,
      rotationKemSeed: seeds.rotationEncapsulationSeed,
      nextLocalKemSeed: seeds.bobEpoch1XWingSeed,
    });
    expectEqual("receipt transcriptConfirmation", receipt.transcriptConfirmation, transcriptConfirmation);
    expectEqual("receipt rotation ciphertext", receipt.rotationKemCiphertext, b64u(rotation.cipherText));
    expectEqual("receipt responderNextKemPublicKey", receipt.responderNextKemPublicKey, b64u(XWing.keygen(seeds.bobEpoch1XWingSeed).publicKey));
    expectEqual("responder rootKey (epoch 1)", bobSession.rootKey, rootKey1);
    expectEqual("responder recvChainKey (epoch 1)", bobSession.recvChainKey, chainKey1);
    const receiptSigning = checkSigned("ratchet receipt", WLS_PQ_V2_RECEIPT_SIGN_DOMAIN, receipt, "receiptId");
    const applied = await applyPqV2ReturnReceipt(aliceSession, receipt, { nextLocalKemSeed: seeds.aliceEpoch1EphemeralXWingSeed });
    expectEqual("initiator transcript status", applied.transcriptStatus, "confirmed");
    expectEqual("initiator rootKey (epoch 1)", aliceSession.rootKey, rootKey1);
    expectEqual("initiator sendChainKey (epoch 1)", aliceSession.sendChainKey, chainKey1);

    const laneVector = (env: SignedPqV2Envelope, spec: ReturnType<typeof specOpen>, frameKey: Uint8Array) => ({
      frameKeyMaterialHex: hex(frameKey),
      saltUtf8: spec.salt,
      hLaneKeyHex: hex(spec.hKey),
      vLaneKeyHex: hex(spec.vKey),
      vLaneAadUtf8: spec.vAad,
      hLaneAadUtf8: spec.hAad,
      vLanePlaintextUtf8: spec.vText,
      hLanePlaintextHex: hex(spec.hPlain),
      envelopeId: env.envelopeId,
    });

    return {
      format: PQ_V2_VECTORS_FORMAT,
      schema: WLS_PQ_ENVELOPE_V2_SCHEMA,
      specification: "docs/wls-pq-envelope-v2-spec.md",
      xwing: { draft: XWING_DRAFT, kemScheme: WLS_PQ_V2_KEM_SCHEME, draftVectors: "docs/xwing-draft-09-vectors.json" },
      notice:
        "Synthetic known-answer vectors. Every seed is derived from a public label; none of these keys protect anything. Regenerated and compared byte for byte by scripts/wls-pq-envelope-v2-vectors.test.ts.",
      encoding: "Binary fields are canonical unpadded base64url (RFC 4648 §5). *Hex fields in this file are hexadecimal.",
      constants: {
        hkdfInfoLabels: {
          kemSeed: WLS_PQ_V2_KEM_SEED_INFO,
          root: WLS_PQ_V2_HKDF_ROOT_INFO,
          chain: WLS_PQ_V2_HKDF_CHAIN_INFO,
          hLane: WLS_PQ_V2_HKDF_H_LANE_INFO,
          vLane: WLS_PQ_V2_HKDF_V_LANE_INFO,
          messageKey: WLS_PQ_V2_HKDF_MSG_KEY_INFO,
          chainStep: WLS_PQ_V2_HKDF_CHAIN_STEP_INFO,
          rotate: WLS_PQ_V2_HKDF_ROTATE_INFO,
          transcriptConfirm: WLS_PQ_V2_HKDF_TRANSCRIPT_INFO,
        },
        transcriptDomain: WLS_PQ_V2_TRANSCRIPT_DOMAIN,
        aadDomain: WLS_PQ_V2_AAD_DOMAIN,
        envelopeSignDomain: WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN,
        receiptSignDomain: WLS_PQ_V2_RECEIPT_SIGN_DOMAIN,
        bundleSignDomain: WLS_PQ_V2_BUNDLE_SIGN_DOMAIN,
        prekeySignDomain: WLS_PQ_V2_PREKEY_SIGN_DOMAIN,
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
      identities: { alice: toPqV2PublicBundle(alice), bob: toPqV2PublicBundle(bob) },
      oneshot: {
        description: "One-shot envelope: X-Wing encapsulation to the recipient bundle, lane keys, exact AAD bytes, and a mode:\"oneshot\" receipt.",
        plaintextUtf8: oneshotPlaintext,
        xwingCiphertext: b64u(oneshotEncap.cipherText),
        xwingSharedSecretHex: hex(oneshotEncap.sharedSecret),
        lanes: laneVector(oneshot, oneshotSpec, oneshotEncap.sharedSecret),
        signingStringSha256: oneshotSigning,
        envelope: oneshot,
        receiptSigningStringSha256: oneshotReceiptSigning,
        receipt: oneshotReceipt,
      },
      ratchet: {
        description: "Prekey bootstrap via X-Wing, coordinate-bound chain step, two +k frames, then a -k receipt with transcript confirmation and X-Wing epoch rotation.",
        sessionId: RATCHET_SESSION_ID,
        forwardCoordinate: fwd,
        prekey: bobPrekey.publicPrekey,
        bootstrapSharedSecretHex: hex(bootstrap.sharedSecret),
        rootKeyInfoUtf8: rootInfo0,
        rootKey0Hex: hex(rootKey0),
        chainKeyInfoUtf8: chainInfo0,
        chainKey0Hex: hex(chainKey0),
        messageKeyInfoUtf8: msgInfo00,
        messageKey00Hex: hex(messageKey00),
        chainStepInfoUtf8: stepInfo00,
        nextChainKey00Hex: hex(nextChainKey00),
        packet0Lanes: laneVector(packet0, packet0Spec, messageKey00),
        packet0SigningStringSha256: packet0Signing,
        packets: [packet0, packet1],
        receiptCoordinate,
        transcriptListUtf8,
        transcriptDigestHex: transcriptDigest,
        transcriptInfoUtf8: transcriptInfo,
        transcriptConfirmationHex: transcriptConfirmation,
        rotationSharedSecretHex: hex(rotation.sharedSecret),
        rotateInfoUtf8: rotateInfo1,
        rootKey1Hex: hex(rootKey1),
        chainInfo1Utf8: chainInfo1,
        chainKey1Hex: hex(chainKey1),
        receiptSigningStringSha256: receiptSigning,
        receipt,
      },
    };
  } finally {
    rng.restore();
  }
}

export function serializePqV2EnvelopeVectors(vectors: unknown): string {
  return `${JSON.stringify(vectors, null, 2)}\n`;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const mode = process.argv[2];
  if (mode !== "--write" && mode !== "--check") {
    console.error("Usage: wls-pq-envelope-v2-vectors.ts --write|--check");
    process.exit(2);
  }
  const text = serializePqV2EnvelopeVectors(await generatePqV2EnvelopeVectors());
  if (mode === "--write") {
    writeFileSync(PQ_V2_VECTORS_PATH, text);
    console.log(`Wrote ${PQ_V2_VECTORS_PATH} (SHA-256 ${hex(sha256(text))})`);
  } else if (readFileSync(PQ_V2_VECTORS_PATH, "utf8") !== text) {
    console.error("Committed PQ v2 envelope vectors differ from the live implementation.");
    process.exit(1);
  } else {
    console.log("PQ v2 envelope vectors match the live implementation.");
  }
}
