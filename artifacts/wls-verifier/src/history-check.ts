/**
 * Offline checker for PHOTONIC-LEDGER-HISTORY/1 files (docs/photonic-ledger-history.md).
 *
 * Deliberately separate from the NexusOS code that writes these files: it has its
 * own canonical encoding, its own pinned genesis and imports nothing from NexusOS.
 * A pass means the supplied bytes are internally linked from the pinned genesis.
 * It does not say who may write history, that a history is final or agreed by a
 * network, the real time, or any Bitcoin settlement.
 */

export const HISTORY_FORMAT = "PHOTONIC-LEDGER-HISTORY/1";
export const CHECKPOINT_FORMAT = "PHOTONIC-LEDGER-CHECKPOINT/1";
export const FORK_REPORT_FORMAT = "PHOTONIC-LEDGER-FORK-REPORT/1";
export const SPLIT_VIEW_REPORT_FORMAT = "PHOTONIC-LEDGER-SPLIT-VIEW-REPORT/1";
export const MAX_OBSERVER_FILES = 20;
export const HISTORY_DOMAIN = "nexusos.photonic-ledger.demonstration/1";
export const HISTORY_MAX_BLOCKS = 500;
export const HISTORY_MAX_PAYLOAD = 4096;
/**
 * Covers the largest export the ledger allows: 500 blocks of 4,096 UTF-16 units,
 * each escaped by JSON as up to 6 bytes (e.g. \u0000 or a lone surrogate), plus
 * about 400 bytes of fields per block (~12.5 MB), with headroom.
 */
export const HISTORY_FILE_BYTES = 16 * 1024 * 1024;
export const CHECKPOINT_FILE_BYTES = 8 * 1024;
export const FORK_REPORT_FILE_BYTES = 128 * 1024;
const ENTRY_TAG = "PHOTONIC-LEDGER-ENTRY/1";

/** The only genesis this checker accepts for the domain, written out byte for byte. */
export const PINNED_GENESIS_BYTES =
  '{"domain":"nexusos.photonic-ledger.demonstration/1","number":0,"payload":"NEXUSOS_WNSP_GENESIS_CORE","previousHash":"OPTICAL_VACUUM_NULL","timestamp":0,"version":1}';
/** SHA-256 of PINNED_GENESIS_BYTES (UTF-8), pinned so a substituted genesis cannot pass. */
export const PINNED_GENESIS_SHA256 = "8e2457063ed3a6dac0d76d64e6562f691b609a877290b8fe9bddc98359c899d5";

export const HISTORY_NOT_PROVEN = [
  "who may write this history",
  "finality or consensus",
  "the real time (times come from the device clock)",
  "acceptance by any network or device",
  "Bitcoin settlement",
] as const;

export type HistoryBlock = {
  version: 1; number: number; previousHash: string; payload: string; timestamp: number; commitment: string; hash: string;
};
export type CheckpointStatement = { domain: string; genesisHash: string; number: number; hash: string; keyId: string; issuedAt: string };
export type Checkpoint = { format: typeof CHECKPOINT_FORMAT; statement: CheckpointStatement; publicKey: string; signature: string };
export type CheckedCheckpoint = { number: number; hash: string; keyId: string; issuedAt: string; source: "embedded" | "supplied" };
export type VerifiedBlockMeta = {
  number: number;
  previousHash: string;
  commitment: string | null;
  hash: string;
  timestamp: number;
};
export type HistoryPass = {
  ok: true; domain: string; genesisHash: string; head: { number: number; hash: string };
  blockHashes: readonly string[]; blockMeta: readonly VerifiedBlockMeta[]; checkpoints: readonly CheckedCheckpoint[];
};
export type HistoryFail = { ok: false; reason: string };
export type HistoryResult = HistoryPass | HistoryFail;
export type HistoryComparison =
  | { relation: "identical"; sharedThrough: number }
  | { relation: "extends"; longer: "first" | "second"; sharedThrough: number }
  | { relation: "diverged"; sharedThrough: number; divergesAt: number }
  | { relation: "unrelated" };

export type LocalCheckpointRef = {
  domain: string;
  genesisHash: string;
  number: number;
  hash: string;
};

export type LocalCheckpointVerdict =
  | { status: "same"; blockNumber: number }
  | { status: "extends"; savedNumber: number; newHeadNumber: number }
  | { status: "behind"; savedNumber: number; historyHeadNumber: number }
  | { status: "fork"; savedNumber: number; expectedHash: string; actualHash: string }
  | { status: "unrelated" };

export type MultiCheckpointEntry<T extends LocalCheckpointRef = LocalCheckpointRef> = {
  saved: T;
  verdict: LocalCheckpointVerdict;
};

export type MultiCheckpointSummary<T extends LocalCheckpointRef = LocalCheckpointRef> = {
  entries: readonly MultiCheckpointEntry<T>[];
  forks: readonly MultiCheckpointEntry<T>[];
  behind: readonly MultiCheckpointEntry<T>[];
  unrelated: readonly MultiCheckpointEntry<T>[];
  extends: readonly MultiCheckpointEntry<T>[];
  same: readonly MultiCheckpointEntry<T>[];
  overall: "fork" | "unrelated" | "behind" | "extends" | "same" | "none";
};

