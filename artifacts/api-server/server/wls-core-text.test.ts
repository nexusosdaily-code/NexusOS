import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  compileWlsCoreText, executeWlsCoreTextProgram, hasWlsCoreTextHeader, prepareWlsCoreTextBuild, runWlsCoreText,
  validateWlsCoreTextProgram, WLS_CORE_TEXT_PROFILE, WLS_TEXT_FUNCTION_NAMES,
} from "@shared/wls-core-text";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { prepareBuild } from "@shared/wls-build-launch";
import { prepareReviewedBuild } from "@shared/wls-build-preparation";
import { executePortableBuild, validatePortableCoreBuild } from "@shared/wls-portable-replay";
import { BUILD_PROFILES, TEXT_BUILD_PROFILE } from "@shared/wls-build-contract";
import { VM_MAX_CYCLES } from "@shared/vm-security";

const p = (body: string) => `WLS-CORE-TEXT/1\n${body}\n`;
function run(body: string) {
  const vm = runWlsCoreText(compileWlsCoreText(p(body)).core);
  return { result: vm.result, error: vm.error, cycles: vm.cycleCount, output: vm.output };
}
const value = (expr: string) => run(`collapse ${expr}`);
const lit = (s: string) => JSON.stringify(s);

describe("WLS-CORE-TEXT/1 text functions (expected values written by hand)", () => {
  it.each([
    ['text_length("hello")', 5],
    ['text_length("")', 0],
    ['text_length("😀")', 1],                     // one code point, two UTF-16 units
    ['text_length("e\\u0301")', 2],               // no normalisation
    ['text_length("\\ud800")', 1],                // lone surrogate counts as one
    ['text_codes("Kia", 0, 3)', [75, 105, 97]],
    ['text_codes("a😀b", 1, 3)', [0xd83d, 98]],   // astral character → its leading surrogate
    ['text_codes("abc", 1, 1)', []],
    ['text_code_sum("abc", 0, 3, 65536)', 294],
    ['text_code_sum("abc", 0, 3, 128)', 294],
    ['text_code_sum("é", 0, 1, 128)', 233 % 128],
    ['text_code_sum("😀", 0, 1, 50)', 0xd83d % 50],
    ['text_windows(0, 256)', []],
    ['text_windows(5, 2)', [0, 2, 4]],
    ['text_windows(4096, 256)', Array.from({ length: 16 }, (_, i) => i * 256)],
  ])("%s", (expr, expected) => {
    const r = value(expr);
    expect(r.error).toBeNull();
    expect(r.result).toEqual(expected);
  });

  it.each([
    ['text_length(5)', "text_length requires text"],
    ['text_length("a", "b")', "text_length requires 1 argument, received 2"],
    ['text_codes("abc", 0, 4)', "text_codes range 0..4 is outside 0..3"],
    ['text_codes("abc", 2, 1)', "text_codes range 2..1 is outside 0..3"],
    ['text_codes("abc", -1, 1)', "text_codes range -1..1 is outside 0..3"],
    ['text_codes("abc", 0.5, 1)', "text_codes requires a whole-number position"],
    [`text_codes(${lit("a".repeat(300))}, 0, 257)`, "text_codes reads at most 256 characters per call, requested 257"],
    ['text_code_sum("abc", 0, 3, 0)', "text_code_sum modulus must be at least 1"],
    ['text_code_sum("abc", 0, 3)', "text_code_sum requires 4 arguments, received 3"],
    ['text_windows(10, 0)', "text_windows size must be 1..256"],
    ['text_windows(10, 257)', "text_windows size must be 1..256"],
    ['text_windows(-1, 1)', "text_windows count must not be negative"],
    ['text_windows(257, 1)', "text_windows would give 257 windows; at most 256 are allowed"],
  ])("refuses %s", (expr, message) => {
    expect(value(expr).error).toBe(`Line 2: ${message}`);
  });

  it("counts text reads against the 2,048-cycle budget: one extra cycle per 16 characters", () => {
    const base = value('text_length("")').cycles;
    expect(value(`text_length(${lit("a".repeat(16))})`).cycles).toBe(base + 1);
    expect(value(`text_length(${lit("a".repeat(17))})`).cycles).toBe(base + 2);
    expect(value(`text_length(${lit("a".repeat(4096))})`).cycles).toBe(base + 256);
    const sum0 = value(`text_code_sum(${lit("a".repeat(256))}, 0, 0, 7)`).cycles;
    expect(value(`text_code_sum(${lit("a".repeat(256))}, 0, 256, 7)`).cycles).toBe(sum0 + 16);
    // The cache does not change the charge: reading the same text twice costs twice.
    const none = run(`s := ${lit("a".repeat(256))}\nx := 0\ncollapse x`).cycles;
    const once = run(`s := ${lit("a".repeat(256))}\nx := 0\nx := text_length(s)\ncollapse x`).cycles;
    const twice = run(`s := ${lit("a".repeat(256))}\nx := 0\nx := text_length(s)\nx := text_length(s)\ncollapse x`).cycles;
    expect(twice - once).toBe(once - none);
    expect(once - none).toBeGreaterThan(16);
  });

  it("cannot read past the cycle limit by looping", () => {
    const r = run(`s := ${lit("a".repeat(256))}\nt := 0\npropagate over text_windows(256, 1) {\nt := t + text_code_sum(s, 0, 256, 128)\n}\ncollapse t`);
    expect(r.error).toMatch(/2048-cycle safety limit/);
    expect(r.cycles).toBeLessThanOrEqual(VM_MAX_CYCLES);
  });

  it("is deterministic across runs", () => {
    const src = `s := ${lit("Kia ora 😀 ".repeat(40))}\nn := text_length(s)\nt := 0\npropagate over text_windows(n, 64) {\nstop := item + 64\nresonate when stop > n {\nstop := n\n}\nt := t + text_code_sum(s, item, stop, 128)\n}\ncollapse t`;
    expect(JSON.stringify(run(src))).toBe(JSON.stringify(run(src)));
  });
});

