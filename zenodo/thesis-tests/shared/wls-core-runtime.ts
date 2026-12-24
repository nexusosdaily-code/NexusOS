import { parseExtendedBuildCore, parseWlsCore, checkName, type Expr, type Statement } from "./wls-core-parser";
import { accountWavelength, C_LIGHT, H_PLANCK, vmBand } from "./wnsp-model";
import { assertBrowserInstructions, VM_MAX_CYCLES, VM_MAX_SOURCE_LENGTH } from "./vm-security";

export type CoreValue = null | boolean | number | string | CoreValue[] | { [key: string]: CoreValue };
export type CoreInstruction = {
  op: "DEFINE" | "SET" | "EVAL" | "OUTPUT" | "RETURN" | "JFALSE" | "ITER" | "NEXT" | "EFFECT" | "HALT";
  line: number; name?: string; value?: Expr; target?: number; params?: string[]; args?: Expr[]; agent?: boolean;
};
export interface CoreProgram {
  profile: "WLS-CORE/1";
  code: CoreInstruction[];
  fields: Map<string, { params: string[]; start: number; end: number; agent: boolean }>;
}
export function compileWlsCore(source: string): CoreProgram {
  return compileCoreStatements(parseWlsCore(source));
}
export function compileExtendedBuildCore(source: string): CoreProgram {
  return compileCoreStatements(parseExtendedBuildCore(source));
}
function compileCoreStatements(statements: Statement[]): CoreProgram {
  const code: CoreInstruction[] = [];
  const fields: CoreProgram["fields"] = new Map();
  function compile(body: Statement[], nested = false) {
    for (const s of body) {
      switch (s.kind) {
        case "define": {
          if (nested || fields.has(s.name)) throw new Error(`Line ${s.line}: nested or duplicate field ${s.name}`);
          const index = code.length;
          code.push({ op: "DEFINE", name: s.name, params: s.params, line: s.line, agent: s.agent });
          const start = code.length;
          compile(s.body, true);
          code.push({ op: "RETURN", value: { kind: "literal", value: null }, line: s.line });
          const end = code.length;
          code[index].target = end;
          fields.set(s.name, { params: s.params, start, end, agent: s.agent });
          break;
        }
        case "assign": code.push({ op: "SET", name: s.name, value: s.value, line: s.line }); break;
        case "expression": case "output": case "return":
          code.push({ op: s.kind === "expression" ? "EVAL" : s.kind === "output" ? "OUTPUT" : "RETURN", value: s.value, line: s.line }); break;
        case "effect": code.push({ op: "EFFECT", name: s.operation, args: s.args, line: s.line }); break;
        case "if": {
          const index = code.length;
          code.push({ op: "JFALSE", value: s.test, line: s.line });
          compile(s.body, true); code[index].target = code.length;
          break;
        }
        case "loop": {
          const index = code.length;
          code.push({ op: "ITER", value: s.test, line: s.line });
          compile(s.body, true);
          code.push({ op: "NEXT", target: index, line: s.line });
          code[index].target = code.length;
          break;
        }
      }
      assertBrowserInstructions(code);
    }
  }
  compile(statements);
  code.push({ op: "HALT", line: statements[statements.length - 1]?.line ?? 1 });
  assertBrowserInstructions(code);
  return { profile: "WLS-CORE/1", code, fields };
}

type Scope = Map<string, CoreValue>;
type Iteration = { values: CoreValue[]; index: number; previous: Map<string, CoreValue | undefined> };
export interface CoreOptions {
  invocation?: { name: string; args: CoreValue[] };
  globals?: Record<string, CoreValue>;
  channels?: Record<string, number>;
  ledger?: CoreValue[];
  capabilities?: Readonly<Record<string, (args: CoreValue[]) => CoreValue>>;
}
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, checkName(key));
function numeric(value: CoreValue): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Expected a finite WLS number");
  return value;
}
function truth(value: CoreValue) { return value !== null && value !== false && value !== 0 && value !== ""; }
function path(expr: Expr): string | null {
  if (expr.kind === "name") return expr.name;
  if (expr.kind === "member") { const base = path(expr.base); return base ? `${base}.${expr.name}` : null; }
  return null;
}

