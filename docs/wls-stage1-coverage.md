# Stage 1 — grammar, operation and boundary coverage

Specification supplement 0.2, 28 November 2026.

The founder accepted this supported-profile Stage 1 scope and evidence on
28 November 2026. The separate acceptance record and source-aware readiness
gate record closure; this does not start Stage 2 implementation.

Scope: the three effect-free build profiles WLS-CORE/1,
WLS-CORE-LAUNCH/2 and WLS-PY/1, including their retained portable imports and
explicit opt-in compatibility contracts. This is **not** the grammar or
acceptance of every separately named library/module/learning profile.
Stage 0 inventories those other capabilities; later migrations must give each
its own execution contract. A syntax production does not confer host authority.

The source grammar is `docs/wls-stage1-grammar.md`; retained semantics 1.2 and
its exact 93 positive/29 rejection corpus remain unchanged. Historical open-work
statements in that frozen document are dated statements, not current findings.

## How to read the matrix

`C` names refer to `coreRules`/`coreRejections`; each is run in **both** core
profiles. `P` names refer to `pythonRules`/`pythonRejections`. These names are in
`scripts/wls-stage1-rule-specimens.mjs`. Every positive supplementary rule has
an independently authored instruction sequence and cycle total in
`scripts/wls-stage1-exact-rule-specimens.mjs`; no compiler output is captured.
`R` refers to retained `scripts/wls-stage1-specimens.mjs` vectors.
`B` names refer to `scripts/wls-stage1-boundary-specimens.mjs`.

Each row specifies its scope, affirmative evidence and rejection/difference
evidence. Coverage means finite explicit requirements and representative
combinations, **not enumeration of all programs**. Existing local-VM tests may
exercise explicit injected arrays/capabilities; they do not admit those
capabilities to a build profile.

## Core grammar and value operations

| Requirement | Positive evidence | Denial or distinction |
| --- | --- | --- |
| Decimal, fractional, exponent and nm/Hz numbers | C numeric-suffixes, decimal-exponent; R binary64, safe-max | C nonfinite-literal, unsafe-literal, unsafe-result |
| Unicode names and label syntax | C unicode-name, label-primary, label-assignment | C reserved-member; strict invalid/prototype/newline names |
| String values, Unicode/escapes | C string-concatenation, utf16-escape; R unicode, no-normalisation | C literal-newline, invalid-unicode-escape, unsupported-escape |
| All four comments, quoted markers and line endings | C comment-hash, comment-slash, comment-semicolon, comment-wave, crlf | C bare-cr-not-boundary |
| Literal booleans/null, names and parentheses | C null-default, parentheses, unary-not | C missing-member, or-skips-name versus skipped-unknown-call |
| Unary +, -, ! | R unary-plus, negative-zero, logical-not | C boolean-arithmetic |
| +, -, *, /, % and associativity | C precedence, left-association; R subtraction, multiplication, division, negative-remainder | C mixed-add, zero-divisor, zero-remainder, unsafe-result |
| ==, !=, <, <=, >, >= | R boolean-not-integer, inequality, less, less-equal, greater, greater-equal | C string-order, comparison-chain |
| && and ||, evaluated and skipped operands | C and-value, or-skips-name, and-skips-name, zero-truth, null-truth, empty-string-truth | C skipped-unknown-call |
| Word and/or source forms | Portable-source compatibility suite, explicit-word-lowering check | Retained importer rejects word IR; old preparer unchanged |
| Records: colon, :=, channel, shorthand, newlines | C record-colon, record-assignment, record-shorthand, record-newlines | C duplicate-record; B value-members |
| Record identity, aliasing and truthiness | C record-identity, record-alias, empty-record-truth | Own-data access: C reserved-member, missing-member |
| Member and named-call postfix | C record-colon, named-option-record; R band-helper | C record-noncallable, builtin-arity |
| Option `=` arguments | C named-option-record | Not assignment or keyword-call semantics |
| Option `:=` arguments and record trailing separators | C named-option-assignment, record-label-trailing-comma | Not general assignment expressions; calls reject trailing commas |
| Channel default and ordinary := assignment | C null-default, ordinary-assignment, crlf | C bare-cr-not-boundary |
| field and fn, channel parameters, return annotation | C annotated-function, numeric-annotation, function-global-fallback | C duplicate-function, nested-function, duplicate-parameter, trailing-parameter-comma |
| Parameters, globals, locals, explicit/implicit return | C function-local-shadow, function-global-fallback, implicit-return | C function-arity; B call-depth |
| emit and top-level collapse | C conditional-symbol; R output, top-level-return | Core completion differs from Python HALT requirement |
| resonate when and ?λ, braces and colon blocks | C conditional-symbol, conditional-false, conditional-colon | C unclosed-block, colon-missing-close |
| propagate over | R invalid-loop includes ITER/NEXT; C noncollection-loop | No pure source collection constructor; local injected-loop test is separate |
| Ψ, physics wavelength/energy/band | R psi-reference, wavelength-helper, energy-helper, band-helper | Static pure-call admission; no measured physical-computation claim |
| Wider parser forms | Parser recognizes agent/Fock/oscillator/observe/effects | C effect-agent, effect-fock, effect-oscillate, effect-observe, effect-entangle, directed-* and channel-declaration-effect |
| Dead code does not grant capabilities | C conditional-false skips an ordinary unresolved name | C dead-field-effect, dead-branch-effect, skipped-unknown-call |

