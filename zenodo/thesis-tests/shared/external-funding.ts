import { z } from "zod";

export const bitcoinSats = z.string().regex(/^[1-9]\d{0,15}$/)
  .refine(n => BigInt(n) <= 2_100_000_000_000_000n);
export const fundingRequest = z.object({
  requestId: z.string().uuid(),
  paymentHash: z.string().regex(/^[a-f0-9]{64}$/),
  amountSats: bitcoinSats,
}).strict();
// Explicit allowlist: no provider account, invoice, reference, owner ID, name,
// wave address, memo, credentials or raw proof belongs in a public receipt.
export const externalReceipt = z.object({
  version: z.literal(1), profile: z.literal("prospective_bitcoin_entitlement"),
  receiptId: z.string().uuid(),
  operation: z.enum(["funding_verified", "payment_reserved", "payment_settled"]),
  address: z.string().regex(/^NXT-[A-Z0-9-]{4,80}$/),
  asset: z.literal("BTC"), network: z.literal("bitcoin-mainnet"),
  amountSats: bitcoinSats, feeSats: z.string().regex(/^(0|[1-9]\d*)$/),
  priorReceiptId: z.string().uuid().nullable(),
}).strict();
export type ExternalReceipt = z.infer<typeof externalReceipt>;
export const EXTERNAL_FUNDING_NOTICE = "Prospective Bitcoin funding entitlements are separate from internal sats. Provider evidence is checked by the service; receipt integrity is not independent proof of custody or consensus. New external spending remains closed pending separate exact founder approval.";
