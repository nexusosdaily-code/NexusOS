import { encodeVMName } from "./wnsp-model";
import { BROWSER_VM_MAX_INSTRUCTIONS, VM_MAX_SOURCE_LENGTH } from "./vm-security";

export const JAVASCRIPT_PROFILE = "WLS-JS/1";
export const JAVASCRIPT_DESCRIPTION =
  "Bounded JavaScript subset: const/let, assignment, safe-integer arithmetic, same-type string concatenation, " +
  "strict equality, comparisons, unary operators, unformatted scalar console.log and string-key/string-value Map " +
  "new/set/get/has/delete/size/clear. No coercive arithmetic, floats, loops, functions, imports, objects, " +
  "arrays, computed properties, external access or financial operations. Semicolons required between statements.";
export class JavaScriptSubsetError extends Error {
  constructor(message: string) { super(message); this.name = "JavaScriptSubsetError"; }
}
export const jsFail = (message: string): never => { throw new JavaScriptSubsetError(message); };
type Scalar = string | number | boolean | null;
export type JSOp = "CONST" | "UNDEF" | "LOAD" | "DECL" | "ASSIGN" | "UNARY" | "BINARY" |
  "MAP_NEW" | "MAP_GET" | "MAP_SET" | "MAP_HAS" | "MAP_DELETE" | "MAP_SIZE" | "MAP_CLEAR" |
  "PRINT" | "DROP" | "HALT";
export interface JSInstruction { op: JSOp; args: Scalar[]; nm: number }
const reserved = new Set([
  "const", "let", "var", "new", "Map", "console", "true", "false", "null", "undefined",
  "if", "else", "for", "while", "do", "function", "return", "class", "import", "export",
  "await", "yield", "async", "delete", "typeof", "void", "throw", "try", "catch", "switch",
  "case", "break", "continue", "this", "super", "in", "instanceof", "with", "debugger",
  "default", "finally", "extends", "enum", "static", "implements", "interface",
  "package", "private", "protected", "public", "arguments", "eval",
]);
const identifier = (name: unknown): name is string =>
  typeof name === "string" && /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(name) && !reserved.has(name);
const unary = ["+", "-", "!"];
const own = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);
const precedence: Record<string, number> = {
  "===": 1, "!==": 1, "<": 2, "<=": 2, ">": 2, ">=": 2,
  "+": 3, "-": 3, "*": 4, "/": 4, "%": 4,
};
interface Token { kind: "id" | "literal" | "symbol" | "end"; text: string; value?: Scalar }

/** Small tokenizer, not a host-language parser/evaluator. Never executes source. */
function tokenize(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const add = (token: Token) => {
    out.push(token);
    if (out.length > 8192) jsFail("JavaScript token safety limit exceeded.");
  };
  while (i < source.length) {
    if (/\s/.test(source[i])) { i++; continue; }
    if (source.startsWith("//", i)) {
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") i++;
      continue;
    }
    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) jsFail("Unterminated comment.");
      i = end + 2; continue;
    }
    const ch = source[i];
    if (ch === '"' || ch === "'") {
      const quote = ch; i++;
      let value = "", closed = false;
      while (i < source.length) {
        let c = source[i++];
        if (c === quote) { closed = true; break; }
        if (c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029") jsFail("Unescaped line break in string.");
        if (c === "\\") {
          c = source[i++];
          const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "\\": "\\", "'": "'", '"': '"' };
          if (own(escapes, c)) c = escapes[c];
          else if (c === "u" || c === "x") {
            const length = c === "u" ? 4 : 2, hex = source.slice(i, i + length);
            if (hex.length !== length || !/^[a-fA-F0-9]+$/.test(hex)) jsFail("Unsupported string escape.");
            c = String.fromCharCode(parseInt(hex, 16)); i += length;
          } else jsFail("Unsupported string escape.");
        }
        value += c;
        if (value.length > 4096) jsFail("JavaScript string safety limit exceeded.");
      }
      if (!closed) jsFail("Unterminated string.");
      add({ kind: "literal", text: "string", value }); continue;
    }
    if (/[0-9]/.test(ch)) {
      const match = /^[0-9]+/.exec(source.slice(i))![0];
      if (match.length > 1 && match[0] === "0") jsFail("Legacy/octal numeric syntax is unsupported.");
      const value = Number(match);
      if (!Number.isSafeInteger(value)) jsFail("JavaScript safe-integer range exceeded.");
      i += match.length; add({ kind: "literal", text: match, value }); continue;
    }
    const name = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(i));
    if (name) { i += name[0].length; add({ kind: "id", text: name[0] }); continue; }
    const op = ["===", "!==", "<=", ">="].find(item => source.startsWith(item, i));
    if (op) { add({ kind: "symbol", text: op }); i += op.length; continue; }
    if (source.startsWith("++", i) || source.startsWith("--", i)) jsFail("Increment and decrement are unsupported.");
    if (";(),.=+-*/%!<>".includes(ch)) { add({ kind: "symbol", text: ch }); i++; continue; }
    jsFail(`Unsupported JavaScript character at offset ${i}.`);
  }
  out.push({ kind: "end", text: "" });
  return out;
}

