#!/usr/bin/env node
/**
 * Tiny Community Relay & Independent Mempool (WLS_SELF_CUSTODIAL_TX/1 and /2)
 *
 * Designed to run on a $5 VPS, Raspberry Pi, or community laptop alongside
 * a static wls-verifier mirror — zero database, zero wnsp.io dependency,
 * zero user accounts or PII.
 *
 * Features:
 * - Local ML-DSA-65 (NIST FIPS 204) signature + wls1 address verification
 * - Instant push-on-admit gossip to peer relays (with duplicate loop-prevention)
 * - Bandwidth-saving delta sync (/mempool/ids root short-circuit + missing tx fetch)
 * - Automatic background sync timer (with overlap protection and clean shutdown)
 */
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const SCHEMA = "WLS_SELF_CUSTODIAL_TX/1";
const TX_DOMAIN = "NEXUS-WLS-SELF-CUSTODIAL-TX-V1";
// Version 2 intents exist only to carry a WLS_PQ_ENVELOPE/2 memo (docs/wls-self-custodial-tx-v2-spec.md).
const SCHEMA_V2 = "WLS_SELF_CUSTODIAL_TX/2";
const TX_DOMAIN_V2 = "NEXUS-WLS-SELF-CUSTODIAL-TX-V2";
const ADDR_DOMAIN = "NEXUS-WLS-DEVICE-ADDR-V1:";
const SCHEME = "ML-DSA-65/FIPS-204";
const CUSTODY = "device_self_custodial";
const BLOCK_SCHEMA = "WLS_RELAY_BLOCK/1";
const BLOCK_DOMAIN = "NEXUS-WLS-RELAY-BLOCK-V1";
const PQ_ENVELOPE_SCHEMA = "WLS_PQ_ENVELOPE/1";
const PQ_ENVELOPE_SIGN_DOMAIN = "NEXUS-WLS-PQ-ENVELOPE-V1";
const PQ_KEM_SCHEME = "ML-KEM-768/FIPS-203";
const PQ_AEAD_SCHEME = "AES-256-GCM";
const PQ_KDF_SCHEME = "HKDF-SHA256";
const PQ_ENVELOPE_V2_SCHEMA = "WLS_PQ_ENVELOPE/2";
const PQ_ENVELOPE_V2_SIGN_DOMAIN = "NEXUS-WLS-PQ-ENVELOPE-V2";
const PQ_V2_KEM_SCHEME = "X-Wing/draft-connolly-cfrg-xwing-kem-09";
const GENESIS_PREV_HASH = "0".repeat(64);
const KINDS = new Set(["transfer_intent", "proof_anchor", "cosign_attestation", "relay_checkpoint"]);

const MAX_PLAIN_BODY_BYTES = 16 * 1024;
const MAX_BODY_BYTES = 128 * 1024;
const MAX_BLOCK_BODY_BYTES = 8 * 1024 * 1024;
const BLOCK_HEADER_OVERHEAD_BYTES = 16 * 1024;
const MAX_BLOCK_TXS = 500;
const MAX_TTL_MS = 7 * 86_400_000;
const MAX_AMOUNT_SATS = 21_000_000n * 100_000_000n;
const MAX_DELTA_BATCH = 100;
const PEER_TIMEOUT_MS = 5000;

const HEX64_RE = /^[a-f0-9]{64}$/;
const PUBKEY_HEX_RE = /^[a-f0-9]{3904}$/;
const SECRET_KEY_HEX_RE = /^[a-f0-9]{8064}$/;
const SIG_HEX_RE = /^[a-f0-9]{6618}$/;
const KEM_PUBKEY_HEX_RE = /^[a-f0-9]{2368}$/;
const KEM_CT_HEX_RE = /^[a-f0-9]{2176}$/;
const IV_HEX_RE = /^[a-f0-9]{24}$/;
const EVEN_HEX_RE = /^(?:[a-f0-9]{2})+$/;
const SESSION_ID_RE = /^[a-f0-9]{32,64}$/;
const DEVICE_ADDR_RE = /^wls1[a-f0-9]{40}$/;
const RECIPIENT_ADDR_RE = /^(?:wls1[a-f0-9]{40}|WLS-[A-Z0-9-]{8,64}|[a-f0-9]{32,64})$/;
const SATS_INT_RE = /^(?:0|[1-9][0-9]{0,16})$/;
const ISO_UTC_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

const utf8 = new TextEncoder();

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, ordered(v)]),
    );
  }
  return value;
}

function canonical(value) {
  return JSON.stringify(ordered(value));
}

function sha256Hex(text) {
  return createHash("sha256").update(text).digest("hex");
}

function toHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function deriveAddress(publicKeyHex) {
  return `wls1${sha256Hex(`${ADDR_DOMAIN}${publicKeyHex}`).slice(0, 40)}`;
}

function loadOrCreateSealerIdentity(sealerKeyFile) {
  if (sealerKeyFile && existsSync(sealerKeyFile)) {
    try {
      const parsed = JSON.parse(readFileSync(sealerKeyFile, "utf8"));
      if (PUBKEY_HEX_RE.test(parsed?.publicKey) && SECRET_KEY_HEX_RE.test(parsed?.secretKey)) {
        return {
          publicKey: parsed.publicKey,
          secretKey: parsed.secretKey,
          address: deriveAddress(parsed.publicKey),
        };
      }
    } catch {
      // fall through to regenerate
    }
  }
  const { publicKey, secretKey } = ml_dsa65.keygen(randomBytes(32));
  const publicKeyHex = toHex(publicKey);
  const secretKeyHex = toHex(secretKey);
  const id = {
    publicKey: publicKeyHex,
    secretKey: secretKeyHex,
    address: deriveAddress(publicKeyHex),
  };
  if (sealerKeyFile) {
    mkdirSync(dirname(sealerKeyFile), { recursive: true });
    writeFileSync(sealerKeyFile, JSON.stringify(id, null, 2) + "\n", { mode: 0o600 });
  }
  return id;
}

