/**
 * Writes the disposable adversarial vectors for PHOTONIC-LEDGER-HISTORY/1
 * (tests/fixtures/photonic-ledger-history-vectors.json).
 *
 * Histories are built by the NexusOS exporter; the attacks are then applied as
 * an adversary would, by editing the saved JSON and optionally recomputing hashes.
 * Checkpoints use disposable keys created for this run only (ECDSA signatures are
 * randomised, so regenerating changes the signature bytes but not the verdicts).
 *
 * Run: node node_modules/tsx/dist/cli.mjs scripts/generate-photonic-ledger-history-vectors.ts
 */
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { portableCanonical } from "../shared/wls-portable-proof";
import { buildLedgerHistory, signLedgerCheckpoint, type LedgerHistory } from "../artifacts/nexusos/src/lib/photonic-ledger-history";

const OUT = "tests/fixtures/photonic-ledger-history-vectors.json";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const clone = (h: LedgerHistory): LedgerHistory => JSON.parse(JSON.stringify(h));
const text = (h: unknown) => portableCanonical(h);
/** What an adversary does to make edited blocks link again: recompute every hash after an edit. */
function relink(h: LedgerHistory, domain = h.domain): LedgerHistory {
  let previous = h.genesis.sha256;
  for (const [i, b] of h.blocks.entries()) {
    b.number = i + 1;
    b.previousHash = previous;
    b.commitment = sha(portableCanonical(["PHOTONIC-LEDGER-ENTRY/1", domain, b.payload, b.timestamp]));
    b.hash = sha(portableCanonical({ commitment: b.commitment, domain, number: b.number, previousHash: b.previousHash, version: 1 }));
    previous = b.hash;
  }
  h.head = { number: h.blocks.length, hash: previous };
  return h;
}

const T = 1796191568000;
const commitsA = [
  { payload: "Kia ora", timestamp: T }, { payload: "Second block", timestamp: T + 1000 },
  { payload: "He said \"kia ora\" ā 🌊", timestamp: T + 2000 }, { payload: "Fourth", timestamp: T + 3000 },
];
const commitsB = [commitsA[0], { payload: "A different second block", timestamp: T + 1500 }, { payload: "Fork continues", timestamp: T + 2500 }, { payload: "Fork block four", timestamp: T + 3500 }];

type Vector = { id: string; attack: string; history: string; checkpoint: string | null; expect: "pass" | "fail"; reason?: string };
const vectors: Vector[] = [];
const add = (id: string, attack: string, history: unknown, expect: "pass" | "fail", reason?: string, checkpoint: string | null = null) =>
  vectors.push({ id, attack, history: typeof history === "string" ? history : text(history), checkpoint, expect, ...(reason ? { reason } : {}) });

const A = await buildLedgerHistory(commitsA);
const B = await buildLedgerHistory(commitsB);
const cpA = await signLedgerCheckpoint(A, new Date("2026-12-02T00:00:00.000Z"));
const cpA2 = await signLedgerCheckpoint({ ...A, head: { number: 2, hash: A.blocks[1].hash } }, new Date("2026-12-02T00:00:00.000Z"));
const withCp = { ...clone(A), checkpoint: cpA };

add("valid-history", "none", A, "pass");
add("valid-genesis-only", "none", await buildLedgerHistory([]), "pass");
add("valid-embedded-checkpoint", "none", withCp, "pass");
add("valid-supplied-checkpoint", "none", A, "pass", undefined, text(cpA));
add("valid-supplied-earlier-checkpoint", "none", A, "pass", undefined, text(cpA2));
add("fork-b-alone", "none (consistent same-genesis fork)", B, "pass");

