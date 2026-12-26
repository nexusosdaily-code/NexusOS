# Full source sync - 24 December 2026

This change brings GitHub up to date with the project workspace and moves to its
folder layout (`artifacts/...`; `client` and `server` are now links).
Merging it does not publish the website.

## Results observed on a clean copy (not yet GitHub's own checks)

| Step | Result |
|---|---|
| `npm ci` then `npm run check:types` | FAILED (type errors; npm does not install this pnpm workspace) |
| `pnpm install --frozen-lockfile` then `npm run check:types` | Passed |
| `npm run build:publish` | FAILED: 3 failed, 19048 passed, 79 skipped tests; 3 files failed, 547 passed, 4 skipped. All 3 failures: one tracked source (`artifacts/nexusos-offline/expo-env.d.ts`) was absent from the copy |
| After adding that file, the 3 failing test files plus the 2 CI-setup test files | 94 passed. The full build was not rerun afterwards |

A failed or skipped test counts as not passed. This is not a green release check.

## Changes to the GitHub checks

Both workflows now install with `pnpm install --frozen-lockfile` instead of
`npm ci`. Two tests that pin the install command were updated to match.

## Withheld

- Agent working notes and uploaded attachments (private).
- `artifacts/nexusos/src/pages/directory.test.tsx` (contains a personal email address).
- `docs/prior-art-evidence/2026-07-29-facebook-psi-universal-field-ad.jpg`
  (shows other people's names). The link to it in `PRIOR_ART.md` does not resolve.

## Update: both GitHub checks failed on the first run (24 December 2026)

Nothing was merged. Causes found and addressed in the next commit:

| Failure | Cause | Change |
|---|---|---|
| Build job: 2 test files | No browser installed; one script assumed a Replit-only browser path | Install Chromium in the job; use that path only if it exists |
| Wave Vault gate: 2 skipped tests | The two publishing fixtures were never switched on | The gate runner now switches them on |
| 52 live-video tests | The test setup had not been updated for two newer server features | Test setup updated; no test removed or weakened |

A new workflow runs the Safari-engine (Linux WebKit) call tests ten times with no
retries. In the Replit workspace that engine crashed in some runs, inside its
GStreamer incoming-video thread. This is not a test on a physical iPhone or Mac.

## Second run (GitHub, commit 67a8cb94, 24 December 2026)

Safari-engine (Linux WebKit) call tests: passed, 10 of 10 rounds. The other two
checks failed: 4 test files in the build (3 pinned source records and the
speed-report tool test), and a narrow-screen table test.

## Changes for the third run

- Undid a one-line change to the speed-report tool that altered a pinned record.
- GitHub now places Chromium where that tool expects it.
- Narrow-screen tests: the table itself scrolls on small screens, so the test now
  checks that element; and it no longer counts an invisible space at a line wrap
  as cut-off text. Every visible word and the last column must still be reachable.
- New "Opt-in tests" workflow runs the tests the release build switches off.
- `directory.test.tsx` is now included, with made-up names in place of personal ones.

Workspace results before upload: P2P transfer 14 passed (including 256 MiB);
large-file, approval and visitor-record tests 71 passed; signed-in browser 2
passed (one earlier attempt failed when Python was slow to start); collection
screens passed on Chromium. Firefox and WebKit screen tests could not be launched
in the workspace and are left to GitHub.
