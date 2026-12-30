import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareExactFinancialJson } from "../shared/transaction-integration";
import { evaluateExactFinancialJson, WLS_FIN_EXACT_PROFILE as profile } from "../shared/wls-fin-exact";
import { vectors, invalidUnits, rejectedInstructions } from "./wls-fin-exact-fixtures";

const program = (instructions: unknown[]) => JSON.stringify({ profile, instructions });
const run = (instruction: unknown, expected: string) =>
  compareExactFinancialJson(program([instruction]), JSON.stringify({ profile, results: [expected] }));

describe("capability-free exact financial reference", () => {
  it.each(vectors)("%s", (_name, instruction, result) => {
    expect(run(instruction, result)).toMatchObject({
      results: [result], writesPerformed: 0, financialCapabilities: false,
      wlsAuthoredExecution: false, independentlyAuthenticated: false,
    });
  });
  it.each(invalidUnits)("rejects invalid units %s", value => {
    expect(() => evaluateExactFinancialJson(program([{ op: "add", a: value, b: "0" }]))).toThrow();
  });
  it.each(rejectedInstructions)("fails closed on arithmetic or policy rejection %#", instruction => {
    expect(() => evaluateExactFinancialJson(program([instruction]))).toThrow();
  });
  it("requires exact versioned ordered expectations", () => {
    const json = program([{ op: "add", a: "1", b: "1" }, { op: "add", a: "1", b: "2" }]);
    for (const expected of [
      { profile, results: ["3", "2"] }, { profile, results: ["2"] },
      { profile, results: ["2", "3"], execute: true },
      { profile: "WLS-PY/1", results: ["2", "3"] },
      { profile, results: ["02", "3"] },
    ]) expect(() => compareExactFinancialJson(json, JSON.stringify(expected))).toThrow();
    expect(() => compareExactFinancialJson(json, " ".repeat(262145))).toThrow(/budget/);
  });
  it("rejects capabilities, unknown instructions, references and historical profiles", () => {
    for (const instruction of [
      { op: "pay", amount: "1" }, { op: "add", a: "$0", b: "1" },
      { op: "add", a: "1", b: "1", execute: "provider" },
    ]) expect(() => evaluateExactFinancialJson(program([instruction]))).toThrow();
    for (const historical of ["WLS-PY/1", "WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-FIN-EXACT/1-proposal"]) {
      expect(() => evaluateExactFinancialJson(JSON.stringify({ profile: historical, instructions: vectors.slice(0, 1).map(v => v[1]) }))).toThrow();
    }
    expect(() => evaluateExactFinancialJson(JSON.stringify({ profile, instructions: [vectors[0][1]], execute: true }))).toThrow();
  });
  it("meters programs, caps bytes before parsing, and returns no partial results", () => {
    expect(() => evaluateExactFinancialJson(program([]))).toThrow();
    expect(() => evaluateExactFinancialJson(program(Array(13).fill(vectors[0][1])))).toThrow();
    expect(evaluateExactFinancialJson(program(Array(12).fill(vectors[0][1]))).instructionsUsed).toBe(12);
    expect(() => evaluateExactFinancialJson(" ".repeat(262145))).toThrow(/budget/);
    expect(() => evaluateExactFinancialJson('"' + "é".repeat(140000) + '"')).toThrow(/budget/);
    expect(() => evaluateExactFinancialJson(program([vectors[0][1], { op: "exact_divide", a: "1", b: "0" }]))).toThrow();
    expect(() => evaluateExactFinancialJson("{")).toThrow();
    const result = run(vectors[0][1], vectors[0][2]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.results)).toBe(true);
  });
  it("keeps the reference free of host effects and binary64 money", () => {
    const source = readFileSync("shared/wls-fin-exact.ts", "utf8");
    expect([...source.matchAll(/from\s+["']([^"']+)["']/g)].map(m => m[1])).toEqual(["zod"]);
    expect(source).not.toMatch(/\b(?:fetch|eval|Function|Number|parseFloat|parseInt|setTimeout)\s*\(/);
  });
});
