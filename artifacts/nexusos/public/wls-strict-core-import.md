# Prospective strict core import contract

28 November 2026. Contract: **WLS-CORE-STRICT-IMPORT/1**.

This explicitly selected, effect-free admission contract addresses retained
source/import differences without changing an execution profile, proof envelope,
historical reader, existing service caller or editor default. It is not an
independently implemented VM, financial execution permission or deployment.

## Admission rules

1. An exact contract version and either WLS-CORE/1 or WLS-CORE-LAUNCH/2 are
   required. Unknown versions and Python reject before parsing.
2. Run the actual retained portable validator first. Its byte, instruction,
   expression, depth, target, field, pure-call and canonical-envelope checks
   remain mandatory; no computation runs during admission.
3. Require compiler-shaped instruction and expression keys in their exact
   emission order. Unknown, irrelevant, missing and reordered keys reject,
   including unreachable expressions. DEFINE includes explicit `agent: false`.
4. Names use the source Unicode identifier grammar and forbidden-name rules.
   Field parameters are at most 64, not the historical importer's 8,192.
   Extended names and strings retain the source's 128/4,096-code-unit ceilings.
5. All numeric literals must be finite, and integer literals must be safe,
   including dead code. Runtime intermediate arithmetic and cycle accounting
   still use the selected retained execution profile; admission is not a
   successful computation.
6. Source preparation is explicitly opt-in. It first applies the existing
   WLS-CORE-PORTABLE-SOURCE/1 lowering/preflight, then this stricter admission.
   Legacy preparation still retains word operators; legacy imported word
   operators still reject. No fallback or reinterpretation is attempted.

## Evidence and limits

The tests preserve every retained positive core specimen byte for byte and
exercise dead unsafe literals, non-source names, irrelevant/reordered expression
and instruction keys, parameter limits, unknown versions, forbidden calls,
Unicode identifiers and non-executing admission. Cases that old readers admit
but this contract rejects explicitly test both results. Original vectors and
readers are not rewritten to make the two contracts appear identical.

The returned compatibility label is preparation metadata, not a signed claim
that a historical proof used this reader or authenticated original source.
Standalone imported programs are not proven to have originated in the source
compiler. This does not establish arbitrary JSON-tree equivalence, author
identity, independent distribution, custody, settlement or full Stage 1
operation coverage.

No existing caller automatically selects this contract. Adopting it at a
service boundary requires that caller's explicit version choice, compatibility
tests and truthful disclosure. Protected capabilities and financial operations
still require their separately reviewed authority and mandatory evidence.
