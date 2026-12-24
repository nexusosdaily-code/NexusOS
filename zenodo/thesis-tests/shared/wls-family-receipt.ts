import {
  PortableProofError, portableCanonical, portableDigest, portableSigningBytes,
  type PortablePinResolver, type PortablePins, type ProofView, type UnsignedPortableProof,
} from "./wls-portable-proof";

/**
 * Privacy-safe, offline-comparable receipt, proof and block-link contracts for
 * the remaining production transaction families:
 *   - nxt_transfer  (`transactions`)
 *   - lightning_tx  (`lightning_transactions`)
 *   - wnusd_tx      (`wnusd_transactions`)
 *   - p2p_receipt   (`p2p_receipts`)
 *   - wave_receipt  (`wave_receipts`)
 *
 * Financial public records expose wallet addresses and cryptographic
 * commitments only — never usernames, personal names, wave addresses, user IDs,
 * wallet IDs, payment hashes, invoices, or private memos/payloads.
 *
 * Non-financial public records (`p2p_receipt`, `wave_receipt`) expose opaque
 * delivery/acknowledgement metadata and cryptographic commitments only — never
 * peer names, user IDs, wave addresses, filenames, message content, or salts.
 *
 * Deliberately does not modify the Stage 1-pinned `shared/wls-portable-proof.ts`
 * format; signed proofs reuse its issuer signing bytes and pin rules.
 */
export const FAMILY_RECEIPT_KINDS = [
  "nxt_transfer",
  "lightning_tx",
  "wnusd_tx",
  "p2p_receipt",
  "wave_receipt",
] as const;
export type FamilyReceiptKind = typeof FAMILY_RECEIPT_KINDS[number];

export const FAMILY_RECEIPT_LABEL: Record<FamilyReceiptKind, string> = {
  nxt_transfer: "NXT transfer",
  lightning_tx: "Lightning transaction",
  wnusd_tx: "WNUSD transaction",
  p2p_receipt: "P2P delivery receipt",
  wave_receipt: "Wave acknowledgement receipt",
};

export const FAMILY_RECEIPT_LINK_SCHEMA = "wls-family-receipt-link/1";
export const FAMILY_RECEIPT_LINK_MAX_BYTES = 4096;
export const FAMILY_PRIVATE_COMMITMENT_DOMAIN = "NEXUS-FAMILY-RECEIPT-PRIVATE-V1";
export const FAMILY_BLOCK_DOMAIN = "NEXUS-FAMILY-RECEIPT-ANCHOR-V1";

const HEX64 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LN_UUID = /^514e0000-0000-5000-8000-([0-9a-f]{12})$/;
const WALLET_ADDR = /^[A-Za-z0-9._:-]{1,128}$/;
const DECIMAL = /^-?\d{1,30}(?:\.\d{1,12})?$/;
const INT_STR = /^-?\d{1,20}$/;
const DAY = 86_400_000;
const utf8 = new TextEncoder();

export function isFamilyReceiptKind(v: unknown): v is FamilyReceiptKind {
  return typeof v === "string" && (FAMILY_RECEIPT_KINDS as readonly string[]).includes(v);
}

/** Bijective RFC-4122 UUID v5-shaped identifier for integer `lightning_transactions.id`. */
export function lightningReceiptId(rowId: number): string {
  if (!Number.isSafeInteger(rowId) || rowId < 1 || rowId > 2_147_483_647) {
    throw new Error("Invalid Lightning transaction row id.");
  }
  return `514e0000-0000-5000-8000-${rowId.toString(16).padStart(12, "0")}`;
}

/** Inverse of `lightningReceiptId`; returns null for non-Lightning UUIDs. */
export function parseLightningReceiptId(receiptId: string): number | null {
  const m = LN_UUID.exec(receiptId.toLowerCase());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return Number.isSafeInteger(n) && n >= 1 && n <= 2_147_483_647 ? n : null;
}

/** Deterministic RFC-4122 UUID v5-shaped identifier derived from `wave_receipts.commitment`. */
export function waveReceiptId(commitment: string): string {
  const c = commitment.toLowerCase();
  if (!HEX64.test(c)) throw new Error("Invalid Wave receipt commitment.");
  return `${c.slice(0, 8)}-${c.slice(8, 12)}-5${c.slice(13, 16)}-8${c.slice(17, 20)}-${c.slice(20, 32)}`;
}

