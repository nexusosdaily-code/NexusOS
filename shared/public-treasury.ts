/** Public treasury statement served at GET /api/public-treasury. Wallet addresses only. */
export type PublicTreasuryJournalKind = "wnusd_mint_fee" | "wsats_mint_fee" | "staking_penalty" | "spectral_ordinal" | "other";

export interface PublicTreasuryStatement {
  observedAt: string;
  reserve: { address: string; nxt: string; lockedNxt: string; internalSats: string };
  journal: {
    entryCount: number;
    /** Sum of recorded NXT units (1 NXT = 100,000,000 units). Not a wallet balance. */
    totalUnits: string;
    entries: { kind: PublicTreasuryJournalKind; units: string; band: string; wavelengthNm: string; recordedAt: string }[];
  };
}

export const TREASURY_POLICY_DATE = "1 December 2026";
