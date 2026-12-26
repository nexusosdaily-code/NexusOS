// Independently authored admission checker derived solely from
// docs/wls-strict-core-import-schema.md (WLS-CORE-STRICT-IMPORT/2).
// Test-only: imports no production schema tables, parser, compiler, encoder, or VM.

export type IndependentCheckResult =
  | { ok: true }
  | { ok: false; reason: string };

const CONTRACT_VERSION = "WLS-CORE-STRICT-IMPORT/2";
const SUPPORTED_PROFILES = new Set(["WLS-CORE/1", "WLS-CORE-LAUNCH/2"]);
const MAX_UTF8_BYTES = 262_144;
const MIN_INSTRUCTIONS = 2;
const MAX_INSTRUCTIONS = 2_048;
const MAX_PARAMS = 64;
const MAX_EXPR_NODES = 8_192;
const MAX_EXPR_DEPTH = 64;
const BASE_LINE_MAX = 65_536;
const EXTENDED_LINE_MAX = 131_072;
const BASE_IDENT_MAX = 65_536;
const EXTENDED_IDENT_MAX = 128;
const EXTENDED_STRING_MAX = 4_096;

// Must consume the entire string; a trailing \n, \r, \u2028, or \u2029 must reject.
const IDENTIFIER_RE = /^[\p{L}_][\p{L}\p{N}_]*(?![\s\S])/u;
const FORBIDDEN_NAMES = new Set(["__proto__", "constructor", "prototype"]);

const OPCODE_KEYS: Record<string, readonly string[]> = {
  DEFINE: ["op", "name", "params", "line", "agent", "target"],
  SET: ["op", "name", "value", "line"],
  EVAL: ["op", "value", "line"],
  OUTPUT: ["op", "value", "line"],
  RETURN: ["op", "value", "line"],
  JFALSE: ["op", "value", "line", "target"],
  ITER: ["op", "value", "line", "target"],
  NEXT: ["op", "target", "line"],
  HALT: ["op", "line"],
};

const EXPR_KEYS: Record<string, readonly string[]> = {
  literal: ["kind", "value"],
  name: ["kind", "name"],
  member: ["kind", "base", "name"],
  record: ["kind", "entries"],
  binary: ["kind", "op", "left", "right"],
  unary: ["kind", "op", "value"],
  call: ["kind", "target", "args"],
};

const BINARY_OPS = new Set([
  "+", "-", "*", "/", "%", "==", "!=", "<", ">", "<=", ">=", "&&", "||",
]);
const UNARY_OPS = new Set(["-", "+", "!"]);
const BUILTIN_CALL_NAMES = new Set(["print", "Ψ"]);
const PHYSICS_CALL_MEMBERS = new Set(["wavelength", "energy", "band"]);

