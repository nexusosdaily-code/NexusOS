import { z } from "zod";
import { encodeVMName } from "./wnsp-model";
import { translatePython } from "./wavelength-python";
import { MODULE_LIMITS, MODULE_PROFILE, ModuleError, ModuleParser, moduleTokens, moduleName, type E, type Instruction } from "./wls-python-module-syntax";
export { MODULE_LIMITS, MODULE_PROFILE, ModuleError };
export type { E, Instruction };

export const MODULE_IMPORTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  typing: ["Dict", "List", "Any", "Optional", "Tuple"],
  dataclasses: ["dataclass", "asdict"],
  enum: ["Enum"],
  math: ["sqrt", "log2", "floor", "ceil", "pi"],
  time: ["time"],
  hashlib: ["sha256"],
  "wnsp_v7.constants": ["PLANCK_CONSTANT", "SPEED_OF_LIGHT", "EV_PER_JOULE", "VISIBLE_MIN_NM", "VISIBLE_MAX_NM", "FIRST_OSCILLATION_THz", "ROOT_HARMONIC_Hz",
    "VACUUM_PERMITTIVITY", "VACUUM_PERMEABILITY", "A4_FREQUENCY", "PLANCK_FREQUENCY", "HBAR"],
});
const name = z.string().refine(v => { try { moduleName(v); return true; } catch { return false; } });
const expr: z.ZodType<E> = z.lazy(() => z.discriminatedUnion("k", [
  z.object({ k: z.literal("literal"), type: z.enum(["int", "float", "str", "bool", "none"]), v: z.string() }).strict(),
  z.object({ k: z.literal("name"), n: name }).strict(),
  z.object({ k: z.literal("attr"), a: expr, n: name }).strict(),
  z.object({ k: z.literal("index"), a: expr, b: expr }).strict(),
  z.object({ k: z.literal("slice"), a: expr, start: expr.nullable(), end: expr.nullable() }).strict(),
  z.object({ k: z.literal("unary"), op: z.enum(["+", "-", "not"]), a: expr }).strict(),
  z.object({ k: z.literal("binary"), op: z.enum(["+", "-", "*", "/", "//", "%", "**", "^", "and", "or"]), a: expr, b: expr }).strict(),
  z.object({ k: z.literal("compare"), operands: z.array(expr).min(2), ops: z.array(z.enum(["==", "!=", "<", ">", "<=", ">=", "in", "not in", "is", "is not"])) }).strict(),
  z.object({ k: z.literal("choose"), test: expr, yes: expr, no: expr }).strict(),
  z.object({ k: z.literal("call"), a: expr, args: z.array(expr).max(64), kwargs: z.array(z.tuple([name, expr])).max(64) }).strict(),
  z.object({ k: z.enum(["list", "tuple", "set"]), items: z.array(expr).max(MODULE_LIMITS.collection) }).strict(),
  z.object({ k: z.literal("dict"), items: z.array(z.tuple([expr, expr])).max(MODULE_LIMITS.collection) }).strict(),
  z.object({ k: z.literal("comprehension"), type: z.enum(["list", "dict", "generator"]), value: expr, key: expr.nullable(),
    targets: z.array(name).min(1).max(16), iterable: expr, test: expr.nullable() }).strict(),
  z.object({ k: z.literal("lambda"), params: z.array(name).min(1).max(16), value: expr }).strict(),
  z.object({ k: z.literal("format"), parts: z.array(z.union([z.string(), z.object({ value: expr, spec: z.string().max(64) }).strict()])) }).strict(),
]));
const line = z.number().int().min(1).max(65_537);
const instruction: z.ZodType<Instruction> = z.lazy(() => z.discriminatedUnion("op", [
  z.object({ op: z.literal("IMPORT"), module: z.string(), names: z.array(z.tuple([name, name])), alias: name.nullable(), line }).strict(),
  z.object({ op: z.literal("DEFINE"), name, params: z.array(z.object({ name, default: expr.nullable() }).strict()).max(64), body: z.array(instruction), static: z.boolean(), line }).strict(),
  z.object({ op: z.literal("CLASS"), name, base: z.literal("Enum").nullable(), dataclass: z.boolean(), body: z.array(instruction), line }).strict(),
  z.object({ op: z.literal("SET"), targets: z.array(expr).min(1).max(16), value: expr, augment: z.enum(["+", "-", "*", "/"]).nullable(), line }).strict(),
  z.object({ op: z.literal("FIELD"), name, value: expr.nullable(), line }).strict(),
  z.object({ op: z.literal("BRANCH"), test: expr, yes: z.array(instruction), no: z.array(instruction), line }).strict(),
  z.object({ op: z.literal("FOR"), targets: z.array(name).min(1).max(16), iterable: expr, body: z.array(instruction), line }).strict(),
  z.object({ op: z.enum(["RETURN", "EVAL"]), value: expr, line }).strict(),
  z.object({ op: z.enum(["BREAK", "CONTINUE", "PASS"]), line }).strict(),
]));

