---
name: Linux WebKit live-video crash
description: Cause of the intermittent "Target crashed" in the WebKit live-video browser tests
---

The downloaded Linux WPE WebKit page process segfaults intermittently in live-video calls. A crash dump showed GStreamer's memory copy reading past a WebKit-owned video frame: the adapted frame was 452x254, chroma rows 226 bytes, but the wrapped buffer size assumed rows padded to 4 (228).

**Why:** it is a browser-engine bug at widths not divisible by 8, not app code and not a GStreamer version mismatch. It only faults when the frame sits at the end of mapped memory, so passing runs prove nothing.

**How to apply:** do not chase it in app code. Do not hide it by retrying, skipping or allocator padding without founder approval.

**Founder's live evidence (reported 2026-12-29):** the founder tested real Safari live and confirmed it works, despite the earlier test-browser "Safari failure". Treat the Linux WebKit crash or a one-off slow-element timeout as test-environment trouble first, not a known Safari fault for users.

**How to apply:** say plainly that real Safari was verified by the founder and do not re-open historic Safari fixes on a Linux test failure alone. New code changes to those flows still need checking. This does not authorise skipping tests or bypassing the publish stamp.

**Founder decision (2026-12-30):** the Linux WebKit messenger tests (calls, livestreams, Wave Vault) are removed from the full audit; the app-build launch WebKit case stays, GitHub checks unchanged. Real Safari is checked by hand before each republish. No other test or browser is exempt; do not add Linux WebKit back to the audit without the founder.
