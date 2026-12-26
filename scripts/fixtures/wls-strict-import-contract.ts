// Hand-authored specification data. No production parser/compiler/encoder,
// validator schema or VM supplies these expectations.
export const lit = (value: unknown) => ({ kind: "literal", value });
export const ref = (name: string) => ({ kind: "name", name });
export const expressionShapes = [
  lit(null),
  ref("α2"),
  { kind: "member", base: ref("object"), name: "value" },
  { kind: "record", entries: [["key", lit(1)]] },
  { kind: "binary", op: "&&", left: lit(false), right: ref("missing") },
  { kind: "unary", op: "-", value: lit(1) },
  { kind: "call", target: ref("print"), args: [lit(1)] },
];
export const instructionShapes = [
  { op: "DEFINE", name: "f", params: ["x"], line: 1, agent: false, target: 2 },
  { op: "SET", name: "x", value: lit(1), line: 1 },
  { op: "EVAL", value: lit(1), line: 1 },
  { op: "OUTPUT", value: lit(1), line: 1 },
  { op: "RETURN", value: lit(null), line: 1 },
  { op: "JFALSE", value: lit(false), line: 1, target: 2 },
  { op: "ITER", value: lit(0), line: 1, target: 2 },
  { op: "NEXT", target: 0, line: 1 },
  { op: "HALT", line: 1 },
];
export const halt = { op: "HALT", line: 1 };
export const evalOne = { op: "EVAL", value: lit(1), line: 1 };
export const codeWith = (instruction: unknown) => [instruction, evalOne, halt];
export const exprCode = (expression: unknown) => [
  { op: "EVAL", value: expression, line: 1 }, halt,
];
export const definitionCode = (params: unknown, name: unknown = "f") => [
  { op: "DEFINE", name, params, line: 1, agent: false, target: 2 },
  { op: "RETURN", value: lit(null), line: 1 },
  halt,
];
export const malformedExpressions = [
  { id: "dead unsafe integer", expr: lit(9007199254740992), legacy: true },
  { id: "negative unsafe integer", expr: lit(-9007199254740992), legacy: true },
  { id: "object literal", expr: lit({}), legacy: false },
  { id: "array literal", expr: lit([]), legacy: false },
  { id: "word boolean", expr: { kind: "binary", op: "and", left: lit(false), right: lit(1) }, legacy: false },
  { id: "unknown binary", expr: { kind: "binary", op: "**", left: lit(2), right: lit(3) }, legacy: false },
  { id: "unknown unary", expr: { kind: "unary", op: "~", value: lit(1) }, legacy: false },
  { id: "array binary operator", expr: { kind: "binary", op: ["+"], left: lit(1), right: lit(2) }, legacy: true },
  { id: "array unary operator", expr: { kind: "unary", op: ["!"], value: lit(1) }, legacy: true },
  { id: "record tuple too long", expr: { kind: "record", entries: [["a", lit(1), lit(2)]] }, legacy: false },
  { id: "record tuple too short", expr: { kind: "record", entries: [["a"]] }, legacy: false },
  { id: "record entries not array", expr: { kind: "record", entries: {} }, legacy: false },
  { id: "record key grammar", expr: { kind: "record", entries: [["bad key", lit(1)]] }, legacy: true },
  { id: "member grammar", expr: { kind: "member", base: ref("x"), name: "bad key" }, legacy: true },
  { id: "call args not array", expr: { kind: "call", target: ref("print"), args: {} }, legacy: false },
  { id: "dynamic call", expr: { kind: "call", target: lit("print"), args: [] }, legacy: false },
  { id: "fetch call", expr: { kind: "call", target: ref("fetch"), args: [] }, legacy: false },
  { id: "wallet call", expr: { kind: "call", target: { kind: "member", base: ref("wallet"), name: "send" }, args: [] }, legacy: false },
  { id: "Fock", expr: { kind: "fock", value: lit(1) }, legacy: false },
];
export const validNames = ["_", "α2", "中文", "𐐀1", "and"];
export const invalidNames = ["", "1a", "a b", "a.b", "a-b", "😀", "a\u0301", "a\n", "a\r", "a\u2028", "a\u2029"];
export const forbiddenNames = ["__proto__", "constructor", "prototype"];
