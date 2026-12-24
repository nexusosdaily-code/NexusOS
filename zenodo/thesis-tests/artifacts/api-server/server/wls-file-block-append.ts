import { createHash } from "node:crypto";
import { FILE_PROOF_DOMAIN, fileBlockBytes } from "@shared/wls-portable-proof";

export const WLS_FILE_RECORD_PREFIX = FILE_PROOF_DOMAIN;
export const WLS_FILE_BLOCK_INSERT = `INSERT INTO blockchain_blocks
        (id,block_number,content,wavelength_nm,psi_channel,wdm,oam,polarisation,band,
         energy_joules,lambda_mass_kg,frequency_hz,previous_psi,nxt_reward,miner_address,tx_count,transactions)
        VALUES($1,$2,$3,550,'NEXUS-WLS-FILE-V1',0,0,'H','AUDIT',0,0,0,$4,0,NULL,1,$5::jsonb)`;
export const wlsFileDigest = (value: unknown) => createHash("sha256").update(fileBlockBytes(value)).digest("hex");

/** Exact code-owned zero-value INSERT only. No arbitrary SQL or reward input. */
export function isWlsFileBlockAppend(text: string, params: readonly unknown[]): boolean {
  if (text !== WLS_FILE_BLOCK_INSERT || params.length !== 5) return false;
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  const digest = /^[a-f0-9]{64}$/;
  if (typeof params[0] !== "string" || !uuid.test(params[0]) || !Number.isSafeInteger(params[1]) || Number(params[1]) < 0 ||
      typeof params[2] !== "string" || params[2].length > 2048 || !params[2].startsWith(WLS_FILE_RECORD_PREFIX) ||
      (params[3] !== null && (typeof params[3] !== "string" || params[3].length > 256)) || typeof params[4] !== "string") return false;
  try {
    const b = JSON.parse(params[2].slice(WLS_FILE_RECORD_PREFIX.length));
    return Object.keys(b).sort().join(",") === "commitment,hash,number,previousHash,receiptId,version" &&
      b.version === 1 && b.number === params[1] && typeof b.receiptId === "string" && uuid.test(b.receiptId) &&
      [b.hash, b.previousHash, b.commitment].every(value => typeof value === "string" && digest.test(value)) &&
      b.hash === wlsFileDigest({ domain: WLS_FILE_RECORD_PREFIX, version: b.version, number: b.number,
        receiptId: b.receiptId, previousHash: b.previousHash, commitment: b.commitment }) &&
      params[4] === JSON.stringify([b.receiptId]);
  } catch { return false; }
}
