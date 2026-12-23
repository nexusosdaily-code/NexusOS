import { float, integer, roundFloat, formatNumber } from "./wls-python-module-numbers";
import { ModuleError, MODULE_LIMITS } from "./wls-python-module-syntax";
import { tagged, num, int, key, sequence, iterate, text, builtin, type V, type Dict, type Scope } from "./wls-python-module-values";

export interface OperationsHost {
  charge(n?: number): void;
  allocate(v: V, size?: number): V;
  invoke(fn: V, args: V[], kwargs: [string, V][]): V;
  lookupMember(v: V, name: string): V;
  dependencies: { hash(bytes: Uint8Array): string };
  now?: number;
  output: string[];
}
export function equal(a: V, b: V, budget = { nodes: 0 }, depth = 0): boolean {
  if (++budget.nodes > MODULE_LIMITS.nodes || depth > MODULE_LIMITS.depth) throw new ModuleError(1, "Equality work limit exceeded");
  if (a === b) return true;
  const numeric = (v: V) => typeof v === "bigint" || typeof v === "boolean" || tagged(v) && v.tag === "float";
  if (numeric(a) && numeric(b)) {
    if (tagged(a) && a.tag === "float") {
      if (tagged(b) && b.tag === "float") return a.value === b.value;
      return Number.isInteger(a.value) && BigInt(a.value) === int(b);
    }
    if (tagged(b) && b.tag === "float") return equal(b, a, budget, depth + 1);
    return int(a) === int(b);
  }
  if (tagged(a) && tagged(b) && a.tag === b.tag) {
    if (a.tag === "list" || a.tag === "tuple") {
      const rhs = b as typeof a;
      return a.items.length === rhs.items.length && a.items.every((v, i) => equal(v, rhs.items[i], budget, depth + 1));
    }
    if (a.tag === "dict") {
      const rhs = b as Dict;
      return a.entries.size === rhs.entries.size && [...a.entries].every(([k, [, v]]) => rhs.entries.has(k) && equal(v, rhs.entries.get(k)![1], budget, depth + 1));
    }
  }
  return false;
}
export function compare(a: V, b: V, depth = 0): number {
  if (depth > MODULE_LIMITS.depth) throw new ModuleError(1, "Comparison depth limit exceeded");
  if (typeof a === "string" && typeof b === "string") {
    const x = Array.from(a, c => c.codePointAt(0)!), y = Array.from(b, c => c.codePointAt(0)!);
    let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++;
    return i === x.length || i === y.length ? Math.sign(x.length - y.length) : Math.sign(x[i] - y[i]);
  }
  if (tagged(a) && tagged(b) && ["tuple", "list"].includes(a.tag) && b.tag === a.tag) {
    const x = sequence(a), y = sequence(b);
    let i = 0; while (i < x.length && i < y.length && equal(x[i], y[i])) i++;
    return i === x.length || i === y.length ? Math.sign(x.length - y.length) : compare(x[i], y[i], depth + 1);
  }
  if ((!tagged(a) || a.tag !== "float") && (!tagged(b) || b.tag !== "float")) {
    const x = int(a), y = int(b); return x < y ? -1 : x > y ? 1 : 0;
  }
  // Comparing bigint with a number via relational operators preserves exact integer ordering.
  const x = tagged(a) && a.tag === "float" ? a.value : int(a);
  const y = tagged(b) && b.tag === "float" ? b.value : int(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
export function arithmetic(op: string, a: V, b: V, host: OperationsHost): V {
  if (op === "+" && typeof a === "string" && typeof b === "string") return host.allocate(a + b);
  if (op === "+" && tagged(a) && tagged(b) && (a.tag === "list" || a.tag === "tuple") && a.tag === b.tag) return host.allocate({ tag: a.tag, items: [...sequence(a), ...sequence(b)] });
  const fractional = tagged(a) && a.tag === "float" || tagged(b) && b.tag === "float";
  if (fractional || op === "/") {
    const x = num(a), y = num(b);
    if (["/", "//", "%"].includes(op) && y === 0) throw new ModuleError(1, "Division by zero");
    switch (op) {
      case "+": return float(x + y);
      case "-": return float(x - y);
      case "*": return float(x * y);
      case "/": return float(x / y);
      case "//": return float(Math.floor(x / y));
      case "%": { const r = x % y; return float(r === 0 ? y < 0 ? -0 : 0 : (r < 0) !== (y < 0) ? r + y : r); }
      case "**": return float(x ** y);
      default: throw new ModuleError(1, "This operator requires integers");
    }
  }
  const x = int(a), y = int(b);
  if (["//", "%"].includes(op) && y === 0n) throw new ModuleError(1, "Division by zero");
  let quotient = 0n;
  if (op === "//" || op === "%") { quotient = x / y; if (x % y !== 0n && (x < 0n) !== (y < 0n)) quotient--; }
  switch (op) {
    case "+": return integer(x + y);
    case "-": return integer(x - y);
    case "*": return integer(x * y);
    case "//": return integer(quotient);
    case "%": return integer(x - quotient * y);
    case "^": return integer(x ^ y);
    case "**":
      if (y < 0n) return float(Number(x) ** Number(y));
      if (y > 4096n || (x !== 0n && x !== 1n && x !== -1n && BigInt(x.toString(2).length) * y > 8192n)) throw new ModuleError(1, "Exponent exceeds integer work limit");
      host.charge(Number(y) + 1); return integer(x ** y);
    default: throw new ModuleError(1, `Unsupported arithmetic: ${op}`);
  }
}
const arity = (args: V[], min: number, max = min) => {
  if (args.length < min || args.length > max) throw new ModuleError(1, `Expected ${min === max ? min : `${min}–${max}`} arguments, received ${args.length}`);
};
const string = (v: V): string => { if (typeof v !== "string") throw new ModuleError(1, "Expected a string"); return v; };
function kwmap(kwargs: [string, V][], allowed: string[]): Map<string, V> {
  const map = new Map<string, V>();
  for (const [k, v] of kwargs) {
    if (!allowed.includes(k) || map.has(k)) throw new ModuleError(1, `Unexpected or repeated keyword: ${k}`);
    map.set(k, v);
  }
  return map;
}
export const MODULE_BUILTINS = ["print", "len", "sum", "min", "max", "sorted", "set", "list", "tuple", "dict", "range", "enumerate",
  "ord", "chr", "str", "int", "float", "bool", "round"];
export function executeBuiltin(host: OperationsHost, name: string, self: V | undefined, args: V[], kwargs: [string, V][]): V {
  host.charge();
  const kw = kwmap(kwargs, name === "min" || name === "max" || name === "sorted" ? ["key", "reverse"] : name === "str.encode" ? ["errors", "encoding"] : []);
  const alloc = (v: V) => host.allocate(v);
  const items = (v: V) => { const values = sequence(v); host.charge(values.length); return values; };
  const list = (values: V[], tag: "list" | "tuple" | "set" = "list") => alloc({ tag, items: values });
  if (name === "print") {
    const result = args.map(v => text(v)).join(" ");
    if (host.output.reduce((n, s) => n + s.length + 1, 0) + result.length + 1 > MODULE_LIMITS.output) throw new ModuleError(1, "Output limit exceeded");
    host.output.push(result); host.charge(result.length); return null;
  }
  if (name === "len") { arity(args, 1); const v = args[0]; if (tagged(v) && v.tag === "generator") throw new ModuleError(1, "Generators have no len"); return BigInt(tagged(v) && v.tag === "dict" ? v.entries.size : items(v).length); }
  if (name === "str") { arity(args, 0, 1); return alloc(args.length ? text(args[0]) : ""); }
  if (name === "bool") { arity(args, 0, 1); return args.length ? !!truthLocal(args[0]) : false; }
  if (name === "int" || name === "float") {
    arity(args, 0, 1);
    const v = args[0] ?? 0n;
    if (name === "float") {
      const n = typeof v === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim()) ? Number(v) : num(v);
      return float(n);
    }
    if (typeof v === "string") {
      if (!/^[+-]?\d+$/.test(v.trim()) || v.length > 1234) throw new ModuleError(1, "Invalid integer string");
      return integer(BigInt(v.trim()));
    }
    return tagged(v) && v.tag === "float" ? integer(BigInt(Math.trunc(v.value))) : int(v);
  }
  if (name === "round") {
    arity(args, 1, 2);
    const digits = args.length === 2 ? Number(int(args[1])) : undefined;
    if (digits !== undefined && (Math.abs(digits) > 400 || !Number.isInteger(digits))) throw new ModuleError(1, "Rounding precision limit exceeded");
    if (tagged(args[0]) && args[0].tag === "float") return roundFloat(args[0].value, digits);
    const n = int(args[0]);
    if (digits === undefined || digits >= 0) return n;
    const scale = 10n ** BigInt(-digits), negative = n < 0n, a = negative ? -n : n;
    const q = a / scale, r = a % scale;
    const result = (q + (r * 2n > scale || r * 2n === scale && q % 2n !== 0n ? 1n : 0n)) * scale;
    return negative ? -result : result;
  }
  if (name === "ord") { arity(args, 1); const chars = Array.from(string(args[0])); if (chars.length !== 1) throw new ModuleError(1, "ord expects one Unicode character"); return BigInt(chars[0].codePointAt(0)!); }
  if (name === "chr") { arity(args, 1); const cp = int(args[0]); if (cp < 0n || cp > 0x10ffffn) throw new ModuleError(1, "Unicode ordinal out of range"); return String.fromCodePoint(Number(cp)); }
  if (name === "range") {
    arity(args, 1, 3);
    const start = args.length === 1 ? 0n : int(args[0]), end = int(args[args.length === 1 ? 0 : 1]), step = args.length === 3 ? int(args[2]) : 1n;
    if (step === 0n) throw new ModuleError(1, "range step cannot be zero");
    const values: V[] = [];
    for (let i = start; step > 0 ? i < end : i > end; i += step) {
      host.charge(); if (values.length >= MODULE_LIMITS.collection) throw new ModuleError(1, "range collection limit exceeded"); values.push(i);
    }
    return list(values);
  }
  if (name === "enumerate") {
    arity(args, 1, 2); const start = args.length === 2 ? int(args[1]) : 0n;
    return list(items(args[0]).map((v, i) => alloc({ tag: "tuple", items: [start + BigInt(i), v] })));
  }
  if (name === "sum") { arity(args, 1, 2); let result: V = args[1] ?? 0n; for (const v of iterate(args[0])) { host.charge(); result = arithmetic("+", result, v, host); } return result; }
  if (["list", "tuple", "set"].includes(name)) {
    arity(args, 0, 1); const values = args.length ? [...items(args[0])] : [];
    return list(name === "set" ? [...new Map(values.map(v => [key(v), v])).values()] : values, name as "list" | "tuple" | "set");
  }
  if (name === "dict") { arity(args, 0); return alloc({ tag: "dict", entries: new Map() }); }
  if (name === "min" || name === "max" || name === "sorted") {
    if (!args.length) throw new ModuleError(1, "Expected a nonempty iterable");
    if (name === "sorted") arity(args, 1);
    const values = args.length === 1 ? [...items(args[0])] : args;
    if (!values.length && name !== "sorted") throw new ModuleError(1, "Empty min/max input");
    const keys = values.map(v => ({ value: v, key: kw.has("key") ? host.invoke(kw.get("key")!, [v], []) : v }));
    if (name === "sorted") {
      let comparisons = 0;
      keys.sort((a, b) => { host.charge(); comparisons++; return compare(a.key, b.key) * (kw.has("reverse") && truthLocal(kw.get("reverse")!) ? -1 : 1); });
      return list(keys.map(k => k.value));
    }
    let best = keys[0];
    for (const value of keys.slice(1)) if (compare(value.key, best.key) * (name === "max" ? 1 : -1) > 0) best = value;
    return best.value;
  }
  if (name.startsWith("math.")) {
    arity(args, 1); const x = num(args[0]);
    const op = name.slice(5);
    if (op === "floor") return integer(BigInt(Math.floor(x)));
    if (op === "ceil") return integer(BigInt(Math.ceil(x)));
    if (op === "sqrt") { if (x < 0) throw new ModuleError(1, "sqrt domain error"); return float(Math.sqrt(x)); }
    if (op === "log2") { if (x <= 0) throw new ModuleError(1, "log2 domain error"); return float(Math.log2(x)); }
  }
  if (name === "time.time") {
    arity(args, 0);
    if (host.now === undefined) throw new ModuleError(1, "Clock permission required: explicitly supply epoch seconds");
    return float(host.now);
  }
  if (name === "hashlib.sha256") {
    arity(args, 1);
    if (!tagged(args[0]) || args[0].tag !== "bytes") throw new ModuleError(1, "sha256 expects encoded bytes");
    return alloc({ tag: "digest", hex: host.dependencies.hash(args[0].value) });
  }
  if (name === "digest.hexdigest") { arity(args, 0); if (!self || !tagged(self) || self.tag !== "digest") throw new ModuleError(1, "Expected hash digest"); return self.hex; }
  if (name === "dataclasses.asdict") {
    arity(args, 1);
    const value = args[0];
    if (!tagged(value) || value.tag !== "instance" || !value.cls.dataclass) throw new ModuleError(1, "asdict requires a dataclass instance");
    const clone = (v: V, depth = 0): V => {
      host.charge(); if (depth > 32) throw new ModuleError(1, "asdict depth exceeded");
      if (tagged(v) && v.tag === "instance" && v.cls.dataclass) return alloc({ tag: "dict", entries: new Map(v.cls.fields.map(f => [key(f.name), [f.name, clone(v.fields.get(f.name)!, depth + 1)]])) });
      if (tagged(v) && v.tag === "dict") return alloc({ tag: "dict", entries: new Map([...v.entries].map(([k, [a, b]]) => [k, [a, clone(b, depth + 1)]])) });
      if (tagged(v) && (v.tag === "list" || v.tag === "tuple")) return alloc({ tag: v.tag, items: v.items.map(x => clone(x, depth + 1)) });
      return v;
    };
    return clone(value);
  }
  if (name.startsWith("dict.") && self && tagged(self) && self.tag === "dict") {
    if (name === "dict.get") { arity(args, 1, 2); const entry = self.entries.get(key(args[0])); return entry ? entry[1] : args.length === 2 ? args[1] : null; }
    arity(args, 0);
    if (name === "dict.values") return list([...self.entries.values()].map(([, v]) => v));
    if (name === "dict.keys") return list([...self.entries.values()].map(([k]) => k));
    if (name === "dict.items") return list([...self.entries.values()].map(([k, v]) => alloc({ tag: "tuple", items: [k, v] })));
  }
  if (name === "list.append" && self && tagged(self) && self.tag === "list") {
    arity(args, 1); if (self.items.length >= MODULE_LIMITS.collection) throw new ModuleError(1, "List size limit exceeded");
    host.allocate(args[0], 16); self.items.push(args[0]); return null;
  }
  if (name === "str.upper") { arity(args, 0); return alloc(string(self!).toUpperCase()); }
  if (name === "str.encode") {
    arity(args, 0, 1);
    if (args.length && kw.has("encoding")) throw new ModuleError(1, "Repeated encoding argument");
    const encoding = string(args[0] ?? kw.get("encoding") ?? "utf-8");
    const errors = string(kw.get("errors") ?? "strict");
    if (!["utf-8", "utf8"].includes(encoding.toLowerCase()) || !["strict", "replace"].includes(errors)) throw new ModuleError(1, "Only UTF-8 strict/replace encoding is supported");
    let value = string(self!);
    let clean = "";
    for (const ch of value) {
      const cp = ch.codePointAt(0)!;
      if (cp >= 0xd800 && cp <= 0xdfff) {
        if (errors === "strict") throw new ModuleError(1, "UTF-8 cannot encode an unpaired surrogate");
        clean += "?";
      } else clean += ch;
    }
    host.charge(value.length);
    return alloc({ tag: "bytes", value: new TextEncoder().encode(clean) });
  }
  throw new ModuleError(1, `Unsupported builtin operation: ${name}`);
}
import { truth as truthLocal } from "./wls-python-module-values";
export { formatNumber };
