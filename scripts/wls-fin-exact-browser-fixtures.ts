import { compareExactFinancialJson } from "../shared/transaction-integration";
import { vectors, invalidUnits, rejectedInstructions, operandPositionBases, resultSlotPrograms } from "./wls-fin-exact-fixtures";

// Deliberately independent of the implementation's exported limits/profile.
const profile = "WLS-FIN-EXACT/1";
export const exactProgram = (instructions: unknown[]) => JSON.stringify({ profile, instructions });
export const exactExpected = (results: unknown[]) => JSON.stringify({ profile, results });

function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function checkedComparison(input: string, expected: string) {
  const result = compareExactFinancialJson(input, expected);
  requireThat(result.profile === profile && result.outcome === "shadow-comparison-matched", "Wrong comparison profile");
  requireThat(result.writesPerformed === 0 && result.financialCapabilities === false &&
    result.wlsAuthoredExecution === false && result.independentlyAuthenticated === false, "Financial capability enabled");
  requireThat(Object.isFrozen(result) && Object.isFrozen(result.results), "Mutable comparison output");
  requireThat(result.instructionsUsed === result.results.length, "Wrong instruction metering");
  requireThat(JSON.stringify(result.results) === JSON.stringify(JSON.parse(expected).results), "Wrong ordered results");
  return result;
}

// A malformed expected answer must be a schema rejection whose every issue
// points at exactly its own results slot (never another slot or an arithmetic
// mismatch hiding a validator that only checks results[0]).
export function requireResultSlotRejection(error: unknown, slot: number, name: string) {
  requireThat(error instanceof Error, `${name}: accepted invalid expected answer`);
  requireThat(error.name === "ZodError", `${name}: not a schema rejection: ${error.message}`);
  const issues = (error as Error & { issues?: { path?: unknown[] }[] }).issues;
  requireThat(Array.isArray(issues) && issues.length > 0 && issues.every(issue =>
    JSON.stringify(issue.path) === JSON.stringify(["results", slot])),
  `${name}: rejection not isolated to results[${slot}]`);
}

type SchemaIssue = { path?: unknown[]; code?: unknown; keys?: unknown };
function schemaIssues(error: unknown, name: string) {
  requireThat(error instanceof Error, `${name}: accepted invalid input`);
  requireThat(error.name === "ZodError", `${name}: not a schema rejection: ${error.message}`);
  const issues = (error as Error & { issues?: SchemaIssue[] }).issues;
  requireThat(Array.isArray(issues) && issues.length > 0, `${name}: schema rejection without issues`);
  return issues;
}

// A stray key on instruction i must be rejected by the schema with every issue
// rooted at exactly ["instructions", i] (never another instruction, the
// program root, or an arithmetic mismatch hiding an instructions[0]-only check).
export function requireInstructionRejection(error: unknown, index: number, name: string) {
  const issues = schemaIssues(error, name);
  requireThat(issues.every(issue => Array.isArray(issue.path) && issue.path.length >= 2 &&
    issue.path[0] === "instructions" && issue.path[1] === index),
  `${name}: rejection not isolated to instructions[${index}]`);
}

// A whole-document defect (wrong profile, extra top-level field) must be a
// schema rejection at exactly the given path, even in long programs.
export function requireDocumentRejection(error: unknown, path: unknown[], name: string, strayKey?: string) {
  const issues = schemaIssues(error, name);
  requireThat(issues.every(issue => JSON.stringify(issue.path) === JSON.stringify(path)),
    `${name}: rejection not isolated to ${JSON.stringify(path)}`);
  if (strayKey !== undefined) requireThat(issues.every(issue => issue.code === "unrecognized_keys" &&
    JSON.stringify(issue.keys) === JSON.stringify([strayKey])), `${name}: stray key ${strayKey} not reported`);
}

