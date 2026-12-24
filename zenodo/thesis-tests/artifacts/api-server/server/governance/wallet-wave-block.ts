import { createHash } from "node:crypto";

export const WALLET_WAVE_BLOCK_PREFIX = "WALLET_WAVE[v1]:";
export const ELECTION_RECORD_BLOCK_INSERT = `
    INSERT INTO blockchain_blocks
      (block_number,content,wavelength_nm,psi_channel,wdm,oam,polarisation,band,
       energy_joules,lambda_mass_kg,frequency_hz,previous_psi,nxt_reward,
       miner_address,tx_count,transactions)
    VALUES ($1,$2,$3,$4,160,0,'H','USER',$5,$6,$7,$8,0,'community-election-ledger',1,$9)
  `;

export function electionRecordDigest(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Exact single-use, zero-value non-financial block predicate for private messages & receipts. */
export function isWalletWaveBlockAppend(text: string, params: readonly unknown[]): boolean {
  if (text !== ELECTION_RECORD_BLOCK_INSERT || params.length !== 9) return false;
  const [number, content, nm, psi, energy, lambdaMass, frequency, prevPsi, txs] = params;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1 || number > 2147483647) return false;
  if (typeof content !== "string" || content.length > 16384 || !content.startsWith(WALLET_WAVE_BLOCK_PREFIX)) return false;
  if (typeof nm !== "number" || !Number.isFinite(nm) || psi !== "Ψ(160,0,H)") return false;
  if (typeof energy !== "number" || !Number.isFinite(energy) || typeof lambdaMass !== "number" || !Number.isFinite(lambdaMass)) return false;
  if (typeof frequency !== "number" || !Number.isFinite(frequency)) return false;
  if (prevPsi !== null && (typeof prevPsi !== "string" || prevPsi.length > 256)) return false;
  const d = electionRecordDigest(content);
  return txs === JSON.stringify([{ type: "WALLET_WAVE", digest: d }]) ||
    txs === JSON.stringify([{ type: "WALLET_WAVE_RECEIPT", digest: d }]);
}
