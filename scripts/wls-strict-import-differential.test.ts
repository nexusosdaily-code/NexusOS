import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  STRICT_CORE_IMPORT,
  validateStrictPortableCoreBuild,
} from "../shared/wls-strict-core-import";
import {
  STRICT_CORE_IMPORT_V2,
  validateStrictPortableCoreBuildV2,
} from "../shared/wls-strict-core-import-v2";
import {
  lit,
  ref,
  expressionShapes,
  instructionShapes,
  halt,
  evalOne,
  codeWith,
  exprCode,
  definitionCode,
  malformedExpressions,
  validNames,
  invalidNames,
  forbiddenNames,
} from "./fixtures/wls-strict-import-contract";
import { checkStrictCoreImportIndependently } from "./fixtures/wls-strict-import-independent-checker";
import { minimalDisagreementFixtures } from "./fixtures/wls-strict-import-disagreements";

type CoreProfile = "WLS-CORE/1" | "WLS-CORE-LAUNCH/2";

type MutationCategory =
  | "seed"
  | "string-coercion"
  | "unicode-ending"
  | "canonical-wire"
  | "nested-fields"
  | "boundary"
  | "multi-define"
  | "seeded-prng";

interface MutationCase {
  id: string;
  category: MutationCategory;
  wire: string;
}

interface MultiDefineFixture {
  id: string;
  instructions: unknown[];
  expectedOk: boolean;
  expectedReason?: string;
}

