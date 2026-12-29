# WLS Verifier: public mirrors

Founder direction (30 November 2026): the public, not a few individuals, should ultimately operate the verifier, much as no one owns or operates Bitcoin.

## Model

- **The trust anchor is the release, not a domain.** The verifier is a static archive that can be rebuilt exactly. Anyone can rebuild it with `scripts/wls-verifier-release/build.mjs` and compare the result with the pinned SHA-256. Revision `5f2a9a57` produces `2dd6f96f45424423aa5db7a21edc1b81e7f7debafaada8e7a00312876d494a9b`, and this was reproduced on 30 November 2026.
- **Every hosted copy is a mirror.** The kit in `scripts/wls-verifier-release/mirror/` serves one pinned archive with its packaged Caddyfile, and refuses to start if the archive hash differs. `check.mjs` lets anyone confirm that a live mirror serves the reviewed bytes.
- **Any domain still has an owner.** Each mirror must state who operates it. This project does not describe any single mirror as independent or publicly owned. Independence comes from many unrelated people being able to host and check mirrors, so no one of them is required.

## wls-verify.live

Status: **a disclosed mirror operated from the NexusOS founder's Replit account. It is not independent.**

Founder-approved steps:
1. Disconnect wls-verify.live from the NexusOS deployment: NexusOS project → Tools → Domains → wls-verify.live → Disconnect. Keep the domain registered.
2. Create a new, separate Replit project that contains only the mirror kit. Use `bash scripts/wls-verifier-release/mirror/pack-kit.sh <release.tar> <kit.zip>` to produce it. Publish it as a Static deployment, then connect wls-verify.live in that project's Domains tool. The Static deployment publishes only the archive's `site/` bytes, with response headers that follow the packaged Caddyfile's policy as closely as Replit allows (see the CSP limit below). A first attempt that ran Caddy on Autoscale failed its health checks.
3. Run `node scripts/wls-verifier-release/check.mjs <unpacked> https://wls-verify.live https://wnsp.io` and `node_modules/.bin/tsx scripts/wls-verifier-release/check-live-offline.ts https://wls-verify.live`, and record both results. `check.mjs` compares bytes and headers only. The second check uses a fresh browser profile to prepare offline, disconnect, reload and verify a bundled synthetic proof.
4. On a physical device: open the mirror, prepare it for offline use, disconnect the network, and verify a real live contract proof.

### Record, 30 November 2026

