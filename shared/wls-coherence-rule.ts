/**
 * Stage 3 migration 5 — Photonic Ledger coherence check, authored in WLS.
 *
 * The rule decides whether two wavelengths (in nm) are within the ±2.000 nm
 * calibration tolerance: the drift is the size of their difference, and the
 * check passes when the drift is at most the tolerance. It is used for a new
 * simulated block against the previous block's anchor, and for a manually
 * entered hardware reading against a block's anchor.
 *
 * The difference, sign removal, tolerance and comparison live in the
 * WLS-CORE/1 source below and run in the bounded VM. The TypeScript here is a
 * host adapter only: it checks the inputs, invokes the field and checks the
 * result shape. The status messages (which need 3-decimal number formatting)
 * stay in TypeScript.
 *
 * Display-only demonstration: "coherent"/"valid" is a label on blocks of a
 * ledger simulated in the visitor's browser. It does not approve, store or
 * authorise anything, and it does not feed fees, accounts or proofs.
 * The previous TypeScript rule is kept as `legacyCoherence` for rollback.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const COHERENCE_RULE_SOURCE = `WLS-CORE/1
tolerance := 2.0
field toleranceNm() {
collapse tolerance
}
field check(a, b) {
drift := a - b
resonate when drift <= 0 {
drift := 0 - drift
}
collapse { drift: drift, within: drift <= tolerance }
}
`;

export type CoherenceResult = { drift: number; within: boolean };

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const COHERENCE_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript rule, unchanged (tolerance 2.0 nm). Reference and rollback only. */
export const LEGACY_TOLERANCE_NM = 2.0;
export function legacyCoherence(a: number, b: number): CoherenceResult {
  const drift = Math.abs(a - b);
  return { drift, within: drift <= LEGACY_TOLERANCE_NM };
}

let program: CoreProgram | null = null;
const compiled = () => (program ??= compileWlsCore(COHERENCE_RULE_SOURCE));

function invoke(name: string, args: number[]) {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name, args } });
  vm.run();
  if (vm.error) throw new Error(`WLS coherence rule failed: ${vm.error}`);
  return { result: vm.result as unknown, cycles: vm.cycleCount };
}

/** Runs the WLS field directly. Throws on any VM or shape failure. */
export function runWlsCoherence(a: number, b: number): CoherenceResult & { cycles: number } {
  const { result: r, cycles } = invoke("check", [a, b]);
  if (r === null || typeof r !== "object" || Array.isArray(r) || Object.keys(r).length !== 2) throw new Error("WLS coherence rule returned an unexpected value");
  const { drift, within } = r as Record<string, unknown>;
  if (typeof drift !== "number" || !Number.isFinite(drift) || drift < 0 || typeof within !== "boolean") throw new Error("WLS coherence rule returned an unexpected value");
  return { drift, within, cycles };
}

/** The tolerance as written in the WLS source. */
export function wlsToleranceNm(): number {
  const { result } = invoke("toleranceNm", []);
  if (typeof result !== "number") throw new Error("WLS coherence rule returned an unexpected tolerance");
  return result;
}

/**
 * True when the WLS rule accepts these inputs. WLS numbers are finite and
 * whole numbers must stay exact, so inputs are limited to ±1,000,000,000 nm
 * (ledger wavelengths are 380–780 nm). NaN, Infinity and larger values stay on
 * the previous rule.
 */
export const COHERENCE_WLS_LIMIT_NM = 1e9;
export function coherenceInWlsRange(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= COHERENCE_WLS_LIMIT_NM && Math.abs(b) <= COHERENCE_WLS_LIMIT_NM;
}

export function coherence(a: number, b: number): CoherenceResult {
  if (COHERENCE_RULE_IMPLEMENTATION !== "wls" || !coherenceInWlsRange(a, b)) return legacyCoherence(a, b);
  const { drift, within } = runWlsCoherence(a, b);
  return { drift, within };
}
