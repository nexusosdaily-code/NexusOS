import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FORK_REPORT_FORMAT, HISTORY_DOMAIN, HISTORY_FILE_BYTES, PINNED_GENESIS_BYTES, PINNED_GENESIS_SHA256,
  SPLIT_VIEW_REPORT_FORMAT,
  buildCheckpointForkReport, buildHistoryForkReport, buildSplitViewReport, checkHistory,
  compareAgainstAllLocalCheckpoints, compareAgainstLocalCheckpoint, compareHistories, compareObserverCheckpoints,
  crossCheckForkReport, parseForkReport, sha256Hex, verifyCheckpointFile,
  type HistoryPass, type ObserverCheckpointEntry,
} from "../artifacts/wls-verifier/src/history-check";
import {
  CHECKPOINT_BUNDLE_FORMAT, CHECKPOINT_BUNDLE_MAX_BYTES, MAX_SAVED_CHECKPOINTS,
  advanceSavedCheckpoint, createMemoryHistoryCheckpointStore, exportCheckpointBundle,
  mergeImportedCheckpoints, parseCheckpointBundle, upsertSavedCheckpoint, validateSavedCheckpoint,
} from "../artifacts/wls-verifier/src/history-checkpoint-store";
import {
  LEDGER_HISTORY_DOMAIN, exportLedgerHistory, ledgerGenesisBytes,
} from "../artifacts/nexusos/src/lib/photonic-ledger-history";

type Vector = { id: string; attack: string; history: string; checkpoint: string | null; expect: "pass" | "fail"; reason?: string };
const fixture = JSON.parse(readFileSync("tests/fixtures/photonic-ledger-history-vectors.json", "utf8")) as {
  vectors: Vector[]; pairs: { id: string; first: string; second: string; relation: string; divergesAt?: number }[];
};
const byId = new Map(fixture.vectors.map(v => [v.id, v]));
const T = 1796191568000;

