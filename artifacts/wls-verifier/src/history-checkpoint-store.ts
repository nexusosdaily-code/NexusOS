/**
 * Local-only saved checkpoints for `Check history` in WLS Verifier (Stage 4 Phase 1).
 *
 * Stores checkpoints solely inside this browser's IndexedDB on the user's device.
 * Never uploads, syncs, or contacts any server. Imports no NexusOS code.
 *
 * A saved local checkpoint lets this device detect whether a later `.wlshistory`
 * file extends, falls behind, or forks from a block this device checked earlier.
 * It does NOT prove consensus, finality, or who is allowed to write history.
 */
import { HISTORY_DOMAIN, HISTORY_MAX_BLOCKS, PINNED_GENESIS_SHA256 } from "./history-check";

export const MAX_SAVED_CHECKPOINTS = 20;
export const MAX_LABEL_LENGTH = 64;
export const CHECKPOINT_BUNDLE_FORMAT = "wls-local-checkpoints/1";
export const CHECKPOINT_BUNDLE_MAX_BYTES = 64 * 1024;

export type ImportCheckpointsResult = {
  items: SavedLocalCheckpoint[];
  added: number;
  skippedDuplicates: number;
};

const STORE_NAME = "saved_checkpoints";
const LIST_KEY = "photonic-ledger-local-checkpoints/1";
const HEX64 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;

export type SavedLocalCheckpoint = {
  id: string;
  label: string;
  domain: string;
  genesisHash: string;
  number: number;
  hash: string;
  savedAt: string;
  keyId: string | null;
  issuedAt: string | null;
  source: "history" | "checkpoint-file";
};

export type NewLocalCheckpointInput = {
  label?: string;
  domain: string;
  genesisHash: string;
  number: number;
  hash: string;
  savedAt?: string;
  keyId?: string | null;
  issuedAt?: string | null;
  source: "history" | "checkpoint-file";
};

export type AdvanceLocalCheckpointInput = {
  number: number;
  hash: string;
  savedAt?: string;
  keyId?: string | null;
  issuedAt?: string | null;
};

export type HistoryCheckpointStore = {
  list: () => Promise<SavedLocalCheckpoint[]>;
  save: (input: NewLocalCheckpointInput) => Promise<SavedLocalCheckpoint[]>;
  advance: (id: string, next: AdvanceLocalCheckpointInput) => Promise<SavedLocalCheckpoint[]>;
  importBundle: (text: string) => Promise<ImportCheckpointsResult>;
  remove: (id: string) => Promise<SavedLocalCheckpoint[]>;
  clearAll: () => Promise<void>;
  close: () => void;
};

const storageUnavailable = () =>
  new Error("Local checkpoint storage is unavailable in this browser. Offline history checking still works without saving.");

function cleanLabel(raw: unknown, blockNumber: number): string {
  const trimmed = typeof raw === "string" ? raw.trim().slice(0, MAX_LABEL_LENGTH) : "";
  return trimmed.length > 0 ? trimmed : `Block #${blockNumber}`;
}

function isWholeBlock(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= HISTORY_MAX_BLOCKS;
}

function isIso(value: unknown): value is string {
  return typeof value === "string" && ISO.test(value) && Number.isFinite(Date.parse(value));
}

function checkpointId(domain: string, genesisHash: string, number: number, hash: string): string {
  return `${domain}|${genesisHash.slice(0, 12)}|${number}|${hash.slice(0, 16)}`;
}

