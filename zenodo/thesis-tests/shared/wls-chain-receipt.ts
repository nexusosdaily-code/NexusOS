import { z } from "zod";
import { externalReceipt, bitcoinSats } from "./external-funding";
import { portableCanonical, portableDigest } from "./wls-portable-proof";

/**
 * Address-only public evidence for chain receipts outside internal finance:
 * prospective external Bitcoin funding receipts and verified Lightning payments.
 *
 * External funding receipts are already address-only, so their sealed posting
 * nonce opens the block commitment exactly as finance does.
 *
 * A verified Lightning receipt commits to private provider evidence. Its opening
 * is withheld; the public projection carries the block commitment
 * (`privateCommitment`) and the issuer's signature binds the projection to it.
 * That is issuer-signed linkage, not an independent opening.
 */
export const RECEIPT_LINK_SCHEMA = "wls-receipt-block-link/1";
export const RECEIPT_LINK_MAX_BYTES = 4096;
export const CHAIN_RECEIPT_KINDS = ["external_funding", "verified_lightning"] as const;
export type ChainReceiptKind = typeof CHAIN_RECEIPT_KINDS[number];
export const CHAIN_RECEIPT_LABEL: Record<ChainReceiptKind, string> = {
  external_funding: "External Bitcoin funding receipt",
  verified_lightning: "Verified Lightning payment",
};

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const uuid = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i);
export const monetaryBlockSchema = z.object({
  version: z.literal(1), blockNumber: z.number().int().nonnegative().max(2147483647), receiptId: uuid,
  commitment: hex, previousHash: hex, hash: hex,
}).strict();
export type MonetaryBlock = z.infer<typeof monetaryBlockSchema>;

// Explicit allowlist: no invoice, payment hash, provider account or reference,
// wallet ID, owner ID, name, wave address, memo or authorisation details.
export const lightningPublicRecord = z.object({
  version: z.literal(1), profile: z.literal("verified_lightning_public_v1"), receiptId: uuid,
  operation: z.literal("lightning_payment"), address: externalReceipt.shape.address,
  asset: z.literal("BTC"), network: z.literal("bitcoin-mainnet"),
  amountSats: bitcoinSats, feeSats: z.string().regex(/^(0|[1-9]\d{0,15})$/),
  settlement: z.literal("provider_settled"), fundingReservationReceiptId: uuid.nullable(),
  privateCommitment: hex,
}).strict();
export type LightningPublicRecord = z.infer<typeof lightningPublicRecord>;

export const chainReceiptEvidence = z.discriminatedUnion("kind", [
  z.object({ version: z.literal(1), kind: z.literal("external_funding"), record: externalReceipt, nonce: hex, block: monetaryBlockSchema }).strict(),
  z.object({ version: z.literal(1), kind: z.literal("verified_lightning"), record: lightningPublicRecord, nonce: z.null(), block: monetaryBlockSchema }).strict(),
]);
export type ChainReceiptEvidence = z.infer<typeof chainReceiptEvidence>;
export type ReceiptBlockLink = { schema: typeof RECEIPT_LINK_SCHEMA; receiptKind: ChainReceiptKind; opening: string | null; block: MonetaryBlock };

const digest = (value: unknown) => portableDigest(portableCanonical(value));

/** Offline checks: schema, receipt identity, block hash, and the block commitment. */
export async function verifyChainReceiptEvidence(input: unknown): Promise<ChainReceiptEvidence> {
  const parsed = chainReceiptEvidence.safeParse(input);
  if (!parsed.success) throw new Error("This is not a supported address-only chain receipt.");
  const e = parsed.data;
  const { hash, ...unsigned } = e.block;
  if (e.record.receiptId !== e.block.receiptId) throw new Error("This block belongs to a different receipt.");
  if (await digest(unsigned) !== hash) throw new Error("The block hash does not match its recorded contents.");
  const committed = e.kind === "external_funding"
    ? await digest({ nonce: e.nonce, receipt: e.record }) === e.block.commitment
    : e.record.privateCommitment === e.block.commitment;
  if (!committed) throw new Error("This block does not commit to the imported receipt.");
  return e;
}

export const receiptBlockLink = (e: ChainReceiptEvidence): ReceiptBlockLink =>
  ({ schema: RECEIPT_LINK_SCHEMA, receiptKind: e.kind, opening: e.nonce, block: e.block });

export type ReceiptProofClaimLike = { receiptKind: ChainReceiptKind; receiptId: string };

export async function checkReceiptBlockLink(text: string, claim: ReceiptProofClaimLike, record: unknown) {
  if (new TextEncoder().encode(text).length > RECEIPT_LINK_MAX_BYTES) throw new Error("The block-link file is too large.");
  let link: ReceiptBlockLink;
  try { link = JSON.parse(text); } catch { throw new Error("This is not a readable WLS block-link file."); }
  if (!link || typeof link !== "object" || Object.keys(link).sort().join(",") !== "block,opening,receiptKind,schema" ||
      link.schema !== RECEIPT_LINK_SCHEMA || !CHAIN_RECEIPT_KINDS.includes(link.receiptKind))
    throw new Error("This is not a supported WLS receipt block-link file.");
  if (portableCanonical(link) !== text) throw new Error("The block-link file has an unexpected encoding.");
  if (link.receiptKind !== claim.receiptKind) throw new Error("This block-link file belongs to a different receipt type.");
  if (!link.block || link.block.receiptId !== claim.receiptId) throw new Error("This block-link file belongs to a different receipt.");
  const checked = await verifyChainReceiptEvidence({ version: 1, kind: link.receiptKind, record, nonce: link.opening, block: link.block });
  return { kind: checked.kind, number: checked.block.blockNumber, hash: checked.block.hash,
    commitment: checked.block.commitment, record: checked.record,
    linkage: checked.kind === "external_funding" ? "opened" as const : "issuer_signed" as const };
}
