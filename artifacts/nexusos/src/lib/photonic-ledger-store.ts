/**
 * Keeps the Photonic Ledger demonstration on this device only.
 *
 * Only what the visitor typed (payload) and when (timestamp) is saved, in this
 * browser's localStorage. Blocks are rebuilt on load by the same deterministic
 * Lambda State Machine, so every derived value (Ψ label, coherence, hashes)
 * comes from the current rules rather than from stored copies. Nothing is sent
 * to NexusOS servers. These remain demonstration blocks, not ledger records.
 */
import { LambdaStateMachine } from "@/utils/lambda-state";

export const PHOTONIC_LEDGER_STORAGE_KEY = "nexusos.photonic-ledger.v1";
export const PHOTONIC_LEDGER_MAX_ENTRIES = 500;
export const PHOTONIC_LEDGER_MAX_PAYLOAD = 4096;

export type SavedCommit = { payload: string; timestamp: number };
export type LoadResult = { machine: LambdaStateMachine; entries: SavedCommit[]; problem: string | null };

function isSavedCommit(v: unknown): v is SavedCommit {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const { payload, timestamp } = v as Record<string, unknown>;
  return typeof payload === "string" && payload.trim().length > 0 && payload.length <= PHOTONIC_LEDGER_MAX_PAYLOAD
    && typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0;
}

function storage(): Storage | null {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
}

/** Rebuilds the chain from saved commits. Unreadable data is reported, never guessed at. */
export function loadPhotonicLedger(): LoadResult {
  const machine = new LambdaStateMachine();
  const store = storage();
  if (!store) return { machine, entries: [], problem: "This browser does not allow saving, so blocks will clear on refresh." };
  let raw: string | null;
  try { raw = store.getItem(PHOTONIC_LEDGER_STORAGE_KEY); } catch { raw = null; }
  if (raw === null) return { machine, entries: [], problem: null };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  if (!parsed || typeof parsed !== "object" || (parsed as any).version !== 1 || !Array.isArray((parsed as any).commits)
    || (parsed as any).commits.length > PHOTONIC_LEDGER_MAX_ENTRIES || !(parsed as any).commits.every(isSavedCommit)) {
    return { machine, entries: [], problem: "The saved ledger on this device could not be read, so it was not loaded. Committing a new block will replace it." };
  }
  const entries: SavedCommit[] = (parsed as any).commits.map((c: SavedCommit) => ({ payload: c.payload, timestamp: c.timestamp }));
  for (const entry of entries) {
    const tx = machine.compileTransaction(entry.payload);
    tx.timestamp = entry.timestamp;
    machine.commitBlock([tx]);
  }
  return { machine, entries, problem: null };
}

/** Saves the commits on this device. Returns an error message if the browser refuses. */
export function savePhotonicLedger(entries: SavedCommit[]): string | null {
  const store = storage();
  if (!store) return "This browser does not allow saving, so blocks will clear on refresh.";
  try {
    store.setItem(PHOTONIC_LEDGER_STORAGE_KEY, JSON.stringify({ version: 1, commits: entries }));
    return null;
  } catch {
    return "This device's browser storage is full or blocked, so the newest block was not saved.";
  }
}

export function clearPhotonicLedger(): void {
  try { storage()?.removeItem(PHOTONIC_LEDGER_STORAGE_KEY); } catch { /* nothing saved to clear */ }
}
