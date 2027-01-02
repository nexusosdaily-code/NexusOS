# minimatch and ua-parser-js updates: test results, 2 January 2027 (Perth time)

Where these results came from: the test machine (project workspace), not the live website. Not published to the live website when this was written.

## Change
minimatch 11.0.10 to 11.0.25 and ua-parser-js 1.0.41 to 1.0.42, answering the open Dependabot alerts.

## Results
- `npm run test:no-skips`: 4 reports, 20,433 tests, 0 failed, 0 never ran. It does not include the Linux WebKit messenger tests and does not test real Safari.
- `npm run build:publish` completed. Type check: no errors.
- Dependency scan: 0 findings at every severity.

## GitHub check on the earlier Share to Nostr pull request
The "Disposable PostgreSQL and native browser safeguards" job on pull request 131 was cancelled, so that request was not merged on its own. This request contains the same commit and is checked again as a whole.

## Not verified
Real Safari, the live website with these versions, and independent review.
