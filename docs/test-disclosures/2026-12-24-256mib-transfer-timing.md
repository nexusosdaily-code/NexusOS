# 256 MiB transfer test - still RED (2026-12-24)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: workspace only (not a fresh GitHub copy), based on commit 347646fb plus two unmerged speed changes. Test limit (180 s) and file size (256 MiB) were NOT changed. Website not published.

## Test under investigation
"sends and downloads exactly 256 MiB through the ordinary P2P workspace" (opt-in browser test, sender and receiver on one 8-core machine).

| Run | Result |
|---|---|
| Unchanged code, 180 s limit | FAILED (download link not ready in time) |
| Timing run, redraw change | link ready after 406 s and 416 s |
| Timing run, redraw change, production React | 381 s |
| Timing run, both speed changes | 363 s |
| Timing run, error-repair layer switched off (experiment only) | 388 s |

Timing runs used temporary copies of the test with a longer limit, so their "passed" status does not count. The temporary copies were removed. Two early attempts at the repair-layer-off experiment were skipped (14 of 14) by a mistake in the temporary copy. Each figure is a single run, so small differences may be noise.

## Finding
Every 16 KiB piece is signed (ML-DSA-65) and verified. A Node benchmark measured about 10.3 ms to sign and 3.7 ms to verify, about 230 s for 16,384 pieces if done one after another. That alone is over the limit. Switching off the error-repair layer did not make the transfer faster.

## Checks on the two speed changes
- Type check: passed
- Four related test files: 72 of 72 passed
- P2P browser test file: 13 passed, 1 skipped (the 256 MiB test, which is still red)

The speed changes (fewer screen redraws; display-only colour data computed only when read) are not yet merged.