export function verifyBlockLocal(
  block,
  { expectedPreviousBlockHash, nowMs = Date.now(), maxBlockBytes = MAX_BLOCK_BODY_BYTES } = {},
) {
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    return { ok: false, error: "Relay block must be a JSON object." };
  }
  if (utf8.encode(JSON.stringify(block)).length > maxBlockBytes) {
    return { ok: false, error: `Relay block exceeds maximum size of ${maxBlockBytes} bytes.` };
  }
  const expectedKeys = [
    "blockHash", "custody", "height", "merkleRoot", "previousBlockHash", "schema",
    "scheme", "sealedAt", "sealerAddress", "sealerPublicKey", "signature", "transactions", "txCount",
  ].join(",");
  if (Object.keys(block).sort().join(",") !== expectedKeys) {
    return { ok: false, error: "Relay block has unexpected or missing fields." };
  }
  if (block.schema !== BLOCK_SCHEMA) return { ok: false, error: "Unsupported relay block schema." };
  if (typeof block.height !== "number" || !Number.isSafeInteger(block.height) || block.height < 0) {
    return { ok: false, error: "Invalid block height." };
  }
  if (typeof block.previousBlockHash !== "string" || !HEX64_RE.test(block.previousBlockHash)) {
    return { ok: false, error: "Invalid previousBlockHash." };
  }
  if (expectedPreviousBlockHash !== undefined && block.previousBlockHash !== expectedPreviousBlockHash) {
    return { ok: false, error: "previousBlockHash does not match expected parent block." };
  }
  if (typeof block.merkleRoot !== "string" || !HEX64_RE.test(block.merkleRoot)) {
    return { ok: false, error: "Invalid merkleRoot." };
  }
  if (!isIsoUtc(block.sealedAt)) return { ok: false, error: "Invalid sealedAt timestamp." };
  if (block.scheme !== SCHEME || block.custody !== CUSTODY) {
    return { ok: false, error: "Unsupported block signing scheme or custody." };
  }
  if (typeof block.sealerPublicKey !== "string" || !PUBKEY_HEX_RE.test(block.sealerPublicKey)) {
    return { ok: false, error: "Invalid sealer public key." };
  }
  if (typeof block.sealerAddress !== "string" || !DEVICE_ADDR_RE.test(block.sealerAddress)) {
    return { ok: false, error: "Invalid sealer address." };
  }
  if (block.sealerAddress !== deriveAddress(block.sealerPublicKey)) {
    return { ok: false, error: "sealerAddress does not match sealerPublicKey." };
  }
  if (typeof block.blockHash !== "string" || !HEX64_RE.test(block.blockHash)) {
    return { ok: false, error: "Invalid blockHash." };
  }
  if (typeof block.signature !== "string" || !SIG_HEX_RE.test(block.signature)) {
    return { ok: false, error: "Invalid block signature encoding." };
  }
  if (!Array.isArray(block.transactions) || block.transactions.length === 0 || block.transactions.length > MAX_BLOCK_TXS) {
    return { ok: false, error: "Block must contain between 1 and 500 transactions." };
  }
  if (block.txCount !== block.transactions.length) {
    return { ok: false, error: "txCount mismatch." };
  }
  const txIds = [];
  let prevId = "";
  for (const tx of block.transactions) {
    const check = verifyEnvelopeLocal(tx, nowMs);
    if (!check.ok) return { ok: false, error: `Invalid tx in block: ${check.error}` };
    if (prevId && check.tx.txId <= prevId) {
      return { ok: false, error: "Block transactions must be strictly ordered by ascending txId." };
    }
    prevId = check.tx.txId;
    txIds.push(check.tx.txId);
  }
  const expectedMerkle = computeRoot(txIds);
  if (block.merkleRoot !== expectedMerkle) {
    return { ok: false, error: "Block merkleRoot mismatch." };
  }
  const header = {
    schema: BLOCK_SCHEMA,
    height: block.height,
    previousBlockHash: block.previousBlockHash,
    merkleRoot: block.merkleRoot,
    txCount: block.txCount,
    sealedAt: block.sealedAt,
    sealerAddress: block.sealerAddress,
    sealerPublicKey: block.sealerPublicKey,
    scheme: SCHEME,
    custody: CUSTODY,
  };
  const canonicalPayload = canonical([BLOCK_DOMAIN, header]);
  const expectedHash = sha256Hex(canonicalPayload);
  if (block.blockHash !== expectedHash) {
    return { ok: false, error: "Block blockHash mismatch." };
  }
  const validSig = ml_dsa65.verify(fromHex(block.signature), utf8.encode(canonicalPayload), fromHex(block.sealerPublicKey));
  if (!validSig) return { ok: false, error: "ML-DSA-65 block sealer signature failed." };
  return { ok: true, block, txIds };
}

function isIsoUtc(v) {
  return typeof v === "string" && ISO_UTC_RE.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
}

export function normalizePeerUrl(raw, { allowLocalPeers = false } = {}) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase();
  const isLocal =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]";
  if (allowLocalPeers && isLocal && (u.protocol === "http:" || u.protocol === "https:")) {
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  }
  if (u.protocol !== "https:") return null;
  if (
    !host ||
    !host.includes(".") ||
    isLocal ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[0-1])\.|^0\.|^\[/.test(host)
  ) {
    return null;
  }
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

function verifyCoordinateLocal(coord) {
  if (!coord || typeof coord !== "object" || Array.isArray(coord)) return null;
  if (Object.keys(coord).sort().join(",") !== "dir,oam,pol,wdm") return null;
  if (typeof coord.wdm !== "number" || !Number.isSafeInteger(coord.wdm) || coord.wdm < 0 || coord.wdm > 255) return null;
  if (typeof coord.oam !== "number" || !Number.isSafeInteger(coord.oam) || coord.oam < 0 || coord.oam > 49) return null;
  if (coord.pol !== "H" && coord.pol !== "V") return null;
  if (coord.dir !== "+k" && coord.dir !== "-k") return null;
  return coord;
}

function verifyLaneLocal(lane, expectedPol) {
  if (!lane || typeof lane !== "object" || Array.isArray(lane)) return null;
  if (Object.keys(lane).sort().join(",") !== "ciphertextHex,coord,ivHex") return null;
  const coord = verifyCoordinateLocal(lane.coord);
  if (!coord || coord.pol !== expectedPol) return null;
  if (typeof lane.ivHex !== "string" || !IV_HEX_RE.test(lane.ivHex)) return null;
  if (typeof lane.ciphertextHex !== "string" || !EVEN_HEX_RE.test(lane.ciphertextHex) || lane.ciphertextHex.length < 32) {
    return null;
  }
  return lane;
}

