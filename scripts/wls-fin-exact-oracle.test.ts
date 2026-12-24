import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import ts from "typescript";
import { compareExactFinancialJson } from "../shared/transaction-integration";
import { oracle, type Verdict } from "./fixtures/wls-fin-exact-oracle-transport";

// Deliberately no imports of the kernel, its types, limits or evaluator.
const profile = "WLS-FIN-EXACT/1";
const max = 2n ** 63n - 1n;
type Instruction = Record<string, string>;
type Case = { label: string; json: string };
const program = (instructions: unknown[], version = profile) => JSON.stringify({ profile: version, instructions });
const evidence = (results: string[]) => JSON.stringify({ profile, results });

/**
 * Read the existing literal vectors without executing the shared fixture module.
 * Only literal strings/arrays/objects are admitted; no eval,
 * TS transpilation, helper calls or computed expected answers.
 */
function handwrittenVectors() {
  const source = ts.createSourceFile("vectors.ts", readFileSync("scripts/wls-fin-exact-fixtures.ts", "utf8"),
    ts.ScriptTarget.Latest, true);
  function literal(node: ts.Node): unknown {
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
    if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(property => {
      if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name))
        throw new Error("Handwritten vector is no longer a literal property");
      return [property.name.text, literal(property.initializer)];
    }));
    throw new Error("Handwritten vectors must remain inert decimal literals");
  }
  let result: unknown;
  const rejections: Instruction[] = [];
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
        ["vectors", "rejectedInstructions"].includes(node.name.text)) {
      if (!node.initializer) throw new Error("Missing handwritten vector initializer");
      const values = literal(node.initializer);
      if (node.name.text === "vectors") result = values;
      else {
        if (!Array.isArray(values)) throw new Error("Missing handwritten rejection array");
        rejections.push(...values as Instruction[]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!Array.isArray(result) || result.length < 34) throw new Error("Missing handwritten vectors");
  if (rejections.length < 27) throw new Error("Missing handwritten arithmetic rejections");
  return { accepted: result as [string, Instruction, string][], rejections };
}

const { accepted: handwritten, rejections: handwrittenRejections } = handwrittenVectors();
const cases: Case[] = [];
function add(label: string, instruction: Instruction) {
  cases.push({ label, json: program([instruction]) });
}
for (const [label, instruction] of handwritten) add(`handwritten: ${label}`, instruction);
for (const [index, instruction] of handwrittenRejections.entries()) add(`handwritten rejection ${index}`, instruction);

// Cartesian signed/storage neighbourhoods include the deliberately excluded
// int64 minimum, binary64 neighbours, zero and overflowing *final* results.
const edges = [-max - 1n, -max, -max + 1n, -(2n ** 53n) - 1n, -3n, -1n, 0n,
  1n, 2n, 3n, 2n ** 53n - 1n, 2n ** 53n, 2n ** 53n + 1n, max - 1n, max, max + 1n];
for (const a of edges) for (const b of edges) {
  for (const op of ["add", "subtract", "multiply", "exact_divide"])
    add(`${op}(${a},${b})`, { op, a: String(a), b: String(b) });
}
for (const a of [-max, -max + 1n, -7n, -1n, 0n, 1n, 7n, max - 1n, max])
  for (const b of [-max, -1n, 0n, 1n, 2n, max])
    for (const d of [-1n, 0n, 1n, 2n, 3n, max - 1n, max])
      for (const op of ["floor_ratio", "half_up_ratio"])
        add(`${op}(${a},${b},${d})`, { op, a: String(a), b: String(b), denominator: String(d) });

// Exact ties and their immediate neighbours, including very wide products and
// divisors. Input generation uses integers only; Python supplies every answer.
for (const d of [2n, 4n, 100n, 2n ** 53n, max - 1n])
  for (const offset of [-1n, 0n, 1n])
    for (const sign of [-1n, 1n])
      for (const op of ["floor_ratio", "half_up_ratio"])
        add(`half neighbourhood ${op}/${d}/${offset}/${sign}`, {
          op, a: String(sign * (d / 2n + offset)), b: "1", denominator: String(d),
        });

// Fixed LCG seed, never Math.random/time. Full-width operands, signs, exact and
// inexact divisibility, output overflow and invalid denominator cases.
let seed = 0x1619c0decafen;
function next() {
  seed = (seed * 6364136223846793005n + 1442695040888963407n) & (2n ** 64n - 1n);
  return seed;
}
for (let index = 0; index < 256; index++) {
  const a = (next() & max) * (index % 2 ? -1n : 1n), b = next() & max;
  const denominator = (next() & max) || 1n;
  for (const op of ["floor_ratio", "half_up_ratio"])
    add(`seeded ${index} ${op}`, { op, a: String(a), b: String(b), denominator: String(denominator) });
  const divisor = (next() % 1000000n) + 1n;
  const divisible = a - a % divisor;
  for (const offset of [0n, 1n])
    add(`seeded exact ${index}/${offset}`, { op: "exact_divide", a: String(divisible + offset), b: String(divisor) });
  const before = next() % denominator;
  const increment = next() % (denominator - before + 1n);
  add(`seeded cumulative ${index}`, { op: "cumulative_floor", before: String(before),
    increment: String(increment), numerator: String(b), denominator: String(denominator) });
  add(`seeded over-redemption ${index}`, { op: "cumulative_floor", before: String(before),
    increment: String(denominator - before + 1n), numerator: String(b), denominator: String(denominator) });
}

const splitGroups: { jsons: string[]; whole: string }[] = [];
for (const d of [3n, 7n, 100n, 2n ** 53n + 1n, max])
  for (const numerator of [0n, 1n, 10n, max - 1n, max]) {
    const partitions = [1n, d / 2n, d - 1n - d / 2n];
    let before = 0n;
    const jsons = partitions.map(increment => {
      const json = program([{ op: "cumulative_floor", before: String(before), increment: String(increment),
        numerator: String(numerator), denominator: String(d) }]);
      before += increment;
      cases.push({ label: `split ${d}/${numerator}/${before}`, json });
      return json;
    });
    const whole = program([{ op: "cumulative_floor", before: "0", increment: String(d),
      numerator: String(numerator), denominator: String(d) }]);
    cases.push({ label: `whole ${d}/${numerator}`, json: whole });
    splitGroups.push({ jsons, whole });
  }
for (const field of ["before", "increment", "numerator", "denominator"])
  for (const value of ["-1", "0", String(max), String(max + 1n)]) {
    add(`cumulative invalid/edge ${field}/${value}`, { op: "cumulative_floor",
      before: "2", increment: "1", numerator: "10", denominator: "3", [field]: value });
  }
add("cumulative sum overflow before division", { op: "cumulative_floor",
  before: String(max), increment: "1", numerator: "0", denominator: String(max) });

for (const amount of ["-1", "0", "1", "99999", "100000", "100001", "92233720368547",
  "92233720368548", String(max)])
  for (const direction of ["nxt_to_internal_sats", "internal_sats_to_nxt", "btc_to_internal_sats"])
    add(`conversion ${amount}/${direction}`, { op: "founding_convert", direction, amount });
for (const value of ["-1", "0", "1", "2", String(max - 1n), String(max)])
  for (const minimum of ["-1", "0", "1", String(max)])
    for (const maximum of ["0", "1", String(max)]) {
      add(`issuance ${value}/${minimum}/${maximum}`, { op: "issuance", amount: value, minimum, maximum });
      for (const delta of ["-1", "0", "1"])
        add(`balance ${value}/${delta}/${minimum}/${maximum}`, { op: "balance", balance: value, delta, minimum, maximum });
    }

// Boundary/schema rejection is compared as well, never mistaken for a numeric
// mismatch. No generated program is passed to a VM or an effect dispatcher.
for (const a of ["-0", "+1", "01", "-01", " 1", "1 ", "1\n", "0\n", "1\r\n", "1.0",
  "1e3", "", "１２", "١", String(max + 1n), String(-max - 1n)]) add(`syntax ${JSON.stringify(a)}`, { op: "add", a, b: "0" });
for (const version of ["WLS-PY/1", "WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-FIN-EXACT/1-proposal"])
  cases.push({ label: `historical ${version}`, json: program([{ op: "add", a: "1", b: "2" }], version) });
for (const instructions of [[], Array(13).fill({ op: "add", a: "1", b: "2" }),
  [{ op: "pay", amount: "1" }], [{ op: "add", a: "$0", b: "1" }],
  [{ op: "add", a: "1", b: "1", execute: "provider" }],
  [{ op: "add", a: 1, b: "1" }], [{ op: "add", a: null, b: "1" }]])
  cases.push({ label: `strict/all-or-nothing ${cases.length}`, json: program(instructions) });
cases.push({ label: "success then zero divisor", json: program([
  { op: "add", a: "1", b: "1" }, { op: "exact_divide", a: "1", b: "0" },
]) });
cases.push({ label: "12 ordered instructions", json: program(handwritten.slice(0, 12).map(row => row[1])) });
cases.push({ label: "malformed JSON", json: "{" });
cases.push({ label: "UTF-8 budget", json: '"' + "é".repeat(131072) + '"' });
cases.push({ label: "ASCII budget", json: " ".repeat(262145) });
cases.push({ label: "exact byte budget", json: program([handwritten[0][1]]).padEnd(262144) });

function bundleStages(first: string, second: string) {
  return program([first, second].map(label => {
    const matches = handwritten.filter(row => row[0] === label);
    if (matches.length !== 1) throw new Error(`Missing or ambiguous handwritten bundle stage: ${label}`);
    return matches[0][1];
  }));
}
// The second operand is an explicit handwritten literal, not a result reference.
// The profile has no dataflow; only the disposable mutant pretends these stages
// can be fused, retaining the unrounded first-stage fraction for the second.
const stagedBundle = bundleStages("bundle first-stage tie", "bundle second-stage rounded");
const exactBundle = bundleStages("bundle retained value", "bundle 150 percent");
const collapsedBundle = program([{ op: "half_up_ratio", a: "1", b: "100", denominator: "300" }]);
cases.push({ label: "bundle staged half-up", json: stagedBundle });
cases.push({ label: "bundle exact-stage control", json: exactBundle });
cases.push({ label: "bundle collapsed fraction control", json: collapsedBundle });

const verdicts = oracle(cases.map(row => row.json));
const byJson = new Map(cases.map((row, index) => [row.json, verdicts[index]]));
function accepted(json: string) {
  const verdict = byJson.get(json);
  if (!verdict?.ok) throw new Error("Expected an accepted oracle case");
  return verdict.results;
}

// Only in-memory copies of the independent Python fixture are mutated. Each
// batch gets a fresh isolated interpreter; no fixture/kernel file is rewritten.
// Witness answers below are literal, not computed by the production kernel.
const mutations = [
  {
    label: "negative truncation instead of floor",
    from: "    return floor\n",
    to: "    return floor + (1 if numerator < 0 and remainder else 0)\n",
    occurrences: 1,
    witnesses: [
      { label: "handwritten: floor below zero", expected: { ok: true, results: ["-1"] }, wrong: { ok: true, results: ["0"] } },
      { label: "handwritten: negative floor", expected: { ok: true, results: ["-3"] }, wrong: { ok: true, results: ["-2"] } },
    ],
  },
  {
    label: "half-down instead of half-up",
    from: "        return (2 * numerator + denominator) // (2 * denominator)\n",
    to: "        return (2 * numerator + denominator - 1) // (2 * denominator)\n",
    occurrences: 1,
    witnesses: [
      { label: "handwritten: half tie", expected: { ok: true, results: ["1"] }, wrong: { ok: true, results: ["0"] } },
      { label: "handwritten: half above binary64", expected: { ok: true, results: ["4503599627370497"] }, wrong: { ok: true, results: ["4503599627370496"] } },
    ],
  },
  {
    label: "floor of increment instead of cumulative-floor difference",
    from: '        answer = quotient(wide(after * v["numerator"]), v["denominator"], "floor")\n' +
      '        answer -= quotient(wide(v["before"] * v["numerator"]), v["denominator"], "floor")\n',
    to: '        answer = quotient(wide(v["increment"] * v["numerator"]), v["denominator"], "floor")\n',
    occurrences: 1,
    witnesses: [
      { label: "handwritten: last redemption retains remainder", expected: { ok: true, results: ["4"] }, wrong: { ok: true, results: ["3"] } },
    ],
  },
  {
    label: "collapsed fraction instead of sequential half-up stages",
    from: '        return {"ok": True, "results": [instruction(step) for step in steps]}\n',
    to: '        results = []\n' +
      '        for index, step in enumerate(steps):\n' +
      '            answer = instruction(step)\n' +
      '            if index and step["op"] == steps[index - 1]["op"] == "half_up_ratio":\n' +
      '                previous = steps[index - 1]\n' +
      '                if step["a"] == results[-1]:\n' +
      '                    numerator = units(previous["a"]) * units(previous["b"]) * units(step["b"])\n' +
      '                    denominator = units(previous["denominator"]) * units(step["denominator"])\n' +
      '                    answer = str(stored(quotient(wide(numerator), wide(denominator), "half")))\n' +
      '            results.append(answer)\n' +
      '        return {"ok": True, "results": results}\n',
    occurrences: 1,
    witnesses: [
      { label: "bundle staged half-up", expected: { ok: true, results: ["1", "1"] }, wrong: { ok: true, results: ["1", "0"] } },
    ],
  },
  {
    label: "acceptance of the asymmetric int64 minimum",
    from: "    require(abs(value) <= STORED)\n",
    to: "    require(-STORED - 1 <= value <= STORED)\n",
    // Both operand parsing and final-result validation must admit the minimum.
    occurrences: 2,
    witnesses: [
      { label: 'syntax "-9223372036854775808"', expected: { ok: false }, wrong: { ok: true, results: ["-9223372036854775808"] } },
      { label: "subtract(-9223372036854775807,1)", expected: { ok: false }, wrong: { ok: true, results: ["-9223372036854775808"] } },
    ],
  },
] satisfies {
  label: string; from: string; to: string; occurrences: number;
  witnesses: { label: string; expected: Verdict; wrong: Verdict }[];
}[];

describe("disposable numeric-oracle mutation sensitivity", () => {
  const source = readFileSync("scripts/fixtures/wls-fin-exact-oracle.py", "utf8");
  const jsons = cases.map(row => row.json);

  it("replays the unchanged source in the same isolated transport as the mutations", () => {
    expect(oracle(jsons, { args: ["-I", "-B", "-c", source] })).toEqual(verdicts);
  });

  it("detects successful prefix answers after a later arithmetic failure", () => {
    const anchor = '        return {"ok": True, "results": [instruction(step) for step in steps]}\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "partial-result mutation anchor").toBe(1);
    const mutant = pieces.join(
      "        results = []\n" +
      "        for step in steps:\n" +
      "            try:\n" +
      "                results.append(instruction(step))\n" +
      "            except (ValueError, TypeError, KeyError):\n" +
      "                if not results:\n" +
      "                    raise\n" +
      "                break\n" +
      '        return {"ok": True, "results": results}\n',
    );
    const rows = ["success then zero divisor", "12 ordered instructions"].map(label => {
      const index = cases.findIndex(row => row.label === label);
      expect(index, `missing corpus witness/control: ${label}`).toBeGreaterThanOrEqual(0);
      return { ...cases[index], verdict: verdicts[index] };
    });
    // The strict transport requires one result per instruction, so the
    // mutant's accepted prefix answer is rejected as malformed rather than
    // admitted; an unaffected program still passes through the same mutant.
    expect(rows[0].verdict).toEqual({ ok: false });
    expect(() => oracle([rows[0].json], { args: ["-I", "-B", "-c", mutant] }))
      .toThrow(/^Malformed numeric oracle output$/);
    const mutated = [undefined, ...oracle([rows[1].json], { args: ["-I", "-B", "-c", mutant] })];
    expect(() => compareExactFinancialJson(rows[0].json, evidence(["2"])))
      .toThrow(/^(?!.*shadow arithmetic mismatch).+$/s);

    // Inert handwritten answers preserve order without production arithmetic.
    const ordered = handwritten.slice(0, 12).map(row => row[2]);
    expect(rows[1].verdict).toEqual({ ok: true, results: ordered });
    expect(mutated[1]).toEqual(rows[1].verdict);
    expect(compareExactFinancialJson(rows[1].json, evidence(ordered))).toMatchObject({
      outcome: "shadow-comparison-matched", results: ordered,
      writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
    });
  });

  it("detects skipped middle failures with successful answers from both sides", () => {
    const anchor = '        return {"ok": True, "results": [instruction(step) for step in steps]}\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "skip-failed-instruction mutation anchor").toBe(1);
    const mutant = pieces.join(
      "        results = []\n" +
      "        for step in steps:\n" +
      "            try:\n" +
      "                results.append(instruction(step))\n" +
      "            except (ValueError, TypeError, KeyError):\n" +
      "                continue\n" +
      '        return {"ok": True, "results": results}\n',
    );
    const first = { op: "add", a: "2", b: "3" };
    const last = { op: "multiply", a: "6", b: "7" };
    const failed = program([first, { op: "exact_divide", a: "7", b: "2" }, last]);
    const control = program([first, { op: "exact_divide", a: "9", b: "3" }, last]);
    const jsons = [failed, control];
    const ordered = ["5", "3", "42"];
    expect(oracle(jsons)).toEqual([{ ok: false }, { ok: true, results: ordered }]);

    // Inspect the semantic defect before strict cardinality validation rejects
    // it. The process and JSON batch transport remain valid; only the mutant
    // drops an instruction's answer. Distinct literal answers prove execution
    // continued beyond the failure rather than returning just a prefix.
    const child = spawnSync("python", ["-I", "-B", "-c", mutant], {
      input: JSON.stringify(jsons), encoding: "utf8", timeout: 15000,
      maxBuffer: 8 * 1024 * 1024,
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT },
    });
    expect(child.error).toBeUndefined();
    expect(child.signal).toBeNull();
    expect(child.status).toBe(0);
    expect(child.stderr).toBe("");
    expect(JSON.parse(child.stdout)).toEqual([
      { ok: true, results: ["5", "42"] },
      { ok: true, results: ["5", "3", "42"] },
    ]);
    expect(() => oracle([failed], { args: ["-I", "-B", "-c", mutant] }))
      .toThrow(/^Malformed numeric oracle output$/);
    expect(oracle([control], { args: ["-I", "-B", "-c", mutant] }))
      .toEqual([{ ok: true, results: ordered }]);

    // Valid, bounded evidence must reach whole-program arithmetic rejection,
    // not fail evidence parsing or merely report an answer-count mismatch.
    expect(() => compareExactFinancialJson(failed, evidence(["5", "42"])))
      .toThrow(/^Exact division requires divisibility$/);
    expect(compareExactFinancialJson(control, evidence(ordered))).toMatchObject({
      outcome: "shadow-comparison-matched", results: ordered,
      writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
    });
  });

  it("detects failed instructions replaced with zero despite valid result cardinality", () => {
    const anchor = '        return {"ok": True, "results": [instruction(step) for step in steps]}\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "zero-filled-failure mutation anchor").toBe(1);
    const mutant = pieces.join(
      "        results = []\n" +
      "        for step in steps:\n" +
      "            try:\n" +
      "                results.append(instruction(step))\n" +
      "            except (ValueError, TypeError, KeyError):\n" +
      '                results.append("0")\n' +
      '        return {"ok": True, "results": results}\n',
    );
    const first = { op: "add", a: "2", b: "3" };
    const last = { op: "multiply", a: "6", b: "7" };
    const failed = program([first, { op: "exact_divide", a: "7", b: "2" }, last]);
    const control = program([first, { op: "exact_divide", a: "9", b: "3" }, last]);
    const ordered = ["5", "3", "42"];
    const jsons = [failed, control];
    expect(oracle(jsons, { args: ["-I", "-B", "-c", source] })).toEqual([
      { ok: false }, { ok: true, results: ordered },
    ]);

    // Canonical zero preserves one answer per instruction, so the strict
    // transport must admit this exact semantic defect, not mask it behind a
    // malformed-output error. Distinct surrounding answers prove continuation.
    const mutated = oracle(jsons, { args: ["-I", "-B", "-c", mutant] });
    expect(mutated).toEqual([
      { ok: true, results: ["5", "0", "42"] },
      { ok: true, results: ["5", "3", "42"] },
    ]);
    // Literal, bounded, full-length evidence reaches arithmetic rejection of
    // the whole program, rather than evidence parsing or answer comparison.
    expect(() => compareExactFinancialJson(failed, evidence(["5", "0", "42"])))
      .toThrow(/^Exact division requires divisibility$/);
    const unaffected = mutated[1];
    if (!unaffected.ok) throw new Error("Expected successful unaffected control");
    expect(compareExactFinancialJson(control, evidence(unaffected.results))).toMatchObject({
      outcome: "shadow-comparison-matched", results: ordered,
      writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
    });
  });

  it("detects reversed successful answers while preserving a single-instruction control", () => {
    const anchor = '        return {"ok": True, "results": [instruction(step) for step in steps]}\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "reversed-result mutation anchor").toBe(1);
    const mutant = pieces.join(
      '        return {"ok": True, "results": [instruction(step) for step in steps][::-1]}\n',
    );
    const json = program(handwritten.slice(0, 12).map(row => row[1]));
    // Read inert decimal literals, never answers computed by either evaluator.
    const ordered = handwritten.slice(0, 12).map(row => row[2]);
    const reversed = [
      "23", "-2", "-3", "2", "-1", "9223372036854775807",
      "-4", "0", "-9223372036854775807", "9223372036854775807",
      "2100000000000000000", "9007199254740993",
    ];
    expect(reversed).not.toEqual(ordered);
    const control = program([handwritten[0][1]]);
    const controlResults = [handwritten[0][2]];
    const baseline = [{ ok: true, results: ordered }, { ok: true, results: controlResults }];
    expect(oracle([json, control], { args: ["-I", "-B", "-c", source] })).toEqual(baseline);

    const mutated = oracle([json, control], { args: ["-I", "-B", "-c", mutant] });
    // The real bounded transport must admit exact, full-length wrong answers:
    // a crash, blanket rejection or malformed output cannot kill this mutant.
    expect(mutated).toEqual([
      { ok: true, results: reversed },
      { ok: true, results: controlResults },
    ]);
    if (!mutated[0].ok || !mutated[1].ok) throw new Error("Expected successful reversed-result mutant");
    expect(() => compareExactFinancialJson(json, evidence(mutated[0].results)))
      .toThrow("shadow arithmetic mismatch");
    for (const [input, results] of [[json, ordered], [control, mutated[1].results]] as const) {
      expect(compareExactFinancialJson(input, evidence(results))).toMatchObject({
        outcome: "shadow-comparison-matched", results,
        writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
      });
    }
  });

  it("detects a reused previous answer for a later valid instruction while preserving a control", () => {
    const anchor = '        return {"ok": True, "results": [instruction(step) for step in steps]}\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "previous-answer mutation anchor").toBe(1);
    const mutant = pieces.join(
      "        results = []\n" +
      "        for index, step in enumerate(steps):\n" +
      "            answer = instruction(step)\n" +
      "            results.append(results[-1] if index == 1 else answer)\n" +
      '        return {"ok": True, "results": results}\n',
    );
    const json = program([
      { op: "add", a: "2", b: "3" },
      { op: "multiply", a: "6", b: "7" },
      { op: "exact_divide", a: "-12", b: "3" },
    ]);
    const control = program([{ op: "add", a: "-1", b: "1" }]);
    // Distinct handwritten answers keep a stale value observable without
    // introducing an arithmetic failure, malformed decimal or missing result.
    const ordered = ["5", "42", "-4"];
    expect(oracle([json, control], { args: ["-I", "-B", "-c", source] })).toEqual([
      { ok: true, results: ordered },
      { ok: true, results: ["0"] },
    ]);
    const mutated = oracle([json, control], { args: ["-I", "-B", "-c", mutant] });
    // The real bounded transport admits the canonical, full-length wrong
    // verdict; only its second answer is stale, and the third is fresh again.
    expect(mutated).toEqual([
      { ok: true, results: ["5", "5", "-4"] },
      { ok: true, results: ["0"] },
    ]);
    if (!mutated[0].ok || !mutated[1].ok) throw new Error("Expected successful previous-answer mutant");
    expect(() => compareExactFinancialJson(json, evidence(mutated[0].results)))
      .toThrow(/^Exact financial shadow arithmetic mismatch$/);
    for (const [input, results] of [[json, ordered], [control, mutated[1].results]] as const) {
      expect(compareExactFinancialJson(input, evidence(results))).toMatchObject({
        outcome: "shadow-comparison-matched", results,
        writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
      });
    }
  });

  it("detects whole verdicts swapped between equal-length programs while preserving a third control", () => {
    const anchor = '    print(json.dumps([evaluate(text) for text in programs], separators=(",", ":")))\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "swapped-program-verdict mutation anchor").toBe(1);
    const mutant = pieces.join(
      "    verdicts = [evaluate(text) for text in programs]\n" +
      "    verdicts[0], verdicts[1] = verdicts[1], verdicts[0]\n" +
      '    print(json.dumps(verdicts, separators=(",", ":")))\n',
    );
    const jsons = [
      program([{ op: "add", a: "2", b: "3" }, { op: "multiply", a: "6", b: "7" }]),
      program([{ op: "exact_divide", a: "-12", b: "3" },
        { op: "floor_ratio", a: "7", b: "10", denominator: "3" }]),
      program([{ op: "add", a: "-1", b: "1" }]),
    ];
    // Equal instruction counts let the two whole verdicts pass structural
    // validation at the wrong positions. Answers are handwritten literals,
    // not computed by either evaluator or copied from the baseline output.
    expect(jsons.map(json => JSON.parse(json).instructions.length)).toEqual([2, 2, 1]);
    const baseline = [
      { ok: true, results: ["5", "42"] },
      { ok: true, results: ["-4", "23"] },
      { ok: true, results: ["0"] },
    ];
    expect(oracle(jsons, { args: ["-I", "-B", "-c", source] })).toEqual(baseline);
    const mutated = oracle(jsons, { args: ["-I", "-B", "-c", mutant] });
    // Use the real bounded transport: malformed verdicts, a crash or blanket
    // rejection cannot substitute for admitting these exact wrong answers.
    expect(mutated).toEqual([
      { ok: true, results: ["-4", "23"] },
      { ok: true, results: ["5", "42"] },
      { ok: true, results: ["0"] },
    ]);
    for (const index of [0, 1]) {
      const verdict = mutated[index];
      if (!verdict.ok) throw new Error("Expected successful swapped-program verdict");
      expect(() => compareExactFinancialJson(jsons[index], evidence(verdict.results)))
        .toThrow(/^Exact financial shadow arithmetic mismatch$/);
    }
    const control = mutated[2];
    if (!control.ok) throw new Error("Expected successful unaffected control");
    for (const [index, results] of [
      [0, ["5", "42"]], [1, ["-4", "23"]], [2, control.results],
    ] as const) {
      expect(compareExactFinancialJson(jsons[index], evidence([...results]))).toMatchObject({
        outcome: "shadow-comparison-matched", results,
        writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
      });
    }
  });

  it("detects sorted successful answers while preserving an already-sorted multi-instruction control", () => {
    const anchor = '        return {"ok": True, "results": [instruction(step) for step in steps]}\n';
    const pieces = source.split(anchor);
    expect(pieces.length - 1, "sorted-result mutation anchor").toBe(1);
    const mutant = pieces.join(
      '        return {"ok": True, "results": sorted(instruction(step) for step in steps)}\n',
    );
    // Inert mixed-sign, mixed-width literals distinguish lexicographic sorting
    // from both instruction order and reversal; neither evaluator supplies them.
    const json = program([
      { op: "add", a: "-2", b: "0" },
      { op: "add", a: "10", b: "0" },
      { op: "add", a: "-11", b: "0" },
      { op: "add", a: "2", b: "0" },
    ]);
    const ordered = ["-2", "10", "-11", "2"];
    const sorted = ["-11", "-2", "10", "2"];
    const reversed = ["2", "-11", "10", "-2"];
    expect(sorted).not.toEqual(ordered);
    expect(sorted).not.toEqual(reversed);
    const control = program([
      { op: "add", a: "-11", b: "0" },
      { op: "add", a: "-2", b: "0" },
      { op: "add", a: "10", b: "0" },
      { op: "add", a: "2", b: "0" },
    ]);
    expect(oracle([json, control], { args: ["-I", "-B", "-c", source] })).toEqual([
      { ok: true, results: ordered },
      { ok: true, results: sorted },
    ]);
    const mutated = oracle([json, control], { args: ["-I", "-B", "-c", mutant] });
    // Full-length successful output must reach the shadow comparison: a crash,
    // blanket rejection or malformed transport response is not a mutation kill.
    expect(mutated).toEqual([
      { ok: true, results: sorted },
      { ok: true, results: sorted },
    ]);
    if (!mutated[0].ok || !mutated[1].ok) throw new Error("Expected successful sorted-result mutant");
    expect(() => compareExactFinancialJson(json, evidence(mutated[0].results)))
      .toThrow("shadow arithmetic mismatch");
    for (const [input, results] of [[json, ordered], [control, mutated[1].results]] as const) {
      expect(compareExactFinancialJson(input, evidence(results))).toMatchObject({
        outcome: "shadow-comparison-matched", results,
        writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
      });
    }
  });

  it.each(mutations)("detects $label using the existing corpus", mutation => {
    const pieces = source.split(mutation.from);
    // Source drift must fail explicitly, never silently run an unchanged copy.
    expect(pieces.length - 1, `mutation anchor: ${mutation.label}`).toBe(mutation.occurrences);
    const mutated = oracle(jsons, { args: ["-I", "-B", "-c", pieces.join(mutation.to)] });
    const differences = cases.filter((_, index) =>
      JSON.stringify(mutated[index]) !== JSON.stringify(verdicts[index]));
    expect(differences.length, "a live mutant must not survive the corpus").toBeGreaterThan(0);

    for (const witness of mutation.witnesses) {
      const index = cases.findIndex(row => row.label === witness.label);
      expect(index, `missing corpus witness: ${witness.label}`).toBeGreaterThanOrEqual(0);
      expect(verdicts[index], witness.label).toEqual(witness.expected);
      // A crash, blanket rejection or unrelated mismatch is not a mutation kill.
      expect(mutated[index], witness.label).toEqual(witness.wrong);
      expect(differences).toContain(cases[index]);
      if (witness.expected.ok) {
        if (!witness.wrong.ok) throw new Error("Expected an arithmetic-answer mutant");
        expect(() => compareExactFinancialJson(cases[index].json, evidence(witness.wrong.results)))
          .toThrow("shadow arithmetic mismatch");
      } else {
        // Do not let out-of-range mutant evidence mask program rejection.
        expect(() => compareExactFinancialJson(cases[index].json, evidence(["0"])))
          .toThrow(/^(?!.*shadow arithmetic mismatch).+$/s);
      }
    }
    // Correct arithmetic still succeeds: the mutant is not merely broken.
    for (const label of ["canonical zero", "positive storage endpoint", "exact negative floor", "below half", "first redemption"]) {
      const index = cases.findIndex(row => row.label === `handwritten: ${label}`);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(mutated[index], `unchanged control: ${label}`).toEqual(verdicts[index]);
    }
    // Fusion must still leave an exactly divisible bundle and the standalone
    // collapsed fraction intact; neither a crash nor changing every ratio counts.
    for (const [label, results] of [
      ["bundle exact-stage control", ["66000000", "44000000"]],
      ["bundle collapsed fraction control", ["0"]],
    ] as const) {
      const index = cases.findIndex(row => row.label === label);
      expect(index, `missing control: ${label}`).toBeGreaterThanOrEqual(0);
      expect(verdicts[index], label).toEqual({ ok: true, results });
      expect(mutated[index], `unchanged control: ${label}`).toEqual({ ok: true, results });
    }
  });
});