const multiDefineBoundaryFixtures: readonly MultiDefineFixture[] = [
  // Positive: adjacent non-overlapping bodies starting at exact prevTarget
  {
    id: "multi-define-adjacent-exact-prev-target",
    instructions: [
      { op: "DEFINE", name: "f", params: ["x"], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: ref("x"), line: 2 },
      { op: "DEFINE", name: "g", params: ["y"], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: ref("y"), line: 4 },
      halt,
    ],
    expectedOk: true,
  },
  // Positive: multi-instruction first body followed by adjacent DEFINE at prevTarget, reusing param name
  {
    id: "multi-define-adjacent-multistmt-body",
    instructions: [
      { op: "DEFINE", name: "f", params: ["x"], line: 1, agent: false, target: 3 },
      { op: "SET", name: "tmp", value: ref("x"), line: 2 },
      { op: "RETURN", value: ref("tmp"), line: 3 },
      { op: "DEFINE", name: "g", params: ["x"], line: 4, agent: false, target: 5 },
      { op: "RETURN", value: ref("x"), line: 5 },
      halt,
    ],
    expectedOk: true,
  },
  // Positive: non-adjacent DEFINE starting at prevTarget + 1 with top-level instruction in between
  {
    id: "multi-define-gapped-after-prev-target",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: lit(1), line: 2 },
      { op: "EVAL", value: { kind: "call", target: ref("f"), args: [] }, line: 3 },
      { op: "DEFINE", name: "g", params: [], line: 4, agent: false, target: 5 },
      { op: "RETURN", value: lit(2), line: 5 },
      halt,
    ],
    expectedOk: true,
  },
  // Positive: mutual forward/backward calls between two adjacent fields
  {
    id: "multi-define-mutual-forward-calls",
    instructions: [
      { op: "DEFINE", name: "f", params: ["x"], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: { kind: "call", target: ref("g"), args: [ref("x")] }, line: 2 },
      { op: "DEFINE", name: "g", params: ["y"], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: { kind: "call", target: ref("f"), args: [ref("y")] }, line: 4 },
      halt,
    ],
    expectedOk: true,
  },
  // Positive: top-level forward call + 3-way cyclic forward calls across fields
  {
    id: "multi-define-three-way-forward-cycle",
    instructions: [
      { op: "EVAL", value: { kind: "call", target: ref("c"), args: [lit(1)] }, line: 1 },
      { op: "DEFINE", name: "a", params: ["x"], line: 2, agent: false, target: 3 },
      { op: "RETURN", value: { kind: "call", target: ref("b"), args: [ref("x")] }, line: 3 },
      { op: "DEFINE", name: "b", params: ["x"], line: 4, agent: false, target: 5 },
      { op: "RETURN", value: { kind: "call", target: ref("c"), args: [ref("x")] }, line: 5 },
      { op: "DEFINE", name: "c", params: ["x"], line: 6, agent: false, target: 7 },
      { op: "RETURN", value: { kind: "call", target: ref("a"), args: [ref("x")] }, line: 7 },
      halt,
    ],
    expectedOk: true,
  },
  // Positive: forward call to later field inside an unreachable branch of an earlier field
  {
    id: "multi-define-forward-call-in-dead-branch",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 4 },
      { op: "JFALSE", value: lit(false), line: 2, target: 3 },
      { op: "EVAL", value: { kind: "call", target: ref("g"), args: [] }, line: 3 },
      { op: "RETURN", value: lit(null), line: 4 },
      { op: "DEFINE", name: "g", params: [], line: 5, agent: false, target: 6 },
      { op: "RETURN", value: lit(1), line: 6 },
      halt,
    ],
    expectedOk: true,
  },
  // Positive: self-recursion + mutual forward calls with Unicode field names
  {
    id: "multi-define-unicode-mutual-and-self-calls",
    instructions: [
      { op: "DEFINE", name: "α1", params: ["x"], line: 1, agent: false, target: 3 },
      { op: "EVAL", value: { kind: "call", target: ref("α1"), args: [ref("x")] }, line: 2 },
      { op: "RETURN", value: { kind: "call", target: ref("β2"), args: [ref("x")] }, line: 3 },
      { op: "DEFINE", name: "β2", params: ["y"], line: 4, agent: false, target: 5 },
      { op: "RETURN", value: { kind: "call", target: ref("α1"), args: [ref("y")] }, line: 5 },
      halt,
    ],
    expectedOk: true,
  },
  // Negative: off-by-one overlap (starts at prevTarget - 1 when prevTarget = 2)
  {
    id: "multi-define-overlap-prev-target-minus-one-single",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      { op: "DEFINE", name: "g", params: [], line: 2, agent: false, target: 3 },
      { op: "RETURN", value: lit(2), line: 3 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-1-define-overlap",
  },
  // Negative: off-by-one overlap (starts at prevTarget - 1 when prevTarget = 3)
  {
    id: "multi-define-overlap-prev-target-minus-one-multistmt",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 3 },
      evalOne,
      { op: "DEFINE", name: "g", params: [], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: lit(2), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-2-define-overlap",
  },
  // Negative: strictly nested DEFINE inside outer DEFINE body
  {
    id: "multi-define-overlap-strictly-nested",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 4 },
      { op: "DEFINE", name: "g", params: [], line: 2, agent: false, target: 3 },
      { op: "RETURN", value: lit(1), line: 3 },
      { op: "RETURN", value: lit(2), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-1-define-overlap",
  },
  // Negative: duplicate field name on adjacent non-overlapping DEFINEs
  {
    id: "multi-define-duplicate-adjacent",
    instructions: [
      { op: "DEFINE", name: "f", params: ["x"], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: ref("x"), line: 2 },
      { op: "DEFINE", name: "f", params: ["y"], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: ref("y"), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-2-define-duplicate",
  },
  // Negative: duplicate field name on non-adjacent 3rd DEFINE
  {
    id: "multi-define-duplicate-non-adjacent-third",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: lit(1), line: 2 },
      { op: "DEFINE", name: "g", params: [], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: lit(2), line: 4 },
      { op: "DEFINE", name: "f", params: [], line: 5, agent: false, target: 6 },
      { op: "RETURN", value: lit(3), line: 6 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-4-define-duplicate",
  },
  // Negative: duplicate Unicode field name
  {
    id: "multi-define-duplicate-unicode",
    instructions: [
      { op: "DEFINE", name: "α2", params: [], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: lit(1), line: 2 },
      { op: "DEFINE", name: "α2", params: [], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: lit(2), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-2-define-duplicate",
  },
  // Negative: second DEFINE has empty body (target === i + 1)
  {
    id: "multi-define-second-target-empty-body",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: lit(1), line: 2 },
      { op: "DEFINE", name: "g", params: [], line: 3, agent: false, target: 3 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-2-define-target",
  },
  // Negative: second DEFINE target out of bounds (target === instructions.length)
  {
    id: "multi-define-second-target-out-of-range",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: lit(1), line: 2 },
      { op: "DEFINE", name: "g", params: [], line: 3, agent: false, target: 5 },
      { op: "RETURN", value: lit(2), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-2-target-range",
  },
  // Negative: forward call to undeclared field from inside a valid multi-DEFINE program
  {
    id: "multi-define-forward-call-undeclared",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      { op: "RETURN", value: { kind: "call", target: ref("h"), args: [] }, line: 2 },
      { op: "DEFINE", name: "g", params: [], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: lit(1), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-1-expr-call-target-not-allowed",
  },
  // Negative: forward call to undeclared field inside a dead branch of an earlier field
  {
    id: "multi-define-forward-call-undeclared-dead-branch",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 4 },
      { op: "JFALSE", value: lit(false), line: 2, target: 3 },
      { op: "EVAL", value: { kind: "call", target: ref("h"), args: [] }, line: 3 },
      { op: "RETURN", value: lit(null), line: 4 },
      { op: "DEFINE", name: "g", params: [], line: 5, agent: false, target: 6 },
      { op: "RETURN", value: lit(1), line: 6 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-2-expr-call-target-not-allowed",
  },
  // Negative: member call using a declared field as base (not an allowed static target)
  {
    id: "multi-define-member-call-on-declared-field",
    instructions: [
      { op: "DEFINE", name: "f", params: [], line: 1, agent: false, target: 2 },
      {
        op: "RETURN",
        value: { kind: "call", target: { kind: "member", base: ref("g"), name: "x" }, args: [] },
        line: 2,
      },
      { op: "DEFINE", name: "g", params: [], line: 3, agent: false, target: 4 },
      { op: "RETURN", value: lit(1), line: 4 },
      halt,
    ],
    expectedOk: false,
    expectedReason: "instruction-1-expr-call-target-not-allowed",
  },
];

const PROFILES: readonly CoreProfile[] = ["WLS-CORE/1", "WLS-CORE-LAUNCH/2"];
const MAX_TOTAL_MUTATIONS_PER_PROFILE = 1_200;
const MAX_PRNG_MUTATIONS_PER_PROFILE = 240;
const MAX_MUTATION_BYTES = 16_384;

function encode(profile: CoreProfile, instructions: unknown[]): string {
  return JSON.stringify({ profile, instructions });
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildCompoundSeeds(): { id: string; instructions: unknown[] }[] {
  const deadBranchNested = [
    { op: "JFALSE", value: lit(false), line: 1, target: 2 },
    {
      op: "SET",
      name: "α2",
      value: {
        kind: "call",
        target: ref("print"),
        args: [
          {
            kind: "record",
            entries: [
              [
                "key",
                {
                  kind: "binary",
                  op: "+",
                  left: { kind: "unary", op: "-", value: lit(1) },
                  right: { kind: "member", base: ref("object"), name: "value" },
                },
              ],
            ],
          },
        ],
      },
      line: 2,
    },
    halt,
  ];

  const forwardCallAndDefine = [
    { op: "EVAL", value: { kind: "call", target: ref("f"), args: [lit(1)] }, line: 1 },
    { op: "DEFINE", name: "f", params: ["x"], line: 2, agent: false, target: 3 },
    {
      op: "RETURN",
      value: {
        kind: "call",
        target: { kind: "member", base: ref("physics"), name: "wavelength" },
        args: [ref("x")],
      },
      line: 3,
    },
    halt,
  ];

  return [
    { id: "compound-dead-branch", instructions: deadBranchNested },
    { id: "compound-forward-define", instructions: forwardCallAndDefine },
  ];
}

function collectObjectPaths(
  root: unknown,
  basePath: (string | number)[] = [],
  out: (string | number)[][] = [],
): (string | number)[][] {
  if (out.length >= 64) return out;
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length && out.length < 64; i++) {
      collectObjectPaths(root[i], [...basePath, i], out);
    }
  } else if (root !== null && typeof root === "object") {
    out.push(basePath);
    for (const [k, v] of Object.entries(root)) {
      if (out.length >= 64) break;
      collectObjectPaths(v, [...basePath, k], out);
    }
  }
  return out;
}

function mutateAtPath(
  root: unknown,
  path: (string | number)[],
  fn: (target: Record<string, unknown>) => unknown,
): unknown {
  const cloned = deepClone(root);
  if (path.length === 0) {
    return fn(cloned as Record<string, unknown>);
  }
  let cursor: any = cloned;
  for (let i = 0; i < path.length - 1; i++) {
    cursor = cursor[path[i]];
  }
  const last = path[path.length - 1];
  cursor[last] = fn(cursor[last]);
  return cloned;
}

function generateDeterministicMutations(profile: CoreProfile): MutationCase[] {
  const cases: MutationCase[] = [];
  const seen = new Set<string>();
  const push = (id: string, category: MutationCategory, wire: string) => {
    if (cases.length >= MAX_TOTAL_MUTATIONS_PER_PROFILE) return;
    if (Buffer.byteLength(wire, "utf8") > MAX_MUTATION_BYTES) return;
    if (seen.has(wire)) return;
    seen.add(wire);
    cases.push({ id, category, wire });
  };

  const compoundSeeds = buildCompoundSeeds();

  // 1. Baseline seeds from scripts/fixtures/wls-strict-import-contract.ts
  for (const expr of expressionShapes) {
    push(`seed-expr-${expr.kind}`, "seed", encode(profile, exprCode(expr)));
  }
  for (const instr of instructionShapes) {
    push(`seed-instr-${instr.op}`, "seed", encode(profile, codeWith(instr)));
  }
  push("seed-define-empty", "seed", encode(profile, definitionCode([])));
  push("seed-define-unicode", "seed", encode(profile, definitionCode(["x", "α2"], "中文")));
  for (const seed of compoundSeeds) {
    push(`seed-${seed.id}`, "seed", encode(profile, seed.instructions));
  }
  for (const malformed of malformedExpressions) {
    push(
      `seed-malformed-${malformed.id}`,
      "seed",
      encode(profile, exprCode({ kind: "binary", op: "&&", left: lit(false), right: malformed.expr })),
    );
  }

  // 2. String coercion mutations
  for (const instr of instructionShapes) {
    push(
      `coerce-instr-op-array-${instr.op}`,
      "string-coercion",
      encode(profile, codeWith({ ...instr, op: [instr.op] })),
    );
    push(
      `coerce-instr-op-nested-array-${instr.op}`,
      "string-coercion",
      encode(profile, codeWith({ ...instr, op: [[instr.op]] })),
    );
    push(
      `coerce-instr-op-number-${instr.op}`,
      "string-coercion",
      encode(profile, codeWith({ ...instr, op: 1 })),
    );
  }
  for (const fixture of minimalDisagreementFixtures) {
    push(`recorded-${fixture.id}`, "string-coercion", encode(profile, fixture.instructions));
  }
  for (const op of ["+", "-", "&&", "==", "/"]) {
    push(
      `coerce-binary-op-array-${op}`,
      "string-coercion",
      encode(profile, exprCode({ kind: "binary", op: [op], left: lit(1), right: lit(2) })),
    );
    push(
      `coerce-binary-op-nested-array-${op}`,
      "string-coercion",
      encode(profile, exprCode({ kind: "binary", op: [[op]], left: lit(1), right: lit(2) })),
    );
  }
  for (const op of ["-", "+", "!"]) {
    push(
      `coerce-unary-op-array-${op}`,
      "string-coercion",
      encode(profile, exprCode({ kind: "unary", op: [op], value: lit(1) })),
    );
    push(
      `coerce-unary-op-nested-array-${op}`,
      "string-coercion",
      encode(profile, exprCode({ kind: "unary", op: [[op]], value: lit(1) })),
    );
  }
  for (const expr of expressionShapes) {
    push(
      `coerce-expr-kind-array-${expr.kind}`,
      "string-coercion",
      encode(profile, exprCode({ ...expr, kind: [expr.kind] })),
    );
  }
  push("coerce-name-array", "string-coercion", encode(profile, exprCode({ kind: "name", name: ["x"] })));
  push(
    "coerce-member-name-array",
    "string-coercion",
    encode(profile, exprCode({ kind: "member", base: ref("x"), name: ["y"] })),
  );
  push(
    "coerce-record-key-array",
    "string-coercion",
    encode(profile, exprCode({ kind: "record", entries: [[["k"], lit(1)]] })),
  );
  push(
    "coerce-set-name-array",
    "string-coercion",
    encode(profile, codeWith({ op: "SET", name: ["x"], value: lit(1), line: 1 })),
  );
  push(
    "coerce-line-string",
    "string-coercion",
    encode(profile, [{ op: "EVAL", value: lit(1), line: "1" }, halt]),
  );
  push(
    "coerce-line-array",
    "string-coercion",
    encode(profile, [{ op: "EVAL", value: lit(1), line: [1] }, halt]),
  );
  push(
    "coerce-target-string",
    "string-coercion",
    encode(profile, [{ op: "NEXT", target: "0", line: 1 }, halt]),
  );
  push(
    "coerce-target-array",
    "string-coercion",
    encode(profile, [{ op: "NEXT", target: [0], line: 1 }, halt]),
  );
  push(
    "coerce-profile-array",
    "string-coercion",
    JSON.stringify({ profile: [profile], instructions: exprCode(lit(1)) }),
  );
  push(
    "coerce-final-halt-array",
    "string-coercion",
    encode(profile, [evalOne, { op: ["HALT"], line: 1 }]),
  );

  // 3. Unicode ending & identifier grammar mutations
  const unicodeEndings = ["\n", "\r", "\r\n", "\u2028", "\u2029", "\u0085", "\u0000", "\u0301", "\u200d", "😀"];
  for (const suffix of unicodeEndings) {
    const label = JSON.stringify(suffix);
    const name = `x${suffix}`;
    push(`unicode-name-${label}`, "unicode-ending", encode(profile, exprCode(ref(name))));
    push(
      `unicode-member-${label}`,
      "unicode-ending",
      encode(profile, exprCode({ kind: "member", base: ref("obj"), name })),
    );
    push(
      `unicode-record-key-${label}`,
      "unicode-ending",
      encode(profile, exprCode({ kind: "record", entries: [[name, lit(1)]] })),
    );
    push(
      `unicode-set-name-${label}`,
      "unicode-ending",
      encode(profile, codeWith({ op: "SET", name, value: lit(1), line: 1 })),
    );
    push(`unicode-define-name-${label}`, "unicode-ending", encode(profile, definitionCode([], name)));
    push(`unicode-define-param-${label}`, "unicode-ending", encode(profile, definitionCode([name], "f")));
    push(
      `unicode-opcode-${label}`,
      "unicode-ending",
      encode(profile, [{ op: `EVAL${suffix}`, value: lit(1), line: 1 }, halt]),
    );
  }
  for (const name of [...validNames, ...invalidNames, ...forbiddenNames]) {
    push(`name-fixture-ref-${JSON.stringify(name)}`, "unicode-ending", encode(profile, exprCode(ref(name))));
    push(
      `name-fixture-record-${JSON.stringify(name)}`,
      "unicode-ending",
      encode(profile, exprCode({ kind: "record", entries: [[name, lit(1)]] })),
    );
  }
  // NFD combining mark vs NFC precomposed character: literal string admits both, identifier admits NFC only
  push("unicode-nfc-ident", "unicode-ending", encode(profile, exprCode(ref("\u00e9"))));
  push("unicode-nfd-ident", "unicode-ending", encode(profile, exprCode(ref("e\u0301"))));
  push("unicode-nfd-literal", "unicode-ending", encode(profile, exprCode(lit("e\u0301"))));

  // 4. Canonical wire encoding mutations
  const zeroWire = encode(profile, exprCode(lit(0)));
  const oneWire = encode(profile, exprCode(lit(1)));
  const alphaWire = encode(profile, exprCode(ref("α2")));
  const divWire = encode(profile, exprCode({ kind: "binary", op: "/", left: lit(1), right: lit(2) }));
  const canonicalMutations: [string, string][] = [
    ["leading-space", " " + oneWire],
    ["leading-bom", "\ufeff" + oneWire],
    ["trailing-space", oneWire + " "],
    ["trailing-lf", oneWire + "\n"],
    ["trailing-crlf", oneWire + "\r\n"],
    ["pretty-printed", JSON.stringify(JSON.parse(oneWire), null, 2)],
    ["colon-space", oneWire.replace(":", ": ")],
    ["comma-space", oneWire.replace(",", ", ")],
    ["exp-numeric-1e0", oneWire.replace('"value":1', '"value":1e0')],
    ["float-numeric-1.0", oneWire.replace('"value":1', '"value":1.0')],
    ["neg-zero", zeroWire.replace('"value":0', '"value":-0')],
    ["exp-zero", zeroWire.replace('"value":0', '"value":0e0')],
    ["line-exp-1e0", oneWire.replace('"line":1', '"line":1e0')],
    ["unicode-escape-ascii", oneWire.replace('"EVAL"', '"\\u0045VAL"')],
    ["unicode-escape-alpha", alphaWire.replace("α2", "\\u03b12")],
    ["escaped-slash", divWire.replace('"/"', '"\\/"')],
    ["dup-key-envelope", oneWire.replace(`"profile":"${profile}"`, `"profile":"${profile}","profile":"${profile}"`)],
    ["dup-key-instruction", oneWire.replace('"line":1', '"line":1,"line":1')],
    ["dup-key-expr", oneWire.replace('"value":1', '"value":1,"value":1')],
    ["reordered-envelope", JSON.stringify({ instructions: exprCode(lit(1)), profile })],
    ["extra-envelope-key", JSON.stringify({ profile, instructions: exprCode(lit(1)), extra: true })],
    ["truncated-json", oneWire.slice(0, -1)],
    ["trailing-object", oneWire + "{}"],
    ["null-root", "null"],
    ["array-root", "[]"],
  ];
  for (const [id, wire] of canonicalMutations) {
    push(`wire-${id}`, "canonical-wire", wire);
  }

  // 5. Nested missing / extra / reordered field mutations on compound seeds
  for (const seed of compoundSeeds) {
    const paths = collectObjectPaths(seed.instructions);
    for (let p = 0; p < paths.length; p++) {
      const path = paths[p];
      const pathTag = path.join(".");
      let cursor: any = seed.instructions;
      for (const seg of path) cursor = cursor[seg];
      const entries = Object.entries(cursor as Record<string, unknown>);
      if (entries.length === 0) continue;

      for (const [key] of entries) {
        const mutated = mutateAtPath(seed.instructions, path, obj =>
          Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key)),
        );
        push(`nested-${seed.id}-${pathTag}-missing-${key}`, "nested-fields", encode(profile, mutated as unknown[]));
      }

      const extraUnknown = mutateAtPath(seed.instructions, path, obj => ({ ...obj, extra: 1 }));
      push(`nested-${seed.id}-${pathTag}-extra-unknown`, "nested-fields", encode(profile, extraUnknown as unknown[]));

      const extraCross = mutateAtPath(seed.instructions, path, obj => ({
        ...obj,
        ...(Object.prototype.hasOwnProperty.call(obj, "params") ? { extraField: [] } : { params: [] }),
      }));
      push(`nested-${seed.id}-${pathTag}-extra-cross`, "nested-fields", encode(profile, extraCross as unknown[]));

      for (let i = 1; i < entries.length; i++) {
        const mutated = mutateAtPath(seed.instructions, path, obj => {
          const list = Object.entries(obj);
          [list[i - 1], list[i]] = [list[i], list[i - 1]];
          return Object.fromEntries(list);
        });
        push(`nested-${seed.id}-${pathTag}-swap-${i - 1}-${i}`, "nested-fields", encode(profile, mutated as unknown[]));
      }

      if (entries.length > 2) {
        const mutated = mutateAtPath(seed.instructions, path, obj =>
          Object.fromEntries(Object.entries(obj).reverse()),
        );
        push(`nested-${seed.id}-${pathTag}-reverse`, "nested-fields", encode(profile, mutated as unknown[]));
      }
    }
  }
  // Nested record tuple arity & shape mutations inside dead branch
  for (const [label, entries] of [
    ["empty-tuple", [[]]],
    ["short-tuple", [["k"]]],
    ["long-tuple", [["k", lit(1), lit(2)]]],
    ["object-entry", [{ key: "k", value: lit(1) }]],
  ] as [string, unknown[]][]) {
    push(
      `nested-record-${label}`,
      "nested-fields",
      encode(profile, [
        { op: "JFALSE", value: lit(false), line: 1, target: 2 },
        { op: "EVAL", value: { kind: "record", entries }, line: 2 },
        halt,
      ]),
    );
  }

  // 6. Bounded boundary mutations (line caps, extended UTF-16 caps, params cap, safe ints)
  push("boundary-line-65536", "boundary", encode(profile, [{ ...evalOne, line: 65536 }, halt]));
  push("boundary-line-65537", "boundary", encode(profile, [{ ...evalOne, line: 65537 }, halt]));
  push("boundary-line-131072", "boundary", encode(profile, [{ ...evalOne, line: 131072 }, halt]));
  push("boundary-line-131073", "boundary", encode(profile, [{ ...evalOne, line: 131073 }, halt]));
  push("boundary-ident-128", "boundary", encode(profile, exprCode(ref("a".repeat(128)))));
  push("boundary-ident-129", "boundary", encode(profile, exprCode(ref("a".repeat(129)))));
  push("boundary-ident-astral-128", "boundary", encode(profile, exprCode(ref("𐐀".repeat(64)))));
  push("boundary-ident-astral-130", "boundary", encode(profile, exprCode(ref("𐐀".repeat(65)))));
  push("boundary-str-4096", "boundary", encode(profile, exprCode(lit("a".repeat(4096)))));
  push("boundary-str-4097", "boundary", encode(profile, exprCode(lit("a".repeat(4097)))));
  push("boundary-str-astral-4096", "boundary", encode(profile, exprCode(lit("😀".repeat(2048)))));
  push("boundary-str-astral-4097", "boundary", encode(profile, exprCode(lit("😀".repeat(2048) + "x"))));
  push("boundary-safe-int-max", "boundary", encode(profile, exprCode(lit(9007199254740991))));
  push("boundary-unsafe-int-max", "boundary", encode(profile, exprCode(lit(9007199254740992))));
  push("boundary-safe-int-min", "boundary", encode(profile, exprCode(lit(-9007199254740991))));
  push("boundary-unsafe-int-min", "boundary", encode(profile, exprCode(lit(-9007199254740992))));
  push("boundary-params-64", "boundary", encode(profile, definitionCode(Array.from({ length: 64 }, (_, i) => `p${i}`))));
  push("boundary-params-65", "boundary", encode(profile, definitionCode(Array.from({ length: 65 }, (_, i) => `p${i}`))));

  // 7. Targeted multi-DEFINE overlap, duplicate, and forward-call boundary fixtures
  for (const fixture of multiDefineBoundaryFixtures) {
    push(fixture.id, "multi-define", encode(profile, fixture.instructions));
  }

  // 8. Deterministic bounded PRNG mutations
  const rand = createPrng(profile === "WLS-CORE/1" ? 0x1819c0de : 0x18192026);
  const seedPool: unknown[][] = [
    ...expressionShapes.map(exprCode),
    ...instructionShapes.map(codeWith),
    ...compoundSeeds.map(s => s.instructions),
    definitionCode(["x"]),
  ];

  for (let i = 0; i < MAX_PRNG_MUTATIONS_PER_PROFILE; i++) {
    const base = deepClone(seedPool[Math.floor(rand() * seedPool.length)]);
    const paths = collectObjectPaths(base);
    const path = paths[Math.floor(rand() * paths.length)];
    const action = Math.floor(rand() * 8);

    let mutatedInstructions: unknown = base;
    let rawWire: string | null = null;

    switch (action) {
      case 0:
        mutatedInstructions = mutateAtPath(base, path, obj => {
          const keys = Object.keys(obj);
          const drop = keys[Math.floor(rand() * keys.length)];
          return Object.fromEntries(Object.entries(obj).filter(([k]) => k !== drop));
        });
        break;
      case 1: {
        const extras = ["extra", "params", "target", "agent", "left", "value"];
        const key = extras[Math.floor(rand() * extras.length)];
        mutatedInstructions = mutateAtPath(base, path, obj => ({ ...obj, [key]: null }));
        break;
      }
      case 2:
        mutatedInstructions = mutateAtPath(base, path, obj => {
          const list = Object.entries(obj);
          if (list.length < 2) return obj;
          const a = Math.floor(rand() * list.length);
          const b = (a + 1) % list.length;
          [list[a], list[b]] = [list[b], list[a]];
          return Object.fromEntries(list);
        });
        break;
      case 3:
        mutatedInstructions = mutateAtPath(base, path, obj => {
          const strKeys = Object.entries(obj).filter(([, v]) => typeof v === "string");
          if (strKeys.length === 0) return obj;
          const [k, v] = strKeys[Math.floor(rand() * strKeys.length)];
          return { ...obj, [k]: [v] };
        });
        break;
      case 4: {
        const suffix = unicodeEndings[Math.floor(rand() * unicodeEndings.length)];
        mutatedInstructions = mutateAtPath(base, path, obj => {
          const strKeys = Object.entries(obj).filter(([, v]) => typeof v === "string");
          if (strKeys.length === 0) return obj;
          const [k, v] = strKeys[Math.floor(rand() * strKeys.length)];
          return { ...obj, [k]: `${v as string}${suffix}` };
        });
        break;
      }
      case 5: {
        const tweaks = [-1, 0, 1.5, 65537, 131073, 9007199254740992, -9007199254740992];
        const nextNum = tweaks[Math.floor(rand() * tweaks.length)];
        mutatedInstructions = mutateAtPath(base, path, obj => {
          const numKeys = Object.entries(obj).filter(([, v]) => typeof v === "number");
          if (numKeys.length === 0) return obj;
          const [k] = numKeys[Math.floor(rand() * numKeys.length)];
          return { ...obj, [k]: nextNum };
        });
        break;
      }
      case 6: {
        const w = encode(profile, base);
        const wireTweaks = [
          () => " " + w,
          () => w + "\n",
          () => w.replace(":1", ":1e0"),
          () => w.replace('"op"', '"\\u006fp"'),
        ];
        rawWire = wireTweaks[Math.floor(rand() * wireTweaks.length)]();
        break;
      }
      case 7: {
        const weirds = [null, [], {}, true, 0];
        const weird = weirds[Math.floor(rand() * weirds.length)];
        mutatedInstructions = mutateAtPath(base, path, obj => {
          const keys = Object.keys(obj);
          const k = keys[Math.floor(rand() * keys.length)];
          return { ...obj, [k]: weird };
        });
        break;
      }
    }

    push(`prng-${i}-a${action}`, "seeded-prng", rawWire ?? encode(profile, mutatedInstructions as unknown[]));
  }

  return cases;
}

function runV1(wire: string, profile: CoreProfile): boolean {
  try {
    validateStrictPortableCoreBuild(wire, profile, STRICT_CORE_IMPORT);
    return true;
  } catch {
    return false;
  }
}

function runV2(wire: string, profile: CoreProfile): boolean {
  try {
    validateStrictPortableCoreBuildV2(wire, profile, STRICT_CORE_IMPORT_V2);
    return true;
  } catch {
    return false;
  }
}

const KNOWN_V1_COERCION_REASONS = new Set([
  "op-not-string",
  "expr-binary-op",
  "expr-unary-op",
]);

function isKnownV1CoercionDisagreement(reason: string): boolean {
  for (const suffix of KNOWN_V1_COERCION_REASONS) {
    if (reason.endsWith(suffix)) return true;
  }
  return false;
}

describe("independent strict-import schema checker differential suite", () => {
  it("keeps the independent checker and disagreement fixtures free of production imports", () => {
    const checkerSrc = readFileSync(
      new URL("./fixtures/wls-strict-import-independent-checker.ts", import.meta.url),
      "utf8",
    );
    expect(checkerSrc).not.toMatch(/^\s*import\b/m);

    const disagreementsSrc = readFileSync(
      new URL("./fixtures/wls-strict-import-disagreements.ts", import.meta.url),
      "utf8",
    );
    expect(disagreementsSrc).not.toMatch(/from\s+["']\.\.\/\.\.\/(shared|server|client)/);
  });

  it("rejects unsupported contracts and profiles before parsing", () => {
    for (const contract of [undefined, "", "WLS-CORE-STRICT-IMPORT/1", "WLS-CORE-STRICT-IMPORT/3"]) {
      expect(checkStrictCoreImportIndependently("not JSON", "WLS-CORE/1", contract)).toEqual({
        ok: false,
        reason: "unsupported-contract",
      });
    }
    for (const profile of ["WLS-PY/1", "WLS-CORE-TEXT/1", "unknown", ""]) {
      expect(checkStrictCoreImportIndependently("not JSON", profile, STRICT_CORE_IMPORT_V2)).toEqual({
        ok: false,
        reason: "unsupported-profile",
      });
    }
  });

  describe.each(PROFILES)("%s differential comparison", profile => {
    const mutations = generateDeterministicMutations(profile);

    it("exercises all required mutation categories within bounded budgets", () => {
      expect(mutations.length).toBeGreaterThan(200);
      expect(mutations.length).toBeLessThanOrEqual(MAX_TOTAL_MUTATIONS_PER_PROFILE);
      const categories = new Set(mutations.map(m => m.category));
      expect(categories).toEqual(
        new Set([
          "seed",
          "string-coercion",
          "unicode-ending",
          "canonical-wire",
          "nested-fields",
          "boundary",
          "multi-define",
          "seeded-prng",
        ]),
      );
      for (const m of mutations) {
        expect(Buffer.byteLength(m.wire, "utf8")).toBeLessThanOrEqual(MAX_MUTATION_BYTES);
      }
    });

    it.each(multiDefineBoundaryFixtures)(
      "agrees across independent checker, /1, and /2 on multi-DEFINE fixture: $id",
      fixture => {
        const wire = encode(profile, fixture.instructions);
        const ind = checkStrictCoreImportIndependently(wire, profile, STRICT_CORE_IMPORT_V2);
        expect(ind.ok).toBe(fixture.expectedOk);
        if (!fixture.expectedOk && fixture.expectedReason) {
          expect(ind).toEqual({ ok: false, reason: fixture.expectedReason });
        }
        expect(runV1(wire, profile)).toBe(fixture.expectedOk);
        expect(runV2(wire, profile)).toBe(fixture.expectedOk);
      },
    );

    it.each(minimalDisagreementFixtures)(
      "reproduces recorded minimal disagreement fixture: $id",
      fixture => {
        const wire = encode(profile, fixture.instructions);
        const ind = checkStrictCoreImportIndependently(wire, profile, STRICT_CORE_IMPORT_V2);
        expect(ind.ok).toBe(fixture.expected.independent);
        expect(runV1(wire, profile)).toBe(fixture.expected.v1);
        expect(runV2(wire, profile)).toBe(fixture.expected.v2);
      },
    );

    it("has zero disagreements between the independent checker and shared/wls-strict-core-import-v2.ts", () => {
      const v2Disagreements: {
        id: string;
        category: MutationCategory;
        independent: boolean;
        reason?: string;
        v2: boolean;
        wire: string;
      }[] = [];

      for (const m of mutations) {
        const ind = checkStrictCoreImportIndependently(m.wire, profile, STRICT_CORE_IMPORT_V2);
        const v2 = runV2(m.wire, profile);
        if (ind.ok !== v2) {
          v2Disagreements.push({
            id: m.id,
            category: m.category,
            independent: ind.ok,
            reason: ind.ok ? undefined : ind.reason,
            v2,
            wire: m.wire,
          });
        }
      }
      expect(v2Disagreements).toEqual([]);
    });

    it("catches only accounted coercion disagreements against shared/wls-strict-core-import.ts (/1)", () => {
      const v1Disagreements: {
        id: string;
        category: MutationCategory;
        independent: boolean;
        reason?: string;
        v1: boolean;
        wire: string;
      }[] = [];

      for (const m of mutations) {
        const ind = checkStrictCoreImportIndependently(m.wire, profile, STRICT_CORE_IMPORT_V2);
        const v1 = runV1(m.wire, profile);
        if (ind.ok !== v1) {
          v1Disagreements.push({
            id: m.id,
            category: m.category,
            independent: ind.ok,
            reason: ind.ok ? undefined : ind.reason,
            v1,
            wire: m.wire,
          });
        }
      }

      // Must actually catch the known /1 coercion disagreements
      expect(v1Disagreements.length).toBeGreaterThanOrEqual(minimalDisagreementFixtures.length);

      // Every disagreement must be accounted for (independent rejects for coerced op/operator, /1 admits)
      const unexplained = v1Disagreements.filter(
        d => d.independent !== false || d.v1 !== true || !d.reason || !isKnownV1CoercionDisagreement(d.reason),
      );
      expect(unexplained).toEqual([]);
    });

    it("admits runtime-failing but schema-valid programs without executing them", () => {
      const runtimeFailing = [
        encode(profile, exprCode({ kind: "binary", op: "/", left: lit(1), right: lit(0) })),
        encode(profile, exprCode(ref("unresolved_name"))),
        encode(profile, [{ op: "NEXT", target: 0, line: 1 }, halt]),
      ];
      for (const wire of runtimeFailing) {
        expect(checkStrictCoreImportIndependently(wire, profile, STRICT_CORE_IMPORT_V2)).toEqual({ ok: true });
        expect(runV1(wire, profile)).toBe(true);
        expect(runV2(wire, profile)).toBe(true);
      }
    });

    it("agrees at exact normative resource ceilings (N admitted, N+1 rejected)", () => {
      const MAX_UTF8_BYTES = 262_144;
      const MAX_INSTRUCTIONS = 2_048;
      const MAX_EXPR_DEPTH = 64;
      const MAX_EXPR_NODES = 8_192;

      const buildUtf8BytesProgram = (targetBytes: number): string => {
        // Use 2-byte UTF-8 characters ("é") in chunks <= 4,096 UTF-16 code units so both
        // profiles admit each literal and wire.length stays strictly below MAX_UTF8_BYTES.
        const bulkChunk = "é".repeat(4_050);
        const bulk = Array.from({ length: 32 }, () => ({ op: "EVAL", value: lit(bulkChunk), line: 1 }));
        const baseWire = encode(profile, [...bulk, { op: "EVAL", value: lit(""), line: 1 }, halt]);
        const padLen = targetBytes - Buffer.byteLength(baseWire, "utf8");
        expect(padLen).toBeGreaterThanOrEqual(0);
        expect(padLen).toBeLessThanOrEqual(4_096);
        const wire = encode(profile, [...bulk, { op: "EVAL", value: lit("a".repeat(padLen)), line: 1 }, halt]);
        expect(Buffer.byteLength(wire, "utf8")).toBe(targetBytes);
        expect(wire.length).toBeLessThan(MAX_UTF8_BYTES);
        return wire;
      };

      const buildInstructionCountProgram = (count: number): string => {
        const instructions: unknown[] = Array.from({ length: count - 1 }, () => evalOne);
        instructions.push(halt);
        return encode(profile, instructions);
      };

      const buildExprDepthProgram = (depth: number): string => {
        let expr: unknown = lit(1);
        for (let i = 0; i < depth; i++) {
          expr = { kind: "unary", op: "-", value: expr };
        }
        return encode(profile, exprCode(expr));
      };

      const buildExprNodeBudgetProgram = (totalNodes: number): string => {
        // Split across two EVAL instructions so the check also verifies global node accumulation.
        const firstArgs = 4_094; // call (1) + target name (1) + 4,094 literals = 4,096 nodes
        const secondArgs = totalNodes - (firstArgs + 2) - 2;
        const makeCall = (argCount: number) => ({
          op: "EVAL",
          value: {
            kind: "call",
            target: ref("print"),
            args: Array.from({ length: argCount }, () => lit(1)),
          },
          line: 1,
        });
        const wire = encode(profile, [makeCall(firstArgs), makeCall(secondArgs), halt]);
        expect(Buffer.byteLength(wire, "utf8")).toBeLessThanOrEqual(MAX_UTF8_BYTES);
        return wire;
      };

      const ceilingCases: {
        id: string;
        wire: string;
        expectedOk: boolean;
        expectedReason?: string;
      }[] = [
        {
          id: "utf8-bytes-at-ceiling",
          wire: buildUtf8BytesProgram(MAX_UTF8_BYTES),
          expectedOk: true,
        },
        {
          id: "utf8-bytes-over-ceiling",
          wire: buildUtf8BytesProgram(MAX_UTF8_BYTES + 1),
          expectedOk: false,
          expectedReason: "byte-limit-exceeded",
        },
        {
          id: "instructions-at-ceiling",
          wire: buildInstructionCountProgram(MAX_INSTRUCTIONS),
          expectedOk: true,
        },
        {
          id: "instructions-over-ceiling",
          wire: buildInstructionCountProgram(MAX_INSTRUCTIONS + 1),
          expectedOk: false,
          expectedReason: "instruction-count",
        },
        {
          id: "expr-depth-at-ceiling",
          wire: buildExprDepthProgram(MAX_EXPR_DEPTH),
          expectedOk: true,
        },
        {
          id: "expr-depth-over-ceiling",
          wire: buildExprDepthProgram(MAX_EXPR_DEPTH + 1),
          expectedOk: false,
          expectedReason: "instruction-0-expr-expr-depth-exceeded",
        },
        {
          id: "expr-nodes-at-ceiling",
          wire: buildExprNodeBudgetProgram(MAX_EXPR_NODES),
          expectedOk: true,
        },
        {
          id: "expr-nodes-over-ceiling",
          wire: buildExprNodeBudgetProgram(MAX_EXPR_NODES + 1),
          expectedOk: false,
          expectedReason: "instruction-1-expr-expr-node-budget-exceeded",
        },
      ];

      for (const c of ceilingCases) {
        const ind = checkStrictCoreImportIndependently(c.wire, profile, STRICT_CORE_IMPORT_V2);
        const v2 = runV2(c.wire, profile);
        expect(ind.ok, `${profile} ${c.id} independent`).toBe(c.expectedOk);
        expect(v2, `${profile} ${c.id} v2`).toBe(c.expectedOk);
        expect(ind.ok, `${profile} ${c.id} agreement`).toBe(v2);
        if (!c.expectedOk && c.expectedReason) {
          expect(ind, `${profile} ${c.id} reason`).toEqual({ ok: false, reason: c.expectedReason });
        }
      }
    });
  });

  it("agrees on WLS-CORE/1 identifier length ceiling at 65,536 and 65,537 UTF-16 code units", () => {
    const profile: CoreProfile = "WLS-CORE/1";
    const BASE_IDENT_MAX = 65_536;
    const MAX_UTF8_BYTES = 262_144;

    const asciiAt = "a".repeat(BASE_IDENT_MAX);
    const asciiOver = "a".repeat(BASE_IDENT_MAX + 1);
    const astralAt = "𐐀".repeat(BASE_IDENT_MAX / 2);
    const astralOver = `${astralAt}a`;

    expect(asciiAt.length).toBe(BASE_IDENT_MAX);
    expect(asciiOver.length).toBe(BASE_IDENT_MAX + 1);
    expect(astralAt.length).toBe(BASE_IDENT_MAX);
    expect(astralOver.length).toBe(BASE_IDENT_MAX + 1);

    const identifierPositions: {
      id: string;
      build: (ident: string) => unknown[];
      rejectedReason: string;
    }[] = [
      {
        id: "name-expr",
        build: ident => exprCode(ref(ident)),
        rejectedReason: "instruction-0-expr-identifier-length",
      },
      {
        id: "set-name",
        build: ident => codeWith({ op: "SET", name: ident, value: lit(1), line: 1 }),
        rejectedReason: "instruction-0-name-identifier-length",
      },
      {
        id: "define-name",
        build: ident => definitionCode([], ident),
        rejectedReason: "instruction-0-name-identifier-length",
      },
      {
        id: "define-param",
        build: ident => definitionCode([ident], "f"),
        rejectedReason: "instruction-0-param-identifier-length",
      },
      {
        id: "member-name",
        build: ident => exprCode({ kind: "member", base: ref("obj"), name: ident }),
        rejectedReason: "instruction-0-expr-identifier-length",
      },
      {
        id: "record-key",
        build: ident => exprCode({ kind: "record", entries: [[ident, lit(1)]] }),
        rejectedReason: "instruction-0-expr-identifier-length",
      },
    ];

    const variants: { label: string; ident: string; expectedOk: boolean }[] = [
      { label: "ascii-65536", ident: asciiAt, expectedOk: true },
      { label: "ascii-65537", ident: asciiOver, expectedOk: false },
      { label: "astral-65536", ident: astralAt, expectedOk: true },
      { label: "astral-65537", ident: astralOver, expectedOk: false },
    ];

    for (const pos of identifierPositions) {
      for (const variant of variants) {
        const wire = encode(profile, pos.build(variant.ident));
        expect(Buffer.byteLength(wire, "utf8"), `${pos.id} ${variant.label} within byte ceiling`).toBeLessThanOrEqual(
          MAX_UTF8_BYTES,
        );

        const ind = checkStrictCoreImportIndependently(wire, profile, STRICT_CORE_IMPORT_V2);
        const v2 = runV2(wire, profile);
        expect(ind.ok, `${pos.id} ${variant.label} independent`).toBe(variant.expectedOk);
        expect(v2, `${pos.id} ${variant.label} v2`).toBe(variant.expectedOk);
        expect(ind.ok, `${pos.id} ${variant.label} agreement`).toBe(v2);
        if (!variant.expectedOk) {
          expect(ind, `${pos.id} ${variant.label} reason`).toEqual({
            ok: false,
            reason: pos.rejectedReason,
          });
        }
      }
    }
  });
});
