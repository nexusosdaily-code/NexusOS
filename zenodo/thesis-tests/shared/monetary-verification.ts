/** Wire contract: inclusion and settlement are deliberately separate claims. */
export interface MonetaryReceiptView {
  receiptId: string;
  operation: string;
  asset: "NXT" | "SATS";
  amountUnits: string;
  feeUnits: string;
  decimals: 8 | 0;
  effects?: { asset: "SATS" | "NXT"; account: string; deltaUnits: string; decimals: 0 | 8 }[];
  issuance?: { asset: "WNUSD"; amountUnits: string; decimals: 8; receiptId: string; positionId: string };
  sourceReceiptId: string;
  createdAt: string;
  settlement: "internal_posted";
  inclusion: "verified" | "reconciliation_required";
  blockNumber: number;
  commitment: string;
}

export const MONETARY_VERIFICATION_NOTICE =
  "Internal financial restoration is available at /stake-earn: address-public NXT/internal-sats transfers, founding-rate conversions, " +
  "exact founder-reviewed matured claims and optional original-ratio WNUSD minting/redemption. Unreviewed history remains held. " +
  "NXT-only bundles and funded new staking retain separate profiles. New external payment reservations are paused: internal sats are not Bitcoin funding. Existing reserved-payment evidence and reconciliation remain available. " +
  "Legacy writers, automatic backfills and other financial automation remain paused. No historical balance repair occurs automatically.";

export const MONETARY_TRUST_NOTICE =
  "NexusOS inclusion is an application-managed integrity record, not independent consensus, " +
  "Bitcoin confirmation, proof of reserves, or proof of external settlement. Historical records are not retroactively verified.";

export interface LightningIntentView {
  intentId: string;
  transactionId: number;
  receiptId: string;
  amountSats: string;
  feeReserveSats: string;
  feeSats: string | null;
  state: "pending" | "reconciliation_required" | "settled";
  inclusion: "not_included" | "reconciliation_required" | "verified";
  createdAt: string;
  paymentHash: string;
}
