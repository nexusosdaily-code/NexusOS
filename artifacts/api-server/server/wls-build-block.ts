import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { BUILD_ID } from "@shared/wls-build-contract";
import { BUILD_BLOCK_PREFIX, buildBlockHashInput, hasBuildBlockShape, type BuildBlock } from "@shared/wls-build-link";

export { BUILD_BLOCK_PREFIX };
export const BUILD_ZERO = "0".repeat(64);
export const BUILD_CHAIN_LIMIT = 1000;
export const BUILD_BLOCK_INSERT = `INSERT INTO blockchain_blocks
  (id,block_number,content,wavelength_nm,psi_channel,wdm,oam,polarisation,band,
   energy_joules,lambda_mass_kg,frequency_hz,previous_psi,nxt_reward,miner_address,tx_count,transactions)
  VALUES($1,$2,$3,550,'NEXUS-WLS-BUILD-V1',0,0,'H','AUDIT',0,0,0,$4,0,NULL,1,$5::jsonb)`;

export const buildDigest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export const buildBlockHash = (b: Parameters<typeof buildBlockHashInput>[0]) => buildDigest(buildBlockHashInput(b));

function parseBuildBlock(content: unknown, number: number): BuildBlock | null {
  if (typeof content !== "string" || content.length > 1024 || !content.startsWith(BUILD_BLOCK_PREFIX)) return null;
  try {
    const b: unknown = JSON.parse(content.slice(BUILD_BLOCK_PREFIX.length));
    if (!hasBuildBlockShape(b) || b.number !== number || b.hash !== buildBlockHash(b)) return null;
    return b;
  } catch { return null; }
}

export function isWlsBuildBlockAppend(text: string, params: readonly unknown[]) {
  if (text !== BUILD_BLOCK_INSERT || params.length !== 5 || typeof params[0] !== "string" || !BUILD_ID.test(params[0]) ||
      typeof params[1] !== "number" || !Number.isSafeInteger(params[1]) || params[1] < 0 || params[1] > 2147483647 ||
      (params[3] !== null && (typeof params[3] !== "string" || params[3].length > 256))) return false;
  const block = parseBuildBlock(params[2], params[1]);
  return !!block && params[4] === JSON.stringify([block.receiptId]);
}

/** Check the public domain's bounded prefix, not private execution data. */
export async function readBuildChain(c: PoolClient) {
  const { rows } = await c.query(`SELECT id,block_number,tx_count,nxt_reward::text,psi_channel,miner_address,
    CASE WHEN octet_length(content)<=1024 THEN content END AS content,
    CASE WHEN jsonb_typeof(transactions)='array' THEN
      CASE WHEN jsonb_array_length(transactions)=1 AND pg_column_size(transactions)<=128 THEN transactions END END AS transactions
    FROM blockchain_blocks WHERE starts_with(content,$1)
    ORDER BY block_number LIMIT ${BUILD_CHAIN_LIMIT + 1}`, [BUILD_BLOCK_PREFIX]);
  if (rows.length > BUILD_CHAIN_LIMIT) throw new Error("Build linkage capacity exceeded");
  const checked = new Map<string, BuildBlock>();
  const receipts = new Set<string>();
  let previous = BUILD_ZERO;
  for (const row of rows) {
    const block = parseBuildBlock(row.content, row.block_number);
    if (!block || typeof row.id !== "string" || !BUILD_ID.test(row.id) || block.previousHash !== previous ||
        row.tx_count !== 1 || typeof row.nxt_reward !== "string" || !/^0(?:\.0+)?$/.test(row.nxt_reward) ||
        row.psi_channel !== "NEXUS-WLS-BUILD-V1" || row.miner_address !== null ||
        !Array.isArray(row.transactions) || row.transactions.length !== 1 || row.transactions[0] !== block.receiptId ||
        checked.has(row.id) || receipts.has(block.receiptId)) throw new Error("Build linkage requires review");
    checked.set(row.id, block);
    receipts.add(block.receiptId);
    previous = block.hash;
  }
  return checked;
}
