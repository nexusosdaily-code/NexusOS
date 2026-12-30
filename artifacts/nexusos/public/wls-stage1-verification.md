# Stage 1 reference baseline verification

## Stage 1 re-acceptance after the finance proof kind

29 November 2026 (Australia/Perth; run timestamps are UTC). The portable proof
reader gained the additive address-only `finance` proof kind used by internal
finance and service-fee receipts, and, merged alongside it, the additive
address-only `receipt` proof kind for external funding and verified Lightning
receipts. Because that source file is fingerprinted by
the reference manifest, the founder approved re-accepting Stage 1 rather than
silently rebaselining it.

- Retained corpus unchanged: 93 positives and 29 rejections, with the same
  program bytes, results, digests and cycles. Only source fingerprints changed.
  New manifest SHA-256 `3d66e7e538affef30f9b705ef09b9633f5aaf6c07b163b7844c0491a3e7864a7`.
- Native reference run 2026-11-29T08:21:38Z–08:22:29Z passed in Chromium
  155.0.8059.79, Firefox 157.0 and WebKit 27.2.
- Native supplement run 2026-11-29T08:22:30Z–08:23:12Z passed 454 assertions
  per engine.
- The 17 language suites passed 3,010 tests.
- The new acceptance record keeps a pointer to the 28 November record. The
  release build was not rerun for this re-acceptance; it is not claimed.
- Stage 0 was refreshed at the same time: four new route reviews (fee quote,
  public receipt lookup, participant proof/block-link export, recipient wallet
  lookup) and one module assessment. Stage 2 readiness is unchanged.

## Founder-accepted Stage 1 closure

28 November 2026. The founder confirmed that the prerequisite had been met to
conclude **Stage 1 — pin WLS semantics and conformance** for Stage 2.
This accepts the disclosed WLS-CORE/1, WLS-CORE-LAUNCH/2 and WLS-PY/1
reference-contract scope and evidence, not an independently maintained
interpreter, new physical-device support, whole-project migration or complete
trustlessness.

`shared/wls-stage1-acceptance.json` and its matching public download preserve
the decision, dated browser/regression evidence and exact reviewed source
fingerprints. The acceptance validator pins the entire reviewed record; the
readiness gate additionally checks current source and the retained reference.
Missing, edited or stale evidence remains blocked. This explicit closure
supersedes the pending-acceptance statements in the dated development history
below. The retained 1.2 semantics, exact vectors and proof meanings are unchanged.

The final closure regression passed **3,024 tests across 18 files, with no
failures or skips**. This includes the previously disclosed 3,010-test language
regression plus 14 acceptance-record controls. A fresh supplementary native
run passed all **454 assertions in each of Chromium, Firefox and WebKit**.
The unchanged retained 93-positive/29-rejection native corpus remains valid.

The Stage 0 source catalog is refreshed for the accepted closure maintenance
tooling. Its original accepted catalog digest is retained in the inventory's
acceptance provenance. Inventory scope, registration reviews, capability
assessments and the approved device/resource baseline are unchanged.

Stage 2 prerequisites are met; Stage 2 implementation, publication, GitHub merge
and financial-authority changes have not been undertaken by this closure.

## Expanded Stage 1 implementation and acceptance checks

28 November 2026. The source grammar is now supplement 0.2, with the detailed
grammar/operation and import/resource matrix in `docs/wls-stage1-coverage.md`.
This section supersedes the first-implementation gap list below; older results
remain dated history.

- All **112 positive supplementary vectors** have independently authored exact
  instruction bytes and charged-cycle totals. These were not captured from
  compiler/VM output. The retained 93-positive/29-rejection 1.2 corpus is unchanged.
- The expanded supplement passed **454 assertions in each native browser**:
  Chromium 155.0.8059.79, Firefox 157.0 and WebKit 27.2. Its report pins the
  grammar, matrix, all specimen/harness/acceptance-test sources and retained
  baseline digest. The retained 122-vector native baseline also passed all three.
- The final focused language/import/proof, malformed-opcode, browser-harness,
  inventory/disclosure and acceptance-control run passed **3,010 tests across
  17 files**, with no failed or skipped tests. Python regressions include
  isolated CPython comparisons; those do not turn WLS-PY into general Python.
