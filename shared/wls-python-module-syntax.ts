/** WLS-PY/2: bounded Python module front end. No Python or JavaScript evaluation. */
export const MODULE_PROFILE = "WLS-PY/2";
export const MODULE_LIMITS = Object.freeze({
  source: 65_536, bytecode: 1_048_576, nodes: 30_000, depth: 64,
  cycles: 500_000, collection: 4096, text: 65_536, allocation: 8_388_608,
  output: 524_288, callDepth: 48, integerBits: 4096,
});
export class ModuleError extends Error {
  constructor(public line: number, message: string) { super(`Line ${line}: ${message}`); this.name = "ModuleError"; }
}
export function moduleName(name: string, line = 1): string {
  if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(name) ||
      ["constructor", "prototype", "__proto__"].includes(name) ||
      (name.startsWith("__") && !["__init__", "__name__"].includes(name))) {
    throw new ModuleError(line, `Forbidden or invalid name: ${name}`);
  }
  return name;
}
export type E =
  | { k: "literal"; type: "int" | "float" | "str" | "bool" | "none"; v: string }
  | { k: "name"; n: string }
  | { k: "attr"; a: E; n: string }
  | { k: "index"; a: E; b: E }
  | { k: "slice"; a: E; start: E | null; end: E | null }
  | { k: "unary"; op: string; a: E }
  | { k: "binary"; op: string; a: E; b: E }
  | { k: "compare"; operands: E[]; ops: string[] }
  | { k: "choose"; test: E; yes: E; no: E }
  | { k: "call"; a: E; args: E[]; kwargs: [string, E][] }
  | { k: "list" | "tuple" | "set"; items: E[] }
  | { k: "dict"; items: [E, E][] }
  | { k: "comprehension"; type: "list" | "dict" | "generator"; value: E; key: E | null; targets: string[]; iterable: E; test: E | null }
  | { k: "lambda"; params: string[]; value: E }
  | { k: "format"; parts: (string | { value: E; spec: string })[] };
export type Parameter = { name: string; default: E | null };
export type Instruction =
  | { op: "IMPORT"; module: string; names: [string, string][]; alias: string | null; line: number }
  | { op: "DEFINE"; name: string; params: Parameter[]; body: Instruction[]; static: boolean; line: number }
  | { op: "CLASS"; name: string; base: "Enum" | null; dataclass: boolean; body: Instruction[]; line: number }
  | { op: "SET"; targets: E[]; value: E; augment: string | null; line: number }
  | { op: "FIELD"; name: string; value: E | null; line: number }
  | { op: "BRANCH"; test: E; yes: Instruction[]; no: Instruction[]; line: number }
  | { op: "FOR"; targets: string[]; iterable: E; body: Instruction[]; line: number }
  | { op: "RETURN" | "EVAL"; value: E; line: number }
  | { op: "BREAK" | "CONTINUE" | "PASS"; line: number };
export type Token = { t: string; v: string; line: number };
const literal = (type: Extract<E, { k: "literal" }>["type"], v: string): E => ({ k: "literal", type, v });
const binary = new Set(["+", "-", "*", "/", "//", "%", "**", "^", "and", "or"]);
const comparisons = new Set(["==", "!=", "<", ">", "<=", ">=", "in", "not in", "is", "is not"]);
const precedence: Record<string, number> = { or: 1, and: 2, "^": 4, "+": 5, "-": 5, "*": 6, "/": 6, "//": 6, "%": 6, "**": 8 };

