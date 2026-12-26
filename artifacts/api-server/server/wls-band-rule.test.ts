import { describe, expect, it } from "vitest";
import {
  BAND_RULE_IMPLEMENTATION, BAND_RULE_SOURCE, LEGACY_BAND_TABLE, bandFor, bandTable, legacyBand,
  runWlsBand, runWlsBandTable,
} from "@shared/wls-band-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { CE_TABLE } from "@shared/wnsp-model";
import { getBandColor, getBandName } from "../../nexusos/src/utils/lambda-state";

const thresholds = [450, 490, 520, 565, 590, 625];
const MAX_CYCLES = 100;
const below = (x: number) => x - x * Number.EPSILON;
const above = (x: number) => x + x * Number.EPSILON;

describe("Stage 3 migrations 1 and 2 — WLS band rule and band table", () => {
  it("routes to the WLS implementation", () => {
    expect(BAND_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous implementation on a dense 0.01 nm grid from 300 to 900 nm", () => {
    let mismatches = 0;
    for (let i = 30000; i <= 90000; i++) {
      const nm = i / 100;
      const w = runWlsBand(nm), l = legacyBand(nm);
      if (w.name !== l.name || w.color !== l.color) mismatches++;
    }
    expect(mismatches).toBe(0);
  }, 30_000);

  it("matches exactly at, just below and just above every threshold", () => {
    for (const t of thresholds) for (const nm of [t, below(t), above(t), t - 1e-9, t + 1e-9]) {
      const { name, color } = runWlsBand(nm);
      expect({ name, color }).toEqual(legacyBand(nm));
    }
  });

  it("matches on every CE table wavelength and on out-of-range values", () => {
    for (const nm of [...CE_TABLE, 0, -0, -1, -1e15, 1e-300, 1e15, 9007199254740991, -9007199254740991]) {
      const { name, color } = runWlsBand(nm);
      expect({ name, color }).toEqual(legacyBand(nm));
    }
  });

  it("keeps non-finite input on the previous rule and the VM refuses it directly", () => {
    for (const nm of [NaN, Infinity, -Infinity]) expect(bandFor(nm)).toEqual(legacyBand(nm));
    expect(() => runWlsBand(NaN)).toThrow();
    expect(() => runWlsBand(Infinity)).toThrow();
  });

  it("serves the app helpers through the WLS rule with identical results", () => {
    for (const nm of [400, 470, 500, 540, 580, 600, 700]) {
      expect(getBandName(nm)).toBe(legacyBand(nm).name);
      expect(getBandColor(nm)).toBe(legacyBand(nm).color);
    }
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = BAND_RULE_SOURCE.replace("maxNm: 450", "maxNm: 460");
    const vm = new WlsCoreExecution(compileWlsCore(edited), { invocation: { name: "band", args: [455] } }).run();
    expect(vm.result).toEqual({ name: "SYSTEM", color: "#8b00ff" });
    expect(runWlsBand(455).name).toBe("AUTH");
  });

  it("uses no capabilities and no native band builtin", () => {
    const program = compileWlsCore(BAND_RULE_SOURCE);
    expect(program.code.some(i => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(BAND_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit/);
    const vm = new WlsCoreExecution(program, { invocation: { name: "band", args: [500] }, capabilities: {} }).run();
    // The only output is the VM's own field-definition notices, not program writes.
    expect(vm.output.every(line => /^Field defined: \w+\([\w, ]*\) — body awaits invocation$/.test(line))).toBe(true);
    expect(vm.output).toHaveLength(3);
    expect(vm.ledger).toEqual([]);
    expect(vm.channels.size).toBe(0);
  });

  it("stays within a small fixed work bound", () => {
    let max = 0;
    for (let nm = 300; nm <= 900; nm += 0.5) max = Math.max(max, runWlsBand(nm).cycles);
    expect(max).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("rejects wrong argument types instead of guessing", () => {
    const program = compileWlsCore(BAND_RULE_SOURCE);
    for (const arg of ["500", null, true, [500]]) {
      const vm = new WlsCoreExecution(program, { invocation: { name: "band", args: [arg as never] } }).run();
      expect(vm.error).toMatch(/finite WLS number/);
      expect(vm.result).toBeNull();
    }
  });

  it("serves the Hardware Spec band table from WLS, identical to the previous hand-typed table", () => {
    expect(runWlsBandTable()).toEqual(LEGACY_BAND_TABLE);
    expect(bandTable()).toEqual(LEGACY_BAND_TABLE);
    expect(Object.isFrozen(bandTable())).toBe(true);
    expect(bandTable()).toBe(bandTable());
  });

  it("keeps the band rule and the published table in agreement", () => {
    const rows = runWlsBandTable();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (i > 0) expect(row.minNm).toBe(rows[i - 1].maxNm);
      for (const nm of [row.minNm, (row.minNm + row.maxNm) / 2, below(row.maxNm)]) {
        if (i === rows.length - 1 || nm < row.maxNm) {
          const { name, color } = runWlsBand(nm);
          expect({ name, color }).toEqual({ name: row.name, color: row.color });
        }
      }
    }
  });

  it("changes the table and the rule together when the WLS data changes", () => {
    const edited = compileWlsCore(BAND_RULE_SOURCE.replace(/maxNm: 490/, "maxNm: 500").replace(/minNm: 490/, "minNm: 500"));
    const t = new WlsCoreExecution(edited, { invocation: { name: "table", args: [] } }).run().result as Record<string, { maxNm: number }>;
    expect(t.b2.maxNm).toBe(500);
    const r = new WlsCoreExecution(edited, { invocation: { name: "band", args: [495] } }).run().result;
    expect(r).toEqual({ name: "AUTH", color: "#0050ff" });
  });
});
