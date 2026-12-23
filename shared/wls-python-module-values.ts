import type { Instruction, E } from "./wls-python-module-syntax";
import { MODULE_LIMITS, ModuleError } from "./wls-python-module-syntax";
import { float, floatText, type Float } from "./wls-python-module-numbers";
export type V = null | boolean | string | bigint | Float | Sequence | Dict | Instance | Class | Fn | Builtin | Namespace | Bytes | Digest | EnumValue | GeneratorValue;
export type GeneratorValue = { tag: "generator"; values: IterableIterator<V> };
export type Sequence = { tag: "list" | "tuple" | "set"; items: V[] };
export type Dict = { tag: "dict"; entries: Map<string, [V, V]> };
export type Fn = { tag: "fn"; params: { name: string; default: V | undefined }[]; body: Instruction[] | E; closure: Scope; static: boolean };
export type Class = { tag: "class"; name: string; members: Map<string, V>; fields: { name: string; default: V | undefined }[]; dataclass: boolean };
export type Instance = { tag: "instance"; cls: Class; fields: Map<string, V> };
export type Builtin = { tag: "builtin"; name: string; self?: V };
export type Namespace = { tag: "namespace"; members: Map<string, V> };
export type Bytes = { tag: "bytes"; value: Uint8Array };
export type Digest = { tag: "digest"; hex: string };
export type EnumValue = { tag: "enum"; name: string; value: V };
export type Scope = { values: Map<string, V>; parent?: Scope; localNames?: Set<string> };
export const builtin = (name: string, self?: V): Builtin => ({ tag: "builtin", name, self });
export function tagged(v: V): v is Exclude<V, null | boolean | string | bigint> { return typeof v === "object" && v !== null; }
export function num(v: V): number {
  if (typeof v === "bigint" || typeof v === "boolean") {
    const n = Number(v); if (!Number.isFinite(n)) throw new ModuleError(1, "Integer too large for float conversion"); return n;
  }
  if (tagged(v) && v.tag === "float") return v.value;
  throw new ModuleError(1, "Expected a number");
}
export function int(v: V): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "boolean") return v ? 1n : 0n;
  throw new ModuleError(1, "Expected an integer");
}
export function truth(v: V): boolean {
  if (v === null || v === false || v === "" || v === 0n) return false;
  if (tagged(v)) {
    if (v.tag === "float") return v.value !== 0;
    if (v.tag === "dict") return v.entries.size !== 0;
    if (v.tag === "list" || v.tag === "tuple" || v.tag === "set") return v.items.length !== 0;
  }
  return true;
}
export function key(v: V): string {
  if (v === null) return "none";
  if (typeof v === "string") return "str:" + v;
  if (typeof v === "bigint" || typeof v === "boolean") return "num:" + int(v);
  if (tagged(v) && v.tag === "float") return "num:" + (Number.isInteger(v.value) ? BigInt(v.value).toString() : v.value.toString());
  throw new ModuleError(1, "Only scalar dictionary keys / set members are supported");
}
export function sequence(v: V): V[] {
  if (tagged(v) && v.tag === "generator") {
    const values: V[] = [];
    for (const value of v.values) {
      if (values.length >= MODULE_LIMITS.collection) throw new ModuleError(1, "Generator collection limit exceeded");
      values.push(value);
    }
    return values;
  }
  if (typeof v === "string") return Array.from(v);
  if (tagged(v)) {
    if (v.tag === "list" || v.tag === "tuple" || v.tag === "set") return v.items;
    if (v.tag === "dict") return [...v.entries.values()].map(([k]) => k);
  }
  throw new ModuleError(1, "Expected a bounded iterable");
}
export function iterate(v: V): Iterable<V> {
  return tagged(v) && v.tag === "generator" ? v.values : sequence(v);
}
type VisitBudget = { nodes: number; chars: number };
export function text(v: V, repr = false, depth = 0, budget: VisitBudget = { nodes: 0, chars: 0 }): string {
  if (depth > MODULE_LIMITS.depth) throw new ModuleError(1, "Representation depth exceeded");
  if (++budget.nodes > MODULE_LIMITS.nodes) throw new ModuleError(1, "Representation work limit exceeded");
  if (typeof v === "string" && (budget.chars += v.length) > MODULE_LIMITS.output) throw new ModuleError(1, "Representation text limit exceeded");
  if (v === null) return "None";
  if (typeof v === "string") return repr ? "'" + v.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t") + "'" : v;
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "bigint") return v.toString();
  if (v.tag === "float") return floatText(v.value);
  if (v.tag === "dict") return "{" + [...v.entries.values()].map(([k, val]) => `${text(k, true, depth + 1, budget)}: ${text(val, true, depth + 1, budget)}`).join(", ") + "}";
  if (v.tag === "list" || v.tag === "tuple" || v.tag === "set") {
    const inner = v.items.map(x => text(x, true, depth + 1, budget)).join(", ");
    return v.tag === "list" ? `[${inner}]` : v.tag === "tuple" ? `(${inner}${v.items.length === 1 ? "," : ""})` : v.items.length ? `{${inner}}` : "set()";
  }
  if (v.tag === "enum") return v.name;
  return `<${v.tag}>`;
}
/** Result interchange: exact large integers are tagged, never rounded for JSON. */
export function jsonValue(v: V, depth = 0, budget: VisitBudget = { nodes: 0, chars: 0 }): unknown {
  if (depth > MODULE_LIMITS.depth) throw new ModuleError(1, "Result depth limit exceeded");
  if (++budget.nodes > MODULE_LIMITS.nodes) throw new ModuleError(1, "Result structure work limit exceeded");
  if (typeof v === "string" && (budget.chars += v.length) > MODULE_LIMITS.output) throw new ModuleError(1, "Result text limit exceeded");
  if (typeof v === "bigint") return v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : { $integer: v.toString() };
  if (!tagged(v)) return v;
  if (v.tag === "float") return v.value;
  if (v.tag === "list" || v.tag === "tuple" || v.tag === "set") return v.items.map(x => jsonValue(x, depth + 1, budget));
  if (v.tag === "dict") {
    const result = Object.create(null);
    for (const [k, val] of v.entries.values()) result[text(k)] = jsonValue(val, depth + 1, budget);
    return result;
  }
  if (v.tag === "instance") {
    const result = Object.create(null);
    for (const [k, val] of v.fields) result[k] = jsonValue(val, depth + 1, budget);
    return result;
  }
  if (v.tag === "enum") return jsonValue(v.value, depth + 1, budget);
  throw new ModuleError(1, "Result is not serializable data; choose a function returning data");
}
export function inputValue(v: unknown, depth = 0): V {
  if (depth > 32) throw new ModuleError(1, "Input depth limit exceeded");
  if (v === null || typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || Number.isInteger(v) && !Number.isSafeInteger(v)) throw new ModuleError(1, "Use {$integer:\"...\"} for an exact large integer");
    return Number.isInteger(v) ? BigInt(v) : float(v);
  }
  if (Array.isArray(v)) {
    if (v.length > MODULE_LIMITS.collection) throw new ModuleError(1, "Input collection limit exceeded");
    return { tag: "list", items: v.map(x => inputValue(x, depth + 1)) };
  }
  if (v && typeof v === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
    if (Object.keys(v).length === 1 && "$integer" in v) {
      const value = (v as { $integer: unknown }).$integer;
      if (typeof value !== "string" || !/^-?\d{1,1233}$/.test(value)) throw new ModuleError(1, "Invalid exact integer");
      return BigInt(value);
    }
    const entries = Object.entries(v);
    if (entries.length > MODULE_LIMITS.collection) throw new ModuleError(1, "Input dictionary limit exceeded");
    return { tag: "dict", entries: new Map(entries.map(([k, val]) => [key(k), [k, inputValue(val, depth + 1)]])) };
  }
  throw new ModuleError(1, "Unsupported input data");
}
