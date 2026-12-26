# Full no-skip run passed; intermittent Safari-engine crash still open (2026-12-26)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.
>
> The crash described below happened in a practice browser used only for
> testing. It is not part of the website.

Source: Replit workspace only (commit e34226ce plus refreshed development record
files), Node 22.23.4. These results were NOT produced from a fresh GitHub copy.
Website not published. The workspace also holds a maintenance fix that is not
yet on the live site; its details are withheld until it is live.

Follows `2026-12-26-full-run-no-skips.md`, which reported 9 failures.

## Runs in between
- Browser test files alone, both engines: 71 passed, 0 failed.
- Full run: 20429 tests, **5 FAILED**, 0 never ran. Three were development record
  drift (the test runner was edited after the record was refreshed) and two were
  Safari-engine (WebKit) live-video page crashes. Later checks did not run.
- After refreshing the record (founder approved), the 3 record test files:
  61 of 61 passed.

## Latest full run (`npm run test:no-skips`)
- **20429 tests in 5 reports: 0 failed, 0 never ran.** The checks after the
  tests in `npm run test:all` ran and the command exited successfully.
- Security scans were not rerun after this run.

## Open warning: intermittent crash, NOT fixed
The WebKit live-video cases crashed in some runs: 1 of 6 repeats, then on the
9th run of a second series. A crash dump from the second series shows a
segmentation fault in the test browser's page process (WPEWebProcess), with the
top frames in the system C library and GStreamer 1.26.0. Symbols were not
available, so the root cause is not established. This is the Linux test browser,
not Safari on an iPhone or iPad, which was not tested. A passing run does not
show the crash is gone.

## What changed and what is not runnable here
The test runner files are copied as text in `2026-12-26-no-skip-runner/` for
disclosure. They do not run on this public copy: `main` lacks the package
scripts, projects and development record files they build on. The refreshed
record files are workspace only for the same reason.
