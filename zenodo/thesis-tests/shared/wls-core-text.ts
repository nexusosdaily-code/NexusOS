/**
 * WLS-CORE-TEXT/1 — WLS-CORE/1 plus bounded, windowed text reading.
 *
 * Profile rules (see docs/wls-core-text.md):
 * - A program selects this profile only with the exact header line
 *   `WLS-CORE-TEXT/1` (LF or CRLF) at byte zero. Nothing else selects it.
 * - Everything else is WLS-CORE/1 unchanged: the same pinned parser, compiler,
 *   VM, value rules and limits (2,048 cycles, 256-item collections, 64 KB text).
 *   The pinned WLS-CORE/1 sources are not edited. In WLS-CORE/1 the text
 *   function names stay unconnected, and WLS-CORE/1 build launch refuses them.
 * - Like WLS-CORE/1 build launch, programs are pure: no effects, agents, Fock
 *   states or host capabilities. The only calls are print, Ψ, physics.*, the
 *   program's own fields and the four text functions below.
 * - A "character" is one Unicode code point (a lone surrogate counts as one),
 *   exactly as JavaScript string iteration counts it. Its "code" is the
 *   character's first UTF-16 storage unit: the Unicode number for characters up
 *   to U+FFFF, the leading surrogate above that. This matches the established
 *   TypeScript rule `[...text].map(ch => ch.charCodeAt(0))` used by the
 *   Photonic Ledger, so proofs can reproduce it exactly.
 * - Text is read in windows of at most 256 characters, so long text is read
 *   inside a `propagate over` loop. Each text function costs its ordinary VM
 *   cycles plus one extra cycle for every 16 characters (or list entries) it
 *   examines, rounded up, charged to the same 2,048-cycle budget. A run can
 *   therefore examine at most 32,768 characters. Every misuse is refused with
 *   an error; nothing is clamped or guessed.
 */
import { compileWlsCore, WlsCoreExecution, type CoreInstruction, type CoreProgram, type CoreValue } from "./wls-core-runtime";
import { checkName, type Expr } from "./wls-core-parser";
import { assertVmSource, VM_MAX_CYCLES, VM_MAX_SOURCE_LENGTH } from "./vm-security";
import { TEXT_BUILD_PROFILE } from "./wls-build-contract";

export const WLS_CORE_TEXT_PROFILE = TEXT_BUILD_PROFILE;
/** Largest window one text function may read. Equals the WLS collection limit. */
export const WLS_TEXT_WINDOW = 256;
/** Characters (or list entries) covered by one extra cycle. */
export const WLS_TEXT_UNITS_PER_CYCLE = 16;
/** Compiled programs above this size are refused, as for portable proofs. */
export const WLS_TEXT_PROGRAM_BYTES = 256 * 1024;
export const WLS_TEXT_FUNCTION_NAMES = ["text_length", "text_codes", "text_code_sum", "text_windows"] as const;

const HEADER = /^WLS-CORE-TEXT\/1\r?\n/;
const OTHER_MARKER = /^[ \t]*(?:\/\/\s*)?WLS-(?:CORE|PY|JS|FIN)[-\w]*\/\d/m;
const PURE = new Set<string>(["print", "Ψ", "physics.wavelength", "physics.energy", "physics.band", ...WLS_TEXT_FUNCTION_NAMES]);
const OPS = ["DEFINE", "SET", "EVAL", "OUTPUT", "RETURN", "JFALSE", "ITER", "NEXT", "HALT"];
const BINARY = ["+", "-", "*", "/", "%", "==", "!=", "<", ">", "<=", ">=", "&&", "||"];
const utf8 = new TextEncoder();

export class WlsTextProfileError extends Error {}
function need(ok: unknown, message = "Unsupported or invalid WLS-CORE-TEXT/1 program."): asserts ok {
  if (!ok) throw new WlsTextProfileError(message);
}

export function hasWlsCoreTextHeader(source: string): boolean {
  return typeof source === "string" && HEADER.test(source);
}

const encode = (code: CoreInstruction[]) => JSON.stringify({ profile: WLS_CORE_TEXT_PROFILE, instructions: code });
function callPath(target: Expr): string | null {
  if (target.kind === "name") return target.name;
  return target.kind === "member" && target.base.kind === "name" ? `${target.base.name}.${target.name}` : null;
}

/**
 * The one structural check shared by source preparation and portable import:
 * pure instructions only, bounded expressions, calls limited to the fixed set.
 */
