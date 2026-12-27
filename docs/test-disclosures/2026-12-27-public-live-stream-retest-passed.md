# Public live broadcast retest: video delivered (2026-12-27)

**Test machine or live website: LIVE WEBSITE** (wnsp.io), on physical devices,
after the website was published with the broadcast relay fallback. Manual test
by the founder. **Result: PASSED** (the founder reports live streaming works).

## Seen in the founder's phone screen recording (sampled frames)
- The broadcasting phone showed "Relay fallback is ready".
- One receiver: connection connected; candidate pair succeeded; DTLS connected;
  Opus audio and VP8 video; frames and KB sent kept increasing, past 10,000
  frames and 52,000 KB.
- The tablet in view displayed the broadcast picture.
- The broadcast recording was downloaded (45.41 MB) and played back.

## Limits
- Whether the video travelled directly or through the Cloudflare relay is **not
  shown**. This pass therefore does not prove the relay caused the improvement.
- Devices' networks for this retest were not recorded. One receiver only.
- Sound was not reviewed. The recording is not published.
- The earlier failed test of the same day stays on record.
