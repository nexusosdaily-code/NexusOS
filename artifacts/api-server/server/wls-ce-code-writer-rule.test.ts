import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CE_CODE_WRITER_RULE_SOURCE, CE_CODE_WRITER_RULE_IMPLEMENTATION,
  ceCodeWriterRgb, ceCodeWriterBand, ceCodeWriterAcousticHz,
  legacyCeCodeWriterRgb, legacyCeCodeWriterBand, legacyCeCodeWriterAcousticHz,
  runWlsCeCodeWriterRgb, runWlsCeCodeWriterBand, runWlsCeCodeWriterAcousticHz,
} from "@shared/wls-ce-code-writer-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 45;
const formatRgb = (c: { r: number; g: number; b: number }) =>
  `rgb(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)})`;

const sameRgb = (nm: number) => formatRgb(runWlsCeCodeWriterRgb(nm).value) === legacyCeCodeWriterRgb(nm);
const sameBand = (nm: number) => {
  const a = runWlsCeCodeWriterBand(nm).value;
  const b = legacyCeCodeWriterBand(nm);
  return a.name === b.name && a.emoji === b.emoji && a.color === b.color && a.desc === b.desc;
};
const sameAcoustic = (nm: number) => runWlsCeCodeWriterAcousticHz(nm).value === legacyCeCodeWriterAcousticHz(nm);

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
const ALL_THRESHOLDS = [380, 440, 450, 490, 510, 520, 565, 580, 590, 625, 645, 780];

