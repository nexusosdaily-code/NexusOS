# Pre-publish audit, 29 December 2026

**These results are from a test machine (the development workspace), not the live website.** Made-up data only.

## What changed

- Livestream and private call screens: words and the sound button no longer sit over the video.
- Signed-in people invited to a private livestream now see an alert on the website while the broadcaster is connected.
- The source-tracking records were refreshed with the founder's approval.

## Results

| Check | Result |
|---|---|
| Full audit (all optional tests on, both browser engine passes) | 20,399 results, 0 failed, 0 never ran |
| Type check | 0 errors |
| Publishing build | passed; matches the audit stamp (2,692 files) |
| Dependency audit | 0 findings |
| Static code scan | 0 findings |
| Privacy data-flow scan | 35 marked critical, all in one test file that saves made-up identities in a pretend browser; 8 marked low (4 in a test file, 3 in other scripts, 1 in the tip controls) |

The build printed source-map warnings that did not stop it.

## Not checked

- The changes have not been published, so nothing here describes the live website.
- The new invite alert has not been tried between real devices. Its server filtering has no dedicated test.
- Screenshots of the broadcaster's own preview came out blank in the test browser both before and after the change; check it on a phone.
