/**
 * Known-answer test vectors for P2P content channels (`WLS_P2P_CONTENT_CHANNELS/1`).
 *
 * Specification: docs/p2p-content-channels-v1-spec.md
 * Committed vectors: docs/p2p-content-channels-v1-vectors.json
 *
 * Same method as the envelope generators: drive the LIVE implementation in
 * shared/p2p-content-channels.ts with labelled synthetic inputs and, in parallel,
 * re-derive every documented value from the specification using Node's own
 * HKDF-SHA256 and AES-256-GCM. Any disagreement throws.
 *
 * The deterministic RNG override (frame nonces) exists only in this harness.
 * The WLS_PQ_ENVELOPE/1 and /2 vectors are not touched.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/p2p-content-channels-vectors.ts --check [--spec <path>]
 *
 * --check also fails when the specification omits any documented label or channel.
 *   node node_modules/tsx/dist/cli.mjs scripts/p2p-content-channels-vectors.ts --write
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  P2P_CC_AAD_DOMAIN,
  P2P_CC_CAPABLE_PARAM,
  P2P_CC_CONTENT_TYPE,
  P2P_CC_FRAME_VERSION,
  P2P_CC_KEY_DOMAIN,
  P2P_CC_SECRET_INFO,
  P2P_CONTENT_CHANNELS,
  P2P_CONTENT_CHANNELS_SCHEMA,
  deriveContentChannelKey,
  deriveContentChannelSecret,
  openContentChannelFrame,
  sealContentChannelFrame,
  type P2PContentChannel,
} from "../shared/p2p-content-channels";

export const P2P_CC_VECTORS_PATH = fileURLToPath(new URL("../docs/p2p-content-channels-v1-vectors.json", import.meta.url));
export const P2P_CC_SPEC_PATH = fileURLToPath(new URL("../docs/p2p-content-channels-v1-spec.md", import.meta.url));
export const P2P_CC_VECTORS_FORMAT = "WLS_P2P_CONTENT_CHANNELS/1-KAT/1";
const SEED_LABEL_PREFIX = "WLS-P2P-CONTENT-CHANNELS-V1-KAT-SEED:";
const RNG_LABEL = "WLS-P2P-CONTENT-CHANNELS-V1-KAT-RNG";

const utf8 = new TextEncoder();

// --- Independent helpers (not imported from the library under test) ---------

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const sha256 = (b: Uint8Array | string): Uint8Array =>
  new Uint8Array(createHash("sha256").update(typeof b === "string" ? utf8.encode(b) : b).digest());
const u32be = (n: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
};
const concat = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts.map(p => Buffer.from(p))));

function expand(label: string, length: number): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (let i = 0; blocks.length * 32 < length; i++) blocks.push(sha256(concat(utf8.encode(label), u32be(i))));
  return concat(...blocks).slice(0, length);
}
const seed = (name: string, length: number): Uint8Array => expand(`${SEED_LABEL_PREFIX}${name}`, length);

function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, length = 32): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", ikm, salt, utf8.encode(info), length));
}

function expectEqual(label: string, actual: unknown, expected: unknown): void {
  const a = actual instanceof Uint8Array ? hex(actual) : actual;
  const e = expected instanceof Uint8Array ? hex(expected) : expected;
  if (JSON.stringify(a) !== JSON.stringify(e)) {
    throw new Error(`Specification and live code disagree: ${label}\n  live: ${JSON.stringify(a)}\n  spec: ${JSON.stringify(e)}`);
  }
}

/** Spec §4.2 */
const specKeyInfo = (epoch: number, channel: string) => JSON.stringify([P2P_CC_KEY_DOMAIN, epoch, channel]);
/** Spec §4.3 */
const specAad = (sessionId: string, epoch: number, channel: string, label: string) =>
  JSON.stringify([P2P_CC_AAD_DOMAIN, sessionId, epoch, channel, label]);

/** Spec §4.4: the frame, built independently with Node's AES-256-GCM. */
function specSeal(key: Uint8Array, channelId: number, epoch: number, nonce: Uint8Array, aad: string, plaintext: Uint8Array): Uint8Array {
  const c = createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(utf8.encode(aad));
  const ct = Buffer.concat([c.update(plaintext), c.final(), c.getAuthTag()]);
  return concat(new Uint8Array([P2P_CC_FRAME_VERSION, channelId]), u32be(epoch), nonce, new Uint8Array(ct));
}

function specOpen(key: Uint8Array, frame: Uint8Array, aad: string): Uint8Array {
  const d = createDecipheriv("aes-256-gcm", key, frame.subarray(6, 18));
  d.setAAD(utf8.encode(aad));
  d.setAuthTag(frame.subarray(frame.length - 16));
  return new Uint8Array(Buffer.concat([d.update(frame.subarray(18, frame.length - 16)), d.final()]));
}

