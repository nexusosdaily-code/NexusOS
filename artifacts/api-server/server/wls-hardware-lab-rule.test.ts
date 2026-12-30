import { describe, expect, it } from "vitest";
import {
  HARDWARE_LAB_RULE_SOURCE, HARDWARE_LAB_RULE_IMPLEMENTATION,
  hardwareLabRgb, hardwareLabBand, hardwareLabGpio,
  legacyHardwareLabRgb, legacyHardwareLabBand, legacyHardwareLabGpio,
  runWlsHardwareLabRgb, runWlsHardwareLabBand, runWlsHardwareLabGpio,
} from "@shared/wls-hardware-lab-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 50;
const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const formatRgb = (c: { r: number; g: number; b: number }) =>
  `rgb(${clamp255(c.r)},${clamp255(c.g)},${clamp255(c.b)})`;
const roundGpio = (c: { r: number; g: number; b: number }) => ({
  r: Math.round(c.r), g: Math.round(c.g), b: Math.round(c.b),
});

const sameRgb = (nm: number) => formatRgb(runWlsHardwareLabRgb(nm).value) === legacyHardwareLabRgb(nm);
const sameBand = (nm: number) => {
  const a = runWlsHardwareLabBand(nm).value;
  const b = legacyHardwareLabBand(nm);
  return a.label === b.label && a.color === b.color;
};
const sameGpio = (nm: number) => {
  const a = roundGpio(runWlsHardwareLabGpio(nm).value);
  const b = legacyHardwareLabGpio(nm);
  return a.r === b.r && a.g === b.g && a.b === b.b;
};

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
const ALL_THRESHOLDS = [350, 380, 440, 450, 490, 510, 520, 565, 580, 590, 625, 645, 780];

