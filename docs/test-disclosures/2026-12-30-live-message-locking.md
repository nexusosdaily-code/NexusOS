# Live website test: private message locking, 30 December 2026

## Where these results come from

The **live website (wnsp.io)**, tested by the founder after publishing, about 06:38 to 06:41 Perth time, using Safari on an iPad and a Samsung tablet. Based on the founder's report, two photos of the screens (not published, as they show account details) and a read-only check of the live records.

## Results

| Check | Result |
|---|---|
| Message from one device to the other | Passed: readable on both devices |
| Message in the other direction | Passed: readable on both devices |
| New messages stored locked | Passed: the live records for both show the locked-message format, not readable text |
| Older messages | Still readable, marked "Not encrypted" |

## Not covered

- Opening messages on a second device after copying the key, or after restoring a recovery file.
- Messaging someone who has no published key.
- Attempts to tamper with or forge a message (covered only by test-machine tests).