/** Iterative envelope limits run BEFORE the recursive structural validator. */
function boundedTree(value: unknown) {
  const pending: [unknown, number][] = [[value, 0]];
  let nodes = 0;
  while (pending.length) {
    const [v, depth] = pending.pop()!;
    if (++nodes > MODULE_LIMITS.nodes || depth > MODULE_LIMITS.depth) throw new ModuleError(1, "Bytecode structure limit exceeded");
    if (v && typeof v === "object") {
      const data = v as { k?: unknown; type?: unknown; v?: unknown };
      if (data.k === "literal") {
        const text = data.v;
        if (typeof text !== "string" ||
          data.type === "int" && (!/^(?:0[xX][\da-fA-F]+|0+|[1-9]\d*)$/.test(text) || text.length > 1234) ||
          data.type === "float" && (!/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) || !Number.isFinite(Number(text))) ||
          data.type === "bool" && !["True", "False"].includes(text) ||
          data.type === "none" && text !== "None") throw new ModuleError(1, "Invalid typed literal");
      }
      for (const item of Object.values(v)) pending.push([item, depth + 1]);
    }
  }
}
function validate(code: unknown): Instruction[] {
  boundedTree(code);
  const result = z.array(instruction).parse(code);
  function visit(body: Instruction[], context = "module", loop = false) {
    for (const i of body) {
      if (i.op === "IMPORT") {
        if (context !== "module") throw new ModuleError(i.line, "Imports must be top-level");
        const surface = MODULE_IMPORTS[i.module];
        if (!Object.prototype.hasOwnProperty.call(MODULE_IMPORTS, i.module) || !surface ||
            i.names.some(([n]) => !surface.includes(n)) || (!i.names.length && !i.alias) || i.names.length && i.alias) {
          throw new ModuleError(i.line, `Import is not allowlisted: ${i.module}`);
        }
      }
      if (i.op === "DEFINE") {
        if (context === "function" || new Set(i.params.map(p => p.name)).size !== i.params.length) throw new ModuleError(i.line, "Invalid function definition");
        visit(i.body, "function");
      }
      if (i.op === "CLASS") { if (context !== "module") throw new ModuleError(i.line, "Nested class unsupported"); visit(i.body, "class"); }
      if (i.op === "BRANCH") { visit(i.yes, context, loop); visit(i.no, context, loop); }
      if (i.op === "FOR") visit(i.body, context, true);
      if (i.op === "RETURN" && context !== "function" || i.op === "FIELD" && context !== "class" ||
          (i.op === "BREAK" || i.op === "CONTINUE") && !loop) throw new ModuleError(i.line, "Invalid instruction scope");
      if (i.op === "SET" && (i.targets.some(t => !["name", "attr", "index"].includes(t.k)) || i.augment && i.targets.length !== 1)) throw new ModuleError(i.line, "Invalid assignment");
    }
  }
  visit(result); return result;
}
export function parsePythonModule(source: string): Instruction[] {
  return validate(new ModuleParser(moduleTokens(source)).program());
}
/** Structured instructions, not a Python payload: bodies and expressions are explicit IR. */
export function translatePythonModule(source: string): string {
  const code = parsePythonModule(source);
  const result = [`// ${MODULE_PROFILE} bounded module · binary64 floats / exact integers`,
    ...code.map(i => `@${encodeVMName(i.op).nm}nm ${i.op} ${JSON.stringify(i)}`)].join("\n");
  assertModuleSource(result); return result;
}
export function isPythonModule(source: string): boolean { return source.startsWith(`// ${MODULE_PROFILE} `); }
export function assertModuleSource(source: unknown): asserts source is string {
  if (typeof source !== "string" || !isPythonModule(source) || source.length > MODULE_LIMITS.bytecode) throw new ModuleError(1, "Invalid or oversized WLS-PY/2 source");
}
export function compilePythonModule(source: string): Instruction[] {
  assertModuleSource(source);
  const code: unknown[] = [];
  source.split("\n").slice(1).forEach((raw, index) => {
    if (!raw.trim()) return;
    const match = /^@([\d.]+)nm ([A-Z]+) (.+)$/.exec(raw);
    if (!match || Number(match[1]) !== encodeVMName(match[2]).nm) throw new ModuleError(index + 2, "Invalid instruction coordinate");
    let item: unknown;
    try { item = JSON.parse(match[3]); } catch { throw new ModuleError(index + 2, "Invalid instruction JSON"); }
    if (!item || typeof item !== "object" || (item as { op?: string }).op !== match[2]) throw new ModuleError(index + 2, "Instruction opcode mismatch");
    code.push(item);
  });
  return validate(code);
}
/** Existing programs retain /1; the explicitly identified /2 engine handles richer syntax. */
export function translateBrowserPython(source: string): string {
  try { return translatePython(source); } catch { return translatePythonModule(source); }
}
export function moduleExports(code: Instruction[]): string[] {
  return code.filter(i => i.op === "DEFINE" || i.op === "CLASS" && !i.base && !i.dataclass)
    .flatMap(i => i.op === "DEFINE" ? [i.name] : i.op === "CLASS" ? i.body.filter(m => m.op === "DEFINE" && m.name !== "__init__").map(m => `${i.name}.${(m as Extract<Instruction, { op: "DEFINE" }>).name}`) : []);
}
