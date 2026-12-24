/**
 * Stage 3 migrations 1 and 2 — spectral band name and colour rule, and the
 * published seven-band reference table, authored in WLS.
 *
 * The band table (names, ranges, colours, WDM index labels) is written once
 * as data in the WLS-CORE/1 source below; the band rule reads its cut-offs
 * from that data, so the rule and the published table cannot drift apart.
 * Both run in the bounded project VM. The TypeScript here is a
 * host adapter only: it compiles the source once, invokes the field, checks
 * the returned shape and caches results. The previous TypeScript rule is kept
 * as `legacyBand`, and the previous hand-typed Hardware Spec table as
 * `LEGACY_BAND_TABLE`, for differential tests and instant rollback.
 *
 * Display-only. No fees, authority, identity, storage, network or wallet use.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram } from "./wls-core-runtime";

export const BAND_RULE_SOURCE = `WLS-CORE/1
bands := {
b1: { name: "SYSTEM", minNm: 380, maxNm: 450, color: "#8b00ff", wdm: "0–22" }
b2: { name: "AUTH", minNm: 450, maxNm: 490, color: "#0050ff", wdm: "23–35" }
b3: { name: "STREAM", minNm: 490, maxNm: 520, color: "#00cfcf", wdm: "36–44" }
b4: { name: "CORE", minNm: 520, maxNm: 565, color: "#16a34a", wdm: "45–59" }
b5: { name: "UI", minNm: 565, maxNm: 590, color: "#cccc00", wdm: "60–67" }
b6: { name: "EVENT", minNm: 590, maxNm: 625, color: "#ff8c00", wdm: "68–78" }
b7: { name: "STORAGE", minNm: 625, maxNm: 780, color: "#cc0000", wdm: "79–127" }
}
field table() {
collapse bands
}
field pick(b) {
collapse { name: b.name, color: b.color }
}
field band(nm) {
resonate when nm < bands.b1.maxNm {
collapse pick(bands.b1)
}
resonate when nm < bands.b2.maxNm {
collapse pick(bands.b2)
}
resonate when nm < bands.b3.maxNm {
collapse pick(bands.b3)
}
resonate when nm < bands.b4.maxNm {
collapse pick(bands.b4)
}
resonate when nm < bands.b5.maxNm {
collapse pick(bands.b5)
}
resonate when nm < bands.b6.maxNm {
collapse pick(bands.b6)
}
collapse pick(bands.b7)
}
`;

export type BandResult = { name: string; color: string };
export type BandRow = { name: string; minNm: number; maxNm: number; color: string; wdm: string };

/**
 * Reversible routing switch. "wls" runs the WLS-authored rule; "typescript"
 * restores the previous implementation without any other change.
 */
export const BAND_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

/** Previous TypeScript implementation, unchanged. Reference and rollback only. */
export function legacyBand(nm: number): BandResult {
  if (nm < 450) return { name: "SYSTEM", color: "#8b00ff" };
  if (nm < 490) return { name: "AUTH", color: "#0050ff" };
  if (nm < 520) return { name: "STREAM", color: "#00cfcf" };
  if (nm < 565) return { name: "CORE", color: "#16a34a" };
  if (nm < 590) return { name: "UI", color: "#cccc00" };
  if (nm < 625) return { name: "EVENT", color: "#ff8c00" };
  return { name: "STORAGE", color: "#cc0000" };
}

/** Previous hand-typed Hardware Spec table, unchanged. Reference and rollback only. */
export const LEGACY_BAND_TABLE: readonly BandRow[] = Object.freeze([
  { name: "SYSTEM",  minNm: 380, maxNm: 450, color: "#8b00ff", wdm: "0–22"   },
  { name: "AUTH",    minNm: 450, maxNm: 490, color: "#0050ff", wdm: "23–35"  },
  { name: "STREAM",  minNm: 490, maxNm: 520, color: "#00cfcf", wdm: "36–44"  },
  { name: "CORE",    minNm: 520, maxNm: 565, color: "#16a34a", wdm: "45–59"  },
  { name: "UI",      minNm: 565, maxNm: 590, color: "#cccc00", wdm: "60–67"  },
  { name: "EVENT",   minNm: 590, maxNm: 625, color: "#ff8c00", wdm: "68–78"  },
  { name: "STORAGE", minNm: 625, maxNm: 780, color: "#cc0000", wdm: "79–127" },
].map(row => Object.freeze(row)));

let program: CoreProgram | null = null;
const compiled = () => (program ??= compileWlsCore(BAND_RULE_SOURCE));
const CACHE_LIMIT = 512;
const cache = new Map<number, BandResult>();

/** Runs the WLS rule directly (no cache). Throws on any VM or shape failure. */
export function runWlsBand(nm: number): BandResult & { cycles: number } {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "band", args: [nm] } });
  vm.run();
  if (vm.error) throw new Error(`WLS band rule failed: ${vm.error}`);
  const r = vm.result;
  if (r === null || typeof r !== "object" || Array.isArray(r) ||
    typeof r.name !== "string" || typeof r.color !== "string" || Object.keys(r).length !== 2)
    throw new Error("WLS band rule returned an unexpected value");
  return { name: r.name, color: r.color, cycles: vm.cycleCount };
}

/**
 * Host adapter. Non-finite input (NaN/Infinity) is outside WLS numbers, so it
 * stays on the previous rule; this boundary is recorded in the migration ledger.
 */
export function bandFor(nm: number): BandResult {
  if (BAND_RULE_IMPLEMENTATION === "typescript" || !Number.isFinite(nm)) return legacyBand(nm);
  const hit = cache.get(nm);
  if (hit) return hit;
  const { name, color } = runWlsBand(nm);
  const result = Object.freeze({ name, color });
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(nm, result);
  return result;
}

const TABLE_KEYS = ["b1", "b2", "b3", "b4", "b5", "b6", "b7"] as const;

/** Runs the WLS `table()` field directly. Throws on any VM or shape failure. */
export function runWlsBandTable(): BandRow[] {
  const vm = new WlsCoreExecution(compiled(), { invocation: { name: "table", args: [] } });
  vm.run();
  if (vm.error) throw new Error(`WLS band table failed: ${vm.error}`);
  const r = vm.result;
  if (r === null || typeof r !== "object" || Array.isArray(r) || Object.keys(r).length !== TABLE_KEYS.length)
    throw new Error("WLS band table returned an unexpected value");
  return TABLE_KEYS.map(key => {
    const row = r[key];
    if (row === null || typeof row !== "object" || Array.isArray(row) || Object.keys(row).length !== 5 ||
      typeof row.name !== "string" || typeof row.color !== "string" || typeof row.wdm !== "string" ||
      typeof row.minNm !== "number" || typeof row.maxNm !== "number")
      throw new Error("WLS band table returned an unexpected row");
    return { name: row.name, minNm: row.minNm, maxNm: row.maxNm, color: row.color, wdm: row.wdm };
  });
}

let table: readonly BandRow[] | null = null;
/** Seven-band reference table for display, read from the WLS source once. */
export function bandTable(): readonly BandRow[] {
  if (BAND_RULE_IMPLEMENTATION === "typescript") return LEGACY_BAND_TABLE;
  return (table ??= Object.freeze(runWlsBandTable().map(row => Object.freeze(row))));
}