- A broader WLS maintenance run passed 950 of 951 tests; the inventory command
  test exceeded its unchanged five-second deadline under concurrent work.
  Its separate rerun and final serialized language regression passed. That
  broader failed attempt is not described as an all-green run.
- Boundary evidence distinguishes actual execution from structural admission:
  proof limits are tested through the real parser up to issuer lookup, without
  pretending an unknown issuer or repeated synthetic chain was authenticated.
- A native attempt during fixture editing correctly failed for source/rule-ID
  drift. Final reports are fresh, complete runs; the failed attempt was retained.
- `scripts/test-wls-stage1-acceptance.mjs` requires matching current source pins,
  exact complete rule IDs and counts, all three named engines, the retained
  baseline digest, every required regression file and no failed/skipped tests.
  Its status is **reference-checks-passed**, not automatic owner acceptance.

The local release build subsequently passed: **13,280 tests passed, 67 tests
were skipped by the existing release configuration**; 412 files passed and
four were skipped. Those skipped tests are not claimed as verified. The
separate focused 3,010-test language regression had no skipped tests. Production
client/server packaging, unchanged entry/React bundle limits, Wave Vault
navigation, required preloads and the no-historical-balance-repairs startup
check all passed. Type checks and disclosure/source-fingerprint checks passed.
This builds release artifacts locally; it does not publish them.

The remaining formal step is the recorded acceptance decision. The existing
Stage 0–1 gate is intentionally not bypassed or changed to mistake this
reference-check candidate for final acceptance.
Stage 2 has not begun. There was no website publication, GitHub merge,
financial operation, new execution authority, authenticated-distribution claim
or physical-device certification.

## First Stage 1 implementation supplement

28 November 2026. Stage 0 is complete and its inventory scope/exclusions are
founder accepted. Stage 1 development has begun against the six agreed
requirements. Older incomplete-Stage-0 statements below are dated history, not
the current status.

- A working source-reviewed grammar and retained/prospective contract map is
  recorded in `docs/wls-stage1-grammar.md`.
- The separately authored rule specimens add **205 assertions** covering core
  and Python entry behavior, rejection phases, source/replay agreement, core
  source UTF-8 budgets and prospective strict-import controls. These supplement
  rather than replace the retained 93 positive/29 rejection byte/cycle vectors.
- Node passed the supplement and existing conformance, strict-import and
  source-compatibility suites: **294 tests across four files**.
- A native three-engine supplement passed all **205 assertions per engine**:
  Chromium **155.0.8059.79**, Firefox **157.0**, WebKit **27.2**. The local report
  is `generated-artifacts/wls-stage1/rule-results.json`, with actual timestamps,
  source fingerprints, baseline digest and per-engine assertion IDs.
- The fixture pretransforms its synthetic module graph before admitting browser
  requests. Initial cold Chromium runs timed out and were retained as failed
  attempts, not counted as passes. The corrected fixture then completed real
  page execution in all three engines; no application runtime was changed.
- The Node type check passed. No full release build or new physical-device,
  independently authored implementation, production or GitHub result is
  claimed by this supplement.

This is the first implementation unit, not Stage 1 acceptance. The complete
production/operation matrix, independently specified exact byte/cycle
expectations for additional vectors, remaining resource/import boundaries and
final combined regression and acceptance remain open. Stage 2 remains blocked.

## Current reference baseline 1.2

28 November 2026 (Australia/Perth; native run timestamps below are UTC).
This supplements, rather than rewrites, the original 1.0 observations below.
It is workspace evidence, not production publication or full Stage 0–1 closure.

- Corpus: **93 positive and 29 phase-specific rejection assertions**. All
  earlier vector IDs, program bytes, results, digests, cycles and rejection
  assertions were retained unchanged. Added cases cover further arithmetic,
  comparisons, both boolean edges, assignment, branch/function control flow,
  records, pure helpers, top-level output/return and rejected non-collection
  loops. Rejection IR pins the ITER/NEXT encoding without claiming a successful
  pure collection loop.
- Node: **293 checks passed** across the conformance, prospective strict import
  and source-compatibility suites. The new import contract is explicitly opt-in,
  never an automatic service/editor rollout or reinterpretation of old proofs.