/** Lex indentation and bracket continuations together, retaining source line numbers. */
export function moduleTokens(source: string): Token[] {
  if (typeof source !== "string" || source.length > MODULE_LIMITS.source) throw new ModuleError(1, "Python module exceeds 64 KB");
  source = source.replace(/\r\n?/g, "\n");
  const out: Token[] = [], indents = [0], brackets: string[] = [];
  let p = 0, line = 1, beginning = true;
  const emit = (t: string, v = t, at = line) => {
    out.push({ t, v, line: at });
    if (out.length > MODULE_LIMITS.nodes) throw new ModuleError(line, "Token limit exceeded");
  };
  while (p < source.length) {
    if (beginning) {
      let spaces = 0;
      while (source[p] === " ") { spaces++; p++; }
      if (source[p] === "\t") throw new ModuleError(line, "Use spaces for indentation");
      if (!brackets.length && source[p] !== "#" && source[p] !== "\n" && p < source.length) {
        if (spaces > indents[indents.length - 1]) { indents.push(spaces); emit("indent"); }
        while (spaces < indents[indents.length - 1]) { indents.pop(); emit("dedent"); }
        if (spaces !== indents[indents.length - 1]) throw new ModuleError(line, "Inconsistent indentation");
      }
      beginning = false;
    }
    const ch = source[p];
    if (ch === "#") { while (p < source.length && source[p] !== "\n") p++; continue; }
    if (ch === "\n") {
      if (!brackets.length && out.at(-1)?.t !== "nl") emit("nl");
      line++; p++; beginning = true; continue;
    }
    if (/\s/.test(ch)) { p++; continue; }
    if ((ch === "f" || ch === "r") && /['"]/.test(source[p + 1] ?? "") || ch === "'" || ch === '"') {
      const prefix = ch === "f" || ch === "r" ? source[p++] : "";
      const quote = source[p++], at = line;
      const triple = source.slice(p, p + 2) === quote + quote;
      if (triple) p += 2;
      let value = "", closed = false;
      while (p < source.length) {
        if (source[p] === quote && (!triple || source.slice(p, p + 3) === quote.repeat(3))) {
          p += triple ? 3 : 1; closed = true; break;
        }
        let c = source[p++];
        if (c === "\n") { if (!triple) throw new ModuleError(line, "Unterminated string"); line++; }
        if (c === "\\" && prefix !== "r") {
          const escaped = source[p++];
          const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "\\": "\\", "'": "'", '"': '"' };
          if (escaped === "u" || escaped === "U" || escaped === "x") {
            const size = escaped === "u" ? 4 : escaped === "U" ? 8 : 2;
            const hex = source.slice(p, p + size);
            if (!new RegExp(`^[0-9a-fA-F]{${size}}$`).test(hex) || parseInt(hex, 16) > 0x10ffff) throw new ModuleError(line, "Invalid Unicode escape");
            c = String.fromCodePoint(parseInt(hex, 16)); p += size;
          } else if (Object.prototype.hasOwnProperty.call(escapes, escaped)) c = escapes[escaped];
          else throw new ModuleError(line, `Unsupported escape: ${escaped}`);
        }
        value += c;
      }
      if (!closed) throw new ModuleError(at, "Unterminated string");
      emit(prefix === "f" ? "format" : "str", value, at); continue;
    }
    const number = source.slice(p).match(/^(?:0[xX][\da-fA-F_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?)/);
    if (number) {
      const raw = number[0];
      if (!(raw.startsWith("0x") || raw.startsWith("0X")
        ? /^0[xX]_?[\da-fA-F]+(?:_[\da-fA-F]+)*$/.test(raw)
        : /^(?:\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?$/.test(raw))) throw new ModuleError(line, "Invalid numeric literal");
      const v = number[0].replace(/_/g, "");
      if (!/^0x/i.test(v) && !/[.eE]/.test(v) && v.length > 1 && v.startsWith("0") && /[1-9]/.test(v)) throw new ModuleError(line, "Leading-zero decimal integer");
      emit(/[.eE]/.test(v) && !/^0x/i.test(v) ? "float" : "int", v); p += number[0].length; continue;
    }
    const name = source.slice(p).match(/^[A-Za-z_][A-Za-z_0-9]*/);
    if (name) { emit("name", name[0]); p += name[0].length; continue; }
    const operator = source.slice(p).match(/^(?:\*\*|\/\/|==|!=|>=|<=|->|\+=|-=|\*=|\/=|[()[\]{},.:=+\-*/%<>^@])/);
    if (!operator) throw new ModuleError(line, `Unsupported Python token: ${ch}`);
    const op = operator[0];
    if ("([{".includes(op)) brackets.push(op);
    if (")]}".includes(op) && brackets.pop() !== ({ ")": "(", "]": "[", "}": "{" } as Record<string, string>)[op]) throw new ModuleError(line, "Mismatched brackets");
    emit(op); p += op.length;
  }
  if (brackets.length) throw new ModuleError(line, "Unclosed bracket");
  emit("nl"); while (indents.length > 1) { indents.pop(); emit("dedent"); }
  emit("eof"); return out;
}

export class ModuleParser {
  private pos = 0;
  private depth = 0;
  constructor(private tokens: Token[]) {}
  private get token() { return this.tokens[this.pos]; }
  private is(t: string) { return this.token.t === t || this.token.t === "name" && this.token.v === t; }
  private take(t?: string): Token {
    if (t && !this.is(t)) this.fail(`Expected ${t}, found ${this.token.v}`);
    if (this.is("eof")) this.fail("Unexpected end of source");
    return this.tokens[this.pos++];
  }
  private accept(t: string) { if (!this.is(t)) return false; this.take(); return true; }
  private fail(message: string): never { throw new ModuleError(this.token.line, message); }
  private name() { const t = this.take("name"); return moduleName(t.v, t.line); }
  private bounded<T>(fn: () => T): T {
    if (++this.depth > MODULE_LIMITS.depth) this.fail("Syntax nesting limit exceeded");
    try { return fn(); } finally { this.depth--; }
  }
  private targetNames(): string[] {
    const names = [this.name()];
    while (this.accept(",")) names.push(this.name());
    return names;
  }
  private comprehension(value: E, key: E | null, type: "list" | "dict" | "generator"): E {
    this.take("for");
    const targets = this.targetNames(); this.take("in");
    const iterable = this.expression(3), test = this.accept("if") ? this.expression(3) : null;
    return { k: "comprehension", type, value, key, targets, iterable, test };
  }
  private format(text: string): E {
    const parts: Extract<E, { k: "format" }>["parts"] = [];
    let p = 0, buffer = "";
    while (p < text.length) {
      if (text.slice(p, p + 2) === "{{" || text.slice(p, p + 2) === "}}") { buffer += text[p]; p += 2; continue; }
      if (text[p] === "}") this.fail("Unmatched format brace");
      if (text[p] !== "{") { buffer += text[p++]; continue; }
      if (buffer) { parts.push(buffer); buffer = ""; }
      const start = ++p;
      let quote = "", nesting = 0;
      while (p < text.length) {
        const c = text[p];
        if (quote) { if (c === "\\") { p += 2; continue; } if (c === quote) quote = ""; }
        else if (c === "'" || c === '"') quote = c;
        else if ("([{".includes(c)) nesting++;
        else if (c === "}" && nesting === 0) break;
        else if (")]}".includes(c)) nesting--;
        p++;
      }
      if (p === text.length) this.fail("Unterminated format expression");
      const inside = text.slice(start, p++);
      // Format separators are outside all calls, indexing and strings.
      let split = -1; nesting = 0; quote = "";
      for (let i = 0; i < inside.length; i++) {
        const c = inside[i];
        if (quote) { if (c === quote && inside[i - 1] !== "\\") quote = ""; }
        else if (c === "'" || c === '"') quote = c;
        else if ("([{".includes(c)) nesting++;
        else if (")]}".includes(c)) nesting--;
        else if (c === ":" && nesting === 0) { split = i; break; }
      }
      const expr = split < 0 ? inside : inside.slice(0, split);
      const parser = new ModuleParser(moduleTokens(expr));
      parts.push({ value: parser.completeExpression(), spec: split < 0 ? "" : inside.slice(split + 1) });
    }
    if (buffer) parts.push(buffer);
    return { k: "format", parts };
  }
  completeExpression(): E {
    const value = this.expression();
    while (this.accept("nl")) { /* trailing newline */ }
    if (!this.is("eof")) this.fail("Unexpected expression suffix");
    return value;
  }
  expression(min = 0): E {
    return this.bounded(() => {
      let a: E;
      const token = this.token;
      if (this.accept("not") || this.accept("+") || this.accept("-")) a = { k: "unary", op: token.v, a: this.expression(token.v === "not" ? 3 : 7) };
      else if (this.accept("lambda")) {
        const params = this.targetNames(); this.take(":"); a = { k: "lambda", params, value: this.expression() };
      } else if (["int", "float", "str", "format"].includes(token.t)) {
        this.take();
        a = token.t === "format" ? this.format(token.v) : literal(token.t as "int" | "float" | "str", token.v);
        while (this.is("str")) {
          const next = this.take().v;
          a = a.k === "literal" && a.type === "str" ? literal("str", a.v + next) : { k: "binary", op: "+", a, b: literal("str", next) };
        }
      } else if (this.accept("True") || this.accept("False") || this.accept("None")) a = literal(token.v === "None" ? "none" : "bool", token.v);
      else if (this.accept("(")) {
        a = this.expression();
        if (this.is("for")) a = this.comprehension(a, null, "generator");
        else if (this.accept(",")) {
          const items = [a]; while (!this.is(")")) { items.push(this.expression()); if (!this.accept(",")) break; }
          a = { k: "tuple", items };
        }
        this.take(")");
      } else if (this.accept("[")) {
        if (this.accept("]")) a = { k: "list", items: [] };
        else {
          const value = this.expression();
          if (this.is("for")) a = this.comprehension(value, null, "list");
          else {
            const items = [value]; while (this.accept(",") && !this.is("]")) items.push(this.expression());
            a = { k: "list", items };
          }
          this.take("]");
        }
      } else if (this.accept("{")) {
        if (this.accept("}")) a = { k: "dict", items: [] };
        else {
          const key = this.expression();
          if (this.accept(":")) {
            const value = this.expression();
            if (this.is("for")) a = this.comprehension(value, key, "dict");
            else {
              const items: [E, E][] = [[key, value]];
              while (this.accept(",") && !this.is("}")) { const k = this.expression(); this.take(":"); items.push([k, this.expression()]); }
              a = { k: "dict", items };
            }
          } else {
            const items = [key]; while (this.accept(",") && !this.is("}")) items.push(this.expression());
            a = { k: "set", items };
          }
          this.take("}");
        }
      } else a = { k: "name", n: this.name() };
      while (true) {
        if (this.accept(".")) a = { k: "attr", a, n: this.name() };
        else if (this.accept("[")) {
          const start = this.is(":") ? null : this.expression();
          if (this.accept(":")) {
            const end = this.is("]") ? null : this.expression();
            a = { k: "slice", a, start, end };
          } else { if (!start) this.fail("Missing index"); a = { k: "index", a, b: start! }; }
          this.take("]");
        } else if (this.accept("(")) {
          const args: E[] = [], kwargs: [string, E][] = [];
          while (!this.is(")")) {
            if (this.token.t === "name" && this.tokens[this.pos + 1].t === "=") {
              const name = this.name(); this.take("="); kwargs.push([name, this.expression()]);
            } else {
              if (kwargs.length) this.fail("Positional argument follows keyword argument");
              let value = this.expression();
              if (this.is("for")) value = this.comprehension(value, null, "generator");
              args.push(value);
            }
            if (!this.accept(",")) break;
          }
          this.take(")"); a = { k: "call", a, args, kwargs };
        } else break;
      }
      while (true) {
        let op = this.token.v;
        if (op === "not" && this.tokens[this.pos + 1].v === "in") op = "not in";
        if (op === "is" && this.tokens[this.pos + 1].v === "not") op = "is not";
        if (comparisons.has(op) && min <= 3) {
          const operands = [a], ops: string[] = [];
          do {
            this.take(); if (op.includes(" ")) this.take();
            ops.push(op); operands.push(this.expression(4));
            op = this.token.v;
            if (op === "not" && this.tokens[this.pos + 1].v === "in") op = "not in";
            if (op === "is" && this.tokens[this.pos + 1].v === "not") op = "is not";
          } while (comparisons.has(op));
          a = { k: "compare", operands, ops }; continue;
        }
        if (binary.has(op) && (precedence[op] ?? -1) >= min) {
          this.take(); a = { k: "binary", op, a, b: this.expression(precedence[op] + (op === "**" ? 0 : 1)) }; continue;
        }
        break;
      }
      if (min === 0 && this.accept("if")) { const test = this.expression(1); this.take("else"); a = { k: "choose", test, yes: a, no: this.expression() }; }
      return a;
    });
  }
  private annotation() {
    // Annotations are inert type syntax, not imported/evaluated Python expressions.
    this.name();
    if (this.accept("[")) { do { this.annotation(); } while (this.accept(",")); this.take("]"); }
  }
  private block(context: "module" | "function" | "class", loop = false): Instruction[] {
    this.take(":"); this.take("nl");
    while (this.accept("nl")) { /* empty comment lines */ }
    this.take("indent"); const body = this.program(context, loop); this.take("dedent");
    if (!body.length) this.fail("Empty block");
    return body;
  }
  program(context: "module" | "function" | "class" = "module", loop = false): Instruction[] {
    return this.bounded(() => {
      const code: Instruction[] = [];
      while (!this.is("eof") && !this.is("dedent")) {
        if (this.accept("nl")) continue;
        const line = this.token.line;
        let decorator = "";
        if (this.accept("@")) { decorator = this.name(); this.take("nl"); }
        if (this.accept("def")) {
          if (context === "function" || decorator && decorator !== "staticmethod") this.fail("Unsupported function declaration");
          const name = this.name(), params: Parameter[] = [];
          this.take("("); let defaultSeen = false;
          while (!this.is(")")) {
            const name = this.name(); if (this.accept(":")) this.annotation();
            const value = this.accept("=") ? this.expression() : null;
            if (defaultSeen && !value) this.fail("Required parameter follows default");
            defaultSeen ||= value !== null;
            params.push({ name, default: value });
            if (!this.accept(",")) break;
          }
          this.take(")"); if (this.accept("->")) this.annotation();
          if (new Set(params.map(p => p.name)).size !== params.length) this.fail("Duplicate parameter");
          code.push({ op: "DEFINE", name, params, static: decorator === "staticmethod", body: this.block("function"), line }); continue;
        }
        if (this.accept("class")) {
          if (context !== "module" || decorator && decorator !== "dataclass") this.fail("Unsupported class declaration");
          const name = this.name(); let base: "Enum" | null = null;
          if (this.accept("(")) { this.take("Enum"); base = "Enum"; this.take(")"); }
          code.push({ op: "CLASS", name, base, dataclass: decorator === "dataclass", body: this.block("class"), line }); continue;
        }
        if (decorator) this.fail("Decorator must precede a supported declaration");
        if (this.accept("import") || this.accept("from")) {
          if (context !== "module") this.fail("Only module-level imports are supported");
          const from = this.tokens[this.pos - 1].v === "from";
          let module = this.name(); while (this.accept(".")) module += "." + this.name();
          const names: [string, string][] = []; let alias: string | null = null;
          if (from) {
            this.take("import"); const grouped = this.accept("(");
            do {
              if (grouped && this.is(")")) break;
              const n = this.name(); names.push([n, this.accept("as") ? this.name() : n]);
            } while (this.accept(","));
            if (grouped) this.take(")");
          } else alias = this.accept("as") ? this.name() : module;
          code.push({ op: "IMPORT", module, names, alias, line });
        } else if (this.accept("if")) {
          const test = this.expression(), yes = this.block(context, loop), no: Instruction[] = [];
          let tail = no;
          while (this.accept("elif")) {
            const at = this.token.line, t = this.expression(), y = this.block(context, loop), n: Instruction[] = [];
            tail.push({ op: "BRANCH", test: t, yes: y, no: n, line: at }); tail = n;
          }
          if (this.accept("else")) tail.push(...this.block(context, loop));
          code.push({ op: "BRANCH", test, yes, no, line }); continue;
        } else if (this.accept("for")) {
          const targets = this.targetNames(); this.take("in"); const iterable = this.expression();
          code.push({ op: "FOR", targets, iterable, body: this.block(context, true), line }); continue;
        } else if (this.accept("return")) {
          if (context !== "function") this.fail("return outside function");
          let value = this.is("nl") ? literal("none", "None") : this.expression();
          if (this.accept(",")) { const items = [value]; do { items.push(this.expression()); } while (this.accept(",")); value = { k: "tuple", items }; }
          code.push({ op: "RETURN", value, line });
        } else if (this.accept("continue") || this.accept("break") || this.accept("pass")) {
          const op = this.tokens[this.pos - 1].v.toUpperCase() as "CONTINUE" | "BREAK" | "PASS";
          if (op !== "PASS" && !loop) this.fail("Loop control outside loop");
          code.push({ op, line });
        } else {
          const target = this.expression();
          if (this.accept(":")) {
            if (target.k !== "name") this.fail("Annotation requires a name");
            this.annotation();
            const value = this.accept("=") ? this.expression() : null;
            if (context === "class") code.push({ op: "FIELD", name: (target as Extract<E, { k: "name" }>).n, value, line });
            else if (value) code.push({ op: "SET", targets: [target], value, augment: null, line });
          } else if (this.is("=") || this.is(",") || ["+=", "-=", "*=", "/="].includes(this.token.t)) {
            const targets = [target]; while (this.accept(",")) targets.push(this.expression());
            const op = this.take().t;
            if (!["=", "+=", "-=", "*=", "/="].includes(op)) this.fail("Expected assignment");
            let value = this.expression();
            if (this.accept(",")) { const items = [value]; do { items.push(this.expression()); } while (this.accept(",")); value = { k: "tuple", items }; }
            if (targets.some(t => !["name", "attr", "index"].includes(t.k))) this.fail("Invalid assignment target");
            code.push({ op: "SET", targets, value, augment: op === "=" ? null : op[0], line });
          } else code.push({ op: "EVAL", value: target, line });
        }
        this.take("nl");
      }
      return code;
    });
  }
}