describe("WLS-CORE-TEXT/1 profile boundaries", () => {
  it("selects the profile only with the exact header", () => {
    expect(hasWlsCoreTextHeader("WLS-CORE-TEXT/1\ncollapse 1\n")).toBe(true);
    expect(hasWlsCoreTextHeader("WLS-CORE-TEXT/1\r\ncollapse 1\n")).toBe(true);
    expect(hasWlsCoreTextHeader(" WLS-CORE-TEXT/1\ncollapse 1\n")).toBe(false);
    expect(hasWlsCoreTextHeader("WLS-CORE/1\ncollapse 1\n")).toBe(false);
    expect(() => compileWlsCoreText("WLS-CORE/1\ncollapse 1\n")).toThrow(/exact header/);
    expect(() => compileWlsCoreText(p("collapse 1\nWLS-CORE/1"))).toThrow(/another profile marker/);
  });

  it("is a pure profile: effects, agents and host capabilities are refused", () => {
    expect(() => compileWlsCoreText(p('collapse wallet_send(1)'))).toThrow(/not supported by the pure WLS-CORE-TEXT\/1 profile/);
    expect(() => compileWlsCoreText(p('field f() {\ncollapse 1\n}'))).toThrow(/no top-level computation/);
    expect(() => compileWlsCoreText(p("x".repeat(70000)))).toThrow();
  });

  it("leaves WLS-CORE/1 unchanged: the text functions stay unconnected and WLS-CORE/1 launch refuses them", () => {
    for (const name of WLS_TEXT_FUNCTION_NAMES) {
      const vm = new WlsCoreExecution(compileWlsCore(`WLS-CORE/1\ncollapse ${name}("a")\n`)).run();
      expect(vm.error).toBe(`Line 2: WLS capability is not connected: ${name}`);
      expect(() => prepareBuild("WLS-CORE/1", `WLS-CORE/1\nprint(${name}("a"))\n`)).toThrow();
    }
    // A WLS-CORE-TEXT/1 header does not select the new profile in the WLS-CORE/1 launch path.
    expect(() => prepareBuild("WLS-CORE/1", p('print(text_length("a"))'))).toThrow();
    // Existing profiles keep their prepared bytes.
    const sample = "WLS-CORE/1\nprint(1 + 2)\n";
    expect(prepareReviewedBuild("WLS-CORE/1", sample).program).toBe(prepareBuild("WLS-CORE/1", sample).program);
  });

  it("records, validates and replays a program with the same result and cycles", () => {
    const src = p(`s := ${lit("Kia ora")}\nprint(text_code_sum(s, 0, text_length(s), 128))`);
    expect(BUILD_PROFILES).toContain(TEXT_BUILD_PROFILE);
    expect(WLS_CORE_TEXT_PROFILE).toBe(TEXT_BUILD_PROFILE);
    const prepared = prepareReviewedBuild(TEXT_BUILD_PROFILE, src);
    const local = prepared.run();
    expect(local.result.output).toEqual([String([..."Kia ora"].reduce((t, c) => t + c.charCodeAt(0) % 128, 0))]);
    expect(executePortableBuild(prepared.program, TEXT_BUILD_PROFILE)).toEqual(local);
    expect(executeWlsCoreTextProgram(prepared.program)).toEqual(local);
    // The profile must match the receipt claim in both directions.
    expect(() => executePortableBuild(prepared.program, "WLS-CORE/1")).toThrow();
    expect(() => validatePortableCoreBuild(prepared.program, TEXT_BUILD_PROFILE)).toThrow();
    const core1 = prepareBuild("WLS-CORE/1", "WLS-CORE/1\nprint(1)\n").program;
    expect(() => executePortableBuild(core1, TEXT_BUILD_PROFILE)).toThrow();
    // Source compatibility metadata applies only to the core launch profiles.
    expect(() => prepareReviewedBuild(TEXT_BUILD_PROFILE, src, "WLS-CORE-PORTABLE-SOURCE/1")).toThrow();
  });

  it("refuses tampered, non-canonical or impure recorded programs before running", () => {
    const { program } = prepareWlsCoreTextBuild(p('print(text_length("ab"))'));
    expect(() => validateWlsCoreTextProgram(program.replace('"profile":"WLS-CORE-TEXT/1",', '"profile":"WLS-CORE-TEXT/1", '))).toThrow();
    const parsed = JSON.parse(program);
    parsed.instructions[0].value.target = { kind: "name", name: "wallet_send" };
    expect(() => validateWlsCoreTextProgram(JSON.stringify(parsed))).toThrow();
    const effect = JSON.parse(program);
    effect.instructions.unshift({ op: "EFFECT", line: 1 });
    expect(() => validateWlsCoreTextProgram(JSON.stringify(effect))).toThrow();
    expect(() => validateWlsCoreTextProgram("not json")).toThrow();
  });

  it("does not edit the pinned Stage 1 language sources", () => {
    const pinned = JSON.parse(readFileSync("shared/wls-stage1-conformance.json", "utf8")).sources as Record<string, string>;
    for (const path of ["shared/wls-core-parser.ts", "shared/wls-core-runtime.ts", "shared/vm-security.ts"])
      expect(createHash("sha256").update(readFileSync(path)).digest("hex"), path).toBe(pinned[path]);
  });
});