function fail(reason: string): IndependentCheckResult {
  return { ok: false, reason };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactOrderedKeys(obj: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(obj);
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

function isSafeIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function checkStrictCoreImportIndependently(
  program: unknown,
  profile: unknown,
  contract: unknown,
): IndependentCheckResult {
  if (typeof contract !== "string" || contract !== CONTRACT_VERSION) {
    return fail("unsupported-contract");
  }
  if (typeof profile !== "string" || !SUPPORTED_PROFILES.has(profile)) {
    return fail("unsupported-profile");
  }
  if (typeof program !== "string") {
    return fail("non-string-program");
  }
  if (utf8ByteLength(program) > MAX_UTF8_BYTES) {
    return fail("byte-limit-exceeded");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(program);
  } catch {
    return fail("invalid-json");
  }

  if (!isPlainObject(parsed)) {
    return fail("envelope-not-object");
  }
  if (!hasExactOrderedKeys(parsed, ["profile", "instructions"])) {
    return fail("envelope-keys");
  }
  if (parsed.profile !== profile) {
    return fail("envelope-profile-mismatch");
  }
  if (JSON.stringify(parsed) !== program) {
    return fail("non-canonical-json");
  }

  const instructions = parsed.instructions;
  if (!Array.isArray(instructions)) {
    return fail("instructions-not-array");
  }
  if (instructions.length < MIN_INSTRUCTIONS || instructions.length > MAX_INSTRUCTIONS) {
    return fail("instruction-count");
  }

  const extended = profile === "WLS-CORE-LAUNCH/2";
  const maxLine = extended ? EXTENDED_LINE_MAX : BASE_LINE_MAX;
  const maxIdentLen = extended ? EXTENDED_IDENT_MAX : BASE_IDENT_MAX;

  function checkIdentifier(value: unknown): string | null {
    if (typeof value !== "string") return "identifier-not-string";
    if (value.length === 0 || value.length > maxIdentLen) return "identifier-length";
    if (FORBIDDEN_NAMES.has(value)) return "identifier-forbidden";
    if (!IDENTIFIER_RE.test(value)) return "identifier-grammar";
    return null;
  }

  // Pass 1: validate instruction envelopes, lines, targets, HALT ending, and DEFINE fields.
  const declaredFields = new Set<string>();
  let lastFieldEnd = 0;

  for (let i = 0; i < instructions.length; i++) {
    const raw = instructions[i];
    if (!isPlainObject(raw)) return fail(`instruction-${i}-not-object`);
    if (typeof raw.op !== "string") return fail(`instruction-${i}-op-not-string`);
    const expectedKeys = Object.prototype.hasOwnProperty.call(OPCODE_KEYS, raw.op)
      ? OPCODE_KEYS[raw.op]
      : undefined;
    if (!expectedKeys) return fail(`instruction-${i}-unknown-op`);
    if (!hasExactOrderedKeys(raw, expectedKeys)) return fail(`instruction-${i}-keys`);
    if (!isSafeIntInRange(raw.line, 1, maxLine)) return fail(`instruction-${i}-line`);

    if (raw.op === "DEFINE") {
      const nameErr = checkIdentifier(raw.name);
      if (nameErr) return fail(`instruction-${i}-name-${nameErr}`);
      if (raw.agent !== false) return fail(`instruction-${i}-agent`);
      if (!isSafeIntInRange(raw.target, 0, instructions.length - 1)) {
        return fail(`instruction-${i}-target-range`);
      }
      if (raw.target <= i + 1) return fail(`instruction-${i}-define-target`);
      if (i < lastFieldEnd) return fail(`instruction-${i}-define-overlap`);
      if (declaredFields.has(raw.name as string)) return fail(`instruction-${i}-define-duplicate`);
      if (!Array.isArray(raw.params) || raw.params.length > MAX_PARAMS) {
        return fail(`instruction-${i}-params`);
      }
      const seenParams = new Set<string>();
      for (const param of raw.params) {
        const paramErr = checkIdentifier(param);
        if (paramErr) return fail(`instruction-${i}-param-${paramErr}`);
        if (seenParams.has(param as string)) return fail(`instruction-${i}-param-duplicate`);
        seenParams.add(param as string);
      }
      declaredFields.add(raw.name as string);
      lastFieldEnd = raw.target;
    } else if (raw.op === "SET") {
      const nameErr = checkIdentifier(raw.name);
      if (nameErr) return fail(`instruction-${i}-name-${nameErr}`);
    } else if (raw.op === "JFALSE" || raw.op === "ITER" || raw.op === "NEXT") {
      if (!isSafeIntInRange(raw.target, 0, instructions.length - 1)) {
        return fail(`instruction-${i}-target-range`);
      }
    }
  }

  const lastInstruction = instructions[instructions.length - 1] as Record<string, unknown>;
  if (lastInstruction.op !== "HALT") {
    return fail("missing-final-halt");
  }

  // Pass 2: validate all expressions (including dead branches and uncalled fields)
  // with global node budget and depth limit.
  let visitedNodes = 0;

  function checkExpression(value: unknown, depth: number): string | null {
    if (depth > MAX_EXPR_DEPTH) return "expr-depth-exceeded";
    visitedNodes += 1;
    if (visitedNodes > MAX_EXPR_NODES) return "expr-node-budget-exceeded";
    if (!isPlainObject(value)) return "expr-not-object";
    if (typeof value.kind !== "string") return "expr-kind-not-string";

    const expectedKeys = Object.prototype.hasOwnProperty.call(EXPR_KEYS, value.kind)
      ? EXPR_KEYS[value.kind]
      : undefined;
    if (!expectedKeys) return "expr-unknown-kind";
    if (!hasExactOrderedKeys(value, expectedKeys)) return "expr-keys";

    switch (value.kind) {
      case "literal": {
        const v = value.value;
        if (v === null || typeof v === "boolean") return null;
        if (typeof v === "string") {
          if (extended && v.length > EXTENDED_STRING_MAX) return "literal-string-length";
          return null;
        }
        if (typeof v === "number") {
          if (!Number.isFinite(v)) return "literal-non-finite";
          if (Number.isInteger(v) && !Number.isSafeInteger(v)) return "literal-unsafe-int";
          return null;
        }
        return "literal-invalid-type";
      }
      case "name":
        return checkIdentifier(value.name);
      case "member": {
        const baseErr = checkExpression(value.base, depth + 1);
        if (baseErr) return baseErr;
        return checkIdentifier(value.name);
      }
      case "record": {
        if (!Array.isArray(value.entries)) return "record-entries-not-array";
        for (const entry of value.entries) {
          if (!Array.isArray(entry) || entry.length !== 2) return "record-entry-tuple";
          const keyErr = checkIdentifier(entry[0]);
          if (keyErr) return keyErr;
          const valErr = checkExpression(entry[1], depth + 1);
          if (valErr) return valErr;
        }
        return null;
      }
      case "binary": {
        if (typeof value.op !== "string" || !BINARY_OPS.has(value.op)) return "binary-op";
        const leftErr = checkExpression(value.left, depth + 1);
        if (leftErr) return leftErr;
        return checkExpression(value.right, depth + 1);
      }
      case "unary": {
        if (typeof value.op !== "string" || !UNARY_OPS.has(value.op)) return "unary-op";
        return checkExpression(value.value, depth + 1);
      }
      case "call": {
        const targetErr = checkExpression(value.target, depth + 1);
        if (targetErr) return targetErr;
        if (!isStaticCallTarget(value.target as Record<string, unknown>)) {
          return "call-target-not-allowed";
        }
        if (!Array.isArray(value.args)) return "call-args-not-array";
        for (const arg of value.args) {
          const argErr = checkExpression(arg, depth + 1);
          if (argErr) return argErr;
        }
        return null;
      }
      default:
        return "expr-unknown-kind";
    }
  }

  function isStaticCallTarget(target: Record<string, unknown>): boolean {
    if (target.kind === "name" && typeof target.name === "string") {
      return BUILTIN_CALL_NAMES.has(target.name) || declaredFields.has(target.name);
    }
    if (
      target.kind === "member" &&
      isPlainObject(target.base) &&
      target.base.kind === "name" &&
      target.base.name === "physics" &&
      typeof target.name === "string"
    ) {
      return PHYSICS_CALL_MEMBERS.has(target.name);
    }
    return false;
  }

  for (let i = 0; i < instructions.length; i++) {
    const raw = instructions[i] as Record<string, unknown>;
    if (
      raw.op === "SET" ||
      raw.op === "EVAL" ||
      raw.op === "OUTPUT" ||
      raw.op === "RETURN" ||
      raw.op === "JFALSE" ||
      raw.op === "ITER"
    ) {
      const exprErr = checkExpression(raw.value, 0);
      if (exprErr) return fail(`instruction-${i}-expr-${exprErr}`);
    }
  }

  return { ok: true };
}