describe("separately implemented, test-only exact numeric oracle", () => {
  it("agrees with every existing handwritten decimal answer", () => {
    handwritten.forEach(([label, , expected], index) => {
      expect(verdicts[index], label).toEqual({ ok: true, results: [expected] });
    });
  });
  it("independently rejects every existing handwritten arithmetic rejection", () => {
    expect(verdicts.slice(handwritten.length, handwritten.length + handwrittenRejections.length))
      .toEqual(handwrittenRejections.map(() => ({ ok: false })));
  });
  it.each(cases.map((row, index) => ({ ...row, verdict: verdicts[index] })))("$label", ({ json, verdict }) => {
    if (verdict.ok) {
      expect(compareExactFinancialJson(json, evidence(verdict.results))).toMatchObject({
        outcome: "shadow-comparison-matched", results: verdict.results,
        writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
      });
    } else {
      // Valid, bounded expectations ensure the kernel must reject the program,
      // not just disagree with placeholder answers or reject expected JSON.
      let error: unknown;
      try { compareExactFinancialJson(json, evidence(["0"])); } catch (caught) { error = caught; }
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain("shadow arithmetic mismatch");
    }
  });
  it("conserves the total across cumulative-floor partitions, including the final remainder", () => {
    for (const { jsons, whole } of splitGroups) {
      const sum = jsons.reduce((total, json) => total + BigInt(accepted(json)[0]), 0n);
      expect(sum.toString()).toBe(accepted(whole)[0]);
    }
  });
  it("rejects altered and reordered oracle answers instead of merely accepting valid programs", () => {
    const json = program(handwritten.slice(0, 12).map(row => row[1]));
    const expected = accepted(json);
    for (const delta of [-1n, 1n]) {
      const changed = [...expected];
      changed[0] = String(BigInt(changed[0]) + delta);
      expect(() => compareExactFinancialJson(json, evidence(changed))).toThrow("shadow arithmetic mismatch");
    }
    expect(() => compareExactFinancialJson(json, evidence([...expected].reverse()))).toThrow("shadow arithmetic mismatch");
    expect(() => compareExactFinancialJson(json, evidence(expected.slice(1)))).toThrow("shadow arithmetic mismatch");
  });
  it("keeps two-stage half-up distinct from collapsing the fractions", () => {
    for (const [json, results] of [
      [stagedBundle, ["1", "1"]],
      [collapsedBundle, ["0"]],
      [exactBundle, ["66000000", "44000000"]],
    ] as const) {
      expect(byJson.get(json)).toEqual({ ok: true, results });
      expect(compareExactFinancialJson(json, evidence([...results]))).toMatchObject({
        outcome: "shadow-comparison-matched", results,
        writesPerformed: 0, financialCapabilities: false, wlsAuthoredExecution: false, independentlyAuthenticated: false,
      });
    }
  });
  it("keeps the Python oracle import-free of production code and financial capabilities", () => {
    const source = readFileSync("scripts/fixtures/wls-fin-exact-oracle.py", "utf8");
    expect(source.match(/^(?:import|from) .+$/gm)).toEqual(["import json", "import sys"]);
    expect(source).not.toMatch(/\b(?:eval|exec|open|__import__|float)\s*\(/);
    expect(source).not.toContain("shared/wls-fin-exact");
    expect(cases.length).toBeGreaterThan(3000);
    expect(verdicts.some(row => row.ok)).toBe(true);
    expect(verdicts.some(row => !row.ok)).toBe(true);
  });
});

describe("numeric checker subprocess failures cannot become passing or skipped tests", () => {
  // A one-instruction program, a malformed program and a two-instruction
  // program, so result counts are checked against each program separately.
  const expected = [{ ok: true, results: ["3"] }, { ok: false }, { ok: true, results: ["3", "4"] }];
  const input = [program([{ op: "add", a: "1", b: "2" }]), "{",
    program([{ op: "add", a: "1", b: "2" }, { op: "add", a: "2", b: "2" }])];
  const valid = JSON.stringify(expected);
  // Correctly sized, syntactically valid JSON arrays whose verdict fields break
  // the checker response schema. Each replaces one row of an otherwise valid
  // answer, so only the invalid field can explain the explicit failure.
  const accept = (results: unknown) => [{ ok: true, results }, expected[1], expected[2]];
  const acceptPair = (results: unknown) => [expected[0], expected[1], { ok: true, results }];
  const malformedVerdicts: { name: string; rows: unknown[] }[] = [
    { name: "null accepted row", rows: [null, expected[1], expected[2]] },
    { name: "null rejected row", rows: [expected[0], null, expected[2]] },
    { name: "number row", rows: [3, expected[1], expected[2]] },
    { name: "string row", rows: [expected[0], "ok", expected[2]] },
    { name: "boolean row", rows: [true, expected[1], expected[2]] },
    { name: "array row", rows: [["3"], expected[1], expected[2]] },
    { name: "empty object row", rows: [expected[0], {}, expected[2]] },
    { name: "missing ok with results", rows: [{ results: ["3"] }, expected[1], expected[2]] },
    { name: "string ok", rows: [{ ok: "true", results: ["3"] }, expected[1], expected[2]] },
    { name: "numeric ok", rows: [{ ok: 1, results: ["3"] }, expected[1], expected[2]] },
    { name: "null ok", rows: [expected[0], { ok: null }, expected[2]] },
    { name: "string false ok", rows: [expected[0], { ok: "false" }, expected[2]] },
    { name: "accepted without results", rows: [{ ok: true }, expected[1], expected[2]] },
    { name: "accepted null results", rows: accept(null) },
    { name: "accepted string results", rows: accept("3") },
    { name: "accepted object results", rows: accept({ 0: "3", length: 1 }) },
    { name: "accepted numeric result", rows: accept([3]) },
    { name: "accepted null result", rows: accept([null]) },
    { name: "accepted boolean result", rows: accept([true]) },
    { name: "accepted nested result", rows: accept([["3"]]) },
    { name: "accepted later non-string result", rows: acceptPair(["3", 4]) },
    ...["", "03", "-0", "+3", "3.0", "3e0", " 3", "3 ", "3\n", "-", "0x3", "１", "٣", "∞"]
      .map(result => ({ name: `noncanonical decimal ${JSON.stringify(result)}`, rows: accept([result]) })),
    { name: "rejected with empty results", rows: [expected[0], { ok: false, results: [] }, expected[2]] },
    { name: "rejected with answers", rows: [expected[0], { ok: false, results: ["3"] }, expected[2]] },
    { name: "rejected with null results", rows: [expected[0], { ok: false, results: null }, expected[2]] },
    // Result counts must equal each program's own instruction count, and the
    // verdict object must carry no unknown keys.
    { name: "accepted empty results", rows: accept([]) },
    { name: "accepted empty results for two instructions", rows: acceptPair([]) },
    { name: "accepted extra result", rows: accept(["3", "3"]) },
    { name: "accepted missing result for two instructions", rows: acceptPair(["3"]) },
    { name: "accepted extra result for two instructions", rows: acceptPair(["3", "4", "4"]) },
    { name: "accepted results swapped between programs", rows: [expected[2], expected[1], expected[0]] },
    { name: "accepted verdict for malformed program", rows: [expected[0], { ok: true, results: ["3"] }, expected[2]] },
    { name: "accepted empty verdict for malformed program", rows: [expected[0], { ok: true, results: [] }, expected[2]] },
    { name: "accepted unknown key", rows: [{ ...expected[0], verified: true }, expected[1], expected[2]] },
    { name: "accepted unknown __proto__ key", rows: [expected[0], expected[1],
      JSON.parse('{"ok":true,"results":["3","4"],"__proto__":{}}')] },
    { name: "rejected unknown key", rows: [expected[0], { ok: false, reason: "syntax" }, expected[2]] },
  ];
  // Each disposable script emits inert, handwritten transport data only. The
  // apparently valid output on failure paths catches wrappers that parse first
  // and ignore exit status, stderr, the deadline or the output budget.
  const controls = [
    { name: "unavailable interpreter", source: "", missing: true, error: /ENOENT/ },
    { name: "nonzero exit with valid answers", source:
      `process.stdout.write(${JSON.stringify(valid)}); process.exitCode = 23;`, error: /exit 23/ },
    { name: "malformed JSON", source: `process.stdout.write("not JSON");`, error: /invalid JSON/ },
    { name: "truncated JSON", source:
      `process.stdout.write(${JSON.stringify(valid.slice(0, -1))});`, error: /invalid JSON/ },
    { name: "too few verdicts", source:
      `process.stdout.write(${JSON.stringify(JSON.stringify(expected.slice(0, 1)))});`,
      error: /Malformed numeric oracle output/ },
    { name: "too many verdicts", source:
      `process.stdout.write(${JSON.stringify(JSON.stringify([...expected, { ok: false }]))});`,
      error: /Malformed numeric oracle output/ },
    { name: "stderr with valid answers", source:
      `process.stdout.write(${JSON.stringify(valid)}); process.stderr.write("checker warning");`,
      error: /checker warning/ },
    { name: "deadline after valid answers", source:
      `process.stdout.write(${JSON.stringify(valid)}); setInterval(() => {}, 1000);`,
      timeout: 1000, error: /ETIMEDOUT/ },
    { name: "stdout overflow after valid answers", source:
      `process.stdout.write(${JSON.stringify(valid)} + " ".repeat(65536));`,
      maxBuffer: 1024, error: /ENOBUFS/ },
    { name: "stderr overflow with valid answers", source:
      `process.stdout.write(${JSON.stringify(valid)}); process.stderr.write("x".repeat(65536));`,
      maxBuffer: 1024, error: /ENOBUFS/ },
    ...malformedVerdicts.map(({ name, rows }) => ({ name: `schema: ${name}`,
      source: `process.stdout.write(${JSON.stringify(JSON.stringify(rows))});`,
      error: /Malformed numeric oracle output/ })),
  ];
  type Assertion = { title: string; status: string; failureMessages: string[] };
  let assertions: Assertion[];

  beforeAll(() => {
    // Under the workspace for Vitest module resolution; always removed, even on
    // failed assertions. No production modules, setup hooks or service env in
    // the nested run. Only the actual transport and local checker processes.
    const directory = mkdtempSync(resolve("scripts/fixtures/.numeric-checker-"));
    try {
      const tests = controls.map((control, index) => {
        const script = join(directory, `${index}.cjs`);
        writeFileSync(script, control.source);
        return `it(${JSON.stringify(control.name)}, () => {
          expect(oracle(input, ${JSON.stringify({
            command: control.missing ? join(directory, "absent-interpreter") : process.execPath,
            args: [script], timeout: control.timeout, maxBuffer: control.maxBuffer,
          })})).toEqual(expected);
        });`;
      });
      const entry = join(directory, "boundary.test.ts");
      writeFileSync(entry, `
        import { it, expect } from "vitest";
        import { oracle } from ${JSON.stringify(resolve("scripts/fixtures/wls-fin-exact-oracle-transport.ts"))};
        const input = ${JSON.stringify(input)};
        const expected = ${JSON.stringify(expected)};
        it("real bounded Python baseline", () => {
          expect(oracle(input)).toEqual(expected);
        });
        ${tests.join("\n")}
      `);
      const config = join(directory, "vitest.config.mjs");
      writeFileSync(config, `export default { test: {
        include: [${JSON.stringify(entry)}], environment: "node",
        maxWorkers: 1, fileParallelism: false, testTimeout: 20000,
      } };`);
      const reportPath = join(directory, "report.json");
      const child = spawnSync(process.execPath, [
        resolve("node_modules/vitest/vitest.mjs"), "run", "--config", config,
        "--reporter=json", "--outputFile", reportPath,
      ], {
        encoding: "utf8", timeout: 45000, maxBuffer: 2 * 1024 * 1024,
        env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, CI: "1" },
      });
      expect(child.error, child.stderr).toBeUndefined();
      expect(child.signal, child.stderr).toBeNull();
      expect(child.status, child.stdout + child.stderr).toBe(1);
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      expect(report.success).toBe(false);
      expect(report.numTotalTests).toBe(controls.length + 1);
      expect(report.numPassedTests).toBe(1);
      expect(report.numFailedTests).toBe(controls.length);
      expect(report.numPendingTests).toBe(0);
      expect(report.numTodoTests).toBe(0);
      assertions = report.testResults.flatMap((suite: { assertionResults: Assertion[] }) => suite.assertionResults);
      expect(assertions).toHaveLength(controls.length + 1);
      expect(assertions.find(row => row.title === "real bounded Python baseline"))
        .toMatchObject({ status: "passed", failureMessages: [] });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 60000);

  it.each(controls)("$name is an explicit test failure, never a skip or fallback", ({ name, error }) => {
    const matches = assertions.filter(row => row.title === name);
    expect(matches).toHaveLength(1);
    expect(matches[0].status).toBe("failed");
    expect(matches[0].failureMessages.join("\n")).toMatch(error);
    expect(matches[0].failureMessages.join("\n")).not.toMatch(/AssertionError|expected .*to deeply equal/);
  });

  it("sizes every schema control correctly so only invalid verdict fields can fail it", () => {
    expect(malformedVerdicts.length).toBeGreaterThan(30);
    expect(new Set(malformedVerdicts.map(row => row.name)).size).toBe(malformedVerdicts.length);
    for (const { name, rows } of malformedVerdicts) {
      expect(rows, name).toHaveLength(input.length);
      // Round-trips unchanged, so the transport sees exactly this handwritten array.
      expect(JSON.parse(JSON.stringify(rows)), name).toEqual(rows);
    }
  });

  it("keeps the shared checker transport independent of production answers", () => {
    const source = readFileSync("scripts/fixtures/wls-fin-exact-oracle-transport.ts", "utf8");
    expect(source.match(/^import .+$/gm)).toEqual(['import { spawnSync } from "node:child_process";']);
    expect(source).not.toMatch(/\b(?:compareExactFinancialJson|evaluateExactFinancialJson|skip|todo)\s*\(/);
  });
});
