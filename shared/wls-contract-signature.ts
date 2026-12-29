import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  PortableProofError, portableCanonical, portableDigest, portableSigningBytes, verifyPortableProof,
  type PortablePinResolver, type PortablePins, type ProofView, type UnsignedPortableProof,
} from "./wls-portable-proof";

/**
 * Contract signatures in the shared WLS evidence workflow.
 *
 * The server signs, for the authenticated account, a domain-separated message
 * (receipt, signer key, content hash, time) with that account's ML-DSA-65
 * lattice key. The key is derived and held by the operator (custodial).
 *
 * Three layers, each checkable offline:
 *  - Private signed record: signer public key, key fingerprint and the ML-DSA
 *    signature. Only the owner can export it (inside the .wlsproof).
 *  - Public record (Explorer): receipt ID, content SHA-256, time and a blinded
 *    commitment to the private signed record. No content, account, username,
 *    wave address or key.
 *  - Block: commits to the public record; its block link carries the opening
 *    (nonce) for the private commitment, so the Verifier opens it fully.
 *
 * This file deliberately does not modify the Stage 1-pinned portable proof
 * format. Contract proofs reuse its issuer signing bytes and pin rules.
 */
export const CONTRACT_BLOCK_PREFIX = "NEXUS_WLS_CONTRACT_V1:";
export const CONTRACT_LINK_SCHEMA = "wls-contract-block-link/1";
export const CONTRACT_LINK_MAX_BYTES = 2048;
export const CONTRACT_CONTENT_MAX_BYTES = 64 * 1024;
export const CONTRACT_SIGNATURE_DOMAIN = "NEXUS-WLS-CONTRACT-SIGNATURE-V1";
export const CONTRACT_COMMITMENT_DOMAIN = "NEXUS-WLS-CONTRACT-PRIVATE-V1";
export const CONTRACT_SCHEME = "ML-DSA-65/FIPS-204";
export const CONTRACT_PUBLIC_PROFILE = "wls_contract_signature_public_v1";
export const CONTRACT_LABEL = "Contract signature";
export const CONTRACT_PUBLIC_NOTICE = "Contract signature records show the receipt, the SHA-256 fingerprint of the signed text, the time and a blinded commitment only. Contract text, accounts, usernames, wave addresses and signer keys are never published. The signature is made by the operator on behalf of the signed-in account (custodial key): it is integrity and identity evidence, not legal enforceability.";

const HEX = /^[a-f0-9]{64}$/;
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const PUBLIC_KEY = /^[a-f0-9]{3904}$/;
const SIGNATURE = /^[a-f0-9]{6618}$/;
const DAY = 86_400_000;
const utf8 = new TextEncoder();

export type ContractPublicRecord = {
  version: 1; profile: typeof CONTRACT_PUBLIC_PROFILE; receiptId: string; contentHash: string;
  signedAt: string; scheme: typeof CONTRACT_SCHEME; privateCommitment: string;
};
export type ContractSignedRecord = {
  version: 1; receiptId: string; contentHash: string; signedAt: string; scheme: typeof CONTRACT_SCHEME;
  custody: "operator_custodial"; signerKeyId: string; publicKey: string; signature: string;
};
export type ContractBlock = { version: 1; number: number; receiptId: string; previousHash: string; commitment: string; hash: string };
/** Public Explorer evidence: address-only record and its block. */
export type ContractEvidence = { version: 1; kind: "wls_contract"; record: ContractPublicRecord; block: ContractBlock };
export type ContractBlockLink = { schema: typeof CONTRACT_LINK_SCHEMA; opening: string; block: ContractBlock };
export type ContractProofClaim = { receiptId: string; contentHash: string; signerKeyId: string; recordDigest: string };
export type ContractPayload = { record: ContractPublicRecord; signed: ContractSignedRecord };
export type ContractProof = {
  version: 1; kind: "contract"; keyId: string; issuedAt: string; claim: ContractProofClaim; payload: ContractPayload; signature: string;
};
export type ContractProofView = Omit<ProofView, "kind"> & {
  kind: "contract"; contractClaim: Readonly<ContractProofClaim>; contractRecord: Readonly<ContractPublicRecord>;
  contractSigned: Readonly<ContractSignedRecord>; signatureCheck: "ml-dsa-65-verified";
};
export type AnyProofView = ProofView | ContractProofView;

