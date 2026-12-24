# Stage 1 — WLS reference semantics 1.2

28 November 2026. Scope: **WLS-PY/1, WLS-CORE/1, WLS-CORE-LAUNCH/2** in
the reviewed, effect-free build/portable-replay workflow. This pins existing
reference behavior; it does not silently amend any profile or historical proof.
Revision 1.2 retains every earlier assertion, expands the independently specified
operator/control-flow corpus, and adds an explicitly selected
[strict core import contract](wls-strict-core-import.md). Revision 1.1 introduced
the opt-in source preparation contract; default preparation and historical
imported-IR interpretation remain unchanged.
Stage 0's initial inventory remains incomplete. This bounded Stage 1 baseline
can be checked now; full-language specification, independent implementation,
physical-device evidence and full Stage 1 acceptance remain open.

## Artifacts and method

[Conformance assertions](../shared/wls-stage1-conformance.json) contain exact
source, expected compiled program bytes, result objects, SHA-256 digests, cycle
counts and prepare/run rejections. `scripts/wls-stage1-specimens.mjs` specifies
these assertions without importing a compiler, parser, VM or production encoder.
Expected arithmetic, output and charged operations are manually derived.
The manifest tool hashes those assertions and reviewed source; it does **not**
run the implementation to manufacture expected answers. Independent assertions
are not an independently authored general-purpose implementation.

`scripts/wls-stage1-conformance.test.ts` compares real preparation and portable
execution with the pinned bytes. Boundary tests build synthetic maximum-size
inputs with explicit arithmetic expectations, not observed snapshots.
`scripts/test-browser-wls-stage1.mjs` runs the same pins separately in native
Chromium, Firefox and WebKit. Run `npm run test:browser-wls-stage1`; the report
is saved to `generated-artifacts/wls-stage1/browser-results.json`. Each engine
must match exact program/result bytes, SHA-256 digests, cycles and rejection
phases. Missing or unlaunchable engines are recorded as **unavailable**, never
passed or silently skipped; any unavailable or failed engine makes the command
exit unsuccessfully. API, external and non-fixture requests are denied.
Source fingerprints are checked before and after the run; the test never
recaptures expectations. Node and browser checks share implementation: they
demonstrate reference environment agreement, not an independently authored
implementation. No physical Android/iPad compatibility result is inferred.
Public downloads: `/wls-stage1-semantics.md`, `/wls-stage1-conformance.json`.

## Syntax and values

### WLS-PY/1

Source is the supported Python entry subset, translated to coordinate-tagged
assembly then validated stack instructions. Statements: assignment, expression
statement, `if`/`elif`/`else`, top-level `def` with positional arguments, `return`
inside a function, and `print`. Indentation is spaces, never tabs (including
tabs inside quoted source). Comments begin with `#` outside strings. CRLF and
bare CR become LF before line numbering. Blank lines still affect HALT's line.
Definitions register without running bodies; calls use function-local names,
global fallback and checked arity. Returning without a value yields `None`.

Scalars are exact-safe integers, strings, booleans and `None`.
ASCII identifiers match `[A-Za-z_][A-Za-z_0-9]*`, excluding reserved words and
assignment/definition of `print`. Expressions: parentheses, positional calls,
`+ - * // %`, unary `+ -`, comparisons `== != < <= > >=`, `not`, `and`, `or`.
Precedence from lowest: `or`, `and`, `not`, comparisons, additive,
multiplicative, unary arithmetic. Binary arithmetic is left associative.
`and`/`or` short circuit and return operands, not coerced booleans.
Comparison chaining is rejected, not lowered to repeated binary comparisons.
No floats, `/`, imports, attributes, collections, loops, classes, general
Python modules, keyword-call arguments or triple-quoted documentation strings.
These exclusions do not describe other separately named WLS execution profiles.

### WLS-CORE/1 and WLS-CORE-LAUNCH/2

Core supports `field`/`fn` declarations, `channel name := expression`, ordinary
`name := expression`, expression statements, `emit`, `collapse`, records,
member reads, calls, `resonate when`/`?λ` conditionals and `propagate over`.
Blocks use braces; statements end at newline. Definitions may annotate
parameters/return types; annotations are parsed labels, not type enforcement.
Parameters are local with module-global fallback. Definitions log registration,
skip their bodies until called and have an implicit null return. Top-level
collapse ends execution; definitions alone are not a launchable computation.
`propagate` needs a finite collection; the pure source subset has no general
list literal. Wider local-VM facilities are not launch capabilities.

