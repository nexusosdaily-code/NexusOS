/**
 * Stage 3 migration 6 — Photonic Ledger WDM channel number, authored in WLS.
 *
 * The WDM part of a locally simulated transaction's Ψ(wdm,oam,H) label is the
 * ledger grid index of its mean wavelength: subtract 380 nm, divide by the
 * 3.125 nm table step, round down, and keep the result within 0–255.
 * That rule lives in the WLS-CORE/1 source below and runs in the bounded VM.
 * WLS-CORE has no round-down function, so the source removes the fractional
 * part (x - x % 1), which gives the same whole number for non-negative x.
 *
 * The TypeScript here is a host adapter only: it checks the input, invokes the
 * field and checks the result. The label text format stays in TypeScript.
 *
 * Display-only: the label is shown on simulated blocks in the Photonic Ledger
 * and P2P Sync Simulator pages. It does not feed transaction IDs, block
 * fingerprints, accounts, fees or stored records. The shared ledger mapping
 * `ledgerWdm` (shared/wnsp-model.ts) is unchanged and remains the previous
 * rule for rollback; it is not replaced for any other caller.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";
import { ledgerWdm } from "./wnsp-model";

export const WDM_RULE_SOURCE = `WLS-CORE/1
nmMin := 380
stepNm := 3.125
channels := 256
field wdm(nm) {
x := (nm - nmMin) / stepNm
resonate when x < 0 {
collapse 0
}
resonate when x >= channels {
collapse channels - 1
}
collapse x - x % 1
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const WDM_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript rule, unchanged (shared ledger mapping). Reference and rollback only. */
export const legacyWdm = ledgerWdm;

let program: CoreProgram | null = null;

/** Runs the WLS field directly. Throws on any VM or shape failure. */
export function runWlsWdm(nm: number): { wdm: number; cycles: number } {
  program ??= compileWlsCore(WDM_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name: "wdm", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS WDM rule failed: ${vm.error}`);
  const r = vm.result;
  if (typeof r !== "number" || !Number.isInteger(r) || r < 0 || r > 255) throw new Error("WLS WDM rule returned an unexpected value");
  return { wdm: r, cycles: vm.cycleCount };
}

/**
 * True when the WLS rule accepts this input. WLS whole numbers must stay
 * exact, so inputs are limited to ±1,000,000,000 nm (ledger wavelengths are
 * 380–780 nm). NaN, Infinity and larger values stay on the previous rule,
 * which refuses non-finite input exactly as before.
 */
export const WDM_WLS_LIMIT_NM = 1e9;
export function wdmInWlsRange(nm: unknown): nm is number {
  return typeof nm === "number" && Number.isFinite(nm) && Math.abs(nm) <= WDM_WLS_LIMIT_NM;
}

export function wdmChannel(nm: number): number {
  if (WDM_RULE_IMPLEMENTATION !== "wls" || !wdmInWlsRange(nm)) return legacyWdm(nm);
  return runWlsWdm(nm).wdm;
}
