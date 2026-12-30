import { describe, expect, it } from "vitest";
import {
  prepareBuild, preparePortableCoreBuild, PORTABLE_CORE_SOURCE_COMPATIBILITY as version,
} from "../shared/wls-build-launch";
import { executePortableBuild, validatePortableCoreBuild } from "../shared/wls-portable-replay";
import { type BuildProfile } from "../shared/wls-build-contract";

// Independent assertions: no parser, compiler, VM or production encoder constructs
// these expected trees. Charging: EVAL + print call + binary + left [+ right] + HALT.
const literal = (value: unknown) => ({ kind: "literal", value });
const name = (value: string) => ({ kind: "name", name: value });
const binary = (op: string, left: unknown, right: unknown) => ({ kind: "binary", op, left, right });
const vectors = [
  { text: "false and missing", expr: binary("&&", literal(false), name("missing")), output: "false", cycles: 5 },
  { text: "0 and missing", expr: binary("&&", literal(0), name("missing")), output: "0", cycles: 5 },
  { text: '"" and missing', expr: binary("&&", literal(""), name("missing")), output: '""', cycles: 5 },
  { text: "null and missing", expr: binary("&&", literal(null), name("missing")), output: "null", cycles: 5 },
  { text: '"left" or missing', expr: binary("||", literal("left"), name("missing")), output: '"left"', cycles: 5 },
  { text: "true and 7", expr: binary("&&", literal(true), literal(7)), output: "7", cycles: 6 },
  { text: 'false or "right"', expr: binary("||", literal(false), literal("right")), output: '"right"', cycles: 6 },
  { text: '1 or 0 and missing', expr: binary("||", literal(1), binary("&&", literal(0), name("missing"))), output: "1", cycles: 5 },
  { text: "false and missing or 9", expr: binary("||", binary("&&", literal(false), name("missing")), literal(9)), output: "9", cycles: 7 },
  { text: "false && missing or 8", expr: binary("||", binary("&&", literal(false), name("missing")), literal(8)), output: "8", cycles: 7 },
  { text: 'false or "and or && ||"', expr: binary("||", literal(false), literal("and or && ||")), output: '"and or && ||"', cycles: 6 },
];
const profiles = ["WLS-CORE/1", "WLS-CORE-LAUNCH/2"] as const;
const programFor = (profile: string, expr: unknown) => JSON.stringify({
  profile,
  instructions: [
    { op: "EVAL", value: { kind: "call", target: name("print"), args: [expr] }, line: 2 },
    { op: "HALT", line: 2 },
  ],
});

