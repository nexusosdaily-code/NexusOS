import { describe, expect, it } from "vitest";
import {
  WDM_RULE_IMPLEMENTATION, WDM_RULE_SOURCE, legacyWdm, runWlsWdm, wdmChannel, wdmInWlsRange,
} from "@shared/wls-wdm-rule";
import { compileWlsCore, WlsCoreExecution } from "@shared/wls-core-runtime";
import { CE_TABLE, ledgerWdm } from "@shared/wnsp-model";
import { LambdaStateMachine } from "../../nexusos/src/utils/lambda-state";

const MAX_CYCLES = 40;
const same = (nm: number) => Object.is(runWlsWdm(nm).wdm, legacyWdm(nm));
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe("Stage 3 migration 6 — Photonic Ledger WDM channel number", () => {
  it("routes to the WLS implementation and keeps the shared mapping as the previous rule", () => {
    expect(WDM_RULE_IMPLEMENTATION).toBe("wls");
    expect(legacyWdm).toBe(ledgerWdm);
  });

  it("matches the previous rule at every thousandth of a nanometre from 370 to 1,190 nm", () => {
    let cases = 0, mismatches = 0, maxCycles = 0;
    for (let i = 370000; i <= 1190000; i++) {
      const nm = i / 1000;
      cases++; if (!same(nm)) mismatches++;
      if (i % 97 === 0) maxCycles = Math.max(maxCycles, runWlsWdm(nm).cycles);
    }
    expect(cases).toBe(820001);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
  });

  it("matches exactly on every grid boundary and its nearest neighbours, including the 0 and 255 clamps", () => {
    let mismatches = 0;
    for (let k = -2; k <= 258; k++) {
      const edge = 380 + k * 3.125;
      for (const nm of [edge, edge - 1e-9, edge + 1e-9, edge - Number.EPSILON * 1024, edge + Number.EPSILON * 1024, edge - 1e-13, edge + 1e-13]) {
        if (!same(nm)) mismatches++;
      }
    }
    for (const nm of CE_TABLE) if (!same(nm)) mismatches++;
    expect(mismatches).toBe(0);
    expect(wdmChannel(CE_TABLE[127])).toBe(127);
    expect(wdmChannel(379.999)).toBe(0);
    expect(wdmChannel(1180)).toBe(255);
    expect(wdmChannel(1179.999)).toBe(255);
    expect(wdmChannel(1176.874)).toBe(254);
  });

  it("matches on random and extreme finite numbers, including signed zeros and tiny values", () => {
    const r = rng(20261202);
    let mismatches = 0;
    const special = [0, -0, Number.MIN_VALUE, -Number.MIN_VALUE, 1e-300, 1e9, -1e9, 999999999.5, 380, 380 - 1e-12, 0.1 + 0.2 + 379.7];
    for (const nm of special) if (wdmInWlsRange(nm) && !same(nm)) mismatches++;
    for (let i = 0; i < 100000; i++) {
      const nm = r() < 0.7 ? 380 + r() * 400 : (r() - 0.5) * 10 ** Math.floor(r() * 12 - 2);
      if (!same(nm)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("keeps non-finite and out-of-range input on the previous rule with the same answer or refusal", () => {
    for (const nm of [NaN, Infinity, -Infinity]) {
      expect(wdmInWlsRange(nm)).toBe(false);
      expect(() => wdmChannel(nm)).toThrow(RangeError);
    }
    for (const nm of [1e9 + 1, -1e9 - 1, Number.MAX_VALUE, -Number.MAX_VALUE]) {
      expect(wdmInWlsRange(nm)).toBe(false);
      expect(wdmChannel(nm)).toBe(legacyWdm(nm));
    }
  });

  it("serves the Photonic Ledger transaction labels through the WLS rule", () => {
    const machine = new LambdaStateMachine();
    const tx = machine.compileTransaction("Kia ora 🌊");
    const wdm = legacyWdm(tx.spectralFingerprint.mean_lambda_nm);
    expect(tx.psiChannel).toMatch(new RegExp(`^Ψ\\(${wdm},\\d+,H\\)$`));
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore(WDM_RULE_SOURCE.replace("stepNm := 3.125", "stepNm := 6.25"));
    const vm = new WlsCoreExecution(edited, { invocation: { name: "wdm", args: [500] } });
    vm.run();
    expect(vm.result).toBe(19);
    expect(runWlsWdm(500).wdm).toBe(38);
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore(WDM_RULE_SOURCE);
    expect(program.code.some((i: { op: string }) => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(WDM_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const vm = new WlsCoreExecution(program, { invocation: { name: "wdm", args: [500] } });
    vm.run();
    expect(vm.error).toBeNull();
    expect(vm.ledger).toEqual([]);
  });
});
