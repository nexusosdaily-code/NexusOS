# Python service replaced with WavelengthScript (2026-12-26)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: Replit workspace (base `09b13c15` plus uncommitted changes), not a fresh
GitHub copy. Website not published. The source was added to GitHub afterwards (see the last
section). The results below are from the workspace, not from this repository.

## Change
The server now answers the former Python service's requests itself, with
calculations in a new WavelengthScript profile (WLS-CORE-MATH/1). The Python
service and the Python packages were removed. Old Python apps are kept as files
and no longer run. No encryption or signing was changed.

## Results
- Answers recorded from the old service replayed against the replacement: the
  requests it replaces matched. Text and whole numbers exact, other decimals
  within one part in 10^12. Two recorded server errors keep their status with a
  plain message.
- Publish check (`npm run build:publish`), final run with the installed Python
  packages hidden: 551 test files passed, 4 SKIPPED; 19055 tests passed,
  79 SKIPPED; build and bundle limits passed.
- Earlier publish check, before the packages were removed: 19060 passed,
  79 SKIPPED. The 5 fewer tests are old package-version checks, replaced by 2
  checks that no packages are declared.
- Development-record check: failed while source had changed, passed after the
  record refresh the founder approved for this task.
- Python protocol checks (standard library only): 44 passed. Security triage
  check: 1 passed.
- Dependency audit: before removal 3 moderate (Pillow); after removal none.
- Static analysis: no findings.
- Privacy data-flow scan: 35 critical, all in one unchanged browser test file
  using made-up test identities; 8 low.

## Behaviour differences
- Requests that process every character accept at most 20,000 characters.

## Limits
- Not run on the live website and no real devices used.
- `test:all` was not run as one command.
- GitHub checks on the first, results-only pull request (#82) covered the
  repository's code at that time, not this change.

Overall status: RED for publishing (skipped tests).

## Source added to GitHub

The change was ported onto `main` (base `2223546e`), which uses the older
folder layout (`server/`, `client/`) and lacks some newer workspace features.
Merging this does not publish the website.

### How the GitHub copy differs from the workspace
- `shared/wls-core2.ts` is included because WLS-CORE-MATH/1 depends on it and it
  was not on `main`.
- Shared files (routes, server pages, notes) keep `main`'s behaviour. Only the
  edits belonging to this change were carried over; newer access rules and video
  storage in the workspace are not part of it.
- `server/spectral-routes.test.ts` is adapted to `main`'s video and message
  routes. It does not include the workspace test's "video upload makes no
  financial writes" check, because `main`'s upload route differs.

### Not included, and why
None of these hold secrets; they are left out because `main` does not have the
files or the system they describe.
- Generated inventory records: the `shared/transaction-coverage-census.json`,
  `shared/wls-capability-*`, `shared/wls-registration-evidence.json` and
  `shared/wls-stage0-*` files, their public copies, and
  `docs/transaction-coverage-register.md` and
  `docs/wls-capability-trust-inventory.md`.
- Edits to `server/spectral-privacy.postgres.integration.test.ts`,
  `python_legacy/README.md` and notes in `replit.md`, and the removal of
  `scripts/test-python.sh`.

### Checks run on this GitHub copy before the pull request
Fresh clone of `main` with the change applied, Node 22.23.4, `npm ci`.
- First attempt: type check and build FAILED (`wls-core2.ts` missing). Fixed.
- Type check: passed.
- `npm run build`: passed. 240 test files passed, 3 SKIPPED; 9652 tests passed,
  37 SKIPPED (browser tests that are opt-in in this build). Bundle, preload and
  startup checks passed.
- New database test (`server/spectral-kernel.postgres.integration.test.ts`,
  disposable local database): 1 passed.
- Python protocol checks (standard library only): 44 passed.
- Security triage check: passed.

GitHub's own check results are on the pull request.

- Merged: https://github.com/nexusosdaily-code/NexusOS/pull/83 (all three GitHub checks passed).
