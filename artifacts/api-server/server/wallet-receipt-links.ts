import { sql } from "drizzle-orm";

export interface ReceiptBlockLink {
  receiptId: string | null;
  blockNumber: number | null;
}

export interface LightningLedgerRowInput {
  id: number;
  type: string;
  memo?: string | null;
}

export interface NxtLedgerRowInput {
  id: string;
  type: string;
  metadata?: unknown;
}

export interface ReadOnlySqlExecutor {
  execute: (query: any) => Promise<{ rows: any[] }>;
}

const EMPTY_LINK: ReceiptBlockLink = { receiptId: null, blockNumber: null };

const INTERNAL_FINANCE_MEMO_RE = /^Internal financial request ([^/\s]+)\/(.+)$/;
const STAKING_NXT_TYPES = new Set(["staking_reward_reserve", "staking_reward_release"]);

export function parseBlockNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 && raw <= 2_147_483_647 ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^(0|[1-9]\d{0,9})$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647 ? n : null;
    }
  }
  return null;
}

export function parseInternalFinanceMemo(
  memo: string | null | undefined,
): { monetaryOwner: string; requestId: string } | null {
  if (typeof memo !== "string") return null;
  const match = INTERNAL_FINANCE_MEMO_RE.exec(memo.trim());
  if (!match) return null;
  const monetaryOwner = match[1]?.trim();
  const requestId = match[2]?.trim();
  if (!monetaryOwner || !requestId) return null;
  return { monetaryOwner, requestId };
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function internalPairKey(ownerId: string, requestId: string): string {
  return `${ownerId}\0${requestId}`;
}

/**
 * Read-only lookup of Explorer receiptId and blockNumber for internal-workflow
 * ledger rows in `lightning_transactions` and `transactions`.
 *
 * Legacy pre-workflow rows are never queried and always resolve to
 * `{ receiptId: null, blockNumber: null }`. No database rows are modified and
 * no receipts are fabricated when no committed inclusion row exists.
 */
export async function resolveWalletReceiptLinks(
  db: ReadOnlySqlExecutor,
  userId: string,
  input: {
    lightningRows?: readonly LightningLedgerRowInput[];
    nxtRows?: readonly NxtLedgerRowInput[];
  },
): Promise<{
  lightning: Map<number, ReceiptBlockLink>;
  nxt: Map<string, ReceiptBlockLink>;
}> {
  const lightningRows = input.lightningRows ?? [];
  const nxtRows = input.nxtRows ?? [];

  const lightningMap = new Map<number, ReceiptBlockLink>();
  const nxtMap = new Map<string, ReceiptBlockLink>();

  const internalOwnerIds = new Set<string>();
  const internalRequestIds = new Set<string>();
  const stakingReceiptIds = new Set<string>();
  const verifiedLightningTxIds = new Set<string>();

  const lnInternalKeys = new Map<number, string>();
  const lnStakingKeys = new Map<number, string>();
  const lnVerifiedWithdrawals = new Set<number>();

  for (const row of lightningRows) {
    const type = typeof row.type === "string" ? row.type.trim() : "";
    if (!type) continue;
    if (type.startsWith("internal_")) {
      const parsed = parseInternalFinanceMemo(row.memo);
      if (parsed) {
        internalOwnerIds.add(parsed.monetaryOwner);
        internalRequestIds.add(parsed.requestId);
        lnInternalKeys.set(row.id, internalPairKey(parsed.monetaryOwner, parsed.requestId));
      }
    } else if (type.startsWith("verified_")) {
      const stakingReceiptId = nonEmptyString(row.memo);
      if (stakingReceiptId) {
        stakingReceiptIds.add(stakingReceiptId);
        lnStakingKeys.set(row.id, stakingReceiptId);
      }
    } else if (
      type === "withdrawal" &&
      typeof row.memo === "string" &&
      row.memo.startsWith("Verified Lightning:")
    ) {
      verifiedLightningTxIds.add(String(row.id));
      lnVerifiedWithdrawals.add(row.id);
    }
  }

  const nxtInternalKeys = new Map<string, string>();
  const nxtStakingKeys = new Map<string, string>();

  for (const row of nxtRows) {
    const type = typeof row.type === "string" ? row.type.trim() : "";
    if (!type) continue;
    const meta =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : null;
    if (type.startsWith("internal_") && meta) {
      const monetaryOwner = nonEmptyString(meta.monetaryOwner);
      const requestId = nonEmptyString(meta.requestId);
      if (monetaryOwner && requestId) {
        internalOwnerIds.add(monetaryOwner);
        internalRequestIds.add(requestId);
        nxtInternalKeys.set(row.id, internalPairKey(monetaryOwner, requestId));
      }
    } else if (STAKING_NXT_TYPES.has(type) && meta) {
      const stakingReceiptId = nonEmptyString(meta.stakingReceiptId);
      if (stakingReceiptId) {
        stakingReceiptIds.add(stakingReceiptId);
        nxtStakingKeys.set(row.id, stakingReceiptId);
      }
    }
  }

  const internalByPair = new Map<string, ReceiptBlockLink>();
  if (internalOwnerIds.size > 0 && internalRequestIds.size > 0) {
    const ownerList = [...internalOwnerIds];
    const requestList = [...internalRequestIds];
    const result = await db.execute(sql`
      SELECT p.user_id AS owner_id,
             p.resource_id AS request_id,
             i.id AS receipt_id,
             i.details->>'blockNumber' AS block_number
      FROM audit_logs p
      JOIN audit_logs i
        ON i.id = p.details->>'receiptId'
       AND i.action = 'monetary_internal_receipt_v3'
       AND i.status = 'success'
      WHERE p.action = 'internal_finance_posted_v1'
        AND p.status = 'success'
        AND p.user_id IN (${sql.join(ownerList.map((id) => sql`${id}`), sql`, `)})
        AND p.resource_id IN (${sql.join(requestList.map((id) => sql`${id}`), sql`, `)})
    `);
    for (const r of result.rows ?? []) {
      const ownerId = nonEmptyString(r.owner_id);
      const requestId = nonEmptyString(r.request_id);
      const receiptId = nonEmptyString(r.receipt_id);
      if (!ownerId || !requestId || !receiptId) continue;
      const key = internalPairKey(ownerId, requestId);
      if (!internalByPair.has(key)) {
        internalByPair.set(key, {
          receiptId,
          blockNumber: parseBlockNumber(r.block_number),
        });
      }
    }
  }

  const stakingBySourceId = new Map<string, ReceiptBlockLink>();
  if (stakingReceiptIds.size > 0) {
    const ids = [...stakingReceiptIds];
    const idParams = sql.join(ids.map((id) => sql`${id}`), sql`, `);
    const result = await db.execute(sql`
      SELECT id,
             resource_id,
             action,
             details->>'blockNumber' AS block_number
      FROM audit_logs
      WHERE status = 'success'
        AND (
          (action = 'monetary_public_adapter_v2' AND resource_id IN (${idParams}))
          OR
          (action = 'monetary_staking_receipt_v2' AND id IN (${idParams}))
        )
    `);
    const publicBySource = new Map<string, ReceiptBlockLink>();
    const privateBySource = new Map<string, ReceiptBlockLink>();
    for (const r of result.rows ?? []) {
      const receiptId = nonEmptyString(r.id);
      if (!receiptId) continue;
      const link: ReceiptBlockLink = {
        receiptId,
        blockNumber: parseBlockNumber(r.block_number),
      };
      if (r.action === "monetary_public_adapter_v2") {
        const sourceId = nonEmptyString(r.resource_id);
        if (sourceId && !publicBySource.has(sourceId)) {
          publicBySource.set(sourceId, link);
        }
      } else if (r.action === "monetary_staking_receipt_v2") {
        if (!privateBySource.has(receiptId)) {
          privateBySource.set(receiptId, link);
        }
      }
    }
    for (const sourceId of ids) {
      const match = publicBySource.get(sourceId) ?? privateBySource.get(sourceId);
      if (match) stakingBySourceId.set(sourceId, match);
    }
  }

  const verifiedLightningByTxId = new Map<string, ReceiptBlockLink>();
  if (verifiedLightningTxIds.size > 0) {
    const txIds = [...verifiedLightningTxIds];
    const result = await db.execute(sql`
      SELECT p.resource_id AS tx_id,
             i.id AS receipt_id,
             i.details->>'blockNumber' AS block_number
      FROM audit_logs p
      JOIN audit_logs i
        ON i.id = p.details->>'receiptId'
       AND i.action = 'verified_lightning_receipt_v1'
       AND i.status = 'success'
      WHERE p.action = 'verified_lightning_intent_v1'
        AND p.user_id = ${userId}
        AND p.status = 'success'
        AND p.resource_id IN (${sql.join(txIds.map((id) => sql`${id}`), sql`, `)})
    `);
    for (const r of result.rows ?? []) {
      const txId = nonEmptyString(r.tx_id);
      const receiptId = nonEmptyString(r.receipt_id);
      if (!txId || !receiptId) continue;
      if (!verifiedLightningByTxId.has(txId)) {
        verifiedLightningByTxId.set(txId, {
          receiptId,
          blockNumber: parseBlockNumber(r.block_number),
        });
      }
    }
  }

  for (const row of lightningRows) {
    const internalKey = lnInternalKeys.get(row.id);
    if (internalKey) {
      lightningMap.set(row.id, internalByPair.get(internalKey) ?? EMPTY_LINK);
      continue;
    }
    const stakingKey = lnStakingKeys.get(row.id);
    if (stakingKey) {
      lightningMap.set(row.id, stakingBySourceId.get(stakingKey) ?? EMPTY_LINK);
      continue;
    }
    if (lnVerifiedWithdrawals.has(row.id)) {
      lightningMap.set(row.id, verifiedLightningByTxId.get(String(row.id)) ?? EMPTY_LINK);
      continue;
    }
    lightningMap.set(row.id, EMPTY_LINK);
  }

  for (const row of nxtRows) {
    const internalKey = nxtInternalKeys.get(row.id);
    if (internalKey) {
      nxtMap.set(row.id, internalByPair.get(internalKey) ?? EMPTY_LINK);
      continue;
    }
    const stakingKey = nxtStakingKeys.get(row.id);
    if (stakingKey) {
      nxtMap.set(row.id, stakingBySourceId.get(stakingKey) ?? EMPTY_LINK);
      continue;
    }
    nxtMap.set(row.id, EMPTY_LINK);
  }

  return { lightning: lightningMap, nxt: nxtMap };
}
