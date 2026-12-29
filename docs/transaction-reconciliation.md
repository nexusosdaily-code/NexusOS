# Practical public transaction comparison and resolution

Version `NEXUS_RECONCILIATION/1`; semantics `public-finance-host-checks/1`.
This is an additive interface over `NEXUS_TRANSACTION_INTEGRATION/1`.
It does not reinterpret historical receipts or introduce a financial WLS kernel.

## Use in Explorer, Spectral Mirror and WLS Verifier

Each page has the same labelled **Transaction reconciliation** panel and links
to the other two tools. No evidence or private identifier enters a URL.
Choose **Prepare from public financial receipts** to select an original
`.wlsfinance` receipt and a second observation downloaded through Explorer's
Financial records. This practical receipt-only mode binds the original operation,
exact financial terms/effects, authority assertion/request digest, receipt ID and
block outcome. It does not invent private source-state commitments, authority
expiry, or original request openings. The raw original saved request remains
private: only its existing committed digest identifies it publicly.

Alternatively import a prepared `.wlscompare` bundle. Integration bundles retain
the foundation's full pinned intent, plan, authority, source/result commitments,
versions, original request digest, context and original public receipt. They
add a separately supplied observation and explicit alternative history heads.
The existing foundation comparison remains an inert shadow check. A labelled
synthetic example downloads locally and is never posted as a real transaction.

All inputs must be strict public schemas, valid UTF-8 JSON, at most 256 KiB.
Missing or unknown fields are not silently stripped. Versions must match exactly;
unknown financial profiles cannot pass. The `wls-financial-execution` mode always
reports unsupported until a reviewed financial VM profile is available. Current
checks use existing exact host arithmetic and are labelled accordingly.

## Outcomes and diagnosis

- **Matched:** supported supplied-record checks passed, not financial authority.
- **Mismatch:** reproducible field or rule disagreement; reports expected and
  observed values, retained-versus-imported provenance, and next evidence/action.
- **Missing evidence:** a required receipt, retained request history or external
  confirmation is absent. No inference of non-payment is permitted.
- **Unsupported profile:** no reviewed compatible reader/execution profile.
- **Conflicting histories:** incompatible heads or different blocks at one height;
  preserve both and obtain independently authenticated history/checkpoints.

Service assertions, WLS execution, independent implementation and external
settlement are separate report fields. No majority vote establishes truth.
Receipt-only mode explicitly does not check current holds, private request
openings, live state or expiry; integration mode checks *supplied*, unauthenticated
context and exact request/receipt replay bindings. Neither authenticates history.

## Append-only cases, not financial corrections

Cases retain the original strict bundle unchanged in canonical meaning. Object
key order/whitespace may normalize; existing canonical receipt bytes and hashes
are unaffected. Each resolution includes a sequence, prior record digest,
bounded reason code, complete supporting bundle, optional separately authorised
public correction receipt UUID, and recomputed supported-check status.
There are no free-text private notes, arbitrary URLs or arbitrary proof openings.

**Acknowledge** stays unresolved and requires no support. **Receipt recovered**
or **Observation replaced** must preserve every pinned original field, including
intent/request identity, versions, authority, source/result commitments and
history heads. Only the observation may change, and the entire supported check
must pass again. Both original and replacement observations remain in the case.
An already matching case cannot be relabelled as a new evidence resolution.
An incompatible or conflicting original history cannot be voted away or replaced.

Exports are re-parsed, bounded and fully rechecked. The chain detects missing,
reordered or altered records relative to its retained root; it is not a signature,
trusted timestamp, independent anchor or proof that an operator never created a
different self-consistent case. Original evidence should be retained separately.
Public resolution records are **not authoritative financial corrections**.
A correction UUID is only an unverified reference; the checker never fetches it,
executes it, verifies its authority or claims it corrected balances.

The case is in browser memory until explicitly exported. Import the exported
case in any of the three components to resume or replay offline after the
Verifier application has been prepared/cached. This does not promise first-load
offline availability, authenticated distribution or new device compatibility.

## Safety, resources and migration

The shared engine imports public schemas/checkers only. It has no database,
provider, financial dispatcher, network, storage or callback capabilities.
Import/compare/diagnose/acknowledge cannot debit, release, retry, post, rewrite
historical evidence or confer financial authority. Existing financial writers,
holds, paused paths, conversion policy and trust roots are unchanged.

Bounds: 256 KiB entire input/case (including supporting evidence), eight
resolution entries, eight alternative history heads, 64 reported differences,
and the unchanged foundation's 12 effects/1000 replay keys. Canonical hashes
identify immutable content; no mutable or cross-user computation cache is used.
Do not cache success across changes to evidence, context, versions or resolution
lineage. Oversized cases reject rather than dropping required evidence.

The [coverage register](transaction-coverage-register.md) is the single aligned
per-family migration matrix. Its machine-readable source assigns every family
an explicit migration/release gate; discovered but untraced candidates stay
unreviewed and ineligible for a coverage claim. The
[contract](transaction-integration-contract.md) retains numeric, atomic posting,
one-shot external settlement, independence and staged performance requirements.
Mandatory verification and address-public recording apply to every family,
including indirect fees, VM children, administrative/provider/background writers.
Optional manual replay is not compliance with missing execution-time WLS gates.
No current family is universally WLS-executed or independently verified.

Run deterministic checks:
`node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server scripts/transaction-reconciliation.test.ts scripts/transaction-integration.test.ts`.
Run native browser checks:
`node_modules/.bin/node --import tsx scripts/test-browser-transaction-reconciliation.ts`.
Measure supported small bundles:
`node_modules/.bin/node --import tsx scripts/benchmark-transaction-reconciliation.ts`.
This is not the separate large-comparison stress or exact financial kernel work.

Observed isolated workspace baseline (Node v22.23.4, 2026-11-27): 100 warmed
synthetic integration-bundle checks, 5,358 bytes each, p95 **5.206 ms**;
end-minus-start heap **10,286,528 bytes**. This is not peak-memory accounting,
maximum-size stress, a guaranteed budget or physical-device evidence. Native
Chromium checks exercise desktop and 360px navigation, prepared offline replay,
malformed/oversized input, uncertain settlement, original-preserving resolution
and safe export with no API/provider writes. Firefox, WebKit and physical
affordable-device acceptance are not inferred.