describe("Stage 3 migration 13 — Hardware Lab RGB, band and GPIO PWM rules", () => {
  it("routes to the WLS implementation", () => {
    expect(HARDWARE_LAB_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches all three legacy rules at every hundredth of a nanometre from 300 to 900 nm", () => {
    let cases = 0, rgbMismatches = 0, bandMismatches = 0, gpioMismatches = 0;
    let maxRgbCycles = 0, maxBandCycles = 0, maxGpioCycles = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      cases++;
      const r1 = runWlsHardwareLabRgb(nm);
      if (formatRgb(r1.value) !== legacyHardwareLabRgb(nm)) rgbMismatches++;
      const r2 = runWlsHardwareLabBand(nm);
      const lb = legacyHardwareLabBand(nm);
      if (r2.value.label !== lb.label || r2.value.color !== lb.color) bandMismatches++;
      const r3 = runWlsHardwareLabGpio(nm);
      const lg = legacyHardwareLabGpio(nm);
      const g3 = roundGpio(r3.value);
      if (g3.r !== lg.r || g3.g !== lg.g || g3.b !== lg.b) gpioMismatches++;
      if (i % 37 === 0) {
        maxRgbCycles = Math.max(maxRgbCycles, r1.cycles);
        maxBandCycles = Math.max(maxBandCycles, r2.cycles);
        maxGpioCycles = Math.max(maxGpioCycles, r3.cycles);
      }
    }
    expect(cases).toBe(60001);
    expect(rgbMismatches).toBe(0);
    expect(bandMismatches).toBe(0);
    expect(gpioMismatches).toBe(0);
    expect(maxRgbCycles).toBeLessThanOrEqual(MAX_CYCLES);
    expect(maxBandCycles).toBeLessThanOrEqual(MAX_CYCLES);
    expect(maxGpioCycles).toBeLessThanOrEqual(MAX_CYCLES);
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
        expect(sameGpio(below)).toBe(true);
        expect(sameGpio(above)).toBe(true);
      }
      expect(sameRgb(edge)).toBe(true);
      expect(sameBand(edge)).toBe(true);
      expect(sameGpio(edge)).toBe(true);
    }
    expect(hardwareLabRgb(nextDown(350))).toBe("rgb(0,0,0)");
    expect(hardwareLabRgb(350)).toBe("rgb(102,0,204)");
    expect(hardwareLabRgb(780)).toBe("rgb(255,0,0)");
    expect(hardwareLabRgb(nextUp(780))).toBe("rgb(153,0,0)");
    expect(hardwareLabBand(nextDown(380))).toEqual({ label: "UV", color: "#7c3aed" });
    expect(hardwareLabBand(780)).toEqual({ label: "Red", color: "#dc2626" });
    expect(hardwareLabBand(nextUp(780))).toEqual({ label: "Near-IR", color: "#7f1d1d" });
    expect(hardwareLabGpio(nextDown(450))).toEqual({ r: 0, g: 0, b: 255 });
    expect(hardwareLabGpio(450)).toEqual({ r: 0, g: 0, b: 255 });
    expect(hardwareLabGpio(490)).toEqual({ r: 0, g: 255, b: 0 });
    expect(hardwareLabGpio(590)).toEqual({ r: 255, g: 0, b: 0 });
  });

  it("matches on 50,000 random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261203 + 13);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -350]) {
      if (!sameRgb(nm) || !sameBand(nm) || !sameGpio(nm)) mismatches++;
    }
    for (let i = 0; i < 50000; i++) {
      const nm = r() < 0.7 ? 330 + r() * 480 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!sameRgb(nm) || !sameBand(nm) || !sameGpio(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite and out-of-range inputs on the previous rules", () => {
    for (const value of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE]) {
      expect(hardwareLabRgb(value)).toBe(legacyHardwareLabRgb(value));
      expect(hardwareLabBand(value)).toEqual(legacyHardwareLabBand(value));
      expect(hardwareLabGpio(value)).toEqual(legacyHardwareLabGpio(value));
    }
  });

  it("returns the same answer from the cache and protects cached objects from mutation", () => {
    for (const nm of [350, 350, 500.5, 500.5, -0, 0, 800]) {
      expect(hardwareLabRgb(nm)).toBe(formatRgb(runWlsHardwareLabRgb(nm).value));
      expect(hardwareLabBand(nm)).toEqual(runWlsHardwareLabBand(nm).value);
      expect(hardwareLabGpio(nm)).toEqual(roundGpio(runWlsHardwareLabGpio(nm).value));
    }
    const b1 = hardwareLabBand(550);
    b1.label = "MUTATED";
    expect(hardwareLabBand(550).label).toBe("Green");

    const g1 = hardwareLabGpio(550);
    g1.r = 999;
    expect(hardwareLabGpio(550)).toEqual(legacyHardwareLabGpio(550));
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const editedRgb = compileWlsCore(HARDWARE_LAB_RULE_SOURCE.replace("collapse { r: 153, g: 0, b: 0 }", "collapse { r: 1, g: 2, b: 3 }"));
    const vm1 = new WlsCoreExecution(editedRgb, { invocation: { name: "rgb", args: [900] } });
    vm1.run();
    expect(vm1.result).toEqual({ r: 1, g: 2, b: 3 });
    expect(runWlsHardwareLabRgb(900).value).toEqual({ r: 153, g: 0, b: 0 });

    const editedBand = compileWlsCore(HARDWARE_LAB_RULE_SOURCE.replace('"Near-IR"', '"Far-Red"'));
    const vm2 = new WlsCoreExecution(editedBand, { invocation: { name: "band", args: [900] } });
    vm2.run();
    expect(vm2.result).toEqual({ label: "Far-Red", color: "#7f1d1d" });
    expect(runWlsHardwareLabBand(900).value).toEqual({ label: "Near-IR", color: "#7f1d1d" });

    const editedGpio = compileWlsCore(HARDWARE_LAB_RULE_SOURCE.replace("collapse { r: 0, g: 0, b: 255 }", "collapse { r: 7, g: 8, b: 9 }"));
    const vm3 = new WlsCoreExecution(editedGpio, { invocation: { name: "gpio", args: [400] } });
    vm3.run();
    expect(vm3.result).toEqual({ r: 7, g: 8, b: 9 });
    expect(runWlsHardwareLabGpio(400).value).toEqual({ r: 0, g: 0, b: 255 });
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(HARDWARE_LAB_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(HARDWARE_LAB_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    for (const field of ["rgb", "band", "gpio"] as const) {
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
