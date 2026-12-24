# Stage 1 — supported grammar and contract map

28 November 2026. Specification supplement 0.2.
**Stage 1's supported-profile scope and evidence were founder accepted on
28 November 2026. Stage 2 is eligible for subsequent work, not started here.**

Stage 0's inventory scope and exclusions are accepted and complete. References
to an incomplete Stage 0 inside the retained semantics 1.2/source-fingerprint
baseline describe an earlier state; they are not the current Stage 0 status.
That baseline is retained unchanged while this supplement is developed.

This document describes WavelengthScript's supported effect-free execution
profiles on current computers. WLS-PY/1 is a bounded Python entry path, not the
whole WLS language. Spectral coordinates, wavelength suffixes and physics
helpers are software representations, not evidence of physical electromagnetic
computation. Other named WLS profiles are not silently admitted here.

## Reading the grammar

Notation: `::=` means definition; `|` alternatives; `[...]` optional;
`{...}` repetition; quoted text is literal. `NL` means a line-feed token.
Core lists may contain line breaks only at the positions described below.
Lexical validity, parsing, pure-capability admission, execution and portable
import are **separate requirements**. A parser production is not permission to
execute host effects, and a successful import is not successful execution.

The grammar below is a source-reviewed contract. Its rule/operation coverage,
resource boundaries and explicit retained differences are mapped in
`docs/wls-stage1-coverage.md`. Coverage is finite representative evidence, not
enumeration of every possible program or acceptance of other WLS profiles.

## WLS-CORE/1 and WLS-CORE-LAUNCH/2

### Lexical layer

- Names: Unicode Letter or underscore first, then Unicode Letter, Number or
  underscore. No Unicode normalization. `__proto__`, `constructor` and
  `prototype` are forbidden even as member/record names.
- Numbers: `digits ["." digits] | "." digits`, optionally followed by
  `[eE] ["+" | "-"] digits`, then optional `nm` or `Hz`. The sign is a unary
  expression, not part of the numeric token. Values must be finite; integer
  literals must be exact-safe integers. Suffixes do not establish a unit type.
- Single/double-quoted strings cannot contain a literal LF. Escapes are
  `\\`, escaped quotes, `\n`, `\r`, `\t`, or `\u` plus exactly four hex digits.
  Unicode escapes encode UTF-16 units, not necessarily whole Unicode scalars.
- `//`, `#`, `;`, `∿` start comments outside strings, through the next LF.
  A semicolon **does not** separate two executable statements.
- LF is a statement boundary. Other whitespace is skipped; CRLF thus contains
  one boundary, while a bare CR alone is not a core statement boundary.
- Extended source requires the exact `WLS-CORE-LAUNCH/2` header at byte zero
  followed by LF or CRLF. Ordinary core removes a matching whole-line
  `WLS-CORE/1` marker. Header selection is distinct from legacy auto-detection.

### Expressions

```text
expression ::= or
or         ::= and { ("||" | "or") and }
and        ::= equality { ("&&" | "and") equality }
equality   ::= ordering { ("==" | "!=") ordering }
ordering   ::= additive { ("<" | "<=" | ">" | ">=") additive }
additive   ::= multiply { ("+" | "-") multiply }
multiply   ::= unary { ("*" | "/" | "%") unary }
unary      ::= ("+" | "-" | "!") unary | primary
primary    ::= ["@"] primary-base { "." name | "(" arguments ")" }
primary-base ::= number | string | "true" | "false" | "null" | name
               | "(" {NL} expression {NL} ")" | record
arguments  ::= {NL} [ argument { {NL} "," {NL} argument } ] {NL}
argument   ::= expression | name (":=" | "=") expression
record     ::= "{" {NL} [ member { separator member } [separator] ] "}"
member     ::= ["channel"] ["@" number] name [ (":=" | ":") expression ]
separator  ::= "," {NL} | NL {NL}
```

Additional parser details are normative:

- `@` may recursively prefix a primary. It does not alter the value or grant
  capability. Unary signs/not use the highest binary precedence.
- Postfix reads/calls attach to a primary base; parentheses can group other
  expressions before a postfix. Calls do not accept a trailing comma.
- An option argument is a one-member record, **not** assignment to a variable.
- A record member without a value reads the same-named variable. Record commas
  may be followed by a line break and a trailing comma is accepted.
- A syntactically parsed chain of numeric comparisons is binary/left-associated,
  not Python comparison chaining. Intermediate booleans cannot be ordered
  numerically; do not advertise mathematical chained-comparison behavior.
