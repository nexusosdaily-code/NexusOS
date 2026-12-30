/**
 * Stage 3 migration 11 — Encoding Lab wavelength description, authored in WLS.
 *
 * The Encoding Lab (/encoding-lab) describes a wavelength with a colour-band
 * name, a swatch colour, a plain-language meaning and a display authority
 * label. Its cut-offs (450, 490, 520, 565, 590, 625 nm) differ from the
 * Compression Explorer's (which uses 495 nm), so it is moved exactly as its
 * own WLS-CORE/1 `describe(nm)` field and not merged with any other rule.
 *
 * The authority words (System, Kernel, User, Guest) are display text on this
 * page only. They do not read or set any server authority band, permission or
 * fee.
 *
 * The TypeScript here is a host adapter only: it checks the input is a WLS
 * number, invokes the field, checks the returned record and caches results.
 * NaN, Infinity, non-numbers and values beyond ±1,000,000,000 nm stay on the
 * previous rule, kept as `legacyDescribeWavelength` for differential tests
 * and instant rollback.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export interface WavelengthDescription { band: string; colour: string; meaning: string; authority: string }

export const ENCODING_LAB_DESCRIPTION_RULE_SOURCE = `WLS-CORE/1
field describe(nm) {
resonate when nm < 450 {
collapse { band: "Deep Violet", colour: "#8b00ff", meaning: "High-authority system channel — root-level access only", authority: "System" }
}
resonate when nm < 490 {
collapse { band: "Blue", colour: "#2563eb", meaning: "Authentication channel — identity and trust verification", authority: "Kernel" }
}
resonate when nm < 520 {
collapse { band: "Cyan-Green", colour: "#06b6d4", meaning: "Streaming channel — real-time data and live broadcasts", authority: "Kernel" }
}
resonate when nm < 565 {
collapse { band: "Green", colour: "#16a34a", meaning: "Core logic channel — applications and computation", authority: "User" }
}
resonate when nm < 590 {
collapse { band: "Yellow-Green", colour: "#ca8a04", meaning: "Interface channel — user experience and display", authority: "User" }
}
resonate when nm < 625 {
collapse { band: "Orange", colour: "#ea580c", meaning: "Event channel — notifications and signals", authority: "User" }
}
collapse { band: "Red", colour: "#dc2626", meaning: "Storage channel — data persistence and archival", authority: "Guest" }
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const ENCODING_LAB_DESCRIPTION_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript rule (was `describeWavelength` on the Encoding Lab page), unchanged. Reference and rollback only. */
export function legacyDescribeWavelength(nm: number): WavelengthDescription {
  if (nm < 450) return { band: "Deep Violet", colour: "#8b00ff", meaning: "High-authority system channel — root-level access only", authority: "System" };
  if (nm < 490) return { band: "Blue",        colour: "#2563eb", meaning: "Authentication channel — identity and trust verification", authority: "Kernel" };
  if (nm < 520) return { band: "Cyan-Green",  colour: "#06b6d4", meaning: "Streaming channel — real-time data and live broadcasts", authority: "Kernel" };
  if (nm < 565) return { band: "Green",       colour: "#16a34a", meaning: "Core logic channel — applications and computation", authority: "User" };
  if (nm < 590) return { band: "Yellow-Green",colour: "#ca8a04", meaning: "Interface channel — user experience and display", authority: "User" };
  if (nm < 625) return { band: "Orange",      colour: "#ea580c", meaning: "Event channel — notifications and signals", authority: "User" };
  return              { band: "Red",          colour: "#dc2626", meaning: "Storage channel — data persistence and archival", authority: "Guest" };
}

let program: CoreProgram | null = null;
const KEYS = ["authority", "band", "colour", "meaning"];

/** Runs the WLS field directly (no cache). Throws on any VM or shape failure. */
export function runWlsDescribeWavelength(nm: number): { value: WavelengthDescription; cycles: number } {
  program ??= compileWlsCore(ENCODING_LAB_DESCRIPTION_RULE_SOURCE);
  const vm = new WlsCoreExecution(program, { invocation: { name: "describe", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS encoding lab description rule failed: ${vm.error}`);
  const r = vm.result as Record<string, unknown> | null;
  if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).sort().join() !== KEYS.join() ||
      KEYS.some(k => typeof r[k] !== "string" || (r[k] as string).length === 0 || (r[k] as string).length > 128) ||
      !/^#[0-9a-f]{6}$/.test(r.colour as string))
    throw new Error("WLS encoding lab description rule returned an unexpected value");
  const value = { band: r.band as string, colour: r.colour as string, meaning: r.meaning as string, authority: r.authority as string };
  return { value, cycles: vm.cycleCount };
}

export const ENCODING_LAB_WLS_LIMIT_NM = 1e9;
export function encodingLabInWlsRange(nm: unknown): nm is number {
  return typeof nm === "number" && Number.isFinite(nm) && Math.abs(nm) <= ENCODING_LAB_WLS_LIMIT_NM;
}

const CACHE_LIMIT = 1024;
const cache = new Map<number, WavelengthDescription>();

/** Encoding Lab description for a wavelength. Returns a fresh object each call, so callers cannot alter the cache. */
export function describeWavelength(nm: number): WavelengthDescription {
  if (ENCODING_LAB_DESCRIPTION_RULE_IMPLEMENTATION !== "wls" || !encodingLabInWlsRange(nm)) return legacyDescribeWavelength(nm);
  const key = Object.is(nm, -0) ? 0 : nm;
  let hit = cache.get(key);
  if (hit === undefined) {
    hit = runWlsDescribeWavelength(nm).value;
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(key, hit);
  }
  return { ...hit };
}
