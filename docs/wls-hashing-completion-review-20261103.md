# Hashing completion review — 3 November 2026

## Current qualification

The [P2P operational audit](p2p-live-integrity-audit-20261103.md) supersedes the
earlier “production transfers unchanged” scope below. The worker and negotiated
Merkle path are now connected in the workspace, but the native WebKit RTC
baseline remains a release blocker. Earlier passing counts must not be reused
as full qualification of the newest combined source.

Fresh validation of the combined code, including the five report safeguards:
managed `test:all` **315 files / 12,620 tests passed**, with five conditional
files / 59 tests skipped and all 13 chained guards passing; subsequent release
build **301 files / 12,283 tests passed**, with four conditional files / 54 tests
skipped. Locked-package and streaming-worker native gates passed all three
engines. The separately enabled normal P2P interface test passed, and Chromium
and Firefox passed real transfers through 256 MiB. These successes do not
override the separate WebKit native RTC failure or establish physical-phone
file-transfer verification.

## Earlier full validation sequence

### Source-locked streaming dependency — completed full validation

The separate local [streaming dependency](wls-streaming-package.md) now provides
an actual pinned-source push-job interface. The retained whole-buffer package,
production transfers and cryptographic implementation remain unchanged.

Fresh configured `test:all` passed **311 files / 12,569 tests**, with five
conditional files / 59 tests skipped, plus all 13 chained guards. A subsequent
fresh release build passed **297 files / 12,232 tests**, with four conditional
files / 54 tests skipped; client/server bundles, source/documentation checks,
bundle budgets, navigation, preloads and startup guards passed. Native package
execution and specific failure controls passed in all three desktop engines.
The package audit records the repaired fixture import inventories and diagnostic
scan timeout, without relabelling failed attempts as successful.

The browser measurements below are now merged; their overlapping ranges still
establish no WLS speed advantage. This package is an integrity/reuse improvement,
not a performance claim or live P2P integration.

### Combined evidence/report safeguards — audited after both merges

Fresh validation against merged snapshot `e73a7e57` passed **193 tests across
10 files**, with two existing conditional slow-lane tests skipped. This includes
the streaming benchmark tests, runtime/package conformance and release-gate
lifecycle/environment checks.

The newly merged controls verify:

- A real child exits successfully but writes valid JSON containing PASS with
  no browser results. The real parent verifier rejects that incomplete evidence,
  exits nonzero and replaces the report with FAIL.
- Native filesystem permissions deny replacement of the initial report. The
  real gate exits nonzero before attempting to launch an audit. No filesystem
  error or child result is mocked. The old file remains unchanged because it is
  unwritable; it is not evidence of a successful current gate. Consumers must
  require successful gate execution, not merely inspect an older JSON report.

The actual locked-package browser gate also passed Chromium, Firefox and WebKit;
both native corrupt-lock/missing-engine controls passed, as did TypeScript and
diff checks. No application source or production hashing path was changed.
These are focused post-merge results, not a newly rerun full regression/build.
At that earlier audit, the separate browser-performance comparison was still
in progress; it has since merged, as recorded above.

### Permission-denied follow-up — audited after merge

The formerly queued permission-denied launch regression landed at `1634b839`.
Its unchanged production gate is exercised against a real non-executable
temporary audit file. The operating system returns `EACCES`; the test requires
the old PASS to have been erased before launch, a nonzero gate exit, a FAIL
report, no successful child entry and no surviving owned process.

Fresh post-merge checks passed: **41 tests across four safeguard files**,
native Chromium/Firefox/WebKit locked-package execution, both native failure
controls and TypeScript. This closes the specific queued exclusion recorded
below. It is focused post-merge evidence, not a new full regression/build run.

The next measured development is the executable
[matched-work streaming benchmark](wls-streaming-benchmark.md). It runs actual
WLS compilation/execution and established host SHA-256 implementations, without
changing production transfers or claiming new cryptography.

### Earlier full regression and release build

Validation completed against commit `e64b561628b83ba9d3bc95dcc2ae01366f8d7824`
plus the test-harness corrections below. Application source remained unchanged
throughout this sequence:

- Configured **`test:all`: finished successfully**, with **308 files / 12,468
  tests passed**, five conditional files / 58 tests skipped. All 13 chained
  guards passed. Database tests used disposable socket-only PostgreSQL.
- Fresh **`npm run build`: exit 0**, with **294 files / 12,131 tests passed**,
  four conditional files / 53 tests skipped. Client/server bundles, generated
  library checks, bundle budgets, navigation, preloads and startup guards passed.
- **26 native validation stages passed**, combining the initial successful
  stages with corrected reruns of the three collection editors and live-video
  suite. No failed run was relabelled successful.
- Chromium, Firefox and WebKit passed locked-binary execution, native negative
  controls, service-worker controls, locked collection packages, fixed-point
  parity, collection editing, all 106 dependency APIs in ordinary and locked
  workers, fitted preprocessing, maximum-size streaming and retained binary
  profiles, and hashing-worker checks.
- P2P/wallet safety fixtures: **233/233 passed**. Wave Vault's native gate
  reported **PASS**. Independent-process native live-video fixtures:
  **48/48 passed**, with zero skips.