- **Before:** wls-verify.live returned the same page as wnsp.io (identical SHA-256). It was bound to the NexusOS deployment.
- **Rebuild:** `build.mjs 5f2a9a57` reproduced `2dd6f96f…494a9b` exactly.
- **Move:** the founder disconnected the domain from NexusOS. The new project "WLS Verifier" (deployment `wls-verifier.replit.app`, static) hosts it, and the domain's `replit-verify` TXT record names that project. wnsp.io was unaffected.
- **Live check:** `check.mjs <unpacked> https://wls-verify.live https://wnsp.io` → "Reviewed package matches the hosted bytes and required HTTP policy." This passed three times in a row.
- **Replit static hosting pitfalls:** publishing injects a feedback widget and an analytics script into `index.html`; turn both off in the publishing settings. An Agent-assisted republish dropped the response headers in `.replit`; restore them from the kit template. Always rerun `check.mjs` after any republish. The `.replit.app` address serves Replit's own `robots.txt`, so check the custom domain, not the `.replit.app` address.
- **CSP scope on Replit Static:** the packaged Caddyfile sends the CSP only with the page. A local control showed this scope matters: the packaged Caddyfile passed the fresh-profile offline check, and the same Caddyfile with the CSP on every response failed it, because `offline-sw.js` then gets `connect-src 'none'` and cannot cache the app. On Replit Static, separate `/` and `/index.html` rules produced no CSP after publishing, and an extra `/offline-sw.js` override rule was ignored: a GET on 1 December 2026 still showed the full document CSP. The founder therefore kept the `/*` wildcard rule.
- **Physical-device offline verification of a real live contract proof (1 December 2026, founder, Samsung Android phone, Chrome, wls-verify.live):** Wi-Fi and mobile data were off, and the page showed "Browser reports offline". The founder loaded a real contract proof downloaded from wnsp.io (receipt `31d9967e-4f29-4492-bd09-c664dbddf51b`, issued 2026-12-01T00:29:21Z). The result was Integrity **verified** and the ML-DSA-65 signature verified (operator-custodial key, fingerprint `7020ef35…e457`). Inclusion showed "not claimed". The matching block-link file returned **Match**: Explorer block #28, block hash `2048aa2b…3570`. Limit: the page was already loaded when the connection went off and was not reloaded offline. This shows that verification runs with no network. It does not show that a fresh offline reload works on this host, and it cannot on this mirror: see the limit below.
- **Final live checks, 1 December 2026:** a GET of `/`, `/index.html`, `/offline-sw.js` and `/assets/index-hCXrjLGq.js` returned one document CSP each. `check.mjs <unpacked> https://wls-verify.live https://wnsp.io` → "Reviewed package matches the hosted bytes and required HTTP policy." `check-live-offline.ts https://wls-verify.live` → **fails**: a fresh profile never reaches "ready offline".
- **Physical-device confirmation (1 December 2026, 09:11, same phone):** after tapping "Prepare offline" on wls-verify.live, the status showed **UNAVAILABLE** with the text "Offline preparation is unavailable in this environment." The founder confirmed this matches the header limit. On that phone the verifier states the failure; it does not hang. A headless fresh Chromium profile showed "preparing" with no error after 8 seconds.
- **Accepted limit on this mirror:** proofs verify with no network only while the page stays open. Closing or reloading the page while offline loses the verifier. A Caddy-hosted mirror (`start.sh`) does not have this limit.

### Next: Caddy-hosted mirror (founder chose this, 1 December 2026)

The kit now includes `replit-caddy.toml`: a `.replit` file that runs `start.sh` (hash-pinned `release.tar` served with the packaged Caddyfile) as a Reserved VM deployment. A local run of the unzipped kit served `/` with 200, sent no CSP with `offline-sw.js`, and passed the fresh-profile offline check. **Autoscale attempt, 1 December 2026 (~01:47 UTC):** the WLS Verifier project was republished as Autoscale. Live results:
- `check-live-offline.ts https://wls-verify.live` **passed**: a fresh profile prepared offline, reloaded offline and verified the bundled proof.
- All seven release files matched their SHA-256 hashes. `/wls-verifier/`, `/api/healthz`, `/release.json` and `/Caddyfile` returned 404.
- `/` carried the full document CSP. `offline-sw.js` carried `default-src 'none'; connect-src 'self'`, which differs from the packaged Caddyfile (that sends no CSP with the worker).
- `check.mjs` **failed**: "Unexpected cookie". Every Autoscale response carries Google Frontend's `GAESA` routing cookie (`Set-Cookie: GAESA=…; path=/`, about 30 days). The verifier does not set or read it, but it breaks the release's no-cookie requirement. Replit Static responses did not carry it.

This leaves a choice between two outcomes on Replit: Static has no cookie but offline preparation is unavailable; Autoscale has full offline but adds a hosting-infrastructure cookie.

**Founder decision (1 December 2026):** return wls-verify.live to Static. The no-cookie promise takes priority; "Prepare offline" stays disclosed as unavailable on this mirror. Full offline reload without a host cookie is left to Caddy mirrors run outside Replit (`start.sh`), in line with the public-operator direction.

**After returning to Static (1 December 2026):** `check.mjs <unpacked> https://wls-verify.live https://wnsp.io` → "Reviewed package matches the hosted bytes and required HTTP policy." No `Set-Cookie` header. This outcome is published as a development-record entry (`wls-verify-live-hosting`), which reaches wnsp.io on its next republish.

