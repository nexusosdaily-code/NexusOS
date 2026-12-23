/**
 * Stage 3 migration 19 — shared SpectralVisuals visible-spectrum RGB colour
 * rule (`nmToRgb` in `client/src/components/spectral-visuals.tsx`), authored
 * in WLS.
 *
 * `SpectralVisuals` (`SpectralPanel`, `RhythmGrid`, `CharTable`) is used across
 * `/encoding-lab`, `/wnsp-vm`, `/ce-code-writer` and `/spectral-workspace`.
 * Its `nmToRgb(nm)` helper maps `0` to the neutral dark swatch `rgb(40,44,52)`
 * and maps visible wavelengths (380–780 nm) with a 0.85 boost and 10% ambient
 * lift (`255 * (1 - 0.85) * 0.1`) so colours stay legible on dark panels.
 *
 * Every cut-off, channel formula, neutral swatch and ambient lift lives in the
 * WLS-CORE/1 source below and runs in the bounded VM. The TypeScript here is a
 * host adapter only: it checks the input is in WLS range, invokes `rgb(nm)`,
 * validates the returned `{ r, g, b }` channels, formats `rgb(r,g,b)` with
 * `Math.round`, and caches up to 1,024 entries. NaN, Infinity, non-numbers and
 * values beyond ±1,000,000,000 stay on the previous rule, which is retained
 * unchanged as `legacySpectralVisualsRgb` for differential tests and instant
 * rollback.
 *
 * Display-only. CE table encoding, accounts, routes, proofs and wallets are
 * not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const SPECTRAL_VISUALS_RGB_RULE_SOURCE = `WLS-CORE/1
field rgb(nm) {
resonate when nm == 0 {
collapse { r: 40, g: 44, b: 52 }
}
resonate when nm < 380 {
collapse { r: 255 * (1 - 0.85) * 0.1, g: 255 * (1 - 0.85) * 0.1, b: 255 * (1 - 0.85) * 0.1 }
}
resonate when nm < 440 {
collapse { r: ((440 - nm) / 60) * 255 * 0.85 + 255 * (1 - 0.85) * 0.1, g: 255 * (1 - 0.85) * 0.1, b: 255 * 0.85 + 255 * (1 - 0.85) * 0.1 }
}
resonate when nm < 490 {
collapse { r: 255 * (1 - 0.85) * 0.1, g: ((nm - 440) / 50) * 255 * 0.85 + 255 * (1 - 0.85) * 0.1, b: 255 * 0.85 + 255 * (1 - 0.85) * 0.1 }
}
resonate when nm < 510 {
collapse { r: 255 * (1 - 0.85) * 0.1, g: 255 * 0.85 + 255 * (1 - 0.85) * 0.1, b: ((510 - nm) / 20) * 255 * 0.85 + 255 * (1 - 0.85) * 0.1 }
}
resonate when nm < 580 {
collapse { r: ((nm - 510) / 70) * 255 * 0.85 + 255 * (1 - 0.85) * 0.1, g: 255 * 0.85 + 255 * (1 - 0.85) * 0.1, b: 255 * (1 - 0.85) * 0.1 }
}
resonate when nm < 645 {
collapse { r: 255 * 0.85 + 255 * (1 - 0.85) * 0.1, g: ((645 - nm) / 65) * 255 * 0.85 + 255 * (1 - 0.85) * 0.1, b: 255 * (1 - 0.85) * 0.1 }
}
resonate when nm <= 780 {
collapse { r: 255 * 0.85 + 255 * (1 - 0.85) * 0.1, g: 255 * (1 - 0.85) * 0.1, b: 255 * (1 - 0.85) * 0.1 }
}
collapse { r: 255 * (1 - 0.85) * 0.1, g: 255 * (1 - 0.85) * 0.1, b: 255 * (1 - 0.85) * 0.1 }
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const SPECTRAL_VISUALS_RGB_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

export interface SpectralVisualsRgb { r: number; g: number; b: number }

/** Previous TypeScript RGB rule (was `nmToRgb` in `client/src/components/spectral-visuals.tsx`), unchanged. Reference and rollback only. */
export function legacySpectralVisualsRgb(nm: number): string {
  if (!nm) return "rgb(40,44,52)";
  let r = 0, g = 0, b = 0;
  if (nm >= 380 && nm < 440) { r = -(nm - 440) / 60; b = 1; }
  else if (nm >= 440 && nm < 490) { g = (nm - 440) / 50; b = 1; }
  else if (nm >= 490 && nm < 510) { g = 1; b = -(nm - 510) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70; g = 1; }
  else if (nm >= 580 && nm < 645) { r = 1; g = -(nm - 645) / 65; }
  else if (nm >= 645 && nm <= 780) { r = 1; }
  const boost = 0.85;
  return `rgb(${Math.round(r * 255 * boost + 255 * (1 - boost) * 0.1)},${Math.round(g * 255 * boost + 255 * (1 - boost) * 0.1)},${Math.round(b * 255 * boost + 255 * (1 - boost) * 0.1)})`;
}

let program: CoreProgram | null = null;
function compiled(): CoreProgram {
  return (program ??= compileWlsCore(SPECTRAL_VISUALS_RGB_RULE_SOURCE));
}

function isChannel(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 255;
}

/** Runs the WLS `rgb` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsSpectralVisualsRgb(nm: number): { value: SpectralVisualsRgb; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "rgb", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS spectral-visuals rgb rule failed: ${vm.error}`);
  const rec = vm.result;
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error("WLS spectral-visuals rgb rule returned an unexpected value");
  const keys = Object.keys(rec);
  if (keys.length !== 3 || !("r" in rec) || !("g" in rec) || !("b" in rec))
    throw new Error("WLS spectral-visuals rgb rule returned an unexpected record shape");
  const { r, g, b } = rec as Record<string, unknown>;
  if (!isChannel(r) || !isChannel(g) || !isChannel(b))
    throw new Error("WLS spectral-visuals rgb rule returned an out-of-range channel");
  return { value: { r, g, b }, cycles: vm.cycleCount };
}

export const SPECTRAL_VISUALS_RGB_WLS_LIMIT = 1e9;

export function spectralVisualsRgbInWlsRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= SPECTRAL_VISUALS_RGB_WLS_LIMIT;
}

const CACHE_LIMIT = 1024;
const rgbCache = new Map<number, string>();

/** Visible-spectrum RGB colour string for SpectralVisuals components. */
export function spectralVisualsRgb(nm: number): string {
  if (SPECTRAL_VISUALS_RGB_RULE_IMPLEMENTATION !== "wls" || !spectralVisualsRgbInWlsRange(nm))
    return legacySpectralVisualsRgb(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = rgbCache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsSpectralVisualsRgb(nm);
  const formatted = `rgb(${Math.round(value.r)},${Math.round(value.g)},${Math.round(value.b)})`;
  if (rgbCache.size >= CACHE_LIMIT) rgbCache.delete(rgbCache.keys().next().value!);
  rgbCache.set(key, formatted);
  return formatted;
}
