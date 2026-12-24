/**
 * Known-answer test vectors for `WLS_SELF_CUSTODIAL_TX/2` (a payment intent that
 * carries a `WLS_PQ_ENVELOPE/2` memo), plus one unchanged `WLS_SELF_CUSTODIAL_TX/1`
 * intent with a `WLS_PQ_ENVELOPE/1` memo for comparison.
 *
 * Specification: docs/wls-self-custodial-tx-v2-spec.md
 * Committed vectors: docs/wls-self-custodial-tx-v2-vectors.json
 *
 * Method: drive the LIVE signer (shared/wls-self-custodial-tx.ts) with labelled
 * synthetic seeds and a deterministic RNG, and in parallel re-derive txId, the
 * signing string and the envelope binding from the specification with Node's own
 * SHA-256 and the ML-DSA-65 verifier. Any disagreement throws. The deterministic RNG
 * override exists only in this harness.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/wls-self-custodial-tx-v2-vectors.ts --check
 *   node node_modules/tsx/dist/cli.mjs scripts/wls-self-custodial-tx-v2-vectors.ts --write
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  SELF_CUSTODIAL_TX_DOMAIN,
  SELF_CUSTODIAL_TX_SCHEMA,
  SELF_CUSTODIAL_TX_V2_DOMAIN,
  SELF_CUSTODIAL_TX_V2_SCHEMA,
  signSelfCustodialTx,
  verifySelfCustodialTx,
  type SignedSelfCustodialTx,
} from "../shared/wls-self-custodial-tx";
import { generatePqDeviceIdentity, sealPqEnvelope, toPqPublicBundle } from "../shared/wls-pq-envelope";
import {
  WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN,
  generatePqV2DeviceIdentity,
  openPqV2Envelope,
  sealPqV2Envelope,
  toPqV2PublicBundle,
} from "../shared/wls-pq-envelope-v2";

export const TX_V2_VECTORS_PATH = fileURLToPath(new URL("../docs/wls-self-custodial-tx-v2-vectors.json", import.meta.url));
export const TX_V2_VECTORS_FORMAT = "WLS_SELF_CUSTODIAL_TX/2-KAT/1";
const SEED_LABEL_PREFIX = "WLS-SELF-CUSTODIAL-TX-V2-KAT-SEED:";
const RNG_LABEL = "WLS-SELF-CUSTODIAL-TX-V2-KAT-RNG";
const CREATED_AT = "2026-12-11T00:00:00.000Z";
/** Verification time used for the vectors (inside the one-hour validity window). */
export const TX_V2_VECTORS_NOW_MS = Date.parse("2026-12-11T00:30:00.000Z");

const utf8 = new TextEncoder();
const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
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

/** Independent canonical JSON (sorted keys, no whitespace). */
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

function expectEqual(label: string, actual: unknown, expected: unknown): void {
  if (canonical(actual) !== canonical(expected)) {
    throw new Error(`Specification and live code disagree: ${label}\n  live: ${canonical(actual)}\n  spec: ${canonical(expected)}`);
  }
}

/** Spec §4: txId = SHA-256(canonical([domain, unsigned])); signature over the same UTF-8 bytes. */
function checkTx(label: string, domain: string, tx: SignedSelfCustodialTx): string {
  const { txId, signature, ...unsigned } = tx;
  const signing = canonical([domain, unsigned]);
  expectEqual(`${label}: txId`, txId, hex(sha256(signing)));
  if (!ml_dsa65.verify(Buffer.from(signature, "hex"), utf8.encode(signing), Buffer.from(tx.publicKey, "hex"))) {
    throw new Error(`${label}: ML-DSA-65 signature does not verify over the documented signing bytes.`);
  }
  return hex(sha256(signing));
}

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