Core values: null, booleans, finite numbers, strings and plain records;
the local VM can additionally receive bounded arrays. Unicode identifiers use
Letter/Number categories plus underscore, with Letter/underscore first.
`__proto__`, `constructor`, `prototype` are forbidden names, including members.
Records reject duplicate members on evaluation; member access is own-data only.
Record equality is identity, not structural equality.

Core precedence from lowest: `||`/`or`, `&&`/`and`, equality, numeric ordering,
additive, multiplicative, unary `+ - !`. Binary operators are left associative.
Boolean operators return operands and short circuit. Falsy values are null,
false, zero and empty string; records/arrays are truthy. Equality is strict
type/reference equality; arithmetic does not treat booleans as integers.
Both operands must be strings for concatenation, otherwise numeric arithmetic
requires numbers. Ordering is numeric, not string lexicographic ordering.
`nm`/`Hz` numeric suffixes and `@` labels do not add physical units or authority.
`//`, `#`, `;` and `∿` introduce comments outside strings; semicolon is not a
second executable statement separator.

The extended profile requires its exact header followed by LF or CRLF at byte
zero. Core's ordinary marker is stripped as a whole matching line; selected
structured forms also trigger native-source recognition. Do not treat generic
encoding previews or a quoted profile name as execution permission.

## Numeric and Unicode contracts

Python integers remain within ±9,007,199,254,740,991, including intermediates.
Arithmetic uses BigInt intermediates before safe-number conversion. Boolean
arithmetic treats True/False as 1/0; True equals 1. Floor division rounds toward
negative infinity and modulo has the divisor's sign (`-7//3=-3`, `-7%3=2`).
Zero division fails. This profile has **no fixed-point or float model**;
other WLS learning/dependency profiles must not be conflated with it.

Core arithmetic is finite IEEE-754 binary64 with exact-safe-integer checks on
integer literals and checked results. Nonintegral values may round (0.1+0.2
prints 0.30000000000000004). `/` is ordinary division; `%` is truncating
remainder, not Python modulo. Nonfinite values, unsafe integer results and zero
divisors fail. Negative zero is observable internally but JSON serializes it
as 0. Physics helpers retain the mapped constants and account-grid formula
fingerprinted with this baseline, not claims of measured physical behavior.

Neither profile normalizes Unicode. Precomposed and decomposed strings differ.
Python string ordering uses Unicode code points; core has no string ordering.
Both store strings as UTF-16 and charge text budgets in code units unless
explicitly stated UTF-8 below. Core escapes: `\\`, quotes, `\n \r \t`, and exactly
four hex digits after `\u` (UTF-16 unit, including a lone surrogate). Python
escapes additionally allow `\b \f` but **not** `\u`; literal Unicode is supported.
JSON escapes lone surrogates; TextEncoder replaces unpaired surrogates in raw
text with U+FFFD. There is no promise of grapheme-aware length or identifier
equivalence. UTF-8 hashing does not normalize line endings or Unicode.

## Canonical encodings and errors

Compiled build bytes are compact JSON with outer keys **profile, instructions**
in that insertion order. Core instruction and expression key ordering is the
compiler's emitted order, pinned by exact fixtures. Python instruction keys
are **op, nm, line, args**. The nm label uses the fingerprinted uppercase
printable-ASCII-average mapping rounded to two decimals; it is not a secure ID.
Source line metadata is part of the hashed compiled bytes: comments/blank lines
can change a program digest without changing its computed value.

Result bytes are compact `JSON.stringify` of `{output}` for Python or
`{output,returned}` for core, in that key order. Core print/emit serializes
each value as JSON (strings retain their JSON quotes); Python print uses
unquoted strings, `True`, `False`, `None`, space-separated arguments.
SHA-256 hashes the exact UTF-8 bytes; digests are 64 lowercase hex characters.
There is no generic sorted-key canonicalization of build/result objects.

Portable proof envelopes instead recursively sort object keys and require exact
re-encoding equality. Arrays retain order; ECMAScript integer-index object keys
retain JSON enumeration rules, so this is **not** RFC 8785/JCS. Proof signature
bytes encode `["NEXUS-WLS-PORTABLE-PROOF",version,kind,keyId,issuedAt,claim]`
under that canonicalizer. ECDSA P-256/SHA-256 and installed issuer/time policy
are separate from computational replay. Version 1 historical proofs and
version 2 receipt-tagged builds retain their existing meaning.

