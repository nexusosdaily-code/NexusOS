# Pre-publish audit after the Unicode decoder change (2026-12-27): NOT PASSED

    **Where these results came from: a test machine** (development workspace, local commit `5d503f22` plus the decoder change and refreshed development record, not yet committed there). They are not live website tests. Nothing was published.

    ## Results

    - `npm run test:no-skips`: 5 reports, 20,445 tests, **1 failed**, 0 never ran.
    - The failure: the Linux WebKit test browser crashed ("Target crashed") in the live-video case "resumes private 'video' call and restores 'muted' broadcast sound". This matches the engine crash recorded on 2026-12-26. It was not retried, skipped or changed.
    - `npm run build:publish`: passed; 19,119 passed, 79 skipped in that step, which leaves optional tests off.
    - Development record check: passed after a founder-approved fingerprint-only refresh. It still reports Stage 2 BLOCKED. This supersedes the earlier failed record check.
    - Dependency and static scans: no findings. Privacy scan: 35 critical findings, all in test files, and 8 low.
    - Development and live databases: same 1,583 column rows apart from how some default values are written.

    A failed test means this audit is not a green light.
    
    ## Founder ruling (2026-12-27)

    The founder ruled that this failure is in the pretend test browser only, not the live website, and does not block publishing. The test result stays recorded as failed; the audit did not pass cleanly.

    Today's live tests on a real phone (a public broadcast and a Unicode round trip) passed on the previously published code. They did not include the private video call case that failed here, or the unpublished decoder change.
    