/** Extracts the 12-hex-char commitment prefix for indexed lookup of a `wave_receipt` UUID. */
export function waveCommitmentPrefix(receiptId: string): string | null {
  const lower = receiptId.toLowerCase();
  if (!UUID.test(lower)) return null;
  if (lower[14] !== "5" || lower[19] !== "8") return null;
  return lower.slice(0, 8) + lower.slice(9, 13);
}

export type NxtTransferPublicRecord = {
  version: 1;
  profile: "nxt_transfer_public_v1";
  receiptId: string;
  family: "nxt_transfer";
  fromAddress: string | null;
  toAddress: string | null;
  amount: string;
  fee: string;
  txType: string;
  status: string;
  recordedAt: string;
  confirmedAt: string | null;
  privateCommitment: string;
};

export type LightningTxPublicRecord = {
  version: 1;
  profile: "lightning_tx_public_v1";
  receiptId: string;
  family: "lightning_tx";
  walletAddress: string | null;
  txType: string;
  amountSats: string;
  nxtAmount: string | null;
  status: string;
  recordedAt: string;
  completedAt: string | null;
  privateCommitment: string;
};

export type WnusdTxPublicRecord = {
  version: 1;
  profile: "wnusd_tx_public_v1";
  receiptId: string;
  family: "wnusd_tx";
  walletAddress: string | null;
  txType: string;
  satsDelta: string;
  wnusdDelta: string;
  nxtFee: string;
  colRatioPct: string;
  btcUsdAtTime: string;
  recordedAt: string;
  privateCommitment: string;
};

export type P2pReceiptPublicRecord = {
  version: 1;
  profile: "p2p_receipt_public_v1";
  receiptId: string;
  family: "p2p_receipt";
  transmissionType: string;
  bytesReceived: number | null;
  status: string;
  recordedAt: string;
  privateCommitment: string;
};

export type WaveReceiptPublicRecord = {
  version: 1;
  profile: "wave_receipt_public_v1";
  receiptId: string;
  family: "wave_receipt";
  blockNumber: number;
  ledgerCommitment: string;
  proofType: "authenticated-recipient-acknowledgement";
  recordedAt: string;
  privateCommitment: string;
};

export type FamilyPublicRecord =
  | NxtTransferPublicRecord
  | LightningTxPublicRecord
  | WnusdTxPublicRecord
  | P2pReceiptPublicRecord
  | WaveReceiptPublicRecord;

export type FamilyReceiptBlock = {
  version: 1;
  family: FamilyReceiptKind;
  anchorType: "table_record" | "blockchain_block";
  blockNumber: number | null;
  receiptId: string;
  recordCommitment: string;
  privateCommitment: string;
  hash: string;
};

export type FamilyReceiptEvidence = {
  version: 1;
  kind: FamilyReceiptKind;
  record: FamilyPublicRecord;
  block: FamilyReceiptBlock;
};

export type FamilyReceiptBlockLink = {
  schema: typeof FAMILY_RECEIPT_LINK_SCHEMA;
  family: FamilyReceiptKind;
  block: FamilyReceiptBlock;
};

export type FamilyReceiptProofClaim = {
  family: FamilyReceiptKind;
  receiptId: string;
  recordDigest: string;
  privateCommitment: string;
};

export type FamilyReceiptProofPayload = {
  record: FamilyPublicRecord;
  privateDetails?: Record<string, unknown>;
};

export type FamilyReceiptProof = {
  version: 1;
  kind: "family_receipt";
  keyId: string;
  issuedAt: string;
  claim: FamilyReceiptProofClaim;
  payload: FamilyReceiptProofPayload;
  signature: string;
};

export type FamilyReceiptProofView = Omit<ProofView, "kind"> & {
  kind: "family_receipt";
  familyClaim: Readonly<FamilyReceiptProofClaim>;
  familyRecord: Readonly<FamilyPublicRecord>;
};

const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: unknown, expected: string): v is Record<string, any> => obj(v) && Object.keys(v).sort().join(",") === expected;
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const isDateOrNull = (v: unknown): v is string | null => v === null || isDate(v);
const isWalletOrNull = (v: unknown): v is string | null =>
  v === null || (typeof v === "string" && WALLET_ADDR.test(v) && !v.includes("Ψ") && !v.includes("wnsp://"));
const isShortToken = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 64;
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, pair => Number.parseInt(pair, 16));
const digestOf = (value: unknown) => portableDigest(portableCanonical(value));