describe("Stage 3 migration 14 — CE Code Writer RGB, band and acoustic bridge rules", () => {
  it("routes to the WLS implementation", () => {
    expect(CE_CODE_WRITER_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches all three legacy rules at every hundredth of a nanometre from 300 to 900 nm", () => {
    let cases = 0, rgbMismatches = 0, bandMismatches = 0, acousticMismatches = 0;
    let maxRgbCycles = 0, maxBandCycles = 0, maxAcousticCycles = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      cases++;
      const r1 = runWlsCeCodeWriterRgb(nm);
      if (formatRgb(r1.value) !== legacyCeCodeWriterRgb(nm)) rgbMismatches++;
      const r2 = runWlsCeCodeWriterBand(nm);
      const lb = legacyCeCodeWriterBand(nm);
      if (r2.value.name !== lb.name || r2.value.emoji !== lb.emoji || r2.value.color !== lb.color || r2.value.desc !== lb.desc) {
        bandMismatches++;
      }
      const r3 = runWlsCeCodeWriterAcousticHz(nm);
      if (r3.value !== legacyCeCodeWriterAcousticHz(nm)) acousticMismatches++;
      if (i % 37 === 0) {
        maxRgbCycles = Math.max(maxRgbCycles, r1.cycles);
        maxBandCycles = Math.max(maxBandCycles, r2.cycles);
        maxAcousticCycles = Math.max(maxAcousticCycles, r3.cycles);
      }
    }
    expect(cases).toBe(60001);
    expect(rgbMismatches).toBe(0);
    expect(bandMismatches).toBe(0);
    expect(acousticMismatches).toBe(0);
    expect(maxRgbCycles).toBeLessThanOrEqual(MAX_CYCLES);
    expect(maxBandCycles).toBeLessThanOrEqual(MAX_CYCLES);
    expect(maxAcousticCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches exactly at every cut-off and its 8 nearest floating-point neighbours", () => {
    for (const edge of ALL_THRESHOLDS) {
      let below = edge, above = edge;
      for (let k = 0; k < 8; k++) {
        below = nextDown(below); above = nextUp(above);
        expect(sameRgb(below)).toBe(true);
        expect(sameRgb(above)).toBe(true);
        expect(sameBand(below)).toBe(true);
        expect(sameBand(above)).toBe(true);
        expect(sameAcoustic(below)).toBe(true);
        expect(sameAcoustic(above)).toBe(true);
      }
      expect(sameRgb(edge)).toBe(true);
      expect(sameBand(edge)).toBe(true);
      expect(sameAcoustic(edge)).toBe(true);
    }
    expect(ceCodeWriterRgb(nextDown(380))).toBe("rgb(0,0,0)");
    expect(ceCodeWriterRgb(380)).toBe("rgb(255,0,255)");
    expect(ceCodeWriterRgb(780)).toBe("rgb(255,0,0)");
    expect(ceCodeWriterRgb(nextUp(780))).toBe("rgb(0,0,0)");
    expect(ceCodeWriterBand(449.99).name).toBe("SYSTEM");
    expect(ceCodeWriterBand(450).name).toBe("AUTH");
    expect(ceCodeWriterBand(625).name).toBe("STORAGE");
  });

  it("matches on 50,000 random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261203 + 14);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -380]) {
      if (!sameRgb(nm) || !sameBand(nm)) mismatches++;
      if (Math.abs(nm) >= 40 && !sameAcoustic(nm)) mismatches++;
    }
    for (let i = 0; i < 50000; i++) {
      const nm = r() < 0.7 ? 360 + r() * 440 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!sameRgb(nm) || !sameBand(nm)) mismatches++;
      if (Math.abs(nm) >= 40 && Math.abs(nm) <= 1e9 && !sameAcoustic(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite, out-of-range and short (<40 nm) acoustic inputs on the previous rules", () => {
    for (const value of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE]) {
      expect(ceCodeWriterRgb(value)).toBe(legacyCeCodeWriterRgb(value));
      expect(ceCodeWriterBand(value)).toEqual(legacyCeCodeWriterBand(value));
      expect(ceCodeWriterAcousticHz(value)).toBe(legacyCeCodeWriterAcousticHz(value));
    }
    for (const shortNm of [0, -0, 1e-7, 1, 33, -10, 39.99]) {
      expect(ceCodeWriterAcousticHz(shortNm)).toBe(legacyCeCodeWriterAcousticHz(shortNm));
    }
  });

  it("returns the same answer from the cache and protects cached objects from mutation", () => {
    for (const nm of [380, 380, 532.5, 532.5, 700, 700]) {
      expect(ceCodeWriterRgb(nm)).toBe(formatRgb(runWlsCeCodeWriterRgb(nm).value));
      expect(ceCodeWriterBand(nm)).toEqual(runWlsCeCodeWriterBand(nm).value);
      expect(ceCodeWriterAcousticHz(nm)).toBe(runWlsCeCodeWriterAcousticHz(nm).value);
    }
    const b1 = ceCodeWriterBand(550);
    b1.name = "MUTATED";
    expect(ceCodeWriterBand(550).name).toBe("CORE");
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const editedRgb = compileWlsCore(CE_CODE_WRITER_RULE_SOURCE.replace("collapse { r: 255, g: 0, b: 0 }", "collapse { r: 1, g: 2, b: 3 }"));
    const vm1 = new WlsCoreExecution(editedRgb, { invocation: { name: "rgb", args: [700] } });
    vm1.run();
    expect(vm1.result).toEqual({ r: 1, g: 2, b: 3 });
    expect(runWlsCeCodeWriterRgb(700).value).toEqual({ r: 255, g: 0, b: 0 });

    const editedBand = compileWlsCore(CE_CODE_WRITER_RULE_SOURCE.replace('"STORAGE"', '"ARCHIVE"'));
    const vm2 = new WlsCoreExecution(editedBand, { invocation: { name: "band", args: [700] } });
    vm2.run();
    expect((vm2.result as { name: string }).name).toBe("ARCHIVE");
    expect(runWlsCeCodeWriterBand(700).value.name).toBe("STORAGE");

    const editedAcoustic = compileWlsCore(CE_CODE_WRITER_RULE_SOURCE.replace("299800000", "599600000"));
    const vm3 = new WlsCoreExecution(editedAcoustic, { invocation: { name: "acousticHz", args: [500] } });
    vm3.run();
    expect(vm3.result).toBeCloseTo(runWlsCeCodeWriterAcousticHz(500).value * 2, 6);
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(CE_CODE_WRITER_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(CE_CODE_WRITER_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    for (const field of ["rgb", "band", "acousticHz"] as const) {
      const ok = new WlsCoreExecution(program, { invocation: { name: field, args: [532] } });
      ok.run();
      expect(ok.error).toBeNull();
      expect(ok.ledger).toEqual([]);
      for (const arg of ["532", null, true]) {
        const vm = new WlsCoreExecution(program, { invocation: { name: field, args: [arg as never] } });
        vm.run();
        expect(vm.error).not.toBeNull();
      }
    }
  });
});

describe("Stage 3 migration 17 — shared visible RGB consumers", () => {
  const CONSUMER_PAGES = [
    "client/src/pages/nexus-command.tsx",
    "client/src/pages/encoding-lab.tsx",
  ];

  it.each(CONSUMER_PAGES)("wires wlToRgb to ceCodeWriterRgb in %s", (filePath) => {
    const src = readFileSync(filePath, "utf8");
    expect(src).toContain('from "@shared/wls-ce-code-writer-rule"');
    expect(src).toMatch(/function wlToRgb\(nm: number\)(?:: string)? \{\s*return ceCodeWriterRgb\(nm\);\s*\}/);
  });
});
