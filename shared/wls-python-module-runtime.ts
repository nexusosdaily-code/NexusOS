import { compilePythonModule, MODULE_IMPORTS } from "./wls-python-module";
import { MODULE_LIMITS, MODULE_PROFILE, ModuleError, moduleName, type Instruction, type E } from "./wls-python-module-syntax";
import { float, integer, type Float } from "./wls-python-module-numbers";
import { moduleDependencies, type DependencyEvidence } from "./wls-python-module-dependencies";
import { arithmetic, compare, equal, executeBuiltin, formatNumber, MODULE_BUILTINS, type OperationsHost } from "./wls-python-module-operations";
import { builtin, tagged, int, num, truth, key, sequence, iterate, text, jsonValue, inputValue, type V, type Scope, type Class, type Fn, type Instance, type Dict } from "./wls-python-module-values";

export interface ModuleRunOptions {
  invocation?: { name: string; args: unknown[]; kwargs?: Record<string, unknown> };
  /** Explicit frozen clock capability, seconds since Unix epoch. Omitted means denied. */
  now?: number;
  /** May reduce, never increase, the versioned work limit. */
  maxCycles?: number;
  signal?: AbortSignal;
}
export interface ModuleResult {
  profile: typeof MODULE_PROFILE; result: unknown; output: string[]; cycles: number;
  allocatedBytes: number; dependencies: DependencyEvidence[]; invoked: string | null;
}
type Control = { kind: "return"; value: V } | { kind: "break" | "continue" };
const numericValue = (v: V) => typeof v === "bigint" || typeof v === "boolean" || tagged(v) && v.tag === "float";
export class PythonModuleExecution implements OperationsHost {
  cycles = 0;
  allocatedBytes = 0;
  evidence = new Map<string, DependencyEvidence>();
  output: string[] = [];
  dependencies;
  now?: number;
  private line = 1;
  private depth = 0;
  private globals: Scope = { values: new Map() };
  private constants: Map<string, V> | null = null;
  private maxCycles: number;
  constructor(private code: Instruction[], private options: ModuleRunOptions = {}) {
    const max = options.maxCycles ?? MODULE_LIMITS.cycles;
    if (!Number.isSafeInteger(max) || max < 1 || max > MODULE_LIMITS.cycles) throw new ModuleError(1, "Invalid cycle limit");
    if (options.now !== undefined && (!Number.isFinite(options.now) || options.now < 0 || options.now > 8.64e12)) throw new ModuleError(1, "Invalid explicit clock");
    this.maxCycles = max; this.now = options.now;
    this.dependencies = moduleDependencies(this);
    for (const name of MODULE_BUILTINS) this.globals.values.set(name, builtin(name));
    this.globals.values.set("__name__", "__wls_module__");
  }
  charge(work = 1): void {
    this.options.signal?.throwIfAborted();
    if (!Number.isSafeInteger(work) || work < 0 || (this.cycles += work) > this.maxCycles) throw new ModuleError(this.line, "Shared execution work limit exceeded");
  }
  allocate(v: V, size?: number): V {
    this.charge();
    let bytes = size ?? 16;
    if (size === undefined) {
      if (typeof v === "string") {
        if (v.length > MODULE_LIMITS.text) throw new ModuleError(this.line, "String size limit exceeded");
        bytes += v.length * 2;
      } else if (tagged(v)) {
        if (v.tag === "list" || v.tag === "tuple" || v.tag === "set") {
          if (v.items.length > MODULE_LIMITS.collection) throw new ModuleError(this.line, "Collection size limit exceeded");
          bytes += 16 * v.items.length;
        } else if (v.tag === "dict") {
          if (v.entries.size > MODULE_LIMITS.collection) throw new ModuleError(this.line, "Dictionary size limit exceeded");
          bytes += 64 * v.entries.size;
        } else if (v.tag === "bytes") bytes += v.value.byteLength;
      }
    }
    if ((this.allocatedBytes += bytes) > MODULE_LIMITS.allocation) throw new ModuleError(this.line, "Aggregate allocation limit exceeded");
    return v;
  }
  private get(scope: Scope, name: string): V {
    this.charge();
    if (scope.values.has(name)) return scope.values.get(name)!;
    if (scope.localNames?.has(name)) throw new ModuleError(this.line, `Uninitialised local: ${name}`);
    if (scope.parent) return this.get(scope.parent, name);
    throw new ModuleError(this.line, `Undefined name: ${name}`);
  }
  lookupMember(v: V, name: string): V {
    this.charge(); moduleName(name, this.line);
    if (typeof v === "string" && ["upper", "encode"].includes(name)) return builtin("str." + name, v);
    if (!tagged(v)) throw new ModuleError(this.line, `No member: ${name}`);
    if (v.tag === "namespace") {
      if (!v.members.has(name)) throw new ModuleError(this.line, `Unavailable module member: ${name}`);
      return v.members.get(name)!;
    }
    if (v.tag === "instance") {
      if (v.fields.has(name)) return v.fields.get(name)!;
      const value = v.cls.members.get(name);
      if (value === undefined) throw new ModuleError(this.line, `Missing field/method: ${name}`);
      return tagged(value) && value.tag === "fn" && !value.static ? builtin("bound", { tag: "tuple", items: [value, v] }) : value;
    }
    if (v.tag === "class") {
      if (!v.members.has(name)) throw new ModuleError(this.line, `Missing class member: ${name}`);
      return v.members.get(name)!;
    }
    if (v.tag === "enum" && name === "value") return v.value;
    if (v.tag === "digest" && name === "hexdigest") return builtin("digest.hexdigest", v);
    if (v.tag === "dict" && ["get", "values", "items", "keys"].includes(name)) return builtin("dict." + name, v);
    if (v.tag === "list" && name === "append") return builtin("list.append", v);
    throw new ModuleError(this.line, `Unavailable member: ${name}`);
  }
  private indexed(v: V, index: V): V {
    this.charge();
    if (tagged(v) && v.tag === "dict") {
      const entry = v.entries.get(key(index));
      if (!entry) throw new ModuleError(this.line, `Missing dictionary key: ${text(index)}`);
      return entry[1];
    }
    const values = sequence(v), n = int(index);
    const at = n < 0n ? BigInt(values.length) + n : n;
    if (at < 0n || at >= BigInt(values.length)) throw new ModuleError(this.line, "Index out of bounds");
    return values[Number(at)];
  }
  private targets(scope: Scope, targets: string[], v: V) {
    if (targets.length === 1) { scope.values.set(targets[0], v); return; }
    const values = sequence(v);
    if (values.length !== targets.length) throw new ModuleError(this.line, "Unpacking arity mismatch");
    targets.forEach((name, i) => scope.values.set(name, values[i]));
  }
  private assigned(scope: Scope, target: E, v: V) {
    this.charge();
    if (target.k === "name") { scope.values.set(target.n, v); return; }
    if (target.k === "attr") {
      const obj = this.eval(target.a, scope);
      if (!tagged(obj) || obj.tag !== "instance") throw new ModuleError(this.line, "Only instance fields can be assigned");
      this.allocate(v, 32); obj.fields.set(target.n, v); return;
    }
    if (target.k === "index") {
      const obj = this.eval(target.a, scope), index = this.eval(target.b, scope);
      if (tagged(obj) && obj.tag === "dict") {
        const k = key(index);
        if (!obj.entries.has(k) && obj.entries.size >= MODULE_LIMITS.collection) throw new ModuleError(this.line, "Dictionary size limit exceeded");
        this.allocate(v, 64); obj.entries.set(k, [index, v]); return;
      }
      if (tagged(obj) && obj.tag === "list") {
        const n = int(index), at = n < 0n ? BigInt(obj.items.length) + n : n;
        if (at < 0n || at >= BigInt(obj.items.length)) throw new ModuleError(this.line, "List assignment index out of bounds");
        obj.items[Number(at)] = v; return;
      }
    }
    throw new ModuleError(this.line, "Unsupported assignment target");
  }
  private compareOp(op: string, a: V, b: V): boolean {
    this.charge();
    if (op === "in" || op === "not in") {
      const found = tagged(b) && b.tag === "dict" ? b.entries.has(key(a)) :
        typeof b === "string" ? typeof a === "string" && b.includes(a) : sequence(b).some(v => { this.charge(); return equal(a, v); });
      return op === "in" ? found : !found;
    }
    if (op === "is" || op === "is not") return op === "is" ? a === b : a !== b;
    if (op === "==" || op === "!=") return op === "==" ? equal(a, b) : !equal(a, b);
    const result = compare(a, b);
    return op === "<" ? result < 0 : op === ">" ? result > 0 : op === "<=" ? result <= 0 : result >= 0;
  }
  private eval(e: E, scope: Scope): V {
    this.charge();
    if (++this.depth > MODULE_LIMITS.depth) throw new ModuleError(this.line, "Evaluation depth limit exceeded");
    try {
      switch (e.k) {
        case "literal":
          if (e.type === "int") {
            if (!/^(?:0[xX][\da-fA-F]+|\d+)$/.test(e.v) || e.v.length > 1234) throw new ModuleError(this.line, "Invalid integer literal");
            return integer(BigInt(e.v));
          }
          if (e.type === "float") {
            if (!/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(e.v)) throw new ModuleError(this.line, "Invalid float literal");
            return float(Number(e.v));
          }
          return e.type === "none" ? null : e.type === "bool" ? e.v === "True" : this.allocate(e.v);
        case "name": return this.get(scope, e.n);
        case "attr": return this.lookupMember(this.eval(e.a, scope), e.n);
        case "index": return this.indexed(this.eval(e.a, scope), this.eval(e.b, scope));
        case "slice": {
          const value = this.eval(e.a, scope), values = sequence(value);
          const clamp = (v: V) => { const n = int(v); return Number(n > 65536n ? 65536n : n < -65536n ? -65536n : n); };
          const start = e.start ? clamp(this.eval(e.start, scope)) : 0;
          const end = e.end ? clamp(this.eval(e.end, scope)) : values.length;
          this.charge(values.length);
          const sliced = values.slice(start, end);
          return this.allocate(typeof value === "string" ? sliced.join("") : { tag: tagged(value) && value.tag === "tuple" ? "tuple" : "list", items: sliced });
        }
        case "unary": {
          const value = this.eval(e.a, scope);
          if (e.op === "not") return !truth(value);
          if (tagged(value) && value.tag === "float") return float(e.op === "-" ? -value.value : value.value);
          return integer(e.op === "-" ? -int(value) : int(value));
        }
        case "binary": {
          const left = this.eval(e.a, scope);
          if (e.op === "and") return truth(left) ? this.eval(e.b, scope) : left;
          if (e.op === "or") return truth(left) ? left : this.eval(e.b, scope);
          return arithmetic(e.op, left, this.eval(e.b, scope), this);
        }
        case "compare": {
          if (e.ops.length !== e.operands.length - 1) throw new ModuleError(this.line, "Invalid comparison instruction");
          let previous = this.eval(e.operands[0], scope);
          for (let i = 0; i < e.ops.length; i++) {
            const next = this.eval(e.operands[i + 1], scope);
            if (!this.compareOp(e.ops[i], previous, next)) return false;
            previous = next;
          }
          return true;
        }
        case "choose": return this.eval(truth(this.eval(e.test, scope)) ? e.yes : e.no, scope);
        case "call": {
          // Resolve callable first. Unsupported names do not evaluate argument side effects.
          const fn = this.eval(e.a, scope);
          if (!tagged(fn) || !["fn", "builtin", "class"].includes(fn.tag)) throw new ModuleError(this.line, "Value is not callable");
          return this.invoke(fn, e.args.map(a => this.eval(a, scope)), e.kwargs.map(([k, v]) => [k, this.eval(v, scope)]));
        }
        case "list": case "tuple": case "set": {
          const items = e.items.map(v => this.eval(v, scope));
          return this.allocate({ tag: e.k, items: e.k === "set" ? [...new Map(items.map(v => [key(v), v])).values()] : items });
        }
        case "dict": {
          const entries: Dict["entries"] = new Map();
          for (const [k, v] of e.items) { const index = this.eval(k, scope), value = this.eval(v, scope); entries.set(key(index), [index, value]); }
          return this.allocate({ tag: "dict", entries });
        }
        case "comprehension": {
          // The outer iterable is evaluated now; generator bodies remain lazy and single-use.
          const values = iterate(this.eval(e.iterable, scope));
          const local: Scope = { values: new Map(), parent: scope };
          const engine = this;
          const { targets, test, value: expression } = e;
          function* generate(): IterableIterator<V> {
            for (const value of values) {
              engine.charge(); engine.targets(local, targets, value);
              if (test && !truth(engine.eval(test, local))) continue;
              yield engine.eval(expression, local);
            }
          }
          if (e.type === "generator") return this.allocate({ tag: "generator", values: generate() });
          const result: V[] = [], entries: Dict["entries"] = new Map();
          for (const value of values) {
            this.charge(); this.targets(local, e.targets, value);
            if (e.test && !truth(this.eval(e.test, local))) continue;
            if (e.type === "dict") {
              if (!e.key) throw new ModuleError(this.line, "Dictionary comprehension requires key");
              const k = this.eval(e.key, local); entries.set(key(k), [k, this.eval(e.value, local)]);
            } else result.push(this.eval(e.value, local));
          }
          return this.allocate(e.type === "dict" ? { tag: "dict", entries } : { tag: "list", items: result });
        }
        case "lambda": return { tag: "fn", params: e.params.map(name => ({ name, default: undefined })), body: e.value, closure: scope, static: true };
        case "format": {
          let result = "";
          for (const part of e.parts) {
            if (typeof part === "string") result += part;
            else {
              const v = this.eval(part.value, scope);
              if (part.spec) {
                if (!numericValue(v)) throw new ModuleError(this.line, "Numeric format requires a number");
                result += formatNumber(v as bigint | Float | boolean, part.spec);
              } else result += text(v);
            }
            if (result.length > MODULE_LIMITS.text) throw new ModuleError(this.line, "Formatted string limit exceeded");
          }
          return this.allocate(result);
        }
      }
    } finally { this.depth--; }
  }
  private localNames(code: Instruction[], params: string[]): Set<string> {
    const names = new Set(params);
    for (const i of code) {
      if (i.op === "SET") for (const t of i.targets) if (t.k === "name") names.add(t.n);
      if (i.op === "FOR") { i.targets.forEach(n => names.add(n)); this.localNames(i.body, []).forEach(n => names.add(n)); }
      if (i.op === "BRANCH") for (const body of [i.yes, i.no]) this.localNames(body, []).forEach(n => names.add(n));
    }
    return names;
  }
  private function(fn: Fn, args: V[], kwargs: [string, V][]): V {
    if (args.length > fn.params.length) throw new ModuleError(this.line, "Too many arguments");
    const local: Scope = { values: new Map(), parent: fn.closure };
    fn.params.forEach((p, i) => { if (i < args.length) local.values.set(p.name, args[i]); });
    for (const [k, v] of kwargs) {
      if (local.values.has(k) || !fn.params.some(p => p.name === k)) throw new ModuleError(this.line, `Unexpected or repeated argument: ${k}`);
      local.values.set(k, v);
    }
    for (const p of fn.params) {
      if (!local.values.has(p.name)) {
        if (p.default === undefined) throw new ModuleError(this.line, `Missing argument: ${p.name}`);
        local.values.set(p.name, p.default);
      }
    }
    if (Array.isArray(fn.body)) {
      local.localNames = this.localNames(fn.body, fn.params.map(p => p.name));
      const control = this.execute(fn.body, local);
      return control?.kind === "return" ? control.value : null;
    }
    return this.eval(fn.body, local);
  }
  invoke(fn: V, args: V[], kwargs: [string, V][]): V {
    this.charge();
    if (++this.depth > MODULE_LIMITS.callDepth) throw new ModuleError(this.line, "Call depth limit exceeded");
    try {
      if (!tagged(fn)) throw new ModuleError(this.line, "Value is not callable");
      if (fn.tag === "fn") return this.function(fn, args, kwargs);
      if (fn.tag === "builtin") {
        if (fn.name === "bound") {
          const [method, self] = sequence(fn.self!);
          return this.invoke(method, [self, ...args], kwargs);
        }
        const module = fn.name.split(".")[0], before = this.cycles;
        try { return executeBuiltin(this, fn.name, fn.self, args, kwargs); }
        finally {
          if (Object.prototype.hasOwnProperty.call(MODULE_IMPORTS, module)) {
            const item = this.evidence.get(module) ?? { name: module, profile: MODULE_PROFILE, version: "1", calls: 0, cycles: 0, hashedBytes: 0 };
            item.calls++; item.cycles += this.cycles - before; this.evidence.set(module, item);
          }
        }
      }
      if (fn.tag === "class") {
        const instance: Instance = { tag: "instance", cls: fn, fields: new Map() };
        this.allocate(instance, 64);
        if (fn.dataclass) {
          if (args.length > fn.fields.length) throw new ModuleError(this.line, "Too many dataclass arguments");
          fn.fields.forEach((p, i) => { if (i < args.length) instance.fields.set(p.name, args[i]); });
          for (const [k, v] of kwargs) {
            if (instance.fields.has(k) || !fn.fields.some(f => f.name === k)) throw new ModuleError(this.line, `Unexpected or repeated dataclass argument: ${k}`);
            instance.fields.set(k, v);
          }
          for (const p of fn.fields) if (!instance.fields.has(p.name)) {
            if (p.default === undefined) throw new ModuleError(this.line, `Missing dataclass argument: ${p.name}`);
            instance.fields.set(p.name, p.default);
          }
        } else if (fn.members.has("__init__")) this.invoke(this.lookupMember(instance, "__init__"), args, kwargs);
        else if (args.length || kwargs.length) throw new ModuleError(this.line, "Class takes no arguments");
        return instance;
      }
      throw new ModuleError(this.line, "Unsupported callable");
    } finally { this.depth--; }
  }
  private imported(i: Extract<Instruction, { op: "IMPORT" }>, scope: Scope) {
    const surface = this.dependencies.surface(i.module);
    let members = new Map<string, V>();
    if (i.module === "wnsp_v7.constants") {
      if (!this.constants) {
        const constants: Scope = { values: new Map(), parent: this.globals };
        const before = this.cycles;
        this.execute(this.dependencies.constants(), constants);
        this.evidence.get("wnsp_v7.constants")!.cycles += this.cycles - before;
        this.constants = constants.values;
      }
      members = new Map(surface.map(n => [n, this.constants!.get(n)!]));
    } else {
      members = new Map(surface.map(n => [n, i.module === "math" && n === "pi" ? float(Math.PI) : builtin(`${i.module}.${n}`)]));
      if (!this.evidence.has(i.module)) this.evidence.set(i.module, { name: i.module, profile: MODULE_PROFILE, version: "1", calls: 0, cycles: 0, hashedBytes: 0 });
    }
    if (i.alias) scope.values.set(i.alias, { tag: "namespace", members });
    for (const [name, alias] of i.names) scope.values.set(alias, members.get(name)!);
  }
  private execute(body: Instruction[], scope: Scope): Control | undefined {
    for (const i of body) {
      this.line = i.line; this.charge();
      switch (i.op) {
        case "IMPORT": this.imported(i, scope); break;
        case "DEFINE":
          scope.values.set(i.name, { tag: "fn", params: i.params.map(p => ({ name: p.name, default: p.default ? this.eval(p.default, scope) : undefined })),
            body: i.body, closure: this.globals, static: i.static }); break;
        case "CLASS": {
          const local: Scope = { values: new Map(), parent: scope };
          this.execute(i.body, local);
          const cls: Class = { tag: "class", name: i.name, members: local.values, dataclass: i.dataclass, fields: [] };
          for (const field of i.body) if (field.op === "FIELD") cls.fields.push({ name: field.name, default: local.values.get(field.name) });
          if (i.base === "Enum") for (const [name, value] of local.values) local.values.set(name, { tag: "enum", name: `${i.name}.${name}`, value });
          scope.values.set(i.name, cls); break;
        }
        case "FIELD": if (i.value) scope.values.set(i.name, this.eval(i.value, scope)); break;
        case "SET": {
          const value = this.eval(i.value, scope);
          if (i.targets.length === 1) {
            const result = i.augment ? arithmetic(i.augment, this.eval(i.targets[0], scope), value, this) : value;
            this.assigned(scope, i.targets[0], result);
          } else {
            const values = sequence(value);
            if (values.length !== i.targets.length) throw new ModuleError(this.line, "Unpacking arity mismatch");
            i.targets.forEach((t, n) => this.assigned(scope, t, values[n]));
          }
          break;
        }
        case "RETURN": return { kind: "return", value: this.eval(i.value, scope) };
        case "EVAL": this.eval(i.value, scope); break;
        case "BRANCH": {
          const control = this.execute(truth(this.eval(i.test, scope)) ? i.yes : i.no, scope);
          if (control) return control; break;
        }
        case "FOR": {
          const values = sequence(this.eval(i.iterable, scope)), originalLength = values.length;
          for (let n = 0; n < values.length; n++) {
            this.charge();
            if (values.length !== originalLength) throw new ModuleError(this.line, "Changing iterable size during iteration is not supported");
            this.targets(scope, i.targets, values[n]);
            const control = this.execute(i.body, scope);
            if (control?.kind === "return") return control;
            if (control?.kind === "break") break;
          }
          break;
        }
        case "BREAK": return { kind: "break" };
        case "CONTINUE": return { kind: "continue" };
        case "PASS": break;
      }
    }
  }
  run(): ModuleResult {
    this.options.signal?.throwIfAborted();
    try {
      this.execute(this.code, this.globals);
      let value: V = null;
      const invocation = this.options.invocation;
      if (invocation) {
        if (!Array.isArray(invocation.args) || invocation.args.length > 64 || JSON.stringify(invocation.args).length > MODULE_LIMITS.text) throw new ModuleError(1, "Invalid or oversized invocation arguments");
        const names = invocation.name.split(".");
        if (names.length > 2) throw new ModuleError(1, "Entry must be a function or Class.method");
        names.forEach(n => moduleName(n));
        let fn = this.get(this.globals, names[0]);
        if (names.length === 2) {
          if (!tagged(fn) || fn.tag !== "class") throw new ModuleError(1, "Entry class not found");
          const member = this.lookupMember(fn, names[1]);
          fn = tagged(member) && member.tag === "fn" && member.static ? member : this.lookupMember(this.invoke(fn, [], []), names[1]);
        }
        const args = invocation.args.map(a => inputValue(a));
        const kwargs = Object.entries(invocation.kwargs ?? {}).map(([k, v]): [string, V] => [moduleName(k), inputValue(v)]);
        value = this.invoke(fn, args, kwargs);
      }
      const result = jsonValue(value);
      if (JSON.stringify(result).length > MODULE_LIMITS.output) throw new ModuleError(this.line, "Result output limit exceeded");
      return { profile: MODULE_PROFILE, result, output: [...this.output], cycles: this.cycles,
        allocatedBytes: this.allocatedBytes, dependencies: [...this.evidence.values()], invoked: invocation?.name ?? null };
    } catch (error) {
      throw new ModuleError(this.line, (error as Error).message.replace(/^Line \d+: /, ""));
    }
  }
}
export function executePythonModule(source: string, options: ModuleRunOptions = {}): ModuleResult {
  return new PythonModuleExecution(compilePythonModule(source), options).run();
}