Errors are failures, not successful partial receipts. Fixtures pin prepare
versus run phase and exact representative messages. Python failures carry
line, partial output, trace and cycles; they are diagnostics only.
Core VM retains line/error diagnostics; the build wrapper deliberately reports
`WLS build did not complete` and portable replay uses its existing invalid-build
error. These interfaces are distinct; do not normalize them to imply success.
Unknown profiles and noncanonical imported programs must reject.

## Resource and cycle limits

| Boundary | Current reference behavior |
| --- | --- |
| Source | Core/Python launch: ≤65,536 UTF-8 bytes and code units; extended: ≤131,072. Python translated assembly also ≤65,536 code units. |
| Instructions | ≤2,048 including HALT; compiler rejects excess before execution. |
| Execution | ≤2,048 shared cycles including calls; not wall-clock time, memory certification or a device performance result. |
| Core charging | One per executed instruction **and** evaluated expression node. A static call target is not evaluated; skipped branch/boolean expressions are not charged. HALT costs one. |
| Python charging | One per dispatched stack instruction. FUNC registration skips body/END; called operations charge the same shared budget. HALT costs one. |
| Calls | Depth 32; Python operand stack ≤256; core parameters ≤64, Python instruction argument array ≤257 (CALL ≤256 arguments). |
| Parsing | Expression/block nesting 64; Python expression token limit 2,048. Core launch expression review ≤8,192 nodes, depth ≤64 across all code. |
| Extended tokenization | 16,384-token fence including newlines before EOF; identifiers ≤128 UTF-16 units, numeric token ≤128 characters, string literal ≤4,096 units. |
| Core data | Structure ≤1,024 nodes, depth ≤32, arrays ≤256, records ≤128 members, aggregate value text ≤65,536 code units. |
| Output | Core cumulative emitted text ≤65,536 units. Python charges displayed parts plus max(1, argument count) per print; total ≤65,536, individual string ≤65,536. |
| Portable sizes | Proof ≤768 KiB (code units and UTF-8); program payload ≤256 KiB UTF-8. Extended preparation allows compiled bytes ≤512 KiB: launch eligibility is not portable-export eligibility. |

Attachments (≤4, ≤16 MiB combined) are checked by the service but not VM inputs;
they do not raise any execution budget. Empty/definitions-only core and empty
Python preparation reject. Oversize limits are independent: a source may fail
token, instruction or translated-assembly limits before its source-size limit.

## Capability denials and unresolved compatibility

Pure core launch statically reviews **all** fields/branches, not just executed
ones. Only calls to declared fields, print, Ψ, physics.wavelength,
physics.energy and physics.band are admitted. Agents, effect statements and
Fock expressions reject. No globals, channel state, ledger, network, filesystem
or wallet capabilities are injected. Python has no host adapters: unsupported
syntax rejects; a syntactically valid unknown call fails at runtime, even if
other noncalled/dead calls do not execute. Never describe this as identical
static capability analysis across profiles.

Existing differences are explicitly retained and tested, not silently fixed:
legacy core source preparation accepts `and`/`or` but portable native IR admits
only `&&`/`||`. The prospective
[WLS-CORE-PORTABLE-SOURCE/1 contract](wls-portable-source-compatibility.md)
explicitly lowers word operators to existing symbol operators and preflights
the existing importer. It is not the default or a new execution permission.
A valid top-level `collapse` is not required to dispatch HALT.
More generally core completion is `halted && !error`, whereas Python requires
the last dispatched instruction to be HALT. Source/replay parameter and literal
validation are not an identical general-purpose schema. No claim is made that
all parser-accepted input is portable; the pinned corpus is a bounded baseline.

Open work: complete a formal grammar/operation coverage matrix, audit all
prepare/replay validation differences, broaden boundary vectors, establish an
independently maintained checker and authenticated distribution, and verify
additional browser engines. Fix incompatibilities prospectively with explicit
profile/version review, old vectors/readers preserved and opt-in migration;
do not reinterpret, resign or backfill old records.

Service authority mapping and affordable-device measurement are separate work.
This baseline grants neither service authority nor a device-support promise.
Privacy, financial holds, historical evidence, optional public inclusion and the
Bluetooth stop are unchanged. No publication or GitHub merge is performed.

## Verification and change control

Run `node scripts/wls-stage1-manifest.mjs` and the Stage 1 Vitest suite.
After explicit source/semantics review only, `--capture` records the assertions'
bytes and source fingerprints; it never establishes their correctness. Bump the
baseline revision for substantive changes and retain prior artifacts in history.
Run the required regression build before acceptance. Source fingerprints are
workspace evidence, not a live-production or public-repository attestation.
