# Test disclosure — second preprint code (23 December 2026)

Preprint: https://doi.org/10.5281/zenodo.25362862 (18 December 2026)

## What happened
The preprint names 13 test files and points to this repository. Only 6 of them were here when it was published; other test files and code they depend on were missing. This change adds them. It was added after the preprint came out.

## What was tested
A fresh clone of this repository at commit 28543fca with the files in this change added. Node 22. Run by Replit Agent, which also helped write the code and the preprint, so this is not an independent reproduction.

The code is the project's current version, so it differs from the 18 December state and the counts differ from the preprint (138 tests).

## Results
| Check | Result |
|---|---|
| The preprint's 13 test files | 13 passed, 177 tests passed, 0 failed, 0 skipped |
| Type check (tsc --noEmit) | passed |
| Server and client test projects, final run | 9,659 passed, **1 failed, 24 skipped**; 239 files passed, 1 failed, 3 skipped |
| `npm run build` (full publish build) | **not completed**: stopped by a time limit on this machine |
| Database, browser and other excluded test groups | **not run** |

The one failure in the final run was `server/unicode-ce.test.ts`, "matches the standalone Python reference in both directions". The same file passed 69 of 69 when run alone. We believe its 3 second time limit was exceeded under load, but that is not proven.

**Not cleared.** The founder's rule of 23 December 2026: tests may not be skipped in an audit and must all pass before anything goes live. This run does not meet that rule.

## Changes beyond adding files
- `@tanstack/react-query` raised to ~5.104.1; the added generated API client needs it.
- `lib/api-client-react` added, with path aliases.
- `server/browser-vm-security.test.ts`: the test now supplies the new functions the programming page uses, and its "too many instructions" case uses a valid instruction so that the limit is what rejects it.
- `scripts/verify_spectral_gap_cleanroom.py` added because one of the named tests runs it (needs Python 3). It is a separate checker and is not part of WavelengthScript.

## Run the preprint's tests
```bash
npm ci
npx vitest run server/wls-spectral-gap.test.ts server/wls-spectral-gap-v2.test.ts server/wls-spectral-gap-frames.test.ts server/wls-spectral-resilience.test.ts server/wls-spectral-gap-tuples.test.ts server/wls-spectral-channel.test.ts server/wls-spectral-physics.test.ts server/wls-spectral-lane-typecheck.test.ts server/wls-spectral-gap-self-verifier.test.ts server/wls-spectral-gap-bijection.test.ts server/p2p-adaptive-telemetry.test.ts client/src/__tests__/wavelength-vm-navigation.test.tsx client/src/components/p2p-integrity-controls.test.tsx
```
