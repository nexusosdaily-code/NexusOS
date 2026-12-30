# Pre-publish audit, 29 December 2026: message encryption and sign-in key setup

## Where these results come from

The automated results are from the **test machine (workspace), not the live website**. A test-machine failure below is not a live-site failure. The founder's live tests are listed separately.

## What changed

- Private messages are locked on the device before sending (see 2026-12-29-message-encryption.md).
- The existing one-time automatic encryption key setup now also runs at sign-in. It never republishes after an unpublish.
- By founder decision, the full audit no longer runs the Linux WebKit ("Linux Safari") call, livestream and Wave Vault cases. The Linux WebKit app-build launch case still runs. GitHub's own checks were not changed.

## Full audit runs, in order (all on the test machine)

| Tests run | Result |
|---|---|
| 365 | 1 failed, 52 never ran: an upload-library test ran past its 5 second limit. Its file then passed 155 of 155 on its own |
| 20,405 | 2 failed, both Linux WebKit: a Wave Vault shared-file screen and a video call (test browser crashed) |
| 20,405 | 2 failed, both Linux WebKit video calls |
| 20,405 | 1 failed: Linux WebKit video call (test browser crashed) |
| 20,407 | 1 failed: Linux WebKit Wave Vault upload, the lock switch did not appear. Video failures were set not to block for this run; there were none |
| 20,398 | 0 failed, 27 never ran: one setup calculation passed its 3 second limit. Its file then passed 27 of 27 on its own |
| 20,398 | **0 failed, 0 never ran. Passed** (19:46 UTC) |

An earlier run was stopped before it finished, to build the key setup, and is not counted. No code or test was changed between the last two runs.

Repeating the Linux WebKit Wave Vault shared-file test on its own gave intermittent failures and mostly passes. The video-call crash was traced earlier to a fault in the Linux test browser. **The cause of the Wave Vault failures is not proven.**

After the passing run: type check passed; dependency scan 0 findings; static security scan 0 findings; privacy scan 35 "critical" and 8 low, all 35 critical ones in a test file (wave-vault-encryption.test.tsx) using made-up keys; the publish build passed and the audit stamp matched.

## Founder's live website tests (real devices)

- A private video call started on an iPad (Safari) and joined from a tablet worked, about 22:55 Perth time. Live records show a private call room with two viewer joins lasting about 1.5 minutes. The records do not show the browser, picture or sound; those are the founder's report.
- Other Safari Wave tests the founder ran passed on the version that was live then. See also 2026-12-29-device-test.md.

## Not tested

- The new message locking and sign-in key setup have not been tried on the live website. That is only possible after publishing.
- The audit no longer tests Safari-engine calls, livestreams or Wave Vault. Real Safari is checked by hand.
