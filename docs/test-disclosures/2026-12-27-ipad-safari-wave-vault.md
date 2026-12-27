# Wave Vault tab switching on iPad Safari (2026-12-27)

**Test machine or live website: LIVE WEBSITE** (wnsp.io), on a physical iPad.
Manual test by the founder, not an automated test run.

## Result, as reported by the founder
PASS. More than 50 tries in Safari without a single failure.

## Evidence
The founder supplied a screen recording (about 115 seconds, filmed by camera).
Sampled frames were reviewed: they show wnsp.io Wave Vault and repeated switching
between "My files" and "Shared with me", with no failed switch seen. The frames
were sampled, so the number of tries was not counted independently. The sound was
not reviewed. The recording is not published because it shows account details.

## What this does not cover
- The automated failure that prompted this check is on a Linux test machine: a
  tap made just after the page loads is sometimes lost, on an already-open
  receiver when a shared file arrives. The sampled frames do not show a reload
  before each tap, or a file arriving. That exact case was not shown here.
- The iPad model, iPadOS and Safari versions, and the code version of the live
  website were not recorded.
- The automated test still counts as FAILED. Publishing status remains RED.

## Also observed
In the recording, the small labels beside the two tabs appear as solid ovals with
no readable text. The cause is not verified.