- TypeScript and whitespace/diff validation passed after the harness fixes.
  The public homepage rendered; this is not signed-in UI verification.

### Harness faults found and corrected

The native editor tests still assumed two keyboard stops and only four example
groups. The documentation link introduced another valid stop, and releases
0.10.0–0.40.0 introduced additional groups. Tests now assert both links in exact
keyboard order and compare the entire version/group inventory and later option
labels against independent canonical fixture files. Existing keyboard execution,
layout and isolation assertions remain intact. All three engines passed the
corrected tests.

The repeat-reconnect fixture could proceed before its replacement peer existed.
The installed Playwright `waitForFunction` implementation treats an async
predicate's Promise as truthy without repolling its resolved false value.
Nine native media probes now use test-process polling of awaited page results,
requiring an actual `true`. A native negative control requires an always-false
predicate to fail and a delayed predicate to be polled until its third attempt.
The full live-video suite then passed, including repeat reconnect, decoded
audio/video and access revalidation.

These corrections change verification code only. Full regression and release
build results precede those harness corrections; the corrected native suites and
TypeScript were checked afterwards. No application implementation changed or
assertion was disabled to obtain these results.

Evidence is retained locally under `generated-artifacts/final-validation/`,
with full command logs for the regression workflow and release build. These
results did not cover the then-queued permission-denied launch follow-up, which
had not merged into that checked commit. Its later focused validation and that
of the other evidence/report safeguards are recorded above. A later code merge
requires its own applicable validation. No GitHub push, merge or publication
was performed as part of this validation.

## Status: combined-workspace hashing gate passed

The previously pending integrations have landed. Fresh validation covers merged
snapshot `a9d449b1`, including cancellation isolation, source-locked binary
packages, maximum-size report validation and full-allowance multi-input hashing,
plus the report-fixture correction described below.

### Combined results

- **Fresh `npm run build`: passed**, including **290 passing files / 12,094
  passing tests**. Four conditional files / 53 tests were skipped in the release
  lane. The maximum-size and multi-input slow-lane checks were explicitly enabled
  and passed separately; skipped checks are not counted as passes.
- **TypeScript: passed** after the fixture correction.
- The focused runtime/package/transfer run passed its 13 other files. Its report
  suite initially failed nine tests because it lacked newly required fields.
  After correction, that suite passed all **15 tests**, including four added
  corruption cases. The fresh full build then passed the combined regression.
- **Native Chromium, Firefox and WebKit: passed** all four merged-workspace
  audit commands: maximum-size/multi-input streaming and cancellation isolation,
  retained binary profiles, pinned-lock package execution, and hashing workers.
- Every engine processed the 256 MiB single input and both 256 MiB multi-input
  RETURN choices against independent Node/OpenSSL digests. Per-job peak logical
  chunk ownership remained 64 KiB, with no retained chunk or active hash at exit.
- Existing worker audits completed 19 jobs per engine and reported zero workers
  before context closure.
- Client/server compilation, generated source/guide consistency, bundle budgets,
  Wave Vault navigation, critical preloads and startup-safety checks passed.
- Public homepage screenshot rendered. This is not signed-in UI verification.
- Fresh dependency and privacy/dataflow scans reported zero findings. Static
  analysis completed with the same four reviewed medium findings, no high or
  critical findings. The Git-format SHA-1 calculations and server-generated
  cookie flow remain documented and unsuppressed.

### Merge regression resolved

The real browser runner correctly required multi-input and cancellation-isolation
evidence introduced by the incoming changes. Its older synthetic host fixture
omitted those fields, causing nine report tests to fail before reaching their
intended assertions.

The fixture now includes the full evidence contract and independently computed
SHA-256 digests. Existing corruption checks and runner assertions were retained.
New cases reject incomplete multi-input inventory, an incorrect multi-input
digest, a wrong intermediate byte total and missing isolation evidence.
No runtime guard was removed, no test was disabled and no placeholder runtime
implementation was substituted.

This clears the specific combined hashing regression/release-build gate. It is
not an independent security certification, whole-ecosystem privacy approval,
physical-mobile verification, or a run of the entire Python suite.

### Full `test:all` follow-up — completed

The separate configured `test:all` workflow was rerun to completion against
merged snapshot `1c10fd9b` plus the isolated-runner changes. Its recorded state
is **finished**, not failed:

- **306 files / 12,456 tests passed**; five conditional files / 58 tests skipped.
  No existing tests were deleted or disabled by this fix.
- All **13 chained guards passed**, including TypeScript, handler wiring, the
  eviction guards, channel counts and the generated server startup-safety check.
- The four previously failing browser-compiler rejection tests passed.
- Database suites ran against real disposable PostgreSQL fixtures, not the
  application database. The full-suite fixture used UTF-8, a unique Unix socket
  and no TCP listener. Application credentials were excluded from both the
  fixture server and the Vitest child environment.
- Five runner regressions passed: chained-command existence, environment and
  connection isolation, cleanup on success/failure, failure exit preservation,
  and refusal to run in production or publishing.
