import { assertLegacyExecutionSource, assertVmSource } from "./vm-security";
import { assertExtendedBuildSource, EXTENDED_BUILD_PROFILE } from "./wls-build-contract";

export type Expr =
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "name"; name: string }
  | { kind: "member"; base: Expr; name: string }
  | { kind: "call"; target: Expr; args: Expr[] }
  | { kind: "record"; entries: [string, Expr][] }
  | { kind: "binary"; op: string; left: Expr; right: Expr }
  | { kind: "unary"; op: string; value: Expr }
  | { kind: "fock"; value: Expr };
export type Statement =
  | { kind: "define"; name: string; params: string[]; body: Statement[]; agent: boolean; line: number }
  | { kind: "assign"; name: string; value: Expr; line: number }
  | { kind: "return" | "output" | "expression"; value: Expr; line: number }
  | { kind: "if" | "loop"; test: Expr; body: Statement[]; line: number }
  | { kind: "effect"; operation: string; args: Expr[]; line: number };
type Token = { text: string; line: number; literal?: string | number };
const banned = new Set(["__proto__", "constructor", "prototype"]);
export function checkName(name: string): string {
  if (banned.has(name)) throw new Error(`Forbidden WLS member: ${name}`);
  return name;
}

function tokenize(source: string, extended = false): Token[] {
  const tokens: Token[] = [];
  let pos = 0, line = 1;
  // Stick to the cursor rather than repeatedly copying the remaining source.
  const numberAt = /(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?:nm|Hz)?/uy;
  const nameAt = /[\p{L}_][\p{L}\p{N}_]*/uy;
  const opAt = /(?::=|>=|<=|==|!=|&&|\|\||\?λ|→|←|[{}(),.:=@+\-*/%<>!|⟩])/uy;
  const at = (pattern: RegExp) => { pattern.lastIndex = pos; return pattern.exec(source); };
  while (pos < source.length) {
    if (extended && tokens.length >= 16_384) throw new Error("Extended build token budget exceeded (16,384)");
    const ch = source[pos];
    if (ch === "\n") { tokens.push({ text: "\n", line: line++ }); pos++; continue; }
    if (/\s/.test(ch)) { pos++; continue; }
    if (source.startsWith("//", pos) || ch === "∿" || ch === "#" || ch === ";") {
      while (pos < source.length && source[pos] !== "\n") pos++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let value = "", closed = false;
      pos++;
      while (pos < source.length) {
        if (extended && value.length > 4096) throw new Error("Extended build string literal exceeds 4,096 code units");
        const next = source[pos++];
        if (next === quote) { closed = true; break; }
        if (next === "\n") throw new Error(`Line ${line}: unterminated string`);
        if (next !== "\\") { value += next; continue; }
        const escape = source[pos++];
        const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", "'": "'", '"': '"' };
        if (escape === "u") {
          const hex = source.slice(pos, pos + 4);
          if (!/^[a-f0-9]{4}$/i.test(hex)) throw new Error(`Line ${line}: invalid Unicode escape`);
          value += String.fromCharCode(parseInt(hex, 16)); pos += 4;
        } else if (Object.prototype.hasOwnProperty.call(escapes, escape)) value += escapes[escape];
        else throw new Error(`Line ${line}: unsupported string escape`);
      }
      if (!closed) throw new Error(`Line ${line}: unterminated string`);
      tokens.push({ text: "<string>", literal: value, line }); continue;
    }
    const number = at(numberAt);
    if (number) {
      if (extended && number[0].length > 128) throw new Error("Extended build numeric literal exceeds 128 characters");
      const value = Number(number[0].replace(/(?:nm|Hz)$/, ""));
      if (!Number.isFinite(value)) throw new Error(`Line ${line}: non-finite number`);
      if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new Error(`Line ${line}: integer exceeds the exact safe range`);
      tokens.push({ text: "<number>", literal: value, line }); pos += number[0].length; continue;
    }
    const name = at(nameAt);
    if (extended && name && name[0].length > 128) throw new Error("Extended build identifier exceeds 128 code units");
    if (name) { tokens.push({ text: checkName(name[0]), line }); pos += name[0].length; continue; }
    const op = at(opAt);
    if (!op) throw new Error(`Line ${line}: unsupported WLS token ${JSON.stringify(ch)}`);
    tokens.push({ text: op[0], line }); pos += op[0].length;
  }
  tokens.push({ text: "<eof>", line });
  return tokens;
}