## Python entry grammar and operations

| Requirement | Positive evidence | Denial or distinction |
| --- | --- | --- |
| Integer literals, boolean numeric values, None | C/P independently differ; P leading-zero-zero, boolean-arithmetic, print-arguments | P leading-zero-nonzero, float, exponent, unsafe-result |
| ASCII binding/lookup rules | P global-fallback, local-shadow | P unicode-name, reserved-name, print-assignment, print-function, print-parameter, uninitialised-local |
| Strings, quoted #, escapes and line normalization | P strings, comment-string, escapes, crlf, bare-cr | P tab-in-string, unicode-escape, unknown-escape, unterminated-string, literal-newline, documentation-string |
| Parentheses, unary +/-, arithmetic precedence | P parentheses, precedence, left-association, parenthesized-not; R py-unary-plus | P slash, mixed-add, unparenthesized-arithmetic-not; no CPython module execution |
| Signed floor division and modulo | P negative-divisor; R py-floor, py-modulo | P zero-divisor, zero-remainder |
| Equality and all ordering alternatives | R py-boolean-integer, py-unicode-order, py-inequality, py-less-equal, py-greater, py-greater-equal | P chain; isolated CPython differential regression |
| not, and, or and operand return types | P not-precedence, boolean-operands; retained evaluated/skipped logical vectors | Undefined evaluated names reject; skipped names remain skipped |
| Positional calls including zero/many/trailing comma | P print-arguments, trailing-comma, bare-return | P keyword-argument, function-arity, unknown-function, shadowed-function |
| Assignment and expression statements | P local-shadow, implicit-return; R py-assignment | P attribute, collection |
| if/elif/else, taken and fallback paths | P elif-taken, elif-fallback; R py-if-else-* | P empty-body, unexpected-indent, inconsistent-indent |
| def, parameter list, scopes and returns | P global-fallback, local-shadow, bare-return, implicit-return | P nested-definition, duplicate-parameter, return-top-level |
| Effect-free scope | P unexecuted-function-call does not execute unknown call | P unknown-function fails on execution; import, class, loop reject |
| All opcode schemas and execution frames | `server/wavelength-python-malformed.test.ts` valid-per-opcode cases | Same suite mutates every opcode; frame/jump/dead-code regressions in `server/wavelength-python.test.ts` |

## Import and resource matrix

All numbers are inclusive maxima. B boundary families use below/at/above inputs
where the bounded object is reachable through the selected entry point.
Dominating limits can reject earlier; a test must not claim that an unreachable
larger object executed or specifically reached a later guard.