const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: unknown, expected: string): v is Record<string, any> => obj(v) && Object.keys(v).sort().join(",") === expected;
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, pair => Number.parseInt(pair, 16));
const digestOf = (value: unknown) => portableDigest(portableCanonical(value));

export function isContractPublicRecord(v: unknown): v is ContractPublicRecord {
  return keys(v, "contentHash,privateCommitment,profile,receiptId,scheme,signedAt,version") && v.version === 1 &&
    v.profile === CONTRACT_PUBLIC_PROFILE && typeof v.receiptId === "string" && ID.test(v.receiptId) &&
    HEX.test(v.contentHash) && isDate(v.signedAt) && v.scheme === CONTRACT_SCHEME && HEX.test(v.privateCommitment);
}
export function isContractSignedRecord(v: unknown): v is ContractSignedRecord {
  return keys(v, "contentHash,custody,publicKey,receiptId,scheme,signature,signedAt,signerKeyId,version") && v.version === 1 &&
    typeof v.receiptId === "string" && ID.test(v.receiptId) && HEX.test(v.contentHash) && isDate(v.signedAt) &&
    v.scheme === CONTRACT_SCHEME && v.custody === "operator_custodial" && HEX.test(v.signerKeyId) &&
    typeof v.publicKey === "string" && PUBLIC_KEY.test(v.publicKey) && typeof v.signature === "string" && SIGNATURE.test(v.signature);
}
export function isContractBlock(v: unknown): v is ContractBlock {
  return keys(v, "commitment,hash,number,previousHash,receiptId,version") && v.version === 1 &&
    Number.isSafeInteger(v.number) && v.number >= 0 && v.number <= 2147483647 &&
    typeof v.receiptId === "string" && ID.test(v.receiptId) && [v.hash, v.previousHash, v.commitment].every(h => typeof h === "string" && HEX.test(h));
}

/** Exact bytes the ML-DSA-65 key signs. The account is represented by its lattice key fingerprint. */
export const contractSignatureMessage = (m: { receiptId: string; signerKeyId: string; contentHash: string; signedAt: string }) =>
  utf8.encode(portableCanonical([CONTRACT_SIGNATURE_DOMAIN, m.receiptId, m.signerKeyId, m.contentHash, m.signedAt]));
export const contractSignerKeyId = (publicKeyHex: string) => portableDigest(publicKeyHex);
export const contractContentHash = (content: string) => portableDigest(content);
export const contractPrivateCommitment = (nonce: string, signed: ContractSignedRecord) =>
  digestOf({ domain: CONTRACT_COMMITMENT_DOMAIN, nonce, signed });
export const contractRecordCommitment = (record: ContractPublicRecord) => digestOf({ domain: CONTRACT_BLOCK_PREFIX, record });
export const contractBlockHash = (b: Omit<ContractBlock, "hash">) =>
  digestOf({ domain: CONTRACT_BLOCK_PREFIX, version: b.version, number: b.number, receiptId: b.receiptId,
    previousHash: b.previousHash, commitment: b.commitment });

/** Recomputes the signer fingerprint and checks the ML-DSA-65 signature over the domain-separated message. */
export async function verifyContractSignedRecord(signed: unknown): Promise<ContractSignedRecord> {
  if (!isContractSignedRecord(signed)) throw new PortableProofError("This is not a supported contract signature record.");
  if (await contractSignerKeyId(signed.publicKey) !== signed.signerKeyId)
    throw new PortableProofError("The signer key does not match its fingerprint.");
  let ok = false;
  try { ok = ml_dsa65.verify(bytes(signed.signature), contractSignatureMessage(signed), bytes(signed.publicKey)); } catch { ok = false; }
  if (!ok) throw new PortableProofError("The ML-DSA-65 signature does not match this contract, signer or time.");
  return signed;
}