/** Parse supported syntax and emit actual stack/Map operations. No fallback EXEC. */
export function translateJavaScript(source: string): string {
  if (typeof source !== "string" || source.length > 20000) jsFail("JavaScript source safety limit exceeded.");
  const tokens = tokenize(source), instructions: JSInstruction[] = [];
  let at = 0, depth = 0;
  const declarations = new Set<string>();
  const current = () => tokens[at];
  const is = (text: string) => current().kind !== "literal" && current().text === text;
  const take = (text: string) => { if (!is(text)) jsFail(`Expected ${text}.`); at++; };
  const emit = (op: JSOp, ...args: Scalar[]) => {
    instructions.push({ op, args, nm: encodeVMName(`JS_${op}`).nm });
    if (instructions.length > BROWSER_VM_MAX_INSTRUCTIONS) jsFail("JavaScript instruction safety limit exceeded.");
  };
  function expression(min = 0): void {
    if (++depth > 64) jsFail("JavaScript expression depth safety limit exceeded.");
    const token = current();
    if (token.kind === "symbol" && unary.includes(token.text)) {
      at++; expression(5); emit("UNARY", token.text);
    } else if (token.kind === "literal") {
      at++; emit("CONST", token.value!);
    } else if (is("(")) { at++; expression(); take(")"); }
    else if (is("new")) {
      at++; take("Map"); take("("); take(")"); emit("MAP_NEW");
    } else if (token.kind === "id" && ["true", "false", "null", "undefined"].includes(token.text)) {
      at++;
      if (token.text === "undefined") emit("UNDEF");
      else emit("CONST", token.text === "null" ? null : token.text === "true");
    } else if (token.kind === "id" && identifier(token.text)) { at++; emit("LOAD", token.text); }
    else jsFail("Unsupported JavaScript expression.");
    while (is(".")) {
      at++;
      const method = current();
      if (method.kind !== "id") jsFail("Expected a supported Map member.");
      at++;
      if (method.text === "size") { emit("MAP_SIZE"); continue; }
      const operations: Record<string, [JSOp, number]> = {
        get: ["MAP_GET", 1], set: ["MAP_SET", 2], has: ["MAP_HAS", 1],
        delete: ["MAP_DELETE", 1], clear: ["MAP_CLEAR", 0],
      };
      if (!own(operations, method.text)) jsFail("Unsupported Map member.");
      const [op, count] = operations[method.text];
      take("(");
      for (let i = 0; i < count; i++) { if (i) take(","); expression(); }
      take(")"); emit(op);
    }
    while (current().kind === "symbol" && own(precedence, current().text) && precedence[current().text] >= min) {
      const op = current().text; at++; expression(precedence[op] + 1); emit("BINARY", op);
    }
    depth--;
  }
  while (current().kind !== "end") {
    if (is(";")) { at++; continue; }
    if (is("const") || is("let")) {
      const kind = current().text; at++;
      const name = current().text;
      if (current().kind !== "id" || !identifier(name)) jsFail("Unsupported variable name.");
      if (declarations.has(name)) jsFail("Duplicate JavaScript declaration.");
      declarations.add(name);
      at++; take("="); expression(); emit("DECL", name, kind);
    } else if (is("console")) {
      at++; take("."); take("log"); take("(");
      let count = 0;
      if (!is(")")) {
        do {
          if (count) take(",");
          expression(); count++;
          if (count > 16) jsFail("console.log argument safety limit exceeded.");
        } while (is(","));
      }
      take(")"); emit("PRINT", count);
    } else if (current().kind === "id" && tokens[at + 1]?.text === "=" && tokens[at + 1]?.kind === "symbol") {
      const name = current().text;
      if (!identifier(name)) jsFail("Unsupported assignment.");
      at += 2; expression(); emit("ASSIGN", name);
    } else { expression(); emit("DROP"); }
    if (current().kind !== "end") take(";");
  }
  emit("HALT");
  const result = `// ${JAVASCRIPT_PROFILE} pure computation; native string Map dependencies\n` +
    instructions.map(i => `@${i.nm}nm JS_${i.op} ${JSON.stringify(i.args)}`).join("\n");
  if (result.length > VM_MAX_SOURCE_LENGTH) jsFail("JavaScript bytecode source safety limit exceeded.");
  return result;
}

