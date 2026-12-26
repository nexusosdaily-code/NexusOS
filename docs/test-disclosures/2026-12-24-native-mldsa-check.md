# Browser built-in ML-DSA-65: speed and compatibility check (2026-12-24)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: workspace only, temporary script (removed). No product change. The 256 MiB test is still RED on the real code. Website not published.

Chromium 159, strict script-src 'self' policy, 500 signatures over 30,000 bytes: about 0.33 ms to sign and 0.14 ms to verify (current JavaScript library: about 10.3 ms and 3.7 ms in Node). Signatures verified in both directions between the browser and @noble/post-quantum 0.6.1 using a key from the same 32-byte seed (one sample each way).

Not checked: full transfer with this method, real phones, Edge. Public documentation reports no built-in ML-DSA in Safari or released Firefox at this date.
