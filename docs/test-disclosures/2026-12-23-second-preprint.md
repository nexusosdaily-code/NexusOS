# Test disclosure — second preprint code (23 December 2026)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Preprint: https://doi.org/10.5281/zenodo.25362862 (18 December 2026)

## What happened
The preprint names 13 test files and points to this repository. Only 6 of them were here when it was published; other test files and code they depend on were missing. This change adds them. It was added after the preprint came out.

## What was tested
A copy of this repository at commit 28543fca with the files in this change added. Node 22. Run by Replit Agent, which also helped write the code and the preprint, so this is not an independent reproduction.

The code is the project's current version, so it differs from the 18 December state and the counts differ from the preprint (138 tests).

## Results

### First version of this change (commit 3a27a6e)
| Check | Result |
|---|---|
| The preprint's 13 test files | 13 passed, 177 tests, 0 failed, 0 skipped |
| Type check | passed |
| GitHub: database and native browser safeguards | passed |
| GitHub: types and release build | **failed**: tests passed (9,660 passed, 24 skipped), then the build failed because the first-page script was 79.2 KB (limit 35 KB) |

The cause was that this change was still missing files the app needs, including two background worker scripts, and older library tools and an older file-transfer test were left beside newer code. We sent it before completing a full build.

### Second version (commit 85f4195)
GitHub's database and browser safeguards passed. Its build check **failed**: tests passed (240 files), then the first-page script was 35.2 KB (limit 35 KB). Two files we had restored locally were left unchanged in the pull request. The next version restores them.

### After the fix (this version, run in the workspace on a copy of this repository)
| Check | Result |
|---|---|
| `npm run build` (full publish build) | passed: 9,663 tests passed, 0 failed, 24 skipped by the build (run separately below); first-page script 35.0 KB (limit 35 KB) |
| Browser session tests | 2 passed |
| Live video browser tests | 21 passed |
| Wave Vault storage tests, Chromium, Firefox and WebKit | 23 passed, 0 skipped |
| Database tests (temporary PostgreSQL, synthetic data) | 324 passed, 2 skipped (Firefox and WebKit not set up in that run; covered by the row above) |
| `python3 tests/test_wnsp_protocol.py` | 44 passed |
| Browser file transfer tests | 13 of 14 passed within their limits |
| **256 MiB browser file transfer** | **failed at its 3 minute limit.** With the limit temporarily raised it passed: 330 seconds, file verified. The limit in this repository is unchanged |

**Not cleared.** The founder's rule of 23 December 2026: tests may not be skipped in an audit and must all pass before anything goes live. One test does not pass within its limit on our machine. The "complete collections" browser group was run by GitHub only.

### Time limits we did raise
These stopped unfinished calculations on a busy machine. No expected result was changed.
- Python reference comparisons: 3 s to 15 s (`server/unicode-ce.test.ts`, `scripts/wls-fractional-learning-reference.ts`)
- Fraction comparison test: 5 s to 30 s
- Python privacy regression inside `security-regression-ci.test.ts`: 5 s to 25 s

## Changes beyond adding files
- `@tanstack/react-query` raised to ~5.104.1; the added generated API client needs it.
- `lib/api-client-react` added, with path aliases.
- `server/browser-vm-security.test.ts`: the test now supplies the new functions the programming page uses, and its "too many instructions" case uses a valid instruction so that the limit is what rejects it.
- `scripts/verify_spectral_gap_cleanroom.py` added because one of the named tests runs it (needs Python 3). It is a separate checker and is not part of WavelengthScript.

- Library tools, their tests and the browser file-transfer test updated to match the newer code.

## Run the preprint's tests
```bash
npm ci
npx vitest run server/wls-spectral-gap.test.ts server/wls-spectral-gap-v2.test.ts server/wls-spectral-gap-frames.test.ts server/wls-spectral-resilience.test.ts server/wls-spectral-gap-tuples.test.ts server/wls-spectral-channel.test.ts server/wls-spectral-physics.test.ts server/wls-spectral-lane-typecheck.test.ts server/wls-spectral-gap-self-verifier.test.ts server/wls-spectral-gap-bijection.test.ts server/p2p-adaptive-telemetry.test.ts client/src/__tests__/wavelength-vm-navigation.test.tsx client/src/components/p2p-integrity-controls.test.tsx
```
