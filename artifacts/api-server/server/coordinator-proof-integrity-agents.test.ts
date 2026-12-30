import { describe, expect, it, vi } from "vitest";
import { CHECK_FAILURE_REASONS, PERSON_PROMPTS, plainCheckReason } from "@shared/coordinator-proof-integrity";
import { CoordinatorRefusal, type CoordinatorJob } from "./coordinator-jobs";
import {
  STAGE0_CHECKS, ProofProgramHandoff, checkStage0Inventory, integrityJobFor, integrityJobHandler,
  proofJobFor, proofJobHandler, runInventoryCheck, stage0JobFor, type InventoryRunner,
} from "./coordinator-proof-integrity-agents";

const job = (over: Partial<CoordinatorJob>) => ({ refs: {}, resumedAt: null, ...over }) as CoordinatorJob;
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("Stage 0 drift is prompt-only", () => {
  it("only ever runs check modes, never --capture or the writing census mode", () => {
    for (const c of STAGE0_CHECKS) expect(c.args.every(a => a === "--check")).toBe(true);
    expect(STAGE0_CHECKS.find(c => c.script.endsWith("wls-inventory.mjs"))?.args).toEqual(["--check"]);
  });

  it("refuses to run any other argument", async () => {
    expect(await runInventoryCheck("scripts/wls-inventory.mjs", ["--capture"], "/nonexistent")).toEqual({ ok: false, drift: false });
  });

  it("raises an approval prompt on drift and finishes when there is none", async () => {
    const drifted: InventoryRunner = async script => script.includes("stage0") ? { ok: false, drift: true } : { ok: true };
    const handler = integrityJobHandler({
      ledger: vi.fn(), receipts: vi.fn(), stage0: () => checkStage0Inventory("/root", drifted),
    });
    expect(await handler(job({ kind: "integrity_stage0_inventory" }))).toEqual({ kind: "awaiting_person", prompt: "stage0_refresh_approval_needed" });
    const clean = integrityJobHandler({ ledger: vi.fn(), receipts: vi.fn(),
      stage0: () => checkStage0Inventory("/root", async () => ({ ok: true })) });
    expect(await clean(job({ kind: "integrity_stage0_inventory" }))).toMatchObject({ kind: "finished", outcome: { passed: true } });
  });

  it("reports an unavailable check rather than drift", async () => {
    await expect(checkStage0Inventory(null)).rejects.toMatchObject({ code: "inventory_check_unavailable" });
    await expect(checkStage0Inventory("/root", async () => ({ ok: false, drift: false })))
      .rejects.toBeInstanceOf(CoordinatorRefusal);
  });
});

describe("proof agent handler", () => {
  it("keeps the program in memory only until a verdict and never passes it to the job record", async () => {
    const handoff = new ProofProgramHandoff();
    handoff.put(ID, "program");
    const check = vi.fn().mockRejectedValueOnce(Object.assign(new Error("db"), { code: "57P01" }))
      .mockResolvedValueOnce({ ok: true, cycles: 3, blockLinkChecked: false });
    const handler = proofJobHandler({ handoff, proofNotBefore: () => "2026-01-01T00:00:00Z", proofs: async () => ({ agentProofCheck: check }) });
    const j = job({ kind: "proof_build_precheck", refs: { buildRef: ID } });
    await expect(handler(j)).rejects.toThrow("db"); // retryable: program still held
    expect(handoff.size).toBe(1);
    expect(await handler(j)).toEqual({ kind: "awaiting_person", prompt: "download_checked_proof" });
    expect(handoff.size).toBe(0);
    expect(check).toHaveBeenLastCalledWith(ID, "build", "program", "2026-01-01T00:00:00Z");
    expect(JSON.stringify(proofJobFor("build", ID))).not.toContain("program\"");
  });

  it("turns a failed check into a non-retried refusal with a plain reason", async () => {
    const handler = proofJobHandler({ handoff: new ProofProgramHandoff(), proofNotBefore: () => undefined,
      proofs: async () => ({ agentProofCheck: async () => ({ ok: false, code: "replay_mismatch" }) }) });
    const err = await handler(job({ kind: "proof_build_precheck", refs: { buildRef: ID } })).catch(e => e);
    expect(err).toBeInstanceOf(CoordinatorRefusal);
    expect(plainCheckReason(err.code)).toMatch(/did not reproduce/);
  });

  it("expires held programs", () => {
    let now = 0;
    const handoff = new ProofProgramHandoff(() => now);
    handoff.put(ID, "p");
    now = 31 * 60_000;
    expect(handoff.peek(ID)).toBeNull();
  });
});

describe("job keys merge duplicate events", () => {
  it("uses stable keys per receipt, chain head and source fingerprint", () => {
    expect(proofJobFor("build", ID.toUpperCase()).jobKey).toBe(proofJobFor("build", ID).jobKey);
    expect(integrityJobFor("ledger", 7).jobKey).toBe("integrity:ledger:7");
    expect(stage0JobFor("abc").jobKey).toBe("integrity:stage0:abc");
  });

  it("has a plain reason for every fixed code and prompt", () => {
    for (const code of Object.keys(CHECK_FAILURE_REASONS)) expect(code).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
    for (const code of Object.keys(PERSON_PROMPTS)) expect(code).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
  });
});