/** Local bounded software VM. Capabilities are explicit, never inferred from source text. */
export class WlsCoreExecution {
  pc = 0;
  cycleCount = 0;
  halted = false;
  error: string | null = null;
  result: CoreValue = null;
  output: string[] = [];
  variables: Scope;
  readonly channels = new Map<string, number>();
  readonly ledger: CoreValue[] = [];
  readonly bindings: [string, string][] = [];
  private loops = new Map<Scope, Map<number, Iteration>>();
  private line = 1;
  private depth = 0;
  private stop: number;
  private globals: Scope;
  private outputSize = 0;
  constructor(readonly program: CoreProgram, private options: CoreOptions = {}) {
    this.variables = new Map();
    for (const [key, value] of Object.entries(options.globals ?? {})) this.variables.set(checkName(key), this.checked(value));
    this.globals = this.variables;
    const channelEntries = Object.entries(options.channels ?? {});
    if (channelEntries.length > 256) throw new Error("Local channel limit exceeded");
    for (const [key, value] of channelEntries) {
      if (!Number.isFinite(value) || value < 0) throw new Error("Channel occupation must be finite and non-negative");
      this.channels.set(key, value);
    }
    if (options.ledger) this.ledger.push(...this.checked(options.ledger) as CoreValue[]);
    this.stop = program.code.length;
    if (options.invocation) {
      const field = this.field(options.invocation.name, options.invocation.args);
      const parameters = this.parameters(field.params, options.invocation.args);
      // Initialize module globals once, charging the SAME invocation budget.
      this.run();
      if (this.error) return;
      this.halted = false; this.result = null;
      this.variables = parameters;
      this.pc = field.start; this.stop = field.end;
    }
  }
  private charge() {
    if (this.cycleCount >= VM_MAX_CYCLES) throw new Error(`Execution exceeded the ${VM_MAX_CYCLES}-cycle safety limit`);
    this.cycleCount++;
  }
  private write(text: string) {
    if ((this.outputSize += text.length) > VM_MAX_SOURCE_LENGTH) throw new Error("WLS output exceeds 64 KB");
    this.output.push(text);
  }
  private checked(value: CoreValue): CoreValue {
    let count = 0, text = 0;
    const visit = (v: CoreValue, depth: number): void => {
      if (++count > 1024 || depth > 32) throw new Error("WLS value structure exceeds its safety limit");
      if (typeof v === "number" && !Number.isFinite(v)) throw new Error("Non-finite WLS arithmetic result");
      if (typeof v === "number" && Number.isInteger(v) && !Number.isSafeInteger(v)) throw new Error("WLS integer exceeds the exact safe range");
      if (typeof v === "string") text += v.length;
      else if (Array.isArray(v)) {
        if (v.length > 256) throw new Error("WLS collection exceeds 256 values");
        v.forEach(item => visit(item, depth + 1));
      } else if (v !== null && typeof v === "object") {
        if (![Object.prototype, null].includes(Object.getPrototypeOf(v))) throw new Error("WLS records must be plain data");
        if (Object.keys(v).length > 128) throw new Error("WLS record exceeds 128 members");
        for (const [key, item] of Object.entries(v)) { checkName(key); text += key.length; visit(item, depth + 1); }
      } else if (v !== null && typeof v !== "number" && typeof v !== "boolean") throw new Error("Invalid WLS value");
      if (text > VM_MAX_SOURCE_LENGTH) throw new Error("WLS value text exceeds 64 KB");
    };
    visit(value, 0);
    return value;
  }
  private field(name: string, args: CoreValue[]) {
    const field = this.program.fields.get(name);
    if (!field) throw new Error(`Unknown WLS field: ${name}`);
    if (args.length !== field.params.length) throw new Error(`${name} requires ${field.params.length} arguments, received ${args.length}`);
    return field;
  }
  private parameters(params: string[], args: CoreValue[]): Scope {
    return new Map(params.map((param, index) => [param, this.checked(args[index])]));
  }
  private get(scope: Scope, name: string): CoreValue {
    if (scope.has(name)) return scope.get(name)!;
    if (this.globals.has(name)) return this.globals.get(name)!;
    if (["H", "V"].includes(name)) return name;
    if (name === "spectral_ledger") return { lastId: this.ledger.length ? `vm-record-${this.ledger.length}` : null };
    throw new Error(`Undefined WLS variable: ${name}`);
  }
  private member(value: CoreValue, name: string): CoreValue {
    checkName(name);
    if (Array.isArray(value) && ["count", "length"].includes(name)) return value.length;
    if (value !== null && typeof value === "object" && !Array.isArray(value) && own(value, name)) return value[name];
    throw new Error(`Missing WLS member: ${name}`);
  }
  private channel(value: CoreValue): string {
    if (typeof value === "string") return value;
    if (typeof value === "number") return `λ:${value}`;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) return String(this.member(value, "psi"));
    throw new Error("Expected a channel reference");
  }
  private call(name: string, args: CoreValue[], scope: Scope): CoreValue {
    const field = this.program.fields.get(name);
    if (field) {
      this.field(name, args);
      if (++this.depth > 32) throw new Error("WLS call depth exceeded");
      const local = this.parameters(field.params, args);
      try {
        for (let pc = field.start; pc < field.end;) {
          const next = this.execute(pc, local);
          if (next.returned) return next.value!;
          pc = next.pc;
        }
        return null;
      } finally { this.loops.delete(local); this.depth--; }
    }
    const arities: Record<string, number[]> = {
      Ψ: [1, 3], tune: [1], declare_channel: [2], observe: [1], absorb: [1],
      broadcast: [1, 2], print: [1], "node.register": [2], "physics.wavelength": [1],
      "physics.energy": [1], "physics.band": [1], "spectral_ledger.query": [1],
      "spectral_ledger.record": [1], "effect.entangle": [2],
    };
    if (own(arities, name) && !arities[name].includes(args.length)) throw new Error(`${name} received the wrong number of arguments`);
    switch (name) {
      case "Ψ":
        if (args.length === 1) {
          const key = this.channel(args[0]);
          const match = key.match(/^Ψ\((\d+),(\d+),([HV])\)$/);
          if (!match) throw new Error("Expected a Ψ channel reference");
          return this.call("Ψ", [Number(match[1]), Number(match[2]), match[3]], scope);
        }
        if (args.length !== 3 || !Number.isInteger(args[0]) || numeric(args[0]) < 0 || numeric(args[0]) > 255 ||
          !Number.isInteger(args[1]) || numeric(args[1]) < 0 || numeric(args[1]) > 99 || !["H", "V"].includes(String(args[2]))) {
          throw new Error("Invalid Ψ channel coordinates");
        }
        return `Ψ(${args.join(",")})`;
      case "tune": case "declare_channel":
        if (!args.length) throw new Error(`${name} requires a channel`);
        return args[0];
      case "observe": {
        if (typeof args[0] !== "number" && !(typeof args[0] === "string" && (/^Ψ\(/.test(args[0]) || this.channels.has(args[0])))) return args[0];
        const key = this.channel(args[0]);
        const n = this.channels.get(key) ?? 0;
        return { nxt: n, occupation: n, psi: key };
      }
      case "absorb": {
        const key = this.channel(args[0]), before = this.channels.get(key) ?? 0;
        this.channels.set(key, Math.max(0, before - 1)); return before;
      }
      case "broadcast": case "print":
        this.write(JSON.stringify(args.length === 1 ? args[0] : args)); return null;
      case "node.register":
        if (typeof args[0] !== "string") throw new Error("node.register requires a name");
        this.write(`Local VM node registered: ${args[0]}`); return args[0];
      case "physics.wavelength": {
        const match = this.channel(args[0]).match(/^Ψ\((\d+),(\d+),[HV]\)$/);
        if (!match) throw new Error("physics.wavelength requires a Ψ coordinate");
        return accountWavelength(Number(match[1]));
      }
      case "physics.energy": {
        const nm = numeric(args[0]);
        if (nm <= 0) throw new Error("Wavelength must be positive");
        return this.checked(H_PLANCK * C_LIGHT / (nm * 1e-9));
      }
      case "physics.band": return vmBand(numeric(args[0]));
      case "spectral_ledger.query": {
        const key = this.channel(args[0]);
        return this.ledger.filter(row => row !== null && typeof row === "object" && !Array.isArray(row) &&
          ["psi", "from", "to"].some(member => own(row, member) && row[member] === key));
      }
      case "spectral_ledger.record": {
        const row = this.checked(args[0]);
        if (row === null || typeof row !== "object" || Array.isArray(row)) throw new Error("Ledger record must be a WLS record");
        if (this.ledger.length >= 256) throw new Error("Local ledger exceeds 256 records");
        const record = { ...row, id: `vm-record-${this.ledger.length + 1}` };
        this.ledger.push(record); return record;
      }
      case "effect.entangle": {
        if (args.length !== 2) throw new Error("entangle requires two references");
        const pair: [string, string] = [this.channel(args[0]), this.channel(args[1])];
        if (this.bindings.length >= 256) throw new Error("Local binding limit exceeded");
        this.bindings.push(pair); return pair;
      }
    }
    const capability = this.options.capabilities && own(this.options.capabilities, name) ? this.options.capabilities[name] : undefined;
    if (!capability) throw new Error(`WLS capability is not connected: ${name}`);
    return this.checked(capability(args));
  }
  private evaluate(expr: Expr, scope: Scope): CoreValue {
    this.charge();
    if (expr.kind === "fock") {
      const n = numeric(this.evaluate(expr.value, scope));
      if (!Number.isSafeInteger(n) || n < 0) throw new Error("Fock occupation must be a non-negative integer");
      if (this.channels.size >= 256) throw new Error("Local channel limit exceeded");
      let index = 0;
      while (this.channels.has(`fock:${index}`)) index++;
      const key = `fock:${index}`;
      this.channels.set(key, n); return key;
    }
    if (expr.kind === "literal") return expr.value;
    if (expr.kind === "name") return this.get(scope, expr.name);
    if (expr.kind === "member") return this.member(this.evaluate(expr.base, scope), expr.name);
    if (expr.kind === "record") {
      const record: Record<string, CoreValue> = Object.create(null);
      for (const [name, value] of expr.entries) {
        if (own(record, name)) throw new Error(`Duplicate WLS record member: ${name}`);
        record[name] = this.evaluate(value, scope);
      }
      return this.checked(record);
    }
    if (expr.kind === "call") {
      const name = path(expr.target);
      if (!name) throw new Error("WLS calls require a named field or capability");
      if (expr.target.kind === "member" && expr.target.name === "render") {
        if (expr.args.length) throw new Error("Record render accepts no arguments");
        return this.evaluate(expr.target.base, scope);
      }
      return this.call(name, expr.args.map(arg => this.evaluate(arg, scope)), scope);
    }
    if (expr.kind === "unary") {
      const value = this.evaluate(expr.value, scope);
      return expr.op === "!" ? !truth(value) : expr.op === "-" ? this.checked(-numeric(value)) : numeric(value);
    }
    const left = this.evaluate(expr.left, scope);
    if (["&&", "and"].includes(expr.op)) return truth(left) ? this.evaluate(expr.right, scope) : left;
    if (["||", "or"].includes(expr.op)) return truth(left) ? left : this.evaluate(expr.right, scope);
    const right = this.evaluate(expr.right, scope);
    switch (expr.op) {
      case "==": return left === right;
      case "!=": return left !== right;
      case "+": return this.checked(typeof left === "string" && typeof right === "string" ? left + right : numeric(left) + numeric(right));
      case "-": return this.checked(numeric(left) - numeric(right));
      case "*": return this.checked(numeric(left) * numeric(right));
      case "/": case "%":
        if (numeric(right) === 0) throw new Error("WLS division by zero");
        return this.checked(expr.op === "/" ? numeric(left) / numeric(right) : numeric(left) % numeric(right));
      case "<": return numeric(left) < numeric(right);
      case ">": return numeric(left) > numeric(right);
      case "<=": return numeric(left) <= numeric(right);
      case ">=": return numeric(left) >= numeric(right);
      default: throw new Error(`Unknown WLS operator: ${expr.op}`);
    }
  }
  private execute(pc: number, scope: Scope): { pc: number; returned?: boolean; value?: CoreValue } {
    const instruction = this.program.code[pc];
    if (!instruction) throw new Error("Invalid WLS instruction pointer");
    this.line = instruction.line;
    this.charge();
    const value = () => this.evaluate(instruction.value!, scope);
    switch (instruction.op) {
      case "DEFINE":
        this.write(`${instruction.agent ? "Agent" : "Field"} defined: ${instruction.name}(${instruction.params!.join(", ")}) — body awaits invocation`);
        return { pc: instruction.target! };
      case "SET": scope.set(instruction.name!, value()); break;
      case "EVAL": value(); break;
      case "OUTPUT": {
        const result = value();
        if (typeof result === "string" && this.channels.has(result)) {
          const before = this.channels.get(result)!;
          this.channels.set(result, numeric(this.checked(before + 1)));
        } else this.write(JSON.stringify(result));
        break;
      }
      case "RETURN": {
        const result = value();
        return { pc: pc + 1, returned: true, value: typeof result === "string" && this.channels.has(result) ? this.channels.get(result)! : result };
      }
      case "JFALSE": if (!truth(value())) return { pc: instruction.target! }; break;
      case "ITER": {
        const values = value();
        if (!Array.isArray(values)) throw new Error("propagate requires a finite WLS collection");
        if (!values.length) return { pc: instruction.target! };
        const previous = new Map<string, CoreValue | undefined>([["item", scope.get("item")]]);
        const loop: Iteration = { values, index: 0, previous };
        let loops = this.loops.get(scope);
        if (!loops) this.loops.set(scope, loops = new Map());
        loops.set(pc, loop);
        scope.set("item", values[0]);
        if (instruction.value?.kind === "name" && instruction.value.name.endsWith("s")) {
          const singular = instruction.value.name.slice(0, -1);
          previous.set(singular, scope.get(singular)); scope.set(singular, values[0]);
        }
        break;
      }
      case "NEXT": {
        const loop = this.loops.get(scope)?.get(instruction.target!);
        if (!loop) throw new Error("Invalid WLS loop frame");
        if (++loop.index < loop.values.length) {
          for (const key of loop.previous.keys()) scope.set(key, loop.values[loop.index]);
          return { pc: instruction.target! + 1 };
        }
        for (const [key, previous] of loop.previous) {
          if (previous === undefined) scope.delete(key); else scope.set(key, previous);
        }
        this.loops.get(scope)!.delete(instruction.target!); break;
      }
      case "EFFECT": this.call(`effect.${instruction.name}`, instruction.args!.map(arg => this.evaluate(arg, scope)), scope); break;
      case "HALT": return { pc: pc + 1, returned: true, value: null };
      default: throw new Error("Unknown WLS instruction");
    }
    return { pc: pc + 1 };
  }
  step(): void {
    if (this.halted) return;
    try {
      const next = this.execute(this.pc, this.variables);
      this.pc = next.pc;
      if (next.returned || this.pc >= this.stop) {
        this.result = next.value ?? null; this.halted = true;
      }
    } catch (error) {
      this.error = `Line ${this.line}: ${(error as Error).message}`; this.halted = true;
    }
  }
  run(): this { while (!this.halted) this.step(); return this; }
}
