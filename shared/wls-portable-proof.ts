import type { BuildLinkClaim } from "./wls-build-link";
import { BUILD_PROFILES, type BuildProfile } from "./wls-build-contract";

/** Portable proofs are browser-safe and have no network or issuer-key access. */
export const PORTABLE_PROOF_BYTES = 768 * 1024;
export const PORTABLE_PROGRAM_BYTES = 256 * 1024;
export const FILE_PROOF_DOMAIN = "NEXUS_WLS_FILE_V1:";
export const PORTABLE_RUNTIME = "WLS-PY/1";
export const PORTABLE_FILE_CHAIN_LIMIT = 1000;
const DAY = 86_400_000;
const HEX = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const utf8 = new TextEncoder();

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => [key, ordered(entry)]));
  return value;
}
export const portableCanonical = (value: unknown) => JSON.stringify(ordered(value));
export const fileBlockBytes = (value: unknown) => portableCanonical(value);

export type FileProofBlock = {
  version: 1; number: number; receiptId: string; previousHash: string; commitment: string; hash: string;
};
export type BuildProofClaim = {
  profile: BuildProfile; inputs: []; programDigest: string; resultDigest: string; cycles: number; recordedAt: string;
};
export type FileProofClaim = {
  domain: typeof FILE_PROOF_DOMAIN; targetHash: string; checkpointHash: string; checkpointNumber: number;
};
/** Signed issuer statement that the address-only financial record exists in its verified history. */
export type FinanceProofClaim = { receiptId: string; recordDigest: string; recordVersion: 1 | 2 };
/** Signed issuer statement for an address-only external funding or verified Lightning chain receipt. */
export const RECEIPT_PROOF_KINDS = ["external_funding", "verified_lightning"] as const;
export type ReceiptProofClaim = { receiptKind: typeof RECEIPT_PROOF_KINDS[number]; receiptId: string; recordDigest: string };
export type UnsignedPortableProof = (
  | { version: 1; kind: "build"; claim: BuildProofClaim; payload: { program: string } }
  | { version: 2; kind: "build"; claim: BuildProofClaim & BuildLinkClaim; payload: { program: string } }
  | { version: 1; kind: "file"; claim: FileProofClaim; payload: { chain: FileProofBlock[] } }
  | { version: 1; kind: "finance"; claim: FinanceProofClaim; payload: { record: Record<string, unknown> } }
  | { version: 1; kind: "receipt"; claim: ReceiptProofClaim; payload: { record: Record<string, unknown> } }
) & { keyId: string; issuedAt: string };
export type PortableProof = UnsignedPortableProof & { signature: string };
export type PortablePin = { spki: string; kind: "pilot" | "synthetic"; notBefore: string; retiredAt?: string; revoked?: boolean };
export type PortablePins = Readonly<Record<string, PortablePin>>;
export type PortablePinResolver = (keyId: string) => PortablePin | undefined | Promise<PortablePin | undefined>;
export type ProofView = {
  kind: "build" | "file" | "finance" | "receipt"; issuer: "pilot" | "synthetic"; issuedAt: string;
  authenticity: "verified"; integrity: "verified"; inclusion: "verified" | "not-claimed";
  freshness: "historical" | "stale"; blockNumber?: number; program?: string; resultDigest?: string; cycles?: number;
  profile?: BuildProfile; buildLinkClaim?: Readonly<BuildLinkClaim>;
  fileBlock?: Readonly<Pick<FileProofBlock, "number" | "hash" | "receiptId">>;
  financeClaim?: Readonly<FinanceProofClaim>; financeRecord?: Readonly<Record<string, unknown>>;
  receiptClaim?: Readonly<ReceiptProofClaim>; receiptRecord?: Readonly<Record<string, unknown>>;
};

export class PortableProofError extends Error {}
function requireProof(value: unknown, error = "Invalid or altered portable proof."): asserts value {
  if (!value) throw new PortableProofError(error);
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fields = (v: unknown, keys: string): v is Record<string, unknown> => record(v) && Object.keys(v).sort().join(",") === keys;
const hex = (s: unknown, regex = HEX): s is string => typeof s === "string" && regex.test(s);
const number = (v: unknown, min = 0, max = 2147483647): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const date = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const bytesFromHex = (s: string) => Uint8Array.from(s.match(/../g)!, pair => Number.parseInt(pair, 16));
const bytesToHex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), n => n.toString(16).padStart(2, "0")).join("");
export const portableDigest = async (text: string) => bytesToHex(await crypto.subtle.digest("SHA-256", utf8.encode(text)));

