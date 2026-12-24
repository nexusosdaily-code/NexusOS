/**
 * WLS-CORE/2 conformance vectors. Expected results and error messages are
 * written by hand from docs/wls-core2.md, not captured from the implementation.
 * Cycle counts are pinned separately by the test after review.
 */
import type { CoreValue } from "./wls-core-runtime";

export type Core2Vector = {
  id: string;
  source: string;
  field?: string;
  args?: CoreValue[];
  result?: CoreValue;
  /** Exact runtime error text, including the line prefix. */
  error?: string;
  /** Exact compile error text. */
  compileError?: string;
};

const p = (body: string) => `WLS-CORE/2\n${body}\n`;
const run = (expr: string) => p(`collapse ${expr}`);

export const CORE2_VECTORS: Core2Vector[] = [
  // ── Positive ──
  { id: "count-ascii", source: run('char_count("hello")'), result: 5 },
  { id: "count-empty", source: run('char_count("")'), result: 0 },
  { id: "count-emoji-one-character", source: run('char_count("😀")'), result: 1 },
  { id: "count-precomposed", source: run('char_count("\\u00e9")'), result: 1 },
  { id: "count-decomposed-not-normalised", source: run('char_count("e\\u0301")'), result: 2 },
  { id: "count-lone-surrogate", source: run('char_count("\\ud800")'), result: 1 },
  { id: "char-at-first", source: run('char_at("héllo", 0)'), result: "h" },
  { id: "char-at-accented", source: run('char_at("héllo", 1)'), result: "é" },
  { id: "char-at-emoji", source: run('char_at("a😀b", 1)'), result: "😀" },
  { id: "char-at-after-emoji", source: run('char_at("a😀b", 2)'), result: "b" },
  { id: "char-at-last", source: run('char_at("abc", 2)'), result: "c" },
  { id: "slice-middle", source: run('slice("héllo", 1, 3)'), result: "él" },
  { id: "slice-empty-range", source: run('slice("abc", 2, 2)'), result: "" },
  { id: "slice-whole", source: run('slice("a😀b", 0, 3)'), result: "a😀b" },
  { id: "slice-empty-text", source: run('slice("", 0, 0)'), result: "" },
  { id: "code-ascii", source: run('code("A")'), result: 65 },
  { id: "code-emoji", source: run('code("😀")'), result: 128512 },
  { id: "code-maori-macron", source: run('code("ā")'), result: 257 },
  { id: "utf16-high-surrogate", source: run('utf16_unit("😀", 0)'), result: 55357 },
  { id: "utf16-low-surrogate", source: run('utf16_unit("😀", 1)'), result: 56832 },
  { id: "utf16-ascii", source: run('utf16_unit("az", 1)'), result: 122 },
  { id: "chars-loop-join", source: p('out := ""\npropagate over chars("a😀b") {\nout := item + out\n}\ncollapse out'), result: "b😀a" },
  { id: "chars-empty-loop-skipped", source: p('n := 0\npropagate over chars("") {\nn := n + 1\n}\ncollapse n'), result: 0 },
  { id: "chars-count-member", source: run('chars("héllo").count'), result: 5 },
  { id: "chars-256-boundary", source: run('chars(t).count'), result: 256 },
  {
    id: "field-sum-of-first-units",
    source: p('field oam(t) {\nsum := 0\npropagate over chars(t) {\nsum := sum + utf16_unit(item, 0)\n}\ncollapse sum % 50\n}'),
    field: "oam", args: ["a😀"], result: (97 + 55357) % 50,
  },
  { id: "core1-functions-still-work", source: run('"a" + "b"'), result: "ab" },
  { id: "header-crlf", source: "WLS-CORE/2\r\ncollapse char_count(\"ab\")\r\n", result: 2 },

  // ── Rejection ──
  { id: "missing-header", source: 'collapse char_count("a")\n', compileError: "WLS-CORE/2 source must begin with the exact header line WLS-CORE/2" },
  { id: "header-not-at-byte-zero", source: ' WLS-CORE/2\ncollapse 1\n', compileError: "WLS-CORE/2 source must begin with the exact header line WLS-CORE/2" },
  { id: "header-trailing-text", source: 'WLS-CORE/2 extra\ncollapse 1\n', compileError: "WLS-CORE/2 source must begin with the exact header line WLS-CORE/2" },
  { id: "second-profile-marker", source: 'WLS-CORE/2\nWLS-CORE/1\ncollapse 1\n', compileError: "WLS-CORE/2 source must not contain another profile marker" },
  { id: "count-wrong-type", source: run("char_count(5)"), error: "Line 2: char_count requires text" },
  { id: "count-unknown-name", source: run("char_count(None)"), error: "Line 2: Undefined WLS variable: None" },
  { id: "count-arity", source: run('char_count("a", "b")'), error: "Line 2: char_count requires 1 argument, received 2" },
  { id: "char-at-out-of-range", source: run('char_at("ab", 2)'), error: "Line 2: char_at position 2 is outside 0..1" },
  { id: "char-at-negative", source: run('char_at("ab", -1)'), error: "Line 2: char_at position -1 is outside 0..1" },
  { id: "char-at-empty", source: run('char_at("", 0)'), error: "Line 2: char_at position 0 is outside 0..-1" },
  { id: "char-at-fraction", source: run('char_at("ab", 0.5)'), error: "Line 2: char_at requires a whole-number position" },
  { id: "char-at-text-position", source: run('char_at("ab", "1")'), error: "Line 2: char_at requires a whole-number position" },
  { id: "char-at-boolean-position", source: run('char_at("ab", true)'), error: "Line 2: char_at requires a whole-number position" },
  { id: "slice-reversed", source: run('slice("abc", 2, 1)'), error: "Line 2: slice range 2..1 is outside 0..3" },
  { id: "slice-past-end", source: run('slice("abc", 0, 4)'), error: "Line 2: slice range 0..4 is outside 0..3" },
  { id: "code-two-characters", source: run('code("ab")'), error: "Line 2: code requires exactly one character" },
  { id: "code-empty", source: run('code("")'), error: "Line 2: code requires exactly one character" },
  { id: "utf16-out-of-range", source: run('utf16_unit("😀", 2)'), error: "Line 2: utf16_unit position 2 is outside 0..1" },
  { id: "chars-wrong-type", source: run("chars(7)"), error: "Line 2: chars requires text" },
  { id: "chars-257-refused", source: run("chars(t)"), error: "Line 2: chars accepts at most 256 characters, received 257" },
];

/** Long inputs are supplied as globals so the source stays readable. */
export const CORE2_VECTOR_GLOBALS: Record<string, Record<string, CoreValue>> = {
  "chars-256-boundary": { t: "x".repeat(256) },
  "chars-257-refused": { t: "x".repeat(257) },
};
