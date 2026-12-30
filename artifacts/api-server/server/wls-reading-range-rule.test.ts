import { describe, expect, it } from "vitest";
import {
  READING_RANGE_RULE_IMPLEMENTATION, READING_RANGE_RULE_SOURCE, legacyReadingInRange, readingInRange,
  readingInWlsRange, runWlsReadingRange,
} from "@shared/wls-reading-range-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { LambdaStateMachine } from "../../nexusos/src/utils/lambda-state";

const MAX_CYCLES = 20;
const same = (nm: number) => runWlsReadingRange(nm).inRange === legacyReadingInRange(nm);
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const nextUp = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] += 1n; return b[0]; };
const nextDown = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] -= 1n; return b[0]; };

describe("Stage 3 migration 8 — Photonic Ledger 380–780 nm reading-range check", () => {
  it("routes to the WLS implementation", () => {
    expect(READING_RANGE_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rule at every thousandth of a nanometre from 370 to 790 nm", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 370000; i <= 790000; i++) {
      const nm = i / 1000;
      cases++; if (!same(nm)) mismatches++;
      if (i % 101 === 0) maxCycles = Math.max(maxCycles, runWlsReadingRange(nm).cycles);
    }
    expect(cases).toBe(420001);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches exactly at both limits and their nearest floating-point neighbours", () => {
    for (const edge of [380, 780]) {
      let below = edge, above = edge;
      for (let k = 0; k < 8; k++) {
        below = nextDown(below); above = nextUp(above);
        expect(same(below)).toBe(true); expect(same(above)).toBe(true);
      }
      expect(same(edge)).toBe(true);
    }
    expect(readingInRange(380)).toBe(true);
    expect(readingInRange(780)).toBe(true);
    expect(readingInRange(nextDown(380))).toBe(false);
    expect(readingInRange(nextUp(780))).toBe(false);
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261202);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -380, -780, 0.1 + 0.2 + 379.7]) if (!same(nm)) mismatches++;
    for (let i = 0; i < 100000; i++) {
      const nm = r() < 0.7 ? 370 + r() * 420 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!same(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite, non-number and out-of-range input on the previous rule with the same refusal", () => {
    for (const nm of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE]) {
      expect(readingInWlsRange(nm)).toBe(false);
      expect(readingInRange(nm)).toBe(false);
    }
    for (const value of ["500", null, undefined, true, [500]]) expect(readingInWlsRange(value)).toBe(false);
  });

  it("gates Photonic Ledger hardware readings through the WLS rule", () => {
    const machine = new LambdaStateMachine();
    expect(machine.verifyHardwareAnchor(0, 380)).toBe(true);
    expect(machine.verifyHardwareAnchor(0, nextDown(380))).toBe(false);
    expect(machine.verifyHardwareAnchor(0, NaN)).toBe(false);
    expect(machine.verifyHardwareAnchor(0, 781)).toBe(false);
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(READING_RANGE_RULE_SOURCE.replace("maxNm := 780", "maxNm := 700"));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "inRange", args: [750] } });
    vm.run();
    expect(vm.result).toBe(false);
    expect(runWlsReadingRange(750).inRange).toBe(true);
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore(READING_RANGE_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(READING_RANGE_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const vm = new WlsCoreExecution(program, { invocation: { name: "inRange", args: [500] } });
    vm.run();
    expect(vm.error).toBeNull();
    expect(vm.ledger).toEqual([]);
  });
});
