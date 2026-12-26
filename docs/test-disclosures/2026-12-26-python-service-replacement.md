# Python service replaced with WavelengthScript (2026-12-26)

Source: Replit workspace (base `09b13c15` plus uncommitted changes), not a fresh
GitHub copy. Website not published. **The source for this change is not on
GitHub yet**, so these results cannot be reproduced from this repository.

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
- GitHub checks on this pull request cover the repository's current code, not
  the change described here.

Overall status: RED for publishing (skipped tests).
