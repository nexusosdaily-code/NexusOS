# Full run with no skipped tests, and a channel sample fix (2026-12-26)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.
>
> **One item does affect the live website.** The channel sample fault described
> under "Fix" was seen on wnsp.io on 27 December 2026 (wavelength channels above
> 255). The fix is not published yet.

Source: Replit workspace, and a fresh GitHub copy, reported separately.
Website not published. The workspace also holds a maintenance fix that is not
yet on the live site; its details are withheld until it is live.

## Fix
The public channel sample (`/api/wnsp/se/orthogonality`) left direction out when
splitting a channel number, so wavelength channels ran past 255 (up to 511). It
also reported 100 channels checked while the new code checked 10. Coordinates
now include direction and all stay in range, and 100 are checked (10 shown).

## Results, workspace: every optional test switched on
- 20429 tests in 4 reports. 0 never ran. **9 FAILED**, all in two browser files:
  peer-to-peer file sharing (7) and live video (2).
- File sharing rerun on its own: 14 of 14 passed, including 256 MiB. In the big
  run the browser page had crashed.
- Live video rerun on its own, twice: Chromium-engine pass 2 of 2; WebKit pass
  1 of 2. The failing run was a browser engine crash in "resumes private
  'video' call and restores 'muted' broadcast sound". This is not resolved.
- The checks that follow the tests in `npm run test:all` (run separately
  because the failures stopped the chain): passed.
- Development record check and type check: passed. The record still reports
  Stage 2 BLOCKED.
- Dependency audit: none. Static analysis: no findings. Privacy data-flow scan:
  35 critical, all in one browser test file using made-up keys; 8 low.

## Not included in this GitHub copy
The new no-skip command (`npm run test:no-skips`) and its report checker are
workspace only: they build on test runner scripts that `main` does not have.

## Results, fresh GitHub copy with the fix
- Type check and `npm run build`: passed. 241 test files passed, 3 SKIPPED;
  9699 tests passed, 37 SKIPPED. The optional tests were not switched on here.

Overall status: RED for publishing (failed tests).
