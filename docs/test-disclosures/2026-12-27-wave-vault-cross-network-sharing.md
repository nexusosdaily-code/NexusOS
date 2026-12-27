# Wave Vault locked-file sharing across two networks (2026-12-27)

**Test machine or live website: LIVE WEBSITE** (wnsp.io), on physical devices.
Manual tests by the founder, not automated test runs.

## Setup, as described by the founder (corrected the same day)
- iPad, Safari, on Wi-Fi.
- Samsung tablet (described as Ultra S10), connected to a Samsung phone by
  Bluetooth. The founder states the phone was **not** sharing its mobile data
  with the tablet, and that the file went from the tablet by Bluetooth to the
  phone and from there to the iPad.
- Correction: the first version of this record said Bluetooth carried the
  tablet's internet connection. The founder says that was wrong.
- **Not verified:** the recordings show the tablet's own browser on wnsp.io
  listing, downloading and sharing files. How that browser reached the website
  is not shown. Wave Vault does not send files over Bluetooth itself. These
  tests do not show sharing without an internet connection.

## Test 1: iPad to Samsung tablet: STOPPED, not a full pass
- Recording shows locked files added on the iPad and three locked files listed
  under "Shared with me" on the Samsung tablet.
- The tablet showed "File downloaded (2.22 MB)" for one download. The downloaded
  file was not seen opened in the sampled frames.
- The founder stopped the test because fetching took too long. The remaining fetch is not counted as passed. Time and speed were not
  measured.

## Test 2: Samsung tablet to iPad: one photo delivered and displayed
- Recording shows access being granted on the tablet to the iPad account after
  the recipient's key was found and checked, the locked file listed under
  "Shared with me" on the iPad, "Fetching", Safari's download question, and the
  photo then displayed on the iPad.
- The founder reported that this file did not take too long.
- In the sampled frames Safari's download question appears twice; the photo is
  displayed after the second. The reason is not verified.

## Limits
- Frames were sampled from the recordings; not every frame was watched and the
  sound was not reviewed. The recordings are not published because they show
  personal content and account details.
- One file in one direction was displayed. Larger files, other networks, speed,
  and byte-for-byte equality with the original were not checked.
- Browser and operating system versions, the tablet's browser, and the code
  version of the live website were not recorded.
- These results do not change the automated Linux test failure. Publishing status
  remains RED.
