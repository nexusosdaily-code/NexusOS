import { describe, expect, it } from "vitest";
import { legacyOam, OAM_RULE_IMPLEMENTATION, OAM_RULE_SOURCE, oamChannel, oamInWlsRange, runWlsOam } from "@shared/wls-oam-rule";
import { compileWlsCore2, runWlsCore2 } from "@shared/wls-core2";
import { VM_MAX_CYCLES } from "@shared/vm-security";
import { LambdaStateMachine } from "../../nexusos/src/utils/lambda-state";

const MAX_CYCLES = 1900;

// Deterministic pseudo-random text (mulberry32), mixing ASCII, Māori macrons,
// accents, combining marks, CJK, emoji and lone surrogates.
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const POOL = ["a", "Z", " ", "0", "ā", "ē", "ī", "ō", "ū", "é", "\u0301", "中", "😀", "🌊", "\ud800", "\udfff", "\u0000", "\uffff", "Ψ", "λ"];
function randomText(r: () => number, n: number) {
  let s = ""; for (let i = 0; i < n; i++) s += POOL[Math.floor(r() * POOL.length)]; return s;
}

describe("Stage 3 migration 4 — Photonic Ledger OAM channel number", () => {
  it("routes to the WLS implementation", () => {
    expect(OAM_RULE_IMPLEMENTATION).toBe("wls");
  });

  it("matches the previous rule for every single UTF-16 unit, including lone surrogates", () => {
    let mismatches = 0;
    for (let u = 0; u <= 0xffff; u++) { const t = String.fromCharCode(u); if (runWlsOam(t).oam !== legacyOam(t)) mismatches++; }
    expect(mismatches).toBe(0);
  });

  it("matches the previous rule for astral characters across all planes", () => {
    let mismatches = 0, n = 0;
    for (let cp = 0x10000; cp <= 0x10ffff; cp += 97) { const t = String.fromCodePoint(cp); n++; if (runWlsOam(t).oam !== legacyOam(t)) mismatches++; }
    expect(n).toBeGreaterThan(10000);
    expect(mismatches).toBe(0);
  });

  it("matches the previous rule for mixed text of every length up to 256 characters", () => {
    const r = rng(20261202);
    let mismatches = 0, maxCycles = 0, cases = 0;
    for (let len = 0; len <= 256; len++) for (let k = 0; k < 8; k++) {
      const t = randomText(r, len);
      const w = runWlsOam(t); maxCycles = Math.max(maxCycles, w.cycles); cases++;
      if (w.oam !== legacyOam(t)) mismatches++;
    }
    expect(cases).toBe(257 * 8);
    expect(mismatches).toBe(0);
    expect(maxCycles).toBeLessThanOrEqual(MAX_CYCLES);
    expect(MAX_CYCLES).toBeLessThan(VM_MAX_CYCLES);
  });

  it("keeps longer text on the previous rule, with the same answer", () => {
    const long = "ā".repeat(257);
    expect(oamInWlsRange("x".repeat(256))).toBe(true);
    expect(oamInWlsRange(long)).toBe(false);
    expect(oamChannel(long)).toBe(legacyOam(long));
    // 256 emoji are 512 UTF-16 units but 256 characters, so they stay in WLS.
    expect(oamInWlsRange("😀".repeat(256))).toBe(true);
    expect(oamChannel("😀".repeat(256))).toBe(legacyOam("😀".repeat(256)));
  });

  it("serves the Photonic Ledger through the WLS rule", () => {
    const machine = new LambdaStateMachine();
    const genesis = machine.getChain()[0].transactions[0];
    expect(genesis.psiChannel).toMatch(new RegExp(`,${legacyOam("NEXUSOS_WNSP_GENESIS_CORE")},H\\)$`));
    const tx = machine.compileTransaction("Kia ora 🌊");
    expect(tx.psiChannel).toMatch(new RegExp(`,${legacyOam("Kia ora 🌊")},H\\)$`));
  });

  it("executes the WLS source rather than a host shortcut", () => {
    const edited = compileWlsCore2(OAM_RULE_SOURCE.replace("sum % 50", "sum % 7"));
    const vm = runWlsCore2(edited, { invocation: { name: "oam", args: ["hello"] } });
    expect(vm.result).toBe(532 % 7);
    expect(runWlsOam("hello").oam).toBe(532 % 50);
  });

  it("uses no capabilities, effects or program output", () => {
    const program = compileWlsCore2(OAM_RULE_SOURCE);
    expect(program.core.code.some(i => i.op === "EFFECT" || i.op === "OUTPUT")).toBe(false);
    expect(OAM_RULE_SOURCE).not.toMatch(/physics\.|spectral_ledger|broadcast|print|observe|absorb|entangle|emit|files\./);
    const vm = runWlsCore2(program, { invocation: { name: "oam", args: ["abc"] }, capabilities: {} });
    expect(vm.error).toBeNull();
    expect(vm.ledger).toEqual([]);
    expect(vm.channels.size).toBe(0);
  });
});
