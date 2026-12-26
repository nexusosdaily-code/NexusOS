# Meeting the Python standard: size limit and protocol checks (2026-12-26)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: Replit workspace (base `45afde5b` plus uncommitted changes) and a fresh
GitHub copy, reported separately. Website not published. The workspace also
holds a maintenance fix that is not yet on the live site; its details are
withheld until it is live, and will be disclosed afterwards.

## Change
- Long requests that work through every character are now accepted up to
  100,000 characters (was 20,000). They pause so other requests are answered,
  and requests over 20,000 characters take turns.
- The message bus refuses unregistered agents at send time.
- The 44 protocol checks now run against WavelengthScript and TypeScript
  (`npm run test:protocol`). The old Python test file is kept.
- 300 answers from the retired service are now a permanent test.
- No encryption or signing was changed.

## Comparison run before the change (workspace)
4,000 random inputs over 10 request types, old service and replacement side by
side: no differences (timestamps and IDs ignored, decimals within one part in
10^12). Agent and message requests were not part of this run.

In a small timing run the replacement took 11 ms against 58 ms for about 2,000
characters, and 102 ms against 522 ms for about 20,000.

## Results, workspace
- Publish check (`npm run build:publish`): passed. 552 test files passed,
  4 SKIPPED; 19102 tests passed, 79 SKIPPED, 0 failed.
- Type check and development record check: passed. The record was refreshed
  with founder approval. It still reports Stage 2 BLOCKED.
- Running development server: a 90,000-character request succeeded; a
  150,000-character request was refused.
- Dependency, static-analysis and privacy scans were not rerun for this change.

## Results, fresh GitHub copy with this change
- Type check: passed.
- `npm run build`: passed. 241 test files passed, 3 SKIPPED; 9698 tests passed,
  37 SKIPPED.
- `npm run test:protocol`: 44 passed.

## Known limits
- Very large requests can still cause a brief pause.
- Not run on the live website or on real devices.
- The independent verifier does not yet check WLS-CORE-MATH/1.

Overall status: RED for publishing (skipped tests).
