# Public live broadcast: viewer received no video (2026-12-27)

**Test machine or live website: LIVE WEBSITE** (wnsp.io), on physical devices.
Manual test by the founder. **Result: FAILED.**

## Observed (founder's screenshots)
- The broadcasting Samsung phone, on 5G, showed its own camera picture.
- The viewing Samsung tablet showed "Playback is unavailable" with: connection
  failed; 0 video frames, 0 KB received; answer sent; ICE disconnected; 3 local
  and 30 accepted remote candidates; no candidate pair selected.

## Reading
The two browsers exchanged setup messages but did not establish a network path
for media. The live broadcast code uses STUN only, with no TURN relay fallback
(private calls and P2P file transfer do have one). The live guide already states
that direct connections can fail. That the missing relay is what caused this
failure is likely but **not verified**; the tablet's network was not recorded.

No code was changed. Screenshots are not published.
