import { describe, expect, it } from "vitest";
import {
  ELEMENT_CATALOGUE_RULE_SOURCE, ELEMENT_CATALOGUE_RULE_IMPLEMENTATION,
  elementCatalogueWdmToNm, elementCatalogueColor,
  legacyElementWdmToNm, legacyElementColor,
  runWlsElementWdmToNm, runWlsElementColorRgb,
} from "@shared/wls-element-catalogue-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 40;
const formatRgb = (c: { r: number; g: number; b: number }) =>
  `rgb(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)})`;
const sameColor = (nm: number) => formatRgb(runWlsElementColorRgb(nm).value) === legacyElementColor(nm);
const sameWdm = (wdm: number) => runWlsElementWdmToNm(wdm).value === legacyElementWdmToNm(wdm);

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const nextUp = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] += 1n; return b[0]; };
const nextDown = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] -= 1n; return b[0]; };
const THRESHOLDS = [380, 440, 490, 510, 580, 645];

describe("Stage 3 migration 12 — Element Catalogue wavelength and colour", () => {
  it("routes to the WLS implementation", () => {
    expect(ELEMENT_CATALOGUE_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches legacyElementWdmToNm across all 0–255 channels, extremes and 50,000 random values", () => {
    let maxCycles = 0, mismatches = 0;
    for (let wdm = 0; wdm <= 255; wdm++) {
      const res = runWlsElementWdmToNm(wdm);
      maxCycles = Math.max(maxCycles, res.cycles);
      if (res.value !== legacyElementWdmToNm(wdm)) mismatches++;
    }
    const r = rng(20261203 + 12);
    for (const wdm of [0, -0, 0.5, 127.5, 255, -1, 256, 1e9, -1e9, Number.MIN_VALUE]) {
      if (!sameWdm(wdm)) mismatches++;
    }
    for (let i = 0; i < 50000; i++) {
      const wdm = r() < 0.7 ? r() * 255 : (r() - 0.5) * 1e6;
      if (!sameWdm(wdm)) mismatches++;
    }
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches legacyElementColor at every hundredth of a nanometre from 300 to 900 nm", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      cases++;
      const res = runWlsElementColorRgb(nm);
      if (formatRgb(res.value) !== legacyElementColor(nm)) mismatches++;
      if (i % 37 === 0) maxCycles = Math.max(maxCycles, res.cycles);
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
        expect(sameColor(below)).toBe(true);
        expect(sameColor(above)).toBe(true);
      }
      expect(sameColor(edge)).toBe(true);
    }
    expect(elementCatalogueColor(nextDown(380))).toBe("rgb(200,0,0)");
    expect(elementCatalogueColor(380)).toBe("rgb(200,0,200)");
    expect(elementCatalogueColor(440)).toBe("rgb(0,0,200)");
    expect(elementCatalogueColor(490)).toBe("rgb(0,200,200)");
    expect(elementCatalogueColor(510)).toBe("rgb(0,200,0)");
    expect(elementCatalogueColor(580)).toBe("rgb(200,200,0)");
    expect(elementCatalogueColor(645)).toBe("rgb(200,0,0)");
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261203 + 120);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -380]) {
      if (!sameColor(nm)) mismatches++;
    }
    for (let i = 0; i < 50000; i++) {
      const nm = r() < 0.7 ? 360 + r() * 440 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!sameColor(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite and out-of-range inputs on the previous rules", () => {
    for (const value of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE]) {
      expect(elementCatalogueWdmToNm(value)).toBe(legacyElementWdmToNm(value));
      expect(elementCatalogueColor(value)).toBe(legacyElementColor(value));
    }
  });

  it("returns the same answer from the cache as from a direct run", () => {
    for (const wdm of [0, 0, 128, 128, -0, 0, 255]) {
      expect(elementCatalogueWdmToNm(wdm)).toBe(runWlsElementWdmToNm(wdm).value);
    }
    for (const nm of [380, 380, 500.25, 500.25, -0, 0, 700]) {
      expect(elementCatalogueColor(nm)).toBe(formatRgb(runWlsElementColorRgb(nm).value));
    }
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const editedNm = compileWlsCore(ELEMENT_CATALOGUE_RULE_SOURCE.replace("380 +", "400 +"));
    const vm1 = new WlsCoreExecution(editedNm, { invocation: { name: "wdmToNm", args: [0] } });
    vm1.run();
    expect(vm1.result).toBe(400);
    expect(runWlsElementWdmToNm(0).value).toBe(380);

    const editedColor = compileWlsCore(ELEMENT_CATALOGUE_RULE_SOURCE.replaceAll("collapse { r: 200, g: 0, b: 0 }", "collapse { r: 1, g: 2, b: 3 }"));
    const vm2 = new WlsCoreExecution(editedColor, { invocation: { name: "colorRgb", args: [700] } });
    vm2.run();
    expect(vm2.result).toEqual({ r: 1, g: 2, b: 3 });
    expect(runWlsElementColorRgb(700).value).toEqual({ r: 200, g: 0, b: 0 });
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(ELEMENT_CATALOGUE_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(ELEMENT_CATALOGUE_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    for (const field of ["wdmToNm", "colorRgb"] as const) {
      const ok = new WlsCoreExecution(program, { invocation: { name: field, args: [500] } });
      ok.run();
      expect(ok.error).toBeNull();
      expect(ok.ledger).toEqual([]);
      for (const arg of ["500", null, true]) {
        const vm = new WlsCoreExecution(program, { invocation: { name: field, args: [arg as never] } });
        vm.run();
        expect(vm.error).not.toBeNull();
      }
    }
  });
});
