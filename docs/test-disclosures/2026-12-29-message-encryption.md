# Private message locking, 29 December 2026

**These results are from a test machine (the development workspace), not the live website.** Made-up accounts only.

## What changed

- New private messages are locked on the sender's device for the recipient and the sender. The server refuses readable private messages.
- Messages sent earlier are not encrypted and are labelled so. Public broadcasts stay public.
- The Communication screen now loads past conversations.

## Results

| Check | Result |
|---|---|
| Two made-up accounts, throwaway database (18 tests in the file) | passed; stored rows did not contain the readable text |
| Related message, screen and lane tests | 352 passed, 0 failed |
| Both message screens in a real browser, server replies faked | locked, unlocked by the other key, and nothing sent without a key |
| Type check | 0 errors |
| Dependency audit and static code scan | 0 findings |
| Privacy data-flow scan | 35 marked critical, all in one test file with made-up identities; 8 marked low |
| Full test run, before the source record was refreshed | 19,992 passed, **9 failed**, 93 skipped |
| Source record check, after the founder-approved refresh | passed |
| The previously failing files and related record tests, rerun | 122 passed, 0 failed |

## The 9 failures in the first full run

- 6 were the source record no longer matching the changed code.
- 1 was a real problem: a new server file read the published keys outside the Wave Vault code. Fixed.
- 2 were the new two-account tests. They passed alone; the likely cause is that code was edited while the run was in progress.

## Not checked

- The publish audit (no skips allowed) has not been run on this change, and nothing has been published.
- Not tried between real devices.
- The server still sees who messages whom, when and the size. It also delivers the public keys and the app, so this does not protect against a dishonest operator.
- No independent security audit.
