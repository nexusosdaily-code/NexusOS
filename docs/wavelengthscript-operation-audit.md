# WavelengthScript operational audit — 2026-11-02

## Scope and result

The current merged dependency/learner implementation was reviewed alongside
the complete database-free server/client regression build, Python suite,
conversion/dependency audits, native numerical checks, static repository gates
and fresh automated security scans.

**Result:** one confirmed integration regression was fixed. All checks listed
below completed successfully after the fix. No assertions were removed, new
skips introduced, VM budgets raised or placeholder execution paths added.

## Fault fixed

The learner's new frozen per-assignment snapshots were present in its actual
WLS output and exact Fraction reference, but absent from the browser evidence
projection. The positive verdict regression test consequently failed.

The browser adapter now:

- Includes the actual returned snapshots in every training result.
- Checks that the snapshot array and each record are frozen.
- Compares every intermediate weight/bias with the independent reference.

A new regression corrupts an intermediate weight while preserving the final
model. It must fail the Fraction comparison even when the Node baseline has
the same corruption. No expected fields were discarded to restore a pass.

## Completed verification

| Check | Observed result |
| --- | --- |
| Full `npm run build` | PASS |
| Server/client regression | 11,442 passed; 51 unchanged conditional skips |
| Regression files | 275 passed; four existing skipped files |
| Full isolated Python suite | 399 passed; no skips |
| Focused numerical/verdict tests | 228 passed |
| Project and supplemental strict TypeScript | PASS |
| Conversion pipeline audit | 13 passed |
| Integer-vector audit | 17 passed |
| Integer-learner audit | 13 passed |
| Decimal fixed-point audit | 25 passed; 413 numerical fixtures |
| Integer-unit fixed-point audit | 1,683 comparisons; overflow/zero rejection checks pass |
| Fractional-learner audit | 26 passed; all 828 parameter assignments compared |
| Native Chromium / Firefox / WebKit fractional suite | All PASS |
| Separate native Chromium fixed-point evidence suite | 413 fixtures PASS |
| Additional static repository checks | All 11 PASS |
| Client/server bundling and startup safety | PASS |
| Wave Vault navigation and critical modulepreloads | PASS |

The native matrix covers 413 fixed-point fixtures, 39 training-to-evaluation
pipelines, 31 additional evaluation batches, 20 invalid-input controls and four
incorrect-program controls **per engine**. Results match both isolated CPython
Fraction arithmetic and Node execution. Normal runs record zero forbidden
requests, zero sentinel arrivals and zero page errors.

With the snapshot extension enabled, observed maxima are 1,242 cycles,
774 compiled instructions and 33,809 source characters, within unchanged
2,048 / 2,048 / 65,536 limits.

## Security review

- **Dependency audit:** zero known vulnerabilities at every severity.
- **Static scan:** four existing medium alerts; no new findings after the fix.
- **Privacy/dataflow scan:** one existing low alert; no new findings after the fix.
- No critical or high findings were reported by these scanners.

The existing alerts were reviewed without suppressing them:

1. Three SHA-1 alerts concern Git-compatible blob object IDs in export checks
   and their isolation fixture. These are format-compatibility checks, not a
   claim of collision-resistant authentication. Blindly changing their algorithm
   would break Git object comparison; stronger provenance requires a separate
   explicit contract.
2. The founder-session cookie alert follows request metadata into session
   creation. The cookie receives a newly generated server-side signed random
   token, not an adopted request cookie/body token. The reviewed path did not
   show the reported fixation mechanism.
3. The low Python alert concerns printing a synthetic **energy budget in
   joules** in the `__main__` demonstration. It is not an observed participant
   financial balance or private record leak.

Automated scans and this targeted review are not a complete security
certification or proof of operator-inaccessible privacy.

## Performance and operational safeguards

Existing pure local CPU benchmarks completed with correctness assertions and
alternating paired execution order. For the 800-emission workload, current
median execution was **0.449 ms** for the existing fast driver versus **0.850 ms**
for the immutable stepping driver. This compares two paths in this build; it
does not claim a new optimization introduced by this audit.

The synthetic file-stream integrity/backpressure benchmark passed for 1 MiB
and 16 MiB inputs. Maximum observed queued bytes were **192 KiB**. This excludes
retained buffers and runtime overhead and is **not** total memory consumption.

Production-asset checks pass: the entry chunk is **34.0 KiB gzip against a
35 KiB limit**, and the React vendor chunk is **59.0 KiB against 70 KiB**.
Entry headroom is limited; future additions must retain lazy-loading boundaries.

These are local synthetic and artifact measurements—not mobile responsiveness,
API latency, cloud-storage throughput, network reliability or live-fund tests.
No funded queues, private files, provider operations or application workflow
restart were used for this remediation.

## Remaining limits

- The 51 conditional skips remain visible; protected database/provider paths
  were not exercised against live services.
- The Python async plugin emits one nonblocking pytest deprecation warning.
- Desktop WebKit is not physical iPhone/iPad Safari certification.
- The public IDE renders; signed-in UI paths were not verified by the screenshot.
- This audit does not establish complete network-policy fault-injection
  coverage, universal model convergence or general AI capability.

Reproduction and engine-specific host requirements are documented in
[the native numerical runner guide](../scripts/test-browser-fractional-learning.md).
Raw audit and benchmark results are retained under ignored
`generated-artifacts/` paths.
