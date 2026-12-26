import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_APP_COLOR_RULE_SOURCE, CONTRACT_APP_LABEL_RULE_IMPLEMENTATION, contractAppBand, contractAppColor,
  legacyContractAppBand, legacyContractAppColor, runWlsContractAppColor,
} from "@shared/wls-contract-app-label-rule";
import { runWlsExplorerLabel } from "@shared/wls-explorer-label-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";

const MAX_CYCLES = 40;
const same = (nm: number) =>
  runWlsContractAppColor(nm).value === legacyContractAppColor(nm) &&
  runWlsExplorerLabel("band", nm).value === legacyContractAppBand(nm);
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const nextUp = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] += 1n; return b[0]; };
const nextDown = (x: number) => { const b = new Float64Array([x]), u = new BigInt64Array(b.buffer); u[0] -= 1n; return b[0]; };
const THRESHOLDS = [450, 495, 520, 565, 590, 625];

describe("Stage 3 migration 10 — Contract App band label and register colour", () => {
  it("routes to the WLS implementation", () => {
    expect(CONTRACT_APP_LABEL_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rules at every hundredth of a nanometre from 300 to 900 nm", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      cases++; if (!same(nm)) mismatches++;
      if (i % 37 === 0) maxCycles = Math.max(maxCycles, runWlsContractAppColor(nm).cycles);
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
    expect(contractAppColor(nextDown(450))).toBe("#8b00ff");
    expect(contractAppColor(450)).toBe("#2563eb");
    expect(contractAppColor(625)).toBe("#dc2626");
    expect(contractAppBand(nextDown(520))).toBe("STREAM");
    expect(contractAppBand(520)).toBe("LOGIC");
  });

  it("keeps the page's own palette, distinct from the Compression Explorer colours", () => {
    const colours = new Set<string>();
    for (let nm = 380; nm <= 780; nm += 0.5) colours.add(contractAppColor(nm));
    expect([...colours]).toEqual(["#8b00ff", "#2563eb", "#06b6d4", "#16a34a", "#ca8a04", "#ea580c", "#dc2626"]);
    expect(runWlsExplorerLabel("color", 530).value).not.toBe(contractAppColor(530));
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261203 + 10);
    let mismatches = 0;
    for (const nm of [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, -450, 0.1 + 0.2 + 449.7]) if (!same(nm)) mismatches++;
    for (let i = 0; i < 50000; i++) {
      const nm = r() < 0.7 ? 360 + r() * 440 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!same(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite and out-of-range input (such as unparsable text) on the previous rules", () => {
    for (const nm of [NaN, Infinity, -Infinity, 1e9 + 1, -1e9 - 1, Number.MAX_VALUE, parseFloat("abc")]) {
      expect(contractAppColor(nm)).toBe(legacyContractAppColor(nm));
      expect(contractAppBand(nm)).toBe(legacyContractAppBand(nm));
    }
  });

  it("returns the same answer from the cache as from a direct run", () => {
    for (const nm of [400, 400, 600.5, 600.5, -0, 0]) {
      expect(contractAppColor(nm)).toBe(runWlsContractAppColor(nm).value);
      expect(contractAppBand(nm)).toBe(runWlsExplorerLabel("band", nm).value);
    }
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(CONTRACT_APP_COLOR_RULE_SOURCE.replace('collapse "#16a34a"', 'collapse "#000000"'));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "color", args: [530] } });
    vm.run();
    expect(vm.result).toBe("#000000");
    expect(runWlsContractAppColor(530).value).toBe("#16a34a");
  });

  it("uses no capabilities, effects or program output, and refuses wrong argument types", () => {
    const program = compileWlsCore(CONTRACT_APP_COLOR_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(CONTRACT_APP_COLOR_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const ok = new WlsCoreExecution(program, { invocation: { name: "color", args: [500] } });
    ok.run();
    expect(ok.error).toBeNull();
    expect(ok.ledger).toEqual([]);
    for (const arg of ["500", null, true]) {
      const vm = new WlsCoreExecution(program, { invocation: { name: "color", args: [arg as never] } });
      vm.run();
      expect(vm.error).not.toBeNull();
    }
  });
});

describe("Stage 3 migration 15 & 16 — shared band and colour consumers", () => {
  const CONSUMER_PAGES = [
    "client/src/pages/wavelength-lang.tsx",
    "client/src/pages/mobile-sdk.tsx",
    "client/src/pages/divergence-test.tsx",
    "client/src/pages/learn.tsx",
    "client/src/pages/wnsp-vm.tsx",
    "client/src/pages/spectral-ide.tsx",
  ];

  it.each(CONSUMER_PAGES)("wires nmToColor and nmToBand to the WLS rules in %s", (filePath) => {
    const src = readFileSync(filePath, "utf8");
    expect(src).toContain('from "@shared/wls-contract-app-label-rule"');
    expect(src).toMatch(/function nmToColor\(nm: number\)(?:: string)? \{\s*return contractAppColor\(nm\);\s*\}/);
    expect(src).toMatch(/function nmToBand\(nm: number\)(?:: string)? \{\s*return contractAppBand\(nm\);\s*\}/);
  });
});

describe("Stage 3 migration 18 — shared band-only consumers", () => {
  const BAND_ONLY_PAGES = [
    "client/src/pages/spectral-router.tsx",
    "client/src/pages/spectral-search.tsx",
    "client/src/pages/sop.tsx",
  ];

  it.each(BAND_ONLY_PAGES)("wires nmToBand to contractAppBand in %s", (filePath) => {
    const src = readFileSync(filePath, "utf8");
    expect(src).toContain('from "@shared/wls-contract-app-label-rule"');
    expect(src).toMatch(/function nmToBand\(nm: number\)(?:: string)? \{\s*return contractAppBand\(nm\);\s*\}/);
  });
});
