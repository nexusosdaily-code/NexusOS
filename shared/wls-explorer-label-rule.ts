/**
 * Stage 3 migration 9 — Compression Explorer spectrum colour and band label,
 * authored in WLS.
 *
 * The Compression Explorer (/compression-explorer) labels a wavelength with a
 * spectrum colour and one of its own seven band names (SYSTEM, AUTH, STREAM,
 * LOGIC, INTERFACE, EVENT, STORAGE). These names deliberately differ from the
 * Photonic Ledger bands of migration 1 (CORE, UI); they are moved exactly as
 * they were and are not merged. The cut-offs, names, colours and branching live
 * in the WLS-CORE/1 source below and run in the bounded VM.
 *
 * The TypeScript here is a host adapter only: it checks the input is a WLS
 * number, invokes the field, checks the returned text and caches results.
 * NaN, Infinity, non-numbers and values beyond ±1,000,000,000 nm stay on the
 * previous rule. The previous rules are kept as `legacyExplorerColor` and
 * `legacyExplorerBand` for differential tests and instant rollback.
 *
 * Display-only. The Λ mass, energy and entropy figures, fees, authority,
 * identity, storage, network and wallets are not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const EXPLORER_LABEL_RULE_SOURCE = `WLS-CORE/1
field color(nm) {
resonate when nm < 380 {
collapse "#1a0033"
}
resonate when nm < 450 {
collapse "#6600cc"
}
resonate when nm < 495 {
collapse "#0044ff"
}
resonate when nm < 520 {
collapse "#00aaff"
}
resonate when nm < 565 {
collapse "#00cc44"
}
resonate when nm < 590 {
collapse "#aacc00"
}
resonate when nm < 625 {
collapse "#ffaa00"
}
resonate when nm < 780 {
collapse "#ff3300"
}
collapse "#330000"
}
field band(nm) {
resonate when nm < 450 {
collapse "SYSTEM"
}
resonate when nm < 495 {
collapse "AUTH"
}
resonate when nm < 520 {
collapse "STREAM"
}
resonate when nm < 565 {
collapse "LOGIC"
}
resonate when nm < 590 {
collapse "INTERFACE"
}
resonate when nm < 625 {
collapse "EVENT"
}
collapse "STORAGE"
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rules. */
export const EXPLORER_LABEL_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript colour rule (was `visNmToColor` on the page), unchanged. Reference and rollback only. */
export function legacyExplorerColor(nm: number): string {
  if (nm < 380) return "#1a0033";
  if (nm < 450) return "#6600cc";
  if (nm < 495) return "#0044ff";
  if (nm < 520) return "#00aaff";
  if (nm < 565) return "#00cc44";
  if (nm < 590) return "#aacc00";
  if (nm < 625) return "#ffaa00";
  if (nm < 780) return "#ff3300";
  return "#330000";
}

/** Previous TypeScript band rule (was `nmToBand` on the page), unchanged. Reference and rollback only. */
export function legacyExplorerBand(nm: number): string {
  if (nm < 450) return "SYSTEM";
  if (nm < 495) return "AUTH";
  if (nm < 520) return "STREAM";
  if (nm < 565) return "LOGIC";
  if (nm < 590) return "INTERFACE";
  if (nm < 625) return "EVENT";
  return "STORAGE";
}

export type ExplorerField = "color" | "band";
let program: CoreProgram | null = null;

/** Runs one WLS field directly (no cache). Throws on any VM or shape failure. */
export function runWlsExplorerLabel(field: ExplorerField, nm: number): { value: string; cycles: number } {
  program ??= compileWlsCore(EXPLORER_LABEL_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name: field, args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS explorer ${field} rule failed: ${vm.error}`);
  if (typeof vm.result !== "string" || vm.result.length === 0 || vm.result.length > 16)
    throw new Error(`WLS explorer ${field} rule returned an unexpected value`);
  return { value: vm.result, cycles: vm.cycleCount };
}

export const EXPLORER_WLS_LIMIT_NM = 1e9;
export function explorerInWlsRange(nm: unknown): nm is number {
  return typeof nm === "number" && Number.isFinite(nm) && Math.abs(nm) <= EXPLORER_WLS_LIMIT_NM;
}

const CACHE_LIMIT = 1024;
const cache = new Map<string, string>();

function label(field: ExplorerField, nm: number, legacy: (nm: number) => string): string {
  if (EXPLORER_LABEL_RULE_IMPLEMENTATION !== "wls" || !explorerInWlsRange(nm)) return legacy(nm);
  const key = `${field}:${Object.is(nm, -0) ? 0 : nm}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsExplorerLabel(field, nm);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

/** Spectrum colour for a wavelength on the Compression Explorer. */
export const explorerColor = (nm: number): string => label("color", nm, legacyExplorerColor);
/** Compression Explorer band name for a wavelength. */
export const explorerBand = (nm: number): string => label("band", nm, legacyExplorerBand);
