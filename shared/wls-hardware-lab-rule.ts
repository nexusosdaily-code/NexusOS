/**
 * Stage 3 migration 13 — Hardware Lab RGB colour, spectrum band label and
 * 3-LED GPIO PWM rules, authored in WLS.
 *
 * The Hardware Lab (/hardware-lab, a protected page) uses three pure display
 * rules to turn a wavelength (nm) into:
 *   1. `rgb(nm)`  — UV, visible-spectrum and near-IR RGB colour (0–255),
 *   2. `band(nm)` — nine-range spectrum band label and hex swatch colour,
 *   3. `gpio(nm)` — 3-LED RGB laser PWM duty-cycle channels (0–255).
 *
 * Every cut-off, formula, band name and hex colour lives in the WLS-CORE/1
 * source below and runs in the bounded VM. The TypeScript here is a host
 * adapter only: it checks the input is a WLS number, invokes the field,
 * validates the returned record, rounds/formats for CSS or GPIO, and caches
 * up to 1,024 entries (returning fresh copies for object results). NaN,
 * Infinity, non-numbers and values beyond ±1,000,000,000 stay on the previous
 * rules, which are kept unchanged as `legacyHardwareLabRgb`,
 * `legacyHardwareLabBand` and `legacyHardwareLabGpio` for differential tests
 * and instant rollback.
 *
 * Display-only. Calibration requests, spectrometer inputs, accounts, routes,
 * proofs and wallets are not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const HARDWARE_LAB_RULE_SOURCE = `WLS-CORE/1
field rgb(nm) {
resonate when nm < 350 {
collapse { r: 0, g: 0, b: 0 }
}
resonate when nm < 380 {
collapse { r: 102, g: 0, b: 204 }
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
resonate when nm <= 780 {
collapse { r: 255, g: 0, b: 0 }
}
collapse { r: 153, g: 0, b: 0 }
}
field band(nm) {
resonate when nm < 380 {
collapse { label: "UV", color: "#7c3aed" }
}
resonate when nm < 450 {
collapse { label: "Violet", color: "#8b00ff" }
}
resonate when nm < 490 {
collapse { label: "Blue", color: "#2563eb" }
}
resonate when nm < 520 {
collapse { label: "Cyan", color: "#06b6d4" }
}
resonate when nm < 565 {
collapse { label: "Green", color: "#16a34a" }
}
resonate when nm < 590 {
collapse { label: "Yellow", color: "#ca8a04" }
}
resonate when nm < 625 {
collapse { label: "Orange", color: "#ea580c" }
}
resonate when nm <= 780 {
collapse { label: "Red", color: "#dc2626" }
}
collapse { label: "Near-IR", color: "#7f1d1d" }
}
field gpio(nm) {
resonate when nm < 450 {
collapse { r: 0, g: 0, b: 255 }
}
resonate when nm < 490 {
collapse { r: 0, g: (80 * (nm - 450)) / 40, b: (255 * (490 - nm)) / 40 }
}
resonate when nm < 520 {
collapse { r: 0, g: 255, b: 0 }
}
resonate when nm < 565 {
collapse { r: (100 * (nm - 520)) / 45, g: 255, b: 0 }
}
resonate when nm < 590 {
collapse { r: 255, g: (255 * (590 - nm)) / 25, b: 0 }
}
collapse { r: 255, g: 0, b: 0 }
}
`;

/** Reversible routing switch: "wls" runs the WLS rules; "typescript" restores the previous rules. */
export const HARDWARE_LAB_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

export interface HardwareLabRgb { r: number; g: number; b: number }
export interface HardwareLabBand { label: string; color: string }

/** Previous TypeScript RGB rule (was `wlToRgb` on `/hardware-lab`), unchanged. Reference and rollback only. */
export function legacyHardwareLabRgb(nm: number): string {
  let r = 0, g = 0, b = 0;
  if (nm >= 350 && nm < 380) { r = 0.4; g = 0; b = 0.8; }
  else if (nm >= 380 && nm < 440) { r = -(nm - 440) / 60; b = 1; }
  else if (nm >= 440 && nm < 490) { g = (nm - 440) / 50; b = 1; }
  else if (nm >= 490 && nm < 510) { g = 1; b = -(nm - 510) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70; g = 1; }
  else if (nm >= 580 && nm < 645) { r = 1; g = -(nm - 645) / 65; }
  else if (nm >= 645 && nm <= 780) { r = 1; }
  else if (nm > 780) { r = 0.6; g = 0; b = 0; }
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return `rgb(${clamp(r)},${clamp(g)},${clamp(b)})`;
}

/** Previous TypeScript band rule (was `bandOf` on `/hardware-lab`), unchanged. Reference and rollback only. */
export function legacyHardwareLabBand(nm: number): HardwareLabBand {
  if (nm < 380)  return { label: "UV",          color: "#7c3aed" };
  if (nm < 450)  return { label: "Violet",       color: "#8b00ff" };
  if (nm < 490)  return { label: "Blue",         color: "#2563eb" };
  if (nm < 520)  return { label: "Cyan",         color: "#06b6d4" };
  if (nm < 565)  return { label: "Green",        color: "#16a34a" };
  if (nm < 590)  return { label: "Yellow",       color: "#ca8a04" };
  if (nm < 625)  return { label: "Orange",       color: "#ea580c" };
  if (nm <= 780) return { label: "Red",          color: "#dc2626" };
  return               { label: "Near-IR",       color: "#7f1d1d" };
}

