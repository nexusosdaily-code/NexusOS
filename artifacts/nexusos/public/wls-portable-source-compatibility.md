# Prospective core source compatibility

27 November 2026. Contract: **WLS-CORE-PORTABLE-SOURCE/1**.

This is an opt-in **source preparation version**, not a new execution profile,
proof-envelope version, permission, issuer pin or historical-evidence claim.
It fixes the bounded `and`/`or` portability gap without making old readers
accept new instructions. Unselected service/API/editor calls remain on
`prepareBuild(profile, source)` with their original behavior.

## Audit before correction

The comparison is between `prepareCore` in `shared/wls-build-launch.ts`, the
parser/compiler, and `nativeProgram` in `shared/wls-portable-replay.ts`.
Neither boundary was assumed to be a complete schema for the other.

| Boundary | Existing source preparation | Existing imported core IR | Decision |
| --- | --- | --- | --- |
| Boolean spelling | Parser retains `and`, `or`, `&&`, `||`; VM returns operands with short circuiting | Only `&&`, `||` admitted | Lower only word binary operators in the new source contract |
| Name grammar | Tokenizer enforces Unicode identifiers; forbidden prototype names reject | Nonempty strings up to 65,536 units; forbidden prototype names reject, but no identifier grammar | Preserve both historical fences; do not tighten old imports |
| Parameters | Unique, at most 64 per field | Unique, at most 8,192 per field; named definitions cannot overlap | Preserve; new preparation still starts with source limits |
| Literals | Finite numbers; unsafe integer literals reject even in dead code | Finite scalar literals; unsafe integers may validate in dead code; VM rejects if evaluated | Preserve; no new permission for unsafe source literals |
| Expressions | Reviews at most 8,192 nodes/depth 64; static call target is not counted as an evaluated expression | Same numeric caps, but visits static call target/member base too | New preparation must also pass import validation, possibly rejecting source accepted by old preparation |
| Instructions | Compiler constructs targets, fields, lines and final HALT; at most 2,048 instructions | Import reconstructs fields; checks allowed op/key set, line/target validity and final HALT | Reuse the actual import boundary, not a weaker approximation |
| Shape | Compiler emits fixed shapes/key insertion order | Not a general exact-key schema for expressions or every opcode; allowed irrelevant instruction keys can remain | No unrelated imported-IR hardening in this correction |
| Calls and effects | Every field/branch reviewed; only declared fields and print/Ψ/three physics helpers; agents, effects and Fock expressions reject | All expression-bearing instructions reviewed, same pure call allowlist, agents/effect ops/Fock reject | Preserve, including unreachable forbidden calls |
| Empty/definitions only | Preparation rejects no top-level computation | Import does not impose the same source-entry eligibility test | Preserve; do not claim arbitrary imports originated from preparation |
| Completion | Core success is halted with no error, including top-level collapse before HALT | Same core condition, not Python's last-dispatched-HALT test | Preserve |
| Sizes | Core ≤64 KiB source; extended ≤128 KiB source and ≤512 KiB compiled bytes | ≤256 KiB UTF-8 compiled payload | New preparation additionally enforces portable size before run |
| Runtime | 2,048 shared cycles, depth/data/output caps; no host capabilities supplied | Same VM and caps, no host capabilities supplied | Preserve; validation alone is not successful computation |

This is a bounded audit of the core launch/import boundary, not a formal proof
of equivalence for every malformed JSON tree or other language profile.
Python preparation/import is unchanged.

## Contract and explicit opt-in

```ts
import {
  preparePortableCoreBuild,
  PORTABLE_CORE_SOURCE_COMPATIBILITY,
} from "../shared/wls-build-launch";

const prepared = preparePortableCoreBuild(
  "WLS-CORE/1", // or WLS-CORE-LAUNCH/2 with its exact existing header
  "WLS-CORE/1\nprint(false and missing)",
  PORTABLE_CORE_SOURCE_COMPATIBILITY,
);
const result = prepared.run(); // explicit, bounded computation; not a service write
```

An absent/unknown compatibility version, Python or unknown build profile rejects.
The version is required even though only one version currently exists.

