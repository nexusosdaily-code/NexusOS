# Cause found for the intermittent Safari-engine (Linux WebKit) crash (2026-12-26)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.
>
> The crash described here happened in a practice browser used only for
> testing. It is not part of the website.

> **Update, 27 December 2026.** WebKit's source has now been checked. WebKit
> passed the padded size for an unpadded frame, and fixed it on 26 October 2026
> (commit f788412ce5, WebKit bug 328589). The WebKit version Playwright 1.66.1
> is built from includes that fix. We have not updated or run it; the founder
> chose not to update. This replaces the "Inference" and first "Limits" points
> below.

Source: Replit workspace only. Follows `2026-12-26-no-skip-run-passed.md`, which
recorded the crash as unexplained. No code changes. The crash is NOT fixed.

## Runs in this investigation
The WebKit live-video test file was repeated with crash dumps on. Run 1 passed,
run 2 crashed. One dump was analysed (an earlier dump gave only library names).

## Finding
- The test browser's page process (WPEWebProcess, Playwright WebKit 2370) got a
  segmentation fault while GStreamer 1.26.0 (`_sysmem_copy`) was copying a video
  frame owned by WebKit. The read ran into memory with no access.
- The frame was 452x254 with row widths 452 / 226 / 226 bytes: 172212 bytes.
- The buffer claimed 172720 bytes, which is the size if each 226-byte colour row
  were rounded up to 228. That is 508 bytes too many. The memory block behind it
  was still allocated but smaller than the claimed size.
- Inference: WebKit sizes the wrapped buffer with padded rows while the frame it
  wraps is not padded. It only crashes when the block happens to sit at the end
  of accessible memory, which is why it is intermittent.

## Limits
- WebKit function names and its source were not checked, so where exactly WebKit
  computes the size is not confirmed.
- One dump analysed; earlier crashes are assumed, not shown, to be the same.
- Apple's Safari does not use GStreamer. No iPhone or iPad was tested here. This
  finding does not show a fault in Apple's Safari.