{ const h = clone(A); h.blocks.splice(1, 1); add("delete-middle", "deletion", h, "fail", "not consecutive"); }
{ const h = clone(A); h.blocks.splice(1, 1); for (const [i, b] of h.blocks.entries()) b.number = i + 1; add("delete-middle-renumbered", "deletion", h, "fail", "does not link"); }
{ const h = clone(A); [h.blocks[1], h.blocks[2]] = [h.blocks[2], h.blocks[1]]; add("reorder", "reordering", h, "fail", "not consecutive"); }
{ const h = clone(A); [h.blocks[1], h.blocks[2]] = [h.blocks[2], h.blocks[1]]; h.blocks[1].number = 2; h.blocks[2].number = 3; add("reorder-renumbered", "reordering", h, "fail", "does not link"); }
{ const h = clone(A); h.blocks[1].payload = "Second blocK"; add("mutate-payload", "mutation", h, "fail", "does not match its commitment"); }
{ const h = clone(A); h.blocks[1].timestamp += 1; add("mutate-time", "mutation", h, "fail", "does not match its commitment"); }
{ const h = clone(A); const b = h.blocks[1]; b.payload = "Second blocK";
  b.commitment = sha(portableCanonical(["PHOTONIC-LEDGER-ENTRY/1", h.domain, b.payload, b.timestamp])); add("mutate-recommitted", "mutation", h, "fail", "recorded hash does not match"); }
{ const h = clone(A); const b = h.blocks[1]; b.payload = "Second blocK";
  b.commitment = sha(portableCanonical(["PHOTONIC-LEDGER-ENTRY/1", h.domain, b.payload, b.timestamp]));
  b.hash = sha(portableCanonical({ commitment: b.commitment, domain: h.domain, number: b.number, previousHash: b.previousHash, version: 1 }));
  add("mutate-rehashed-one", "mutation", h, "fail", "Block #3 does not link"); }
{ const h = clone(A); h.blocks[1].payload = "Rewritten"; relink(h); add("mutate-relinked-with-checkpoint", "mutation (fully relinked)", h, "fail", "Fork", text(cpA)); }
{ const h = clone(A); (h as { domain: string }).domain = "nexusos.photonic-ledger.demonstration/2"; add("domain-label", "domain substitution", h, "fail", "different ledger domain"); }
{ const h = clone(A); const d = "other.ledger/1"; (h as { domain: string }).domain = d;
  h.genesis.bytes = portableCanonical({ domain: d, number: 0, payload: "NEXUSOS_WNSP_GENESIS_CORE", previousHash: "OPTICAL_VACUUM_NULL", timestamp: 0, version: 1 });
  h.genesis.sha256 = sha(h.genesis.bytes); relink(h, d); add("domain-rehashed", "domain substitution", h, "fail", "different ledger domain"); }
{ const h = clone(A); h.blocks.forEach(b => { b.commitment = sha(portableCanonical(["PHOTONIC-LEDGER-ENTRY/1", "other.ledger/1", b.payload, b.timestamp])); });
  add("domain-commitments", "domain substitution (block commitments)", h, "fail", "does not match its commitment"); }
{ const h = clone(A); h.genesis.bytes = h.genesis.bytes.replace("GENESIS_CORE", "GENESIS_FAKE"); h.genesis.sha256 = sha(h.genesis.bytes); relink(h);
  add("genesis-substituted", "genesis substitution", h, "fail", "genesis block bytes differ"); }
{ const h = clone(A); h.genesis.sha256 = sha("other"); add("genesis-fingerprint", "genesis substitution", h, "fail", "genesis fingerprint"); }
{ const h = clone(A); h.blocks.pop(); add("truncated-claims-complete", "truncation presented as complete", h, "fail", "Truncated"); }
{ const h = clone(withCp); h.blocks.pop(); relink(h); add("truncated-head-rewritten-embedded", "truncation presented as complete", h, "fail", "ends at block #3"); }
{ const h = clone(A); h.blocks.pop(); relink(h); add("truncated-head-rewritten-supplied", "truncation presented as complete", h, "fail", "ends at block #3", text(cpA)); }
add("fork-against-checkpoint", "fork inconsistent with a supplied checkpoint", B, "fail", "Fork: block #4", text(cpA));
add("fork-against-earlier-checkpoint", "fork inconsistent with a supplied checkpoint", B, "fail", "Fork: block #2", text(cpA2));
{ const cp = clone({ ...A, checkpoint: cpA }).checkpoint!; cp.statement.number = 2; cp.statement.hash = A.blocks[1].hash;
  add("checkpoint-statement-edited", "checkpoint tampering", A, "fail", "signature does not match", text(cp)); }
{ const cp = JSON.parse(text(cpA)); cp.statement.keyId = sha("someone else"); add("checkpoint-key-swapped", "checkpoint tampering", A, "fail", "fingerprint does not match", text(cp)); }
add("non-canonical", "encoding", JSON.stringify(A, null, 2), "fail", "not canonical");
{ const h = JSON.parse(text(A)); h.blocks[0].version = 2; add("unknown-version", "versioning", h, "fail", "unsupported version"); }

const pairs = [{ id: "same-genesis-fork", first: "valid-history", second: "fork-b-alone", relation: "diverged", divergesAt: 2 },
  { id: "prefix", first: "valid-history", second: "truncated-head-rewritten-supplied", relation: "extends" }];

writeFileSync(OUT, JSON.stringify({
  format: "PHOTONIC-LEDGER-HISTORY-VECTORS/1",
  note: "Disposable test data. Checkpoint keys were created for this file only and are not trusted anywhere.",
  vectors, pairs,
}, null, 1) + "\n");
console.log(`${vectors.length} vectors, ${pairs.length} pairs → ${OUT}`);