| Boundary | Scope and evidence |
| --- | --- |
| Core source 65,536/131,072 UTF-8 bytes | Supplementary source size and multibyte cases in both profiles |
| Python source 65,536 units and build UTF-8 check | B python-source; source/replay compatibility tests retain common byte fence |
| Python translated assembly 65,536 units | B python-assembly below/at/above, real second-stage compiler |
| Extended token count 16,384 | B extended-tokens below/at/above, real tokenizer/parser |
| Core parser expression nesting 64 | B source-expression-depth accounts for program/call frames; source/replay compatibility adversarial nesting |
| Python expression/block/token budgets | `server/wavelength-python.test.ts`, “bounds source, expansion, nesting, execution and output” |
| Core parameters 64 | B source-parameters and supplement strict parameters 63/64/65 |
| Retained imported core parameters 8,192 and names 65,536 units | B retained-import-parameters/name below/at/above, admission only; not a promise of source expressibility or successful calls |
| Python parameters/call arguments 256 | B python-import-parameters and python-stack-and-arguments 255/256/257 |
| Extended names 128 and string literals 4,096 units | Supplement strict boundaries; retained conformance source boundaries |
| Extended numeric tokens 128 characters | B numeric-token 127/128/129; no import spelling exists after numeric decoding |
| Instructions and cycles 2,048 | B import-instructions; retained exact cycle-limit source and Python imported vectors; shared-budget regressions |
| Call depth 32 | B call-depth 31/32/33 in all three profiles |
| Python operand stack 256 | B python-stack-and-arguments; intermediate-expression stack regression |
| Core records 128 members | B value-members 127/128/129 |
| Checked core value depth 32 | B value-depth 31/32/33 |
| Checked core aggregate text 65,536 | B checked-value-text below/at/above |
| Retained core literal fast path | B retained-literal-text: not every literal invokes checked-value validation; unchanged, disclosed |
| Checked nodes 1,024 | B value-nodes 1,023/1,024/1,025, within the instruction and program-byte caps |
| Local injected arrays 256 | Outside build-source admission; local-VM regression exercises an injected 256-element collection under the shared cycle budget |
| Core output 65,536 units | Retained exact output-size conformance and overflow |
| Python output 65,536 charged units | B python-output below/at/above; parts and separators charged as documented |
| Imported program 262,144 UTF-8 bytes | B import-bytes and import-multibyte in both core profiles; Python compiled-import size regressions |
| Extended launch compiled program 524,288 bytes | Existing portable-source preflight test distinguishes launch ceiling from smaller export/import ceiling |
| Import expression depth 64 / visited nodes 8,192 | B import-depth/import-nodes below/at/above; the node fixture uses named call arguments and stays below the outer byte cap |
| Core import keys, opcodes, lines, names, records, calls, targets and terminal HALT | B malformed import cases; strict-import exact-key/unsafe-dead-literal tests |
| Python opcode labels, args, keys, frames, branch targets and terminal HALT | B python malformed import cases; exhaustive opcode mutation suite |
| Proof 786,432 bytes; chain 1,000 blocks | `scripts/wls-stage1-proof-boundaries.test.ts` checks below/at/above admission through the real parser up to issuer lookup, not successful authentication; portable-proof regressions check signatures and hashes |
| Canonical keys, Unicode and exact hashes | Retained conformance/canonical tests, exact supplementary bytes; no normalization or RFC8785 claim |

## Source/import differences resolved by explicit contracts

“Resolved” here means specified, tested and given an explicit compatibility
policy; it does not mean changing old receipt interpretation.

1. Retained core word operators are source-valid but import-invalid.
   `WLS-CORE-PORTABLE-SOURCE/1` explicitly lowers/preflights. Defaults unchanged.
2. Retained core imported names, parameter counts, literal safety and expression
   keys are broader than source-shaped rules. `WLS-CORE-STRICT-IMPORT/1` adds
   exact ordered keys, source-shaped names, safe integers, 64 parameters and
   extended decoded name/string limits. Import validation is not source-origin
   authentication. Numeric source spelling cannot be recovered from decoded IR.
3. The retained literal fast path can evaluate long imported string literals
   that source cannot express under its own limits. Checked operations and
   output have separate budgets. Strict extended import bounds decoded strings;
   the ordinary retained contract must not be relabelled universally source-equivalent.
4. Import bounds include call-target expression nodes and program bytes;
   preparation does not guarantee exportability. Prospective preparation
   preflights those bounds before returning a portable-compatible build.
5. Core uses successful halted completion including top-level return; Python
   requires HALT. Definitions-only/empty preparations are not executable builds.
6. Python unknown calls are execution errors, not core-style static denial.
   Skipped unknown code stays unexecuted, but all imported instructions still
   receive structural/frame validation.
7. Wider host-injected local VM values and effect capabilities are **outside**
   these pure build profiles. No test fixture or source declaration grants them.

## Acceptance discipline

Coverage is only one input. Acceptance also requires current source fingerprints,
all exact vectors and rejection phases, both native three-engine reports, the
language/import/proof and harness-control regressions, release checks and
consistent development disclosure. Failed/stale/missing evidence stays failed.
This document does not manufacture an acceptance marker or bypass the existing
Stage 0–1 gate. Stage 2 remains blocked until the complete acceptance record and
gate agree. No publication, external action or financial permission is implied.
