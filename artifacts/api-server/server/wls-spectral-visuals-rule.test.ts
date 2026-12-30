import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SPECTRAL_VISUALS_RGB_RULE_SOURCE,
  SPECTRAL_VISUALS_RGB_RULE_IMPLEMENTATION,
  spectralVisualsRgb,
  legacySpectralVisualsRgb,
  runWlsSpectralVisualsRgb,
} from "@shared/wls-spectral-visuals-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 70;
const formatRgb = (c: { r: number; g: number; b: number }) =>
  `rgb(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)})`;

const sameRgb = (nm: number) => formatRgb(runWlsSpectralVisualsRgb(nm).value) === legacySpectralVisualsRgb(nm);

function neighbours(x: number, count: number): number[] {
  const buf = new ArrayBuffer(8);
  const f64 = new Float64Array(buf);
  const u64 = new BigUint64Array(buf);
  const out = [x];
  for (const dir of [-1n, 1n]) {
    f64[0] = x;
    for (let i = 0; i < count; i++) {
      u64[0] += dir;
      out.push(f64[0]);
    }
  }
  return out;
}

describe("Stage 3 migration 19 — SpectralVisuals visible-spectrum RGB rule in WLS", () => {
  it("runs the WLS implementation by default", () => {
    expect(SPECTRAL_VISUALS_RGB_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rule at every 0.01 nm from 300 to 900 nm (60,001 values)", () => {
    let mismatches = 0;
    let maxCycles = 0;
    for (let i = 30_000; i <= 90_000; i++) {
      const nm = i / 100;
      const r = runWlsSpectralVisualsRgb(nm);
      if (r.cycles > maxCycles) maxCycles = r.cycles;
      if (formatRgb(r.value) !== legacySpectralVisualsRgb(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches across every cut-off and its 8 nearest floating-point neighbours on each side", () => {
    for (const cutoff of [0, 380, 440, 490, 510, 580, 645, 780]) {
      for (const nm of neighbours(cutoff, 8)) {
        if (!Number.isFinite(nm)) continue;
        expect(sameRgb(nm)).toBe(true);
      }
    }
  });

  it("matches across 50,000 random values plus signed zeros, tiny and extreme inputs", () => {
    let seed = 0x19a4f2d7;
    const next = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const specials = [0, -0, 1e-12, -1e-12, -100, -1e9, 1e9, 379.9999, 780.0001];
    for (const nm of specials) {
      expect(sameRgb(nm)).toBe(true);
      expect(spectralVisualsRgb(nm)).toBe(legacySpectralVisualsRgb(nm));
    }
    let mismatches = 0;
    for (let i = 0; i < 50_000; i++) {
      const nm = (next() - 0.1) * 1000;
      if (!sameRgb(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("falls back cleanly for NaN, Infinity, out-of-range numbers and non-numbers", () => {
    for (const weird of [NaN, Infinity, -Infinity, 1e12, -1e12, "500" as never, null as never, undefined as never]) {
      expect(spectralVisualsRgb(weird)).toBe(legacySpectralVisualsRgb(weird));
    }
  });

  it("preserves cache parity including signed zero and eviction past 1,024 entries", () => {
    expect(spectralVisualsRgb(0)).toBe("rgb(40,44,52)");
    expect(spectralVisualsRgb(-0)).toBe("rgb(40,44,52)");
    for (let i = 0; i < 1100; i++) {
      const nm = 380 + i * 0.35;
      expect(spectralVisualsRgb(nm)).toBe(legacySpectralVisualsRgb(nm));
    }
    expect(spectralVisualsRgb(550)).toBe(legacySpectralVisualsRgb(550));
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(
      SPECTRAL_VISUALS_RGB_RULE_SOURCE.replace("collapse { r: 40, g: 44, b: 52 }", "collapse { r: 1, g: 2, b: 3 }"),
    );
    const vm = new WlsCoreExecution(edited, { invocation: { name: "rgb", args: [0] } });
    vm.run();
    expect(vm.result).toEqual({ r: 1, g: 2, b: 3 });
    expect(runWlsSpectralVisualsRgb(0).value).toEqual({ r: 40, g: 44, b: 52 });
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(SPECTRAL_VISUALS_RGB_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(SPECTRAL_VISUALS_RGB_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const ok = new WlsCoreExecution(program, { invocation: { name: "rgb", args: [532] } });
    ok.run();
    expect(ok.error).toBeNull();
    expect(ok.ledger).toEqual([]);
    for (const arg of ["532", null, true]) {
      const vm = new WlsCoreExecution(program, { invocation: { name: "rgb", args: [arg as never] } });
      vm.run();
      expect(vm.error).not.toBeNull();
    }
  });

  it("wires client/src/components/spectral-visuals.tsx nmToRgb to spectralVisualsRgb", () => {
    const src = readFileSync("client/src/components/spectral-visuals.tsx", "utf8");
    expect(src).toContain('from "@shared/wls-spectral-visuals-rule"');
    expect(src).toMatch(/export function nmToRgb\(nm: number\): string \{\s*return spectralVisualsRgb\(nm\);\s*\}/);
  });
});
