/**
 * Stage 3 migration 7 — Photonic Ledger block wavelength anchor, authored in WLS.
 *
 * A simulated block's anchor is the average of its transactions' mean
 * wavelengths: add them in order, then divide by how many there are. That rule
 * lives in the WLS-CORE/1 source below and runs in the bounded VM. The adding
 * order matches the previous rule exactly, so results are bit-for-bit equal.
 *
 * The TypeScript here is a host adapter only: it checks the input, invokes the
 * field and checks the result. Rounding the anchor to 3 decimals for display
 * and for the stored block stays in TypeScript (WLS-CORE has no decimal
 * formatting), as does the block fingerprint that reads the rounded anchor.
 *
 * Display-only demonstration: used for blocks of a ledger simulated in the
 * visitor's browser (Photonic Ledger and P2P Sync Simulator pages). It does
 * not feed fees, accounts or stored server records. The previous TypeScript
 * rule is kept as `legacyAnchor` for rollback.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const ANCHOR_RULE_SOURCE = `WLS-CORE/1
field anchor(values) {
total := 0
count := 0
propagate over values {
total := total + item
count := count + 1
}
collapse total / count
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const ANCHOR_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript rule, unchanged (sum in order, divide by count). Reference and rollback only. */
export function legacyAnchor(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0) / values.length;
}

let program: CoreProgram | null = null;

/** Runs the WLS field directly. Throws on any VM or shape failure. */
export function runWlsAnchor(values: readonly number[]): { anchor: number; cycles: number } {
  program ??= compileWlsCore(ANCHOR_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name: "anchor", args: [[...values]] } });
  vm.run();
  if (vm.error) throw new Error(`WLS anchor rule failed: ${vm.error}`);
  const r = vm.result;
  if (typeof r !== "number" || !Number.isFinite(r)) throw new Error("WLS anchor rule returned an unexpected value");
  return { anchor: r, cycles: vm.cycleCount };
}

/**
 * True when the WLS rule accepts this input: 1–200 finite numbers (the loop
 * costs 9 VM cycles per value, so 200 values use 1,812 of the 2,048-cycle
 * limit), each within ±1,000,000,000 nm so WLS numbers stay exact
 * (ledger wavelengths are 380–780 nm). Anything else stays on the previous rule.
 */
export const ANCHOR_WLS_LIMIT_NM = 1e9;
export const ANCHOR_WLS_MAX_VALUES = 200;
export function anchorInWlsRange(values: unknown): values is number[] {
  return Array.isArray(values) && values.length > 0 && values.length <= ANCHOR_WLS_MAX_VALUES &&
    values.every(v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= ANCHOR_WLS_LIMIT_NM);
}

export function blockAnchor(values: readonly number[]): number {
  if (ANCHOR_RULE_IMPLEMENTATION !== "wls" || !anchorInWlsRange(values)) return legacyAnchor(values);
  return runWlsAnchor(values).anchor;
}
