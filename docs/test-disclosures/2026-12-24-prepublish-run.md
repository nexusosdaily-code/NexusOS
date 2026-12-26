# Pre-publish check run (2026-12-24)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: Replit workspace, not a fresh GitHub copy. Website not published.

The tested workspace includes a security maintenance fix that is not yet on GitHub or the live site. Its details are withheld until the fix is live, and will be disclosed afterwards.

## Results
- Full suite (npm run test:all): 19977 passed, 0 failed, 93 SKIPPED; 582 test files passed, 5 skipped. All later checks in the command passed.
- P2P browser file with the 256 MiB test enabled: 14 of 14 passed.
- Publish build (npm run build:publish): passed; its test stage had 19053 passed, 79 skipped, 0 failed.
- Development record check: passed. It still reports Stage 2 BLOCKED (2 blocker categories).
- Dependency audit: 0 critical, 0 high, 3 moderate. Static analysis: no findings. Privacy data-flow scan outside test files: 4 low findings.
- File records were refreshed with founder approval before this run.

Overall status: RED under the no-skipped-tests rule.