1. Apply the selected execution profile's original source/token/compiler limits.
2. Within the existing bounded, all-branches expression review, replace only
   binary AST `and` with `&&` and `or` with `||`. Do not regex-rewrite source.
   Strings, identifiers (even a name `and`), comments, line numbers, precedence,
   associativity, value identity and evaluation order are unchanged.
3. Retain the existing static capability review. Short circuiting is not an
   exemption from reviewing a forbidden call, including in a noncalled field.
4. Encode using the existing execution profile and exact program encoding.
5. Pass those exact bytes through `validatePortableCoreBuild`, extracted from
   the existing importer with no changed validation rules and **no execution**.
   A 256–512 KiB extended build can still be prepared by the old launcher but
   is not eligible for this portable source contract.
6. Only the returned explicit `run()` performs computation. Import validation
   does not promise termination, valid evaluated names/arguments or successful
   results. Runtime errors never become successful partial receipts.

The returned `sourceCompatibility` is preparation metadata, **not a signed
attestation** that a proof contained a particular source or used this preparer.
Portable proofs commit to compiled program/result bytes and their existing
claim fields; they do not currently bind source text or source preparation
metadata. The retained execution profile is truthful because only already
accepted operators are emitted. No new replay instruction is introduced.

## Historical and future change policy

- Legacy preparation is still the default. Its exact word-operator bytes,
  local execution behavior and portable rejection remain pinned.
- Never reinterpret or normalize imported payloads: word operators in old
  imported IR still reject. No retry under another profile/version.
- A user may explicitly prepare a **new** computation under this contract.
  That produces a new program/digest/receipt as appropriate, not an edit,
  re-signing, migration or backfill of an old record.
- Old valid symbol-operator programs remain byte-identical. Proof versions 1
  and 2, canonicalization, signed fields, issuer keys/pins, trust-checkpoint
  rules and readers are unchanged. Existing readers need no upgrade for the
  emitted symbol-operator bytes. Computation agreement is not independent
  implementation, author authentication or approved distribution.
- Freeze this source version's lowering contract. A different mapping,
  precedence, value model, validation eligibility or charging rule needs a new
  explicit source version. A change in execution interpretation requires a
  separately reviewed execution profile and reader/proof support; never
  silently repurpose a retained profile.
- The reviewed CE→SE and VM launch panel now offers an unchecked
  **Use portable-compatible WLS preparation (explicit opt-in)** choice for core
  builds. It prepares and displays the exact new program before authorisation.
  Changing the choice clears review consent and attachment selection; the choice
  is fixed after a launch attempt so retries recover the same reviewed build.
  Python has no portable-source option. Local compilation/runs and all unselected
  launch callers retain legacy preparation.
- `/api/wls/builds/launch` accepts optional `sourceCompatibility` with the exact
  value `WLS-CORE-PORTABLE-SOURCE/1`. Unknown values (including null) reject;
  Python with this version rejects. The service validates the choice even before
  returning a saved retry and recompiles new launches with the selected
  preparation, comparing the exact program digest before execution.
  This field is request metadata only: receipts, signed claims, imported IR,
  historical evidence, issuer pins and proof versions are unchanged.
  No wallet, ledger, network, storage, external adapter, financial hold or
  private-data boundary is changed.

## Evidence

`scripts/wls-portable-source-compatibility.test.ts` hand-specifies expected
trees/bytes, operands, output and cycle counts for both existing core build
profiles. Expected trees do not call a production compiler/encoder/VM.
Controls include falsy scalars, operand-return semantics, mixed spelling and
precedence, skipped/evaluated failures, literal/name preservation, field/branch
review, source/import differences, unknown versions/profiles, canonicality,
portable size and resource/capability rejections.

The retained Stage 1 positive/negative vectors are unchanged; revision 1.1
updates source fingerprints and includes this prospective contract. Revision
1.0 remains in repository history. Run the Stage 1 manifest check, both
compatibility and retained replay/proof suites, TypeScript and the full
database-free regression build. Shared implementation agreement is not an
independently authored interpreter or physical-device evidence.
