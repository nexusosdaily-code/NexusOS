/**
 * Stage 3 migration 20 — shared dimmed-edge visible-spectrum RGB colour rule
 * (`nmToRgb` in `client/src/pages/start.tsx` and `wlToRgb` in
 * `client/src/pages/protocol.tsx`), authored in WLS.
 *
 * Both `/start` and `/protocol` map visible wavelengths (380–780 nm) to
 * `rgb(r,g,b)` with a 0.6 edge dimming factor below 420 nm and above 700 nm,
 * and `rgb(0,0,0)` outside 380–780 nm.
 *
 * Every cut-off (380, 420, 440, 490, 510, 580, 645, 700 and 780 nm), channel
 * formula and 0.6 edge dimming factor lives in the WLS-CORE/1 source below and
 * runs in the bounded VM. The TypeScript here is a host adapter only: it checks
 * the input is in WLS range, invokes `rgb(nm)`, validates the returned
 * `{ r, g, b }` channels, formats `rgb(r,g,b)` with `Math.round`, and caches up
 * to 1,024 entries. NaN, Infinity, non-numbers and values beyond ±1,000,000,000
 * stay on the previous rule, which is retained unchanged as
 * `legacyDimmedSpectrumRgb` for differential tests and instant rollback.
 *
 * Display-only. CE table encoding, physics calculations, accounts, routes,
 * proofs and wallets are not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const DIMMED_SPECTRUM_RGB_RULE_SOURCE = `WLS-CORE/1
field rgb(nm) {
resonate when nm < 380 {
collapse { r: 0, g: 0, b: 0 }
}
resonate when nm < 420 {
collapse { r: ((440 - nm) / 60) * 255 * 0.6, g: 0, b: 255 * 0.6 }
}
resonate when nm < 440 {
collapse { r: ((440 - nm) / 60) * 255, g: 0, b: 255 }
}
resonate when nm < 490 {
collapse { r: 0, g: ((nm - 440) / 50) * 255, b: 255 }
}
resonate when nm < 510 {
collapse { r: 0, g: 255, b: ((510 - nm) / 20) * 255 }
}
resonate when nm < 580 {
collapse { r: ((nm - 510) / 70) * 255, g: 255, b: 0 }
}
resonate when nm < 645 {
collapse { r: 255, g: ((645 - nm) / 65) * 255, b: 0 }
}
resonate when nm <= 700 {
collapse { r: 255, g: 0, b: 0 }
}
resonate when nm <= 780 {
collapse { r: 255 * 0.6, g: 0, b: 0 }
}
collapse { r: 0, g: 0, b: 0 }
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const DIMMED_SPECTRUM_RGB_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

export interface DimmedSpectrumRgb { r: number; g: number; b: number }

/** Previous TypeScript RGB rule (was `nmToRgb` in `start.tsx` and `wlToRgb` in `protocol.tsx`), unchanged. Reference and rollback only. */
export function legacyDimmedSpectrumRgb(nm: number): string {
  let r = 0, g = 0, b = 0;
  if      (nm >= 380 && nm < 440) { r = -(nm - 440) / 60; b = 1; }
  else if (nm >= 440 && nm < 490) { g = (nm - 440) / 50;  b = 1; }
  else if (nm >= 490 && nm < 510) { g = 1; b = -(nm - 510) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70;  g = 1; }
  else if (nm >= 580 && nm < 645) { r = 1; g = -(nm - 645) / 65; }
  else if (nm >= 645 && nm <= 780) { r = 1; }
  const dim = nm < 420 || nm > 700 ? 0.6 : 1;
  return `rgb(${Math.round(r * 255 * dim)},${Math.round(g * 255 * dim)},${Math.round(b * 255 * dim)})`;
}

let program: CoreProgram | null = null;
function compiled(): CoreProgram {
  return (program ??= compileWlsCore(DIMMED_SPECTRUM_RGB_RULE_SOURCE));
}

function isChannel(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 255;
}

/** Runs the WLS `rgb` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsDimmedSpectrumRgb(nm: number): { value: DimmedSpectrumRgb; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "rgb", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS dimmed-spectrum rgb rule failed: ${vm.error}`);
  const rec = vm.result;
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error("WLS dimmed-spectrum rgb rule returned an unexpected value");
  const keys = Object.keys(rec);
  if (keys.length !== 3 || !("r" in rec) || !("g" in rec) || !("b" in rec))
    throw new Error("WLS dimmed-spectrum rgb rule returned an unexpected record shape");
  const { r, g, b } = rec as Record<string, unknown>;
  if (!isChannel(r) || !isChannel(g) || !isChannel(b))
    throw new Error("WLS dimmed-spectrum rgb rule returned an out-of-range channel");
  return { value: { r, g, b }, cycles: vm.cycleCount };
}

export const DIMMED_SPECTRUM_RGB_WLS_LIMIT = 1e9;

export function dimmedSpectrumRgbInWlsRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= DIMMED_SPECTRUM_RGB_WLS_LIMIT;
}

const CACHE_LIMIT = 1024;
const rgbCache = new Map<number, string>();

/** Dimmed-edge visible-spectrum RGB colour string for `/start` and `/protocol`. */
export function dimmedSpectrumRgb(nm: number): string {
  if (DIMMED_SPECTRUM_RGB_RULE_IMPLEMENTATION !== "wls" || !dimmedSpectrumRgbInWlsRange(nm))
    return legacyDimmedSpectrumRgb(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = rgbCache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsDimmedSpectrumRgb(nm);
  const formatted = `rgb(${Math.round(value.r)},${Math.round(value.g)},${Math.round(value.b)})`;
  if (rgbCache.size >= CACHE_LIMIT) rgbCache.delete(rgbCache.keys().next().value!);
  rgbCache.set(key, formatted);
  return formatted;
}
