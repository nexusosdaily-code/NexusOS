# Strict core import: normative schema and independent fixtures

This specifies the **prospective** `WLS-CORE-STRICT-IMPORT/2` admission contract,
building on [the retained /1 candidate](wls-strict-core-import.md).
It does not enable that contract anywhere. The new explicit validator in
`shared/wls-strict-core-import-v2.ts` is a candidate implementation, not a change
to historical import dispatch. The /1 candidate and Stage 1 manifest remain
byte-identical: /2 separately rejects coerced opcode/operator arrays that /1
can admit. Never silently tighten even a retained opt-in candidate.

## Version selection and bytes

The caller must explicitly supply the exact /2 contract string and either
`WLS-CORE/1` or `WLS-CORE-LAUNCH/2`. Missing/unknown versions, unknown profiles
and `WLS-PY/1` reject; no detection, fallback, migration or retry is allowed.
The contract version is separate from the execution profile, source compatibility
version and proof-envelope version.

Input is a JSON text of at most **262,144 UTF-8 bytes**. Its envelope has exactly
`profile,instructions`, in that order; `profile` must equal the selected profile.
The entire text must equal ECMAScript `JSON.stringify` of that envelope:
no whitespace, duplicate JSON object keys, alternate escapes, alternate numeric
spellings, or trailing bytes. This is the retained program byte encoding, **not**
the proof canonicalizer. Do not normalize then admit noncanonical input.
`-0` and `1e0` on the wire therefore reject; their canonical spellings are `0`
and `1`. No Unicode normalization is performed.

## Exact ordered schemas

Every key listed below is required, in the displayed order. No other key is
allowed, even when another opcode/kind uses it. All nested expressions, static
call targets, member bases, uncalled fields and unreachable branches are checked.
Discriminators and operators are literal JSON strings, never arrays or other
values coerced to strings. The candidate strict validator enforces this in
addition to the retained validator, whose historical coercions remain unchanged.

| Opcode | Keys in order | Additional constraints |
| --- | --- | --- |
| DEFINE | op,name,params,line,agent,target | Identifier name; unique identifier parameters, 0–64; agent is exactly false |
| SET | op,name,value,line | Identifier name and expression value |
| EVAL | op,value,line | Expression value |
| OUTPUT | op,value,line | Expression value |
| RETURN | op,value,line | Expression value |
| JFALSE | op,value,line,target | Expression value and instruction-index target |
| ITER | op,value,line,target | Expression value and instruction-index target |
| NEXT | op,target,line | Instruction-index target |
| HALT | op,line | No value, target, name, params or agent |

`instructions` is an array of **2–2,048** instructions, ending in HALT.
`line` is a safe integer in **1–65,536**, or **1–131,072** for extended core.
Every target is a safe integer in `[0, instructions.length)`.
For DEFINE at index `i`, target must be greater than `i+1`. Fields are registered
in instruction order; names are unique, and a later DEFINE cannot start before
the previous field's target. Its body is `[i+1,target)`.

These are the retained control-flow checks, not a new structured-flow verifier:
do not infer requirements for matched ITER/NEXT, a RETURN at each field end,
forward-only branches, a unique HALT, or top-level computation. A valid schema
can still fail at runtime. Definitions-only imports remain eligible for
admission even though source preparation requires top-level computation.

| Expression kind | Keys in order | Constraints |
| --- | --- | --- |
| literal | kind,value | null, boolean, string or finite number; every integer is safe |
| name | kind,name | Identifier |
| member | kind,base,name | Expression base; identifier member |
| record | kind,entries | Array of exact two-element `[identifier,expression]` arrays |
| binary | kind,op,left,right | op is one of `+ - * / % == != < > <= >= && ||`; expression operands |
| unary | kind,op,value | op is one of `- + !`; expression operand |
| call | kind,target,args | Static target below; args is an array of expressions |

Names (including parameters, record keys and member names) must fully match
`[\p{L}_][\p{L}\p{N}_]*` under ECMAScript Unicode property semantics.
`__proto__`, `constructor`, and `prototype` reject everywhere. A final newline
or line separator is not part of an identifier; matching must consume the
entire string, not use a permissive end-of-line anchor. Combining marks and
emoji are not letters/numbers in this grammar. Extended identifiers are at most
128 UTF-16 code units; base-core identifiers retain the 65,536-unit import cap.
Extended literal strings are at most 4,096 UTF-16 code units.
Base-core strings have no additional admission cap beyond payload size;
runtime value/output limits still apply. Scalars do not include arrays/objects.
Safe integers are in `[-9007199254740991,9007199254740991]`.
Dead unsafe integers reject just like live ones.

Static call targets are either a name or a member with a name base. The complete
path must be `print`, `Ψ`, `physics.wavelength`, `physics.energy`, `physics.band`,
or a declared field name (including a later declaration). No dynamic calls,
other namespaces, agents, EFFECT instructions, Fock expressions or adapters
are admitted. Bare names/members are not resolved during admission.
Duplicate record keys are not newly forbidden; duplicate parameters and field
names are. Argument arity is checked at runtime, not inferred by this schema.

## Resource and authority invariants

Admission inherits the retained global **8,192-expression-node** budget and
depth **64**, with roots at depth zero. Count every visited expression,
including call targets and member bases; do not count a record key or an
instruction as an expression node. Never skip dead code.
The stricter pass runs only after the retained validator, so it cannot expand
the admitted set or bypass its bounded traversal.

Admission runs no computation. Explicit execution retains the selected VM's
2,048-cycle shared budget, call-depth, data, text and output limits and completion
rules. Source preparation still uses the selected source/token limits and
`WLS-CORE-PORTABLE-SOURCE/1`, then admits the exact emitted bytes. It does not
claim all imports came from source, nor that validation guarantees termination,
resolved names, successful arithmetic or correct arity.

No existing readers, default callers, emitted historical bytes, positive or
negative vectors, issuer pins, signing/canonicalization rules, source limits,
budgets or authority denials are changed. Proof versions 1 and 2 do not sign an
import-contract selection. A local compatibility label is not source
authentication or evidence that a historical proof used this contract.
Future selection in a reader/service requires a separate reviewed, explicit
version-binding and downgrade policy; do not add unsigned metadata and treat it
as an authenticated contract. No wallet, ledger, network, storage, financial
hold or private-data access is granted.

## Independently authored evidence

`scripts/fixtures/wls-strict-import-contract.ts` hand-authors every opcode and
expression shape without importing a production compiler, encoder, schema or VM.
`scripts/wls-strict-import-contract.test.ts` consumes those fixtures for both
core profiles, checks exact bytes against the candidate validator, and checks
retained admission separately. Missing, extra and reordered keys are tested at
each schema position; malformed names, literals, parameters, targets, envelopes,
all-branch capability review and budget boundaries are also covered.
Valid fixtures test admission, not successful execution or source provenance.
Runtime denial and legacy bytes remain covered by the retained suites.
No /2 source-preparation wrapper or proof/service selection is enabled here.
Future callers must explicitly validate their exact prepared bytes under /2;
existing /1 preparation remains unchanged.

Run:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/wls-strict-import-contract.test.ts scripts/wls-strict-core-import.test.ts scripts/wls-portable-source-compatibility.test.ts scripts/wls-portable-replay.test.ts scripts/wls-portable-proof.test.ts scripts/wls-stage1-conformance.test.ts scripts/wls-stage1-proof-boundaries.test.ts
npm run check:wls-stage1
pnpm run typecheck
```

This is an independent fixture corpus, not an independent interpreter, a proof
of arbitrary-tree equivalence, or approval to enable the prospective contract.
