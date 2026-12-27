# Publish build moved to "tests in the audit only": audit and timing (2026-12-28 Perth)

    **Where these results came from: a test machine** (development workspace). They are not live website tests. Not yet published.

    ## Why
    Replit Support confirmed a publish build is stopped at 10 minutes. Our build reran the release tests; one publish attempt was stopped for this.

    ## Change (founder approved)
    The publish build no longer reruns tests. It stops unless a stamp, written only by a fully passed no-skip audit, matches the source files. No test was deleted. Tests no longer run on the publishing machine.

    This code is **not** in this repository yet: it depends on the no-skip audit runner, which this branch's older layout does not have.

    ## Results
    - `npm run test:no-skips`: 5 reports, 20,447 tests, **0 failed, 0 never ran**.
    - `npm run build:publish` after the audit: passed in 20 seconds on this machine. Publishing also installs packages and builds two other apps; hosted time is not yet measured.
    - A fresh clone of the workspace produced the same fingerprint as the working copy (2,745 files).
    - Dependency and static scans: no findings. Privacy scan: 35 critical findings, all in test files, and 8 low.
    - Development record check: passed; it still reports Stage 2 BLOCKED.
    