# Tests for the WavelengthScript thesis (Zenodo 10.5281/zenodo.25449294)

A small, self-contained copy of the files needed to run part of the thesis tests
and its benchmark. Needs Node.js 22.

```sh
npm ci
npm test
npm run benchmark
```

## What is here

This is the **current code (24 December 2026)**. The project has changed since
the thesis was published on 20 December, so test counts and timings may differ.

| Thesis item | Files |
|---|---|
| Character to wavelength map | `wls-source-characters.test.ts`, `source-character-map-panel.test.tsx` |
| Signed receipt checks | `chain-receipt-proof.test.ts`, `finance-wls-proof.test.ts`, `wls-strict-import-verifier-workers.test.ts` |
| Stage 1 language vectors | `wls-stage1-conformance.test.ts` and related tests |
| Chapter 5 benchmark | `benchmark-wls.ts` |

Result in our own workspace: 8 test files, 330 tests, all passed. The GitHub
check "Thesis tests" reports the result on a fresh machine.

## What is not here

These need the whole application and are **not** covered by this folder:

- the full publish test suite
- the Stage 0 source inventory tests
- `conversion-route-safety.test.ts`
- the 18-suite language regression run and the browser (Chromium, Firefox, WebKit) runs

The fuller source is on the branch
[sync/full-workspace-20261224](https://github.com/nexusosdaily-code/NexusOS/tree/sync/full-workspace-20261224),
which has **not** yet passed all its checks.

Founded and directed by Te Rata Pou; code and tests prepared in collaboration
with Replit Agent. Not independently reviewed. Passing these tests does not
validate any scientific claim.