export function verifyAttachedPqEnvelopeLocal(env, tx) {
  if (!env || typeof env !== "object" || Array.isArray(env)) {
    return { ok: false, error: "Attached pqEnvelope must be a JSON object." };
  }
  const expectedKeys = [
    "aeadScheme", "coordinate", "counter", "createdAt", "envelopeId", "epoch",
    "fromAddress", "hLane", "kdfScheme", "kemCiphertextHex", "kemScheme", "mode",
    "recipientKemKeyId", "schema", "senderEphemeralKemPublicKey", "senderPublicKey",
    "sessionId", "signature", "signingScheme", "toAddress", "vLane",
  ].join(",");
  if (Object.keys(env).sort().join(",") !== expectedKeys) {
    return { ok: false, error: "Attached pqEnvelope has unexpected or missing fields." };
  }
  if (env.schema !== PQ_ENVELOPE_SCHEMA) return { ok: false, error: "Unsupported attached pqEnvelope schema." };
  if (
    env.signingScheme !== SCHEME ||
    env.kemScheme !== PQ_KEM_SCHEME ||
    env.aeadScheme !== PQ_AEAD_SCHEME ||
    env.kdfScheme !== PQ_KDF_SCHEME
  ) {
    return { ok: false, error: "Unsupported cryptographic scheme in attached pqEnvelope." };
  }
  if (env.mode !== "oneshot" && env.mode !== "ratchet") {
    return { ok: false, error: "Invalid attached pqEnvelope mode." };
  }
  if (typeof env.sessionId !== "string" || !SESSION_ID_RE.test(env.sessionId)) {
    return { ok: false, error: "Invalid sessionId in attached pqEnvelope." };
  }
  if (typeof env.epoch !== "number" || !Number.isSafeInteger(env.epoch) || env.epoch < 0) {
    return { ok: false, error: "Invalid epoch in attached pqEnvelope." };
  }
  if (typeof env.counter !== "number" || !Number.isSafeInteger(env.counter) || env.counter < 0) {
    return { ok: false, error: "Invalid counter in attached pqEnvelope." };
  }
  if (!DEVICE_ADDR_RE.test(env.fromAddress) || !DEVICE_ADDR_RE.test(env.toAddress)) {
    return { ok: false, error: "Invalid addresses in attached pqEnvelope." };
  }
  if (env.fromAddress !== tx.fromAddress || env.senderPublicKey !== tx.publicKey) {
    return { ok: false, error: "Attached pqEnvelope sender does not match transaction signer." };
  }
  if (env.toAddress !== tx.toAddress) {
    return { ok: false, error: "Attached pqEnvelope recipient does not match transaction toAddress." };
  }
  if (
    env.senderEphemeralKemPublicKey !== null &&
    (typeof env.senderEphemeralKemPublicKey !== "string" || !KEM_PUBKEY_HEX_RE.test(env.senderEphemeralKemPublicKey))
  ) {
    return { ok: false, error: "Invalid senderEphemeralKemPublicKey in attached pqEnvelope." };
  }
  if (typeof env.recipientKemKeyId !== "string" || !HEX64_RE.test(env.recipientKemKeyId)) {
    return { ok: false, error: "Invalid recipientKemKeyId in attached pqEnvelope." };
  }
  if (env.kemCiphertextHex !== null && (typeof env.kemCiphertextHex !== "string" || !KEM_CT_HEX_RE.test(env.kemCiphertextHex))) {
    return { ok: false, error: "Invalid kemCiphertextHex in attached pqEnvelope." };
  }
  if (env.mode === "oneshot" && env.kemCiphertextHex === null) {
    return { ok: false, error: "Oneshot attached pqEnvelope must include kemCiphertextHex." };
  }
  if (!isIsoUtc(env.createdAt)) return { ok: false, error: "Invalid createdAt in attached pqEnvelope." };
  const coord = verifyCoordinateLocal(env.coordinate);
  if (!coord) return { ok: false, error: "Invalid coordinate in attached pqEnvelope." };
  if (coord.dir !== "+k") return { ok: false, error: 'Attached wallet pqEnvelope must use outbound direction "+k".' };
  const vLane = verifyLaneLocal(env.vLane, "V");
  const hLane = verifyLaneLocal(env.hLane, "H");
  if (!vLane || !hLane) return { ok: false, error: "Invalid H/V encrypted lanes in attached pqEnvelope." };
  if (
    vLane.coord.wdm !== coord.wdm || vLane.coord.oam !== coord.oam || vLane.coord.dir !== coord.dir ||
    hLane.coord.wdm !== coord.wdm || hLane.coord.oam !== coord.oam || hLane.coord.dir !== coord.dir
  ) {
    return { ok: false, error: "Attached pqEnvelope lane coordinates do not match envelope coordinate." };
  }
  if (typeof env.envelopeId !== "string" || !HEX64_RE.test(env.envelopeId)) {
    return { ok: false, error: "Invalid envelopeId in attached pqEnvelope." };
  }
  if (tx.payloadHash !== env.envelopeId) {
    return { ok: false, error: "Transaction payloadHash must equal attached pqEnvelope.envelopeId." };
  }
  if (typeof env.signature !== "string" || !SIG_HEX_RE.test(env.signature)) {
    return { ok: false, error: "Invalid ML-DSA-65 signature in attached pqEnvelope." };
  }
  const { envelopeId, signature, ...unsignedEnv } = env;
  const canonicalEnv = canonical([PQ_ENVELOPE_SIGN_DOMAIN, unsignedEnv]);
  if (sha256Hex(canonicalEnv) !== envelopeId) {
    return { ok: false, error: "Attached pqEnvelope envelopeId does not match canonical payload." };
  }
  let envSigOk = false;
  try {
    envSigOk = ml_dsa65.verify(fromHex(signature), utf8.encode(canonicalEnv), fromHex(env.senderPublicKey));
  } catch {
    envSigOk = false;
  }
  if (!envSigOk) return { ok: false, error: "Attached pqEnvelope ML-DSA-65 signature verification failed." };
  return { ok: true };
}

/** Strict canonical unpadded base64url: returns the bytes, or null when not canonical / wrong length. */
function b64uBytes(text, exactBytes, minBytes) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const bytes = Buffer.from(text, "base64url");
  if (bytes.toString("base64url") !== text) return null;
  if (exactBytes !== undefined && bytes.length !== exactBytes) return null;
  if (minBytes !== undefined && bytes.length < minBytes) return null;
  return bytes;
}