// --- Deterministic RNG harness ----------------------------------------------

function installDeterministicRng() {
  const target = globalThis.crypto as Crypto & { getRandomValues: Crypto["getRandomValues"] };
  const hadOwn = Object.prototype.hasOwnProperty.call(target, "getRandomValues");
  const original = target.getRandomValues;
  let block = 0;
  let pool = new Uint8Array(0);
  const draws: string[] = [];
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
      draws.push(hex(bytes));
      return array;
    },
  });
  return {
    draws,
    restore() {
      if (hadOwn) Object.defineProperty(target, "getRandomValues", { configurable: true, writable: true, value: original });
      else delete (target as unknown as Record<string, unknown>).getRandomValues;
    },
  };
}

// --- Vector generation ------------------------------------------------------

const SESSION_ID = hex(seed("session-id", 16));
const ROOT_KEY = seed("epoch0-root-key", 32);
const FRAMES: Array<{ channel: P2PContentChannel; epoch: number; label: string; plaintext: string }> = [
  { channel: "file", epoch: 0, label: "p2p:chunk:0", plaintext: "file piece 0 (synthetic)" },
  { channel: "file", epoch: 1, label: "p2p:chunk:16", plaintext: "file piece 16 (synthetic)" },
  { channel: "notes", epoch: 1, label: "p2p:msg", plaintext: "Kia ora — a mid-transfer note" },
  { channel: "notes", epoch: 0, label: "p2p:reply", plaintext: "A receiver reply (outside the ratchet, epoch 0)" },
  { channel: "control", epoch: 2, label: "p2p:end", plaintext: "{\"type\":\"end\",\"sha256\":\"00\"}" },
  { channel: "control", epoch: 2, label: "p2p:ack:final", plaintext: "{\"schema\":\"synthetic-receipt\",\"ackedEpoch\":2}" },
];

export async function generateP2PContentChannelVectors(): Promise<Record<string, unknown>> {
  const sessionSalt = utf8.encode(SESSION_ID);
  const secret = await deriveContentChannelSecret(ROOT_KEY, SESSION_ID);
  expectEqual("channel secret", secret, hkdf(ROOT_KEY, sessionSalt, P2P_CC_SECRET_INFO));

  const keys: Array<Record<string, unknown>> = [];
  for (const channel of P2P_CONTENT_CHANNELS) {
    for (const epoch of [0, 1, 2]) {
      const live = await deriveContentChannelKey(secret, SESSION_ID, epoch, channel);
      const info = specKeyInfo(epoch, channel);
      expectEqual(`key ${channel}/${epoch}`, live, hkdf(secret, sessionSalt, info));
      keys.push({ channel, epoch, info, key: hex(live) });
    }
  }
  if (new Set(keys.map(k => k.key)).size !== keys.length) throw new Error("Channel keys must all differ");

  const rng = installDeterministicRng();
  const frames: Array<Record<string, unknown>> = [];
  try {
    for (const f of FRAMES) {
      const plaintext = utf8.encode(f.plaintext);
      const frame = await sealContentChannelFrame({ secret, sessionId: SESSION_ID, epoch: f.epoch, channel: f.channel, label: f.label, plaintext });
      const nonce = Buffer.from(rng.draws.at(-1)!, "hex");
      const key = hkdf(secret, sessionSalt, specKeyInfo(f.epoch, f.channel));
      const aad = specAad(SESSION_ID, f.epoch, f.channel, f.label);
      const channelId = P2P_CONTENT_CHANNELS.indexOf(f.channel) + 1;
      expectEqual(`frame ${f.label}`, frame, specSeal(key, channelId, f.epoch, new Uint8Array(nonce), aad, plaintext));
      expectEqual(`spec open ${f.label}`, specOpen(key, frame, aad), plaintext);
      const opened = await openContentChannelFrame({ secret, sessionId: SESSION_ID, expectedChannel: f.channel, label: f.label, frame, expectedEpoch: f.epoch });
      expectEqual(`live open ${f.label}`, opened.plaintext, plaintext);

      // Negative: every other channel must refuse this frame, even with the header byte rewritten.
      const refusedOn: string[] = [];
      for (const other of P2P_CONTENT_CHANNELS.filter(c => c !== f.channel)) {
        const rewritten = new Uint8Array(frame);
        rewritten[1] = P2P_CONTENT_CHANNELS.indexOf(other) + 1;
        for (const candidate of [frame, rewritten]) {
          let opened = false;
          try {
            await openContentChannelFrame({ secret, sessionId: SESSION_ID, expectedChannel: other, label: f.label, frame: candidate });
            opened = true;
          } catch { /* expected */ }
          if (opened) throw new Error(`Frame for ${f.channel} opened on ${other}`);
          let specOpened = false;
          try {
            specOpen(hkdf(secret, sessionSalt, specKeyInfo(f.epoch, other)), candidate, specAad(SESSION_ID, f.epoch, other, f.label));
            specOpened = true;
          } catch { /* expected */ }
          if (specOpened) throw new Error(`Spec re-derivation opened ${f.channel} frame on ${other}`);
        }
        refusedOn.push(other);
      }
      frames.push({
        channel: f.channel, channelId, epoch: f.epoch, label: f.label,
        plaintextUtf8: f.plaintext, nonce: hex(new Uint8Array(nonce)), aad, frame: hex(frame), refusedOn,
      });
    }
  } finally {
    rng.restore();
  }

  return {
    format: P2P_CC_VECTORS_FORMAT,
    schema: P2P_CONTENT_CHANNELS_SCHEMA,
    note: "Synthetic, labelled inputs only. Regenerate with scripts/p2p-content-channels-vectors.ts --write; the WLS_PQ_ENVELOPE/1 and /2 vectors are unaffected.",
    constants: {
      channels: P2P_CONTENT_CHANNELS.map((name, i) => ({ name, id: i + 1 })),
      secretInfo: P2P_CC_SECRET_INFO,
      keyDomain: P2P_CC_KEY_DOMAIN,
      aadDomain: P2P_CC_AAD_DOMAIN,
      contentType: P2P_CC_CONTENT_TYPE,
      capableParam: P2P_CC_CAPABLE_PARAM,
      frameVersion: P2P_CC_FRAME_VERSION,
    },
    inputs: {
      seedDerivation: `bytes = SHA-256(UTF8("${SEED_LABEL_PREFIX}<name>") || u32be(0)) || ...; truncated`,
      rngDerivation: `stream = SHA-256(UTF8("${RNG_LABEL}") || u32be(0)) || SHA-256(... || u32be(1)) || ...; each nonce consumes the next 12 bytes`,
      sessionId: SESSION_ID,
      epoch0RootKey: hex(ROOT_KEY),
    },
    secret: hex(secret),
    keys,
    frames,
  };
}

