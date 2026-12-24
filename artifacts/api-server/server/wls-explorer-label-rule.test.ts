import { describe, expect, it } from "vitest";
import {
  EXPLORER_LABEL_RULE_IMPLEMENTATION, EXPLORER_LABEL_RULE_SOURCE, explorerBand, explorerColor, explorerInWlsRange,
  legacyExplorerBand, legacyExplorerColor, runWlsExplorerLabel,
} from "@shared/wls-explorer-label-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 40;
const same = (nm: number) =>
  runWlsExplorerLabel("color", nm).value === legacyExplorerColor(nm) &&
  runWlsExplorerLabel("band", nm).value === legacyExplorerBand(nm);
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const nextUp = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] += 1n; return b[0]; };
const nextDown = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] -= 1n; return b[0]; };
const THRESHOLDS = [380, 450, 495, 520, 565, 590, 625, 780];

describe("Stage 3 migration 9 — Compression Explorer colour and band label", () => {
  it("routes to the WLS implementation", () => {
    expect(EXPLORER_LABEL_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rules at every hundredth of a nanometre from 300 to 900 nm", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      cases++; if (!same(nm)) mismatches++;
      if (i % 37 === 0) maxCycles = Math.max(maxCycles,
        runWlsExplorerLabel("color", nm).cycles, runWlsExplorerLabel("band", nm).cycles);
    }
    expect(cases).toBe(60001);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches exactly at every cut-off and its nearest floating-point neighbours", () => {
    for (const edge of THRESHOLDS) {
      let below = edge, above = edge;
      for (let k = 0; k < 8; k++) {
        below = nextDown(below); above = nextUp(above);
        expect(same(below)).toBe(true); expect(same(above)).toBe(true);
      }
      expect(same(edge)).toBe(true);
    }
    expect(explorerBand(449.999)).toBe("SYSTEM");
    expect(explorerBand(450)).toBe("AUTH");
    expect(explorerBand(564.99)).toBe("LOGIC");
    expect(explorerBand(565)).toBe("INTERFACE");
    expect(explorerColor(nextDown(780))).toBe("#ff3300");
    expect(explorerColor(780)).toBe("#330000");
  });

  it("keeps the Explorer's own band names, distinct from the Photonic Ledger bands", () => {
    const names = new Set<string>();
    for (let nm = 380; nm <= 780; nm += 0.5) names.add(explorerBand(nm));
    expect([...names]).toEqual(["SYSTEM", "AUTH", "STREAM", "LOGIC", "INTERFACE", "EVENT", "STORAGE"]);
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261203);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -450, 0.1 + 0.2 + 449.7]) if (!same(nm)) mismatches++;
    for (let i = 0; i < 50000; i++) {
      const nm = r() < 0.7 ? 360 + r() * 440 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!same(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite and out-of-range input on the previous rules with the same answer", () => {
    for (const nm of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE]) {
      expect(explorerInWlsRange(nm)).toBe(false);
      expect(explorerColor(nm)).toBe(legacyExplorerColor(nm));
      expect(explorerBand(nm)).toBe(legacyExplorerBand(nm));
    }
    for (const value of ["500", null, undefined, true, [500]]) expect(explorerInWlsRange(value)).toBe(false);
  });

  it("returns the same answer from the cache as from a direct run", () => {
    for (const nm of [400, 400, 600.5, 600.5, -0, 0]) {
      expect(explorerColor(nm)).toBe(runWlsExplorerLabel("color", nm).value);
      expect(explorerBand(nm)).toBe(runWlsExplorerLabel("band", nm).value);
    }
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(EXPLORER_LABEL_RULE_SOURCE.replace('collapse "LOGIC"', 'collapse "EDITED"'));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "band", args: [530] } });
    vm.run();
    expect(vm.result).toBe("EDITED");
    expect(runWlsExplorerLabel("band", 530).value).toBe("LOGIC");
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore(EXPLORER_LABEL_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(EXPLORER_LABEL_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    for (const field of ["color", "band"]) {
      const vm = new WlsCoreExecution(program, { invocation: { name: field, args: [500] } });
      vm.run();
      expect(vm.error).toBeNull();
      expect(vm.ledger).toEqual([]);
    }
  });

  it("refuses wrong argument types instead of guessing", () => {
    const program = compileWlsCore(EXPLORER_LABEL_RULE_SOURCE);
    for (const arg of ["500", null, true]) {
      const vm = new WlsCoreExecution(program, { invocation: { name: "band", args: [arg as never] } });
      vm.run();
      expect(vm.error).not.toBeNull();
    }
  });
});
