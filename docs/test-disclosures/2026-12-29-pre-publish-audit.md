# Pre-publish audit, 2026-12-29 (Perth)

    **Where these results came from: a test machine** (development workspace), not the live website. Workspace commit cb4d68c4. Not published when this was written. That code is not in this repository's older layout.

    - No-skip audit: 5 reports, 20,386 tests, **0 failed, 0 never ran**.
    - The count is 61 lower than the 28 December audit (20,447). Some pages were removed from the website at the founder's direction; tests of those pages were taken out of the run or changed to match. The 61 were not matched one by one.
    - Type check: passed.
    - `npm run build:publish`: passed in 25 seconds on this machine. Hosted time is not measured.
    - Dependency scan: 3 alerts (low and moderate) in one library used by mobile tooling; not fixed.
    - Static scan: no findings. Privacy scan: 35 critical findings, all in test files, and 8 low.
    - Development record check: passed; it still reports Stage 2 BLOCKED.
    - Maths proofs of the chip-design simulation were **not** re-run.
    