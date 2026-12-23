import { MODULE_LIMITS, ModuleError } from "./wls-python-module-syntax";
export type Float = { tag: "float"; value: number };
export function float(value: number): Float {
  if (!Number.isFinite(value)) throw new ModuleError(1, "Non-finite arithmetic");
  return { tag: "float", value };
}
export function integer(n: bigint): bigint {
  if (n.toString(2).length > MODULE_LIMITS.integerBits) throw new ModuleError(1, "Integer bit limit exceeded");
  return n;
}
/** Exact rational value of a finite IEEE-754 float, including subnormals. */
function rational(n: number): [bigint, bigint] {
  const view = new DataView(new ArrayBuffer(8)); view.setFloat64(0, Math.abs(n));
  const bits = view.getBigUint64(0), exponent = Number((bits >> 52n) & 2047n);
  let a = bits & ((1n << 52n) - 1n), shift: number;
  if (exponent) { a += 1n << 52n; shift = exponent - 1075; } else shift = -1074;
  return shift >= 0 ? [a << BigInt(shift), 1n] : [a, 1n << BigInt(-shift)];
}
export function evenQuotient(a: bigint, b: bigint): bigint {
  const q = a / b, remainder = a % b;
  return q + (remainder * 2n > b || remainder * 2n === b && q % 2n !== 0n ? 1n : 0n);
}
/** CPython-style decimal rounding of the ACTUAL binary float, not x*10^n. */
export function roundedUnits(n: number, digits: number): bigint {
  let [a, b] = rational(n);
  if (digits >= 0) a *= 10n ** BigInt(digits); else b *= 10n ** BigInt(-digits);
  const q = evenQuotient(a, b);
  return n < 0 ? -q : q;
}
export function roundFloat(n: number, digits?: number): bigint | Float {
  if (digits === undefined) return roundedUnits(n, 0);
  if (!Number.isInteger(digits) || Math.abs(digits) > 400) throw new ModuleError(1, "Rounding digits must be in [-400, 400]");
  if (digits > 323) return float(n);
  const units = roundedUnits(n, digits);
  return float(Number(`${units}e${-digits}`));
}
export function floatText(n: number): string {
  if (Object.is(n, -0)) return "-0.0";
  const abs = Math.abs(n);
  let text = abs !== 0 && (abs < 1e-4 || abs >= 1e16) ? n.toExponential() : n.toString();
  if (text.includes("e")) text = text.replace(/e([+-]?)(\d+)$/, (_, sign: string, exp: string) => `e${sign || "+"}${exp.padStart(2, "0")}`);
  else if (!text.includes(".")) text += ".0";
  return text;
}
export function formatNumber(n: bigint | Float | boolean, spec: string): string {
  const fixed = /^(,)?\.(\d{1,2})f$/.exec(spec);
  if (fixed) {
    const digits = Number(fixed[2]);
    if (digits > 44) throw new ModuleError(1, "Format precision exceeds 44");
    const value = typeof n === "object" ? n.value : Number(n);
    const q = roundedUnits(value, digits), negative = value < 0 || Object.is(value, -0);
    let text = (q < 0n ? -q : q).toString().padStart(digits + 1, "0");
    if (digits) text = `${text.slice(0, -digits)}.${text.slice(-digits)}`;
    if (fixed[1]) text = text.replace(/^\d+/, v => v.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
    return (negative ? "-" : "") + text;
  }
  if (spec === "," && (typeof n === "bigint" || typeof n === "boolean")) return String(Number(n) === 0 ? 0 : n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  throw new ModuleError(1, `Unsupported numeric format: ${spec}`);
}