export const portableSigningBytes = (proof: UnsignedPortableProof) => utf8.encode(portableCanonical([
  "NEXUS-WLS-PORTABLE-PROOF", proof.version, proof.kind, proof.keyId, proof.issuedAt, proof.claim,
]));

function blockShape(block: unknown): block is FileProofBlock {
  return fields(block, "commitment,hash,number,previousHash,receiptId,version") && block.version === 1 &&
    number(block.number) && hex(block.receiptId, ID) && hex(block.hash) && hex(block.previousHash) && hex(block.commitment);
}

function parseProof(text: string): PortableProof {
  requireProof(text.length <= PORTABLE_PROOF_BYTES && utf8.encode(text).length <= PORTABLE_PROOF_BYTES,
    "This proof exceeds the supported size.");
  let envelope: unknown;
  try { envelope = JSON.parse(text); } catch { throw new PortableProofError("This is not a readable portable proof."); }
  requireProof(record(envelope), "This is not a readable portable proof.");
  requireProof(envelope.schema !== "wls-verifier-audit/1", "This is an audit summary, not a signed proof. Choose the .wlsproof export instead.");
  requireProof(envelope.version === 1 || (envelope.version === 2 && envelope.kind === "build"), "This portable proof version is unsupported.");
  requireProof(fields(envelope, "claim,issuedAt,keyId,kind,payload,signature,version"));
  const { claim, keyId, kind, issuedAt, payload, signature } = envelope;
  requireProof(hex(keyId) && date(issuedAt) && hex(signature, /^[a-f0-9]{128}$/));
  if (kind === "build") {
    requireProof(fields(claim, envelope.version === 2 ? "cycles,inputs,profile,programDigest,receiptTag,recordedAt,resultDigest" :
      "cycles,inputs,profile,programDigest,recordedAt,resultDigest"));
    requireProof(envelope.version !== 2 || hex(claim.receiptTag));
    requireProof(BUILD_PROFILES.includes(claim.profile as BuildProfile), "This WLS runtime profile is unsupported.");
    requireProof(Array.isArray(claim.inputs) && claim.inputs.length === 0 && number(claim.cycles, 1, 2048) &&
      hex(claim.programDigest) && hex(claim.resultDigest) && date(claim.recordedAt) && claim.recordedAt <= issuedAt);
    requireProof(fields(payload, "program") && typeof payload.program === "string" && payload.program.length > 0 &&
      utf8.encode(payload.program).length <= PORTABLE_PROGRAM_BYTES);
  } else if (kind === "file") {
    requireProof(fields(claim, "checkpointHash,checkpointNumber,domain,targetHash") && claim.domain === FILE_PROOF_DOMAIN &&
      hex(claim.targetHash) && hex(claim.checkpointHash) && number(claim.checkpointNumber));
    requireProof(fields(payload, "chain") && Array.isArray(payload.chain) && payload.chain.length > 0 &&
      payload.chain.length <= PORTABLE_FILE_CHAIN_LIMIT && payload.chain.every(blockShape));
  } else if (kind === "finance") {
    requireProof(fields(claim, "receiptId,recordDigest,recordVersion") && hex(claim.receiptId, ID) &&
      hex(claim.recordDigest) && (claim.recordVersion === 1 || claim.recordVersion === 2));
    requireProof(fields(payload, "record") && record(payload.record) && payload.record.receiptId === claim.receiptId);
  } else if (kind === "receipt") {
    requireProof(fields(claim, "receiptId,receiptKind,recordDigest") && hex(claim.receiptId, ID) &&
      hex(claim.recordDigest) && (RECEIPT_PROOF_KINDS as readonly unknown[]).includes(claim.receiptKind));
    requireProof(fields(payload, "record") && record(payload.record) && payload.record.receiptId === claim.receiptId);
  } else throw new PortableProofError("This portable proof type is unsupported.");
  // Only normalise a schema-bounded object. This rejects duplicate names, reordered keys, and alternate byte encodings.
  requireProof(portableCanonical(envelope) === text, "Proof encoding is not canonical.");
  return envelope as PortableProof;
}