function verifyLaneV2Local(lane, expectedPol) {
  if (!lane || typeof lane !== "object" || Array.isArray(lane)) return null;
  if (Object.keys(lane).sort().join(",") !== "ciphertext,coord,iv") return null;
  const coord = verifyCoordinateLocal(lane.coord);
  if (!coord || coord.pol !== expectedPol) return null;
  if (!b64uBytes(lane.iv, 12)) return null;
  if (!b64uBytes(lane.ciphertext, undefined, 16)) return null;
  return lane;
}

/** Outer-only check of a WLS_PQ_ENVELOPE/2 attached to a WLS_SELF_CUSTODIAL_TX/2 intent. */
export function verifyAttachedPqEnvelopeV2Local(env, tx) {
  if (!env || typeof env !== "object" || Array.isArray(env)) {
    return { ok: false, error: "Attached pqEnvelope must be a JSON object." };
  }
  const expectedKeys = [
    "aeadScheme", "coordinate", "counter", "createdAt", "envelopeId", "epoch",
    "fromAddress", "hLane", "kdfScheme", "kemCiphertext", "kemScheme", "mode",
    "recipientKemKeyId", "schema", "senderEphemeralKemPublicKey", "senderPublicKey",
    "sessionId", "signature", "signingScheme", "toAddress", "vLane",
  ].join(",");
  if (Object.keys(env).sort().join(",") !== expectedKeys) {
    return { ok: false, error: "Attached PQ v2 pqEnvelope has unexpected or missing fields." };
  }
  if (env.schema !== PQ_ENVELOPE_V2_SCHEMA) return { ok: false, error: "Unsupported attached pqEnvelope schema." };
  if (
    env.signingScheme !== SCHEME ||
    env.kemScheme !== PQ_V2_KEM_SCHEME ||
    env.aeadScheme !== PQ_AEAD_SCHEME ||
    env.kdfScheme !== PQ_KDF_SCHEME
  ) {
    return { ok: false, error: "Unsupported cryptographic scheme in attached PQ v2 pqEnvelope." };
  }
  if (env.mode !== "oneshot" && env.mode !== "ratchet") {
    return { ok: false, error: "Invalid attached pqEnvelope mode." };
  }
  if (typeof env.sessionId !== "string" || !SESSION_ID_RE.test(env.sessionId)) {
    return { ok: false, error: "Invalid sessionId in attached pqEnvelope." };
  }
  if (typeof env.epoch !== "number" || !Number.isSafeInteger(env.epoch) || env.epoch < 0) {
    return { ok: false, error: "Invalid epoch in attached pqEnvelope." };
  }
  if (typeof env.counter !== "number" || !Number.isSafeInteger(env.counter) || env.counter < 0) {
    return { ok: false, error: "Invalid counter in attached pqEnvelope." };
  }
  if (!DEVICE_ADDR_RE.test(env.fromAddress) || !DEVICE_ADDR_RE.test(env.toAddress)) {
    return { ok: false, error: "Invalid addresses in attached pqEnvelope." };
  }
  const senderKey = b64uBytes(env.senderPublicKey, 1952);
  if (!senderKey) return { ok: false, error: "Invalid senderPublicKey in attached PQ v2 pqEnvelope." };
  if (env.fromAddress !== tx.fromAddress || senderKey.toString("hex") !== tx.publicKey) {
    return { ok: false, error: "Attached pqEnvelope sender does not match transaction signer." };
  }
  if (env.toAddress !== tx.toAddress) {
    return { ok: false, error: "Attached pqEnvelope recipient does not match transaction toAddress." };
  }
  if (env.senderEphemeralKemPublicKey !== null && !b64uBytes(env.senderEphemeralKemPublicKey, 1216)) {
    return { ok: false, error: "Invalid senderEphemeralKemPublicKey in attached PQ v2 pqEnvelope." };
  }
  if (typeof env.recipientKemKeyId !== "string" || !HEX64_RE.test(env.recipientKemKeyId)) {
    return { ok: false, error: "Invalid recipientKemKeyId in attached pqEnvelope." };
  }
  if (env.kemCiphertext !== null && !b64uBytes(env.kemCiphertext, 1120)) {
    return { ok: false, error: "Invalid kemCiphertext in attached PQ v2 pqEnvelope." };
  }
  if (!isIsoUtc(env.createdAt)) return { ok: false, error: "Invalid createdAt in attached pqEnvelope." };
  const coord = verifyCoordinateLocal(env.coordinate);
  if (!coord) return { ok: false, error: "Invalid coordinate in attached pqEnvelope." };
  if (coord.dir !== "+k") return { ok: false, error: 'Attached wallet pqEnvelope must use outbound direction "+k".' };
  if (coord.pol !== "H") return { ok: false, error: 'Attached PQ v2 pqEnvelope must use coordinate pol "H".' };
  if (env.mode === "oneshot") {
    if (env.kemCiphertext === null) {
      return { ok: false, error: "Oneshot attached PQ v2 pqEnvelope must include kemCiphertext." };
    }
    if (env.senderEphemeralKemPublicKey !== null || env.epoch !== 0 || env.counter !== 0) {
      return { ok: false, error: "Oneshot attached PQ v2 pqEnvelope must use epoch 0, counter 0 and no ephemeral key." };
    }
  }
  const vLane = verifyLaneV2Local(env.vLane, "V");
  const hLane = verifyLaneV2Local(env.hLane, "H");
  if (!vLane || !hLane) return { ok: false, error: "Invalid H/V encrypted lanes in attached pqEnvelope." };
  if (
    vLane.coord.wdm !== coord.wdm || vLane.coord.oam !== coord.oam || vLane.coord.dir !== coord.dir ||
    hLane.coord.wdm !== coord.wdm || hLane.coord.oam !== coord.oam || hLane.coord.dir !== coord.dir
  ) {
    return { ok: false, error: "Attached pqEnvelope lane coordinates do not match envelope coordinate." };
  }
  if (typeof env.envelopeId !== "string" || !HEX64_RE.test(env.envelopeId)) {
    return { ok: false, error: "Invalid envelopeId in attached pqEnvelope." };
  }
  if (tx.payloadHash !== env.envelopeId) {
    return { ok: false, error: "Transaction payloadHash must equal attached pqEnvelope.envelopeId." };
  }
  const sigBytes = b64uBytes(env.signature, 3309);
  if (!sigBytes) return { ok: false, error: "Invalid ML-DSA-65 signature in attached PQ v2 pqEnvelope." };
  const { envelopeId, signature, ...unsignedEnv } = env;
  const canonicalEnv = canonical([PQ_ENVELOPE_V2_SIGN_DOMAIN, unsignedEnv]);
  if (sha256Hex(canonicalEnv) !== envelopeId) {
    return { ok: false, error: "Attached pqEnvelope envelopeId does not match canonical payload." };
  }
  let envSigOk = false;
  try {
    envSigOk = ml_dsa65.verify(new Uint8Array(sigBytes), utf8.encode(canonicalEnv), new Uint8Array(senderKey));
  } catch {
    envSigOk = false;
  }
  if (!envSigOk) return { ok: false, error: "Attached pqEnvelope ML-DSA-65 signature verification failed." };
  return { ok: true };
}

