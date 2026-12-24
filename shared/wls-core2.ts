/**
 * WLS-CORE/2 — WLS-CORE/1 plus a fixed set of character functions.
 *
 * Profile rules (see docs/wls-core2.md):
 * - A WLS-CORE/2 program must start with the exact header line `WLS-CORE/2`
 *   (LF or CRLF) at byte zero. Nothing else selects this profile.
 * - Everything else is WLS-CORE/1 unchanged: the same parser, compiler, bounded
 *   VM, value rules and limits. The pinned WLS-CORE/1 sources are not edited, so
 *   WLS-CORE/1 programs, conformance vectors and historical proofs keep their
 *   exact meaning. In WLS-CORE/1 these function names remain unconnected and fail.
 * - The character functions are part of the language, not host capabilities: a
 *   host cannot replace them, and a host capability may not use their names.
 * - A "character" is one Unicode code point (a lone surrogate counts as one).
 *   No Unicode normalisation is applied; precomposed and decomposed text differ.
 * - Every misuse (wrong type, non-integer or out-of-range position, too many
 *   characters for a list) is refused with an error, never clamped or guessed.
 * - WLS-CORE/2 runs locally only. It has no build-launch, proof or verifier
 *   support; those paths accept only their existing named profiles.
 */
import { compileWlsCore, WlsCoreExecution, type CoreOptions, type CoreProgram, type CoreValue } from "./wls-core-runtime";

export const WLS_CORE2_PROFILE = "WLS-CORE/2" as const;
/** Largest number of characters `chars()` may return; equals the WLS collection limit. */
export const WLS_CORE2_MAX_CHARS = 256;

export interface Core2Program {
  readonly profile: typeof WLS_CORE2_PROFILE;
  /** Compiled WLS-CORE/1-format instructions. Run only through `runWlsCore2`. */
  readonly core: CoreProgram;
}

const HEADER = /^WLS-CORE\/2\r?\n/;
const OTHER_MARKER = /^[ \t]*(?:\/\/\s*)?WLS-(?:CORE|PY|JS|FIN)[-\w]*\/\d/m;

export function hasWlsCore2Header(source: string): boolean {
  return typeof source === "string" && HEADER.test(source);
}

export function compileWlsCore2(source: string): Core2Program {
  if (typeof source !== "string" || !HEADER.test(source))
    throw new Error("WLS-CORE/2 source must begin with the exact header line WLS-CORE/2");
  // Keep the header's line break so reported line numbers match the source.
  const body = source.replace(/^WLS-CORE\/2\r?/, "");
  if (OTHER_MARKER.test(body)) throw new Error("WLS-CORE/2 source must not contain another profile marker");
  // compileWlsCore applies the unchanged WLS-CORE/1 source checks and compiler.
  return Object.freeze({ profile: WLS_CORE2_PROFILE, core: compileWlsCore(body) });
}

// ── Character functions ───────────────────────────────────────────────────────
function text(name: string, value: CoreValue): string {
  if (typeof value !== "string") throw new Error(`${name} requires text`);
  return value;
}
function position(name: string, value: CoreValue): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error(`${name} requires a whole-number position`);
  return value;
}
function arity(name: string, args: CoreValue[], n: number) {
  if (args.length !== n) throw new Error(`${name} requires ${n} argument${n === 1 ? "" : "s"}, received ${args.length}`);
}
const points = (s: string) => Array.from(s);

export const WLS_CORE2_FUNCTIONS: Readonly<Record<string, (args: CoreValue[]) => CoreValue>> = Object.freeze({
  char_count(args) {
    arity("char_count", args, 1);
    return points(text("char_count", args[0])).length;
  },
  char_at(args) {
    arity("char_at", args, 2);
    const p = points(text("char_at", args[0])), i = position("char_at", args[1]);
    if (i < 0 || i >= p.length) throw new Error(`char_at position ${i} is outside 0..${p.length - 1}`);
    return p[i];
  },
  chars(args) {
    arity("chars", args, 1);
    const p = points(text("chars", args[0]));
    if (p.length > WLS_CORE2_MAX_CHARS) throw new Error(`chars accepts at most ${WLS_CORE2_MAX_CHARS} characters, received ${p.length}`);
    return p;
  },
  slice(args) {
    arity("slice", args, 3);
    const p = points(text("slice", args[0])), start = position("slice", args[1]), end = position("slice", args[2]);
    if (start < 0 || end < start || end > p.length) throw new Error(`slice range ${start}..${end} is outside 0..${p.length}`);
    return p.slice(start, end).join("");
  },
  code(args) {
    arity("code", args, 1);
    const p = points(text("code", args[0]));
    if (p.length !== 1) throw new Error("code requires exactly one character");
    return p[0].codePointAt(0)!;
  },
  utf16_unit(args) {
    arity("utf16_unit", args, 2);
    const s = text("utf16_unit", args[0]), i = position("utf16_unit", args[1]);
    if (i < 0 || i >= s.length) throw new Error(`utf16_unit position ${i} is outside 0..${s.length - 1}`);
    return s.charCodeAt(i);
  },
});

/** Runs a WLS-CORE/2 program. Host capabilities may not reuse character-function names. */
export function runWlsCore2(program: Core2Program, options: CoreOptions = {}): WlsCoreExecution {
  if (!program || program.profile !== WLS_CORE2_PROFILE) throw new Error("runWlsCore2 requires a compiled WLS-CORE/2 program");
  const host = options.capabilities ?? {};
  for (const name of Object.keys(host))
    if (Object.prototype.hasOwnProperty.call(WLS_CORE2_FUNCTIONS, name))
      throw new Error(`Host capability ${name} conflicts with a WLS-CORE/2 character function`);
  const capabilities = Object.assign(Object.create(null), host, WLS_CORE2_FUNCTIONS);
  return new WlsCoreExecution(program.core, { ...options, capabilities }).run();
}
