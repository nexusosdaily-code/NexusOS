import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { compileWlsCore2, hasWlsCore2Header, runWlsCore2, WLS_CORE2_FUNCTIONS, WLS_CORE2_PROFILE } from "@shared/wls-core2";
import { CORE2_VECTORS, CORE2_VECTOR_GLOBALS, type Core2Vector } from "@shared/wls-core2-vectors";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { prepareBuild } from "@shared/wls-build-launch";
import { executePortableBuild } from "@shared/wls-portable-replay";
import { VM_MAX_CYCLES } from "@shared/vm-security";

function outcome(v: Core2Vector) {
  try {
    const vm = runWlsCore2(compileWlsCore2(v.source), {
      globals: CORE2_VECTOR_GLOBALS[v.id], ...(v.field ? { invocation: { name: v.field, args: v.args! } } : {}),
    });
    return vm.error ? { error: vm.error, cycles: vm.cycleCount } : { result: vm.result, cycles: vm.cycleCount };
  } catch (e) { return { compileError: (e as Error).message }; }
}

describe("WLS-CORE/2 character functions", () => {
  it.each(CORE2_VECTORS.map(v => [v.id, v] as const))("vector %s matches its hand-written expectation", (_id, v) => {
    const got = outcome(v) as Record<string, unknown>;
    if (v.compileError !== undefined) expect(got).toEqual({ compileError: v.compileError });
    else if (v.error !== undefined) expect(got.error).toBe(v.error);
    else { expect(got.error).toBeUndefined(); expect(got.result).toEqual(v.result); }
  });

  it("is deterministic: repeated runs give identical results and cycle counts", () => {
    const first = JSON.stringify(CORE2_VECTORS.map(outcome));
    expect(JSON.stringify(CORE2_VECTORS.map(outcome))).toBe(first);
  });

  it("covers every character function with accepted and refused cases", () => {
    for (const name of Object.keys(WLS_CORE2_FUNCTIONS)) {
      expect(CORE2_VECTORS.some(v => v.source.includes(`${name}(`) && "result" in v), name).toBe(true);
      expect(CORE2_VECTORS.some(v => v.source.includes(`${name}(`) && v.error), name).toBe(true);
    }
  });

  it("leaves WLS-CORE/1 unchanged: the functions stay unconnected there", () => {
    for (const name of Object.keys(WLS_CORE2_FUNCTIONS)) {
      const vm = new WlsCoreExecution(compileWlsCore(`WLS-CORE/1\ncollapse ${name}("a")\n`)).run();
      expect(vm.error).toBe(`Line 2: WLS capability is not connected: ${name}`);
    }
    // A WLS-CORE/2 header does not select the new profile in the WLS-CORE/1 compiler.
    const vm = new WlsCoreExecution(compileWlsCore('WLS-CORE/2\ncollapse char_count("a")\n')).run();
    expect(vm.error).not.toBeNull();
  });

  it("does not edit the pinned Stage 1 language sources", () => {
    const pins = JSON.parse(readFileSync("shared/wls-stage1-conformance.json", "utf8")).sources as Record<string, string>;
    for (const file of ["shared/wls-core-parser.ts", "shared/wls-core-runtime.ts", "shared/vm-security.ts"])
      expect(createHash("sha256").update(readFileSync(file)).digest("hex"), file).toBe(pins[file]);
  });

  it("keeps the functions fixed: hosts cannot replace or shadow them", () => {
    expect(Object.isFrozen(WLS_CORE2_FUNCTIONS)).toBe(true);
    const program = compileWlsCore2('WLS-CORE/2\ncollapse char_count("abc")\n');
    expect(() => runWlsCore2(program, { capabilities: { char_count: () => 99 } })).toThrow(/conflicts/);
    expect(runWlsCore2(program, { capabilities: { other: () => 1 } }).result).toBe(3);
    expect(() => runWlsCore2({ profile: "WLS-CORE/1", core: program.core } as never)).toThrow(/WLS-CORE\/2/);
  });

  it("is local only: build, proof and replay paths refuse the profile", () => {
    const source = 'WLS-CORE/2\ncollapse char_count("a")\n';
    expect(hasWlsCore2Header(source)).toBe(true);
    expect(() => prepareBuild(WLS_CORE2_PROFILE as never, source)).toThrow();
    expect(() => executePortableBuild(JSON.stringify({ instructions: [], profile: WLS_CORE2_PROFILE }), WLS_CORE2_PROFILE as never)).toThrow();
  });

  it("handles 256 characters within the cycle limit and refuses more", () => {
    const program = compileWlsCore2('WLS-CORE/2\nfield total(t) {\nsum := 0\npropagate over chars(t) {\nsum := sum + utf16_unit(item, 0)\n}\ncollapse sum\n}\n');
    const vm = runWlsCore2(program, { invocation: { name: "total", args: ["😀".repeat(256)] } });
    expect(vm.error).toBeNull();
    expect(vm.result).toBe(55357 * 256);
    expect(vm.cycleCount).toBeLessThan(VM_MAX_CYCLES);
    expect(runWlsCore2(program, { invocation: { name: "total", args: ["x".repeat(257)] } }).error)
      .toBe("Line 4: chars accepts at most 256 characters, received 257");
  });
});