- Native run: **2026-11-27T17:01:45.029Z–17:02:52.118Z**, manifest SHA-256
  `63d271e29a6f78678331bca9c4b5d2308acd9694735e83591a3d0f4ce909e2f5`.
  Chromium **155.0.8059.79**, Firefox **157.0** and WebKit **27.2** each passed
  the same **93 positives and 29 rejections**, with exact bytes, results,
  digests, cycles and failure phases checked under the network-denial fixture.
- This native result concerns the retained-profile corpus. The separate new
  strict admission contract's additional malformed-input controls were checked
  in Node; no new three-engine strict-admission claim is made.
- The prospective contract addresses non-source names, excessive parameters,
  dead unsafe literals and irrelevant/reordered shapes without tightening
  historical readers. Historical word-operator imports still reject; the
  separately selected portable source path remains the compatible correction.

Opcode representation in positive or expected-rejection IR is not complete
grammar/operation acceptance. Stage 0's remaining semantic reviews and Stage 1's
full acceptance remain explicit blockers in
[the Stage 0–1 acceptance record](wls-stage01-acceptance.md). Independent
implementation/distribution belong to Stage 2; physical affordable-device
acceptance and protected financial authority are not inferred.

## Historical baseline 1.0 verification

27 November 2026. This records workspace checks of
[reference semantics 1.0](wls-stage1-semantics.md), not publication,
independent distribution, physical-device compatibility or full Stage 1 acceptance.

## Reference environments

- Linux x64, Node.js v22.23.4, V8 12.4.254.21-node.57, OpenSSL 3.5.9.
- Native Chromium 155.0.8059.79, headless, local loopback fixture with all
  API and external requests denied.
- Isolated CPython 3.11.14 provided a separate output-only check of the seven
  positive Python-entry examples. It did not check WLS compilation or cycles.

Compiler, parser, VM, proof, mapping and test-source SHA-256 fingerprints,
the source base revision, exact source/program bytes and expected result digests
are in [the pinned assertions](../shared/wls-stage1-conformance.json).
These are workspace source observations, not production fingerprints.

## Focused results

- `npm run test:wls-stage1`: **66 tests passed**. Includes 33 pinned positive
  cases, 23 phase-specific rejections and additional resource, canonicalization,
  drift and known-incompatibility checks.
- `npm run test:browser-wls-stage1`: **33 positives and 23 rejections passed**
  in native Chromium, matching exact compiled bytes, results, SHA-256 digests
  and cycle counts. No API/external requests or unhandled page errors.
- `npm run check:development-record`: generated disclosure parity, Stage 0
  inventory drift and Stage 1 fingerprints passed.
- A separate isolated CPython check matched all seven pinned Python output
  assertions with only `print` provided as a builtin.
- The public development page was checked in Chromium at 1280px and 390px:
  Stage 1 text rendered, both downloads matched repository bytes, no section
  overflow, no uncaught page errors and no mutation requests.
- A 412px development-preview screenshot confirmed the visible Stage 1 text.
  This is an engine/viewport check, not a physical-phone test.

## Full regression build

`env -u NODE_ENV npm run build` exited **0**. The database-free release suite
passed **393 files and 13,317 tests**, retaining the existing **4 skipped files
and 67 skipped tests**; this change adds no skips or weakened limits.
Client/server packaging, bundle budgets, critical modulepreloads, Wave Vault
navigation and startup-artifact safety checks passed. Test database access stayed
on the build runner's isolated loopback-denial configuration.

This is a workspace regression result, not a deployment or real-funds test.
The optional iframe-loading diagnostics emitted by the existing DOM test
environment did not cause a test failure.

## Scope and unresolved work

No compiler, parser, runtime, receipt, proof, financial or authentication
implementation changed. Existing profiles and historical proof interpretation
were retained. Further Bluetooth work remains stopped.

The source/replay `and`/`or` difference is a passing **known-incompatibility
assertion**, not a repaired or conforming program. Broader operation/grammar
coverage, imported-IR validation parity, Firefox/WebKit checks, an independently
authored checker and authenticated distribution remain separate work. The
service-authority and affordable-device investigations remain separate too.
