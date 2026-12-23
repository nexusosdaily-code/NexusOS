/**
 * Stage 3 migration 10 — Contract App band label and register colour,
 * authored in WLS.
 *
 * The Contract App (/contract-app) labels a wavelength with the same seven band
 * names and cut-offs as the Compression Explorer. Its band label therefore
 * reuses the migration 9 WLS `band(nm)` field instead of a second copy. The
 * page's register-dot colours are a different palette (seven ranges); they are
 * moved exactly into their own WLS-CORE/1 `color(nm)` field and are not merged
 * with the Explorer colours.
 *
 * The TypeScript here is a host adapter only: it checks the input is a WLS
 * number, invokes the field, checks the returned text and caches results.
 * NaN, Infinity, non-numbers and values beyond ±1,000,000,000 nm stay on the
 * previous rules, which are kept as `legacyContractAppBand` and
 * `legacyContractAppColor` for differential tests and instant rollback.
 *
 * Display-only. Contract parsing, the simulated VM, execution, fees, authority,
 * identity, storage and wallets are not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";
import { explorerBand, explorerInWlsRange } from "./wls-explorer-label-rule";

export const CONTRACT_APP_COLOR_RULE_SOURCE = `WLS-CORE/1
field color(nm) {
resonate when nm < 450 {
collapse "#8b00ff"
}
resonate when nm < 495 {
collapse "#2563eb"
}
resonate when nm < 520 {
collapse "#06b6d4"
}
resonate when nm < 565 {
collapse "#16a34a"
}
resonate when nm < 590 {
collapse "#ca8a04"
}
resonate when nm < 625 {
collapse "#ea580c"
}
collapse "#dc2626"
}
`;

/** Reversible routing switch: "wls" runs the WLS rules; "typescript" restores the previous rules. */
export const CONTRACT_APP_LABEL_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript band rule (was `nmToBand` on the Contract App page), unchanged. Reference and rollback only. */
export function legacyContractAppBand(nm: number): string {
  if (nm < 450) return "SYSTEM";
  if (nm < 495) return "AUTH";
  if (nm < 520) return "STREAM";
  if (nm < 565) return "LOGIC";
  if (nm < 590) return "INTERFACE";
  if (nm < 625) return "EVENT";
  return "STORAGE";
}

/** Previous TypeScript colour rule (was `nmToColor` on the Contract App page), unchanged. Reference and rollback only. */
export function legacyContractAppColor(nm: number): string {
  if (nm < 450) return "#8b00ff";
  if (nm < 495) return "#2563eb";
  if (nm < 520) return "#06b6d4";
  if (nm < 565) return "#16a34a";
  if (nm < 590) return "#ca8a04";
  if (nm < 625) return "#ea580c";
  return "#dc2626";
}

let program: CoreProgram | null = null;

/** Runs the WLS colour field directly (no cache). Throws on any VM or shape failure. */
export function runWlsContractAppColor(nm: number): { value: string; cycles: number } {
  program ??= compileWlsCore(CONTRACT_APP_COLOR_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name: "color", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS contract app color rule failed: ${vm.error}`);
  if (typeof vm.result !== "string" || !/^#[0-9a-f]{6}$/.test(vm.result))
    throw new Error("WLS contract app color rule returned an unexpected value");
  return { value: vm.result, cycles: vm.cycleCount };
}

const CACHE_LIMIT = 1024;
const cache = new Map<number, string>();

/** Band name for a wavelength on the Contract App (shared migration 9 WLS band field). */
export function contractAppBand(nm: number): string {
  if (CONTRACT_APP_LABEL_RULE_IMPLEMENTATION !== "wls") return legacyContractAppBand(nm);
  return explorerBand(nm);
}

/** Register-dot colour for a wavelength on the Contract App. */
export function contractAppColor(nm: number): string {
  if (CONTRACT_APP_LABEL_RULE_IMPLEMENTATION !== "wls" || !explorerInWlsRange(nm)) return legacyContractAppColor(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsContractAppColor(nm);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}