**Concluding check after the wnsp.io republish (1 December 2026):** the live wnsp.io Development Record now carries the static-hosting privacy explanation. `check.mjs <unpacked> https://wls-verify.live https://wnsp.io` → "Reviewed package matches the hosted bytes and required HTTP policy." Together with the physical-device contract proof record above (ML-DSA-65 verified, Explorer block #28 Match), this concludes the real-contract phone verification on this mirror, within the accepted limit that "Prepare offline" is unavailable on Static hosting.

## Release for financial transfer proofs (1 December 2026)

Founder decision (1 December 2026): the NexusOS live issuer key may also sign financial transfer proofs, provided the verifier accepts them. Receipt, build and file proofs signed with that key stay refused.

- **Change:** the verifier accepts the live key for `contract` and `finance` proofs only, and its trust notice now says so. The published site signs financial `.wlsproof` files with the same pinned key; the key, its pin and its start date are unchanged.
- **Release:** built twice from the same source (once with a fresh dependency download, once offline). Both archives were byte-identical: SHA-256 `8b7b39318301b919a87a5311298fec0709f60d55c09d5dce6a5a4a9974958959`. `check.mjs` passed on the unpacked archive. `RELEASE_SHA256` in the mirror kit now pins this archive.
- **Browser checks:** `check-wls-verifier-browser.ts` passed on the archive in Chromium 155 and WebKit 27.2 (two-origin isolation, offline worker cache, sample verification and replay).
- **Live-key finance check:** `scripts/check-wls-verifier-live-finance.ts` ran against a variant archive whose live pin is a throwaway test key (never the real key). With the browser offline, a synthetic transfer proof signed by that key verified, showed "NexusOS live issuer (not independently operated)" and its block link returned **Match**. A build proof signed by the same key was refused with "The issuer is not trusted for this proof type."
- **Published and phone-checked (1 December 2026):** wnsp.io and wls-verify.live were republished with this release. On a phone, a real transfer proof (Explorer block #31) showed Authenticity and Integrity verified and its block link matched.

## Block-link file picker release (1 December 2026)

The phone check showed "No file chosen" beside a block-link file that had been chosen, because the picker clears its value so the same file can be chosen again. Step 04 now uses one shared picker for build, contract, finance and receipt block links: a "Choose file" button and a "Selected: <file name>" line. Verification behaviour is unchanged.

- **Release:** built twice from the same source; both archives byte-identical: SHA-256 `fbba3dcd24456bd7fb337ffc2499b8f30ba548c18b42cce027d9ef6701a7f658`. `check.mjs` passed. `RELEASE_SHA256` in the mirror kit now holds this hash.
- **Browser checks:** `check-wls-verifier-browser.ts` passed on the archive in Chromium 155 and WebKit 27.2. The live-key finance check (throwaway test key only) passed again and now also confirms the chosen file name stays visible.
- **Not yet done:** republishing wls-verify.live with this archive (founder, using the mirror kit). Until then it runs the previous release, which works the same apart from the confusing file label.

## Limits

A same-account mirror protects against NexusOS website-only changes reaching the verifier bytes, because those bytes are pinned. It does not protect against the account holder changing the mirror. Visitors who need that protection should rebuild the archive themselves, or use a mirror run by someone they trust. The archive is not signed. Its authenticity rests on independent reproduction.

## Check history release candidate (3 December 2026, not published)

Stage 4 step 1 added a separate, offline **Check history** option for Photonic Ledger history files (`docs/photonic-ledger-history.md`). Its two self-contained files were added to the release input list.

- **Candidate:** built twice (online, then `--offline`) from the task's source; both archives were byte-identical: SHA-256 `38c4b9cc1be4e7acb9ac745c86c6b21398fd81fac775668d8cd4c443f99f57cb`. `check.mjs` passed on the unpacked archive, and `check-wls-verifier-browser.ts all` passed in Chromium 155 and WebKit 27.2. Rebuild from the merged revision and compare before use; the archive contains no commit ID.
- **Not done:** `RELEASE_SHA256` in the mirror kit still pins the earlier release, and wls-verify.live is unchanged. Publishing needs the founder's decision, then the existing steps above: pack the kit, republish as **Static**, turn off the feedback widget and analytics, restore headers, and run `check.mjs` against https://wls-verify.live.
- Checkpoints in history files use disposable keys; no pin or live issuer key changed.

**Release prepared for wls-verify.live (3 December 2026, founder request):** rebuilt from merged revision `7e3b8b92` and reproduced the candidate exactly: SHA-256 `38c4b9cc1be4e7acb9ac745c86c6b21398fd81fac775668d8cd4c443f99f57cb`. `RELEASE_SHA256` in the mirror kit now pins this archive, and a kit was packed with `pack-kit.sh` (its `check-site.sh` passed). Republishing wls-verify.live is done in the separate WLS Verifier project as Static; until `check.mjs` passes against the live domain, the site still serves the earlier release.

**Live check after both sites were republished (3 December 2026):** `check.mjs <unpacked> https://wls-verify.live https://wnsp.io` → "Reviewed package matches the hosted bytes and required HTTP policy." (release `38c4b9cc…`, no `Set-Cookie`, document CSP present). wnsp.io serves the Photonic Ledger **Export history** option. End-to-end in headless Chromium: signed in to wnsp.io with the designated test account, committed three demonstration blocks on the device and exported histories at block #2 and #3 with checkpoints. On wls-verify.live, with the browser set offline after the page loaded: the 2-block history was consistent and matched both its embedded and separately supplied checkpoint; a copy with block #1's payload edited failed with "Block #1 was changed"; the 3-block history matched the older block #2 checkpoint; comparing the two reported that the second extends the first through block #2. No page errors and no cookies. Not covered: a phone run, and a fork between two devices.

**Founder manual check (3 December 2026, Windows desktop Chrome, wls-verify.live):** histories exported from wnsp.io at block #2 and #3, checked with the block #2 checkpoint. Both histories were consistent, with genesis `8e245706…899d5`. The block #2 checkpoint (disposable key `0fd24bb1…a0a9c`) matched both histories. The block #3 file also matched its own embedded checkpoint. The comparison reported that the second history extends the first through block #2. A phone run is still not recorded.

**Founder phone check (3 December 2026, Android phone, Chrome, wls-verify.live):** the founder exported histories at block #1 and #2 on the phone. Android saved them with an extra `.json` ending (`…wlshistory.json`, `…wlscheckpoint.json`), and the verifier still read them. In the first run, the block #2 history was the first file, the block #1 history the second, and the separately supplied checkpoint was at block #2. The block #2 history was consistent and matched both checkpoints. The block #1 history correctly **failed**: "The supplied checkpoint is at block #2, but this history ends at block #1. The history is truncated or behind the checkpoint." In the second run, the order was swapped and the block #1 checkpoint was supplied. Both histories were consistent, and the block #1 checkpoint matched both. This records the phone run that was previously missing.

## Version 2 payment memo release (11 December 2026, founder-approved, not published)

The relay proof check now verifies `WLS_SELF_CUSTODIAL_TX/2` payment intents, which carry a `WLS_PQ_ENVELOPE/2` memo (`docs/wls-self-custodial-tx-v2-spec.md`), alongside unchanged `/1` intents, and can open a v2 memo locally with a key backup. No release input was added; `shared/wls-self-custodial-tx.ts` and the relay proof check page changed.

- **Release:** built twice from revision `9795fccd` (once with a fresh dependency download, once `--offline`); both archives were byte-identical: SHA-256 `486d10ab1265642c8a43ad65d8240861a801c70a8dc2eafbdaeae3a16bffd9d6`. `check.mjs` passed on the unpacked archive. `RELEASE_SHA256` in the mirror kit now pins this archive.
- **Not done:** republishing wls-verify.live (separate WLS Verifier project, Static). Until then it serves the earlier release, which rejects `/2` intents as an unsupported schema. The archive was built in a task environment; rebuild from the merged revision and compare the hash before delivery.

## Pre-publish verifier release (11 December 2026, not published)

Built after today's merged work so wls-verify.live can check the new data that wnsp.io now produces. The live site currently serves the 10 December release (`3d607bfa…`, checked read-only: its `index.html` matches that archive and no `Set-Cookie` was sent). Compared with that release, three inputs changed: `shared/wls-self-custodial-tx.ts`, `shared/wave-vault-pq-v2.ts` and the relay proof check page. No input was added and no pin changed; the Stage 0 catalogue and Stage 1 record already matched (`check:development-record` passed), so no refresh was needed.

- **Release:** built twice from revision `0ca0ca8f` (fresh download, then `--offline`); both archives byte-identical: SHA-256 `1fd9f9a69b619ac2bc441a6c96260c5ae6dbd70d9c17d9d8edea7891f7f0a1c9`. This supersedes the task-built `486d10ab…` candidate, which was never delivered. `check.mjs` passed. `check-wls-verifier-browser.ts all` passed in Chromium 155 and WebKit 27.2.
- **Cross-check (throwaway keys and synthetic data only):** a variant archive differing only in its live pin (a throwaway key) passed `check-wls-verifier-live-finance.ts` and a 26-step offline browser cross-check: Wallet history staking proofs (`stake` and `staking_claim`, record version 2) verified with block link Match; fresh `WLS_SELF_CUSTODIAL_TX/2` payment memo and `/1` intent; fresh and committed `WLS_PQ_ENVELOPE/2` envelopes and receipts; v2 bundle; v2 Wave Vault key wrap; v1 envelope; a v2 payment memo and a committed content-channel frame opened locally with a key backup, byte-exact. Every tampered copy (amount, memo, dates, swapped signature, block-link opening, staking reward) was rejected. No network requests were made.
- **Strict-import receipts:** wnsp.io does not yet issue version 3 strict-import build proofs (`docs/wls-strict-import-proof-binding.md`, prospective gate). This release still refuses them before issuer lookup, as tested; nothing further to corroborate until that rollout is approved.
- **Pre-publish suite:** full publish build passed (520 test files, 18,782 tests; 79 skipped). A first run failed one Git-fixture test on its 5-second limit under load; it passed alone and in the full rerun, unchanged. TypeScript passed. Dependency audit: no critical/high. Static and privacy scans repeated only the findings already reviewed as false alerts on 9 December (`docs/practical-security-assessment.md`).
- **Mirror kit:** `wls-verifier-mirror-kit-1fd9f9a6.zip` (SHA-256 `045bafc0464bc645950ed14a096171f59428f9051e27458841d08535e8272ed2`), packed from a copy of the kit files with `RELEASE_SHA256` set to the new hash; its `check-site.sh` passed. The committed kit file still names the earlier hash; the copy-paste prompt gives the new one.
- **Not done:** wls-verify.live and wnsp.io are unchanged until the founder republishes. Physical-device checks remain for the founder.
- **Live confirmation (11 December 2026):** read-only check of https://wls-verify.live/ found all 7 files in `release.json` of `1fd9f9a6…` served byte-for-byte (HTTP 200), the two 10 December-only scripts gone (404), no `Set-Cookie` on any response, and the Content-Security-Policy header present on every file checked. The founder republished the separate verifier Repl; wnsp.io was not affected.

## Release of 24 December 2026

- **Release:** built twice from revision `1f22014f`; both archives byte-identical: SHA-256 `7ef7df175fdefb1d574bd5f356a79190767b56d906e49b72d944292297b5a189`.
- **Checks:** package check, website-separation check, Chromium and Linux WebKit browser checks passed (the first WebKit launch timed out; the retry passed). No physical phone test of this release.
- **Hosted:** the files served by https://wls-verify.live/ matched this release on 24 December 2026, with no cookie.
- **Limit:** the revision is not yet all on the public repository, so outside reviewers cannot yet rebuild it.
