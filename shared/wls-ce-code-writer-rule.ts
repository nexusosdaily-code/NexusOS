/**
 * Stage 3 migration 14 — CE Code Writer visible RGB colour, spectral band
 * domain card and 40-octave optical-to-acoustic frequency bridge, authored
 * in WLS.
 *
 * The CE Code Writer (/ce-code-writer, a protected page) uses three pure
 * display rules to turn a wavelength (nm) into:
 *   1. `rgb(nm)`        — visible-spectrum RGB colour (380–780 nm, 0–255),
 *   2. `band(nm)`       — seven-range code-domain name, emoji, hex colour and
 *                         description,
 *   3. `acousticHz(nm)` — 40-octave optical-to-acoustic frequency conversion
 *                         (`(SPEED_C / (nm * 1e-9)) / 2^40`).
 *
 * Every cut-off, formula, band name, emoji, hex colour and description lives
 * in the WLS-CORE/1 source below and runs in the bounded VM. The TypeScript
 * here is a host adapter only: it checks the input is in WLS range, invokes
 * the field, validates the returned record or finite number, formats
 * `rgb(r,g,b)` with `Math.round`, and caches up to 1,024 entries (returning
 * fresh copies for object results). NaN, Infinity, non-numbers, values beyond
 * ±1,000,000,000 and short acoustic wavelengths (`|nm| < 40`, where the
 * intermediate optical frequency `c / λ` exceeds WLS's exact safe integer
 * range) stay on the previous rules, which are kept unchanged as `legacyCeCodeWriterRgb`,
 * `legacyCeCodeWriterBand` and `legacyCeCodeWriterAcousticHz` for differential
 * tests and instant rollback.
 *
 * Display-only. CE table encoding, source character maps, audio synthesis,
 * accounts, routes, proofs and wallets are not affected.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const CE_CODE_WRITER_RULE_SOURCE = `WLS-CORE/1
field rgb(nm) {
resonate when nm < 380 {
collapse { r: 0, g: 0, b: 0 }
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
collapse { r: 0, g: 0, b: 0 }
}
field band(nm) {
resonate when nm < 450 {
collapse { name: "SYSTEM", emoji: "⚙", color: "#8b00ff", desc: "OS / kernel / process management" }
}
resonate when nm < 490 {
collapse { name: "AUTH", emoji: "🔐", color: "#0050ff", desc: "Authentication / security / sessions" }
}
resonate when nm < 520 {
collapse { name: "STREAM", emoji: "⚡", color: "#00cfcf", desc: "Data streams / WebSocket / realtime" }
}
resonate when nm < 565 {
collapse { name: "CORE", emoji: "⚙", color: "#00c800", desc: "Core business logic / algorithms" }
}
resonate when nm < 590 {
collapse { name: "UI", emoji: "🎨", color: "#cccc00", desc: "UI components / layout / styling" }
}
resonate when nm < 625 {
collapse { name: "EVENT", emoji: "📡", color: "#ff8c00", desc: "Events / webhooks / async signals" }
}
collapse { name: "STORAGE", emoji: "💾", color: "#cc0000", desc: "Database / file I/O / persistence" }
}
field acousticHz(nm) {
collapse (299800000 / (nm * 0.000000001)) / (1048576 * 1048576)
}
`;

/** Reversible routing switch: "wls" runs the WLS rules; "typescript" restores the previous rules. */
export const CE_CODE_WRITER_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

export interface CeCodeWriterRgb { r: number; g: number; b: number }
export interface CeCodeWriterBand { name: string; emoji: string; color: string; desc: string }

const LEGACY_SPEED_C = 2.998e8;
const LEGACY_OCTAVE_DIVISOR = Math.pow(2, 40);

/** Previous TypeScript visible RGB rule (was `wlToRgb` on `/ce-code-writer`), unchanged. Reference and rollback only. */
export function legacyCeCodeWriterRgb(nm: number): string {
  let r = 0, g = 0, b = 0;
  if (nm >= 380 && nm < 440) { r = -(nm - 440) / 60; b = 1; }
  else if (nm >= 440 && nm < 490) { g = (nm - 440) / 50; b = 1; }
  else if (nm >= 490 && nm < 510) { g = 1; b = -(nm - 510) / 20; }
  else if (nm >= 510 && nm < 580) { r = (nm - 510) / 70; g = 1; }
  else if (nm >= 580 && nm < 645) { r = 1; g = -(nm - 645) / 65; }
  else if (nm >= 645 && nm <= 780) { r = 1; }
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
}

/** Previous TypeScript band rule (was `getBand` on `/ce-code-writer`), unchanged. Reference and rollback only. */
export function legacyCeCodeWriterBand(nm: number): CeCodeWriterBand {
  if (nm < 450) return { name: "SYSTEM",  emoji: "⚙",  color: "#8b00ff", desc: "OS / kernel / process management"     };
  if (nm < 490) return { name: "AUTH",    emoji: "🔐", color: "#0050ff", desc: "Authentication / security / sessions" };
  if (nm < 520) return { name: "STREAM",  emoji: "⚡", color: "#00cfcf", desc: "Data streams / WebSocket / realtime"  };
  if (nm < 565) return { name: "CORE",    emoji: "⚙",  color: "#00c800", desc: "Core business logic / algorithms"    };
  if (nm < 590) return { name: "UI",      emoji: "🎨", color: "#cccc00", desc: "UI components / layout / styling"    };
  if (nm < 625) return { name: "EVENT",   emoji: "📡", color: "#ff8c00", desc: "Events / webhooks / async signals"   };
  return         { name: "STORAGE", emoji: "💾", color: "#cc0000", desc: "Database / file I/O / persistence"   };
}

