# Device test of the lane checks, 29 December 2026

## Where these results come from

- **Part 1 is from the live website (wnsp.io)**, tested by hand by the founder and family on their own devices, using a Samsung tablet, a Samsung phone and an iPad. The findings come from screenshots, recordings and what the founder reported.
- **Part 2 is from GitHub's test machines**, not the live website.

The live website was checked to be serving the lane-check code before testing. The exact published build was not otherwise identified.

## Part 1: live website

| Step | Result |
|---|---|
| Messages | Passed: new messages went both ways and a message from three days earlier still opened |
| File sharing | Passed: pictures (2.1 and 4.8 MB) and videos (37.8 and 42.2 MB) arrived with their notes; downloaded files opened |
| Wave Vault | Passed for files locked with the current key. Older files from 8 December, locked with an earlier key, cannot be opened on this device |
| Private call | Passed for picture (phone on mobile data, iPad on Wi-Fi). The founder heard sound. Sound at the other end was not confirmed |
| Private livestream | Passed for picture (tablet broadcasting, iPad watching). Sound was not confirmed |

### Extra tests, beyond the five planned steps

Both passed: a livestream with three users, and locking several files at once, then unlocking, downloading and opening them (several on the tablet, not every file).

A private livestream with three users on three devices (Samsung tablet broadcasting, Samsung phone and iPad watching) passed for picture, showed a viewer count of 2, and was ended with End broadcast (confirmed in the live records). Sound was not confirmed.

Wave Vault batches of 3, 7 and 8 files were locked, uploaded and saved.

### Open problems

1. **Older locked files cannot be opened (cause now known).** The live page reports "Private vault envelope belongs to a different device key." The founder confirmed these were locked with an older key, from before the upgrades, which has been lost. This is not caused by the file type or the lane checks. The stored files remain.
2. **Status labels cannot be read.** Small labels on buttons show as solid shapes. The live stylesheet gives them a background in the same colour as their text. Not yet fixed.
3. **Viewer timer.** The livestream timer on watching devices showed 0:00 while the broadcaster's timer ran. Not investigated.
4. **Rooms stay marked live.** When a broadcaster's connection drops without End broadcast being tapped, the room's record stays "live". Seen in two of today's private rooms, and older records show the same state. Not yet fixed. A record marked live does not by itself mean a camera is on.

### Not covered

- The testers could not trigger wrong-lane data or damaged pieces by hand, so this run does not test those.
- No load test was run.
- Whether the call connected directly or through the backup relay was not established.
- A session on the development copy during the same period is not counted here.

## Part 2: GitHub test machines (catch-up pull request #119)

Several runs were needed. All results below are from GitHub, not the live website.

| Failure seen | Cause and outcome |
|---|---|
| Build and database checks failed on the first run | GitHub still had older check settings. Updated |
| Three source inventory tests failed | One generated type file was missing from the public copy. Added |
| Signed-in browser test failed (desktop and mobile) | The website was not built before the test. Build step added |
| Private call sound stayed muted in 1 of 10 rounds (WebKit) | **Cause not known.** 10 of 10 passed on later runs |
| Wave Vault encrypt switch did not appear in time once (WebKit), and that job then passed its 20 minute limit | **Cause not known.** Passed on later runs |
| Workflow wiring tests failed | Caused by our temporary change of the time limit to 30 minutes. Reverted to 20 |

On the final head `b4acc0a2` all five checks passed. That pull request was not merged at the time of writing.