/** Previous TypeScript GPIO PWM rule (was `wlToGPIO` on `/hardware-lab`), unchanged. Reference and rollback only. */
export function legacyHardwareLabGpio(nm: number): HardwareLabRgb {
  let r = 0, g = 0, b = 0;
  if (nm < 450) { b = 255; r = 0; g = 0; }
  else if (nm < 490) { b = Math.round(255 * (490 - nm) / 40); g = Math.round(80 * (nm - 450) / 40); }
  else if (nm < 520) { b = 0; g = 255; }
  else if (nm < 565) { g = 255; r = Math.round(100 * (nm - 520) / 45); }
  else if (nm < 590) { g = Math.round(255 * (590 - nm) / 25); r = 255; }
  else if (nm < 625) { g = 0; r = 255; }
  else { r = 255; g = 0; b = 0; }
  return { r, g, b };
}

let program: CoreProgram | null = null;
function compiled(): CoreProgram {
  return (program ??= compileWlsCore(HARDWARE_LAB_RULE_SOURCE));
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
function isChannel(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 255;
}

function validateRgbRecord(rec: unknown, label: string): HardwareLabRgb {
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error(`WLS hardware lab ${label} rule returned an unexpected value`);
  const keys = Object.keys(rec);
  if (keys.length !== 3 || !("r" in rec) || !("g" in rec) || !("b" in rec))
    throw new Error(`WLS hardware lab ${label} rule returned an unexpected record shape`);
  const { r, g, b } = rec as Record<string, unknown>;
  if (!isChannel(r) || !isChannel(g) || !isChannel(b))
    throw new Error(`WLS hardware lab ${label} rule returned an out-of-range channel`);
  return { r, g, b };
}

/** Runs the WLS `rgb` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsHardwareLabRgb(nm: number): { value: HardwareLabRgb; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "rgb", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS hardware lab rgb rule failed: ${vm.error}`);
  return { value: validateRgbRecord(vm.result, "rgb"), cycles: vm.cycleCount };
}

/** Runs the WLS `band` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsHardwareLabBand(nm: number): { value: HardwareLabBand; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "band", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS hardware lab band rule failed: ${vm.error}`);
  const rec = vm.result;
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error("WLS hardware lab band rule returned an unexpected value");
  const keys = Object.keys(rec);
  if (keys.length !== 2 || !("label" in rec) || !("color" in rec))
    throw new Error("WLS hardware lab band rule returned an unexpected record shape");
  const { label, color } = rec as Record<string, unknown>;
  if (typeof label !== "string" || label.length === 0 || label.length > 32)
    throw new Error("WLS hardware lab band rule returned an unexpected label");
  if (typeof color !== "string" || !HEX_COLOR.test(color))
    throw new Error("WLS hardware lab band rule returned an unexpected colour");
  return { value: { label, color }, cycles: vm.cycleCount };
}

/** Runs the WLS `gpio` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsHardwareLabGpio(nm: number): { value: HardwareLabRgb; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "gpio", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS hardware lab gpio rule failed: ${vm.error}`);
  return { value: validateRgbRecord(vm.result, "gpio"), cycles: vm.cycleCount };
}

export const HARDWARE_LAB_WLS_LIMIT = 1e9;
export function hardwareLabInWlsRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= HARDWARE_LAB_WLS_LIMIT;
}

const CACHE_LIMIT = 1024;
const rgbCache = new Map<number, string>();
const bandCache = new Map<number, HardwareLabBand>();
const gpioCache = new Map<number, HardwareLabRgb>();

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** UV, visible-spectrum and near-IR RGB colour string for Hardware Lab. */
export function hardwareLabRgb(nm: number): string {
  if (HARDWARE_LAB_RULE_IMPLEMENTATION !== "wls" || !hardwareLabInWlsRange(nm))
    return legacyHardwareLabRgb(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = rgbCache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsHardwareLabRgb(nm);
  const formatted = `rgb(${clamp255(value.r)},${clamp255(value.g)},${clamp255(value.b)})`;
  if (rgbCache.size >= CACHE_LIMIT) rgbCache.delete(rgbCache.keys().next().value!);
  rgbCache.set(key, formatted);
  return formatted;
}

/** Nine-range spectrum band label and swatch colour for Hardware Lab. */
export function hardwareLabBand(nm: number): HardwareLabBand {
  if (HARDWARE_LAB_RULE_IMPLEMENTATION !== "wls" || !hardwareLabInWlsRange(nm))
    return legacyHardwareLabBand(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = bandCache.get(key);
  if (hit !== undefined) return { ...hit };
  const { value } = runWlsHardwareLabBand(nm);
  if (bandCache.size >= CACHE_LIMIT) bandCache.delete(bandCache.keys().next().value!);
  bandCache.set(key, value);
  return { ...value };
}

/** 3-LED RGB laser GPIO PWM duty-cycle channels (0–255) for Hardware Lab. */
export function hardwareLabGpio(nm: number): HardwareLabRgb {
  if (HARDWARE_LAB_RULE_IMPLEMENTATION !== "wls" || !hardwareLabInWlsRange(nm))
    return legacyHardwareLabGpio(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = gpioCache.get(key);
  if (hit !== undefined) return { ...hit };
  const { value } = runWlsHardwareLabGpio(nm);
  const rounded: HardwareLabRgb = {
    r: Math.round(value.r),
    g: Math.round(value.g),
    b: Math.round(value.b),
  };
  if (gpioCache.size >= CACHE_LIMIT) gpioCache.delete(gpioCache.keys().next().value!);
  gpioCache.set(key, rounded);
  return { ...rounded };
}
