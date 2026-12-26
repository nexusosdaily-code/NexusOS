# 256 MiB transfer test with built-in ML-DSA-65 signing (2026-12-24)

> **Test machine, not the live website.** The test results in this report came
> from our test machines or GitHub's test runners, not from the live website or
> users' devices. A failed or skipped test here is not a report that the live
> site failed, and a pass does not prove how the live site behaves.

Source: Replit workspace, not a fresh GitHub copy. Website not published.

## Change
Per-chunk envelope signing and checking use the browser's built-in ML-DSA-65 where it exists, and @noble/post-quantum everywhere else. Same FIPS 204 signatures, same wire format, same content policy. P2P page identities are held in memory only; their 32-byte seed is used once to load a non-extractable signing key and is then overwritten. Progress screen updates are also reduced.

## Results (test limit and file size unchanged)
- 256 MiB transfer test: PASSED in 121.7 s (limit 180 s). Previously 363 to 416 s.
- Whole P2P browser file including that test: 14 of 14 passed.
- New fallback and rejection tests: 4 of 4 passed.
- Full suite (npm run test:all, first stage): 19974 passed, 93 SKIPPED, 3 FAILED; 579 test files passed, 3 failed, 5 skipped. The three failures are source-fingerprint record checks (Stage 0 inventory and transaction coverage) that detect the changed files. The record was not refreshed; that needs founder approval.
- Because of that failure the later steps of test:all did not run in the chain. They were run one by one: all passed, except the type check step, which had already passed separately.
- Dependency audit: 0 critical, 0 high, 3 moderate. Static analysis: no findings. Privacy data-flow scan: the higher-severity findings are in test files; the 4 findings outside tests are low.

## GitHub checks
On the first run of the pull request, "Types and isolated release build" passed and "Disposable PostgreSQL and native browser safeguards" FAILED: a Firefox lifecycle test timed out after 3 s while closing its browser context. That job was re-run once on the same code and passed. The cause was not investigated.

## Limits
- Only Chromium 159 was measured. Public documentation reports no built-in ML-DSA in Safari (including all iPhone browsers) or released Firefox, so those keep the slower method. No real phones were tested.
- Browser and server run on one machine in this test; real network speed will differ.
- Not released to wls-verify.live. A verifier release input changed, so a new verifier build would differ from the pinned release until separately approved.
- scripts/wls-verifier-release/build.mjs gained one input line in the workspace; that folder is not on GitHub main and is not included here.

Overall status: RED for publishing (3 failing checks and 93 skipped tests).
