# Sending the live code to GitHub: test results (2026-12-27)

**Where these results came from: a test machine**, on a fresh public copy of GitHub `main` at `f8bcaacc` with this change applied. They are not live website tests.

## What the change contains

Code already published on wnsp.io, ported to the older GitHub folder layout:

- Cloudflare relay fallback for public and private live broadcasts, with the notice to participants.
- Security fix: missing and private rooms now receive the same answer, so a private room's existence is not revealed. Described now because the fix is live.
- Fix for the public text transmit route.
- Their tests, and test set-up changes needed for this layout.

GitHub's `main` does not have the private two-way call, so the relay part for that call is not included here.

## Results

- First full build: **failed**. 15 tests failed and 3 test files failed, because test set-ups did not know about the new relay setting or the route layout. Fixed, with no test deleted or weakened.
- Second full build (`npm run build`): passed. 9,719 tests passed, **0 failed, 37 skipped**; 242 test files passed, **3 skipped**.
- Type check: passed.
- Live video browser tests, run separately (`npm run test:browser-live-video`): 21 passed, 0 failed, 0 skipped. No relay is used in these fixtures.

The skips mean this is **not** a no-skip audit. It is a check of the GitHub copy, not a pre-publish clearance.

## Not verified here

The database and other browser checks run on GitHub for the pull request. Whether a live connection used a direct or relayed path has not been shown.
