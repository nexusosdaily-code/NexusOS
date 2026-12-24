import { describe, expect, it } from "vitest";
import {
  ANCHOR_RULE_IMPLEMENTATION, ANCHOR_RULE_SOURCE, ANCHOR_WLS_MAX_VALUES, anchorInWlsRange, blockAnchor,
  legacyAnchor, runWlsAnchor,
} from "@shared/wls-anchor-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { LambdaStateMachine } from "../../nexusos/src/utils/lambda-state";

const MAX_CYCLES = 1900;
const same = (values: number[]) => Object.is(runWlsAnchor(values).anchor, legacyAnchor(values));
const round3 = (x: number) => parseFloat(x.toFixed(3));
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe("Stage 3 migration 7 — Photonic Ledger block wavelength anchor", () => {
  it("routes to the WLS implementation", () => {
    expect(ANCHOR_RULE_IMPLEMENTATION).toBe("wls");
    expect(ANCHOR_WLS_MAX_VALUES).toBe(200);
  });

  it("matches the previous rule bit-for-bit for every single-transaction anchor at 0.001 nm across 380–780 nm", () => {
    let mismatches = 0;
    for (let i = 380000; i <= 780000; i++) if (!same([i / 1000])) mismatches++;
    expect(mismatches).toBe(0);
  });

  it("matches on random blocks of 1–200 stored (3-decimal) transaction wavelengths, including the longest block", () => {
    const r = rng(20261202);
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 0; i < 3000; i++) {
      const n = i < 2000 ? 1 + Math.floor(r() * 8) : 1 + Math.floor(r() * ANCHOR_WLS_MAX_VALUES);
      const values = Array.from({ length: n }, () => round3(380 + r() * 400));
      cases++; if (!same(values)) mismatches++;
      if (n > 150) maxCycles = Math.max(maxCycles, runWlsAnchor(values).cycles);
    }
    const longest = Array.from({ length: ANCHOR_WLS_MAX_VALUES }, (_, k) => round3(380 + ((k * 7919) % 400000) / 1000));
    cases++; if (!same(longest)) mismatches++;
    maxCycles = Math.max(maxCycles, runWlsAnchor(longest).cycles);
    expect(cases).toBe(3001);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches on extreme finite values, signed zeros and rounding-sensitive sums", () => {
    const r = rng(7);
    let mismatches = 0;
    const special = [[0], [-0], [-0, -0], [0, -0], [Number.MIN_VALUE], [1e9, 1e9, -1e9], [0.1, 0.2], [0.1, 0.2, 0.3],
      [1e-300, 1e9], [999999999.5, 999999999.25], [380, 780], [780, 780, 780]];
    for (const v of special) if (!same(v)) mismatches++;
    for (let i = 0; i < 20000; i++) {
      const n = 1 + Math.floor(r() * 12);
      const values = Array.from({ length: n }, () => (r() - 0.5) * 10 ** Math.floor(r() * 11 - 2));
      if (anchorInWlsRange(values) && !same(values)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps empty, oversized, non-finite and out-of-range input on the previous rule with the same answer", () => {
    for (const values of [[], [NaN], [Infinity, 500], [1e9 + 1], Array(ANCHOR_WLS_MAX_VALUES + 1).fill(500)]) {
      expect(anchorInWlsRange(values)).toBe(false);
      expect(Object.is(blockAnchor(values), legacyAnchor(values))).toBe(true);
    }
  });

  it("serves Photonic Ledger blocks through the WLS rule, including multi-transaction blocks", () => {
    const machine = new LambdaStateMachine();
    const txs = ["Kia ora", "WNSP", "ā ē ī ō ū"].map(p => machine.compileTransaction(p));
    const block = machine.commitBlock(txs);
    expect(block.blockWavelengthAnchor).toBe(round3(legacyAnchor(txs.map(t => t.spectralFingerprint.mean_lambda_nm))));
    expect(machine.auditChain().valid).toBe(true);
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(ANCHOR_RULE_SOURCE.replace("collapse total / count", "collapse total / (count + 1)"));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "anchor", args: [[500, 600]] } });
    vm.run();
    expect(vm.result).toBe(1100 / 3);
    expect(runWlsAnchor([500, 600]).anchor).toBe(550);
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore(ANCHOR_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(ANCHOR_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const vm = new WlsCoreExecution(program, { invocation: { name: "anchor", args: [[500]] } });
    vm.run();
    expect(vm.error).toBeNull();
    expect(vm.ledger).toEqual([]);
  });
});