/** Previous TypeScript acoustic bridge rule (was `nmToAcousticHz` on `/ce-code-writer`), unchanged. Reference and rollback only. */
export function legacyCeCodeWriterAcousticHz(nm: number): number {
  return (LEGACY_SPEED_C / (nm * 1e-9)) / LEGACY_OCTAVE_DIVISOR;
}

let program: CoreProgram | null = null;
function compiled(): CoreProgram {
  return (program ??= compileWlsCore(CE_CODE_WRITER_RULE_SOURCE));
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
function isChannel(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 255;
}
function isShortText(value: unknown, maxLen: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLen;
}

/** Runs the WLS `rgb` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsCeCodeWriterRgb(nm: number): { value: CeCodeWriterRgb; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "rgb", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS ce-code-writer rgb rule failed: ${vm.error}`);
  const rec = vm.result;
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error("WLS ce-code-writer rgb rule returned an unexpected value");
  const keys = Object.keys(rec);
  if (keys.length !== 3 || !("r" in rec) || !("g" in rec) || !("b" in rec))
    throw new Error("WLS ce-code-writer rgb rule returned an unexpected record shape");
  const { r, g, b } = rec as Record<string, unknown>;
  if (!isChannel(r) || !isChannel(g) || !isChannel(b))
    throw new Error("WLS ce-code-writer rgb rule returned an out-of-range channel");
  return { value: { r, g, b }, cycles: vm.cycleCount };
}

/** Runs the WLS `band` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsCeCodeWriterBand(nm: number): { value: CeCodeWriterBand; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "band", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS ce-code-writer band rule failed: ${vm.error}`);
  const rec = vm.result;
  if (!rec || typeof rec !== "object" || Array.isArray(rec))
    throw new Error("WLS ce-code-writer band rule returned an unexpected value");
  const keys = Object.keys(rec);
  if (keys.length !== 4 || !("name" in rec) || !("emoji" in rec) || !("color" in rec) || !("desc" in rec))
    throw new Error("WLS ce-code-writer band rule returned an unexpected record shape");
  const { name, emoji, color, desc } = rec as Record<string, unknown>;
  if (!isShortText(name, 32) || !isShortText(emoji, 8) || !isShortText(desc, 128))
    throw new Error("WLS ce-code-writer band rule returned unexpected text");
  if (typeof color !== "string" || !HEX_COLOR.test(color))
    throw new Error("WLS ce-code-writer band rule returned an unexpected colour");
  return { value: { name, emoji, color, desc }, cycles: vm.cycleCount };
}

/** Runs the WLS `acousticHz` field directly (no cache). Throws on any VM or shape failure. */
export function runWlsCeCodeWriterAcousticHz(nm: number): { value: number; cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "acousticHz", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS ce-code-writer acousticHz rule failed: ${vm.error}`);
  if (typeof vm.result !== "number" || !Number.isFinite(vm.result))
    throw new Error("WLS ce-code-writer acousticHz rule returned an unexpected value");
  return { value: vm.result, cycles: vm.cycleCount };
}

export const CE_CODE_WRITER_WLS_LIMIT = 1e9;
export const CE_CODE_WRITER_ACOUSTIC_MIN_ABS = 40;

export function ceCodeWriterInWlsRange(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= CE_CODE_WRITER_WLS_LIMIT;
}

export function ceCodeWriterAcousticInWlsRange(value: unknown): value is number {
  return (
    ceCodeWriterInWlsRange(value) &&
    Math.abs(value) >= CE_CODE_WRITER_ACOUSTIC_MIN_ABS
  );
}

const CACHE_LIMIT = 1024;
const rgbCache = new Map<number, string>();
const bandCache = new Map<number, CeCodeWriterBand>();
const acousticCache = new Map<number, number>();

/** Visible-spectrum RGB colour string for CE Code Writer. */
export function ceCodeWriterRgb(nm: number): string {
  if (CE_CODE_WRITER_RULE_IMPLEMENTATION !== "wls" || !ceCodeWriterInWlsRange(nm))
    return legacyCeCodeWriterRgb(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = rgbCache.get(key);
  if (hit !== undefined) return hit;
  const { value } = runWlsCeCodeWriterRgb(nm);
  const formatted = `rgb(${Math.round(value.r)},${Math.round(value.g)},${Math.round(value.b)})`;
  if (rgbCache.size >= CACHE_LIMIT) rgbCache.delete(rgbCache.keys().next().value!);
  rgbCache.set(key, formatted);
  return formatted;
}

/** Seven-range spectral band domain metadata for CE Code Writer. */
export function ceCodeWriterBand(nm: number): CeCodeWriterBand {
  if (CE_CODE_WRITER_RULE_IMPLEMENTATION !== "wls" || !ceCodeWriterInWlsRange(nm))
    return legacyCeCodeWriterBand(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  const hit = bandCache.get(key);
  if (hit !== undefined) return { ...hit };
  const { value } = runWlsCeCodeWriterBand(nm);
  if (bandCache.size >= CACHE_LIMIT) bandCache.delete(bandCache.keys().next().value!);
  bandCache.set(key, value);
  return { ...value };
}

/** 40-octave optical-to-acoustic frequency conversion (Hz) for CE Code Writer. */
export function ceCodeWriterAcousticHz(nm: number): number {
  if (CE_CODE_WRITER_RULE_IMPLEMENTATION !== "wls" || !ceCodeWriterAcousticInWlsRange(nm))
    return legacyCeCodeWriterAcousticHz(nm);
  const hit = acousticCache.get(nm);
  if (hit !== undefined) return hit;
  const { value } = runWlsCeCodeWriterAcousticHz(nm);
  if (acousticCache.size >= CACHE_LIMIT) acousticCache.delete(acousticCache.keys().next().value!);
  acousticCache.set(nm, value);
  return value;
}