describe.each(profiles)("%s prospective portable source compatibility", profile => {
  it.each(vectors)("$text: exact independent bytes, result and cycles", v => {
    const prepared = preparePortableCoreBuild(profile, `${profile}\nprint(${v.text})`, version);
    const expected = { cycles: v.cycles, result: { output: [v.output], returned: null } };
    const bytes = programFor(profile, v.expr);
    expect(prepared.sourceCompatibility).toBe(version);
    expect(prepared.program).toBe(bytes);
    expect(prepared.run()).toEqual(expected);
    expect(executePortableBuild(bytes, profile)).toEqual(expected);
  });

  it("leaves legacy bytes and imported word-operator rejection unchanged", () => {
    const legacy = prepareBuild(profile, `${profile}\nprint(false and missing)`);
    const bytes = programFor(profile, binary("and", literal(false), name("missing")));
    expect(legacy.program).toBe(bytes);
    expect(legacy.run()).toEqual({ cycles: 5, result: { output: ["false"], returned: null } });
    expect(() => executePortableBuild(bytes, profile)).toThrow(/invalid portable/);
    expect(() => executePortableBuild(programFor(profile, binary("or", literal(true), name("missing"))), profile))
      .toThrow(/invalid portable/);
  });

  it("changes no non-operator names, comments, Unicode, lines or strings", () => {
    const source = `${profile}\nchannel and := "or and 😀"\n# and or\nprint(and)`;
    const prepared = preparePortableCoreBuild(profile, source, version);
    expect(prepared.program).toBe(prepareBuild(profile, source).program);
    expect(prepared.run()).toEqual({ cycles: 6, result: { output: ['"or and 😀"'], returned: null } });
    expect(executePortableBuild(prepared.program, profile)).toEqual(prepared.run());
  });

  it("reviews and lowers noncalled fields and skipped branches too", () => {
    const source = `${profile}\nfield choose(x) {\ncollapse(x or 6)\n}\nresonate when false and missing {\nprint(true or missing)\n}\nprint(choose(0))`;
    const prepared = preparePortableCoreBuild(profile, source, version);
    const parsed = JSON.parse(prepared.program);
    expect(parsed.instructions[1].value).toEqual(binary("||", name("x"), literal(6)));
    expect(parsed.instructions[3].value).toEqual(binary("&&", literal(false), name("missing")));
    expect(parsed.instructions[4].value.args[0]).toEqual(binary("||", literal(true), name("missing")));
    expect(executePortableBuild(prepared.program, profile)).toEqual(prepared.run());
    expect(prepared.run().result).toEqual({ output: ["Field defined: choose(x) — body awaits invocation", "6"], returned: null });
  });

  it.each([
    "false and transfer_sats(1)", "true or fetch(1)", "false and storage.write(1)",
    "false and spectral_ledger.record(1)", "true or observe(1)",
  ])("still denies dead privileged calls: %s", expression => {
    expect(() => preparePortableCoreBuild(profile, `${profile}\nprint(${expression})`, version))
      .toThrow(/effect-free/);
    const target = expression.includes("storage") ? { kind: "member", base: name("storage"), name: "write" } :
      expression.includes("spectral_ledger") ? { kind: "member", base: name("spectral_ledger"), name: "record" } :
      name(expression.match(/(?:and|or) (\w+)/)![1]);
    const expr = binary("&&", literal(false), { kind: "call", target, args: [literal(1)] });
    expect(() => executePortableBuild(programFor(profile, expr), profile)).toThrow(/invalid portable/);
  });

  it.each([
    'agent secret() {\ncollapse(1)\n}\nprint(false and missing)',
    'field secret() {\nfetch(1)\n}\nprint(false and missing)',
    'entangle("a", "b")\nprint(false and missing)',
    'print(false and |1⟩)',
    'print(false and constructor)',
  ])("rejects denied syntax even when not executed: %s", body => {
    expect(() => preparePortableCoreBuild(profile, `${profile}\n${body}`, version)).toThrow();
  });

  it.each(["true and missing", "false or missing", "true and (1 / 0)"])(
    "does not hide evaluated failures: %s", expression => {
      const prepared = preparePortableCoreBuild(profile, `${profile}\nprint(${expression})`, version);
      expect(() => prepared.run()).toThrow(/did not complete/);
      expect(() => executePortableBuild(prepared.program, profile)).toThrow(/invalid portable/);
    },
  );

  it("retains exact cycle, instruction, source and output limits", () => {
    // Each literal statement costs 2; a skipped boolean costs 3; HALT costs 1.
    const exact = `${profile}\n${"1\n".repeat(1022)}false and missing`;
    const prepared = preparePortableCoreBuild(profile, exact, version);
    expect(prepared.run().cycles).toBe(2048);
    expect(executePortableBuild(prepared.program, profile).cycles).toBe(2048);
    const excess = preparePortableCoreBuild(profile, exact + "\n1", version);
    expect(() => excess.run()).toThrow(/did not complete/);
    expect(() => executePortableBuild(excess.program, profile)).toThrow();
    expect(() => preparePortableCoreBuild(profile, `${profile}\n${"1\n".repeat(2048)}`, version)).toThrow(/instruction/);
    const cap = profile === "WLS-CORE/1" ? 65536 : 131072;
    expect(() => preparePortableCoreBuild(profile, `${profile}\n#${"x".repeat(cap)}`, version)).toThrow(/source|limit/);
    const outputSource = `${profile}\nchannel text := "${"x".repeat(4094)}"\n${"print(text)\n".repeat(16)}`;
    const output = preparePortableCoreBuild(profile, outputSource + "false and missing", version);
    expect(output.run().result.output.join("").length).toBe(65536);
    const tooMuch = preparePortableCoreBuild(profile, outputSource + "print(false and missing)", version);
    expect(() => tooMuch.run()).toThrow();
    expect(() => executePortableBuild(tooMuch.program, profile)).toThrow();
  });

  it("does not treat preparation validation as execution", () => {
    const prepared = preparePortableCoreBuild(profile, `${profile}\nprint(missing)`, version);
    expect(() => prepared.run()).toThrow();
    expect(() => validatePortableCoreBuild(prepared.program, profile)).not.toThrow();
  });

  it("preflights the importer's additional call-target node charges", () => {
    // Source review: 2047 * (call + binary + two operands) = 8188.
    // Import review additionally visits 2047 call targets, exceeding 8192.
    const source = `${profile}\n${"print(false and missing)\n".repeat(2047)}`;
    expect(() => prepareBuild(profile, source)).not.toThrow();
    expect(() => preparePortableCoreBuild(profile, source, version)).toThrow(/invalid portable/);
  });

  it("retains expression depth rejection in source and imported dead operands", () => {
    expect(() => preparePortableCoreBuild(profile, `${profile}\nprint(false and ${"!".repeat(65)}true)`, version)).toThrow(/nesting/);
    let deep: unknown = literal(true);
    for (let i = 0; i < 65; i++) deep = { kind: "unary", op: "!", value: deep };
    expect(() => executePortableBuild(programFor(profile, binary("&&", literal(false), deep)), profile)).toThrow();
  });

  it("keeps unrelated imported-IR acceptance and source fences distinct", () => {
    // Import names are historically banned-name checked, not identifier grammar checked.
    const imported = programFor(profile, binary("&&", literal(false), name("not an identifier")));
    expect(executePortableBuild(imported, profile)).toEqual({ cycles: 5, result: { output: ["false"], returned: null } });
    expect(() => preparePortableCoreBuild(profile, `${profile}\nprint(false and (not an identifier))`, version)).toThrow();
    // Unsafe dead literals historically pass import validation, but source rejects them.
    expect(executePortableBuild(programFor(profile, binary("&&", literal(false), literal(9007199254740992))), profile).cycles).toBe(5);
    expect(() => preparePortableCoreBuild(profile, `${profile}\nprint(false and 9007199254740992)`, version)).toThrow(/safe range/);
    expect(() => executePortableBuild(" " + imported, profile)).toThrow();
    expect(() => executePortableBuild(imported, "WLS-PY/1")).toThrow();
    const malformed = JSON.parse(programFor(profile, binary("&&", literal(false), name("missing"))));
    malformed.instructions[0].value.args[0].op = "xor";
    expect(() => executePortableBuild(JSON.stringify(malformed), profile)).toThrow();
    malformed.instructions[0].value.args[0] = name("__proto__");
    expect(() => executePortableBuild(JSON.stringify(malformed), profile)).toThrow(/Forbidden/);
  });
});

