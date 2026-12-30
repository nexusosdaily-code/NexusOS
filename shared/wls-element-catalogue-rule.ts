/**
 * Stage 3 migration 12 — Element Catalogue wavelength and colour,
 * authored in WLS.
 *
 * The Element Catalogue (/element-catalogue) maps each element's fractional
 * octave WDM channel (0–255) to a visible wavelength (380–780 nm) and then
 * maps that wavelength to a smooth RGB colour across six spectrum ranges
 * (cut-offs at 380, 440, 490, 510, 580 and 645 nm, scaled 0–200).
 *
 * Both formulas and all six spectrum ranges live in the WLS-CORE/1 source
 * below and run in the bounded VM. The TypeScript here is a host adapter
 * only: it checks the input is a WLS number, invokes the field, validates
 * the returned number or `{ r, g, b }` record, formats `rgb(r,g,b)` with
 * `Math.round`, and caches results. NaN, Infinity, non-numbers and values
 * beyond ±1,000,000,000 stay on the previous rules, which are kept unchanged
 * as `legacyElementWdmToNm` and `legacyElementColor` for differential tests
 * and instant rollback.
 *
 * Display-only. Atomic masses, octave calculations, energy deltas, accounts,
 * routes, proofs and wallets are not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const ELEMENT_CATALOGUE_RULE_SOURCE = `WLS-CORE/1
field wdmToNm(wdm) {
collapse 380 + (wdm / 255) * 400
}
field colorRgb(nm) {
resonate when nm < 380 {
collapse { r: 200, g: 0, b: 0 }
}
resonate when nm < 440 {
collapse { r: ((440 - nm) / 60) * 200, g: 0, b: 200 }
}
resonate when nm < 490 {
collapse { r: 0, g: ((nm - 440) / 50) * 200, b: 200 }
}
resonate when nm < 510 {
collapse { r: 0, g: 200, b: ((510 - nm) / 20) * 200 }
}
resonate when nm < 580 {
collapse { r: ((nm - 510) / 70) * 200, g: 200, b: 0 }
}
resonate when nm < 645 {
collapse { r: 200, g: ((645 - nm) / 65) * 200, b: 0 }
}
collapse { r: 200, g: 0, b: 0 }
}
`;

/** Reversible routing switch: "wls" runs the WLS rules; "typescript" restores the previous rules. */
export const ELEMENT_CATALOGUE_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript WDM-to-wavelength rule (was `wdmToNm` on the page), unchanged. Reference and rollback only. */
export function legacyElementWdmToNm(wdm: number): number {
  return 380 + (wdm / 255) * 400;
}

/** Previous TypeScript colour rule (was `nmToColor` on the page), unchanged. Reference and rollback only. */
export function legacyElementColor(nm: number): string {
  let r = 0, g = 0, b = 0;
  if      (nm >= 380 && nm < 440) { r = (440 - nm) / 60; g = 0; b = 1; }
  else if (nm >= 440 && nm < 490) { r = 0; g = (nm - 440) / 50; b = 1; }
  else if (nm >= 490 && nm < 510) { r = 0; g = 1; b = (510 - nm) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70; g = 1; b = 0; }
  else if (nm >= 580 && nm < 645) { r = 1; g = (645 - nm) / 65; b = 0; }
  else                             { r = 1; g = 0; b = 0; }
  return `rgb(${Math.round(r * 200)},${Math.round(g * 200)},${Math.round(b * 200)})`;
}

export interface ElementColorRgb { r: number; g: number; b: number }

let program: CoreProgram | null = null;
function compiled(): CoreProgram {
  return (program ??= compileWlsCore(ELEMENT_CATALOGUE_RULE_SOURCE));
}

function isChannel(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 200;
}

/** Runs the WLS `wdmToNm` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsElementWdmToNm(wdm: number): { value: number; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "wdmToNm", args: [wdm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS element catalogue wdmToNm rule failed: ${vm.error}`);
  if (typeof vm.result !== "number" || !Number.isFinite(vm.result))
    throw new Error("WLS element catalogue wdmToNm rule returned an unexpected value");
  return { value: vm.result, cycles: vm.cycleCount };
}

/** Runs the WLS `colorRgb` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsElementColorRgb(nm: number): { value: ElementColorRgb; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "colorRgb", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS element catalogue colorRgb rule failed: ${vm.error}`);
  const rec = vm.result;
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error("WLS element catalogue colorRgb rule returned an unexpected value");
  const keys = Object.keys(rec);
  if (keys.length !== 3 || !("r" in rec) || !("g" in rec) || !("b" in rec))
    throw new Error("WLS element catalogue colorRgb rule returned an unexpected record shape");
  const { r, g, b } = rec as Record<string, unknown>;
  if (!isChannel(r) || !isChannel(g) || !isChannel(b))
    throw new Error("WLS element catalogue colorRgb rule returned an out-of-range channel");
  return { value: { r, g, b }, cycles: vm.cycleCount };
}

export const ELEMENT_CATALOGUE_WLS_LIMIT = 1e9;
export function elementCatalogueInWlsRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= ELEMENT_CATALOGUE_WLS_LIMIT;
}

const CACHE_LIMIT = 1024;
const nmCache = new Map<number, number>();
const colorCache = new Map<number, string>();

/** Wavelength (nm) for an Element Catalogue WDM channel (0–255). */
export function elementCatalogueWdmToNm(wdm: number): number {
  if (ELEMENT_CATALOGUE_RULE_IMPLEMENTATION !== "wls" || !elementCatalogueInWlsRange(wdm))
    return legacyElementWdmToNm(wdm);
  const key = Object.is(wdm, -0) ? 0 : wdm;
  const hit = nmCache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsElementWdmToNm(wdm);
  if (nmCache.size >= CACHE_LIMIT) nmCache.delete(nmCache.keys().next().value!);
  nmCache.set(key, value);
  return value;
}

/** Visible-spectrum RGB colour string for an Element Catalogue wavelength. */
export function elementCatalogueColor(nm: number): string {
  if (ELEMENT_CATALOGUE_RULE_IMPLEMENTATION !== "wls" || !elementCatalogueInWlsRange(nm))
    return legacyElementColor(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = colorCache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsElementColorRgb(nm);
  const formatted = `rgb(${Math.round(value.r)},${Math.round(value.g)},${Math.round(value.b)})`;
  if (colorCache.size >= CACHE_LIMIT) colorCache.delete(colorCache.keys().next().value!);
  colorCache.set(key, formatted);
  return formatted;
}