export function serializeP2PContentChannelVectors(vectors: unknown): string {
  return `${JSON.stringify(vectors, null, 2)}\n`;
}

/**
 * Lists every documented item (labels, channel names, vector-file path) that the
 * specification text does not mention. An empty list means full coverage.
 */
export function findP2PContentChannelSpecGaps(specText: string, vectors: any): string[] {
  const missing: string[] = [];
  const c = vectors?.constants ?? {};
  for (const [name, label] of [
    ["secretInfo", c.secretInfo], ["keyDomain", c.keyDomain], ["aadDomain", c.aadDomain],
    ["contentType", c.contentType], ["capableParam", c.capableParam],
  ] as const) {
    if (typeof label !== "string" || !specText.includes(label)) missing.push(`label ${name}: ${String(label)}`);
  }
  const channels = Array.isArray(c.channels) ? c.channels : [];
  if (channels.length === 0) missing.push("channel list (vectors define no channels)");
  for (const channel of channels) {
    if (!specText.includes(`\`${channel?.name}\``)) missing.push(`channel \`${channel?.name}\``);
  }
  if (!specText.includes("docs/p2p-content-channels-v1-vectors.json")) missing.push("vector file path docs/p2p-content-channels-v1-vectors.json");
  return missing;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const mode = process.argv[2];
  const specFlag = process.argv.indexOf("--spec");
  const specPath = specFlag > 2 ? process.argv[specFlag + 1] : P2P_CC_SPEC_PATH;
  if ((mode !== "--write" && mode !== "--check") || !specPath || process.argv.length !== (specFlag > 2 ? 5 : 3)) {
    console.error("Usage: p2p-content-channels-vectors.ts --write|--check [--spec <path>]");
    process.exit(2);
  }
  const text = serializeP2PContentChannelVectors(await generateP2PContentChannelVectors());
  if (mode === "--write") {
    writeFileSync(P2P_CC_VECTORS_PATH, text);
    console.log(`Wrote ${P2P_CC_VECTORS_PATH} (SHA-256 ${hex(sha256(text))})`);
  } else if (readFileSync(P2P_CC_VECTORS_PATH, "utf8") !== text) {
    console.error("Committed content-channel vectors differ from the live implementation.");
    process.exit(1);
  } else {
    console.log("Content-channel vectors match the live implementation.");
    const gaps = findP2PContentChannelSpecGaps(readFileSync(specPath, "utf8"), JSON.parse(text));
    if (gaps.length > 0) {
      console.error(`The specification (${specPath}) does not document:\n  - ${gaps.join("\n  - ")}`);
      process.exit(1);
    }
    console.log("The specification documents every label and channel.");
  }
}
