/** Public records deliberately exclude financial source data and private nonces. */
export type ExplorerIntegrity = "public_linkage_checked" | "reconciliation_required" | "legacy_unverified";
export interface ExplorerBlock {
  id: string;
  blockNumber: number;
  recordedAt: string | null;
  kind: "monetary" | "wls_file" | "wls_build" | "wls_contract" | "legacy";
  version: 1 | 2 | null;
  hash: string | null;
  previousHash: string | null;
  receiptId: string | null;
  commitment: string | null;
  proofCommitment?: string;
  transactionCount: number | null;
  integrity: ExplorerIntegrity;
  previousBlockNumber?: number | null;
  nextBlockNumber?: number | null;
}
export interface ExplorerPage<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  observedAt: string;
}
export interface ExplorerExecution {
  id: string;
  contractId: string;
  contractName: string;
  contractSlug: string;
  executedAt: string | null;
  cycleCount: number;
  halted: boolean;
  truncated: boolean;
  integrity: "legacy_unverified";
}
export interface ExplorerContract {
  id: string;
  name: string;
  slug: string;
  description: string;
  deployedAt: string | null;
}
export interface ExplorerOverview {
  blockCount: number;
  highestBlockNumber: number | null;
  numberingGaps: number;
  monetaryBlockCount: number;
  publicExecutionCount: number;
  observedAt: string;
}
export interface ExplorerSearchResult {
  type: "block" | "receipt" | "execution" | "contract";
  id: string;
  label: string;
}
export const EXPLORER_TRUST =
  "Public linkage checks confirm the versioned block envelope and preceding links in its own record domain, not private source evidence, external settlement, reserves or independent consensus. WLS file records bind saved participant acknowledgements, not remote device attestation. Public WLS build records commit to private run receipts; they do not publish or independently replay the program. Legacy records are not retroactively verified.";
