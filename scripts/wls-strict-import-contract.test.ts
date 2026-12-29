import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { validatePortableCoreBuild } from "../shared/wls-portable-replay";
import { BUILD_PROFILES } from "../shared/wls-build-contract";
import { STRICT_CORE_IMPORT as retainedVersion, validateStrictPortableCoreBuild as retainedStrict } from "../shared/wls-strict-core-import";
import {
  STRICT_CORE_IMPORT_V2 as STRICT_CORE_IMPORT,
  validateStrictPortableCoreBuildV2 as validateStrictPortableCoreBuild,
} from "../shared/wls-strict-core-import-v2";
import {
  lit, ref, expressionShapes, instructionShapes, halt, evalOne, codeWith, exprCode,
  definitionCode, malformedExpressions, validNames, invalidNames, forbiddenNames,
} from "./fixtures/wls-strict-import-contract";

// Wire bytes are assembled only from independently specified fixture data.
// No compile/prepare/run call is used to construct an input or an expectation.
describe.each(["WLS-CORE/1", "WLS-CORE-LAUNCH/2"] as const)("%s strict admission specification", profile => {
  const wire = (instructions: unknown[]) => JSON.stringify({ profile, instructions });
  const strict = (bytes: string) => validateStrictPortableCoreBuild(bytes, profile, STRICT_CORE_IMPORT);
  const legacy = (bytes: string) => validatePortableCoreBuild(bytes, profile);
  const extended = profile === "WLS-CORE-LAUNCH/2";

  it.each(expressionShapes)("admits hand-authored $kind expression", expression => {
    expect(() => strict(wire(exprCode(expression)))).not.toThrow();
  });
  it.each(instructionShapes)("admits hand-authored $op instruction", instruction => {
    expect(() => strict(wire(codeWith(instruction)))).not.toThrow();
  });
  it("rejects missing, irrelevant and reordered keys for every expression and opcode", () => {
    const cases = [
      ...expressionShapes.map(shape => ({ shape, code: exprCode })),
      ...instructionShapes.map(shape => ({ shape, code: codeWith })),
    ];
    for (const { shape, code } of cases) {
      const entries = Object.entries(shape);
      for (const [key] of entries) {
        const missing = Object.fromEntries(entries.filter(([k]) => k !== key));
        expect(() => strict(wire(code(missing))), `missing ${key} in ${JSON.stringify(shape)}`).toThrow();
      }
      const extra = { ...shape, extra: false };
      expect(() => strict(wire(code(extra)))).toThrow();
      // Each adjacent swap checks every key position, not only the discriminator.
      for (let i = 1; i < entries.length; i++) {
        const reordered = [...entries];
        [reordered[i - 1], reordered[i]] = [reordered[i], reordered[i - 1]];
        const bytes = wire(code(Object.fromEntries(reordered)));
        expect(() => legacy(bytes)).not.toThrow();
        expect(() => strict(bytes)).toThrow();
      }
    }
    // Unlike unknown keys, these irrelevant keys are historically allowed.
    for (const instruction of instructionShapes.filter(i => i.op !== "DEFINE")) {
      const bytes = wire(codeWith({ ...instruction, params: [] }));
      expect(() => legacy(bytes)).not.toThrow();
      expect(() => strict(bytes)).toThrow();
    }
    for (const expression of expressionShapes) {
      const bytes = wire(exprCode({ ...expression, extra: 1 }));
      expect(() => legacy(bytes)).not.toThrow();
      expect(() => strict(bytes)).toThrow();
    }
  });
  it.each(malformedExpressions)("$id rejects even as a dead operand", ({ expr, legacy: admitted }) => {
    const bytes = wire(exprCode({ kind: "binary", op: "&&", left: lit(false), right: expr }));
    if (admitted) expect(() => legacy(bytes)).not.toThrow();
    else expect(() => legacy(bytes)).toThrow();
    expect(() => strict(bytes)).toThrow();
  });
  it("checks identifier grammar at every name-bearing position", () => {
    const positions = (name: string) => [
      exprCode(ref(name)), exprCode({ kind: "member", base: ref("x"), name }),
      exprCode({ kind: "record", entries: [[name, lit(1)]] }),
      codeWith({ op: "SET", name, value: lit(1), line: 1 }),
      definitionCode([], name), definitionCode([name]),
    ];
    for (const name of validNames)
      for (const code of positions(name)) expect(() => strict(wire(code))).not.toThrow();
    for (const name of [...invalidNames, ...forbiddenNames])
      for (const code of positions(name)) {
        const bytes = wire(code);
        expect(() => strict(bytes), JSON.stringify(name)).toThrow();
        if (name && !forbiddenNames.includes(name)) expect(() => legacy(bytes)).not.toThrow();
        else expect(() => legacy(bytes)).toThrow();
      }
  });
  it("pins parameter uniqueness, type and both import ceilings", () => {
    const params = (length: number) => Array.from({ length }, (_, i) => `p${i}`);
    expect(() => strict(wire(definitionCode(params(64))))).not.toThrow();
    for (const n of [65, 8192]) {
      const bytes = wire(definitionCode(params(n)));
      expect(() => legacy(bytes)).not.toThrow();
      expect(() => strict(bytes)).toThrow();
    }
    for (const value of [params(8193), ["x", "x"], [1], null, "x"]) {
      expect(() => legacy(wire(definitionCode(value)))).toThrow();
      expect(() => strict(wire(definitionCode(value)))).toThrow();
    }
  });
  it("pins line, extended UTF-16 and numeric literal boundaries", () => {
    const lineCap = extended ? 131072 : 65536;
    expect(() => strict(wire([{ ...evalOne, line: lineCap }, halt]))).not.toThrow();
    const highLine = wire([{ ...evalOne, line: lineCap + 1 }, halt]);
    expect(() => legacy(highLine)).not.toThrow();
    expect(() => strict(highLine)).toThrow();
    for (const line of [0, -1, 1.5, "1", 9007199254740992])
      expect(() => strict(wire([{ ...evalOne, line }, halt]))).toThrow();
    for (const value of [null, false, true, "", 1.25, 9007199254740991, -9007199254740991])
      expect(() => strict(wire(exprCode(lit(value))))).not.toThrow();
    for (const [value, cap] of [["x", 128], ["𐐀", 128]] as const) {
      const exact = value.repeat(cap / value.length);
      expect(() => strict(wire(exprCode(ref(exact))))).not.toThrow();
      const over = wire(exprCode(ref(exact + "x")));
      expect(() => legacy(over)).not.toThrow();
      if (extended) expect(() => strict(over)).toThrow();
      else expect(() => strict(over)).not.toThrow();
    }
    expect(() => strict(wire(exprCode(lit("😀".repeat(2048)))))).not.toThrow();
    const over = wire(exprCode(lit("😀".repeat(2048) + "x")));
    expect(() => legacy(over)).not.toThrow();
    if (extended) expect(() => strict(over)).toThrow();
    else expect(() => strict(over)).not.toThrow();
  });
  it("retains field/target validity and does not invent structured-flow requirements", () => {
    for (const instruction of instructionShapes.filter(i => i.op !== "HALT")) {
      const bytes = wire(codeWith({ ...instruction, op: [instruction.op] }));
      expect(() => legacy(bytes)).not.toThrow();
      expect(() => retainedStrict(bytes, profile, retainedVersion)).not.toThrow();
      expect(() => strict(bytes)).toThrow();
    }
    for (const { expr } of malformedExpressions.filter(v => v.id.startsWith("array ") && v.id.endsWith("operator"))) {
      const bytes = wire(exprCode(expr));
      expect(() => retainedStrict(bytes, profile, retainedVersion)).not.toThrow();
      expect(() => strict(bytes)).toThrow();
    }
    for (const target of [-1, 0.5, 3, "2", null])
      expect(() => strict(wire([{ op: "NEXT", target, line: 1 }, evalOne, halt]))).toThrow();
    for (const target of [0, 1])
      expect(() => strict(wire([{ ...instructionShapes[0], target }, evalOne, halt]))).toThrow();
    for (const agent of [true, null, 0])
      expect(() => strict(wire([{ ...instructionShapes[0], agent }, evalOne, halt]))).toThrow();
    const definition = instructionShapes[0];
    expect(() => strict(wire([definition, definition, evalOne, halt]))).toThrow(); // overlap
    expect(() => strict(wire([definition, evalOne, { ...definition, target: 4 }, evalOne, halt]))).toThrow(); // duplicate
    expect(() => strict(wire(definitionCode([])))).not.toThrow(); // definitions only
    expect(() => strict(wire([halt, halt]))).not.toThrow(); // early HALT
    expect(() => strict(wire([{ op: "NEXT", target: 0, line: 1 }, halt]))).not.toThrow(); // runtime concern
    expect(() => strict(wire([evalOne, evalOne]))).toThrow(); // final HALT required
  });
  it("reviews static targets and uncalled fields without running", () => {
    for (const target of [ref("print"), ref("Ψ"), ...["wavelength", "energy", "band"].map(name =>
      ({ kind: "member", base: ref("physics"), name }))])
      expect(() => strict(wire(exprCode({ kind: "call", target, args: [] })))).not.toThrow(); // arity not admission
    const forwardCall = { op: "EVAL", value: { kind: "call", target: ref("f"), args: [] }, line: 1 };
    expect(() => strict(wire([forwardCall, { ...instructionShapes[0], params: [], target: 3 }, evalOne, halt]))).not.toThrow();
    const forbidden = { op: "EVAL", value: { kind: "call", target: ref("fetch"), args: [] }, line: 1 };
    expect(() => strict(wire([instructionShapes[0], forbidden, halt]))).toThrow();
    expect(() => strict(wire([{ op: "EFFECT", name: "transfer_sats", args: [], line: 1 }, halt]))).toThrow();
    expect(() => strict(wire(exprCode(ref("unresolved"))))).not.toThrow();
    expect(() => strict(wire(exprCode({ kind: "binary", op: "/", left: lit(1), right: lit(0) })))).not.toThrow();
    expect(() => strict(wire(exprCode({ kind: "record", entries: [["a", lit(1)], ["a", lit(2)]] })))).not.toThrow();
  });
  it("retains exact envelope and JSON-byte rules", () => {
    const bytes = wire(exprCode(lit(1)));
    for (const malformed of [
      " " + bytes, bytes + "\n", bytes.replace('"value":1', '"value":1e0'),
      bytes.replace('"value":1', '"value":1,"value":1'),
      bytes.replace('"value":1', '"value":-0'),
      JSON.stringify({ instructions: exprCode(lit(1)), profile }),
      JSON.stringify({ profile, instructions: exprCode(lit(1)), contract: STRICT_CORE_IMPORT }),
      JSON.stringify({ profile: "WLS-PY/1", instructions: exprCode(lit(1)) }),
      wire([]), wire([halt]), "{", "null",
    ]) {
      expect(() => legacy(malformed)).toThrow();
      expect(() => strict(malformed)).toThrow();
    }
  });
  it("retains byte, instruction, depth and aggregate node admission budgets", () => {
    const prefix = wire(exprCode(lit("")));
    const exact = wire(exprCode(lit("x".repeat(262144 - Buffer.byteLength(prefix)))));
    expect(Buffer.byteLength(exact)).toBe(262144);
    expect(() => legacy(exact)).not.toThrow();
    if (extended) expect(() => strict(exact)).toThrow(); // stricter string cap, not a wider payload budget
    else expect(() => strict(exact)).not.toThrow();
    expect(() => legacy(exact.replace('"value":"', '"value":"x'))).toThrow();
    expect(() => strict(exact.replace('"value":"', '"value":"x'))).toThrow();
    expect(() => strict(wire([...Array(2047).fill(evalOne), halt]))).not.toThrow();
    expect(() => strict(wire([...Array(2048).fill(evalOne), halt]))).toThrow();
    const nested = (depth: number) => {
      let value: unknown = lit(1);
      for (let i = 0; i < depth; i++) value = { kind: "unary", op: "!", value };
      return value;
    };
    expect(() => strict(wire(exprCode(nested(64))))).not.toThrow();
    expect(() => strict(wire(exprCode(nested(65))))).toThrow();
    // Call + static target + 8190 compact names = 8192, below the byte cap.
    const call = (n: number) => ({ kind: "call", target: ref("print"), args: Array.from({ length: n }, () => ref("a")) });
    expect(() => strict(wire(exprCode(call(8190))))).not.toThrow();
    expect(() => strict(wire(exprCode(call(8191))))).toThrow();
    expect(() => strict(wire([
      { op: "EVAL", value: call(4094), line: 1 },
      { op: "EVAL", value: call(4094), line: 1 }, halt,
    ]))).not.toThrow();
    expect(() => strict(wire([
      { op: "EVAL", value: call(4094), line: 1 },
      { op: "EVAL", value: call(4095), line: 1 }, halt,
    ]))).toThrow();
    // A member base is another visited node, not free static metadata.
    const memberCall = (n: number) => ({
      kind: "call", target: { kind: "member", base: ref("physics"), name: "band" },
      args: Array.from({ length: n }, () => ref("a")),
    });
    expect(() => strict(wire(exprCode(memberCall(8189))))).not.toThrow();
    expect(() => strict(wire(exprCode(memberCall(8190))))).toThrow();
  });
});

it("keeps strict selection out of historical profile dispatch and checks version before parsing", () => {
  // WLS-CORE-TEXT/1 is a separate opt-in profile with its own validator; strict import stays core-only.
  expect(BUILD_PROFILES).toEqual(["WLS-PY/1", "WLS-CORE/1", "WLS-CORE-LAUNCH/2", "WLS-CORE-TEXT/1"]);
  for (const contract of [undefined, "", "WLS-CORE-STRICT-IMPORT/1", "WLS-CORE-STRICT-IMPORT/3"])
    expect(() => validateStrictPortableCoreBuild("not JSON", "WLS-CORE/1", contract as string)).toThrow(/strict core/);
  for (const profile of ["WLS-PY/1", "WLS-CORE-TEXT/1", "unknown"])
    expect(() => validateStrictPortableCoreBuild("not JSON", profile as never, STRICT_CORE_IMPORT)).toThrow(/strict core/);
  const fixtures = readFileSync(new URL("./fixtures/wls-strict-import-contract.ts", import.meta.url), "utf8");
  expect(fixtures).not.toMatch(/^\s*import\b/m);
});
