import { describe, expect, it } from "vitest";
import pins from "../shared/wls-stage1-conformance.json";
import { type BuildProfile } from "../shared/wls-build-contract";
import { prepareBuild } from "../shared/wls-build-launch";
import { executePortableBuild } from "../shared/wls-portable-replay";
import {
  STRICT_CORE_IMPORT, prepareStrictPortableCoreBuild, validateStrictPortableCoreBuild,
} from "../shared/wls-strict-core-import";

const profile = "WLS-CORE/1";
const literal = (value: unknown) => ({ kind: "literal", value });
const encode = (instructions: unknown[]) => JSON.stringify({ profile, instructions });
const hidden = (value: unknown, name = "x") => encode([
  { op: "JFALSE", value: literal(false), line: 2, target: 2 },
  { op: "SET", name, value, line: 3 },
  { op: "HALT", line: 4 },
]);

describe("prospective strict core import; retained readers unchanged", () => {
  it.each(pins.positive.filter(v => v.profile !== "WLS-PY/1"))("$id retains exact valid bytes", v => {
    expect(() => validateStrictPortableCoreBuild(v.program, v.profile as BuildProfile, STRICT_CORE_IMPORT)).not.toThrow();
    const prepared = prepareStrictPortableCoreBuild(v.profile as BuildProfile, v.source, STRICT_CORE_IMPORT);
    expect(prepared.program).toBe(v.program);
    expect(prepared.run()).toEqual({ cycles: v.cycles, result: v.result });
  });
  it.each(["", "WLS-CORE-STRICT-IMPORT/0", "WLS-CORE-STRICT-IMPORT/2"])("rejects unknown contract %j", version => {
    expect(() => validateStrictPortableCoreBuild("not JSON", profile, version)).toThrow(/strict core/);
    expect(() => prepareStrictPortableCoreBuild(profile, "", version)).toThrow(/strict core/);
  });
  it("does not expand profile dispatch or silently reinterpret historical word operators", () => {
    expect(() => validateStrictPortableCoreBuild("{}", "WLS-PY/1", STRICT_CORE_IMPORT)).toThrow();
    expect(() => validateStrictPortableCoreBuild("{}", "unknown" as BuildProfile, STRICT_CORE_IMPORT)).toThrow();
    const source = "WLS-CORE/1\nprint(false and missing)";
    const retained = prepareBuild(profile, source);
    expect(() => executePortableBuild(retained.program, profile)).toThrow();
    const prospective = prepareStrictPortableCoreBuild(profile, source, STRICT_CORE_IMPORT);
    expect(prospective.program).not.toBe(retained.program);
    expect(executePortableBuild(prospective.program, profile).result.output).toEqual(["false"]);
    expect(prepareBuild(profile, source).program).toBe(retained.program);
  });
  it("rejects dead unsafe integer literals without changing old admission", () => {
    const program = hidden(literal(9007199254740992));
    expect(executePortableBuild(program, profile)).toEqual({ cycles: 3, result: { output: [], returned: null } });
    expect(() => validateStrictPortableCoreBuild(program, profile, STRICT_CORE_IMPORT)).toThrow(/strict core/);
  });
  it.each(["has space", "1leading", "a-b", "a.b", "", "constructor", "__proto__", "x\n", "x\r", "x\u2028", "x\u2029"])("rejects non-source/forbidden name %j", name => {
    expect(() => validateStrictPortableCoreBuild(hidden(literal(1), name), profile, STRICT_CORE_IMPORT)).toThrow();
  });
  it("retains legacy acceptance of non-source dead names", () => {
    expect(() => executePortableBuild(hidden(literal(1), "has space"), profile)).not.toThrow();
  });
  it.each([
    { kind: "literal", value: 1, extra: false },
    { kind: "literal", value: 1, left: { kind: "literal", value: 2 } },
    { value: 1, kind: "literal" },
  ])("rejects irrelevant or reordered expression keys", value => {
    const program = hidden(value);
    expect(() => executePortableBuild(program, profile)).not.toThrow();
    expect(() => validateStrictPortableCoreBuild(program, profile, STRICT_CORE_IMPORT)).toThrow();
  });
  it("rejects irrelevant instruction keys, including unreachable code", () => {
    const code = JSON.parse(hidden(literal(1)));
    code.instructions[1].params = [];
    const program = JSON.stringify(code);
    expect(() => executePortableBuild(program, profile)).not.toThrow();
    expect(() => validateStrictPortableCoreBuild(program, profile, STRICT_CORE_IMPORT)).toThrow();
  });
  it("applies the source parameter ceiling without tightening retained imports", () => {
    const params = Array.from({ length: 65 }, (_, i) => `p${i}`);
    const program = encode([
      { op: "DEFINE", name: "f", params, line: 2, agent: false, target: 3 },
      { op: "RETURN", value: literal(null), line: 3 },
      { op: "RETURN", value: literal(null), line: 2 },
      { op: "EVAL", value: literal(1), line: 4 },
      { op: "HALT", line: 4 },
    ]);
    expect(() => executePortableBuild(program, profile)).not.toThrow();
    expect(() => validateStrictPortableCoreBuild(program, profile, STRICT_CORE_IMPORT)).toThrow();
  });
  it("preserves capability denial in unreachable expressions", () => {
    const forbidden = { kind: "call", target: { kind: "name", name: "fetch" }, args: [] };
    expect(() => validateStrictPortableCoreBuild(hidden(forbidden), profile, STRICT_CORE_IMPORT)).toThrow();
    expect(() => prepareStrictPortableCoreBuild(profile, "WLS-CORE/1\nresonate when false {\nwallet.send(1)\n}", STRICT_CORE_IMPORT)).toThrow();
  });
  it("admits source Unicode identifiers without normalising their bytes", () => {
    const source = "WLS-CORE/1\nchannel α := 7\nprint(α)";
    const prepared = prepareStrictPortableCoreBuild(profile, source, STRICT_CORE_IMPORT);
    expect(prepared.program).toContain("α");
    expect(prepared.run().result.output).toEqual(["7"]);
  });
  it("does not execute during admission", () => {
    const prepared = prepareStrictPortableCoreBuild(profile, "WLS-CORE/1\nprint(1 / 0)", STRICT_CORE_IMPORT);
    expect(prepared.importCompatibility).toBe(STRICT_CORE_IMPORT);
    expect(() => prepared.run()).toThrow();
  });
});
