/**
 * WLS-CORE-MATH/1 — WLS-CORE/1 plus character, rounding and maths functions.
 *
 * Profile rules (see docs/wls-core-math.md):
 * - A program must start with the exact header line `WLS-CORE-MATH/1` (LF or CRLF).
 * - The pinned WLS-CORE/1 and WLS-CORE/2 sources are not edited, so their
 *   programs and proofs keep their exact meaning. In WLS-CORE/1 these function
 *   names stay unconnected and fail.
 * - The one value rule that differs: any finite binary64 number is allowed,
 *   including large whole values such as 2.8e23. WLS-CORE/1 refuses those.
 * - Limits are unchanged: 2,048 cycles per run, 256-item collections, 64 KB text.
 * - It runs as a local calculation only: no network, storage, money or signing,
 *   and no build-launch, proof or verifier support.
 */
import { compileWlsCore, WlsCoreExecution, type CoreProgram, type CoreValue } from "./wls-core-runtime";
import { checkName } from "./wls-core-parser";
import { WLS_CORE2_FUNCTIONS } from "./wls-core2";

export const WLS_CORE_MATH_PROFILE = "WLS-CORE-MATH/1" as const;
const HEADER = /^WLS-CORE-MATH\/1\r?\n/;
type Fn = (args: CoreValue[]) => CoreValue;