/** Validates a stored or newly created checkpoint record. Fails closed on bad shape. */
export function validateSavedCheckpoint(raw: unknown): SavedLocalCheckpoint {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("A saved checkpoint record is corrupted.");
  }
  const r = raw as Record<string, unknown>;
  if (r.domain !== HISTORY_DOMAIN) {
    throw new Error("Only Photonic Ledger demonstration checkpoints can be saved here.");
  }
  if (r.genesisHash !== PINNED_GENESIS_SHA256) {
    throw new Error("Only checkpoints matching the pinned Photonic Ledger genesis can be saved.");
  }
  if (!isWholeBlock(r.number)) {
    throw new Error("The checkpoint block number is out of range.");
  }
  if (typeof r.hash !== "string" || !HEX64.test(r.hash)) {
    throw new Error("The checkpoint block hash is invalid.");
  }
  if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 160) {
    throw new Error("The saved checkpoint identifier is invalid.");
  }
  if (!isIso(r.savedAt)) {
    throw new Error("The saved checkpoint timestamp is invalid.");
  }
  const keyId = r.keyId === null || r.keyId === undefined ? null : r.keyId;
  if (keyId !== null && (typeof keyId !== "string" || !HEX64.test(keyId))) {
    throw new Error("The checkpoint key fingerprint is invalid.");
  }
  const issuedAt = r.issuedAt === null || r.issuedAt === undefined ? null : r.issuedAt;
  if (issuedAt !== null && !isIso(issuedAt)) {
    throw new Error("The checkpoint device time is invalid.");
  }
  if (r.source !== "history" && r.source !== "checkpoint-file") {
    throw new Error("The checkpoint source type is invalid.");
  }
  return {
    id: r.id,
    label: cleanLabel(r.label, r.number),
    domain: r.domain,
    genesisHash: r.genesisHash,
    number: r.number,
    hash: r.hash,
    savedAt: r.savedAt,
    keyId,
    issuedAt,
    source: r.source,
  };
}

export function validateSavedCheckpointList(raw: unknown): SavedLocalCheckpoint[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_SAVED_CHECKPOINTS) {
    throw new Error("Saved checkpoint storage is unreadable or exceeds the supported limit.");
  }
  return raw.map(validateSavedCheckpoint).sort(sortSavedCheckpoints);
}

function sortSavedCheckpoints(a: SavedLocalCheckpoint, b: SavedLocalCheckpoint): number {
  const timeDiff = Date.parse(b.savedAt) - Date.parse(a.savedAt);
  if (timeDiff !== 0) return timeDiff;
  return b.number - a.number;
}

/** Pure list update: inserts or updates an identical `(domain, genesisHash, number, hash)` checkpoint. */
export function upsertSavedCheckpoint(
  existing: readonly SavedLocalCheckpoint[],
  input: NewLocalCheckpointInput,
): SavedLocalCheckpoint[] {
  const savedAt = input.savedAt ?? new Date().toISOString();
  const next = validateSavedCheckpoint({
    id: checkpointId(input.domain, input.genesisHash, input.number, input.hash),
    label: cleanLabel(input.label, input.number),
    domain: input.domain,
    genesisHash: input.genesisHash,
    number: input.number,
    hash: input.hash,
    savedAt,
    keyId: input.keyId ?? null,
    issuedAt: input.issuedAt ?? null,
    source: input.source,
  });
  const withoutSame = existing.filter(
    item =>
      !(
        item.domain === next.domain &&
        item.genesisHash === next.genesisHash &&
        item.number === next.number &&
        item.hash === next.hash
      ),
  );
  if (withoutSame.length >= MAX_SAVED_CHECKPOINTS) {
    throw new Error(`You can save at most ${MAX_SAVED_CHECKPOINTS} checkpoints on this device. Remove an older one first.`);
  }
  return [next, ...withoutSame].sort(sortSavedCheckpoints);
}

/**
 * Pure list update: advances an existing saved checkpoint to a strictly higher block number.
 * Refuses downgrades or equal-height replacements so a checkpoint cannot silently move backward.
 */
