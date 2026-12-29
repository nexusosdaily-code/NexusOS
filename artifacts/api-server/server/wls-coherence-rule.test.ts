import { describe, expect, it } from "vitest";
import {
  COHERENCE_RULE_IMPLEMENTATION, COHERENCE_RULE_SOURCE, LEGACY_TOLERANCE_NM, coherence, coherenceInWlsRange,
  legacyCoherence, runWlsCoherence, wlsToleranceNm,
} from "@shared/wls-coherence-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { LambdaStateMachine } from "../../nexusos/src/utils/lambda-state";

const MAX_CYCLES = 30;
const same = (a: number, b: number) => {
  const w = runWlsCoherence(a, b), l = legacyCoherence(a, b);
  return Object.is(w.drift, l.drift) && w.within === l.within && w.drift.toFixed(3) === l.drift.toFixed(3);
};
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe("Stage 3 migration 5 — Photonic Ledger coherence check", () => {
  it("routes to the WLS implementation with the same tolerance", () => {
    expect(COHERENCE_RULE_IMPLEMENTATION).toBe("wls");
    expect(wlsToleranceNm()).toBe(LEGACY_TOLERANCE_NM);
  });

  it("matches the previous rule exactly across the visible spectrum and around the ±2 nm boundary", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let a = 380; a <= 780; a += 0.5) {
      for (const d of [0, 0.001, 1, 1.999, 1.9999999999, 2, 2.0000000001, 2.001, 3, 50, 400]) {
        for (const b of [a + d, a - d]) {
          cases++; if (!same(a, b)) mismatches++;
          maxCycles = Math.max(maxCycles, runWlsCoherence(a, b).cycles);
        }
      }
    }
    expect(cases).toBe(801 * 22);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches on values rounded to 3 decimals like stored anchors, including floating-point near-misses", () => {
    let mismatches = 0, cases = 0;
    for (let i = 380000; i <= 780000; i += 7) {
      const a = parseFloat((i / 1000).toFixed(3));
      for (const b of [a + 2, a - 2, parseFloat((a + 2).toFixed(3)), parseFloat((a - 2).toFixed(3)), a + 2 + Number.EPSILON * 512, a - 2 - Number.EPSILON * 512]) {
        cases++; if (!same(b, a)) mismatches++;
      }
    }
    expect(cases).toBeGreaterThan(300000);
    expect(mismatches).toBe(0);
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261202);
    let mismatches = 0;
    const special = [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, -1e-300, 1e9, -1e9, 999999999.5, -1, 2, -2, 0.1, 0.2, 0.3];
    for (const a of special) for (const b of special) if (coherenceInWlsRange(a, b) && !same(a, b)) mismatches++;
    for (let i = 0; i < 100000; i++) {
      const scale = 10 ** Math.floor(r() * 29 - 20);
      const a = (r() - 0.5) * scale, b = a + (r() - 0.5) * 8;
      if (!same(a, b)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite input and unrepresentable differences on the previous rule", () => {
    for (const [a, b] of [[NaN, 500], [500, Infinity], [Number.MAX_VALUE, -Number.MAX_VALUE], [1e9 + 1, 0], [1e16, 1e16 + 2]]) {
      expect(coherenceInWlsRange(a, b)).toBe(false);
      expect(coherence(a, b)).toEqual(legacyCoherence(a, b));
    }
  });

  it("serves the Photonic Ledger block and hardware checks through the WLS rule", () => {
    const m = new LambdaStateMachine();
    const block = m.commitBlock([m.compileTransaction("Kia ora")]);
    const expected = legacyCoherence(block.transactions[0].spectralFingerprint.mean_lambda_nm, 380);
    expect(block.isValidated).toBe(expected.within);
    expect(block.validationNote).toContain(`Δλ=${expected.drift.toFixed(3)}nm`);
    const anchor = block.blockWavelengthAnchor;
    expect(m.verifyHardwareAnchor(block.blockIndex, anchor + 2)).toBe(true);
    expect(m.verifyHardwareAnchor(block.blockIndex, anchor + 2.01)).toBe(false);
    expect(m.verifyHardwareAnchor(block.blockIndex, NaN)).toBe(false);
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(COHERENCE_RULE_SOURCE.replace("tolerance := 2.0", "tolerance := 0.5"));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "check", args: [500, 501] } });
    vm.run();
    expect(vm.result).toEqual({ drift: 1, within: false });
    expect(runWlsCoherence(500, 501).within).toBe(true);
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore(COHERENCE_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(COHERENCE_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const vm = new WlsCoreExecution(program, { invocation: { name: "check", args: [1, 2] } });
    vm.run();
    expect(vm.error).toBeNull();
    expect(vm.ledger).toEqual([]);
  });
});
