/**
 * Builds a PHOTONIC-LEDGER-HISTORY/1 file from the Photonic Ledger commits saved
 * on this device (spec: docs/photonic-ledger-history.md).
 *
 * Runs only on the visitor's device and sends nothing. The separate checker in
 * WLS Verifier re-derives every link from the pinned genesis and shares no code
 * with this writer. An optional checkpoint is signed with a disposable P-256 key
 * created for one export and then discarded; it identifies no person or authority.
 */
import { portableCanonical } from "@shared/wls-portable-proof";
import { PHOTONIC_LEDGER_MAX_ENTRIES, PHOTONIC_LEDGER_MAX_PAYLOAD, type SavedCommit } from "./photonic-ledger-store";

export const LEDGER_HISTORY_FORMAT = "PHOTONIC-LEDGER-HISTORY/1";
export const LEDGER_CHECKPOINT_FORMAT = "PHOTONIC-LEDGER-CHECKPOINT/1";
export const LEDGER_HISTORY_DOMAIN = "nexusos.photonic-ledger.demonstration/1";
const ENTRY_TAG = "PHOTONIC-LEDGER-ENTRY/1";
const GENESIS = {
  domain: LEDGER_HISTORY_DOMAIN, number: 0, payload: "NEXUSOS_WNSP_GENESIS_CORE",
  previousHash: "OPTICAL_VACUUM_NULL", timestamp: 0, version: 1,
} as const;

export const LEDGER_HISTORY_NOT_PROVEN =
  "who may write this history, finality or consensus, the real time (times come from this device's clock), " +
  "acceptance by any network or device, or Bitcoin settlement";

export type LedgerHistoryBlock = {
  version: 1; number: number; previousHash: string; payload: string; timestamp: number; commitment: string; hash: string;
};
export type LedgerCheckpointStatement = { domain: string; genesisHash: string; number: number; hash: string; keyId: string; issuedAt: string };
export type LedgerCheckpoint = { format: typeof LEDGER_CHECKPOINT_FORMAT; statement: LedgerCheckpointStatement; publicKey: string; signature: string };
export type LedgerHistory = {
  format: typeof LEDGER_HISTORY_FORMAT; domain: typeof LEDGER_HISTORY_DOMAIN;
  genesis: { bytes: string; sha256: string };
  blocks: LedgerHistoryBlock[]; head: { number: number; hash: string }; checkpoint: LedgerCheckpoint | null;
};
export type LedgerHistoryExport = { history: string; checkpoint: string | null; head: number; keyId: string | null };

const utf8 = new TextEncoder();
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", utf8.encode(text)));

export const ledgerGenesisBytes = () => portableCanonical(GENESIS);

/** Builds the linked history. Refuses (rather than repairs) commits the ledger would not have saved. */
export async function buildLedgerHistory(commits: readonly SavedCommit[]): Promise<LedgerHistory> {
  if (commits.length > PHOTONIC_LEDGER_MAX_ENTRIES) throw new Error(`A history holds at most ${PHOTONIC_LEDGER_MAX_ENTRIES} blocks.`);
  const bytes = ledgerGenesisBytes();
  const genesisHash = await sha256(bytes);
  const blocks: LedgerHistoryBlock[] = [];
  let previousHash = genesisHash;
  for (const [index, { payload, timestamp }] of commits.entries()) {
    if (typeof payload !== "string" || !payload.trim() || payload.length > PHOTONIC_LEDGER_MAX_PAYLOAD ||
      !Number.isSafeInteger(timestamp) || timestamp < 1) throw new Error(`Saved block #${index + 1} cannot be exported.`);
    const number = index + 1;
    const commitment = await sha256(portableCanonical([ENTRY_TAG, LEDGER_HISTORY_DOMAIN, payload, timestamp]));
    const hash = await sha256(portableCanonical({ commitment, domain: LEDGER_HISTORY_DOMAIN, number, previousHash, version: 1 }));
    blocks.push({ version: 1, number, previousHash, payload, timestamp, commitment, hash });
    previousHash = hash;
  }
  return {
    format: LEDGER_HISTORY_FORMAT, domain: LEDGER_HISTORY_DOMAIN, genesis: { bytes, sha256: genesisHash },
    blocks, head: { number: blocks.length, hash: previousHash }, checkpoint: null,
  };
}

/** Signs the history head with a new disposable key. The private key is never exported or stored. */
export async function signLedgerCheckpoint(history: LedgerHistory, now = new Date()): Promise<LedgerCheckpoint> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const publicKey = hex(await crypto.subtle.exportKey("spki", pair.publicKey));
  const statement: LedgerCheckpointStatement = {
    domain: history.domain, genesisHash: history.genesis.sha256, number: history.head.number, hash: history.head.hash,
    keyId: await sha256(publicKey), issuedAt: now.toISOString(),
  };
  const signature = hex(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
    utf8.encode(portableCanonical([LEDGER_CHECKPOINT_FORMAT, statement]))));
  return { format: LEDGER_CHECKPOINT_FORMAT, statement, publicKey, signature };
}

/** Produces the history file text and, if requested, a separately saveable checkpoint file. */
export async function exportLedgerHistory(commits: readonly SavedCommit[], withCheckpoint: boolean): Promise<LedgerHistoryExport> {
  const history = await buildLedgerHistory(commits);
  const checkpoint = withCheckpoint ? await signLedgerCheckpoint(history) : null;
  const file: LedgerHistory = { ...history, checkpoint };
  return {
    history: portableCanonical(file), checkpoint: checkpoint ? portableCanonical(checkpoint) : null,
    head: history.head.number, keyId: checkpoint?.statement.keyId ?? null,
  };
}
