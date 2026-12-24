import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { portableCanonical } from "@shared/wls-portable-proof";
import { CONTRACT_BLOCK_PREFIX, isContractBlock, type ContractBlock } from "@shared/wls-contract-signature";

/**
 * Zero-value contract-signature blocks. Separate hash chain (like builds) on
 * the shared global block numbering; never grants monetary authority.
 */
export { CONTRACT_BLOCK_PREFIX };
export const CONTRACT_ZERO = "0".repeat(64);
export const CONTRACT_CHAIN_LIMIT = 5000;
export const CONTRACT_PSI = "NEXUS-WLS-CONTRACT-V1";
const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const CONTRACT_BLOCK_INSERT = `INSERT INTO blockchain_blocks
  (id,block_number,content,wavelength_nm,psi_channel,wdm,oam,polarisation,band,
   energy_joules,lambda_mass_kg,frequency_hz,previous_psi,nxt_reward,miner_address,tx_count,transactions)
  VALUES($1,$2,$3,550,'NEXUS-WLS-CONTRACT-V1',0,0,'H','AUDIT',0,0,0,$4,0,NULL,1,$5::jsonb)`;

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
/** Synchronous mirror of the shared contractBlockHash (same canonical bytes). */
export const contractBlockHashSync = (b: Omit<ContractBlock, "hash">) =>
  sha(portableCanonical({ domain: CONTRACT_BLOCK_PREFIX, version: b.version, number: b.number, receiptId: b.receiptId,
    previousHash: b.previousHash, commitment: b.commitment }));

export function parseContractBlock(content: unknown, number: number): ContractBlock | null {
  if (typeof content !== "string" || content.length > 1024 || !content.startsWith(CONTRACT_BLOCK_PREFIX)) return null;
  try {
    const b: unknown = JSON.parse(content.slice(CONTRACT_BLOCK_PREFIX.length));
    if (!isContractBlock(b) || b.number !== number) return null;
    const { hash, ...unsigned } = b;
    return contractBlockHashSync(unsigned) === hash ? b : null;
  } catch { return null; }
}

export function isWlsContractBlockAppend(text: string, params: readonly unknown[]) {
  if (text !== CONTRACT_BLOCK_INSERT || params.length !== 5 || typeof params[0] !== "string" || !ID.test(params[0]) ||
      typeof params[1] !== "number" || !Number.isSafeInteger(params[1]) || params[1] < 0 || params[1] > 2147483647 ||
      (params[3] !== null && (typeof params[3] !== "string" || params[3].length > 256))) return false;
  const block = parseContractBlock(params[2], params[1]);
  return !!block && params[4] === JSON.stringify([block.receiptId]);
}

/** Checks the whole bounded contract chain; any break fails closed. */
export async function readContractChain(c: PoolClient) {
  const { rows } = await c.query(`SELECT id,block_number,tx_count,nxt_reward::text,psi_channel,miner_address,
    CASE WHEN octet_length(content)<=1024 THEN content END AS content,
    CASE WHEN jsonb_typeof(transactions)='array' THEN
      CASE WHEN jsonb_array_length(transactions)=1 AND pg_column_size(transactions)<=128 THEN transactions END END AS transactions
    FROM blockchain_blocks WHERE starts_with(content,$1)
    ORDER BY block_number LIMIT ${CONTRACT_CHAIN_LIMIT + 1}`, [CONTRACT_BLOCK_PREFIX]);
  if (rows.length > CONTRACT_CHAIN_LIMIT) throw new Error("Contract linkage capacity exceeded");
  const checked = new Map<string, ContractBlock>();
  const receipts = new Set<string>();
  let previous = CONTRACT_ZERO;
  for (const row of rows) {
    const block = parseContractBlock(row.content, row.block_number);
    if (!block || typeof row.id !== "string" || !ID.test(row.id) || block.previousHash !== previous ||
        row.tx_count !== 1 || typeof row.nxt_reward !== "string" || !/^0(?:\.0+)?$/.test(row.nxt_reward) ||
        row.psi_channel !== CONTRACT_PSI || row.miner_address !== null ||
        !Array.isArray(row.transactions) || row.transactions.length !== 1 || row.transactions[0] !== block.receiptId ||
        checked.has(row.id) || receipts.has(block.receiptId)) throw new Error("Contract linkage requires review");
    checked.set(row.id, block);
    receipts.add(block.receiptId);
    previous = block.hash;
  }
  return checked;
}
