import { describe, expect, it } from "vitest";
import { assertExactIO, assertExactMatrix, exactEngines } from "./test-browser-wls-fin-exact";
import { runExactConformance, checkedComparison, exactProgram, exactExpected, requireResultSlotRejection,
  requireInstructionRejection, requireDocumentRejection } from "./wls-fin-exact-browser-fixtures";
import { vectors, invalidUnits, operandPositionBases, resultSlotPrograms } from "./wls-fin-exact-fixtures";
import { compareExactFinancialJson } from "../shared/transaction-integration";

describe("exact financial browser evidence", () => {
  it("uses handwritten answers and linked two-stage and split-redemption checks", () => {
    const report = runExactConformance();
    expect(report.cases).toHaveLength(vectors.length);
    expect(report.split).toEqual(["3", "3", "4"]);
    expect([report.firstStage, report.secondStage, report.collapsed]).toEqual(["1", "1", "0"]);
    expect(report.maximum.instructionsUsed).toBe(12);
    expect(report.maximum.results).toEqual(Array(12).fill("9223372036854775807"));
    expect(report.rejections.length).toBe(91 + 15 + 45 + 8 + 27 * invalidUnits.length + 15 * invalidUnits.length);
    expect(report.rejections.filter(rejection => rejection.name.startsWith("schema ")).length).toBe(27 * invalidUnits.length);
  });
  it("isolates every distinct numeric operand position of every operation", () => {
    // Independent handwritten field inventory, not derived from the schema.
    const numeric: Record<string, string[]> = {
      add: ["a", "b"], subtract: ["a", "b"], multiply: ["a", "b"], exact_divide: ["a", "b"],
      floor_ratio: ["a", "b", "denominator"], half_up_ratio: ["a", "b", "denominator"],
      cumulative_floor: ["before", "increment", "numerator", "denominator"], founding_convert: ["amount"],
      balance: ["balance", "delta", "minimum", "maximum"], issuance: ["amount", "minimum", "maximum"],
    };
    const covered = new Set(operandPositionBases.map(([base]) => base.op));
    expect([...covered].sort()).toEqual(Object.keys(numeric).sort());
    for (const [base, answer, positions] of operandPositionBases) {
      expect(positions).toEqual(numeric[base.op]);
      expect(Object.keys(base).filter(key => key !== "op" && key !== "direction")).toEqual(positions);
      expect(checkedComparison(exactProgram([base]), exactExpected([answer])).results).toEqual([answer]);
    }
    expect(new Set(operandPositionBases.filter(([base]) => base.op === "founding_convert").map(([base]) => base.direction)))
      .toEqual(new Set(["nxt_to_internal_sats", "internal_sats_to_nxt"]));
  });
  it("rejects each malformed expected answer at exactly its own result slot", () => {
    expect(resultSlotPrograms.map(([, instructions, answers]) => [instructions.length, answers.length]))
      .toEqual([[3, 3], [12, 12]]);
    for (const [, instructions, answers] of resultSlotPrograms)
      expect(checkedComparison(exactProgram(instructions), exactExpected(answers)).results).toEqual(answers);
    const names = runExactConformance().rejections.map(rejection => rejection.name)
      .filter(name => name.startsWith("result-slot "));
    expect(names).toHaveLength(15 * invalidUnits.length);
    for (const [label, , answers] of resultSlotPrograms)
      answers.forEach((_, slot) => invalidUnits.forEach((__, index) =>
        expect(names).toContain(`result-slot ${label}[${slot}] ${index}`)));
    // The slot checker itself must refuse wrong-slot paths, mixed paths,
    // mismatches and missing issues, so a results[0]-only validator fails.
    const zod = (paths: unknown[][]) => Object.assign(new Error("synthetic"), {
      name: "ZodError", issues: paths.map(path => ({ path })),
    });
    expect(() => requireResultSlotRejection(zod([["results", 4]]), 4, "control")).not.toThrow();
    expect(() => requireResultSlotRejection(zod([["results", 0]]), 4, "control")).toThrow(/not isolated/);
    expect(() => requireResultSlotRejection(zod([["results", 4], ["results", 0]]), 4, "control")).toThrow(/not isolated/);
    expect(() => requireResultSlotRejection(zod([["results"]]), 4, "control")).toThrow(/not isolated/);
    expect(() => requireResultSlotRejection(zod([]), 4, "control")).toThrow(/not isolated/);
    expect(() => requireResultSlotRejection(new Error("Exact financial shadow arithmetic mismatch"), 4, "control"))
      .toThrow(/not a schema rejection/);
    expect(() => requireResultSlotRejection(undefined, 4, "control")).toThrow(/accepted invalid/);
  });
  it("rejects a stray key on every instruction index and document defects in long programs", () => {
    const names = runExactConformance().rejections.map(rejection => rejection.name);
    const keyNames = names.filter(name => name.startsWith("instruction-key "));
    expect(keyNames).toHaveLength(15);
    for (const [label, instructions] of resultSlotPrograms)
      instructions.forEach((_, index) => expect(keyNames).toContain(`instruction-key ${label}[${index}]`));
    const shapeNames = names.filter(name => name.startsWith("instruction-shape "));
    expect(shapeNames).toHaveLength(45);
    for (const [label, instructions] of resultSlotPrograms)
      instructions.forEach((_, index) => {
        for (const kind of ["missing-operand", "unknown-op", "invalid-direction"])
          expect(shapeNames).toContain(`instruction-shape ${label}[${index}] ${kind}`);
      });
    const documentNames = names.filter(name => name.startsWith("long-program "));
    expect(documentNames).toHaveLength(8);
    for (const [label] of resultSlotPrograms)
      for (const kind of ["input profile", "input extra field", "expected profile", "expected extra field"])
        expect(documentNames).toContain(`long-program ${label} ${kind}`);
    // Direct checks against the real implementation: instruction 7 of 12.
    const [, twelve, answers] = resultSlotPrograms[1];
    for (const malformed of [
      { ...twelve[7], unexpected: "1" },
      { op: "founding_convert", direction: "nxt_to_internal_sats" },
      { ...twelve[7], op: "unknown_op" },
      { ...twelve[7], direction: "btc_to_internal_sats" },
    ]) {
      const mutated: unknown[] = [...twelve];
      mutated[7] = malformed;
      let real: unknown;
      try { compareExactFinancialJson(exactProgram(mutated), exactExpected(answers)); } catch (error) { real = error; }
      expect(() => requireInstructionRejection(real, 7, "real")).not.toThrow();
      expect(() => requireInstructionRejection(real, 0, "real")).toThrow(/not isolated/);
    }
    // The checkers must refuse wrong-index, root, mixed and missing paths.
    const zod = (issues: Record<string, unknown>[]) => Object.assign(new Error("synthetic"), { name: "ZodError", issues });
    expect(() => requireInstructionRejection(zod([{ path: ["instructions", 7] }]), 7, "control")).not.toThrow();
    expect(() => requireInstructionRejection(zod([{ path: ["instructions", 7, "a"] }]), 7, "control")).not.toThrow();
    for (const paths of [[["instructions", 0]], [["instructions", 7], ["instructions", 0]], [["instructions"]], [[]], []])
      expect(() => requireInstructionRejection(zod(paths.map(path => ({ path }))), 7, "control")).toThrow();
    expect(() => requireInstructionRejection(new Error("Exact financial shadow arithmetic mismatch"), 7, "control"))
      .toThrow(/not a schema rejection/);
    expect(() => requireInstructionRejection(undefined, 7, "control")).toThrow(/accepted invalid/);
    const stray = { path: [], code: "unrecognized_keys", keys: ["execute"] };
    expect(() => requireDocumentRejection(zod([stray]), [], "control", "execute")).not.toThrow();
    expect(() => requireDocumentRejection(zod([{ ...stray, keys: ["other"] }]), [], "control", "execute")).toThrow(/stray key/);
    expect(() => requireDocumentRejection(zod([{ ...stray, code: "invalid_type" }]), [], "control", "execute")).toThrow(/stray key/);
    expect(() => requireDocumentRejection(zod([{ path: ["profile"] }]), ["profile"], "control")).not.toThrow();
    expect(() => requireDocumentRejection(zod([{ path: ["profile"] }, { path: ["instructions", 0] }]), ["profile"], "control"))
      .toThrow(/not isolated/);
    expect(() => requireDocumentRejection(zod([]), ["profile"], "control")).toThrow(/without issues/);
  });
  it("does not count an arithmetic mismatch or policy error as a schema rejection", () => {
    // Valid-but-wrong operands fail later than the schema; the position check must notice.
    let mismatch: unknown;
    try { compareExactFinancialJson(exactProgram([{ op: "add", a: "3", b: "3" }]), exactExpected(["5"])); }
    catch (error) { mismatch = error; }
    expect(mismatch).toBeInstanceOf(Error);
    expect((mismatch as Error).name).not.toBe("ZodError");
    let policy: unknown;
    try { compareExactFinancialJson(exactProgram([{ op: "issuance", amount: "0", minimum: "1", maximum: "100" }]), exactExpected(["0"])); }
    catch (error) { policy = error; }
    expect((policy as Error).name).not.toBe("ZodError");
    let schema: unknown;
    try { compareExactFinancialJson(exactProgram([{ op: "issuance", amount: "50", minimum: "1", maximum: "0100" }]), exactExpected(["50"])); }
    catch (error) { schema = error; }
    expect((schema as Error).name).toBe("ZodError");
    expect((schema as { issues: { path: unknown[] }[] }).issues.map(issue => issue.path))
      .toSatisfy((paths: unknown[][]) => paths.every(path => JSON.stringify(path) === '["instructions",0,"maximum"]'));
  });
  it("does not accept a wrong handwritten answer", () => {
    expect(() => checkedComparison(exactProgram([vectors[0][1]]), exactExpected(["9007199254740992"]))).toThrow(/mismatch/);
  });
  it("requires quiet I/O as well as matching arithmetic", () => {
    const quiet = { violations: [], forbidden: [], arrivals: [], errors: [] };
    expect(() => assertExactIO(quiet)).not.toThrow();
    for (const key of Object.keys(quiet)) {
      expect(() => assertExactIO({ ...quiet, [key]: ["synthetic control"] })).toThrow(`Nonempty ${key}`);
    }
  });
  it("cannot silently skip, duplicate or reorder requested engines", () => {
    const completed = exactEngines.map(engine => ({ engine, version: "synthetic-version", verdict: "PASS" }));
    expect(() => assertExactMatrix([...exactEngines], completed)).not.toThrow();
    for (const bad of [completed.slice(1), [...completed].reverse(), [completed[0], completed[0], completed[2]]])
      expect(() => assertExactMatrix([...exactEngines], bad)).toThrow();
    expect(() => assertExactMatrix(["chromium"], [completed[0]])).toThrow();
    expect(() => assertExactMatrix([...exactEngines], completed.map(result => ({ ...result, version: "" })))).toThrow();
    expect(() => assertExactMatrix([...exactEngines], completed.map(result => ({ ...result, verdict: "FAIL" })))).toThrow();
  });
});
