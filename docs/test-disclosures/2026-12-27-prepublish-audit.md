# Pre-publish audit: not green, one failing test (2026-12-27 Perth)

> **Test machine, not the live website.** The test results in this report came
> from our test machine, not from the live website or users' devices. A failed
> test here is not a report that the live site failed, and a pass does not prove
> how the live site behaves.

Source: Replit workspace, not a fresh GitHub copy. Website not published. The
workspace also holds a maintenance fix that is not yet on the live site; its
details are withheld until it is live.

## Audit results
- Full run, every optional test on: 20429 tests, **1 FAILED**, 0 never ran.
- Publish build (`npm run build:publish`): passed. 552 test files passed,
  4 skipped; 19103 tests passed, 79 skipped, 0 failed.
- Dependency audit: none. Static analysis: no findings. Privacy data-flow scan:
  35 critical, all in one browser test file using made-up keys; 8 low.
- Development and live database columns, indexes and constraints compared:
  they match (one constraint differs only in bracketing).
- Development record check: passed. It still reports Stage 2 BLOCKED.

## The failing test
"webkit: refreshes an already-open independent receiver after grant and
restored-page revoke", in the Linux WebKit practice browser. Run on its own it
failed 5 times in 51 runs, some with temporary logging added (removed after).
One further run failed because of a mistake in that logging and is not counted.

Observed in failing runs:
- The receiver page did get the shared file, and showed "Shared with me 1".
- It was still on the "My files" tab. In the run that logged the tap, the press
  landed on "Shared with me" but the release landed elsewhere, so the tab did
  not change.
- The test did not notice, because its next check is satisfied on either tab.

Not verified: why the release landed elsewhere, and whether a real user's tap on
a real device can be lost the same way. No test or application code was changed.

Overall status: RED for publishing (one failing test, and the publish build
leaves 79 tests out).
