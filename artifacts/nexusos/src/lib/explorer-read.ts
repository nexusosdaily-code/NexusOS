import type {
  ExplorerBlock,
  ExplorerContract,
  ExplorerExecution,
  ExplorerOverview,
  ExplorerPage,
  ExplorerSearchResult,
} from "@shared/explorer";
import type { LightningIntentView, MonetaryReceiptView } from "@shared/monetary-verification";

export interface OwnedExplorerData {
  receipts: MonetaryReceiptView[];
  payments: LightningIntentView[];
  observedAt: string;
  historyLimit: 50;
}

export class ExplorerReadError extends Error {
  constructor(readonly status: number) { super(`Explorer read failed (${status})`); this.name="ExplorerReadError"; }
}
export async function readJson<T>(url: string, signal?: AbortSignal, ownerId?: string): Promise<T> {
  const response = await fetch(url, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    signal,
    ...(ownerId ? { headers: { "X-Monetary-Owner": ownerId } } : {}),
  });
  if (!response.ok) throw new ExplorerReadError(response.status);
  return response.json() as Promise<T>;
}

export async function readValidated<T>(
  url: string,
  validate: (value: unknown) => T,
  signal?: AbortSignal,
  ownerId?: string,
): Promise<T> {
  const value: unknown = await readJson<unknown>(url, signal, ownerId);
  return validate(value);
}

function failShape(): never {
  throw new Error("Explorer response is malformed");
}
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : failShape();
}
function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
function dateOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));
}
function safeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function nullableCount(value: unknown): value is number | null {
  return value === null || safeCount(value);
}
function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
function integerString(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}
function signedIntegerString(value: unknown): value is string {
  return typeof value === "string" && /^-?\d+$/.test(value);
}

export function validateExplorerBlock(value: unknown): ExplorerBlock {
  const row = object(value);
  if (!nonempty(row.id) || !safeCount(row.blockNumber) || !dateOrNull(row.recordedAt)
    || (row.kind !== "monetary" && row.kind !== "wls_file" && row.kind !== "wls_build" && row.kind !== "wls_contract" && row.kind !== "legacy")
    || (row.version !== 1 && row.version !== 2 && row.version !== null)
    || !nullableString(row.hash) || !nullableString(row.previousHash)
    || !nullableString(row.receiptId) || !nullableString(row.commitment)
    || !nullableCount(row.transactionCount)
    || !["public_linkage_checked", "reconciliation_required", "legacy_unverified"].includes(String(row.integrity))) {
    return failShape();
  }
  if (row.previousBlockNumber !== undefined && !nullableCount(row.previousBlockNumber)) return failShape();
  if (row.nextBlockNumber !== undefined && !nullableCount(row.nextBlockNumber)) return failShape();
  if (row.kind === "legacy" && (row.integrity !== "legacy_unverified" || row.version !== null)) return failShape();
  if (row.kind !== "legacy" && row.integrity === "legacy_unverified") return failShape();
  if (row.version === 2 ? row.kind !== "wls_build" || row.integrity !== "public_linkage_checked" ||
    typeof row.proofCommitment !== "string" || !/^[a-f0-9]{64}$/.test(row.proofCommitment) : row.proofCommitment !== undefined) return failShape();
  if (row.integrity === "public_linkage_checked" &&
    ((row.version !== 1 && row.version !== 2) || ![row.hash, row.previousHash, row.commitment].every(v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v)) ||
      typeof row.receiptId !== "string" || !/^[a-f0-9-]{36}$/i.test(row.receiptId) || row.transactionCount !== 1)) return failShape();
  return row as unknown as ExplorerBlock;
}

export function validateExplorerReceiptBlock(value: unknown): ExplorerBlock {
  const block = validateExplorerBlock(value);
  if (block.kind !== "monetary") return failShape();
  return block;
}

export function validateExplorerExecution(value: unknown): ExplorerExecution {
  const row = object(value);
  if (!nonempty(row.id) || !nonempty(row.contractId) || !nonempty(row.contractName)
    || !nonempty(row.contractSlug) || !dateOrNull(row.executedAt)
    || !safeCount(row.cycleCount) || typeof row.halted !== "boolean"
    || typeof row.truncated !== "boolean" || row.integrity !== "legacy_unverified") return failShape();
  return row as unknown as ExplorerExecution;
}

export function validateExplorerContract(value: unknown): ExplorerContract {
  const row = object(value);
  if (!nonempty(row.id) || !nonempty(row.name) || !nonempty(row.slug)
    || typeof row.description !== "string" || !dateOrNull(row.deployedAt)) return failShape();
  return row as unknown as ExplorerContract;
}

export function validateExplorerOverview(value: unknown): ExplorerOverview {
  const row = object(value);
  if (!safeCount(row.blockCount) || !nullableCount(row.highestBlockNumber)
    || !safeCount(row.numberingGaps) || !safeCount(row.monetaryBlockCount)
    || !safeCount(row.publicExecutionCount) || !dateOrNull(row.observedAt)
    || typeof row.observedAt !== "string") return failShape();
  return row as unknown as ExplorerOverview;
}