export function isFamilyPublicRecord(v: unknown): v is FamilyPublicRecord {
  if (!obj(v) || v.version !== 1 || typeof v.receiptId !== "string" || !UUID.test(v.receiptId)) return false;
  if (typeof v.privateCommitment !== "string" || !HEX64.test(v.privateCommitment)) return false;
  if (!isDate(v.recordedAt)) return false;

  switch (v.family) {
    case "nxt_transfer":
      return keys(v, "amount,confirmedAt,family,fee,fromAddress,privateCommitment,profile,receiptId,recordedAt,status,toAddress,txType,version") &&
        v.profile === "nxt_transfer_public_v1" &&
        isWalletOrNull(v.fromAddress) && isWalletOrNull(v.toAddress) &&
        typeof v.amount === "string" && DECIMAL.test(v.amount) &&
        typeof v.fee === "string" && DECIMAL.test(v.fee) &&
        isShortToken(v.txType) && isShortToken(v.status) && isDateOrNull(v.confirmedAt);
    case "lightning_tx":
      return keys(v, "amountSats,completedAt,family,nxtAmount,privateCommitment,profile,receiptId,recordedAt,status,txType,version,walletAddress") &&
        v.profile === "lightning_tx_public_v1" &&
        isWalletOrNull(v.walletAddress) &&
        isShortToken(v.txType) &&
        typeof v.amountSats === "string" && INT_STR.test(v.amountSats) &&
        (v.nxtAmount === null || (typeof v.nxtAmount === "string" && DECIMAL.test(v.nxtAmount))) &&
        isShortToken(v.status) && isDateOrNull(v.completedAt);
    case "wnusd_tx":
      return keys(v, "btcUsdAtTime,colRatioPct,family,nxtFee,privateCommitment,profile,receiptId,recordedAt,satsDelta,txType,version,walletAddress,wnusdDelta") &&
        v.profile === "wnusd_tx_public_v1" &&
        isWalletOrNull(v.walletAddress) &&
        isShortToken(v.txType) &&
        typeof v.satsDelta === "string" && INT_STR.test(v.satsDelta) &&
        typeof v.wnusdDelta === "string" && DECIMAL.test(v.wnusdDelta) &&
        typeof v.nxtFee === "string" && DECIMAL.test(v.nxtFee) &&
        typeof v.colRatioPct === "string" && DECIMAL.test(v.colRatioPct) &&
        typeof v.btcUsdAtTime === "string" && DECIMAL.test(v.btcUsdAtTime);
    case "p2p_receipt":
      return keys(v, "bytesReceived,family,privateCommitment,profile,receiptId,recordedAt,status,transmissionType,version") &&
        v.profile === "p2p_receipt_public_v1" &&
        isShortToken(v.transmissionType) &&
        (v.bytesReceived === null || (typeof v.bytesReceived === "number" && Number.isSafeInteger(v.bytesReceived) && v.bytesReceived >= 0)) &&
        isShortToken(v.status);
    case "wave_receipt":
      return keys(v, "blockNumber,family,ledgerCommitment,privateCommitment,profile,proofType,receiptId,recordedAt,version") &&
        v.profile === "wave_receipt_public_v1" &&
        Number.isSafeInteger(v.blockNumber) && v.blockNumber >= 0 && v.blockNumber <= 2_147_483_647 &&
        typeof v.ledgerCommitment === "string" && HEX64.test(v.ledgerCommitment) &&
        v.ledgerCommitment === v.privateCommitment &&
        v.receiptId.toLowerCase() === waveReceiptId(v.ledgerCommitment) &&
        v.proofType === "authenticated-recipient-acknowledgement";
    default:
      return false;
  }
}

export function isFamilyBlock(v: unknown): v is FamilyReceiptBlock {
  if (!keys(v, "anchorType,blockNumber,family,hash,privateCommitment,receiptId,recordCommitment,version")) return false;
  if (v.version !== 1 || !isFamilyReceiptKind(v.family)) return false;
  if (v.anchorType !== "table_record" && v.anchorType !== "blockchain_block") return false;
  if (v.anchorType === "blockchain_block") {
    if (!Number.isSafeInteger(v.blockNumber) || v.blockNumber < 0 || v.blockNumber > 2_147_483_647) return false;
  } else if (v.blockNumber !== null) {
    return false;
  }
  return typeof v.receiptId === "string" && UUID.test(v.receiptId) &&
    typeof v.recordCommitment === "string" && HEX64.test(v.recordCommitment) &&
    typeof v.privateCommitment === "string" && HEX64.test(v.privateCommitment) &&
    typeof v.hash === "string" && HEX64.test(v.hash);
}

export const familyPrivateCommitment = (family: FamilyReceiptKind, receiptId: string, privateDetails: Record<string, unknown>) =>
  digestOf({ domain: FAMILY_PRIVATE_COMMITMENT_DOMAIN, family, receiptId, privateDetails });