describe("PHOTONIC-LEDGER-HISTORY/1 checker", () => {
  it.each(fixture.vectors.map(v => [v.id, v] as const))("vector %s", async (_id, vector) => {
    const result = await checkHistory(vector.history, vector.checkpoint);
    if (vector.expect === "pass") expect(result).toMatchObject({ ok: true });
    else {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain(vector.reason!);
    }
  });

  it("covers every required attack", () => {
    const attacks = new Set(fixture.vectors.filter(v => v.expect === "fail").map(v => v.attack));
    for (const required of ["deletion", "reordering", "mutation", "domain substitution", "genesis substitution",
      "truncation presented as complete", "fork inconsistent with a supplied checkpoint"]) expect(attacks).toContain(required);
  });

  it("reports two consistent same-genesis histories without choosing either", async () => {
    for (const pair of fixture.pairs) {
      const first = await checkHistory(byId.get(pair.first)!.history);
      const second = await checkHistory(byId.get(pair.second)!.history);
      expect(first.ok && second.ok).toBe(true);
      const relation = compareHistories(first as HistoryPass, second as HistoryPass);
      expect(relation.relation).toBe(pair.relation);
      if (pair.divergesAt !== undefined) expect(relation).toMatchObject({ divergesAt: pair.divergesAt });
      // The comparison result carries no "winner" field.
      expect(Object.keys(relation)).not.toContain("authoritative");
    }
  });

  it("pins the genesis bytes and fingerprint that the exporter writes", async () => {
    expect(await sha256Hex(PINNED_GENESIS_BYTES)).toBe(PINNED_GENESIS_SHA256);
    expect(ledgerGenesisBytes()).toBe(PINNED_GENESIS_BYTES);
    expect(LEDGER_HISTORY_DOMAIN).toBe(HISTORY_DOMAIN);
  });

  it("is kept separate from the NexusOS code that writes histories", () => {
    const source = readFileSync("artifacts/wls-verifier/src/history-check.ts", "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    const ui = readFileSync("artifacts/wls-verifier/src/HistoryCheck.tsx", "utf8");
    expect(ui).not.toMatch(/nexusos|@shared|\.\.\/\.\.\/\.\.\//);
    expect(ui).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|localStorage|indexedDB/);
  });
});

describe("Photonic Ledger history export", () => {
  const commits = [
    { payload: "Kia ora", timestamp: T }, { payload: "ā 🌊 \"quoted\" \\ tab\t", timestamp: T + 1 },
    { payload: "x".repeat(4096), timestamp: T + 2 },
  ];

  it("exports a history and checkpoint that the separate checker accepts", async () => {
    const out = await exportLedgerHistory(commits, true);
    expect(out.head).toBe(3);
    expect((await checkHistory(out.history)).ok).toBe(true);
    const passed = await checkHistory(out.history, out.checkpoint);
    expect(passed).toMatchObject({ ok: true, head: { number: 3 } });
    if (passed.ok) expect(passed.checkpoints.map(c => c.source)).toEqual(["embedded", "supplied"]);
    expect(JSON.parse(out.checkpoint!).statement.keyId).toBe(out.keyId);
  });

  it("uses a new disposable key for every export", async () => {
    const [a, b] = await Promise.all([exportLedgerHistory(commits, true), exportLedgerHistory(commits, true)]);
    expect(a.keyId).not.toBe(b.keyId);
    // A checkpoint from one export still matches the same history from another export.
    expect((await checkHistory(b.history, a.checkpoint)).ok).toBe(true);
  });

  it("exports the genesis-only ledger and omits the checkpoint when not chosen", async () => {
    const out = await exportLedgerHistory([], false);
    expect(out.checkpoint).toBeNull();
    expect(JSON.parse(out.history)).toMatchObject({ checkpoint: null, head: { number: 0, hash: PINNED_GENESIS_SHA256 }, blocks: [] });
    expect((await checkHistory(out.history)).ok).toBe(true);
  });

  it.each([
    ["escaped control characters", "\u0000"],
    ["lone surrogates", "\ud800"],
    ["three-byte CJK", "\u6f22"],
    ["four-byte emoji", "\ud83c\udf0a"],
  ])("a maximum-size ledger of %s exports and checks", async (_label, unit) => {
    const payload = unit.repeat(4096 / unit.length);
    const full = Array.from({ length: 500 }, (_, i) => ({ payload, timestamp: T + i }));
    const out = await exportLedgerHistory(full, true);
    expect(Buffer.byteLength(out.history, "utf8")).toBeLessThanOrEqual(HISTORY_FILE_BYTES);
    expect(await checkHistory(out.history, out.checkpoint)).toMatchObject({ ok: true, head: { number: 500 } });
  }, 60_000);

  it("refuses a history file larger than the supported size", async () => {
    const oversized = " ".repeat(HISTORY_FILE_BYTES + 1);
    expect(await checkHistory(oversized)).toEqual({ ok: false, reason: "This history file is larger than the supported size." });
    const multibyte = "\u6f22".repeat(Math.floor(HISTORY_FILE_BYTES / 3) + 1);
    expect(await checkHistory(multibyte)).toEqual({ ok: false, reason: "This history file is larger than the supported size." });
  });

  it("refuses commits the ledger would not have saved rather than repairing them", async () => {
    await expect(exportLedgerHistory([{ payload: " ", timestamp: T }], false)).rejects.toThrow(/cannot be exported/);
    await expect(exportLedgerHistory([{ payload: "ok", timestamp: 1.5 }], false)).rejects.toThrow(/cannot be exported/);
    await expect(exportLedgerHistory([{ payload: "x".repeat(4097), timestamp: T }], false)).rejects.toThrow(/cannot be exported/);
  });

  it("a later history from the same device extends the earlier checkpoint; a cleared and rebuilt one is a fork", async () => {
    const earlier = await exportLedgerHistory(commits.slice(0, 2), true);
    const later = await exportLedgerHistory(commits, false);
    expect((await checkHistory(later.history, earlier.checkpoint)).ok).toBe(true);
    const rebuilt = await exportLedgerHistory([commits[0], { payload: "different", timestamp: T + 1 }, commits[2]], false);
    const fork = await checkHistory(rebuilt.history, earlier.checkpoint);
    expect(fork).toEqual({ ok: false, reason: "Fork: block #2 in this history differs from the supplied checkpoint." });
    const [a, b] = await Promise.all([checkHistory(later.history), checkHistory(rebuilt.history)]);
    expect(compareHistories(a as HistoryPass, b as HistoryPass)).toEqual({ relation: "diverged", sharedThrough: 1, divergesAt: 2 });
  });
});

describe("Local saved checkpoints in wls-verify.live (Stage 4 Phase 1)", () => {
  const commits = [
    { payload: "Block one", timestamp: T },
    { payload: "Block two", timestamp: T + 1 },
    { payload: "Block three", timestamp: T + 2 },
  ];

  it("keeps history-checkpoint-store separate from NexusOS and zero-network", () => {
    const storeSrc = readFileSync("artifacts/wls-verifier/src/history-checkpoint-store.ts", "utf8");
    expect(storeSrc).not.toMatch(/nexusos|@shared|\.\.\/\.\.\/\.\.\//);
    expect(storeSrc).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon/);
  });

  it("classifies same, extends, behind, fork, and unrelated histories against a saved checkpoint", async () => {
    const h2 = await checkHistory((await exportLedgerHistory(commits.slice(0, 2), false)).history) as HistoryPass;
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;
    const h1 = await checkHistory((await exportLedgerHistory(commits.slice(0, 1), false)).history) as HistoryPass;
    const forkH3 = await checkHistory((await exportLedgerHistory([commits[0], { payload: "Altered two", timestamp: T + 1 }, commits[2]], false)).history) as HistoryPass;
    const savedAt2 = { domain: h2.domain, genesisHash: h2.genesisHash, number: h2.head.number, hash: h2.head.hash };

    expect(compareAgainstLocalCheckpoint(h2, savedAt2)).toEqual({ status: "same", blockNumber: 2 });
    expect(compareAgainstLocalCheckpoint(h3, savedAt2)).toEqual({ status: "extends", savedNumber: 2, newHeadNumber: 3 });
    expect(compareAgainstLocalCheckpoint(h1, savedAt2)).toEqual({ status: "behind", savedNumber: 2, historyHeadNumber: 1 });
    expect(compareAgainstLocalCheckpoint(forkH3, savedAt2)).toEqual({
      status: "fork",
      savedNumber: 2,
      expectedHash: h2.head.hash,
      actualHash: forkH3.blockHashes[2],
    });
    expect(compareAgainstLocalCheckpoint(h2, { ...savedAt2, domain: "other.domain/1" })).toEqual({ status: "unrelated" });
    expect(compareAgainstLocalCheckpoint(h2, { ...savedAt2, genesisHash: "0".repeat(64) })).toEqual({ status: "unrelated" });
  });

  it("verifies valid standalone .wlscheckpoint files and rejects tampered ones", async () => {
    const exp = await exportLedgerHistory(commits.slice(0, 2), true);
    const ok = await verifyCheckpointFile(exp.checkpoint!);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.checkpoint.statement.number).toBe(2);

    const parsed = JSON.parse(exp.checkpoint!);
    const flippedSig = (parsed.signature[0] === "0" ? "1" : "0") + parsed.signature.slice(1);
    const badSig = await verifyCheckpointFile(JSON.stringify({ ...parsed, signature: flippedSig }));
    expect(badSig.ok).toBe(false);

    const badDomain = await verifyCheckpointFile(JSON.stringify({
      ...parsed,
      statement: { ...parsed.statement, domain: "wrong.domain/1" },
    }));
    expect(badDomain.ok).toBe(false);
  });

  it("saves, deduplicates, advances, refuses downgrades, enforces cap, and removes checkpoints", async () => {
    const h1 = await checkHistory((await exportLedgerHistory(commits.slice(0, 1), false)).history) as HistoryPass;
    const h2 = await checkHistory((await exportLedgerHistory(commits.slice(0, 2), false)).history) as HistoryPass;
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;

    const store = createMemoryHistoryCheckpointStore();
    const afterSave = await store.save({
      label: "Phone copy",
      domain: h2.domain,
      genesisHash: h2.genesisHash,
      number: h2.head.number,
      hash: h2.head.hash,
      source: "history",
    });
    expect(afterSave).toHaveLength(1);
    expect(afterSave[0].label).toBe("Phone copy");

    // Deduplicates identical (domain, genesisHash, number, hash)
    const afterDup = await store.save({
      label: "Phone copy renamed",
      domain: h2.domain,
      genesisHash: h2.genesisHash,
      number: h2.head.number,
      hash: h2.head.hash,
      source: "history",
    });
    expect(afterDup).toHaveLength(1);
    expect(afterDup[0].label).toBe("Phone copy renamed");

    // Refuses downgrade or same-height advance
    await expect(store.advance(afterDup[0].id, { number: 1, hash: h1.head.hash })).rejects.toThrow(/backward/i);
    await expect(store.advance(afterDup[0].id, { number: 2, hash: h2.head.hash })).rejects.toThrow(/backward/i);

    // Advances cleanly to block #3 while preserving custom label
    const afterAdvance = await store.advance(afterDup[0].id, { number: 3, hash: h3.head.hash });
    expect(afterAdvance).toHaveLength(1);
    expect(afterAdvance[0].number).toBe(3);
    expect(afterAdvance[0].hash).toBe(h3.head.hash);
    expect(afterAdvance[0].label).toBe("Phone copy renamed");

    // Remove and clearAll
    const afterRemove = await store.remove(afterAdvance[0].id);
    expect(afterRemove).toHaveLength(0);
    await store.save({
      domain: h1.domain,
      genesisHash: h1.genesisHash,
      number: h1.head.number,
      hash: h1.head.hash,
      source: "history",
    });
    await store.clearAll();
    expect(await store.list()).toHaveLength(0);
  });

  it("enforces MAX_SAVED_CHECKPOINTS cap and rejects corrupted records", () => {
    let list: ReturnType<typeof upsertSavedCheckpoint> = [];
    for (let i = 0; i < MAX_SAVED_CHECKPOINTS; i++) {
      const hex = i.toString(16).padStart(64, "0");
      list = upsertSavedCheckpoint(list, {
        domain: HISTORY_DOMAIN,
        genesisHash: PINNED_GENESIS_SHA256,
        number: i,
        hash: hex,
        source: "history",
      });
    }
    expect(list).toHaveLength(MAX_SAVED_CHECKPOINTS);
    expect(() => upsertSavedCheckpoint(list, {
      domain: HISTORY_DOMAIN,
      genesisHash: PINNED_GENESIS_SHA256,
      number: 99,
      hash: "f".repeat(64),
      source: "history",
    })).toThrow(/at most 20/);

    expect(() => validateSavedCheckpoint(null)).toThrow(/corrupted/);
    expect(() => validateSavedCheckpoint({
      id: "x", domain: "wrong", genesisHash: PINNED_GENESIS_SHA256, number: 1,
      hash: "a".repeat(64), savedAt: new Date().toISOString(), source: "history",
    })).toThrow(/Photonic Ledger/);
    expect(() => advanceSavedCheckpoint(list, "nonexistent", { number: 100, hash: "a".repeat(64) })).toThrow(/not found/);
  });

  it("checks a history against all saved checkpoints at once and surfaces any fork immediately", async () => {
    const h1 = await checkHistory((await exportLedgerHistory(commits.slice(0, 1), false)).history) as HistoryPass;
    const h2 = await checkHistory((await exportLedgerHistory(commits.slice(0, 2), false)).history) as HistoryPass;
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;
    const forkCommits = [commits[0], { ...commits[1], payload: "forked block 2" }, commits[2]];
    const hFork = await checkHistory((await exportLedgerHistory(forkCommits, false)).history) as HistoryPass;

    const empty = compareAgainstAllLocalCheckpoints(h3, []);
    expect(empty.overall).toBe("none");

    const savedAllAgree = [
      { id: "c1", label: "Block 1", domain: h1.domain, genesisHash: h1.genesisHash, number: 1, hash: h1.head.hash },
      { id: "c3", label: "Block 3", domain: h3.domain, genesisHash: h3.genesisHash, number: 3, hash: h3.head.hash },
    ];
    const agreeSummary = compareAgainstAllLocalCheckpoints(h3, savedAllAgree);
    expect(agreeSummary.overall).toBe("extends");
    expect(agreeSummary.forks).toHaveLength(0);
    expect(agreeSummary.same).toHaveLength(1);
    expect(agreeSummary.extends).toHaveLength(1);

    // Behind when no fork exists at block #1, but block #3 is higher than h2
    const behindSummary = compareAgainstAllLocalCheckpoints(h2, savedAllAgree);
    expect(behindSummary.overall).toBe("behind");
    expect(behindSummary.behind).toHaveLength(1);
    expect(behindSummary.forks).toHaveLength(0);

    // Fork at block #2 is caught immediately even though block #1 still agrees!
    const savedWithBlock2 = [
      { id: "c1", label: "Block 1", domain: h1.domain, genesisHash: h1.genesisHash, number: 1, hash: h1.head.hash },
      { id: "c2", label: "Block 2", domain: h2.domain, genesisHash: h2.genesisHash, number: 2, hash: h2.head.hash },
    ];
    const forkSummary = compareAgainstAllLocalCheckpoints(hFork, savedWithBlock2);
    expect(forkSummary.overall).toBe("fork");
    expect(forkSummary.forks).toHaveLength(1);
    expect(forkSummary.forks[0].saved.id).toBe("c2");
    expect(forkSummary.extends).toHaveLength(1);
  });

  it("exports, validates, and merges offline checkpoint backup bundles safely", async () => {
    const h1 = await checkHistory((await exportLedgerHistory(commits.slice(0, 1), false)).history) as HistoryPass;
    const h2 = await checkHistory((await exportLedgerHistory(commits.slice(0, 2), false)).history) as HistoryPass;
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;

    const deviceA = createMemoryHistoryCheckpointStore();
    await deviceA.save({
      label: "Laptop block 1",
      domain: h1.domain, genesisHash: h1.genesisHash, number: 1, hash: h1.head.hash, source: "history",
    });
    await deviceA.save({
      label: "Laptop block 2",
      domain: h2.domain, genesisHash: h2.genesisHash, number: 2, hash: h2.head.hash, source: "history",
    });
    const bundleJson = exportCheckpointBundle(await deviceA.list(), "2026-12-04T00:00:00.000Z");
    const parsedBundle = JSON.parse(bundleJson);
    expect(parsedBundle.format).toBe(CHECKPOINT_BUNDLE_FORMAT);
    expect(parsedBundle.checkpoints).toHaveLength(2);

    // Device B already has block #2 with its own label, plus block #3
    const deviceB = createMemoryHistoryCheckpointStore();
    await deviceB.save({
      label: "Phone block 2",
      domain: h2.domain, genesisHash: h2.genesisHash, number: 2, hash: h2.head.hash, source: "history",
    });
    await deviceB.save({
      label: "Phone block 3",
      domain: h3.domain, genesisHash: h3.genesisHash, number: 3, hash: h3.head.hash, source: "history",
    });

    const imported = await deviceB.importBundle(bundleJson);
    expect(imported.added).toBe(1);
    expect(imported.skippedDuplicates).toBe(1);
    expect(imported.items).toHaveLength(3);
    // Preserves Phone's existing label for duplicate block #2
    expect(imported.items.find(c => c.number === 2)?.label).toBe("Phone block 2");
    expect(imported.items.find(c => c.number === 1)?.label).toBe("Laptop block 1");

    // Fails closed on bad format, wrong domain, wrong genesis, empty, oversized, or cap overflow
    expect(() => parseCheckpointBundle("")).toThrow(/empty/i);
    expect(() => parseCheckpointBundle("x".repeat(CHECKPOINT_BUNDLE_MAX_BYTES + 1))).toThrow(/64 KiB/);
    expect(() => parseCheckpointBundle("not json")).toThrow(/valid JSON/);
    expect(() => parseCheckpointBundle(JSON.stringify({ ...parsedBundle, format: "wrong/1" }))).toThrow(/format/i);
    expect(() => parseCheckpointBundle(JSON.stringify({ ...parsedBundle, domain: "wrong/1" }))).toThrow(/domain/i);
    expect(() => parseCheckpointBundle(JSON.stringify({ ...parsedBundle, genesisHash: "0".repeat(64) }))).toThrow(/genesis/i);
    expect(() => parseCheckpointBundle(JSON.stringify({ ...parsedBundle, checkpoints: [] }))).toThrow(/no checkpoints/i);

    // Cap overflow refuses without silently dropping entries
    let fullList: ReturnType<typeof upsertSavedCheckpoint> = [];
    for (let i = 0; i < MAX_SAVED_CHECKPOINTS; i++) {
      fullList = upsertSavedCheckpoint(fullList, {
        domain: HISTORY_DOMAIN, genesisHash: PINNED_GENESIS_SHA256,
        number: i, hash: i.toString(16).padStart(64, "0"), source: "history",
      });
    }
    const extra = parseCheckpointBundle(bundleJson);
    expect(() => mergeImportedCheckpoints(fullList, extra)).toThrow(/20-checkpoint limit/);
  });

  it("builds offline fork reports for two-history forks and saved-checkpoint forks without leaking payloads", async () => {
    const h2 = await checkHistory((await exportLedgerHistory(commits.slice(0, 2), false)).history) as HistoryPass;
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;
    const forkCommits = [commits[0], { ...commits[1], payload: "SECRET_FORK_PAYLOAD_TEXT" }, commits[2]];
    const hFork = await checkHistory((await exportLedgerHistory(forkCommits, false)).history) as HistoryPass;

    // Verify blockMeta is populated on HistoryPass (genesis + each block)
    expect(h3.blockMeta).toHaveLength(4);
    expect(h3.blockMeta[0].number).toBe(0);
    expect(h3.blockMeta[0].hash).toBe(PINNED_GENESIS_SHA256);
    expect(h3.blockMeta[2].previousHash).toBe(h3.blockMeta[1].hash);
    expect(h3.blockMeta[2].hash).toBe(h3.blockHashes[2]);

    // Two-history fork report
    const twoHistoryJson = buildHistoryForkReport(h3, hFork, "2026-12-04T00:00:00.000Z");
    expect(twoHistoryJson).not.toContain("SECRET_FORK_PAYLOAD_TEXT");
    const parsedTwo = JSON.parse(twoHistoryJson);
    expect(parsedTwo.format).toBe(FORK_REPORT_FORMAT);
    expect(parsedTwo.kind).toBe("two-histories");
    expect(parsedTwo.sharedThrough).toBe(1);
    expect(parsedTwo.sharedHash).toBe(h3.blockHashes[1]);
    expect(parsedTwo.divergesAt).toBe(2);
    expect(parsedTwo.first.divergingBlock.hash).toBe(h3.blockHashes[2]);
    expect(parsedTwo.second.divergingBlock.hash).toBe(hFork.blockHashes[2]);
    expect(parsedTwo.first.divergingBlock.hash).not.toBe(parsedTwo.second.divergingBlock.hash);
    expect(parsedTwo.notProven.length).toBeGreaterThan(0);

    // Refuses non-forked pairs
    expect(() => buildHistoryForkReport(h2, h3)).toThrow(/diverge/i);
    expect(() => buildHistoryForkReport(h3, h3)).toThrow(/diverge/i);

    // Saved-checkpoint fork report
    const savedBlock2 = {
      label: "Phone saved #2",
      domain: h2.domain,
      genesisHash: h2.genesisHash,
      number: 2,
      hash: h2.head.hash,
      savedAt: "2026-12-04T00:00:00.000Z",
    };
    const cpForkJson = buildCheckpointForkReport(hFork, savedBlock2, "2026-12-04T00:05:00.000Z");
    expect(cpForkJson).not.toContain("SECRET_FORK_PAYLOAD_TEXT");
    const parsedCp = JSON.parse(cpForkJson);
    expect(parsedCp.format).toBe(FORK_REPORT_FORMAT);
    expect(parsedCp.kind).toBe("saved-checkpoint");
    expect(parsedCp.divergesAt).toBe(2);
    expect(parsedCp.savedCheckpoint.label).toBe("Phone saved #2");
    expect(parsedCp.savedCheckpoint.hash).toBe(h2.head.hash);
    expect(parsedCp.history.divergingBlock.hash).toBe(hFork.blockHashes[2]);

    // Refuses non-forked saved checkpoints
    expect(() => buildCheckpointForkReport(h3, savedBlock2)).toThrow(/forks/i);
    expect(() => buildCheckpointForkReport(h2, savedBlock2)).toThrow(/forks/i);
  });

  it("parses and cross-checks offline fork reports (Stage 4 Phase 4) including 3-way splits and tampering rejection", async () => {
    const h1 = await checkHistory((await exportLedgerHistory(commits.slice(0, 1), false)).history) as HistoryPass;
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;
    const forkB = await checkHistory((await exportLedgerHistory([commits[0], { ...commits[1], payload: "BRANCH_B" }, commits[2]], false)).history) as HistoryPass;
    const forkC = await checkHistory((await exportLedgerHistory([commits[0], { ...commits[1], payload: "BRANCH_C" }, commits[2]], false)).history) as HistoryPass;

    // Two-history fork report round-trip + cross-check
    const twoJson = buildHistoryForkReport(h3, forkB, "2026-12-04T00:00:00.000Z");
    const parsedTwo = parseForkReport(twoJson);
    expect(parsedTwo.ok).toBe(true);
    if (!parsedTwo.ok || parsedTwo.report.kind !== "two-histories") throw new Error("expected two-histories report");
    expect(parsedTwo.report.divergesAt).toBe(2);
    expect(crossCheckForkReport(parsedTwo.report, h3)).toEqual({ status: "matches-first", divergesAt: 2, hash: h3.blockHashes[2] });
    expect(crossCheckForkReport(parsedTwo.report, forkB)).toEqual({ status: "matches-second", divergesAt: 2, hash: forkB.blockHashes[2] });
    expect(crossCheckForkReport(parsedTwo.report, forkC)).toEqual({
      status: "third-branch",
      divergesAt: 2,
      actualHash: forkC.blockHashes[2],
      reportedHashes: [h3.blockHashes[2], forkB.blockHashes[2]],
    });
    expect(crossCheckForkReport(parsedTwo.report, h1)).toEqual({ status: "behind", divergesAt: 2, historyHeadNumber: 1 });

    // Saved-checkpoint fork report round-trip + cross-check
    const cpJson = buildCheckpointForkReport(forkB, {
      label: "Alice #2", domain: h3.domain, genesisHash: h3.genesisHash,
      number: 2, hash: h3.blockHashes[2], savedAt: "2026-12-04T00:00:00.000Z",
    }, "2026-12-04T00:05:00.000Z");
    const parsedCp = parseForkReport(cpJson);
    expect(parsedCp.ok).toBe(true);
    if (!parsedCp.ok || parsedCp.report.kind !== "saved-checkpoint") throw new Error("expected saved-checkpoint report");
    expect(crossCheckForkReport(parsedCp.report, h3)).toEqual({ status: "matches-saved-checkpoint", divergesAt: 2, hash: h3.blockHashes[2] });
    expect(crossCheckForkReport(parsedCp.report, forkB)).toEqual({ status: "matches-reported-history", divergesAt: 2, hash: forkB.blockHashes[2] });
    expect(crossCheckForkReport(parsedCp.report, forkC).status).toBe("third-branch");

    // Rejects non-forked tampered reports (identical hashes on both sides)
    const fakeIdentical = JSON.parse(twoJson);
    fakeIdentical.second.divergingBlock = { ...fakeIdentical.first.divergingBlock };
    const fakeRes = parseForkReport(JSON.stringify(fakeIdentical));
    expect(fakeRes.ok).toBe(false);
    if (!fakeRes.ok) expect(fakeRes.reason).toMatch(/not a fork/i);

    // Rejects reports leaking raw block payloads
    const leaky = JSON.parse(twoJson);
    leaky.first.divergingBlock.payload = "LEAKED";
    const leakyRes = parseForkReport(JSON.stringify(leaky));
    expect(leakyRes.ok).toBe(false);
    if (!leakyRes.ok) expect(leakyRes.reason).toMatch(/payload/i);

    // Rejects wrong format, wrong domain, wrong genesis
    expect(parseForkReport(JSON.stringify({ ...JSON.parse(twoJson), format: "BAD/1" })).ok).toBe(false);
    expect(parseForkReport(JSON.stringify({ ...JSON.parse(twoJson), domain: "other/1" })).ok).toBe(false);
    expect(parseForkReport(JSON.stringify({ ...JSON.parse(twoJson), genesisHash: "0".repeat(64) })).ok).toBe(false);
  });

  it("compares multi-observer checkpoints for split-view equivocation (Stage 4 Phase 6)", async () => {
    const h3 = await checkHistory((await exportLedgerHistory(commits, false)).history) as HistoryPass;
    const forkB = await checkHistory((await exportLedgerHistory([commits[0], { ...commits[1], payload: "SPLIT_VIEW_ALT" }, commits[2]], false)).history) as HistoryPass;

    const aliceEntry: ObserverCheckpointEntry = {
      observer: "Alice", label: "Alice #2", domain: HISTORY_DOMAIN, genesisHash: PINNED_GENESIS_SHA256,
      number: 2, hash: h3.blockHashes[2], keyId: null, issuedAt: null, source: "backup-bundle",
    };
    const bobAgree: ObserverCheckpointEntry = {
      observer: "Bob", label: "Bob #2", domain: HISTORY_DOMAIN, genesisHash: PINNED_GENESIS_SHA256,
      number: 2, hash: h3.blockHashes[2], keyId: null, issuedAt: null, source: "checkpoint-file",
    };
    const carolSplit: ObserverCheckpointEntry = {
      observer: "Carol", label: "Carol #2", domain: HISTORY_DOMAIN, genesisHash: PINNED_GENESIS_SHA256,
      number: 2, hash: forkB.blockHashes[2], keyId: null, issuedAt: null, source: "backup-bundle",
    };

    // Single observer is insufficient
    const single = compareObserverCheckpoints([aliceEntry]);
    expect(single.overall).toBe("insufficient");
    expect(single.observerCount).toBe(1);

    // Consistent across two observers at block #2
    const ok = compareObserverCheckpoints([aliceEntry, bobAgree]);
    expect(ok.overall).toBe("consistent");
    expect(ok.observerCount).toBe(2);
    expect(ok.conflicts).toHaveLength(0);
    expect(ok.agreements).toHaveLength(1);
    expect(ok.agreements[0].blockNumber).toBe(2);
    expect(ok.agreements[0].observers).toEqual(["Alice", "Bob"]);
    expect(() => buildSplitViewReport(ok)).toThrow(/disagree/i);

    // Split-view detected when Carol saw a different hash at block #2
    const split = compareObserverCheckpoints([aliceEntry, bobAgree, carolSplit]);
    expect(split.overall).toBe("split-view");
    expect(split.observerCount).toBe(3);
    expect(split.conflicts).toHaveLength(1);
    expect(split.conflicts[0].blockNumber).toBe(2);
    expect(split.conflicts[0].branches).toHaveLength(2);

    const reportJson = buildSplitViewReport(split, "2026-12-04T01:00:00.000Z");
    expect(reportJson).not.toContain("SPLIT_VIEW_ALT");
    const parsedReport = JSON.parse(reportJson);
    expect(parsedReport.format).toBe(SPLIT_VIEW_REPORT_FORMAT);
    expect(parsedReport.observerCount).toBe(3);
    expect(parsedReport.conflicts).toHaveLength(1);
    expect(parsedReport.notProven.length).toBeGreaterThan(0);

    // Tracks unrelated domain/genesis entries without silently trusting them
    const withUnrelated = compareObserverCheckpoints([
      aliceEntry,
      bobAgree,
      { ...carolSplit, domain: "other.domain/1" },
    ]);
    expect(withUnrelated.overall).toBe("consistent");
    expect(withUnrelated.unrelatedCount).toBe(1);
  });

  it("keeps ForkReportInspector, MirrorSelfVerify, and SplitViewCheck isolated from NexusOS and network", () => {
    for (const file of [
      "artifacts/wls-verifier/src/ForkReportInspector.tsx",
      "artifacts/wls-verifier/src/MirrorSelfVerify.tsx",
      "artifacts/wls-verifier/src/SplitViewCheck.tsx",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src).not.toMatch(/artifacts\/nexusos|\bshared\//);
      expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|localStorage|indexedDB/);
    }
    const mirrorSrc = readFileSync("artifacts/wls-verifier/src/MirrorSelfVerify.tsx", "utf8");
    expect(mirrorSrc).toContain("PINNED_GENESIS_SHA256");
    expect(mirrorSrc).toMatch(/same-account mirror/i);
  });
});