export function verifyEnvelopeLocal(envelope, nowMs = Date.now()) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    return { ok: false, error: "Transaction must be a JSON object." };
  }
  const hasPq = Object.prototype.hasOwnProperty.call(envelope, "pqEnvelope") && envelope.pqEnvelope !== undefined;
  const maxBytes = hasPq ? MAX_BODY_BYTES : MAX_PLAIN_BODY_BYTES;
  if (utf8.encode(JSON.stringify(envelope)).length > maxBytes) {
    return { ok: false, error: "Transaction envelope exceeds maximum byte size." };
  }
  const { txId, signature, ...unsigned } = envelope;
  const baseKeys = [
    "amountSats", "createdAt", "custody", "expiresAt", "fromAddress", "kind",
    "nonce", "payloadHash", "publicKey", "schema", "scheme", "toAddress",
  ];
  const expectedKeys = (hasPq ? [...baseKeys, "pqEnvelope"].sort() : baseKeys).join(",");
  if (Object.keys(unsigned).sort().join(",") !== expectedKeys) {
    return { ok: false, error: "Unexpected or missing fields (only address-only fields are allowed)." };
  }
  if (unsigned.schema !== SCHEMA && unsigned.schema !== SCHEMA_V2) return { ok: false, error: "Unsupported schema." };
  const isV2 = unsigned.schema === SCHEMA_V2;
  if (isV2 && !hasPq) {
    return { ok: false, error: "WLS_SELF_CUSTODIAL_TX/2 intents must carry a WLS_PQ_ENVELOPE/2 memo." };
  }
  if (!KINDS.has(unsigned.kind)) return { ok: false, error: "Unsupported transaction kind." };
  if (!DEVICE_ADDR_RE.test(unsigned.fromAddress)) return { ok: false, error: "Invalid sender wls1 address." };
  if (!RECIPIENT_ADDR_RE.test(unsigned.toAddress)) return { ok: false, error: "Invalid recipient address." };
  if (!SATS_INT_RE.test(unsigned.amountSats)) return { ok: false, error: "Invalid amountSats." };
  const amount = BigInt(unsigned.amountSats);
  if (amount > MAX_AMOUNT_SATS) return { ok: false, error: "amountSats exceeds maximum limit." };
  if (unsigned.kind !== "transfer_intent" && amount !== 0n) {
    return { ok: false, error: "Non-transfer intents must set amountSats to 0." };
  }
  if (typeof unsigned.nonce !== "number" || !Number.isSafeInteger(unsigned.nonce) || unsigned.nonce < 0) {
    return { ok: false, error: "Invalid nonce." };
  }
  if (!isIsoUtc(unsigned.createdAt) || !isIsoUtc(unsigned.expiresAt)) {
    return { ok: false, error: "Invalid timestamps." };
  }
  const createdMs = Date.parse(unsigned.createdAt);
  const expiresMs = Date.parse(unsigned.expiresAt);
  if (expiresMs <= createdMs || expiresMs - createdMs > MAX_TTL_MS) {
    return { ok: false, error: "Invalid transaction TTL window." };
  }
  if (nowMs > expiresMs) return { ok: false, error: "Transaction intent has expired." };
  if (unsigned.payloadHash !== null && !HEX64_RE.test(unsigned.payloadHash)) {
    return { ok: false, error: "Invalid payloadHash." };
  }
  if (unsigned.scheme !== SCHEME || unsigned.custody !== CUSTODY) {
    return { ok: false, error: "Invalid scheme or custody declaration." };
  }
  if (!PUBKEY_HEX_RE.test(unsigned.publicKey)) return { ok: false, error: "Invalid ML-DSA-65 public key." };
  if (typeof txId !== "string" || !HEX64_RE.test(txId)) return { ok: false, error: "Invalid txId." };
  if (typeof signature !== "string" || !SIG_HEX_RE.test(signature)) return { ok: false, error: "Invalid signature format." };

  const derivedAddr = `wls1${sha256Hex(`${ADDR_DOMAIN}${unsigned.publicKey}`).slice(0, 40)}`;
  if (derivedAddr !== unsigned.fromAddress) {
    return { ok: false, error: "fromAddress does not match embedded public key." };
  }
  if (hasPq) {
    const envSchema = unsigned.pqEnvelope && typeof unsigned.pqEnvelope === "object" ? unsigned.pqEnvelope.schema : undefined;
    if (isV2 && envSchema === PQ_ENVELOPE_SCHEMA) {
      return { ok: false, error: "WLS_SELF_CUSTODIAL_TX/2 intents carry WLS_PQ_ENVELOPE/2 memos only." };
    }
    if (!isV2 && envSchema === PQ_ENVELOPE_V2_SCHEMA) {
      return { ok: false, error: "A WLS_PQ_ENVELOPE/2 memo requires a WLS_SELF_CUSTODIAL_TX/2 intent." };
    }
    const pqCheck = isV2
      ? verifyAttachedPqEnvelopeV2Local(unsigned.pqEnvelope, unsigned)
      : verifyAttachedPqEnvelopeLocal(unsigned.pqEnvelope, unsigned);
    if (!pqCheck.ok) return pqCheck;
  }
  const canonicalPayload = canonical([isV2 ? TX_DOMAIN_V2 : TX_DOMAIN, unsigned]);
  const expectedTxId = sha256Hex(canonicalPayload);
  if (expectedTxId !== txId) {
    return { ok: false, error: "txId does not match canonical payload." };
  }
  let sigOk = false;
  try {
    sigOk = ml_dsa65.verify(fromHex(signature), utf8.encode(canonicalPayload), fromHex(unsigned.publicKey));
  } catch {
    sigOk = false;
  }
  if (!sigOk) return { ok: false, error: "ML-DSA-65 signature verification failed." };
  return { ok: true, tx: { ...unsigned, txId, signature } };
}

