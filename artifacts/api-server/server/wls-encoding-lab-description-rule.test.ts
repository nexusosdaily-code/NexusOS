import { describe, expect, it } from "vitest";
import {
  ENCODING_LAB_DESCRIPTION_RULE_IMPLEMENTATION, ENCODING_LAB_DESCRIPTION_RULE_SOURCE, describeWavelength,
  encodingLabInWlsRange, legacyDescribeWavelength, runWlsDescribeWavelength,
} from "@shared/wls-encoding-lab-description-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 40;
const same = (nm: number) => JSON.stringify(runWlsDescribeWavelength(nm).value) === JSON.stringify(legacyDescribeWavelength(nm));
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const nextUp = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] += 1n; return b[0]; };
const nextDown = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] -= 1n; return b[0]; };
const THRESHOLDS = [450, 490, 520, 565, 590, 625];

describe("Stage 3 migration 11 — Encoding Lab wavelength description", () => {
  it("routes to the WLS implementation", () => {
    expect(ENCODING_LAB_DESCRIPTION_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rule (all four fields, in order) at every hundredth of a nanometre from 300 to 900 nm", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      cases++; if (!same(nm)) mismatches++;
      if (i % 37 === 0) maxCycles = Math.max(maxCycles, runWlsDescribeWavelength(nm).cycles);
    }
    expect(cases).toBe(60001);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches exactly at every cut-off (including this page's own 490 nm) and its nearest neighbours", () => {
    for (const edge of THRESHOLDS) {
      let below = edge, above = edge;
      for (let k = 0; k < 8; k++) {
        below = nextDown(below); above = nextUp(above);
        expect(same(below)).toBe(true); expect(same(above)).toBe(true);
      }
      expect(same(edge)).toBe(true);
    }
    expect(describeWavelength(nextDown(490)).band).toBe("Blue");
    expect(describeWavelength(490).band).toBe("Cyan-Green");
    expect(describeWavelength(492).authority).toBe("Kernel");
    expect(describeWavelength(700).authority).toBe("Guest");
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261203 + 11);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -450]) if (!same(nm)) mismatches++;
    for (let i = 0; i < 50000; i++) {
      const nm = r() < 0.7 ? 360 + r() * 440 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!same(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite, out-of-range and missing input on the previous rule with the same answer", () => {
    for (const nm of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE, undefined as unknown as number]) {
      expect(encodingLabInWlsRange(nm)).toBe(false);
      expect(describeWavelength(nm)).toEqual(legacyDescribeWavelength(nm));
    }
  });

  it("returns fresh copies, so a caller cannot alter cached answers", () => {
    const a = describeWavelength(530);
    a.band = "CHANGED";
    expect(describeWavelength(530).band).toBe("Green");
    expect(describeWavelength(530)).toEqual(runWlsDescribeWavelength(530).value);
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(ENCODING_LAB_DESCRIPTION_RULE_SOURCE.replace('band: "Green"', 'band: "EDITED"'));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "describe", args: [530] } });
    vm.run();
    expect((vm.result as { band: string }).band).toBe("EDITED");
    expect(runWlsDescribeWavelength(530).value.band).toBe("Green");
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(ENCODING_LAB_DESCRIPTION_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    // Display text such as "live broadcasts" is data, so quoted text is removed before checking for capability names.
    expect(ENCODING_LAB_DESCRIPTION_RULE_SOURCE.replace(/"[^"]*"/g, '""')).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const ok = new WlsCoreExecution(program, { invocation: { name: "describe", args: [500] } });
    ok.run();
    expect(ok.error).toBeNull();
    expect(ok.ledger).toEqual([]);
    for (const arg of ["500", null, true]) {
      const vm = new WlsCoreExecution(program, { invocation: { name: "describe", args: [arg as never] } });
      vm.run();
      expect(vm.error).not.toBeNull();
    }
  });
});
