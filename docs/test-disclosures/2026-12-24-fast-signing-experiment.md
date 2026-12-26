# Faster signing library: speed experiment (2026-12-24)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: workspace only. Temporary test copies, not product code. No library was added to the project. The 256 MiB test with its 180 s limit is still RED on the real code (363 s). Website not published.

| Check | Result |
|---|---|
| Node benchmark, @noble/post-quantum 0.6.1 (current) | about 10.3 ms sign, 3.7 ms verify |
| Node benchmark, @oqs/liboqs-js 0.15.1 (WebAssembly) | 0.56 ms sign, 0.23 ms verify |
| Signatures checked both ways with existing key format (200 samples) | accepted both ways; an altered signature was rejected |
| Browser attempt 1 | failed: module file not found (experiment setup) |
| Browser attempt 2 | failed: the script-src 'self' policy blocked WebAssembly |
| Browser attempt 3, test-only policy also allowing 'wasm-unsafe-eval', longer limit | link ready after 98 s, file checks passed |

Attempt 3 used a temporary copy with a longer limit, so it does not count as a pass of the real test. Single run. The temporary copy was removed.

## Open before any adoption (founder decision)
- The library authors state it is meant for research and experimentation and do not recommend relying on it in production.
- Adoption needs the website security policy to allow 'wasm-unsafe-eval'.
- Not audited by us.
