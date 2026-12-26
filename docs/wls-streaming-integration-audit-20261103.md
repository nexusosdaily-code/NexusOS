# WLS streaming integration audit — 3 November 2026

## Scope

This follow-on review covers the newly merged standalone
`WLS-BINARY-STREAM/1` compiler and execution interface, not the separate
locked-package integration. It supersedes the earlier audit's statement that
the streaming implementation was absent, without extending that earlier
audit's results to new code.

The runtime snapshot under review is `b623e260`; later automatically merged
implementations require their own focused verification.

The runtime compiles actual WLS source, accepts acknowledged bounded byte
chunks in source order, and uses established host-backed SHA-256. It is not a
new cryptographic algorithm and is not automatically enabled in live P2P
transfers.

## Verification weakness fixed

The native browser runner previously checked the number of returned vectors
but not their exact sizes or order. A collection of repeated small vectors
could satisfy that count and still omit larger inputs.

The runner now requires the exact independent size inventory for each profile,
as well as affirmative cancellation and pre-cancellation evidence. Independent
Node/OpenSSL digest comparisons and per-vector streaming ownership checks remain
in place.

Added 24 regression checks covering valid inventories and rejection of missing,
duplicate small, reordered, extra, incorrectly typed, cross-profile and malformed
evidence. No runtime limits, test expectations or security findings were weakened.

## Completed checks

- 226 focused tests passed across nine files for the merged runtime, retained
  binary profiles, host hashing, browser execution boundaries and P2P/Vault
  integrity behaviour.
- The 24 new inventory regression tests passed separately.
- TypeScript passed after the runner changes.
- Native streaming and retained-profile fixtures both passed on Chromium,
  Firefox and WebKit again after strengthening the runner. Each report
  contains all three requested engines in order.
- Public homepage smoke screenshot rendered successfully. Signed-in features
  and physical phones were not verified by that screenshot.
- Fresh dependency and privacy/dataflow scans reported no findings.
- Static analysis completed with four medium findings and no high/critical
  findings. These are the same three Git-format SHA-1 calculations and the
  server-generated session-cookie flow reviewed in
  `wls-hashing-audit-20261103.md`; findings remain unsuppressed.

## Broader validation

The release build was started against the merged streaming snapshot before the
new inventory-test file was added. Its result must be distinguished from the
separate verification of the runner fix; do not describe its test count as
including the new 24 checks.

`npm run build` completed successfully:

- 286 test files / 12,020 tests passed.
- Four existing conditional files / 51 tests were skipped, not counted as passes.
- Client and server compilation passed.
- Generated WLS library and dependency-page consistency checks passed.
- Entry and React vendor bundle budgets passed.
- Wave Vault navigation, critical module preloads and startup-safety checks passed.

The 24 new inventory tests passed separately, so the completed build's regression
count must not be inflated by adding them to its reported total. Existing
third-party annotation and large Unicode-chunk warnings did not fail the build.
This is release-build validation, not a claim that the separate `test:all`
workflow, every Python test or physical-device suite was rerun.

## Remaining boundaries

Maximum-size memory-budget evidence, cross-job cancellation verification and
locked-package integration have separate work underway. This report does not
claim those checks are completed. Global concurrent-job admission, physical
memory erasure, physical mobile compatibility and transfer-speed improvements
are not established by this review.

No merge, publishing action, wallet change, funded test or participant-data
access was initiated by this review.