class HistoryError extends Error {}
function need(value: unknown, reason: string): asserts value {
  if (!value) throw new HistoryError(reason);
}

const encoder = new TextEncoder();
const HEX64 = /^[0-9a-f]{64}$/;
const P256_SPKI = /^3059301306072a8648ce3d020106082a8648ce3d03010703420004[0-9a-f]{128}$/;
const SIGNATURE = /^[0-9a-f]{128}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hasFields = (v: unknown, names: string): v is Record<string, unknown> =>
  isRecord(v) && Object.keys(v).sort().join(",") === names;
const hex64 = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);
const whole = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

/** Sorted-key JSON. Written here, independently of the NexusOS exporter. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}
export const historyCanonical = (value: unknown) => JSON.stringify(sortKeys(value));

const toHex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], pair => Number.parseInt(pair, 16));
export const sha256Hex = async (text: string) => toHex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

export const entryCommitment = (domain: string, payload: string, timestamp: number) =>
  sha256Hex(historyCanonical([ENTRY_TAG, domain, payload, timestamp]));
export const blockHash = (domain: string, block: Pick<HistoryBlock, "version" | "number" | "previousHash" | "commitment">) =>
  sha256Hex(historyCanonical({ commitment: block.commitment, domain, number: block.number, previousHash: block.previousHash, version: block.version }));
export const checkpointSigningBytes = (statement: CheckpointStatement) =>
  encoder.encode(historyCanonical([CHECKPOINT_FORMAT, statement]));

function parseJson(text: string, limit: number, what: string): unknown {
  need(text.length <= limit && encoder.encode(text).length <= limit, `This ${what} is larger than the supported size.`);
  try { return JSON.parse(text); } catch { throw new HistoryError(`This is not a readable ${what}.`); }
}

function readCheckpoint(value: unknown): Checkpoint {
  need(hasFields(value, "format,publicKey,signature,statement") && value.format === CHECKPOINT_FORMAT,
    "The checkpoint is not a PHOTONIC-LEDGER-CHECKPOINT/1 envelope.");
  const s = value.statement;
  need(hasFields(s, "domain,genesisHash,hash,issuedAt,keyId,number") && typeof s.domain === "string" &&
    hex64(s.genesisHash) && hex64(s.hash) && hex64(s.keyId) && whole(s.number, 0, HISTORY_MAX_BLOCKS) &&
    typeof s.issuedAt === "string" && ISO.test(s.issuedAt) && Number.isFinite(Date.parse(s.issuedAt)),
  "The checkpoint statement has an invalid format.");
  need(typeof value.publicKey === "string" && P256_SPKI.test(value.publicKey) &&
    typeof value.signature === "string" && SIGNATURE.test(value.signature), "The checkpoint key or signature has an invalid format.");
  return value as unknown as Checkpoint;
}

/** Checks the checkpoint's own signature. The key is disposable and is not trusted for anything else. */
async function authenticateCheckpoint(checkpoint: Checkpoint): Promise<void> {
  need(await sha256Hex(checkpoint.publicKey) === checkpoint.statement.keyId,
    "The checkpoint key fingerprint does not match its public key.");
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("spki", fromHex(checkpoint.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch { throw new HistoryError("The checkpoint public key could not be read."); }
  need(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromHex(checkpoint.signature),
    checkpointSigningBytes(checkpoint.statement)), "The checkpoint signature does not match its statement.");
}

/** Reads a separately supplied checkpoint file (.wlscheckpoint). */
export function parseCheckpointFile(text: string): Checkpoint {
  const value = parseJson(text, CHECKPOINT_FILE_BYTES, "checkpoint file");
  const checkpoint = readCheckpoint(value);
  need(historyCanonical(value) === text, "The checkpoint encoding is not canonical.");
  return checkpoint;
}

function compareCheckpoint(checkpoint: Checkpoint, domain: string, hashes: readonly string[], source: "embedded" | "supplied"): CheckedCheckpoint {
  const { statement } = checkpoint;
  const label = source === "embedded" ? "The checkpoint in this file" : "The supplied checkpoint";
  need(statement.domain === domain, `${label} is for a different ledger domain.`);
  need(statement.genesisHash === hashes[0], `${label} starts from a different genesis.`);
  need(statement.number < hashes.length,
    `${label} is at block #${statement.number}, but this history ends at block #${hashes.length - 1}. The history is truncated or behind the checkpoint.`);
  need(hashes[statement.number] === statement.hash,
    `Fork: block #${statement.number} in this history differs from ${source === "embedded" ? "the checkpoint in this file" : "the supplied checkpoint"}.`);
  return { number: statement.number, hash: statement.hash, keyId: statement.keyId, issuedAt: statement.issuedAt, source };
}

async function check(text: string, supplied: string | null): Promise<HistoryPass> {
  const file = parseJson(text, HISTORY_FILE_BYTES, "history file");
  need(isRecord(file) && file.format === HISTORY_FORMAT, "This is not a PHOTONIC-LEDGER-HISTORY/1 file.");
  need(hasFields(file, "blocks,checkpoint,domain,format,genesis,head"), "The history file has unexpected or missing fields.");
  need(file.domain === HISTORY_DOMAIN, "This history is for a different ledger domain than the Photonic Ledger demonstration.");
  const domain = file.domain;
  const genesis = file.genesis;
  need(hasFields(genesis, "bytes,sha256") && typeof genesis.bytes === "string" && hex64(genesis.sha256),
    "The genesis record has an invalid format.");
  need(genesis.bytes === PINNED_GENESIS_BYTES, "The genesis block bytes differ from the pinned Photonic Ledger genesis.");
  need(await sha256Hex(genesis.bytes) === genesis.sha256 && genesis.sha256 === PINNED_GENESIS_SHA256,
    "The genesis fingerprint does not match the pinned genesis.");
  need(Array.isArray(file.blocks) && file.blocks.length <= HISTORY_MAX_BLOCKS,
    `A history holds at most ${HISTORY_MAX_BLOCKS} blocks after genesis.`);
  const head = file.head;
  need(hasFields(head, "hash,number") && whole(head.number, 0, HISTORY_MAX_BLOCKS) && hex64(head.hash),
    "The declared head has an invalid format.");
  need(file.checkpoint === null || isRecord(file.checkpoint), "The embedded checkpoint has an invalid format.");
  const embedded = file.checkpoint === null ? null : readCheckpoint(file.checkpoint);
  need(historyCanonical(file) === text, "The history encoding is not canonical.");

  const hashes: string[] = [genesis.sha256];
  const blockMeta: VerifiedBlockMeta[] = [
    Object.freeze({ number: 0, previousHash: "OPTICAL_VACUUM_NULL", commitment: null, hash: genesis.sha256, timestamp: 0 }),
  ];
  for (const [index, block] of (file.blocks as unknown[]).entries()) {
    const expected = index + 1;
    need(hasFields(block, "commitment,hash,number,payload,previousHash,timestamp,version"),
      `Block at position ${expected} has unexpected or missing fields.`);
    need(block.version === 1, `Block at position ${expected} has an unsupported version.`);
    need(whole(block.number, 1, HISTORY_MAX_BLOCKS), `Block at position ${expected} has an invalid number.`);
    need(block.number === expected,
      `Block numbers are not consecutive: position ${expected} holds block #${block.number}. A block was deleted, added or reordered.`);
    need(typeof block.payload === "string" && block.payload.trim().length > 0 && block.payload.length <= HISTORY_MAX_PAYLOAD,
      `Block #${expected} has an invalid payload.`);
    need(whole(block.timestamp, 1, Number.MAX_SAFE_INTEGER), `Block #${expected} has an invalid device time.`);
    need(hex64(block.previousHash) && hex64(block.commitment) && hex64(block.hash), `Block #${expected} has an invalid hash field.`);
    need(block.previousHash === hashes[index],
      `Block #${expected} does not link to block #${index}: its previous-block hash differs. A block was deleted, changed or reordered.`);
    need(await entryCommitment(domain, block.payload, block.timestamp) === block.commitment,
      `Block #${expected} was changed: its payload or time does not match its commitment.`);
    need(await blockHash(domain, block as HistoryBlock) === block.hash,
      `Block #${expected} was changed: its recorded hash does not match its contents.`);
    hashes.push(block.hash);
    blockMeta.push(Object.freeze({
      number: block.number,
      previousHash: block.previousHash,
      commitment: block.commitment,
      hash: block.hash,
      timestamp: block.timestamp,
    }));
  }
  const last = hashes.length - 1;
  need(head.number === last && head.hash === hashes[last],
    head.number > last
      ? `Truncated: the file says it is complete to block #${head.number}, but it ends at block #${last}.`
      : `The declared head (block #${head.number}) does not match the last block in this file (block #${last}).`);

  const checkpoints: CheckedCheckpoint[] = [];
  if (embedded) {
    await authenticateCheckpoint(embedded);
    checkpoints.push(compareCheckpoint(embedded, domain, hashes, "embedded"));
  }
  if (supplied !== null) {
    const separate = parseCheckpointFile(supplied);
    await authenticateCheckpoint(separate);
    checkpoints.push(compareCheckpoint(separate, domain, hashes, "supplied"));
  }
  return { ok: true, domain, genesisHash: genesis.sha256, head: { number: last, hash: hashes[last] },
    blockHashes: Object.freeze(hashes), blockMeta: Object.freeze(blockMeta), checkpoints: Object.freeze(checkpoints) };
}

/** Recomputes every link and commitment, then any embedded and supplied checkpoint. Never throws. */
export async function checkHistory(text: string, suppliedCheckpoint: string | null = null): Promise<HistoryResult> {
  try { return await check(text, suppliedCheckpoint); } catch (error) {
    if (error instanceof HistoryError) return { ok: false, reason: error.message };
    return { ok: false, reason: "This history could not be checked in this browser." };
  }
}

/** Relates two histories that each passed. Never chooses between them. */
export function compareHistories(first: HistoryPass, second: HistoryPass): HistoryComparison {
  if (first.domain !== second.domain || first.genesisHash !== second.genesisHash) return { relation: "unrelated" };
  const a = first.blockHashes, b = second.blockHashes;
  let shared = 0;
  while (shared + 1 < a.length && shared + 1 < b.length && a[shared + 1] === b[shared + 1]) shared++;
  if (a.length === b.length && shared === a.length - 1) return { relation: "identical", sharedThrough: shared };
  if (shared === Math.min(a.length, b.length) - 1) return { relation: "extends", longer: a.length > b.length ? "first" : "second", sharedThrough: shared };
  return { relation: "diverged", sharedThrough: shared, divergesAt: shared + 1 };
}

/**
 * Validates a standalone `.wlscheckpoint` file against the pinned Photonic Ledger
 * domain, genesis and its own P-256 signature. Never throws.
 */
export async function verifyCheckpointFile(
  text: string,
): Promise<{ ok: true; checkpoint: Checkpoint } | { ok: false; reason: string }> {
  try {
    const checkpoint = parseCheckpointFile(text);
    need(checkpoint.statement.domain === HISTORY_DOMAIN,
      "This checkpoint is for a different ledger domain than the Photonic Ledger demonstration.");
    need(checkpoint.statement.genesisHash === PINNED_GENESIS_SHA256,
      "This checkpoint starts from a different genesis than the pinned Photonic Ledger genesis.");
    await authenticateCheckpoint(checkpoint);
    return { ok: true, checkpoint };
  } catch (error) {
    if (error instanceof HistoryError) return { ok: false, reason: error.message };
    return { ok: false, reason: "This checkpoint could not be checked in this browser." };
  }
}

/**
 * Compares a verified history against a checkpoint saved earlier on this device.
 * Pure, offline comparison: detects matching heads, clean extensions, behind/truncated
 * histories, and forks relative to the saved block. Does not prove consensus or finality.
 */
export function compareAgainstLocalCheckpoint(
  history: HistoryPass,
  saved: LocalCheckpointRef,
): LocalCheckpointVerdict {
  if (history.domain !== saved.domain || history.genesisHash !== saved.genesisHash) {
    return { status: "unrelated" };
  }
  if (saved.number >= history.blockHashes.length) {
    return { status: "behind", savedNumber: saved.number, historyHeadNumber: history.head.number };
  }
  const actualHash = history.blockHashes[saved.number];
  if (actualHash !== saved.hash) {
    return { status: "fork", savedNumber: saved.number, expectedHash: saved.hash, actualHash };
  }
  if (history.head.number === saved.number) {
    return { status: "same", blockNumber: saved.number };
  }
  return { status: "extends", savedNumber: saved.number, newHeadNumber: history.head.number };
}

/**
 * Compares a verified history against every saved checkpoint on this device at once.
 * Surfaces any fork against any earlier saved checkpoint immediately (priority:
 * fork > unrelated > behind > extends > same > none). Pure and offline.
 */
export function compareAgainstAllLocalCheckpoints<T extends LocalCheckpointRef>(
  history: HistoryPass,
  savedList: readonly T[],
): MultiCheckpointSummary<T> {
  const entries: MultiCheckpointEntry<T>[] = savedList.map(saved => ({
    saved,
    verdict: compareAgainstLocalCheckpoint(history, saved),
  }));
  const forks = entries.filter(e => e.verdict.status === "fork");
  const unrelated = entries.filter(e => e.verdict.status === "unrelated");
  const behind = entries.filter(e => e.verdict.status === "behind");
  const ext = entries.filter(e => e.verdict.status === "extends");
  const same = entries.filter(e => e.verdict.status === "same");
  const overall: MultiCheckpointSummary<T>["overall"] =
    forks.length > 0 ? "fork"
    : unrelated.length > 0 ? "unrelated"
    : behind.length > 0 ? "behind"
    : ext.length > 0 ? "extends"
    : same.length > 0 ? "same"
    : "none";
  return {
    entries: Object.freeze(entries),
    forks: Object.freeze(forks),
    behind: Object.freeze(behind),
    unrelated: Object.freeze(unrelated),
    extends: Object.freeze(ext),
    same: Object.freeze(same),
    overall,
  };
}

const FORK_REPORT_NOTE =
  "Offline fork evidence report generated locally in WLS Verifier. Contains hashes and block metadata only (no block payloads). Does not prove which branch is authoritative, consensus, or finality.";

/**
 * Builds a compact, self-contained offline JSON fork report comparing two diverged histories.
 * Excludes raw payloads so reviewers can share exact hash divergence without exporting a full ledger.
 */
export function buildHistoryForkReport(
  first: HistoryPass,
  second: HistoryPass,
  generatedAt: string = new Date().toISOString(),
): string {
  const comparison = compareHistories(first, second);
  need(comparison.relation === "diverged", "A two-history fork report can only be created when the two histories diverge.");
  const { sharedThrough, divergesAt } = comparison;
  const report = {
    format: FORK_REPORT_FORMAT,
    kind: "two-histories" as const,
    domain: first.domain,
    genesisHash: first.genesisHash,
    sharedThrough,
    sharedHash: first.blockHashes[sharedThrough],
    divergesAt,
    first: {
      head: first.head,
      divergingBlock: first.blockMeta[divergesAt],
      checkpoints: first.checkpoints,
    },
    second: {
      head: second.head,
      divergingBlock: second.blockMeta[divergesAt],
      checkpoints: second.checkpoints,
    },
    generatedAt,
    notProven: [...HISTORY_NOT_PROVEN],
    note: FORK_REPORT_NOTE,
  };
  return JSON.stringify(report, null, 2) + "\n";
}

/**
 * Builds a compact, self-contained offline JSON fork report when a checked history
 * disagrees with a checkpoint saved earlier on this device.
 */
export function buildCheckpointForkReport(
  history: HistoryPass,
  saved: LocalCheckpointRef & { label?: string; savedAt?: string; keyId?: string | null; issuedAt?: string | null },
  generatedAt: string = new Date().toISOString(),
): string {
  const verdict = compareAgainstLocalCheckpoint(history, saved);
  need(verdict.status === "fork", "A checkpoint fork report can only be created when the history forks from the saved checkpoint.");
  const report = {
    format: FORK_REPORT_FORMAT,
    kind: "saved-checkpoint" as const,
    domain: history.domain,
    genesisHash: history.genesisHash,
    divergesAt: saved.number,
    savedCheckpoint: {
      label: saved.label ?? `Block #${saved.number}`,
      number: saved.number,
      hash: saved.hash,
      savedAt: saved.savedAt ?? null,
      keyId: saved.keyId ?? null,
      issuedAt: saved.issuedAt ?? null,
    },
    history: {
      head: history.head,
      divergingBlock: history.blockMeta[saved.number],
      checkpoints: history.checkpoints,
    },
    generatedAt,
    notProven: [...HISTORY_NOT_PROVEN],
    note: FORK_REPORT_NOTE,
  };
  return JSON.stringify(report, null, 2) + "\n";
}

export type ForkReportHead = { number: number; hash: string };

export type ParsedTwoHistoriesForkReport = {
  format: typeof FORK_REPORT_FORMAT;
  kind: "two-histories";
  domain: string;
  genesisHash: string;
  sharedThrough: number;
  sharedHash: string;
  divergesAt: number;
  first: {
    head: ForkReportHead;
    divergingBlock: VerifiedBlockMeta;
    checkpoints: readonly CheckedCheckpoint[];
  };
  second: {
    head: ForkReportHead;
    divergingBlock: VerifiedBlockMeta;
    checkpoints: readonly CheckedCheckpoint[];
  };
  generatedAt: string;
  notProven: readonly string[];
  note: string;
};

export type ParsedSavedCheckpointForkReport = {
  format: typeof FORK_REPORT_FORMAT;
  kind: "saved-checkpoint";
  domain: string;
  genesisHash: string;
  divergesAt: number;
  savedCheckpoint: {
    label: string;
    number: number;
    hash: string;
    savedAt: string | null;
    keyId: string | null;
    issuedAt: string | null;
  };
  history: {
    head: ForkReportHead;
    divergingBlock: VerifiedBlockMeta;
    checkpoints: readonly CheckedCheckpoint[];
  };
  generatedAt: string;
  notProven: readonly string[];
  note: string;
};

export type ParsedForkReport = ParsedTwoHistoriesForkReport | ParsedSavedCheckpointForkReport;
export type ForkReportParseResult = { ok: true; report: ParsedForkReport } | { ok: false; reason: string };

export type ForkReportCrossCheckVerdict =
  | { status: "unrelated" }
  | { status: "behind"; divergesAt: number; historyHeadNumber: number }
  | { status: "matches-first"; divergesAt: number; hash: string }
  | { status: "matches-second"; divergesAt: number; hash: string }
  | { status: "matches-saved-checkpoint"; divergesAt: number; hash: string }
  | { status: "matches-reported-history"; divergesAt: number; hash: string }
  | { status: "third-branch"; divergesAt: number; actualHash: string; reportedHashes: readonly [string, string] };

function readForkHead(value: unknown, label: string): ForkReportHead {
  need(hasFields(value, "hash,number") && whole(value.number, 0, HISTORY_MAX_BLOCKS) && hex64(value.hash),
    `${label} head has an invalid format.`);
  return { number: value.number, hash: value.hash };
}

function readForkBlockMeta(value: unknown, expectedNumber: number, label: string): VerifiedBlockMeta {
  need(isRecord(value) && !("payload" in value),
    `${label} must not contain raw block payloads.`);
  need(hasFields(value, "commitment,hash,number,previousHash,timestamp"),
    `${label} block metadata has unexpected or missing fields.`);
  need(whole(value.number, 0, HISTORY_MAX_BLOCKS) && value.number === expectedNumber,
    `${label} block number does not match the reported divergence height (#${expectedNumber}).`);
  need(hex64(value.hash), `${label} block hash is invalid.`);
  const validPrev = value.number === 0 ? value.previousHash === "OPTICAL_VACUUM_NULL" : hex64(value.previousHash);
  need(validPrev, `${label} previous-block hash is invalid.`);
  const validCommit = value.number === 0 ? value.commitment === null : hex64(value.commitment);
  need(validCommit, `${label} commitment hash is invalid.`);
  const validTime = value.number === 0 ? value.timestamp === 0 : whole(value.timestamp, 1, Number.MAX_SAFE_INTEGER);
  need(validTime, `${label} device time is invalid.`);
  return Object.freeze({
    number: value.number,
    previousHash: value.previousHash as string,
    commitment: value.commitment as string | null,
    hash: value.hash,
    timestamp: value.timestamp as number,
  });
}

function readForkCheckpoints(value: unknown, label: string): readonly CheckedCheckpoint[] {
  need(Array.isArray(value) && value.length <= 2, `${label} checkpoints list is invalid.`);
  return Object.freeze(value.map(item => {
    need(hasFields(item, "hash,issuedAt,keyId,number,source") &&
      whole(item.number, 0, HISTORY_MAX_BLOCKS) && hex64(item.hash) && hex64(item.keyId) &&
      typeof item.issuedAt === "string" && ISO.test(item.issuedAt) && Number.isFinite(Date.parse(item.issuedAt)) &&
      (item.source === "embedded" || item.source === "supplied"),
    `${label} contains an invalid checkpoint entry.`);
    return Object.freeze({
      number: item.number,
      hash: item.hash,
      keyId: item.keyId,
      issuedAt: item.issuedAt,
      source: item.source,
    });
  }));
}

/**
 * Strictly validates a PHOTONIC-LEDGER-FORK-REPORT/1 JSON file offline.
 * Rejects non-forked claims, wrong domain/genesis, or reports containing raw payloads. Never throws.
 */
export function parseForkReport(text: string): ForkReportParseResult {
  try {
    const raw = parseJson(text, FORK_REPORT_FILE_BYTES, "fork report");
    need(isRecord(raw) && raw.format === FORK_REPORT_FORMAT,
      "This is not a PHOTONIC-LEDGER-FORK-REPORT/1 file.");
    need(raw.domain === HISTORY_DOMAIN,
      "This fork report is for a different ledger domain than the Photonic Ledger demonstration.");
    need(raw.genesisHash === PINNED_GENESIS_SHA256,
      "This fork report starts from a different genesis than the pinned Photonic Ledger genesis.");
    need(typeof raw.generatedAt === "string" && ISO.test(raw.generatedAt) && Number.isFinite(Date.parse(raw.generatedAt)),
      "This fork report has an invalid generation timestamp.");
    need(Array.isArray(raw.notProven) && raw.notProven.every(s => typeof s === "string"),
      "This fork report is missing its not-proven disclosure list.");
    need(typeof raw.note === "string" && raw.note.length > 0 && raw.note.length <= 1024,
      "This fork report is missing its scope note.");

    if (raw.kind === "two-histories") {
      need(hasFields(raw, "divergesAt,domain,first,format,generatedAt,genesisHash,kind,notProven,note,second,sharedHash,sharedThrough"),
        "This two-history fork report has unexpected or missing fields.");
      need(whole(raw.sharedThrough, 0, HISTORY_MAX_BLOCKS - 1) && whole(raw.divergesAt, 1, HISTORY_MAX_BLOCKS) &&
        raw.divergesAt === raw.sharedThrough + 1,
      "The shared and diverging block numbers are inconsistent.");
      need(hex64(raw.sharedHash), "The last shared block hash is invalid.");
      need(hasFields(raw.first, "checkpoints,divergingBlock,head") && hasFields(raw.second, "checkpoints,divergingBlock,head"),
        "One of the reported history branches has unexpected or missing fields.");
      const firstHead = readForkHead(raw.first.head, "First branch");
      const secondHead = readForkHead(raw.second.head, "Second branch");
      need(firstHead.number >= raw.divergesAt && secondHead.number >= raw.divergesAt,
        "A reported branch head cannot be earlier than the diverging block.");
      const firstBlock = readForkBlockMeta(raw.first.divergingBlock, raw.divergesAt, "First branch");
      const secondBlock = readForkBlockMeta(raw.second.divergingBlock, raw.divergesAt, "Second branch");
      need(firstBlock.previousHash === raw.sharedHash && secondBlock.previousHash === raw.sharedHash,
        "Both diverging blocks must link back to the reported last shared block hash.");
      need(firstBlock.hash !== secondBlock.hash,
        "This file is not a fork: both reported branches have the exact same hash at the diverging block.");
      return {
        ok: true,
        report: {
          format: FORK_REPORT_FORMAT,
          kind: "two-histories",
          domain: raw.domain,
          genesisHash: raw.genesisHash,
          sharedThrough: raw.sharedThrough,
          sharedHash: raw.sharedHash,
          divergesAt: raw.divergesAt,
          first: { head: firstHead, divergingBlock: firstBlock, checkpoints: readForkCheckpoints(raw.first.checkpoints, "First branch") },
          second: { head: secondHead, divergingBlock: secondBlock, checkpoints: readForkCheckpoints(raw.second.checkpoints, "Second branch") },
          generatedAt: raw.generatedAt,
          notProven: Object.freeze([...raw.notProven]),
          note: raw.note,
        },
      };
    }

    if (raw.kind === "saved-checkpoint") {
      need(hasFields(raw, "divergesAt,domain,format,generatedAt,genesisHash,history,kind,notProven,note,savedCheckpoint"),
        "This saved-checkpoint fork report has unexpected or missing fields.");
      need(whole(raw.divergesAt, 0, HISTORY_MAX_BLOCKS), "The diverging block number is out of range.");
      const cp = raw.savedCheckpoint;
      need(hasFields(cp, "hash,issuedAt,keyId,label,number,savedAt") &&
        typeof cp.label === "string" && cp.label.trim().length > 0 && cp.label.length <= 128 &&
        whole(cp.number, 0, HISTORY_MAX_BLOCKS) && cp.number === raw.divergesAt && hex64(cp.hash),
      "The saved checkpoint details in this fork report are invalid.");
      const savedAt = cp.savedAt === null ? null : cp.savedAt;
      need(savedAt === null || (typeof savedAt === "string" && ISO.test(savedAt) && Number.isFinite(Date.parse(savedAt))),
        "The saved checkpoint timestamp is invalid.");
      const keyId = cp.keyId === null ? null : cp.keyId;
      need(keyId === null || hex64(keyId), "The saved checkpoint key fingerprint is invalid.");
      const issuedAt = cp.issuedAt === null ? null : cp.issuedAt;
      need(issuedAt === null || (typeof issuedAt === "string" && ISO.test(issuedAt) && Number.isFinite(Date.parse(issuedAt))),
        "The saved checkpoint device time is invalid.");
      need(hasFields(raw.history, "checkpoints,divergingBlock,head"),
        "The reported history branch has unexpected or missing fields.");
      const historyHead = readForkHead(raw.history.head, "Reported history");
      need(historyHead.number >= raw.divergesAt, "The reported history head cannot be earlier than the diverging block.");
      const divergingBlock = readForkBlockMeta(raw.history.divergingBlock, raw.divergesAt, "Reported history");
      need(cp.hash !== divergingBlock.hash,
        "This file is not a fork: the saved checkpoint hash and the reported block hash are identical.");
      return {
        ok: true,
        report: {
          format: FORK_REPORT_FORMAT,
          kind: "saved-checkpoint",
          domain: raw.domain,
          genesisHash: raw.genesisHash,
          divergesAt: raw.divergesAt,
          savedCheckpoint: {
            label: cp.label,
            number: cp.number,
            hash: cp.hash,
            savedAt,
            keyId,
            issuedAt,
          },
          history: {
            head: historyHead,
            divergingBlock,
            checkpoints: readForkCheckpoints(raw.history.checkpoints, "Reported history"),
          },
          generatedAt: raw.generatedAt,
          notProven: Object.freeze([...raw.notProven]),
          note: raw.note,
        },
      };
    }

    throw new HistoryError("This fork report has an unsupported kind.");
  } catch (error) {
    if (error instanceof HistoryError) return { ok: false, reason: error.message };
    return { ok: false, reason: "This fork report could not be read in this browser." };
  }
}

/**
 * Cross-checks a parsed offline Fork Report against a verified `.wlshistory` file on this device.
 * Reports which side of the fork (if either) matches this device's history, or flags a 3-way split.
 */
export function crossCheckForkReport(report: ParsedForkReport, history: HistoryPass): ForkReportCrossCheckVerdict {
  if (report.domain !== history.domain || report.genesisHash !== history.genesisHash) {
    return { status: "unrelated" };
  }
  if (report.divergesAt >= history.blockHashes.length) {
    return { status: "behind", divergesAt: report.divergesAt, historyHeadNumber: history.head.number };
  }
  const actualHash = history.blockHashes[report.divergesAt];
  if (report.kind === "two-histories") {
    if (actualHash === report.first.divergingBlock.hash) {
      return { status: "matches-first", divergesAt: report.divergesAt, hash: actualHash };
    }
    if (actualHash === report.second.divergingBlock.hash) {
      return { status: "matches-second", divergesAt: report.divergesAt, hash: actualHash };
    }
    return {
      status: "third-branch",
      divergesAt: report.divergesAt,
      actualHash,
      reportedHashes: [report.first.divergingBlock.hash, report.second.divergingBlock.hash],
    };
  }
  if (actualHash === report.savedCheckpoint.hash) {
    return { status: "matches-saved-checkpoint", divergesAt: report.divergesAt, hash: actualHash };
  }
  if (actualHash === report.history.divergingBlock.hash) {
    return { status: "matches-reported-history", divergesAt: report.divergesAt, hash: actualHash };
  }
  return {
    status: "third-branch",
    divergesAt: report.divergesAt,
    actualHash,
    reportedHashes: [report.savedCheckpoint.hash, report.history.divergingBlock.hash],
  };
}

export type ObserverCheckpointEntry = {
  observer: string;
  label: string;
  domain: string;
  genesisHash: string;
  number: number;
  hash: string;
  keyId: string | null;
  issuedAt: string | null;
  source: "backup-bundle" | "checkpoint-file" | "local-device";
};

export type SplitViewBranch = {
  hash: string;
  observers: readonly {
    observer: string;
    label: string;
    keyId: string | null;
    issuedAt: string | null;
  }[];
};

export type SplitViewConflict = {
  blockNumber: number;
  branches: readonly SplitViewBranch[];
};

export type SplitViewAgreement = {
  blockNumber: number;
  hash: string;
  observerCount: number;
  observers: readonly string[];
};

export type SplitViewComparison = {
  overall: "split-view" | "consistent" | "insufficient";
  observerCount: number;
  checkpointCount: number;
  conflicts: readonly SplitViewConflict[];
  agreements: readonly SplitViewAgreement[];
  heights: readonly number[];
  highestBlock: number | null;
  unrelatedCount: number;
};

const SPLIT_VIEW_REPORT_NOTE =
  "Offline multi-observer split-view report generated locally in WLS Verifier. Contains block hashes and observer labels only (no block payloads). Does not prove which branch is authoritative, consensus, or finality.";

/**
 * Compares checkpoints collected from multiple independent observers (offline backup bundles,
 * signed `.wlscheckpoint` files, and/or this device's saved checkpoints) to detect split-view
 * equivocation where two observers recorded different hashes at the same block number.
 */
export function compareObserverCheckpoints(
  entries: readonly ObserverCheckpointEntry[],
): SplitViewComparison {
  const valid: ObserverCheckpointEntry[] = [];
  let unrelatedCount = 0;
  for (const e of entries) {
    if (e.domain !== HISTORY_DOMAIN || e.genesisHash !== PINNED_GENESIS_SHA256) {
      unrelatedCount++;
      continue;
    }
    if (!whole(e.number, 0, HISTORY_MAX_BLOCKS) || !hex64(e.hash)) {
      unrelatedCount++;
      continue;
    }
    valid.push(e);
  }

  const distinctObservers = new Set(valid.map(e => e.observer));
  const byHeight = new Map<number, ObserverCheckpointEntry[]>();
  for (const e of valid) {
    const list = byHeight.get(e.number);
    if (list) list.push(e);
    else byHeight.set(e.number, [e]);
  }

  const heights = Array.from(byHeight.keys()).sort((a, b) => a - b);
  const highestBlock = heights.length > 0 ? heights[heights.length - 1] : null;
  const conflicts: SplitViewConflict[] = [];
  const agreements: SplitViewAgreement[] = [];

  for (const blockNumber of heights) {
    const atHeight = byHeight.get(blockNumber)!;
    const byHash = new Map<string, ObserverCheckpointEntry[]>();
    for (const e of atHeight) {
      const group = byHash.get(e.hash);
      if (group) group.push(e);
      else byHash.set(e.hash, [e]);
    }
    if (byHash.size > 1) {
      const branches: SplitViewBranch[] = Array.from(byHash.entries())
        .sort(([ha], [hb]) => (ha < hb ? -1 : ha > hb ? 1 : 0))
        .map(([hash, items]) => {
          const seen = new Set<string>();
          const observers = items
            .filter(item => {
              const key = `${item.observer}\0${item.label}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            })
            .map(item => Object.freeze({
              observer: item.observer,
              label: item.label,
              keyId: item.keyId,
              issuedAt: item.issuedAt,
            }));
          return Object.freeze({ hash, observers: Object.freeze(observers) });
        });
      conflicts.push(Object.freeze({ blockNumber, branches: Object.freeze(branches) }));
    } else {
      const [hash, items] = Array.from(byHash.entries())[0];
      const obsNames = Array.from(new Set(items.map(i => i.observer))).sort();
      if (obsNames.length >= 2) {
        agreements.push(Object.freeze({
          blockNumber,
          hash,
          observerCount: obsNames.length,
          observers: Object.freeze(obsNames),
        }));
      }
    }
  }

  const overall: SplitViewComparison["overall"] =
    conflicts.length > 0 ? "split-view"
    : distinctObservers.size < 2 ? "insufficient"
    : "consistent";

  return {
    overall,
    observerCount: distinctObservers.size,
    checkpointCount: valid.length,
    conflicts: Object.freeze(conflicts),
    agreements: Object.freeze(agreements),
    heights: Object.freeze(heights),
    highestBlock,
    unrelatedCount,
  };
}

/**
 * Builds a compact, privacy-safe offline JSON report when multiple observers disagree
 * on the block hash at one or more block heights (split-view / equivocation evidence).
 */
export function buildSplitViewReport(
  comparison: SplitViewComparison,
  generatedAt: string = new Date().toISOString(),
): string {
  need(comparison.overall === "split-view" && comparison.conflicts.length > 0,
    "A split-view report can only be created when observers disagree on at least one block height.");
  const report = {
    format: SPLIT_VIEW_REPORT_FORMAT,
    domain: HISTORY_DOMAIN,
    genesisHash: PINNED_GENESIS_SHA256,
    observerCount: comparison.observerCount,
    checkpointCount: comparison.checkpointCount,
    conflicts: comparison.conflicts,
    generatedAt,
    notProven: [...HISTORY_NOT_PROVEN],
    note: SPLIT_VIEW_REPORT_NOTE,
  };
  return JSON.stringify(report, null, 2) + "\n";
}