export async function generateSelfCustodialTxV2Vectors(): Promise<Record<string, unknown>> {
  const rng = installDeterministicRng();
  try {
    const seeds = {
      aliceSigningSeed: seed("alice-signing", 32),
      bobSigningSeed: seed("bob-signing", 32),
      v2MemoEncapsulationSeed: seed("v2-memo-encapsulation", 64),
      aliceV1KemSeed: seed("alice-v1-ml-kem-768", 64),
      bobV1KemSeed: seed("bob-v1-ml-kem-768", 64),
      v1MemoEncapsulationSeed: seed("v1-memo-encapsulation", 32),
    };
    const v2SessionId = hex(seed("v2-memo-session-id", 16));
    const v1SessionId = hex(seed("v1-memo-session-id", 16));

    rng.label("alice v2 bundle ML-DSA-65 signature rnd");
    const aliceV2 = await generatePqV2DeviceIdentity({ signingSeed: seeds.aliceSigningSeed, createdAt: CREATED_AT });
    rng.label("bob v2 bundle ML-DSA-65 signature rnd");
    const bobV2 = await generatePqV2DeviceIdentity({ signingSeed: seeds.bobSigningSeed, createdAt: CREATED_AT });
    // The signing identity (hex keys) is the same ML-DSA-65 key the v2 identity derives from.
    const alice = { address: aliceV2.address, publicKey: Buffer.from(aliceV2.publicKey, "base64url").toString("hex"), secretKey: "" };
    rng.label("alice v1 bundle ML-DSA-65 signature rnd");
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: seeds.aliceSigningSeed, kemSeed: seeds.aliceV1KemSeed, createdAt: CREATED_AT });
    rng.label("bob v1 bundle ML-DSA-65 signature rnd");
    const bobV1 = await generatePqDeviceIdentity({ signingSeed: seeds.bobSigningSeed, kemSeed: seeds.bobV1KemSeed, createdAt: CREATED_AT });
    expectEqual("v1 and v2 identities share the wls1 address (alice)", aliceV1.address, aliceV2.address);
    expectEqual("v1 and v2 identities share the wls1 address (bob)", bobV1.address, bobV2.address);
    expectEqual("v2 signing key equals v1 signing key (alice)", aliceV1.publicKey, alice.publicKey);
    alice.secretKey = aliceV1.secretKey;

    // Version 2 memo on a WLS_SELF_CUSTODIAL_TX/2 intent
    const memoPlaintext = JSON.stringify({ type: "wls_wallet_invoice", invoiceRef: "KAT-INV-2", amountSats: "2100", note: "synthetic" });
    rng.label("v2 memo: V-lane IV, H-lane IV, ML-DSA-65 envelope signature rnd (in that order)");
    const v2Memo = await sealPqV2Envelope(
      {
        plaintext: memoPlaintext,
        recipient: toPqV2PublicBundle(bobV2),
        coordinate: { wdm: 96, oam: 14, dir: "+k" },
        contentType: "application/json",
        memoTag: "wallet-invoice",
        sessionId: v2SessionId,
        createdAt: CREATED_AT,
        kemSeed: seeds.v2MemoEncapsulationSeed,
      },
      aliceV2,
    );
    rng.label("v2 intent: ML-DSA-65 transaction signature rnd");
    const txV2 = await signSelfCustodialTx(
      { kind: "transfer_intent", toAddress: bobV2.address, amountSats: "2100", nonce: 7, pqEnvelope: v2Memo, createdAt: CREATED_AT },
      alice,
    );
    expectEqual("v2 intent schema", txV2.schema, SELF_CUSTODIAL_TX_V2_SCHEMA);
    expectEqual("v2 payloadHash = memo envelopeId", txV2.payloadHash, v2Memo.envelopeId);
    expectEqual(
      "v2 memo envelopeId = SHA-256(canonical([v2 envelope domain, unsigned memo]))",
      v2Memo.envelopeId,
      hex(sha256(canonical([WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN, (({ envelopeId: _e, signature: _s, ...rest }) => rest)(v2Memo)]))),
    );
    expectEqual("v2 memo sender key = intent public key", Buffer.from(v2Memo.senderPublicKey, "base64url").toString("hex"), txV2.publicKey);
    const txV2Signing = checkTx("v2 intent", SELF_CUSTODIAL_TX_V2_DOMAIN, txV2);
    const verifiedV2 = await verifySelfCustodialTx(txV2, { nowMs: TX_V2_VECTORS_NOW_MS });
    expectEqual("v2 verified memo version", verifiedV2.pqEnvelope?.version, 2);
    const opened = await openPqV2Envelope(txV2.pqEnvelope as typeof v2Memo, bobV2);
    expectEqual("recipient opens the v2 memo", opened.plaintext, memoPlaintext);

    // Unchanged WLS_SELF_CUSTODIAL_TX/1 intent with a WLS_PQ_ENVELOPE/1 memo
    rng.label("v1 memo: IVs and ML-DSA-65 envelope signature rnd");
    const v1Memo = await sealPqEnvelope(
      {
        plaintext: memoPlaintext,
        recipient: toPqPublicBundle(bobV1),
        coordinate: { wdm: 96, oam: 14, pol: "H", dir: "+k" },
        contentType: "application/json",
        memoTag: "wallet-invoice",
        sessionId: v1SessionId,
        createdAt: CREATED_AT,
        kemSeed: seeds.v1MemoEncapsulationSeed,
      },
      aliceV1,
    );
    rng.label("v1 intent: ML-DSA-65 transaction signature rnd");
    const txV1 = await signSelfCustodialTx(
      { kind: "transfer_intent", toAddress: bobV1.address, amountSats: "2100", nonce: 8, pqEnvelope: v1Memo, createdAt: CREATED_AT },
      aliceV1,
    );
    expectEqual("v1 intent schema", txV1.schema, SELF_CUSTODIAL_TX_SCHEMA);
    const txV1Signing = checkTx("v1 intent", SELF_CUSTODIAL_TX_DOMAIN, txV1);
    const verifiedV1 = await verifySelfCustodialTx(txV1, { nowMs: TX_V2_VECTORS_NOW_MS });
    expectEqual("v1 verified memo version", verifiedV1.pqEnvelope?.version, 1);

    return {
      format: TX_V2_VECTORS_FORMAT,
      specification: "docs/wls-self-custodial-tx-v2-spec.md",
      note: "Synthetic keys and seeds only. Never use these keys for real funds or messages.",
      constants: {
        v1Schema: SELF_CUSTODIAL_TX_SCHEMA,
        v1SignDomain: SELF_CUSTODIAL_TX_DOMAIN,
        v2Schema: SELF_CUSTODIAL_TX_V2_SCHEMA,
        v2SignDomain: SELF_CUSTODIAL_TX_V2_DOMAIN,
        memoV2EnvelopeSignDomain: WLS_PQ_V2_ENVELOPE_SIGN_DOMAIN,
      },
      seeds: {
        derivation: `first N bytes of SHA-256(UTF8("${SEED_LABEL_PREFIX}" + name) || u32be(0)) || SHA-256(... || u32be(1)) || ...`,
        createdAt: CREATED_AT,
        verifyAtIso: new Date(TX_V2_VECTORS_NOW_MS).toISOString(),
        v2MemoSessionId: v2SessionId,
        v1MemoSessionId: v1SessionId,
        ...Object.fromEntries(Object.entries(seeds).map(([k, v]) => [`${k}Hex`, hex(v)])),
      },
      deterministicRng: {
        derivation: `stream = SHA-256(UTF8("${RNG_LABEL}") || u32be(0)) || SHA-256(... || u32be(1)) || ...; each getRandomValues call consumes the next bytes`,
        drawCount: rng.draws.length,
        drawsSha256: hex(sha256(canonical(rng.draws))),
      },
      recipients: { bobV2Bundle: toPqV2PublicBundle(bobV2), bobV1Bundle: toPqPublicBundle(bobV1) },
      v2: {
        description: "WLS_SELF_CUSTODIAL_TX/2 transfer intent carrying a one-shot WLS_PQ_ENVELOPE/2 memo; payloadHash = memo envelopeId.",
        memoPlaintextUtf8: memoPlaintext,
        signingStringSha256: txV2Signing,
        transaction: txV2,
      },
      v1: {
        description: "Unchanged WLS_SELF_CUSTODIAL_TX/1 transfer intent carrying a one-shot WLS_PQ_ENVELOPE/1 memo.",
        signingStringSha256: txV1Signing,
        transaction: txV1,
      },
    };
  } finally {
    rng.restore();
  }
}

export function serializeSelfCustodialTxV2Vectors(vectors: unknown): string {
  return `${JSON.stringify(vectors, null, 2)}\n`;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const mode = process.argv[2];
  if (mode !== "--write" && mode !== "--check") {
    console.error("Usage: wls-self-custodial-tx-v2-vectors.ts --write|--check");
    process.exit(2);
  }
  const text = serializeSelfCustodialTxV2Vectors(await generateSelfCustodialTxV2Vectors());
  if (mode === "--write") {
    writeFileSync(TX_V2_VECTORS_PATH, text);
    console.log(`Wrote ${TX_V2_VECTORS_PATH} (SHA-256 ${hex(sha256(text))})`);
  } else if (readFileSync(TX_V2_VECTORS_PATH, "utf8") !== text) {
    console.error("Committed self-custodial intent v2 vectors differ from the live implementation.");
    process.exit(1);
  } else {
    console.log("Self-custodial intent v2 vectors match the live implementation.");
  }
}