export function validateExplorerPage<T>(
  value: unknown,
  validateItem: (item: unknown) => T,
): ExplorerPage<T> {
  const page = object(value);
  if (!Array.isArray(page.items) || !safeCount(page.total) || !safeCount(page.limit) || page.limit < 1
    || !safeCount(page.offset) || !dateOrNull(page.observedAt) || typeof page.observedAt !== "string") {
    return failShape();
  }
  return {
    items: page.items.map(validateItem),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
    observedAt: page.observedAt,
  };
}

export function validateExplorerSearch(value: unknown): { results: ExplorerSearchResult[]; observedAt: string } {
  const result = object(value);
  if (!Array.isArray(result.results) || typeof result.observedAt !== "string" || !dateOrNull(result.observedAt)) {
    return failShape();
  }
  const results = result.results.map((item) => {
    const row = object(item);
    if (!["block", "receipt", "execution", "contract"].includes(String(row.type))
      || !nonempty(row.id) || !nonempty(row.label)) return failShape();
    return row as unknown as ExplorerSearchResult;
  });
  return { results, observedAt: result.observedAt };
}

export function validateBlockEnvelope(value: unknown): { block: ExplorerBlock } {
  const envelope = object(value);
  return { block: validateExplorerBlock(envelope.block) };
}
export function validateReceiptEnvelope(value: unknown): { block: ExplorerBlock } {
  const envelope = object(value);
  return { block: validateExplorerReceiptBlock(envelope.block) };
}
export function validateExecutionEnvelope(value: unknown): { execution: ExplorerExecution } {
  const envelope = object(value);
  return { execution: validateExplorerExecution(envelope.execution) };
}
export function validateContractEnvelope(value: unknown): { contract: ExplorerContract } {
  const envelope = object(value);
  return { contract: validateExplorerContract(envelope.contract) };
}

function validateReceipt(value: unknown): MonetaryReceiptView {
  const row = object(value);
  const validAsset = row.asset === "NXT" || row.asset === "SATS";
  const expectedDecimals = row.asset === "SATS" ? 0 : 8;
  if (!nonempty(row.receiptId) || !nonempty(row.operation) || !validAsset
    || row.decimals !== expectedDecimals || !integerString(row.amountUnits) || !integerString(row.feeUnits)
    || !nonempty(row.sourceReceiptId) || typeof row.createdAt !== "string" || !Number.isFinite(Date.parse(row.createdAt))
    || row.settlement !== "internal_posted"
    || (row.inclusion !== "verified" && row.inclusion !== "reconciliation_required")
    || !safeCount(row.blockNumber) || !nonempty(row.commitment)) return failShape();

  if (row.effects !== undefined) {
    if (!Array.isArray(row.effects)) return failShape();
    for (const item of row.effects) {
      const effect = object(item);
      const decimals = effect.asset === "SATS" ? 0 : effect.asset === "NXT" ? 8 : -1;
      if (!nonempty(effect.account) || decimals < 0 || effect.decimals !== decimals
        || !signedIntegerString(effect.deltaUnits)) return failShape();
    }
  }
  if (row.issuance !== undefined) {
    const issuance = object(row.issuance);
    if (row.asset !== "NXT" || issuance.asset !== "WNUSD" || !integerString(issuance.amountUnits)
      || issuance.decimals !== 8 || !nonempty(issuance.receiptId) || !nonempty(issuance.positionId)) return failShape();
  }
  return row as unknown as MonetaryReceiptView;
}

function validatePayment(value: unknown): LightningIntentView {
  const row = object(value);
  if (!nonempty(row.intentId) || !safeCount(row.transactionId) || !nonempty(row.receiptId)
    || !integerString(row.amountSats) || !integerString(row.feeReserveSats)
    || !(row.feeSats === null || integerString(row.feeSats))
    || !["pending", "reconciliation_required", "settled"].includes(String(row.state))
    || !["not_included", "reconciliation_required", "verified"].includes(String(row.inclusion))
    || typeof row.createdAt !== "string" || !Number.isFinite(Date.parse(row.createdAt))
    || !nonempty(row.paymentHash)) return failShape();
  return row as unknown as LightningIntentView;
}

export function validateOwnedExplorerData(value: unknown): OwnedExplorerData {
  const data = object(value);
  if (!Array.isArray(data.receipts) || !Array.isArray(data.payments)
    || typeof data.observedAt !== "string" || !Number.isFinite(Date.parse(data.observedAt))
    || data.historyLimit !== 50) return failShape();
  return {
    receipts: data.receipts.map(validateReceipt),
    payments: data.payments.map(validatePayment),
    observedAt: data.observedAt,
    historyLimit: 50,
  };
}

export function formatIntegerUnits(units: string, decimals: 0 | 8): string {
  if (!/^\d+$/.test(units)) return "Invalid amount";
  const grouped = (value: string) => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (decimals === 0) return grouped(units);
  const padded = units.padStart(9, "0");
  return `${grouped(padded.slice(0, -8))}.${padded.slice(-8)}`;
}

export function explorerUrl(view: string, type?: string, id?: string): string {
  const params = new URLSearchParams({ view });
  if (type) params.set("type", type);
  if (id) params.set("id", id);
  return `/nexus-explorer?${params.toString()}`;
}

export type ExplorerResource =
  | ExplorerOverview
  | ExplorerPage<ExplorerBlock>
  | ExplorerPage<ExplorerExecution>
  | ExplorerPage<ExplorerContract>
  | OwnedExplorerData;
