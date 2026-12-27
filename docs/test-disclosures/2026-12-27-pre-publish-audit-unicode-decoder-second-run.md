# Pre-publish audit, second run after the Unicode decoder change (2026-12-27): PASSED

    **Where these results came from: a test machine** (same code as the first audit of this change). They are not live website tests.

    - `npm run test:no-skips`: 5 reports, 20,445 tests, **0 failed, 0 never ran**.
    - The first run had one failure, a crash of the Linux WebKit test browser. No code was changed between the runs. A pass does not show that the intermittent crash is fixed.
    - `npm run build:publish`, the dependency, static and privacy scans, the development record check and the database structure comparison are reported with the first run; the code has not changed since.
    - The development record still reports Stage 2 BLOCKED.
    