export const familyRecordCommitment = (record: FamilyPublicRecord) =>
  digestOf({ domain: FAMILY_BLOCK_DOMAIN, record });

export const familyBlockHash = (block: Omit<FamilyReceiptBlock, "hash">) =>
  digestOf({
    domain: FAMILY_BLOCK_DOMAIN,
    version: block.version,
    family: block.family,
    anchorType: block.anchorType,
    blockNumber: block.blockNumber,
    receiptId: block.receiptId,
    recordCommitment: block.recordCommitment,
    privateCommitment: block.privateCommitment,
  });

export async function buildFamilyReceiptBlock(
  record: FamilyPublicRecord,
  anchor: { anchorType: "table_record"; blockNumber: null } | { anchorType: "blockchain_block"; blockNumber: number },
): Promise<FamilyReceiptBlock> {
  const unsigned: Omit<FamilyReceiptBlock, "hash"> = {
    version: 1,
    family: record.family,
    anchorType: anchor.anchorType,
    blockNumber: anchor.blockNumber,
    receiptId: record.receiptId,
    recordCommitment: await familyRecordCommitment(record),
    privateCommitment: record.privateCommitment,
  };
  return { ...unsigned, hash: await familyBlockHash(unsigned) };
}

/** Offline verification of a public Explorer observation for any of the five transaction families. */
export async function verifyFamilyReceiptEvidence(input: unknown): Promise<FamilyReceiptEvidence> {
  if (!keys(input, "block,kind,record,version") || input.version !== 1 || !isFamilyReceiptKind(input.kind) ||
      !isFamilyPublicRecord(input.record) || !isFamilyBlock(input.block)) {
    throw new Error("This is not a supported privacy-safe family receipt record.");
  }
  const e = input as FamilyReceiptEvidence;
  if (e.record.family !== e.kind || e.block.family !== e.kind) {
    throw new Error("This receipt record does not match its declared family.");
  }
  if (e.record.receiptId !== e.block.receiptId) {
    throw new Error("This block anchor belongs to a different receipt.");
  }
  if (e.kind === "wave_receipt") {
    if (e.block.anchorType !== "blockchain_block" || e.block.blockNumber !== (e.record as WaveReceiptPublicRecord).blockNumber) {
      throw new Error("Wave receipt anchor must match its blockchain block number.");
    }
  } else if (e.block.anchorType !== "table_record" || e.block.blockNumber !== null) {
    throw new Error("Unexpected anchor type for this receipt family.");
  }
  const { hash, ...unsigned } = e.block;
  if (await familyBlockHash(unsigned) !== hash) {
    throw new Error("The receipt anchor hash does not match its recorded contents.");
  }
  if (await familyRecordCommitment(e.record) !== e.block.recordCommitment) {
    throw new Error("This anchor does not commit to the receipt record.");
  }
  if (e.record.privateCommitment !== e.block.privateCommitment) {
    throw new Error("The private commitment in the anchor does not match the receipt record.");
  }
  return e;
}

export const familyReceiptBlockLink = (evidence: FamilyReceiptEvidence): FamilyReceiptBlockLink => ({
  schema: FAMILY_RECEIPT_LINK_SCHEMA,
  family: evidence.kind,
  block: evidence.block,
});