/** Strict serialized-instruction boundary, including header-stripped opcode fences. */
export function compileJavaScriptWavelength(source: string): readonly JSInstruction[] {
  if (typeof source !== "string" || source.length > VM_MAX_SOURCE_LENGTH ||
      !source.startsWith(`// ${JAVASCRIPT_PROFILE} `)) jsFail("Unsupported JavaScript bytecode profile or source size.");
  const instructions: JSInstruction[] = [];
  const noArgs = new Set(["UNDEF", "MAP_NEW", "MAP_GET", "MAP_SET", "MAP_HAS", "MAP_DELETE", "MAP_SIZE", "MAP_CLEAR", "DROP", "HALT"]);
  for (const line of source.split("\n").slice(1)) {
    if (!line.trim() || line.trimStart().startsWith("//")) continue;
    const match = /^@(\d+(?:\.\d+)?)nm JS_([A-Z_]+) (.+)$/.exec(line);
    if (!match) jsFail("Invalid JavaScript bytecode instruction.");
    const [, nm, op, json] = match!;
    let args: unknown;
    try { args = JSON.parse(json); } catch { jsFail("Invalid JavaScript bytecode arguments."); }
    if (!Array.isArray(args) || args.some(v => !(v === null || typeof v === "boolean" ||
        typeof v === "string" || (typeof v === "number" && Number.isSafeInteger(v)))) ||
        Number(nm) !== encodeVMName(`JS_${op}`).nm) jsFail("Invalid JavaScript bytecode arguments or coordinate.");
    const values = args as Scalar[];
    const valid = noArgs.has(op) ? values.length === 0 :
      op === "CONST" ? values.length === 1 && (typeof values[0] !== "string" || values[0].length <= 4096) :
      ["LOAD", "ASSIGN"].includes(op) ? values.length === 1 && identifier(values[0]) :
      op === "DECL" ? values.length === 2 && identifier(values[0]) && ["const", "let"].includes(String(values[1])) :
      op === "UNARY" ? values.length === 1 && unary.includes(String(values[0])) :
      op === "BINARY" ? values.length === 1 && typeof values[0] === "string" && own(precedence, values[0]) :
      op === "PRINT" ? values.length === 1 && Number.isInteger(values[0]) && Number(values[0]) >= 0 && Number(values[0]) <= 16 : false;
    if (!valid) jsFail("Unsupported or malformed JavaScript bytecode operation.");
    instructions.push({ op: op as JSOp, args: values, nm: Number(nm) });
    if (instructions.length > BROWSER_VM_MAX_INSTRUCTIONS) jsFail("JavaScript instruction safety limit exceeded.");
  }
  if (instructions.at(-1)?.op !== "HALT" || instructions.slice(0, -1).some(i => i.op === "HALT")) jsFail("Invalid JavaScript halt boundary.");
  return instructions;
}