export function advanceSavedCheckpoint(
  existing: readonly SavedLocalCheckpoint[],
  id: string,
  next: AdvanceLocalCheckpointInput,
): SavedLocalCheckpoint[] {
  const target = existing.find(item => item.id === id);
  if (!target) throw new Error("The selected saved checkpoint was not found on this device.");
  if (!isWholeBlock(next.number) || next.number <= target.number) {
    throw new Error(
      `Cannot move a saved checkpoint backward (saved #${target.number}, requested #${next.number}). Remove the old checkpoint first if you want to replace it.`,
    );
  }
  const updated = validateSavedCheckpoint({
    id: checkpointId(target.domain, target.genesisHash, next.number, next.hash),
    label: target.label === `Block #${target.number}` ? `Block #${next.number}` : target.label,
    domain: target.domain,
    genesisHash: target.genesisHash,
    number: next.number,
    hash: next.hash,
    savedAt: next.savedAt ?? new Date().toISOString(),
    keyId: next.keyId ?? null,
    issuedAt: next.issuedAt ?? null,
    source: "history",
  });
  const rest = existing.filter(
    item =>
      item.id !== id &&
      !(
        item.domain === updated.domain &&
        item.genesisHash === updated.genesisHash &&
        item.number === updated.number &&
        item.hash === updated.hash
      ),
  );
  return [updated, ...rest].sort(sortSavedCheckpoints);
}

export function removeSavedCheckpoint(
  existing: readonly SavedLocalCheckpoint[],
  id: string,
): SavedLocalCheckpoint[] {
  return existing.filter(item => item.id !== id);
}

/**
 * Serializes saved device checkpoints into a portable offline JSON backup bundle.
 * Contains no signatures, accounts, or server references.
 */
export function exportCheckpointBundle(
  items: readonly SavedLocalCheckpoint[],
  exportedAt: string = new Date().toISOString(),
): string {
  const valid = validateSavedCheckpointList(items);
  if (!isIso(exportedAt)) {
    throw new Error("The export timestamp is invalid.");
  }
  return JSON.stringify(
    {
      format: CHECKPOINT_BUNDLE_FORMAT,
      domain: HISTORY_DOMAIN,
      genesisHash: PINNED_GENESIS_SHA256,
      exportedAt,
      note: "Local device checkpoint backup only. Not signed, not a consensus proof, and never uploaded.",
      checkpoints: valid,
    },
    null,
    2,
  ) + "\n";
}

/**
 * Parses and validates an imported offline checkpoint backup bundle.
 * Fails closed on oversized input, wrong format/domain/genesis, or any corrupted record.
 */