it("requires an explicit known source compatibility version and core profile", () => {
  expect(() => preparePortableCoreBuild("WLS-CORE/1", "WLS-CORE/1\n1", undefined as never)).toThrow(/version/);
  expect(() => preparePortableCoreBuild("WLS-CORE/1", "WLS-CORE/1\n1", "future" as never)).toThrow(/version/);
  expect(() => preparePortableCoreBuild("WLS-PY/1" as never, "print(1)", version)).toThrow(/core build profile/);
  expect(() => preparePortableCoreBuild("WLS-NOT/1" as never, "1", version)).toThrow(/core build profile/);
  expect(() => executePortableBuild(programFor("WLS-NOT/1", literal(1)), "WLS-NOT/1" as BuildProfile)).toThrow();
  expect(() => preparePortableCoreBuild("WLS-CORE-LAUNCH/2", "WLS-CORE/1\n1", version)).toThrow(/header/);
});

it("preflights the unchanged 256 KiB import limit, not the 512 KiB launch limit", () => {
  const source = "WLS-CORE-LAUNCH/2\n" + "print(1 + 2)\n".repeat(1400);
  const legacy = prepareBuild("WLS-CORE-LAUNCH/2", source);
  expect(Buffer.byteLength(legacy.program)).toBeGreaterThan(256 * 1024);
  expect(Buffer.byteLength(legacy.program)).toBeLessThan(512 * 1024);
  expect(() => preparePortableCoreBuild("WLS-CORE-LAUNCH/2", source, version)).toThrow(/invalid portable/);
});