- The first full attempt passed its tests but stopped at an incorrectly named
  chained guard introduced during the runner update. That command was corrected,
  exact script-name validation was added, and the complete workflow was rerun
  successfully rather than treating the partial attempt as a pass.

The earlier statement that the separate workflow had not been rerun is now
superseded. This follow-up did not rerun the earlier release build or claim
coverage for conditional suites that were not enabled.

### Subsequent merged browser safeguards — verified

At merged snapshot `a07a35f1`, the lifecycle, environment, gate and GitHub
safeguard suites passed **37 tests across four files**, and TypeScript passed.
The real locked-binary gate passed Chromium, Firefox and WebKit. Both native
failure controls passed by requiring a nonzero audit exit and replacement of a
stale PASS with FAIL.

The new lifecycle tests cover a valid control, timeout, SIGTERM and SIGKILL;
environment tests cover both host-library evaluation and browser launch options
using synthetic canaries. See `wls-locked-binary-browser-gate.md` for the
distinction between process stand-ins, environment inspection and real native
browser execution.

The full `test:all` result above remains evidence for its earlier stated
snapshot. These later merges received focused and native-browser verification;
this section does not relabel the earlier full run as a new one.

## Earlier staged verification — historical evidence

The sections below retain the earlier per-snapshot results. Their candidate/main
distinction describes that earlier stage; the pending integration is superseded
by the combined results above.

## Maximum-size streaming — verified in main workspace

- Explicit slow-lane unit run: **69 tests passed**, including the real maximum
  input test and 24 browser-evidence inventory regressions.
- `--stream --max-stream` native browser run: **Chromium, Firefox and WebKit
  passed**.
- Each browser consumed exactly **268,435,456 bytes**, in **4,096 acknowledged
  chunks**, and matched the independent Node/OpenSSL SHA-256 oracle.
- Peak owned chunk bytes: **65,536**; final owned bytes: **zero**; final active
  hash: **false**; final state: **completed**.

This verifies logical chunk ownership and lifecycle. It is not a measurement of
total JavaScript heap, browser RSS, producer memory, garbage-collector timing or
global concurrent-job memory admission.

Evidence: `generated-artifacts/wls-binary-stream-max/browser.json`.

## Independent concurrent cancellation — candidate verified

Candidate snapshot: `2f4db662`.

- **48 tests passed** in an isolated temporary copy of that candidate.
- Native Chromium, Firefox and WebKit passed its concurrent-cancellation fixture.
- Reviewed checks cover both job admission orders, idle and pending cancellation,
  a surviving independent digest, cleanup ownership, caller-buffer preservation
  and recovery after late cleanup of older jobs.

This is not a claim that these candidate changes have already landed in main.
The separate host-failure-isolation and later-input cancellation scenarios
remain distinct follow-ups, not evidence inferred from cancellation alone.

Evidence copied to
`generated-artifacts/wls-cancellation-candidate/browser.json`.

## Locked binary package — candidate verified; main integration pending

Candidate snapshot: `e23242fa`, overlaid onto an isolated copy of the current
main shared code for package/distribution testing.

- **1,044 tests passed** across package behaviour, relocated offline source and
  ESM/CommonJS distribution, retained releases and generator checks.
- Added `scripts/audit-wls-locked-binary-browser.ts` and its isolated fixture.
  Both are ready for use after the package changes land.
- The new native audit passed Chromium, Firefox and WebKit against the candidate.
- Unlike a direct hash-helper test, this fixture verifies a pinned package lock
  and executes `binary.sha256` through the actual locked-package API.
- Eleven ordered sizes are compared with independent Node/OpenSSL SHA-256,
  including padding boundaries, offset views and the retained profile's maximum
  convenience-input size.
- Six negative checks reject changed manifest bytes, changed source hashes,
  unsupported dependency versions, undeclared programs, implicit text inputs and
  oversized values. An independent known-answer call verifies recovery afterward.
- Workspace TypeScript checks passed with the new audit scripts present.
- The isolated package candidate also passed the application TypeScript check
  after restoring the unchanged root build-configuration dependencies omitted
  from the temporary source copy. No product imports or checks were weakened.

The packaged dependency is retained **WLS-BINARY/1**. The separate
**WLS-BINARY-STREAM/1** execution contract is not silently substituted into that
package or granted I/O capabilities.

Evidence copied to
`generated-artifacts/wls-locked-binary-candidate/browser.json`.

## Commands

```sh
WNSP_BINARY_STREAM_MAX_TEST=1 WNSP_PUBLISH_BUILD=1 \
DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  server/wls-binary-stream.test.ts server/wls-binary-evidence.test.ts --maxWorkers=1
node_modules/.bin/node --import tsx scripts/test-browser-wls-binary.ts --stream --max-stream

# Requires the locked-package implementation, not only this new audit script:
node_modules/.bin/node --import tsx scripts/audit-wls-locked-binary-browser.ts
```

## Final gate — completed

The earlier workspace-merge blocker has cleared. The combined validation at the
top of this report was performed after the actual merges, rather than inferred
from the earlier isolated candidate results.

No GitHub action, publishing action, wallet operation or live-transfer change
was initiated by this review.