/** Offline check of a saved .wlslink file against a signed family receipt claim and record. */
export async function checkFamilyReceiptBlockLink(
  text: string,
  claim: Pick<FamilyReceiptProofClaim, "family" | "receiptId" | "privateCommitment">,
  record: unknown,
) {
  if (utf8.encode(text).length > FAMILY_RECEIPT_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let link: FamilyReceiptBlockLink;
  try { link = JSON.parse(text); } catch { throw new Error("This is not a readable WLS block-link file."); }
  if (!keys(link, "block,family,schema") || link.schema !== FAMILY_RECEIPT_LINK_SCHEMA ||
      !isFamilyReceiptKind(link.family) || !isFamilyBlock(link.block)) {
    throw new Error("This is not a supported WLS family receipt block-link file.");
  }
  if (portableCanonical(link) !== text) throw new Error("The block-link file has an unexpected encoding.");
  if (link.family !== claim.family) throw new Error("This block-link file belongs to a different receipt family.");
  if (link.block.receiptId !== claim.receiptId) throw new Error("This block-link file belongs to a different receipt.");
  const checked = await verifyFamilyReceiptEvidence({ version: 1, kind: link.family, record, block: link.block });
  if (checked.block.privateCommitment !== claim.privateCommitment) {
    throw new Error("The block-link private commitment does not match the signed proof.");
  }
  return {
    family: checked.kind,
    anchorType: checked.block.anchorType,
    blockNumber: checked.block.blockNumber,
    hash: checked.block.hash,
    recordCommitment: checked.block.recordCommitment,
    privateCommitment: checked.block.privateCommitment,
  };
}

export const familyReceiptProofSigningBytes = (proof: Omit<FamilyReceiptProof, "signature">) =>
  portableSigningBytes(proof as unknown as UnsignedPortableProof);

function requireFamily(ok: unknown, message = "Invalid or altered portable proof."): asserts ok {
  if (!ok) throw new PortableProofError(message);
}

/** Offline verification of a signed `family_receipt` .wlsproof against trusted issuer pins. */
export async function verifyFamilyReceiptProof(
  text: string,
  pins: PortablePins | PortablePinResolver,
  now = Date.now(),
): Promise<FamilyReceiptProofView> {
  requireFamily(utf8.encode(text).length <= 128 * 1024, "This proof exceeds the supported size.");
  let p: unknown;
  try { p = JSON.parse(text); } catch { throw new PortableProofError("This is not a readable portable proof."); }
  requireFamily(keys(p, "claim,issuedAt,keyId,kind,payload,signature,version") && p.version === 1 && p.kind === "family_receipt");
  const proof = p as FamilyReceiptProof;
  requireFamily(typeof proof.keyId === "string" && HEX64.test(proof.keyId) && isDate(proof.issuedAt) &&
    typeof proof.signature === "string" && /^[a-f0-9]{128}$/.test(proof.signature));
  requireFamily(keys(proof.claim, "family,privateCommitment,receiptId,recordDigest") &&
    isFamilyReceiptKind(proof.claim.family) && UUID.test(proof.claim.receiptId) &&
    HEX64.test(proof.claim.recordDigest) && HEX64.test(proof.claim.privateCommitment));
  const payloadKeys = obj(proof.payload) ? Object.keys(proof.payload).sort().join(",") : "";
  requireFamily((payloadKeys === "record" || payloadKeys === "privateDetails,record") &&
    isFamilyPublicRecord(proof.payload.record));
  requireFamily(proof.payload.privateDetails === undefined || obj(proof.payload.privateDetails));
  requireFamily(portableCanonical(p) === text, "Proof encoding is not canonical.");

  const pin = typeof pins === "function" ? await pins(proof.keyId) :
    Object.prototype.hasOwnProperty.call(pins, proof.keyId) ? pins[proof.keyId] : undefined;
  requireFamily(pin && !pin.revoked && /^[a-f0-9]{182}$/.test(pin.spki), "The issuer is not trusted by this verifier.");
  requireFamily(await portableDigest(pin.spki) === proof.keyId, "The installed trust material does not match this issuer.");
  const key = await crypto.subtle.importKey("spki", bytes(pin.spki), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const { signature, ...unsigned } = proof;
  requireFamily(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(signature), familyReceiptProofSigningBytes(unsigned)),
    "The issuer signature does not match this proof.");
  requireFamily(Number.isFinite(now) && isDate(pin.notBefore) && proof.issuedAt >= pin.notBefore &&
    (!pin.retiredAt || (isDate(pin.retiredAt) && proof.issuedAt < pin.retiredAt)) &&
    Date.parse(proof.issuedAt) <= now + 300_000, "The proof is outside the trusted time window.");

  const { record, privateDetails } = proof.payload;
  requireFamily(await digestOf(record) === proof.claim.recordDigest, "The receipt record does not match the signed proof.");
  requireFamily(record.family === proof.claim.family && record.receiptId === proof.claim.receiptId &&
    record.privateCommitment === proof.claim.privateCommitment, "The receipt record does not match the signed proof.");
  if (privateDetails && record.family !== "wave_receipt") {
    requireFamily(await familyPrivateCommitment(record.family, record.receiptId, privateDetails) === record.privateCommitment,
      "The private details do not match the committed digest.");
  }

  return {
    kind: "family_receipt",
    issuer: pin.kind,
    issuedAt: proof.issuedAt,
    authenticity: "verified",
    integrity: "verified",
    inclusion: "not-claimed",
    freshness: now - Date.parse(proof.issuedAt) > 7 * DAY ? "stale" : "historical",
    familyClaim: Object.freeze({ ...proof.claim }),
    familyRecord: Object.freeze({ ...record }),
  };
}