- The parser also recognizes `| expression ⟩` (Fock form), but the reviewed
  effect-free launch profiles reject it before execution.
- Contextual words are interpreted by the statement/expression parser, not a
  separate universal reserved-word lexer. Boolean/null tokens in primary
  position are literals.

### Statements

```text
program    ::= {NL} { statement {NL} }
block      ::= {NL} "{" {NL} { statement {NL} } "}"
annotation ::= name | "@" number
parameter  ::= ["channel"] name [":" annotation]
definition ::= ("field" | "fn") name "(" parameters ")"
               ["→" annotation] block
parameters ::= {NL} [ parameter { {NL} "," {NL} parameter } ] {NL}
assignment ::= "channel" name [":=" expression]
               | "@" number ["let"] name [":=" expression]
               | name ":=" expression
condition  ::= ("resonate" "when" | "?λ") expression block
               | ("resonate" "when" | "?λ") expression ":"
                 {NL} { statement {NL} } "}"
loop       ::= "propagate" "over" expression block
output     ::= "emit" expression
return     ::= "collapse" expression
statement  ::= definition | assignment | condition | loop | output
               | return | expression
```

Each statement must end at LF, EOF or a closing brace. Braces are not required
to occupy separate lines. Parameters are unique, at most 64, and may not have a
trailing comma. An annotation is a parsed label, not type enforcement.
`channel x` assigns null. Function definitions register and skip their bodies;
their registration message is part of the output contract. Calls have exact
arity, function-local bindings and module-global fallback, with implicit null
return. A top-level collapse finishes execution without dispatching HALT;
that differs from the Python completion contract.

`propagate` parses a collection expression but pure source has no general list
literal or host-supplied collection capability. A noncollection loop fails at
execution. Existing rejection IR represents ITER/NEXT, not successful
collection-loop acceptance.

The wider parser also recognizes `agent`, `oscillate`, `entangle`, `observe`,
`@emit(...)`, and directed `collapse/emit/observe` effects using `←`/`→`.
These do not expand this profile's capabilities: agent/Fock/effect operations
and non-pure calls are rejected by launch admission, including in dead code.
Only declared fields, `print`, `Ψ`, `physics.wavelength`, `physics.energy` and
`physics.band` are admitted call targets.

### Value and execution rules

Values, arithmetic, Unicode, encoding, errors and limits retain the definitions
in reference semantics 1.2:

- Finite binary64 arithmetic, checked safe-integer results, no boolean-to-number
  coercion; `+` concatenates only two strings. `%` is truncating remainder.
- Equality is strict, record equality is identity; own-data member access only.
  Missing members and duplicate evaluated record members fail.
- Boolean operators short-circuit and return operands. Null, false, zero and
  empty string are false; records/arrays are true. All source calls are still
  statically checked, even if short-circuited.
- One cycle per dispatched instruction and evaluated expression node. Skipped
  expressions are not charged. Static call targets are not evaluated.
- No injected wallet, filesystem, network, global/channel or ledger authority.
  Bounded replay never re-executes financial or other external-world effects.

## WLS-PY/1 entry grammar

### Lexical and indentation layer

Names are ASCII `[A-Za-z_][A-Za-z_0-9]*`; Python subset reserved words are not
ordinary names. Assignment/definition/parameter binding of `print` rejects.
Decimal integers contain digits only: a leading-zero sequence is allowed only
when every digit is zero. No floats/exponents, division slash, attributes,
indexing, collections, imports, classes or general Python module execution.

Single/double-quoted strings admit literal Unicode and `\\`, escaped quotes,
`\n`, `\r`, `\t`, `\b`, `\f`; `\u` rejects. Tabs anywhere in the source reject,
including inside a string. Comments start at an unquoted `#`. CRLF and bare CR
normalize to LF. Blank/comment-only lines are ignored as statements but retain
their effect on source-line metadata. Source is line-oriented; no implicit
multiline expression continuation or documentation strings.

```text
expression ::= or
or         ::= and { "or" and }
and        ::= not { "and" not }
not        ::= "not" not | comparison
comparison ::= additive [ ("==" | "!=" | "<" | "<=" | ">" | ">=") additive ]
additive   ::= multiply { ("+" | "-") multiply }
multiply   ::= unary { ("*" | "//" | "%") unary }
unary      ::= ("+" | "-") unary | primary
primary    ::= integer | string | "True" | "False" | "None"
               | name ["(" arguments ")"] | "(" expression ")"
arguments  ::= [ expression {"," expression} [","] ]
simple     ::= name "=" expression | expression | "return" [expression]
definition ::= "def " name "(" [name {"," name} [","]] ")" ":" suite
condition  ::= "if" expression ":" suite
               { "elif" expression ":" suite } ["else:" suite]
statement  ::= simple | definition | condition
```