export function runExactConformance() {
  const cases = vectors.map(([name, instruction, expected]) => ({
    name, ...checkedComparison(exactProgram([instruction]), exactExpected([expected])),
  }));
  const rejections: { name: string; rejected: true }[] = [];
  const reject = (name: string, input: string, expected = exactExpected(["0"]), errorPattern?: RegExp) => {
    let error: unknown;
    try { compareExactFinancialJson(input, expected); } catch (caught) { error = caught; }
    requireThat(error instanceof Error, `${name}: accepted invalid input`);
    // An arithmetic mismatch must NOT conceal acceptance of invalid input.
    requireThat(!error.message.includes("shadow arithmetic mismatch"), `${name}: validation bypassed`);
    if (errorPattern) requireThat(errorPattern.test(error.message), `${name}: wrong rejection: ${error.message}`);
    rejections.push({ name, rejected: true });
  };
  invalidUnits.forEach((value, index) => {
    reject(`noncanonical operand ${index}`, exactProgram([{ op: "add", a: value, b: "0" }]));
    reject(`noncanonical expectation ${index}`, exactProgram([{ op: "add", a: "0", b: "0" }]), exactExpected([value]));
  });
  // Every distinct numeric operand position: the base must first match its
  // handwritten answer, then each malformed value must fail schema validation
  // at exactly that position (never as an arithmetic or policy error).
  for (const [base, answer, positions] of operandPositionBases) {
    checkedComparison(exactProgram([base]), exactExpected([answer]));
    for (const position of positions) {
      requireThat(typeof base[position] === "string", `Unknown operand position ${base.op}.${position}`);
      invalidUnits.forEach((value, index) => {
        const name = `schema ${base.op}${"direction" in base ? `(${base.direction})` : ""}.${position} ${index}`;
        let error: unknown;
        try { compareExactFinancialJson(exactProgram([{ ...base, [position]: value }]), exactExpected([answer])); }
        catch (caught) { error = caught; }
        requireThat(error instanceof Error, `${name}: accepted invalid input`);
        requireThat(error.name === "ZodError", `${name}: not a schema rejection: ${error.message}`);
        const issues = (error as Error & { issues?: { path?: unknown[] }[] }).issues;
        requireThat(Array.isArray(issues) && issues.length > 0 && issues.every(issue =>
          JSON.stringify(issue.path) === JSON.stringify(["instructions", 0, position])),
        `${name}: rejection not isolated to ${position}`);
        rejections.push({ name, rejected: true });
      });
    }
  }
  for (const [label, instructions, answers] of resultSlotPrograms) {
    const input = exactProgram(instructions);
    checkedComparison(input, exactExpected(answers));
    answers.forEach((_, slot) => {
      invalidUnits.forEach((value, index) => {
        const name = `result-slot ${label}[${slot}] ${index}`;
        const results: unknown[] = [...answers];
        results[slot] = value;
        let error: unknown;
        try { compareExactFinancialJson(input, exactExpected(results)); } catch (caught) { error = caught; }
        requireResultSlotRejection(error, slot, name);
        rejections.push({ name, rejected: true });
      });
    });
  }
  // Per-index stray keys, missing operands, unknown ops, invalid founding_convert
  // directions, wrong profiles and extra top-level fields in multi-instruction
  // programs, not only single-instruction ones.
  for (const [label, instructions, answers] of resultSlotPrograms) {
    const expected = exactExpected(answers);
    instructions.forEach((instruction, index) => {
      const keyName = `instruction-key ${label}[${index}]`;
      const mutatedKey: unknown[] = [...instructions];
      mutatedKey[index] = { ...instruction, unexpected: "1" };
      let keyError: unknown;
      try { compareExactFinancialJson(exactProgram(mutatedKey), expected); } catch (caught) { keyError = caught; }
      requireInstructionRejection(keyError, index, keyName);
      rejections.push({ name: keyName, rejected: true });

      const operand = Object.keys(instruction).find(key => key !== "op" && key !== "direction");
      requireThat(operand !== undefined, `Missing operand key for ${label}[${index}]`);
      const { [operand]: _omitted, ...missingOperand } = instruction;
      const invalidDirection = instruction.op === "founding_convert"
        ? { ...instruction, direction: "btc_to_internal_sats" }
        : { op: "founding_convert", direction: "btc_to_internal_sats", amount: "100000000" };
      const shapeChecks: [string, Record<string, unknown>][] = [
        ["missing-operand", missingOperand],
        ["unknown-op", { ...instruction, op: "unknown_op" }],
        ["invalid-direction", invalidDirection],
      ];
      for (const [kind, malformed] of shapeChecks) {
        const name = `instruction-shape ${label}[${index}] ${kind}`;
        const mutated: unknown[] = [...instructions];
        mutated[index] = malformed;
        let error: unknown;
        try { compareExactFinancialJson(exactProgram(mutated), expected); } catch (caught) { error = caught; }
        requireInstructionRejection(error, index, name);
        rejections.push({ name, rejected: true });
      }
    });
    const documentChecks: [string, string, string, unknown[], string?][] = [
      ["input profile", JSON.stringify({ profile: "WLS-FIN-EXACT/2", instructions }), expected, ["profile"]],
      ["input extra field", JSON.stringify({ profile, instructions, execute: true }), expected, [], "execute"],
      ["expected profile", exactProgram(instructions), JSON.stringify({ profile: "WLS-FIN-EXACT/2", results: answers }), ["profile"]],
      ["expected extra field", exactProgram(instructions), JSON.stringify({ profile, results: answers, execute: true }), [], "execute"],
    ];
    for (const [kind, input, expectedJson, path, strayKey] of documentChecks) {
      const name = `long-program ${label} ${kind}`;
      let error: unknown;
      try { compareExactFinancialJson(input, expectedJson); } catch (caught) { error = caught; }
      requireDocumentRejection(error, path, name, strayKey);
      rejections.push({ name, rejected: true });
    }
  }
  rejectedInstructions.forEach((instruction, index) => reject(`arithmetic/policy ${index}`, exactProgram([instruction])));
  for (const instruction of [
    { op: "pay", amount: "1" }, { op: "add", a: "$0", b: "1" },
    { op: "add", a: "1", b: "1", execute: "provider" },
  ]) reject(`capability/reference ${JSON.stringify(instruction)}`, exactProgram([instruction]));
  for (const historical of ["WLS-PY/1", "WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-FIN-EXACT/1-proposal"]) {
    reject(`wrong input profile ${historical}`, JSON.stringify({ profile: historical, instructions: [vectors[0][1]] }));
  }
  reject("execute field", JSON.stringify({ profile, instructions: [vectors[0][1]], execute: true }));
  reject("empty program", exactProgram([]));
  reject("13 instructions", exactProgram(Array(13).fill(vectors[0][1])));
  reject("oversize program", " ".repeat(262145), undefined, /budget/);
  reject("UTF-8 byte budget", '"' + "é".repeat(140000) + '"', undefined, /budget/);
  reject("oversize expectations", exactProgram([vectors[0][1]]), " ".repeat(262145), /budget/);
  reject("UTF-8 expectation budget", exactProgram([vectors[0][1]]), '"' + "é".repeat(140000) + '"', /budget/);
  reject("no partial results", exactProgram([vectors[0][1], { op: "exact_divide", a: "1", b: "0" }]),
    exactExpected([vectors[0][2], "0"]));
  reject("malformed JSON", "{");
  const ordered = exactProgram([{ op: "add", a: "1", b: "1" }, { op: "add", a: "1", b: "2" }]);
  for (const expected of [
    { profile, results: ["2", "3"], execute: true },
    { profile: "WLS-PY/1", results: ["2", "3"] }, { profile, results: ["02", "3"] },
  ]) reject(`strict expectation ${JSON.stringify(expected)}`, ordered, JSON.stringify(expected));
  // These two are deliberately equality failures, not schema rejections.
  for (const expected of [["3", "2"], ["2"], ["2", "4"]]) {
    let message = "";
    try { compareExactFinancialJson(ordered, exactExpected(expected)); }
    catch (error) { message = error instanceof Error ? error.message : ""; }
    requireThat(message === "Exact financial shadow arithmetic mismatch", "Ordered equality was not enforced");
    rejections.push({ name: `ordered mismatch ${expected.join(",")}`, rejected: true });
  }
  const split = [22, 23, 24].map(index => cases[index].results[0]);
  requireThat(split.join(",") === "3,3,4", "Split redemption lost remainder");
  requireThat((BigInt(split[0]) + BigInt(split[1]) + BigInt(split[2])).toString() === "10", "Split total changed");
  requireThat(cases[25].results[0] === "10", "Unsplit redemption changed");
  const firstStage = checkedComparison(exactProgram([vectors[18][1]]), exactExpected(["1"])).results[0];
  const secondStage = checkedComparison(exactProgram([{
    op: "half_up_ratio", a: firstStage, b: "100", denominator: "150",
  }]), exactExpected(["1"])).results[0];
  const collapsed = checkedComparison(exactProgram([{
    op: "half_up_ratio", a: "50000000", b: "100", denominator: "15000000000",
  }]), exactExpected(["0"])).results[0];
  requireThat(secondStage !== collapsed, "Two-stage rounding collapsed");
  const maximum = checkedComparison(
    exactProgram(Array(12).fill(vectors[6][1])).padEnd(262144, " "),
    exactExpected(Array(12).fill("9223372036854775807")),
  );
  return { cases, rejections, split, splitTotal: "10", firstStage, secondStage, collapsed, maximum };
}

export function benchmarkExactConformance() {
  const input = exactProgram(Array(12).fill(vectors[6][1])).padEnd(262144, " ");
  const expected = exactExpected(Array(12).fill("9223372036854775807"));
  for (let i = 0; i < 20; i++) checkedComparison(input, expected);
  const times: number[] = [];
  for (let i = 0; i < 100; i++) {
    const start = performance.now();
    checkedComparison(input, expected);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return {
    comparisons: times.length, warmups: 20, instructionsPerComparison: 12,
    inputBytes: new TextEncoder().encode(input).byteLength,
    expectedBytes: new TextEncoder().encode(expected).byteLength,
    p50Ms: times[49], p95Ms: times[94], maximumMs: times[99],
  };
}
