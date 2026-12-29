import type { PoolClient } from "pg";
import { nonFinancialWalletWaveBlockAppend } from "../monetary-policy";
import { ELECTION_RECORD_BLOCK_INSERT, electionRecordDigest } from "./wallet-wave-block";

export { electionRecordDigest };

export function electionRecordContent(record: Record<string, unknown>): string {
  return `COMMUNITY_ELECTION[v1]:${JSON.stringify(record)}`;
}

/** Append on the existing NexusOS project chain, not Bitcoin or a constitution amendment. */
export async function appendElectionRecord(client: PoolClient, content: string, recordType = "COMMUNITY_ELECTION"): Promise<number> {
  // A table lock also conflicts with legacy block writers that use different
  // advisory-lock keys. Never mint NXT or touch authority/constitution records.
  await client.query("LOCK TABLE blockchain_blocks IN SHARE ROW EXCLUSIVE MODE");
  const previous = (await client.query(
    "SELECT block_number,psi_channel FROM blockchain_blocks ORDER BY block_number DESC LIMIT 1",
  )).rows[0];
  if (!previous) throw new Error("Blockchain genesis is unavailable");
  const number = previous.block_number + 1;
  const nm = 380 + (160 / 255) * 400;
  const frequency = 299792458 / (nm * 1e-9);
  const energy = 6.62607015e-34 * frequency;
  const params = [number, content, nm, "Ψ(160,0,H)", energy, energy / (299792458 ** 2),
    frequency, previous.psi_channel, JSON.stringify([{ type: recordType,
      digest: electionRecordDigest(content) }])];
  if (recordType === "WALLET_WAVE" || recordType === "WALLET_WAVE_RECEIPT") {
    await nonFinancialWalletWaveBlockAppend(ELECTION_RECORD_BLOCK_INSERT, params, () =>
      client.query(ELECTION_RECORD_BLOCK_INSERT, params),
    );
  } else {
    await client.query(ELECTION_RECORD_BLOCK_INSERT, params);
  }
  // Actual stored-text equality is necessary, not just input hash equality.
  const readback = (await client.query(
    "SELECT content FROM blockchain_blocks WHERE block_number=$1", [number],
  )).rows[0];
  if (readback?.content !== content) throw new Error("Election blockchain readback mismatch");
  return number;
}