const precedence: Record<string, number> = { "||": 1, or: 1, "&&": 2, and: 2, "==": 3, "!=": 3, ">": 4, "<": 4, ">=": 4, "<=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6 };
class Parser {
  private pos = 0;
  private depth = 0;
  constructor(private tokens: Token[]) {}
  private get token() { return this.tokens[this.pos]; }
  private is(text: string) { return this.token.text === text; }
  private take(text?: string) {
    const token = this.token;
    if (text && token.text !== text) this.fail(`Expected ${text}, found ${token.text}`);
    if (token.text === "<eof>") this.fail("Unexpected end of program");
    this.pos++;
    return token;
  }
  private accept(text: string) { if (!this.is(text)) return false; this.take(); return true; }
  private fail(message: string): never { throw new Error(`Line ${this.token.line}: ${message}`); }
  private lines() { while (this.accept("\n")) { /* statement boundaries */ } }
  private identifier() {
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(this.token.text)) this.fail("Expected a name");
    return checkName(this.take().text);
  }
  private annotation() {
    if (this.accept("@")) this.take("<number>");
    else this.identifier();
  }
  private bounded<T>(read: () => T): T {
    if (++this.depth > 64) this.fail("WLS nesting limit exceeded");
    try { return read(); } finally { this.depth--; }
  }
  expression(min = 0): Expr {
    return this.bounded(() => {
      let left = this.primary();
      while ((precedence[this.token.text] ?? -1) >= min) {
        const op = this.take().text;
        left = { kind: "binary", op, left, right: this.expression(precedence[op] + 1) };
      }
      return left;
    });
  }
  private primary(): Expr {
    let value: Expr;
    const token = this.token;
    if (this.accept("-") || this.accept("!") || this.accept("+")) {
      return { kind: "unary", op: token.text, value: this.expression(7) };
    }
    if (this.accept("@")) return this.bounded(() => this.primary());
    if (this.accept("|")) { value = { kind: "fock", value: this.expression() }; this.take("⟩"); }
    else if (token.literal !== undefined) { this.take(); value = { kind: "literal", value: token.literal }; }
    else if (this.accept("(")) { this.lines(); value = this.expression(); this.lines(); this.take(")"); }
    else if (this.accept("{")) {
      const entries: [string, Expr][] = [];
      this.lines();
      while (!this.is("}")) {
        this.accept("channel");
        if (this.accept("@")) this.take("<number>");
        const name = this.identifier();
        const assigned = this.accept(":=") || this.accept(":");
        entries.push([name, assigned ? this.expression() : { kind: "name", name }]);
        if (!this.is("}") && !this.accept(",") && !this.is("\n")) this.fail("Expected a record separator");
        this.lines();
      }
      this.take("}"); value = { kind: "record", entries };
    } else if (this.accept("true") || this.accept("false") || this.accept("null")) {
      value = { kind: "literal", value: token.text === "null" ? null : token.text === "true" };
    } else value = { kind: "name", name: this.identifier() };
    while (true) {
      if (this.accept(".")) value = { kind: "member", base: value, name: this.identifier() };
      else if (this.accept("(")) {
        const args: Expr[] = [];
        this.lines();
        if (!this.is(")")) do {
          this.lines();
          // Named options are records, not JavaScript assignment.
          if (/^[\p{L}_]/u.test(this.token.text) && [":=", "="].includes(this.tokens[this.pos + 1]?.text)) {
            const name = this.identifier(); this.take();
            args.push({ kind: "record", entries: [[name, this.expression()]] });
          } else args.push(this.expression());
          this.lines();
        } while (this.accept(","));
        this.take(")"); value = { kind: "call", target: value, args };
      } else break;
    }
    return value;
  }
  private block(opened = false): Statement[] {
    this.lines();
    if (!opened) this.take("{");
    return this.program(true);
  }
  private statement(): Statement {
    const line = this.token.line;
    if (this.is("field") || this.is("fn") || this.is("agent")) {
      const kind = this.take().text, name = this.identifier(), params: string[] = [];
      if (kind !== "agent") {
        this.take("("); this.lines();
        if (!this.is(")")) do {
          this.lines(); this.accept("channel"); params.push(this.identifier());
          if (this.accept(":")) this.annotation();
          this.lines();
        } while (this.accept(","));
        this.take(")");
        if (this.accept("→")) this.annotation();
      }
      if (new Set(params).size !== params.length) this.fail("Duplicate parameter");
      if (params.length > 64) this.fail("Field exceeds 64 parameters");
      return { kind: "define", name, params, body: this.block(), agent: kind === "agent", line };
    }
    if (this.accept("resonate") || this.accept("?λ")) {
      if (this.tokens[this.pos - 1].text === "resonate") this.take("when");
      const test = this.expression();
      const implicit = this.accept(":");
      return { kind: "if", test, body: this.block(implicit), line };
    }
    if (this.accept("propagate") || this.accept("oscillate")) {
      const oscillate = this.tokens[this.pos - 1].text === "oscillate";
      if (!oscillate) this.take("over");
      // Oscillators are capability-driven streams, not unbounded busy loops.
      const test = oscillate
        ? { kind: "call" as const, target: { kind: "name" as const, name: "oscillate" }, args: this.callArguments() }
        : this.expression();
      return { kind: "loop", test, body: this.block(), line };
    }
    if (this.accept("channel") || this.is("@")) {
      if (this.accept("@")) {
        if (this.is("emit")) {
          const target: Expr = { kind: "name", name: "declare_channel" };
          this.take("emit");
          return { kind: "expression", value: { kind: "call", target, args: this.callArguments() }, line };
        }
        this.take("<number>"); this.accept("let");
      }
      const name = this.identifier();
      const value = this.accept(":=") ? this.expression() : { kind: "literal" as const, value: null };
      return { kind: "assign", name, value, line };
    }
    if (this.accept("entangle")) {
      if (this.is("(")) {
        const args = this.callArguments();
        if (args.length !== 2) this.fail("entangle requires two references");
        return { kind: "effect", operation: "entangle", args, line };
      }
      const left = this.expression();
      this.take("→");
      return { kind: "effect", operation: "entangle", args: [left, this.expression()], line };
    }
    for (const operation of ["collapse", "emit", "observe"]) {
      if (!this.accept(operation)) continue;
      const value = this.expression();
      if (this.accept("←") || this.accept("→")) {
        const direction = this.tokens[this.pos - 1].text;
        return { kind: "effect", operation: operation + direction, args: [value, this.expression()], line };
      }
      if (operation === "collapse") return { kind: "return", value, line };
      return { kind: "output", value: operation === "observe"
        ? { kind: "call", target: { kind: "name", name: "observe" }, args: [value] } : value, line };
    }
    if (/^[\p{L}_]/u.test(this.token.text) && this.tokens[this.pos + 1]?.text === ":=") {
      const name = this.identifier(); this.take(":=");
      return { kind: "assign", name, value: this.expression(), line };
    }
    return { kind: "expression", value: this.expression(), line };
  }
  private callArguments(): Expr[] {
    this.take("(");
    const args: Expr[] = []; this.lines();
    if (!this.is(")")) do { this.lines(); args.push(this.expression()); this.lines(); } while (this.accept(","));
    this.take(")");
    return args;
  }
  program(block = false): Statement[] {
    return this.bounded(() => {
      const result: Statement[] = []; this.lines();
      while (!this.is("<eof>") && !(block && this.is("}"))) {
        result.push(this.statement());
        if (!this.is("<eof>") && !this.is("}") && !this.is("\n")) this.fail("Unexpected trailing input");
        this.lines();
      }
      if (block) this.take("}");
      else if (!this.is("<eof>")) this.fail("Unexpected closing scope");
      return result;
    });
  }
}

export function parseWlsCore(source: string): Statement[] {
  assertVmSource(source);
  assertLegacyExecutionSource(source);
  return new Parser(tokenize(source.replace(/^[ \t]*WLS-CORE\/1[ \t]*(?=\r?$)/m, ""))).program();
}

export function parseExtendedBuildCore(source: string): Statement[] {
  assertExtendedBuildSource(source);
  const body = source.slice(EXTENDED_BUILD_PROFILE.length);
  assertLegacyExecutionSource(body);
  return new Parser(tokenize(body, true)).program();
}

/** Structured programs use their real parser, not the legacy spectral walkthrough. */
export function usesWlsCore(source: string): boolean {
  return /(?:^|\n)\s*(?:(?:field|fn)\s+\w+\s*\(|agent\s+\w+\s*\{|channel\s+\w+|resonate\s+when\b|propagate\s+over\b|collapse\s+[^(])/m.test(source) ||
    /^\s*(?:\/\/\s*)?WLS-CORE\/1\b/m.test(source);
}