export function computeRoot(txIds) {
  const sorted = [...new Set(txIds)].sort();
  return sha256Hex(canonical(["NEXUS-WLS-MEMPOOL-ROOT-V1", sorted]));
}

export function createCommunityRelay(options = {}) {
  const label = String(options.label || "Community WLS Relay");
  const disclosure = String(
    options.disclosure || "Independent community relay — verifies ML-DSA-65 device signatures locally with zero wnsp.io dependency.",
  );
  const maxEntries = Number(options.maxEntries || 2000);
  const maxPerAddress = Number(options.maxPerAddress || 64);
  const maxBlockBytes = Math.max(
    MAX_BODY_BYTES + BLOCK_HEADER_OVERHEAD_BYTES,
    Math.min(MAX_BLOCK_BODY_BYTES, Number(options.maxBlockBytes || MAX_BLOCK_BODY_BYTES)),
  );
  const dataFile = options.dataFile || null;
  const blocksFile = options.blocksFile || null;
  const sealer = loadOrCreateSealerIdentity(options.sealerKeyFile || null);
  const allowLocalPeers = Boolean(options.allowLocalPeers);
  const gossipOnAdmit = options.gossipOnAdmit !== false;
  const peerTimeoutMs = Number(options.peerTimeoutMs || PEER_TIMEOUT_MS);
  const peers = (Array.isArray(options.peers) ? options.peers : [])
    .map((p) => normalizePeerUrl(p, { allowLocalPeers }))
    .filter(Boolean);
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  /** @type {Map<string, any>} */
  const mempool = new Map();
  /** @type {any[]} */
  const blocks = [];
  /** @type {Set<string>} */
  const sealedTxIds = new Set();
  /** @type {Set<string>} */
  const blockHashes = new Set();
  let syncInFlight = false;
  /** @type {ReturnType<typeof setInterval> | null} */
  let syncTimer = null;

  function pruneExpired(nowMs = Date.now()) {
    for (const [txId, entry] of mempool.entries()) {
      if (nowMs > Date.parse(entry.expiresAt)) {
        mempool.delete(txId);
      }
    }
  }

  function countForAddress(addr) {
    let n = 0;
    for (const entry of mempool.values()) {
      if (entry.fromAddress === addr) n++;
    }
    return n;
  }

  async function gossipTxToPeers(tx) {
    if (!gossipOnAdmit || peers.length === 0) return { pushed: 0, errors: [] };
    const body = JSON.stringify(tx);
    let pushed = 0;
    const errors = [];
    await Promise.all(
      peers.map(async (peer) => {
        try {
          const res = await fetchImpl(`${peer}/mempool/tx`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: AbortSignal.timeout(peerTimeoutMs),
          });
          if (res.ok) pushed++;
          else errors.push(`${peer}: HTTP ${res.status}`);
        } catch (err) {
          errors.push(`${peer}: ${err instanceof Error ? err.message : "push failed"}`);
        }
      }),
    );
    return { pushed, errors };
  }

  function admit(envelope, { persist = true, nowMs = Date.now(), gossip = false } = {}) {
    pruneExpired(nowMs);
    const check = verifyEnvelopeLocal(envelope, nowMs);
    if (!check.ok) return { admitted: false, status: 400, error: check.error };
    const tx = check.tx;
    if (mempool.has(tx.txId)) {
      return { admitted: true, duplicate: true, txId: tx.txId, mempoolRoot: computeRoot([...mempool.keys()]) };
    }
    if (mempool.size >= maxEntries) {
      return { admitted: false, status: 429, error: "Relay mempool capacity reached." };
    }
    if (countForAddress(tx.fromAddress) >= maxPerAddress) {
      return { admitted: false, status: 429, error: "Per-address mempool quota reached on this relay." };
    }
    mempool.set(tx.txId, tx);
    if (persist && dataFile) {
      mkdirSync(dirname(dataFile), { recursive: true });
      appendFileSync(dataFile, `${JSON.stringify(tx)}\n`, "utf8");
    }
    if (gossip && gossipOnAdmit && peers.length > 0) {
      // Fire-and-forget fan-out; duplicates on peers return 200 and do not re-push
      void gossipTxToPeers(tx);
    }
    return { admitted: true, duplicate: false, txId: tx.txId, mempoolRoot: computeRoot([...mempool.keys()]) };
  }

  async function gossipBlockToPeers(block) {
    if (!gossipOnAdmit || peers.length === 0) return { pushed: 0, errors: [] };
    const body = JSON.stringify(block);
    let pushed = 0;
    const errors = [];
    await Promise.all(
      peers.map(async (peer) => {
        try {
          const res = await fetchImpl(`${peer}/blocks`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            signal: AbortSignal.timeout(peerTimeoutMs),
          });
          if (res.ok) pushed++;
          else errors.push(`${peer}: HTTP ${res.status}`);
        } catch (err) {
          errors.push(`${peer}: ${err instanceof Error ? err.message : "block push failed"}`);
        }
      }),
    );
    return { pushed, errors };
  }

  function latestBlockHash() {
    return blocks.length > 0 ? blocks[blocks.length - 1].blockHash : GENESIS_PREV_HASH;
  }

  function admitBlock(block, { persist = true, nowMs = Date.now(), gossip = false } = {}) {
    if (block && typeof block.blockHash === "string" && blockHashes.has(block.blockHash)) {
      return { admitted: true, duplicate: true, blockHash: block.blockHash, height: block.height };
    }
    const expectedPrev = latestBlockHash();
    const expectedHeight = blocks.length;
    if (block?.height !== expectedHeight) {
      return { admitted: false, status: 409, error: `Expected block height ${expectedHeight}, got ${block?.height}.` };
    }
    const check = verifyBlockLocal(block, {
      expectedPreviousBlockHash: expectedPrev,
      nowMs,
      maxBlockBytes,
    });
    if (!check.ok) return { admitted: false, status: 400, error: check.error };
    blocks.push(check.block);
    blockHashes.add(check.block.blockHash);
    for (const txId of check.txIds) sealedTxIds.add(txId);
    if (persist && blocksFile) {
      mkdirSync(dirname(blocksFile), { recursive: true });
      appendFileSync(blocksFile, `${JSON.stringify(check.block)}\n`, "utf8");
    }
    if (gossip && gossipOnAdmit && peers.length > 0) {
      void gossipBlockToPeers(check.block);
    }
    return { admitted: true, duplicate: false, blockHash: check.block.blockHash, height: check.block.height };
  }

  async function sealBlock({ nowMs = Date.now(), gossip = true } = {}) {
    pruneExpired(nowMs);
    const candidates = [...mempool.values()]
      .filter((tx) => !sealedTxIds.has(tx.txId))
      .sort((a, b) => (a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0));
    if (candidates.length === 0) {
      return { sealed: false, status: 409, error: "No unsealed transactions in mempool to seal." };
    }
    const txByteBudget = maxBlockBytes - BLOCK_HEADER_OVERHEAD_BYTES;
    const unsealed = [];
    let usedBytes = 0;
    for (const tx of candidates) {
      if (unsealed.length >= MAX_BLOCK_TXS) break;
      const txBytes = utf8.encode(JSON.stringify(tx)).length + (unsealed.length > 0 ? 1 : 0);
      if (unsealed.length > 0 && usedBytes + txBytes > txByteBudget) break;
      if (txBytes > txByteBudget) {
        return {
          sealed: false,
          status: 413,
          error: "Transaction exceeds relay block serialized byte budget.",
        };
      }
      unsealed.push(tx);
      usedBytes += txBytes;
    }
    const header = {
      schema: BLOCK_SCHEMA,
      height: blocks.length,
      previousBlockHash: latestBlockHash(),
      merkleRoot: computeRoot(unsealed.map((t) => t.txId)),
      txCount: unsealed.length,
      sealedAt: new Date(nowMs).toISOString(),
      sealerAddress: sealer.address,
      sealerPublicKey: sealer.publicKey,
      scheme: SCHEME,
      custody: CUSTODY,
    };
    const canonicalPayload = canonical([BLOCK_DOMAIN, header]);
    const blockHash = sha256Hex(canonicalPayload);
    const signature = toHex(ml_dsa65.sign(utf8.encode(canonicalPayload), fromHex(sealer.secretKey)));
    const block = { ...header, transactions: unsealed, blockHash, signature };
    if (utf8.encode(JSON.stringify(block)).length > maxBlockBytes) {
      return {
        sealed: false,
        status: 413,
        error: `Sealed block exceeds maximum byte budget (${maxBlockBytes} bytes).`,
      };
    }
    const res = admitBlock(block, { persist: true, nowMs, gossip: false });
    if (!res.admitted) return { sealed: false, status: res.status || 400, error: res.error };
    let gossipResult = { pushed: 0, errors: [] };
    if (gossip && gossipOnAdmit && peers.length > 0) {
      gossipResult = await gossipBlockToPeers(block);
    }
    return { sealed: true, block, gossipPushed: gossipResult.pushed };
  }

  // Hydrate persisted JSONL on startup (re-verifying every signature!)
  if (dataFile && existsSync(dataFile)) {
    const lines = readFileSync(dataFile, "utf8").split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        admit(JSON.parse(line), { persist: false, gossip: false });
      } catch {
        // Skip corrupted or expired lines safely
      }
    }
  }
  if (blocksFile && existsSync(blocksFile)) {
    const lines = readFileSync(blocksFile, "utf8").split("\n").filter(Boolean);
    for (const line of lines) {
      try {
        admitBlock(JSON.parse(line), { persist: false, gossip: false });
      } catch {
        // Skip corrupted lines safely
      }
    }
  }

  /**
   * Bandwidth-saving delta sync:
   * 1. Fetch peer's lightweight /mempool/ids (just txIds + mempoolRoot).
   * 2. If mempoolRoot matches ours, skip completely (0 tx downloads).
   * 3. Otherwise fetch ONLY missing txIds via /mempool/tx/:txId and verify ML-DSA-65 locally.
   * 4. Falls back to full /mempool if talking to an older peer without /mempool/ids.
   */
  async function syncFromPeers(peerList = peers) {
    if (syncInFlight) {
      return {
        peersChecked: 0,
        skippedUnchanged: 0,
        imported: 0,
        rejected: 0,
        errors: [],
        busy: true,
        count: mempool.size,
        mempoolRoot: computeRoot([...mempool.keys()]),
      };
    }
    syncInFlight = true;
    const summary = { peersChecked: 0, skippedUnchanged: 0, imported: 0, rejected: 0, errors: [] };
    try {
      pruneExpired();
      for (const rawPeer of peerList) {
        const peer = normalizePeerUrl(rawPeer, { allowLocalPeers });
        if (!peer) {
          summary.errors.push(`Rejected unsafe peer URL: ${String(rawPeer)}`);
          continue;
        }
        summary.peersChecked++;
        try {
          const localRoot = computeRoot([...mempool.keys()]);
          const idsRes = await fetchImpl(`${peer}/mempool/ids`, {
            signal: AbortSignal.timeout(peerTimeoutMs),
          });

          if (idsRes.ok) {
            const idsBody = await idsRes.json();
            if (typeof idsBody?.mempoolRoot === "string" && idsBody.mempoolRoot === localRoot) {
              summary.skippedUnchanged++;
              continue;
            }
            const peerIds = Array.isArray(idsBody?.txIds) ? idsBody.txIds : [];
            const missing = peerIds
              .filter((id) => typeof id === "string" && HEX64_RE.test(id) && !mempool.has(id))
              .slice(0, MAX_DELTA_BATCH);

            for (const txId of missing) {
              const txRes = await fetchImpl(`${peer}/mempool/tx/${txId}`, {
                signal: AbortSignal.timeout(peerTimeoutMs),
              });
              if (!txRes.ok) continue;
              const txBody = await txRes.json();
              const r = admit(txBody?.transaction, { gossip: false });
              if (r.admitted && !r.duplicate) summary.imported++;
              else if (!r.admitted) summary.rejected++;
            }
            continue;
          }

          // Fallback for older peers that only expose /mempool
          const res = await fetchImpl(`${peer}/mempool`, {
            signal: AbortSignal.timeout(peerTimeoutMs),
          });
          if (!res.ok) {
            summary.errors.push(`${peer}: HTTP ${res.status}`);
            continue;
          }
          const body = await res.json();
          const items = Array.isArray(body?.transactions) ? body.transactions : [];
          for (const tx of items) {
            const r = admit(tx, { gossip: false });
            if (r.admitted && !r.duplicate) summary.imported++;
            else if (!r.admitted) summary.rejected++;
          }
        } catch (err) {
          summary.errors.push(`${peer}: ${err instanceof Error ? err.message : "sync failed"}`);
        }
      }
      return { ...summary, count: mempool.size, mempoolRoot: computeRoot([...mempool.keys()]) };
    } finally {
      syncInFlight = false;
    }
  }

  function startAutoSync(intervalMs = 30_000) {
    stopAutoSync();
    const safeMs = Math.max(250, Number(intervalMs) || 30_000);
    if (peers.length === 0) return;
    syncTimer = setInterval(() => {
      void syncFromPeers();
    }, safeMs);
    if (typeof syncTimer.unref === "function") syncTimer.unref();
  }

  function stopAutoSync() {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
  }

  function snapshot() {
    pruneExpired();
    const transactions = [...mempool.values()].sort((a, b) => a.txId.localeCompare(b.txId));
    return {
      schema: "WLS_COMMUNITY_RELAY_MEMPOOL/1",
      label,
      disclosure,
      count: transactions.length,
      mempoolRoot: computeRoot(transactions.map((t) => t.txId)),
      transactions,
    };
  }

  function idsSnapshot() {
    pruneExpired();
    const txIds = [...mempool.keys()].sort();
    return {
      schema: "WLS_COMMUNITY_RELAY_IDS/1",
      count: txIds.length,
      mempoolRoot: computeRoot(txIds),
      txIds,
    };
  }

  function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on("data", (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          reject(Object.assign(new Error("Payload too large."), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(Object.assign(new Error("Invalid JSON body."), { status: 400 }));
        }
      });
      req.on("error", reject);
    });
  }

  function sendJson(res, status, data) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", "http://relay.local");

    if (req.method === "GET" && url.pathname === "/health") {
      pruneExpired();
      return sendJson(res, 200, {
        status: "ok",
        label,
        disclosure,
        peerCount: peers.length,
        autoSyncActive: Boolean(syncTimer),
        mempoolCount: mempool.size,
        mempoolRoot: computeRoot([...mempool.keys()]),
        blockHeight: blocks.length,
        latestBlockHash: latestBlockHash(),
        sealerAddress: sealer.address,
      });
    }

    if (req.method === "GET" && url.pathname === "/blocks") {
      return sendJson(res, 200, {
        schema: "WLS_COMMUNITY_RELAY_BLOCKS/1",
        count: blocks.length,
        latestHeight: blocks.length,
        latestBlockHash: latestBlockHash(),
        blocks,
      });
    }

    if (req.method === "GET" && url.pathname === "/blocks/latest") {
      return sendJson(res, 200, {
        ok: true,
        height: blocks.length,
        latestBlockHash: latestBlockHash(),
        block: blocks.length > 0 ? blocks[blocks.length - 1] : null,
      });
    }

    if (req.method === "POST" && url.pathname === "/blocks/seal") {
      const result = await sealBlock({ gossip: true });
      if (!result.sealed) return sendJson(res, result.status || 409, { error: result.error });
      return sendJson(res, 201, result);
    }

    if (req.method === "POST" && url.pathname === "/blocks") {
      try {
        const body = await readJsonBody(req, maxBlockBytes);
        const result = admitBlock(body, { gossip: true });
        if (!result.admitted) return sendJson(res, result.status || 400, { error: result.error });
        return sendJson(res, result.duplicate ? 200 : 201, result);
      } catch (err) {
        return sendJson(res, err?.status || 400, { error: err?.message || "Bad request" });
      }
    }

    if (req.method === "GET" && url.pathname === "/mempool/ids") {
      return sendJson(res, 200, idsSnapshot());
    }

    if (req.method === "GET" && url.pathname === "/mempool") {
      return sendJson(res, 200, snapshot());
    }

    if (req.method === "GET" && url.pathname.startsWith("/mempool/tx/")) {
      pruneExpired();
      const txId = url.pathname.slice("/mempool/tx/".length).toLowerCase();
      if (!HEX64_RE.test(txId)) return sendJson(res, 400, { error: "Invalid txId." });
      const found = mempool.get(txId);
      if (!found) return sendJson(res, 404, { error: "Transaction not found in this relay mempool." });
      return sendJson(res, 200, { transaction: found, mempoolRoot: computeRoot([...mempool.keys()]) });
    }

    if (req.method === "POST" && url.pathname === "/mempool/tx") {
      try {
        const body = await readJsonBody(req);
        const result = admit(body, { gossip: true });
        if (!result.admitted) return sendJson(res, result.status || 400, { error: result.error });
        return sendJson(res, result.duplicate ? 200 : 201, result);
      } catch (err) {
        return sendJson(res, err?.status || 400, { error: err?.message || "Bad request" });
      }
    }

    if (req.method === "POST" && url.pathname === "/mempool/sync") {
      const result = await syncFromPeers();
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: "Not found" });
  });

  server.on("close", () => stopAutoSync());

  if (options.syncIntervalMs && Number(options.syncIntervalMs) > 0) {
    startAutoSync(Number(options.syncIntervalMs));
  }

  return {
    server,
    admit,
    admitBlock,
    sealBlock,
    snapshot,
    idsSnapshot,
    blocksSnapshot: () => ({ count: blocks.length, latestBlockHash: latestBlockHash(), blocks: [...blocks] }),
    syncFromPeers,
    gossipTxToPeers,
    gossipBlockToPeers,
    startAutoSync,
    stopAutoSync,
    sealerAddress: sealer.address,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.RELAY_PORT || 8787);
  const host = process.env.RELAY_HOST || "0.0.0.0";
  const peers = (process.env.RELAY_PEERS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const syncIntervalMs = Number(process.env.RELAY_SYNC_INTERVAL_MS || 30_000);
  const allowLocalPeers = process.env.RELAY_ALLOW_LOCAL_PEERS === "true";
  const relay = createCommunityRelay({
    label: process.env.RELAY_LABEL || "Community WLS Relay",
    disclosure: process.env.RELAY_DISCLOSURE,
    dataFile: process.env.RELAY_DATA_FILE || "./relay-mempool.jsonl",
    blocksFile: process.env.RELAY_BLOCKS_FILE || "./relay-blocks.jsonl",
    sealerKeyFile: process.env.RELAY_SEALER_KEY_FILE || "./relay-sealer-key.json",
    peers,
    allowLocalPeers,
    syncIntervalMs: peers.length > 0 ? syncIntervalMs : 0,
  });
  relay.server.listen(port, host, () => {
    console.log(
      `[wls-community-relay] listening on http://${host}:${port} (${peers.length} peers, auto-sync ${peers.length > 0 ? `${syncIntervalMs}ms` : "off"})`,
    );
  });
}
