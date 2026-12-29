import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { portableCanonical } from "@shared/wls-portable-proof";
import {
  buildFamilyReceiptBlock,
  familyPrivateCommitment,
  isFamilyReceiptKind,
  lightningReceiptId,
  parseLightningReceiptId,
  verifyFamilyReceiptEvidence,
  waveCommitmentPrefix,
  waveReceiptId,
  type FamilyPublicRecord,
  type FamilyReceiptEvidence,
  type FamilyReceiptKind,
} from "@shared/wls-family-receipt";
import { waveCanonical, waveCommitment } from "./wallet-wave-service";
import type { PortableIssuer } from "./wls-portable-issuer";

/**
 * Read-only public Explorer observation and participant-authenticated receipt
 * export for the five remaining transaction families:
 *   - nxt_transfer  (`transactions`)
 *   - lightning_tx  (`lightning_transactions`)
 *   - wnusd_tx      (`wnusd_transactions`)
 *   - p2p_receipt   (`p2p_receipts`)
 *   - wave_receipt  (`wave_receipts`)
 *
 * Strictly read-only: never inserts, updates, backfills, or fabricates ledger
 * or blockchain rows. Public observations expose wallet addresses (for
 * financial families) and cryptographic commitments only — never usernames,
 * personal names, wave addresses, user IDs, or private memos/payloads.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export class FamilyReceiptError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function isoDate(value: unknown): string {
  const d = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (!d || !Number.isFinite(d.getTime())) throw new Error("Unreadable receipt timestamp");
  return d.toISOString();
}

function isoDateOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : isoDate(value);
}

function cleanWalletAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("Ψ") || trimmed.includes("wnsp://")) return null;
  return trimmed;
}

type ResolvedFamilyRecord = {
  participants: string[];
  evidence: FamilyReceiptEvidence;
  privateDetails: Record<string, unknown>;
};

async function resolveNxtTransfer(c: PoolClient, receiptId: string): Promise<ResolvedFamilyRecord> {
  const row = (await c.query(`
    SELECT t.id, t.from_wallet_id, t.to_wallet_id, t.amount::text AS amount, t.fee::text AS fee,
           t.type, t.status, t.wavelength::text AS wavelength, t.frequency::text AS frequency,
           t.energy_cost::text AS energy_cost, t.metadata, t.spectral_sig,
           t.created_at, t.confirmed_at,
           fw.address AS from_address, fw.user_id AS from_user_id,
           tw.address AS to_address, tw.user_id AS to_user_id
    FROM transactions t
    LEFT JOIN wallets fw ON fw.id = t.from_wallet_id
    LEFT JOIN wallets tw ON tw.id = t.to_wallet_id
    WHERE t.id = $1
  `, [receiptId])).rows[0];
  if (!row) throw new FamilyReceiptError("No matching NXT transfer receipt", 404);

  const privateDetails: Record<string, unknown> = {
    fromWalletId: row.from_wallet_id ?? null,
    toWalletId: row.to_wallet_id ?? null,
    wavelength: row.wavelength ?? null,
    frequency: row.frequency ?? null,
    energyCost: row.energy_cost ?? null,
    metadata: row.metadata ?? null,
    spectralSig: row.spectral_sig ?? null,
  };
  const privateCommitment = await familyPrivateCommitment("nxt_transfer", row.id, privateDetails);
  const record: FamilyPublicRecord = {
    version: 1,
    profile: "nxt_transfer_public_v1",
    receiptId: row.id,
    family: "nxt_transfer",
    fromAddress: cleanWalletAddress(row.from_address),
    toAddress: cleanWalletAddress(row.to_address),
    amount: String(row.amount),
    fee: String(row.fee),
    txType: String(row.type),
    status: String(row.status),
    recordedAt: isoDate(row.created_at),
    confirmedAt: isoDateOrNull(row.confirmed_at),
    privateCommitment,
  };
  const block = await buildFamilyReceiptBlock(record, { anchorType: "table_record", blockNumber: null });
  const evidence = await verifyFamilyReceiptEvidence({ version: 1, kind: "nxt_transfer", record, block });
  const participants = [row.from_user_id, row.to_user_id].filter((u): u is string => typeof u === "string" && u.length > 0);
  return { participants, evidence, privateDetails };
}

async function resolveLightningTx(c: PoolClient, receiptId: string): Promise<ResolvedFamilyRecord> {
  const rowId = parseLightningReceiptId(receiptId);
  if (rowId === null) throw new FamilyReceiptError("No matching Lightning transaction receipt", 404);
  const row = (await c.query(`
    SELECT lt.id, lt.user_id, lt.type, lt.amount_sats::text AS amount_sats,
           lt.nxt_amount::text AS nxt_amount, lt.payment_hash, lt.payment_request,
           lt.memo, lt.btc_address, lt.btc_txid, lt.status, lt.lnbits_payment_id,
           lt.spectral_sig, lt.created_at, lt.completed_at,
           w.address AS wallet_address
    FROM lightning_transactions lt
    LEFT JOIN wallets w ON w.user_id = lt.user_id
    WHERE lt.id = $1
  `, [rowId])).rows[0];
  if (!row) throw new FamilyReceiptError("No matching Lightning transaction receipt", 404);

  const canonicalId = lightningReceiptId(Number(row.id));
  const privateDetails: Record<string, unknown> = {
    rowId: Number(row.id),
    paymentHash: row.payment_hash ?? null,
    paymentRequest: row.payment_request ?? null,
    memo: row.memo ?? null,
    btcAddress: row.btc_address ?? null,
    btcTxid: row.btc_txid ?? null,
    lnbitsPaymentId: row.lnbits_payment_id ?? null,
    spectralSig: row.spectral_sig ?? null,
  };
  const privateCommitment = await familyPrivateCommitment("lightning_tx", canonicalId, privateDetails);
  const record: FamilyPublicRecord = {
    version: 1,
    profile: "lightning_tx_public_v1",
    receiptId: canonicalId,
    family: "lightning_tx",
    walletAddress: cleanWalletAddress(row.wallet_address),
    txType: String(row.type),
    amountSats: String(row.amount_sats),
    nxtAmount: row.nxt_amount === null || row.nxt_amount === undefined ? null : String(row.nxt_amount),
    status: String(row.status),
    recordedAt: isoDate(row.created_at),
    completedAt: isoDateOrNull(row.completed_at),
    privateCommitment,
  };
  const block = await buildFamilyReceiptBlock(record, { anchorType: "table_record", blockNumber: null });
  const evidence = await verifyFamilyReceiptEvidence({ version: 1, kind: "lightning_tx", record, block });
  const participants = typeof row.user_id === "string" && row.user_id.length > 0 ? [row.user_id] : [];
  return { participants, evidence, privateDetails };
}

async function resolveWnusdTx(c: PoolClient, receiptId: string): Promise<ResolvedFamilyRecord> {
  const row = (await c.query(`
    SELECT wt.id, wt.user_id, wt.position_id, wt.type,
           wt.sats_delta::text AS sats_delta, wt.wnusd_delta::text AS wnusd_delta,
           wt.nxt_fee::text AS nxt_fee, wt.col_ratio_pct::text AS col_ratio_pct,
           wt.btc_usd_at_time::text AS btc_usd_at_time, wt.created_at,
           w.address AS wallet_address
    FROM wnusd_transactions wt
    LEFT JOIN wallets w ON w.user_id = wt.user_id
    WHERE wt.id = $1
  `, [receiptId])).rows[0];
  if (!row) throw new FamilyReceiptError("No matching WNUSD transaction receipt", 404);

  const privateDetails: Record<string, unknown> = {
    positionId: row.position_id ?? null,
  };
  const privateCommitment = await familyPrivateCommitment("wnusd_tx", row.id, privateDetails);
  const record: FamilyPublicRecord = {
    version: 1,
    profile: "wnusd_tx_public_v1",
    receiptId: row.id,
    family: "wnusd_tx",
    walletAddress: cleanWalletAddress(row.wallet_address),
    txType: String(row.type),
    satsDelta: String(row.sats_delta),
    wnusdDelta: String(row.wnusd_delta),
    nxtFee: String(row.nxt_fee),
    colRatioPct: String(row.col_ratio_pct),
    btcUsdAtTime: String(row.btc_usd_at_time),
    recordedAt: isoDate(row.created_at),
    privateCommitment,
  };
  const block = await buildFamilyReceiptBlock(record, { anchorType: "table_record", blockNumber: null });
  const evidence = await verifyFamilyReceiptEvidence({ version: 1, kind: "wnusd_tx", record, block });
  const participants = typeof row.user_id === "string" && row.user_id.length > 0 ? [row.user_id] : [];
  return { participants, evidence, privateDetails };
}

async function resolveP2pReceipt(c: PoolClient, receiptId: string): Promise<ResolvedFamilyRecord> {
  const row = (await c.query(`
    SELECT id, transmission_id, transmission_type, filename, peer_id, peer_name,
           peer_psi_channel, peer_wavelength_nm::text AS peer_wavelength_nm,
           peer_frequency_hz::text AS peer_frequency_hz, peer_band,
           src_psi_channel, bytes_received, status, received_at
    FROM p2p_receipts
    WHERE id = $1
  `, [receiptId])).rows[0];
  if (!row) throw new FamilyReceiptError("No matching P2P delivery receipt", 404);

  const privateDetails: Record<string, unknown> = {
    transmissionId: String(row.transmission_id),
    filename: row.filename ?? null,
    peerId: row.peer_id ?? null,
    peerName: String(row.peer_name ?? ""),
    peerPsiChannel: String(row.peer_psi_channel ?? ""),
    peerWavelengthNm: row.peer_wavelength_nm ?? null,
    peerFrequencyHz: row.peer_frequency_hz ?? null,
    peerBand: row.peer_band ?? null,
    srcPsiChannel: row.src_psi_channel ?? null,
  };
  const privateCommitment = await familyPrivateCommitment("p2p_receipt", row.id, privateDetails);
  const bytesReceived = row.bytes_received === null || row.bytes_received === undefined ? null : Number(row.bytes_received);
  const record: FamilyPublicRecord = {
    version: 1,
    profile: "p2p_receipt_public_v1",
    receiptId: row.id,
    family: "p2p_receipt",
    transmissionType: String(row.transmission_type),
    bytesReceived,
    status: String(row.status),
    recordedAt: isoDate(row.received_at),
    privateCommitment,
  };
  const block = await buildFamilyReceiptBlock(record, { anchorType: "table_record", blockNumber: null });
  const evidence = await verifyFamilyReceiptEvidence({ version: 1, kind: "p2p_receipt", record, block });

  const participants: string[] = [];
  if (typeof row.peer_id === "string" && row.peer_id.length > 0) participants.push(row.peer_id);
  const uploaders = (await c.query(`
    SELECT uploader_id FROM transmission_reports
    WHERE uploader_id IS NOT NULL
      AND (id = $1 OR video_id = $1 OR spectral_record_id = $1)
    LIMIT 10
  `, [row.transmission_id])).rows;
  for (const u of uploaders) {
    if (typeof u.uploader_id === "string" && u.uploader_id.length > 0 && !participants.includes(u.uploader_id)) {
      participants.push(u.uploader_id);
    }
  }
  return { participants, evidence, privateDetails };
}

async function resolveWaveReceipt(c: PoolClient, receiptId: string): Promise<ResolvedFamilyRecord> {
  const prefix = waveCommitmentPrefix(receiptId);
  if (!prefix) throw new FamilyReceiptError("No matching Wave acknowledgement receipt", 404);
  const rows = (await c.query(`
    SELECT r.communication_id, r.recipient_id, r.salt, r.envelope, r.commitment,
           r.ledger_content, r.block_number, r.created_at,
           b.content AS chain_content,
           w.sender_id, w.kind AS comm_kind, w.commitment AS comm_commitment
    FROM wave_receipts r
    LEFT JOIN blockchain_blocks b ON b.block_number = r.block_number
    LEFT JOIN wave_communications w ON w.id = r.communication_id
    WHERE r.commitment LIKE $1
    LIMIT 10
  `, [`${prefix}%`])).rows;
  const row = rows.find((r: any) => typeof r.commitment === "string" && waveReceiptId(r.commitment) === receiptId.toLowerCase());
  if (!row) throw new FamilyReceiptError("No matching Wave acknowledgement receipt", 404);

  const expectedLedger = `WALLET_WAVE[v1]:${waveCanonical({ kind: "private-receipt", commitment: row.commitment })}`;
  const valid = row.chain_content === row.ledger_content &&
    row.ledger_content === expectedLedger &&
    waveCommitment(row.salt, row.envelope) === row.commitment &&
    row.envelope?.communicationId === row.communication_id &&
    row.envelope?.recipientId === row.recipient_id &&
    row.envelope?.readAt === isoDate(row.created_at);
  if (!valid) throw new Error("Wave receipt permanent-record verification failed");

  const canonicalId = waveReceiptId(row.commitment);
  const record: FamilyPublicRecord = {
    version: 1,
    profile: "wave_receipt_public_v1",
    receiptId: canonicalId,
    family: "wave_receipt",
    blockNumber: Number(row.block_number),
    ledgerCommitment: row.commitment,
    proofType: "authenticated-recipient-acknowledgement",
    recordedAt: isoDate(row.created_at),
    privateCommitment: row.commitment,
  };
  const block = await buildFamilyReceiptBlock(record, {
    anchorType: "blockchain_block",
    blockNumber: Number(row.block_number),
  });
  const evidence = await verifyFamilyReceiptEvidence({ version: 1, kind: "wave_receipt", record, block });

  const privateDetails: Record<string, unknown> = {
    communicationId: String(row.communication_id),
    communicationCommitment: String(row.envelope?.communicationCommitment ?? row.comm_commitment ?? ""),
    readAt: isoDate(row.created_at),
    proof: "authenticated-recipient-acknowledgement",
  };
  const participants: string[] = [];
  if (typeof row.recipient_id === "string" && row.recipient_id.length > 0) participants.push(row.recipient_id);
  // Senders of private/commission waves already see their recipient's acknowledgement in outbox;
  // broadcast receipts stay recipient-only so subscriber identities are never exposed.
  if (row.comm_kind !== "broadcast" && typeof row.sender_id === "string" && row.sender_id.length > 0 && !participants.includes(row.sender_id)) {
    participants.push(row.sender_id);
  }
  return { participants, evidence, privateDetails };
}

export function familyReceiptService(pool: Pick<Pool, "connect">) {
  async function read<T>(work: (c: PoolClient) => Promise<T>) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await c.query("SET LOCAL statement_timeout='5s'");
      const result = await work(c);
      await c.query("COMMIT");
      return result;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  function resolveByKind(c: PoolClient, kind: FamilyReceiptKind, receiptId: string) {
    switch (kind) {
      case "nxt_transfer": return resolveNxtTransfer(c, receiptId);
      case "lightning_tx": return resolveLightningTx(c, receiptId);
      case "wnusd_tx": return resolveWnusdTx(c, receiptId);
      case "p2p_receipt": return resolveP2pReceipt(c, receiptId);
      case "wave_receipt": return resolveWaveReceipt(c, receiptId);
    }
  }

  function checkInputs(rawKind: unknown, rawId: unknown): { kind: FamilyReceiptKind; receiptId: string } {
    if (!isFamilyReceiptKind(rawKind)) throw new FamilyReceiptError("Unsupported receipt type", 400);
    if (typeof rawId !== "string" || !UUID.test(rawId)) throw new FamilyReceiptError("Invalid receipt identifier", 400);
    return { kind: rawKind, receiptId: rawId.toLowerCase() };
  }

  async function publicRecord(rawKind: unknown, rawId: unknown) {
    const { kind, receiptId } = checkInputs(rawKind, rawId);
    return read(async c => {
      const { evidence } = await resolveByKind(c, kind, receiptId);
      return { record: evidence, observedAt: new Date().toISOString() };
    });
  }

  async function participantEvidence(userId: string, rawKind: unknown, rawId: unknown) {
    const { kind, receiptId } = checkInputs(rawKind, rawId);
    return read(async c => {
      const resolved = await resolveByKind(c, kind, receiptId);
      if (!resolved.participants.includes(userId)) {
        throw new FamilyReceiptError("Only a participant can export this receipt's signed proof", 403);
      }
      return { evidence: resolved.evidence, privateDetails: resolved.privateDetails };
    });
  }

  return { publicRecord, participantEvidence };
}

/** Signs a participant-only family receipt .wlsproof using the standard portable issuer. */
export function signFamilyReceiptProof(
  issuer: PortableIssuer,
  evidence: FamilyReceiptEvidence,
  privateDetails?: Record<string, unknown>,
) {
  const record = JSON.parse(portableCanonical(evidence.record));
  const payload = privateDetails
    ? { record, privateDetails: JSON.parse(portableCanonical(privateDetails)) }
    : { record };
  return issuer.seal({
    version: 1,
    kind: "family_receipt",
    keyId: issuer.keyId,
    issuedAt: new Date().toISOString(),
    claim: {
      family: evidence.kind,
      receiptId: evidence.record.receiptId,
      recordDigest: sha(portableCanonical(record)),
      privateCommitment: evidence.record.privateCommitment,
    },
    payload,
  } as any);
}