function review(code: unknown, ownFields?: ReadonlySet<string>): CoreProgram {
  need(Array.isArray(code) && code.length > 1 && code.length <= VM_MAX_CYCLES);
  const fields: CoreProgram["fields"] = new Map();
  let fieldEnd = 0;
  const index = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) < code.length;
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  function name(v: unknown): asserts v is string {
    need(typeof v === "string" && v.length > 0 && v.length <= 65536);
    checkName(v);
  }
  for (const [at, raw] of code.entries()) {
    need(object(raw) && Number.isSafeInteger(raw.line) && Number(raw.line) > 0);
    need(Object.keys(raw).every(k => ["op", "line", "name", "value", "target", "params", "agent"].includes(k)));
    need(OPS.includes(String(raw.op)), `Line ${raw.line}: this operation is not supported by the pure WLS-CORE-TEXT/1 profile.`);
    need(raw.agent === undefined || raw.agent === false, `Line ${raw.line}: this operation is not supported by the pure WLS-CORE-TEXT/1 profile.`);
    if (raw.op === "DEFINE") {
      name(raw.name);
      need(at >= fieldEnd && !fields.has(raw.name) && Array.isArray(raw.params) &&
        raw.params.length <= 64 && index(raw.target) && Number(raw.target) > at + 1);
      raw.params.forEach(name);
      need(new Set(raw.params).size === raw.params.length);
      fieldEnd = Number(raw.target);
      fields.set(raw.name, { params: raw.params as string[], start: at + 1, end: fieldEnd, agent: false });
    }
    if (raw.op === "SET") name(raw.name);
    if (["JFALSE", "ITER", "NEXT"].includes(String(raw.op))) need(index(raw.target));
    if (["SET", "EVAL", "OUTPUT", "RETURN", "JFALSE", "ITER"].includes(String(raw.op))) need(object(raw.value));
  }
  need((code as CoreInstruction[]).at(-1)?.op === "HALT");
  const known = ownFields ?? new Set(fields.keys());
  let nodes = 0;
  function expression(raw: unknown, line: number, depth = 0): void {
    need(++nodes <= 8192 && depth <= 64 && object(raw), "Build expression budget exceeded");
    const visit = (v: unknown) => expression(v, line, depth + 1);
    switch (raw.kind) {
      case "literal":
        need(raw.value === null || ["string", "boolean"].includes(typeof raw.value) ||
          (typeof raw.value === "number" && Number.isFinite(raw.value))); break;
      case "name": name(raw.name); break;
      case "member": name(raw.name); visit(raw.base); break;
      case "record":
        need(Array.isArray(raw.entries));
        for (const entry of raw.entries as unknown[]) {
          need(Array.isArray(entry) && entry.length === 2);
          name(entry[0]); visit(entry[1]);
        }
        break;
      case "binary": need(BINARY.includes(String(raw.op))); visit(raw.left); visit(raw.right); break;
      case "unary": need(["-", "+", "!"].includes(String(raw.op))); visit(raw.value); break;
      case "call": {
        visit(raw.target);
        const path = callPath(raw.target as Expr);
        need(path && (PURE.has(path) || known.has(path)) && Array.isArray(raw.args),
          `Line ${line}: this operation is not supported by the pure WLS-CORE-TEXT/1 profile.`);
        (raw.args as unknown[]).forEach(visit); break;
      }
      default: throw new WlsTextProfileError(`Line ${line}: this operation is not supported by the pure WLS-CORE-TEXT/1 profile.`);
    }
  }
  for (const i of code as CoreInstruction[]) if (i.value) expression(i.value, i.line);
  return { profile: "WLS-CORE/1", code: code as CoreInstruction[], fields };
}

/** Compiles WLS-CORE-TEXT/1 source with the unchanged WLS-CORE/1 compiler, then reviews it as a pure build. */
export function compileWlsCoreText(source: string): { program: string; core: CoreProgram } {
  need(typeof source === "string" && HEADER.test(source), "WLS-CORE-TEXT/1 source must begin with the exact header line WLS-CORE-TEXT/1");
  // Same budget as WLS-CORE/1 builds: 64 KB of characters and of UTF-8 bytes.
  assertVmSource(source);
  need(utf8.encode(source).length <= VM_MAX_SOURCE_LENGTH, "Build source is empty or exceeds its UTF-8 source budget");
  // Keep the header's line break so reported line numbers match the source.
  const body = source.replace(/^WLS-CORE-TEXT\/1\r?/, "");
  need(!OTHER_MARKER.test(body), "WLS-CORE-TEXT/1 source must not contain another profile marker");
  // compileWlsCore applies the unchanged WLS-CORE/1 source limits and compiler.
  const compiled = compileWlsCore(body);
  const core = review(compiled.code, new Set(compiled.fields.keys()));
  let entry = 0;
  while (core.code[entry]?.op === "DEFINE") entry = core.code[entry].target!;
  need(core.code[entry]?.op !== "HALT", "Build contains no top-level computation");
  const program = encode(core.code);
  need(utf8.encode(program).length <= WLS_TEXT_PROGRAM_BYTES, "WLS-CORE-TEXT/1 compiled program exceeds 256 KiB");
  return { program, core };
}

/** Import boundary for a recorded program: validates without running and requires canonical bytes. */
export function validateWlsCoreTextProgram(program: string): CoreProgram {
  need(typeof program === "string" && utf8.encode(program).length <= WLS_TEXT_PROGRAM_BYTES);
  let parsed: unknown;
  try { parsed = JSON.parse(program); } catch { throw new WlsTextProfileError("Unsupported or invalid WLS-CORE-TEXT/1 program."); }
  need(!!parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
    Object.keys(parsed).sort().join(",") === "instructions,profile" &&
    (parsed as Record<string, unknown>).profile === WLS_CORE_TEXT_PROFILE);
  const core = review((parsed as Record<string, unknown>).instructions);
  need(program === encode(core.code));
  return core;
}