The translator recognizes compound forms on complete source lines.
`suite` means one or more following statements at one consistently greater
space indentation. Unexpected indentation, missing bodies and nested
definitions reject. Definitions are top-level only. `return` is legal only
inside a function. Calls have positional arguments only.

The normative parser is precedence-climbing: parse(min) admits a leading `not`
only when min ≤2 (its operand parses at 2); unary +/- parse their operand at 6;
parentheses and call arguments restart at 0. Binary precedences are or=0,
and=1, comparisons=3, +/-=4, and */floor-division/%=5. A binary right operand
parses at precedence+1. Thus `1 + not True` rejects, while `1 + (not True)`
can parse. Each parse frame rejects a second comparison until a boolean
operator resets its comparison flag. Parentheses create a fresh frame; this
is not Python comparison chaining. These constraints are normative alongside
the readable EBNF above; do not assume a general CPython parser.

Integers, including intermediate arithmetic, stay in the exact-safe range;
True/False participate as 1/0. Floor division rounds toward negative infinity;
modulo has the divisor's sign. Boolean operators short-circuit and return
operands. Undefined names/calls fail only when executed; a noncalled function
containing an unknown call is not core-style static capability denial.
Function locals fall back to globals; calls require exact arity. Explicit bare
return and implicit return yield None. Successful builds must dispatch HALT.

## Retained versus prospective import contracts

| Contract | Source/import treatment | Historical behavior |
| --- | --- | --- |
| Retained build profiles | Existing parser/compiler and portable importer | Unchanged; core source word operators may not replay |
| WLS-CORE-PORTABLE-SOURCE/1 | Explicit lowering of word `and/or` to `&&/||`, followed by import preflight | Opt-in preparation, not a changed old reader |
| WLS-CORE-STRICT-IMPORT/1 | Retained portable fence plus exact compiler-shaped keys, source-shaped names, 64 parameters and safe dead literals; extended name/string limits | Opt-in admission, not execution or proof of source provenance |

Unknown contracts/profiles reject. Retained differences are tested on both
sides, not normalized away. No historical proof is reinterpreted or re-signed.
Actual envelopes/program bytes and the output formats retain the pinned JSON,
UTF-8 and SHA-256 rules in semantics 1.2; this supplement does not introduce
sorted-key canonicalization or a new proof format.

## Rule-to-evidence map

| Rule group | Supplement evidence | Acceptance interpretation |
| --- | --- | --- |
| Core lexical forms, records, precedence, assignments, branches, functions, labels | Independent exact bytes, cycles and outputs for every positive rule | Detailed matrix in `docs/wls-stage1-coverage.md`; finite representative coverage |
| Python lexical forms, arithmetic, branches, scoping, returns | Independent exact bytes/cycles/output and phase-specific rejection checks | Complete opcode-schema mutation regression, not arbitrary Python support |
| Forbidden operations and malformed syntax | Explicit prepare/run phase checks, including dead calls and directed effects | Malformed imported IR remains a rejection, not a partial receipt |
| Source and resources | Below/at/above source, assembly, parser, import, value and runtime boundaries | Dominating limits and admission-only fixtures are explicitly distinguished |
| Prospective strict import | Parameter, extended name/string limits; dead literals/names/shapes, unknown versions | Explicit opt-in; retained source/import differences documented, not erased |
| Reference execution | Retained 1.2 exact-byte/hash/cycle corpus plus exact supplementary rules | Both native reports, regression, release and acceptance checks required |

Run the Node supplement:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/wls-stage1-rules.test.ts
```

Run the real Chromium/Firefox/WebKit supplement:

```sh
node_modules/.bin/node scripts/test-browser-wls-stage1-rules.mjs
```

The supplement records each expected assertion ID, source fingerprints and the
retained baseline digest. Missing/unavailable engines, source drift, unexpected
requests, mismatches or cleanup failure cannot produce a pass. Results are
local generated evidence, not an independently maintained checker, physical
phone footage, offline isolation certification, website publication or GitHub
merge. The separately pinned acceptance record and readiness gate record the
accepted Stage 1 closure; stale or changed evidence still blocks progression.
