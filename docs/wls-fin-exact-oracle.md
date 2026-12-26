# Test-only numeric oracle for WLS-FIN-EXACT/1

The normative numeric semantics remain [WLS-FIN-EXACT/1](wls-fin-exact.md).
`scripts/fixtures/wls-fin-exact-oracle.py` is a separate, test-only implementation
of that document. It uses Python arbitrary-precision integers, native
floor-division/remainder semantics and a doubled-rational half-up formula.
It imports only Python's `json` and `sys`; it does not import, call, translate,
or obtain expected answers from `shared/wls-fin-exact.ts`. Its storage and
intermediate limits are derived separately from bit widths.

`scripts/wls-fin-exact-oracle.test.ts` reads the existing handwritten success
vectors and arithmetic rejection vectors in `scripts/wls-fin-exact-fixtures.ts`
through a literal-only TypeScript syntax-tree reader. It does **not** execute
that fixture module or evaluate source strings. Every handwritten decimal answer
must agree with the oracle before it can be used as a differential expectation.
A missing or nonliteral vector collection fails, rather than silently skipping.

Additional deterministic cases cover:

- Both symmetric signed-storage endpoints, their immediate overflow neighbours,
  the excluded int64 minimum, and values around binary64's exact-integer limit.
- Signed arithmetic, positive divisors, exact divisibility and nonzero remainders;
  mathematical negative floor and two-negative products.
- Wide products whose divided result fits, and final-result overflow.
- Nonnegative half-up ties and immediate neighbours, including wide divisors;
  negative inputs and nonpositive divisors are refused.
- Cumulative-floor partial redemptions, zero increments, final remainders,
  conservation across partitions, and over-redemption.
- Founding conversion divisibility and overflow, explicit balance and issuance
  bounds, canonical integer syntax, strict schemas, ordered multi-instruction
  output, all-or-nothing rejection, historical-profile refusal and byte budgets.
- Fixed-seed, full-width adversarial inputs; there is no time-dependent or
  random seed and no monetary operand is converted to binary64.

Only `compareExactFinancialJson` in `shared/transaction-integration.ts` is used
to exercise the production numeric implementation. Successful comparisons
assert zero writes, no financial capabilities, no WLS-authored execution and no
independent authentication. Rejected programs must fail *before* an arithmetic
mismatch, using valid placeholder expectations, so a false oracle rejection
cannot pass merely because expected answers differ. Altered and reordered
oracle expectations must also be refused.

## Disposable mutation sensitivity

The same suite runs five deliberately wrong copies of the Python oracle:
negative truncation in place of floor, half-down ties in place of half-up,
flooring only the redemption increment instead of subtracting cumulative floors,
collapsing sequential half-up stages into one fraction,
and admitting `-9223372036854775808` at both operand and result boundaries.
Each copy exists only in memory and runs in a fresh isolated Python process via
`-c`; no production arithmetic or fixture file is edited, imported or patched.
The unchanged source first passes the same transport against the full corpus.
Mutation anchors have exact occurrence checks, so source drift cannot silently
turn a mutation into a no-op.

Every mutant runs the existing handwritten/deterministic corpus and must produce
specific wrong verdicts on named existing witnesses, checked against literal
answers or literal rejection expectations. Unaffected success controls must
still pass; a process failure or blanket rejection is not evidence of detecting
wrong arithmetic. The asymmetric-minimum witnesses cover both an invalid input
and a result crossing the negative storage bound. Wrong in-range answers are
also refused by the existing zero-write shadow comparator; minimum-bound
rejections use valid placeholder expectations to avoid masking the program error.
No production result is used to generate an expected answer.

The stage-collapse mutant changes only the in-memory program evaluator. For
adjacent half-up instructions whose second `a` literal matches the first result,
it wrongly substitutes the first stage's unrounded fraction into the second.
The existing handwritten bundle tie stages must return `["1","1"]`; the mutant
instead returns `["1","0"]`, since half-up of `1/2` then `1*100/150` differs
from half-up of `1*100/300`. The first result stays intact, and the shadow
comparator must refuse the wrong second result. The handwritten exact bundle
stages still return `["66000000","44000000"]`, and the standalone collapsed
fraction still returns `["0"]`, checked against literal independent controls.
These are explicit literal instructions, not a new dataflow or stage-fusion
feature in the profile; only the disposable mutant infers a connection.

These checks demonstrate sensitivity to these five local mistakes only. They
retain the **local implementation diversity** trust limit below: they are not
independent maintenance, review, authentication, or financial authorisation.

## Reproduction

Requires Python 3 (`python` on PATH) and the existing Node test dependencies.
The Python process runs isolated (`-I -B`) with bounded batch input/output and a
15-second deadline. Missing Python, a crash, timeout, stderr, or malformed output
fails the suite; there is no skip or kernel-generated fallback.

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/wls-fin-exact-oracle.test.ts scripts/wls-fin-exact.test.ts
```

No new package, route, production import, payment, database, provider, VM
dispatcher, compiler lowering or historical profile change is introduced.
The suite uses only synthetic inert inputs and does not inspect credentials.

## Trust limits

This is **local implementation diversity**, authored and distributed in the same
repository. It is not an independently maintained implementation, an independent
human/security review, authenticated distribution, experimental monetary proof,
or approval to execute payments. Both implementations may share a mistaken
interpretation of the document. Browser/device conformance, fixed-width VM
enforcement, authenticated issuer/history checks, transaction atomicity, custody
and owner-approved migration remain separate gates.

All legal input products fit within the symmetric signed-128 intermediate
limit: the largest magnitude is `(2^63 - 1)^2 < 2^127 - 1`. Consequently, a
black-box profile test cannot reach a product-only signed-128 overflow without
first violating the signed-storage operand bound. The oracle still checks the
documented intermediate bound; passing these tests is not evidence of a native
fixed-width implementation's overflow enforcement.