export async function verifyPortableProof(text: string, pins: PortablePins | PortablePinResolver, now = Date.now()): Promise<ProofView> {
  const proof = parseProof(text);
  const pin = typeof pins === "function" ? await pins(proof.keyId) :
    Object.prototype.hasOwnProperty.call(pins, proof.keyId) ? pins[proof.keyId] : undefined;
  requireProof(pin && !pin.revoked && hex(pin.spki, /^[a-f0-9]{182}$/), "The issuer is not trusted by this verifier.");
  const spki = bytesFromHex(pin.spki);
  requireProof(await portableDigest(pin.spki) === proof.keyId, "The installed trust material does not match this issuer.");
  const key = await crypto.subtle.importKey("spki", spki, {name: "ECDSA", namedCurve: "P-256"}, false, ["verify"]);
  requireProof(await crypto.subtle.verify({name: "ECDSA", hash: "SHA-256"}, key, bytesFromHex(proof.signature),
    portableSigningBytes(proof)), "The issuer signature does not match this proof.");
  requireProof(Number.isFinite(now) && date(pin.notBefore) && proof.issuedAt >= pin.notBefore &&
    (!pin.retiredAt || (date(pin.retiredAt) && proof.issuedAt < pin.retiredAt)) &&
    Date.parse(proof.issuedAt) <= now + 300_000, "The proof is outside the trusted time window.");
  const common = { issuer: pin.kind, issuedAt: proof.issuedAt, authenticity: "verified", integrity: "verified",
    freshness: now - Date.parse(proof.issuedAt) > 7 * DAY ? "stale" : "historical" } as const;
  if (proof.kind === "build") {
    requireProof(await portableDigest(proof.payload.program) === proof.claim.programDigest, "The compiled program does not match the receipt.");
    let encoded: unknown;
    try { encoded = JSON.parse(proof.payload.program); } catch { throw new PortableProofError("The compiled program is not readable."); }
    requireProof(record(encoded) && encoded.profile === proof.claim.profile, "The compiled program profile does not match the receipt.");
    return {...common, kind: "build", inclusion: "not-claimed", program: proof.payload.program,
      profile: proof.claim.profile,
      resultDigest: proof.claim.resultDigest, cycles: proof.claim.cycles,
      ...(proof.version === 2 ? {buildLinkClaim: Object.freeze(proof.claim)} : {})};
  }
  if (proof.kind === "finance") {
    requireProof(await portableDigest(portableCanonical(proof.payload.record)) === proof.claim.recordDigest,
      "The financial record does not match the signed proof.");
    return {...common, kind: "finance", inclusion: "not-claimed",
      financeClaim: Object.freeze({...proof.claim}), financeRecord: Object.freeze(proof.payload.record)};
  }
  if (proof.kind === "receipt") {
    requireProof(await portableDigest(portableCanonical(proof.payload.record)) === proof.claim.recordDigest,
      "The receipt record does not match the signed proof.");
    return {...common, kind: "receipt", inclusion: "not-claimed",
      receiptClaim: Object.freeze({...proof.claim}), receiptRecord: Object.freeze(proof.payload.record)};
  }
  const {chain} = proof.payload;
  const {targetHash,checkpointHash,checkpointNumber} = proof.claim;
  requireProof(chain[0].hash === targetHash, "The target block does not match the signed proof.");
  const receiptIds = new Set<string>();
  for (const [index, block] of chain.entries()) {
    const {hash, ...unsigned} = block;
    const previous = chain[index - 1];
    requireProof(!receiptIds.has(block.receiptId) && (!previous || (previous.hash === block.previousHash && previous.number < block.number)) &&
      await portableDigest(fileBlockBytes({domain: FILE_PROOF_DOMAIN, ...unsigned})) === hash,
    "A block is missing, out of order, or does not match its recorded hash.");
    receiptIds.add(block.receiptId);
  }
  requireProof(chain.at(-1)!.hash === checkpointHash && chain.at(-1)!.number === checkpointNumber,
    "The chain does not reach the signed checkpoint.");
  const {number: blockNumber, hash, receiptId} = chain[0];
  return {...common, kind: "file", inclusion: "verified", blockNumber,
    fileBlock: Object.freeze({number: blockNumber, hash, receiptId})};
}
