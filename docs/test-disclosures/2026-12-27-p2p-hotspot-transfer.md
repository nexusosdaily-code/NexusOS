# P2P file transfer between tablet and iPad over a phone hotspot (2026-12-27)

**Test machine or live website: LIVE WEBSITE** (wnsp.io), on physical devices.
Manual test by the founder, not an automated test run.

## Setup, as described by the founder
Samsung tablet and iPad using the P2P page, with the tablet now online through a
phone hotspot (earlier tests involved a Bluetooth link to the phone).

## Result
The founder reported that the transfer worked. At the end he left the P2P page
by accident and another transfer disconnected. The overall session was therefore
not a clean pass.

## Seen on the tablet's transfer list (founder's photo)
- A 6.2 MB screen recording: "Received", receiver confirmed completion,
  integrity shown as verified (SHA-256 and Merkle), end-to-end encryption v2.
- A 1.7 MB screenshot: "Received", receiver confirmed completion, same checks.
- A 7.0 MB photo: "Cancelled", "Peer disconnected"; the page states the session
  ended before the transfer finished and nothing failed verification.
- A 32.2 MB video: "Cancelled". When and why are not verified. No successful P2P
  transfer of this long video is shown.

## Seen on the iPad (founder's recording)
The received screen recording shows "Integrity verified: SHA-256 + Merkle" for
the whole file, with chunks numbered 0 to 98 (99 chunks). The founder used
"Verify chunk", which checks one chunk at a time: "Chunk 0: verified" and
"Chunk 98: verified" are visible. The other chunks were not each shown being
checked by hand; the whole-file check covers them.

## Limits
- The recording (sampled frames only, no sound review) and photo are not
  published because they show personal content and account details.
- Transfer times and speeds were not measured. Device software versions and the
  live website's code version were not recorded.
- The page asks users to keep both pages open until receipt is confirmed.
- These results do not change the automated Linux test failure. Publishing status
  remains RED.

## Earlier finding, as stated by the founder
Sharing with a Bluetooth link to the phone works, but media takes too long.
The founder later said the phone was not sharing its data with the tablet; see
the corrected Wave Vault record.
