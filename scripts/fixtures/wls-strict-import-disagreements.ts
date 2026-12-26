// Minimal disagreement fixtures recorded between the independent schema checker
// (authored from docs/wls-strict-core-import-schema.md) and shared/wls-strict-core-import.ts (/1).
// Reuses only hand-authored seeds from ./wls-strict-import-contract; imports no production code.

import { lit, evalOne, halt, exprCode } from "./wls-strict-import-contract";

export type DisagreementClass =
  | "coerced-instruction-op"
  | "coerced-nested-instruction-op"
  | "coerced-define-bypass"
  | "coerced-binary-op"
  | "coerced-unary-op";

export interface MinimalDisagreementFixture {
  id: string;
  disagreementClass: DisagreementClass;
  summary: string;
  instructions: unknown[];
  expected: {
    independent: false;
    v1: true;
    v2: false;
  };
}

export const minimalDisagreementFixtures: readonly MinimalDisagreementFixture[] = [
  {
    id: "coerced-eval-op-array",
    disagreementClass: "coerced-instruction-op",
    summary: "Single-element array opcode coerces via property lookup in /1 but rejects under /2 schema",
    instructions: [{ op: ["EVAL"], value: lit(1), line: 1 }, halt],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-halt-nonfinal-op-array",
    disagreementClass: "coerced-instruction-op",
    summary: "Non-final HALT with array-wrapped opcode is admitted by /1 and rejected by /2 schema",
    instructions: [{ op: ["HALT"], line: 1 }, halt],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-nested-eval-op-array",
    disagreementClass: "coerced-nested-instruction-op",
    summary: "Nested single-element array opcode coerces to string in /1 and rejects under /2 schema",
    instructions: [{ op: [["EVAL"]], value: lit(1), line: 1 }, halt],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-define-op-bypasses-param-cap",
    disagreementClass: "coerced-define-bypass",
    summary: "Array-wrapped DEFINE opcode skips /1 strict equality check and bypasses 64-parameter cap",
    instructions: [
      {
        op: ["DEFINE"],
        name: "f",
        params: Array.from({ length: 65 }, (_, i) => `p${i}`),
        line: 1,
        agent: false,
        target: 2,
      },
      evalOne,
      halt,
    ],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-define-op-bypasses-param-grammar",
    disagreementClass: "coerced-define-bypass",
    summary: "Array-wrapped DEFINE opcode skips /1 parameter identifier grammar check",
    instructions: [
      { op: ["DEFINE"], name: "f", params: ["bad param"], line: 1, agent: false, target: 2 },
      evalOne,
      halt,
    ],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-define-op-bypasses-param-uniqueness",
    disagreementClass: "coerced-define-bypass",
    summary: "Array-wrapped DEFINE opcode skips /1 duplicate parameter rejection",
    instructions: [
      { op: ["DEFINE"], name: "f", params: ["x", "x"], line: 1, agent: false, target: 2 },
      evalOne,
      halt,
    ],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-define-op-bypasses-params-array",
    disagreementClass: "coerced-define-bypass",
    summary: "Array-wrapped DEFINE opcode skips /1 params-array check when params is null",
    instructions: [
      { op: ["DEFINE"], name: "f", params: null, line: 1, agent: false, target: 2 },
      evalOne,
      halt,
    ],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-define-op-bypasses-target-bound",
    disagreementClass: "coerced-define-bypass",
    summary: "Array-wrapped DEFINE opcode skips /1 target > i+1 check",
    instructions: [
      { op: ["DEFINE"], name: "f", params: ["x"], line: 1, agent: false, target: 0 },
      evalOne,
      halt,
    ],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-binary-op-array",
    disagreementClass: "coerced-binary-op",
    summary: "Single-element array binary operator coerces in /1 and rejects under /2 schema",
    instructions: exprCode({ kind: "binary", op: ["+"], left: lit(1), right: lit(2) }),
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-binary-op-nested-array",
    disagreementClass: "coerced-binary-op",
    summary: "Nested array binary operator coerces in /1 and rejects under /2 schema",
    instructions: exprCode({ kind: "binary", op: [["+"]], left: lit(1), right: lit(2) }),
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-binary-op-in-dead-branch",
    disagreementClass: "coerced-binary-op",
    summary: "Array-wrapped binary operator in unreachable branch is admitted by /1 and rejected by /2 schema",
    instructions: [
      { op: "JFALSE", value: lit(false), line: 1, target: 2 },
      { op: "EVAL", value: { kind: "binary", op: ["+"], left: lit(1), right: lit(2) }, line: 2 },
      halt,
    ],
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-unary-op-array",
    disagreementClass: "coerced-unary-op",
    summary: "Single-element array unary operator coerces in /1 and rejects under /2 schema",
    instructions: exprCode({ kind: "unary", op: ["!"], value: lit(1) }),
    expected: { independent: false, v1: true, v2: false },
  },
  {
    id: "coerced-unary-op-nested-array",
    disagreementClass: "coerced-unary-op",
    summary: "Nested array unary operator coerces in /1 and rejects under /2 schema",
    instructions: exprCode({ kind: "unary", op: [["!"]], value: lit(1) }),
    expected: { independent: false, v1: true, v2: false },
  },
];
