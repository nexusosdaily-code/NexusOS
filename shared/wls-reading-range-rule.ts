/**
 * Stage 3 migration 8 — Photonic Ledger reading-range check, authored in WLS.
 *
 * Before a manually entered spectrometer reading is compared with a simulated
 * block's anchor, it must be a visible-light wavelength: at least 380 nm and
 * at most 780 nm. The limits and the comparison live in the WLS-CORE/1 source
 * below and run in the bounded VM.
 *
 * The TypeScript here is a host adapter only: it checks the input is a WLS
 * number, invokes the field and checks the result is true or false. NaN,
 * Infinity, non-numbers and values beyond ±1,000,000,000 nm stay on the
 * previous rule, which refuses them exactly as before.
 *
 * Display-only demonstration: the reading check labels blocks of a ledger
 * simulated in the visitor's browser. It does not certify hardware, approve,
 * store or authorise anything. The previous rule is kept as `legacyReadingInRange`.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const READING_RANGE_RULE_SOURCE = `WLS-CORE/1
minNm := 380
maxNm := 780
field inRange(nm) {
collapse nm >= minNm && nm <= maxNm
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const READING_RANGE_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript rule, unchanged. Reference and rollback only. */
export function legacyReadingInRange(nm: number): boolean {
  return Number.isFinite(nm) && nm >= 380 && nm <= 780;
}

let program: CoreProgram | null = null;

/** Runs the WLS field directly. Throws on any VM or shape failure. */
export function runWlsReadingRange(nm: number): { inRange: boolean; cycles: number } {
  program ??= compileWlsCore(READING_RANGE_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name: "inRange", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS reading-range rule failed: ${vm.error}`);
  if (typeof vm.result !== "boolean") throw new Error("WLS reading-range rule returned an unexpected value");
  return { inRange: vm.result, cycles: vm.cycleCount };
}

export const READING_WLS_LIMIT_NM = 1e9;
export function readingInWlsRange(nm: unknown): nm is number {
  return typeof nm === "number" && Number.isFinite(nm) && Math.abs(nm) <= READING_WLS_LIMIT_NM;
}

export function readingInRange(nm: number): boolean {
  if (READING_RANGE_RULE_IMPLEMENTATION !== "wls" || !readingInWlsRange(nm)) return legacyReadingInRange(nm);
  return runWlsReadingRange(nm).inRange;
}
