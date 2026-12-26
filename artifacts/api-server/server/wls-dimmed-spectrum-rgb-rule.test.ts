import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DIMMED_SPECTRUM_RGB_RULE_SOURCE,
  DIMMED_SPECTRUM_RGB_RULE_IMPLEMENTATION,
  dimmedSpectrumRgb,
  legacyDimmedSpectrumRgb,
  runWlsDimmedSpectrumRgb,
} from "@shared/wls-dimmed-spectrum-rgb-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 70;
const formatRgb = (c: { r: number; g: number; b: number }) =>
  `rgb(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)})`;

const sameRgb = (nm: number) => formatRgb(runWlsDimmedSpectrumRgb(nm).value) === legacyDimmedSpectrumRgb(nm);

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

describe("Stage 3 migration 20 — shared dimmed-edge visible-spectrum RGB rule in WLS", () => {
  it("runs the WLS implementation by default", () => {
    expect(DIMMED_SPECTRUM_RGB_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rule at every 0.01 nm from 300 to 900 nm (60,001 values)", () => {
    let mismatches = 0;
    let maxCycles = 0;
    for (let i = 30_000; i <= 90_000; i++) {
      const nm = i / 100;
      const r = runWlsDimmedSpectrumRgb(nm);
      if (r.cycles > maxCycles) maxCycles = r.cycles;
      if (formatRgb(r.value) !== legacyDimmedSpectrumRgb(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches across every cut-off and its 8 nearest floating-point neighbours on each side", () => {
    for (const cutoff of [380, 420, 440, 490, 510, 580, 645, 700, 780]) {
      for (const nm of neighbours(cutoff, 8)) {
        if (!Number.isFinite(nm)) continue;
        expect(sameRgb(nm)).toBe(true);
      }
    }
  });

  it("matches across 50,000 random values plus signed zeros, tiny and extreme inputs", () => {
    let seed = 0x20c7e519;
    const next = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const specials = [0, -0, 1e-12, -1e-12, -100, -1e9, 1e9, 379.9999, 780.0001];
    for (const nm of specials) {
      expect(sameRgb(nm)).toBe(true);
      expect(dimmedSpectrumRgb(nm)).toBe(legacyDimmedSpectrumRgb(nm));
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
      expect(dimmedSpectrumRgb(weird)).toBe(legacyDimmedSpectrumRgb(weird));
    }
  });

  it("preserves cache parity including signed zero and eviction past 1,024 entries", () => {
    expect(dimmedSpectrumRgb(0)).toBe("rgb(0,0,0)");
    expect(dimmedSpectrumRgb(-0)).toBe("rgb(0,0,0)");
    for (let i = 0; i < 1100; i++) {
      const nm = 380 + i * 0.35;
      expect(dimmedSpectrumRgb(nm)).toBe(legacyDimmedSpectrumRgb(nm));
    }
    expect(dimmedSpectrumRgb(550)).toBe(legacyDimmedSpectrumRgb(550));
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(
      DIMMED_SPECTRUM_RGB_RULE_SOURCE.replace("collapse { r: 255 * 0.6, g: 0, b: 0 }", "collapse { r: 7, g: 8, b: 9 }"),
    );
    const vm = new WlsCoreExecution(edited, { invocation: { name: "rgb", args: [740] } });
    vm.run();
    expect(vm.result).toEqual({ r: 7, g: 8, b: 9 });
    expect(runWlsDimmedSpectrumRgb(740).value).toEqual({ r: 153, g: 0, b: 0 });
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(DIMMED_SPECTRUM_RGB_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(DIMMED_SPECTRUM_RGB_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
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

  it("wires /start nmToRgb and /protocol wlToRgb to dimmedSpectrumRgb", () => {
    const startSrc = readFileSync("client/src/pages/start.tsx", "utf8");
    expect(startSrc).toContain('from "@shared/wls-dimmed-spectrum-rgb-rule"');
    expect(startSrc).toMatch(/function nmToRgb\(nm: number\): string \{\s*return dimmedSpectrumRgb\(nm\);\s*\}/);

    const protocolSrc = readFileSync("client/src/pages/protocol.tsx", "utf8");
    expect(protocolSrc).toContain('from "@shared/wls-dimmed-spectrum-rgb-rule"');
    expect(protocolSrc).toMatch(/function wlToRgb\(nm: number\): string \{\s*return dimmedSpectrumRgb\(nm\);\s*\}/);
  });
});