/** Offline checks of a public Explorer contract record: shape, receipt identity, block hash and commitment. */
export async function verifyContractEvidence(input: unknown): Promise<ContractEvidence> {
  if (!keys(input, "block,kind,record,version") || input.version !== 1 || input.kind !== "wls_contract" ||
      !isContractPublicRecord(input.record) || !isContractBlock(input.block))
    throw new Error("This is not a supported address-only contract signature record.");
  const e = input as ContractEvidence;
  if (e.record.receiptId !== e.block.receiptId) throw new Error("This block belongs to a different contract signature.");
  const { hash, ...unsigned } = e.block;
  if (await contractBlockHash(unsigned) !== hash) throw new Error("The block hash does not match its recorded contents.");
  if (await contractRecordCommitment(e.record) !== e.block.commitment) throw new Error("This block does not commit to the contract signature record.");
  return e;
}

export const contractBlockLink = (block: ContractBlock, opening: string): ContractBlockLink =>
  ({ schema: CONTRACT_LINK_SCHEMA, opening, block });

/** Offline: the block hash, its commitment to the signed public record, and the opened private commitment. */
export async function checkContractBlockLink(text: string, claim: Pick<ContractProofClaim, "receiptId">, payload: ContractPayload) {
  if (utf8.encode(text).length > CONTRACT_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let link: ContractBlockLink;
  try { link = JSON.parse(text); } catch { throw new Error("This is not a readable WLS block-link file."); }
  if (!keys(link, "block,opening,schema") || link.schema !== CONTRACT_LINK_SCHEMA ||
      typeof link.opening !== "string" || !HEX.test(link.opening) || !isContractBlock(link.block))
    throw new Error("This is not a supported WLS contract block-link file.");
  if (portableCanonical(link) !== text) throw new Error("The block-link file has an unexpected encoding.");
  if (link.block.receiptId !== claim.receiptId) throw new Error("This block-link file belongs to a different contract signature.");
  await verifyContractEvidence({ version: 1, kind: "wls_contract", record: payload.record, block: link.block });
  if (await contractPrivateCommitment(link.opening, payload.signed) !== payload.record.privateCommitment)
    throw new Error("This block does not commit to the signer and signature in the imported proof.");
  return { number: link.block.number, hash: link.block.hash, commitment: link.block.commitment, linkage: "opened" as const };
}

export function contractProofPayload(record: ContractPublicRecord, signed: ContractSignedRecord): ContractPayload {
  return { record: JSON.parse(portableCanonical(record)), signed: JSON.parse(portableCanonical(signed)) };
}
export async function contractProofClaim(payload: ContractPayload): Promise<ContractProofClaim> {
  return { receiptId: payload.record.receiptId, contentHash: payload.record.contentHash,
    signerKeyId: payload.signed.signerKeyId, recordDigest: await digestOf(payload) };
}
/** Issuer signing bytes, identical to every other portable proof kind. */
export const contractProofSigningBytes = (proof: Omit<ContractProof, "signature">) =>
  portableSigningBytes(proof as unknown as UnsignedPortableProof);

function requireContract(ok: unknown, message = "Invalid or altered portable proof."): asserts ok {
  if (!ok) throw new PortableProofError(message);
}

function parseContractProof(text: string): ContractProof {
  let p: unknown;
  try { p = JSON.parse(text); } catch { throw new PortableProofError("This is not a readable portable proof."); }
  const fail = (message = "Invalid or altered portable proof.") => { throw new PortableProofError(message); };
  if (!keys(p, "claim,issuedAt,keyId,kind,payload,signature,version") || p.version !== 1 || p.kind !== "contract") fail();
  const proof = p as ContractProof;
  if (!HEX.test(proof.keyId) || !isDate(proof.issuedAt) || typeof proof.signature !== "string" || !/^[a-f0-9]{128}$/.test(proof.signature)) fail();
  if (!keys(proof.claim, "contentHash,receiptId,recordDigest,signerKeyId") || !ID.test(proof.claim.receiptId) ||
      !HEX.test(proof.claim.contentHash) || !HEX.test(proof.claim.recordDigest) || !HEX.test(proof.claim.signerKeyId)) fail();
  if (!keys(proof.payload, "record,signed") || !isContractPublicRecord(proof.payload.record) || !isContractSignedRecord(proof.payload.signed)) fail();
  if (portableCanonical(p) !== text) fail("Proof encoding is not canonical.");
  return proof;
}

/** Offline verification of a contract .wlsproof against already-trusted issuer pins. */
export async function verifyContractProof(text: string, pins: PortablePins | PortablePinResolver, now = Date.now()): Promise<ContractProofView> {
  requireContract(utf8.encode(text).length <= 64 * 1024, "This proof exceeds the supported size.");
  const proof = parseContractProof(text);
  const pin = typeof pins === "function" ? await pins(proof.keyId) :
    Object.prototype.hasOwnProperty.call(pins, proof.keyId) ? pins[proof.keyId] : undefined;
  requireContract(pin && !pin.revoked && /^[a-f0-9]{182}$/.test(pin.spki), "The issuer is not trusted by this verifier.");
  requireContract(await portableDigest(pin.spki) === proof.keyId, "The installed trust material does not match this issuer.");
  const key = await crypto.subtle.importKey("spki", bytes(pin.spki), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const { signature, ...unsigned } = proof;
  requireContract(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(signature), contractProofSigningBytes(unsigned)),
    "The issuer signature does not match this proof.");
  requireContract(Number.isFinite(now) && isDate(pin.notBefore) && proof.issuedAt >= pin.notBefore &&
    (!pin.retiredAt || (isDate(pin.retiredAt) && proof.issuedAt < pin.retiredAt)) &&
    Date.parse(proof.issuedAt) <= now + 300_000, "The proof is outside the trusted time window.");
  const { record, signed } = proof.payload;
  requireContract(await digestOf(proof.payload) === proof.claim.recordDigest, "The contract record does not match the signed proof.");
  requireContract(record.receiptId === proof.claim.receiptId && signed.receiptId === record.receiptId &&
    record.contentHash === proof.claim.contentHash && signed.contentHash === record.contentHash &&
    signed.signedAt === record.signedAt && signed.scheme === record.scheme && signed.signerKeyId === proof.claim.signerKeyId,
  "The contract record does not match the signed proof.");
  await verifyContractSignedRecord(signed);
  return { kind: "contract", issuer: pin.kind, issuedAt: proof.issuedAt, authenticity: "verified", integrity: "verified",
    inclusion: "not-claimed", freshness: now - Date.parse(proof.issuedAt) > 7 * DAY ? "stale" : "historical",
    contractClaim: Object.freeze({ ...proof.claim }), contractRecord: Object.freeze({ ...record }),
    contractSigned: Object.freeze({ ...signed }), signatureCheck: "ml-dsa-65-verified" };
}

/** Dispatches contract proofs here and every other format to the unchanged portable verifier. */
export async function verifyAnyPortableProof(text: string, pins: PortablePins | PortablePinResolver, now = Date.now()): Promise<AnyProofView> {
  let kind: unknown;
  try { const parsed = JSON.parse(text); kind = obj(parsed) ? parsed.kind : undefined; } catch { kind = undefined; }
  return kind === "contract" ? verifyContractProof(text, pins, now) : verifyPortableProof(text, pins, now);
}