// ── Text functions ────────────────────────────────────────────────────────────
function arity(name: string, args: CoreValue[], n: number) {
  if (args.length !== n) throw new Error(`${name} requires ${n} argument${n === 1 ? "" : "s"}, received ${args.length}`);
}
function text(name: string, value: CoreValue): string {
  if (typeof value !== "string") throw new Error(`${name} requires text`);
  return value;
}
function whole(name: string, what: string, value: CoreValue): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new Error(`${name} requires a whole-number ${what}`);
  return value;
}
/** Each character's first UTF-16 unit; identical to `[...s].map(ch => ch.charCodeAt(0))`. */
function leadCodes(s: string): number[] {
  const codes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const unit = s.charCodeAt(i);
    codes.push(unit);
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
  }
  return codes;
}

type Charge = (units: number) => void;
function textFunctions(charge: Charge): Record<string, (args: CoreValue[]) => CoreValue> {
  // Reuses the last split text; cycle charges never depend on this cache.
  let lastText: string | null = null, lastCodes: number[] = [];
  const codesOf = (s: string) => {
    if (s !== lastText) { lastCodes = leadCodes(s); lastText = s; }
    return lastCodes;
  };
  const windowOf = (name: string, args: CoreValue[]) => {
    const codes = codesOf(text(name, args[0]));
    const start = whole(name, "position", args[1]), end = whole(name, "position", args[2]);
    if (start < 0 || end < start || end > codes.length)
      throw new Error(`${name} range ${start}..${end} is outside 0..${codes.length}`);
    if (end - start > WLS_TEXT_WINDOW)
      throw new Error(`${name} reads at most ${WLS_TEXT_WINDOW} characters per call, requested ${end - start}`);
    charge(end - start);
    return { codes, start, end };
  };
  return {
    text_length(args) {
      arity("text_length", args, 1);
      const n = codesOf(text("text_length", args[0])).length;
      charge(n);
      return n;
    },
    text_codes(args) {
      arity("text_codes", args, 3);
      const { codes, start, end } = windowOf("text_codes", args);
      return codes.slice(start, end);
    },
    text_code_sum(args) {
      arity("text_code_sum", args, 4);
      const modulus = whole("text_code_sum", "modulus", args[3]);
      if (modulus < 1) throw new Error("text_code_sum modulus must be at least 1");
      const { codes, start, end } = windowOf("text_code_sum", args);
      let sum = 0;
      for (let i = start; i < end; i++) sum += codes[i] % modulus;
      return sum;
    },
    text_windows(args) {
      arity("text_windows", args, 2);
      const count = whole("text_windows", "count", args[0]), size = whole("text_windows", "size", args[1]);
      if (count < 0) throw new Error("text_windows count must not be negative");
      if (size < 1 || size > WLS_TEXT_WINDOW) throw new Error(`text_windows size must be 1..${WLS_TEXT_WINDOW}`);
      const n = Math.ceil(count / size);
      if (n > WLS_TEXT_WINDOW) throw new Error(`text_windows would give ${n} windows; at most ${WLS_TEXT_WINDOW} are allowed`);
      charge(n);
      return Array.from({ length: n }, (_, i) => i * size);
    },
  };
}

/** Runs a reviewed WLS-CORE-TEXT/1 program. No host capabilities, globals or invocations. */
export function runWlsCoreText(core: CoreProgram): WlsCoreExecution {
  let vm: WlsCoreExecution | null = null;
  const charge: Charge = units => {
    if (!vm) throw new Error("WLS-CORE-TEXT/1 text functions require a running program");
    const extra = Math.ceil(units / WLS_TEXT_UNITS_PER_CYCLE);
    if (vm.cycleCount + extra > VM_MAX_CYCLES) throw new Error(`Execution exceeded the ${VM_MAX_CYCLES}-cycle safety limit`);
    vm.cycleCount += extra;
  };
  const capabilities = Object.assign(Object.create(null), textFunctions(charge));
  vm = new WlsCoreExecution(core, { capabilities });
  return vm.run();
}

/** Same shape as the shared build preparation: the recorded program and a pure run. */
export function prepareWlsCoreTextBuild(source: string) {
  const { program, core } = compileWlsCoreText(source);
  return { program, core, run() {
    const vm = runWlsCoreText(core);
    if (!vm.halted || vm.error) throw new Error(`WLS build did not complete: ${vm.error ?? "not halted"}`);
    return { cycles: vm.cycleCount, result: { output: vm.output, returned: vm.result } };
  } };
}

/** Portable replay for a recorded WLS-CORE-TEXT/1 program. */
export function executeWlsCoreTextProgram(program: string) {
  const core = validateWlsCoreTextProgram(program);
  const vm = runWlsCoreText(core);
  need(vm.halted && !vm.error);
  return { cycles: vm.cycleCount, result: { output: vm.output, returned: vm.result } };
}
