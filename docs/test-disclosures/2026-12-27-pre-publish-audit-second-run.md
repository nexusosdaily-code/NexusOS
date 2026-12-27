# Pre-publish audit, second run of the day (2026-12-27)

**Test machine or live website: TEST MACHINE** (Replit workspace), apart from a
read-only comparison of database structure. The website was not published by
this audit. Workspace commit: 193ab31f2e517f839950bd03d90b1fee23b7e043.

## Results
- Full run with every optional test switched on: 5 reports, 20429 tests,
  0 failed, 0 never ran. The command's later checks also passed.
- `npm run build:publish`: passed. 19103 passed, 79 skipped in this build step,
  which leaves optional tests off; the full run above had none left unrun.
- `npm run check:development-record`: passed. The record itself still reports
  Stage 2 BLOCKED.
- Dependency scan: no findings. Static analysis: no findings.
- Privacy data-flow scan: 35 "critical", all in one test file that uses made-up
  keys; 8 low.
- Development and live database structure (columns, indexes, constraints):
  match; 15 entries differ only in how the same values are written.

## Not resolved by this run
- The earlier Linux WebKit failure (a tap just after page load is sometimes
  lost) passed this time. It failed 5 of 51 solo runs earlier, no code was
  changed, and one passing run does not show it is fixed.

## Not yet on the live site
The channel sample fix (already disclosed) and a security maintenance fix whose
details are withheld until it is live.
