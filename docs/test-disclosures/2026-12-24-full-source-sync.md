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