export function parseCheckpointBundle(text: string): SavedLocalCheckpoint[] {
  if (typeof text !== "string" || text.length === 0) {
    throw new Error("The checkpoint backup file is empty.");
  }
  if (new TextEncoder().encode(text).length > CHECKPOINT_BUNDLE_MAX_BYTES) {
    throw new Error("The checkpoint backup file is larger than the 64 KiB limit.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("The checkpoint backup file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("The checkpoint backup file has an unsupported structure.");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== CHECKPOINT_BUNDLE_FORMAT) {
    throw new Error(`Unsupported checkpoint backup format (expected ${CHECKPOINT_BUNDLE_FORMAT}).`);
  }
  if (obj.domain !== HISTORY_DOMAIN) {
    throw new Error("This checkpoint backup is for a different ledger domain.");
  }
  if (obj.genesisHash !== PINNED_GENESIS_SHA256) {
    throw new Error("This checkpoint backup starts from a different genesis than the pinned Photonic Ledger genesis.");
  }
  if (!Array.isArray(obj.checkpoints)) {
    throw new Error("The checkpoint backup file does not contain a checkpoints list.");
  }
  if (obj.checkpoints.length === 0) {
    throw new Error("The checkpoint backup file contains no checkpoints.");
  }
  return validateSavedCheckpointList(obj.checkpoints);
}

/**
 * Pure merge for imported checkpoints: preserves existing entries on exact duplicate
 * `(domain, genesisHash, number, hash)`, and refuses to silently drop entries if
 * adding the new ones would exceed MAX_SAVED_CHECKPOINTS.
 */
export function mergeImportedCheckpoints(
  existing: readonly SavedLocalCheckpoint[],
  incoming: readonly SavedLocalCheckpoint[],
): { merged: SavedLocalCheckpoint[]; added: number; skippedDuplicates: number } {
  const keyOf = (c: SavedLocalCheckpoint) => `${c.domain}|${c.genesisHash}|${c.number}|${c.hash}`;
  const seen = new Set(existing.map(keyOf));
  const toAdd: SavedLocalCheckpoint[] = [];
  let skippedDuplicates = 0;

  for (const raw of incoming) {
    const valid = validateSavedCheckpoint(raw);
    const k = keyOf(valid);
    if (seen.has(k)) {
      skippedDuplicates++;
      continue;
    }
    seen.add(k);
    toAdd.push({
      ...valid,
      id: checkpointId(valid.domain, valid.genesisHash, valid.number, valid.hash),
    });
  }

  if (existing.length + toAdd.length > MAX_SAVED_CHECKPOINTS) {
    const free = Math.max(0, MAX_SAVED_CHECKPOINTS - existing.length);
    throw new Error(
      `Importing ${toAdd.length} new checkpoint(s) would exceed the ${MAX_SAVED_CHECKPOINTS}-checkpoint limit on this device (${free} slot(s) free). Remove older checkpoints first.`,
    );
  }

  return {
    merged: [...toAdd, ...existing].sort(sortSavedCheckpoints),
    added: toAdd.length,
    skippedDuplicates,
  };
}

/** In-memory store with identical semantics for tests when IndexedDB is not present. */
export function createMemoryHistoryCheckpointStore(
  initial: readonly SavedLocalCheckpoint[] = [],
): HistoryCheckpointStore {
  let items = validateSavedCheckpointList(initial);
  return {
    async list() { return [...items]; },
    async save(input) { items = upsertSavedCheckpoint(items, input); return [...items]; },
    async advance(id, next) { items = advanceSavedCheckpoint(items, id, next); return [...items]; },
    async importBundle(text) {
      const incoming = parseCheckpointBundle(text);
      const res = mergeImportedCheckpoints(items, incoming);
      items = res.merged;
      return { items: [...items], added: res.added, skippedDuplicates: res.skippedDuplicates };
    },
    async remove(id) { items = removeSavedCheckpoint(items, id); return [...items]; },
    async clearAll() { items = []; },
    close() {},
  };
}

/** Opens the browser-local IndexedDB store for saved Photonic Ledger checkpoints. */
export async function openHistoryCheckpointStore(
  baseUrl: string = import.meta.env.BASE_URL ?? "/",
): Promise<HistoryCheckpointStore> {
  if (typeof indexedDB === "undefined") throw storageUnavailable();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = indexedDB.open("wls-verifier-history-checkpoints:" + baseUrl, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(storageUnavailable());
    } catch {
      reject(storageUnavailable());
    }
  });
  db.onversionchange = () => db.close();

  const readAll = () => new Promise<SavedLocalCheckpoint[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(LIST_KEY);
    tx.onabort = () => reject(storageUnavailable());
    tx.oncomplete = () => {
      try { resolve(validateSavedCheckpointList(req.result)); }
      catch (err) { reject(err); }
    };
  });

  const mutate = (fn: (current: SavedLocalCheckpoint[]) => SavedLocalCheckpoint[]) =>
    new Promise<SavedLocalCheckpoint[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite", { durability: "strict" });
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(LIST_KEY);
      let updated: SavedLocalCheckpoint[] = [];
      let failed: unknown = null;
      req.onsuccess = () => {
        try {
          const current = validateSavedCheckpointList(req.result);
          updated = fn(current);
          store.put(updated, LIST_KEY);
        } catch (err) {
          failed = err;
          tx.abort();
        }
      };
      tx.onabort = () => reject(failed ?? storageUnavailable());
      tx.oncomplete = () => resolve(updated);
    });

  return {
    list: readAll,
    save: input => mutate(current => upsertSavedCheckpoint(current, input)),
    advance: (id, next) => mutate(current => advanceSavedCheckpoint(current, id, next)),
    importBundle: async text => {
      const incoming = parseCheckpointBundle(text);
      let added = 0;
      let skippedDuplicates = 0;
      const items = await mutate(current => {
        const res = mergeImportedCheckpoints(current, incoming);
        added = res.added;
        skippedDuplicates = res.skippedDuplicates;
        return res.merged;
      });
      return { items, added, skippedDuplicates };
    },
    remove: id => mutate(current => removeSavedCheckpoint(current, id)),
    clearAll: async () => { await mutate(() => []); },
    close: () => db.close(),
  };
}
