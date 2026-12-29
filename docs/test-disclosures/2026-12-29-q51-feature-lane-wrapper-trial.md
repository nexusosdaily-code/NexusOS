# Q51 lane wrapper trial on feature-shaped data (2026-12-29, Perth)

**Test machine**, not the live website. No encryption or secret keys. A trial script; no product code changed. Run in the workspace and on a fresh copy of this repository (41c934c). Samples are made up, sized like each feature's data.

Each item is wrapped unchanged: blocks of 4,000 bytes, each with a whole-item check, 4 repair symbols and a public per-lane pattern.

```
key check (32 bytes)   lane 0 bytes 32 -> 104 (x3.25) seal 3.4ms open 1.1ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
short message          lane 1 bytes 26 -> 96 (x3.69) seal 0.1ms open 0.0ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
long message           lane 1 bytes 2000 -> 3248 (x1.62) seal 1.0ms open 0.3ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
file piece 16 KiB      lane 2 bytes 16384 -> 26456 (x1.61) seal 2.6ms open 1.5ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
call setup message     lane 3 bytes 5032 -> 8152 (x1.62) seal 0.5ms open 0.5ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
call address message   lane 3 bytes 179 -> 336 (x1.88) seal 0.0ms open 0.0ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
vault part 1 MiB       lane 4 bytes 1048576 -> 1690352 (x1.61) seal 96.6ms open 98.8ms same=true otherLaneRefused 10/10 damagedRepaired 5/5
receipt proof          lane 5 bytes 3055 -> 4936 (x1.62) seal 0.3ms open 0.3ms same=true otherLaneRefused 200/200 damagedRepaired 100/100
```

"otherLaneRefused" covers another lane's wrapper both as it is and with its label rewritten. "damagedRepaired" is one damaged symbol. Timings are single runs on this machine and vary.

Not covered: live features do not use lanes yet; live audio and video frames are not touched by our code (no encoded-frame transforms in the app), so only call setup messages can be wrapped this way; livestream has no lane of its own yet; a forger following the public method is still accepted (see the all-lanes trial).

Script: `2026-12-29-q51-feature-lane-wrapper-trial.ts` (run from the repository root with tsx).
