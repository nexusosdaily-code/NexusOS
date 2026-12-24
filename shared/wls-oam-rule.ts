/**
 * Stage 3 migration 4 — Photonic Ledger OAM channel number, authored in WLS.
 *
 * The OAM part of a locally simulated transaction's Ψ(wdm,oam,H) label is the
 * sum of the first UTF-16 unit of each character of the payload, modulo 50.
 * That rule lives in the WLS-CORE/2 source below and runs in the bounded VM.
 * The TypeScript here is a host adapter only: it checks the input, invokes the
 * field and checks the result. The WDM number (frozen wavelength table) and the
 * label text format stay in TypeScript; WLS-CORE has no number-to-text
 * conversion, so formatting is not claimed as migrated.
 *
 * Display-only: the label is shown on simulated blocks in the Photonic Ledger
 * and P2P Sync Simulator pages. It does not feed transaction IDs, block
 * fingerprints, accounts, fees or stored records. Payloads over 256 characters
 * (the WLS-CORE/2 `chars` limit) stay on the previous rule, kept as `legacyOam`.
 */
import { compileWlsCore2, runWlsCore2, WLS_CORE2_MAX_CHARS, type Core2Program } from "./wls-core2";

export const OAM_RULE_SOURCE = `WLS-CORE/2
field oam(t) {
sum := 0
propagate over chars(t) {
sum := sum + utf16_unit(item, 0)
}
collapse sum % 50
}
`;

/** Reversible routing switch: "wls" runs the WLS rule; "typescript" restores the previous rule. */
export const OAM_RULE_IMPLEMENTATION: "wls" | "typescript" = "wls";

// ── Previous TypeScript implementation, unchanged. Reference and rollback only. ──
export function legacyOam(text: string): number {
  return [...text].reduce((s, c) => s + c.charCodeAt(0), 0) % 50;
}

let program: Core2Program | null = null;

/** Runs the WLS field directly. Throws on any VM or shape failure. */
export function runWlsOam(text: string): { oam: number; cycles: number } {
  program ??= compileWlsCore2(OAM_RULE_SOURCE);
  const vm = runWlsCore2(program, { invocation: { name: "oam", args: [text] } });
  if (vm.error) throw new Error(`WLS OAM rule failed: ${vm.error}`);
  const r = vm.result;
  if (typeof r !== "number" || !Number.isInteger(r) || r < 0 || r > 49) throw new Error("WLS OAM rule returned an unexpected value");
  return { oam: r, cycles: vm.cycleCount };
}

/** True when the WLS rule accepts this input; otherwise the previous rule is used. */
export function oamInWlsRange(text: unknown): text is string {
  return typeof text === "string" && Array.from(text).length <= WLS_CORE2_MAX_CHARS;
}

export function oamChannel(text: string): number {
  if (OAM_RULE_IMPLEMENTATION !== "wls" || !oamInWlsRange(text)) return legacyOam(text);
  return runWlsOam(text).oam;
}