function arity(name: string, args: CoreValue[], n: number) {
  if (args.length !== n) throw new Error(`${name} requires ${n} argument${n === 1 ? "" : "s"}, received ${args.length}`);
}
function num(name: string, value: CoreValue): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${name} requires a finite number`);
  return value;
}
function txt(name: string, value: CoreValue): string {
  if (typeof value !== "string") throw new Error(`${name} requires text`);
  return value;
}
function places(name: string, value: CoreValue): number {
  const n = num(name, value);
  if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error(`${name} requires 0..100 decimal places`);
  return n;
}

/** Rounds the exact binary value to `digits` decimals, ties to the even digit. */
export function roundHalfEven(x: number, digits: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const bits = view.getBigUint64(0);
  const exponent = Number(bits >> 52n);
  const fraction = bits & ((1n << 52n) - 1n);
  const mantissa = exponent ? fraction | (1n << 52n) : fraction;
  const power = (exponent || 1) - 1075;
  let top = mantissa * 10n ** BigInt(digits), bottom = 1n;
  if (power >= 0) top <<= BigInt(power); else bottom <<= BigInt(-power);
  let q = top / bottom;
  const twice = (top % bottom) * 2n;
  if (twice > bottom || (twice === bottom && (q & 1n) === 1n)) q += 1n;
  const rounded = Number(`${q}e${-digits}`);
  return x < 0 ? -rounded : rounded;
}
const signed = (x: number, body: string) => (x < 0 || Object.is(x, -0) ? "-" : "") + body;

const unary = (name: string, fn: (x: number) => number): Fn => args => {
  arity(name, args, 1);
  const result = fn(num(name, args[0]));
  if (!Number.isFinite(result)) throw new Error(`${name} is not defined for ${args[0]}`);
  return result;
};

export const WLS_CORE_MATH_FUNCTIONS: Readonly<Record<string, Fn>> = Object.freeze({
  ...WLS_CORE2_FUNCTIONS,
  floor: unary("floor", Math.floor),
  trunc: unary("trunc", Math.trunc),
  sqrt: unary("sqrt", Math.sqrt),
  log2: unary("log2", Math.log2),
  sin: unary("sin", Math.sin),
  cos: unary("cos", Math.cos),
  round(args) {
    arity("round", args, 2);
    return roundHalfEven(num("round", args[0]), places("round", args[1]));
  },
  xor(args) {
    arity("xor", args, 2);
    const a = num("xor", args[0]), b = num("xor", args[1]);
    if (![a, b].every(n => Number.isInteger(n) && n >= 0 && n <= 0x7fffffff)) throw new Error("xor requires whole numbers 0..2147483647");
    return a ^ b;
  },
  /** Position (counting characters) of one character in a text, or -1. */
  index_of(args) {
    arity("index_of", args, 2);
    const text = Array.from(txt("index_of", args[0])), ch = txt("index_of", args[1]);
    if (Array.from(ch).length !== 1) throw new Error("index_of requires exactly one character");
    return text.indexOf(ch);
  },
  upper(args) { arity("upper", args, 1); return txt("upper", args[0]).toUpperCase(); },
  code_sum(args) {
    arity("code_sum", args, 1);
    let sum = 0;
    for (const ch of txt("code_sum", args[0])) sum += ch.codePointAt(0)!;
    return sum;
  },
  /** Fixed-decimal text, such as 2.0 → "2.0". */
  fixed(args) {
    arity("fixed", args, 2);
    const x = num("fixed", args[0]), d = places("fixed", args[1]);
    return signed(x, Math.abs(roundHalfEven(x, d)).toFixed(d));
  },
  /** Scientific text with at least two exponent digits, such as "4.0e-07". */
  scientific(args) {
    arity("scientific", args, 2);
    const x = num("scientific", args[0]), d = places("scientific", args[1]);
    return signed(x, Math.abs(x).toExponential(d).replace(/e([+-])(\d)$/, "e$10$2"));
  },
  /** Whole number with comma groups, such as 51,200. */
  grouped(args) {
    arity("grouped", args, 1);
    const n = num("grouped", args[0]);
    if (!Number.isSafeInteger(n)) throw new Error("grouped requires a safe whole number");
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  },
  /** A whole number 0..255 as two lower-case hexadecimal digits. */
  hex2(args) {
    arity("hex2", args, 1);
    const n = num("hex2", args[0]);
    if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error("hex2 requires a whole number 0..255");
    return n.toString(16).padStart(2, "0");
  },
});

/** Same structural limits as WLS-CORE/1, without its safe-integer refusal. */
function checkedMathValue(value: CoreValue): CoreValue {
  let count = 0, text = 0;
  const visit = (v: CoreValue, depth: number): void => {
    if (++count > 1024 || depth > 32) throw new Error("WLS value structure exceeds its safety limit");
    if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("Non-finite WLS arithmetic result"); }
    else if (typeof v === "string") text += v.length;
    else if (Array.isArray(v)) {
      if (v.length > 256) throw new Error("WLS collection exceeds 256 values");
      v.forEach(item => visit(item, depth + 1));
    } else if (v !== null && typeof v === "object") {
      if (![Object.prototype, null].includes(Object.getPrototypeOf(v))) throw new Error("WLS records must be plain data");
      if (Object.keys(v).length > 128) throw new Error("WLS record exceeds 128 members");
      for (const [key, item] of Object.entries(v)) { checkName(key); text += key.length; visit(item, depth + 1); }
    } else if (v !== null && typeof v !== "boolean") throw new Error("Invalid WLS value");
    if (text > 65_536) throw new Error("WLS value text exceeds 64 KB");
  };
  visit(value, 0);
  return value;
}

class WlsCoreMathExecution extends WlsCoreExecution {}
// The value check is private to the pinned runtime; only this subclass replaces it.
Object.defineProperty(WlsCoreMathExecution.prototype, "checked", { value: checkedMathValue });

export interface CoreMathProgram {
  readonly profile: typeof WLS_CORE_MATH_PROFILE;
  readonly core: CoreProgram;
}

export function compileWlsCoreMath(source: string): CoreMathProgram {
  if (typeof source !== "string" || !HEADER.test(source))
    throw new Error("WLS-CORE-MATH/1 source must begin with the exact header line WLS-CORE-MATH/1");
  // Keep the header's line break so reported line numbers match the source.
  const body = source.replace(/^WLS-CORE-MATH\/1\r?/, "");
  if (/^[ \t]*(?:\/\/\s*)?WLS-(?:CORE|PY|JS|FIN)[-\w]*\/\d/m.test(body))
    throw new Error("WLS-CORE-MATH/1 source must not contain another profile marker");
  return Object.freeze({ profile: WLS_CORE_MATH_PROFILE, core: compileWlsCore(body) });
}

/** Calls one field with its own 2,048-cycle budget and returns its value. */
export function callWlsCoreMath(program: CoreMathProgram, name: string, args: CoreValue[] = []): CoreValue {
  if (!program || program.profile !== WLS_CORE_MATH_PROFILE) throw new Error("A compiled WLS-CORE-MATH/1 program is required");
  const vm = new WlsCoreMathExecution(program.core, {
    capabilities: WLS_CORE_MATH_FUNCTIONS,
    invocation: { name, args },
  }).run();
  if (vm.error) throw new Error(vm.error);
  return vm.result;
}
