# Local WLS Verifier: proposed affordable-device resource baseline

Status: **proposal, not an Android support certification**. Prepared 2026-11-27.
This addresses the device/resource gap in the [capability and trust inventory](wls-capability-trust-inventory.md).
No verification, cryptographic, trust, source-size, cycle or deadline limits are relaxed.
Bluetooth, native transport and legacy Android expansion remain stopped.

**28 November clarification:** the founder has approved the separate
[Stage 0 policy baseline](wls-device-resource-baseline.md): feature-based
access goals, unchanged pinned budgets and no weakened verification.
That decision does not approve this study's proposed RAM tiers, physical-device
tests, transport work or Android compatibility claims.

## 1. Reproduce synthetic engine checks first

From the workspace root, with the existing frozen dependencies installed:

```sh
mkdir -p generated-artifacts/wls-verifier-resources
node_modules/.bin/node --import tsx scripts/benchmark-wls-verifier-resources.ts \
  > generated-artifacts/wls-verifier-resources/engine.json
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/wls-verifier-resources.test.ts scripts/wls-portable-proof.test.ts \
  scripts/wls-portable-replay.test.ts
```

The command accepts **no proof path or URL**. It generates disposable P-256
synthetic issuers in memory, uses a fixed verification clock and imports the
actual shared verifier/replay engine. It reads no application keys, trust store,
database, participant file or recording, and makes no network requests. Child
processes receive only basic process environment settings, not project secrets.
Generated reports are ignored by Git and deployment; do not add private inputs.

Two sequential, fresh Node processes use 64 and 128 MiB V8 old-space ceilings;
each has a 20-second hard process deadline. Each fixture gets two warmups and ten
measured runs. A nonzero child exit, timeout or wrong outcome makes the parent
fail. Run on an otherwise idle host; keep failures as failures, not measurements
of successful verification. Record the printed Node/V8, architecture, CPU, host
memory, date and source fingerprints with the results.

Cases: all three supported replay profiles; exactly 256 KiB compiled native
program; exactly 2,048 **VM cycles, not instruction count**; signed result
mismatch; signed forbidden instruction; 1, 100 and 1,000-block file chains;
1,001-block, over-program, over-cycle and 768 KiB-plus-one-byte proof rejection;
and altered-signature rejection. The large compiled fixture is synthetic
instruction data, not evidence that the website compiler emits that exact shape.
The suite does not claim every input at the outer proof-size ceiling is valid.

Timing covers verification and replay separately (p50/p95). Endpoint heap samples
include retained fixtures but miss transient peaks. Process maximum RSS includes
imports, compilation/fixture construction, native crypto and the TypeScript
loader. A V8 old-space ceiling is **not** a process RAM ceiling or an Android
memory class. These are host-engine diagnostics, not browser-worker startup,
UI latency, Android low-memory-killer, battery, temperature or physical-device
measurements. The 20-second harness deadline does not replace the app's
three-second replay watchdog.

### Browser functional control

Use an isolated, synthetic-only candidate; this does not alter the running
Preview, its issuer trust or its output directory:

```sh
node_modules/.bin/node node_modules/vite/bin/vite.js build \
  --config artifacts/wls-verifier/vite.config.ts --mode verifier-release \
  --outDir ../../generated-artifacts/wls-verifier-resources/site
node_modules/.bin/node --import tsx scripts/check-wls-verifier-browser.ts \
  chromium generated-artifacts/wls-verifier-resources
```

The existing browser check serves loopback-only assets, uses the actual UI,
verifies signatures and replay, rejects altered data, checks restrictive
main-page/worker network policy, prepares the cache, stops the asset server and
reloads with the browser offline. It uses bundled synthetic examples, **not**
the larger dynamically signed engine fixtures. Passing this is desktop Chromium
functional evidence only, not an Android benchmark, physical radio isolation,
browser-process cold restart, independent hosting or an independent VM.

## 2. Features and unchanged hard limits

| Feature | Existing requirement / boundary | Failure or limitation |
| --- | --- | --- |
| Prepare public app shell | Secure context, service workers, Cache Storage, correct scope; UI allows 12 seconds to gain control and a 1.5-second cache handshake | Must show ready; an open tab alone is not preparation or a disconnection test |
| Select and authenticate proof | Local readable file, UTF-8/canonical encoding, Web Crypto SHA-256 and ECDSA P-256; at most 786,432 bytes (768 KiB); whole-proof worker with ten-second elapsed deadline | Reject larger/altered/untrusted/unsupported files; cancel/timeout never approves a partial result; never upload or verify on the main page as a fallback |
| Verify build payload | Compiled UTF-8 program at most 262,144 bytes (256 KiB), matching supported signed profile and digest | Size acceptance is not execution acceptance |
| Replay build | WLS-PY/1, WLS-CORE/1, WLS-CORE-LAUNCH/2 only; at most 2,048 cycles; dedicated worker terminated on cancel/error/completion or three-second timeout | Match must include cycles and result digest; slow/unsupported input does not become a match |
| Verify file acknowledgement | At most 1,000 ordered, independently hashed blocks ending at the signed checkpoint | Not a full chain, live finality, proof of original file bytes or proof someone read it |
| Exact build block link | Separately selected opening file, at most 2 KiB; must match verified signed claim | Replay alone never establishes Explorer linkage; legacy proof may lack a link claim |
| Managed trust / rollback floors | IndexedDB commit, authenticated current checkpoint and device clock; retain expired checkpoint as rollback floor | Offline cannot discover new revocations; expired/changed trust requires re-verification, not bypass |
| Recovery | Save proof and required references separately before disconnecting; reselect after reload | Selected private proofs are not persisted by this app; audit summary is not a proof |

See the executable limits in `shared/wls-portable-proof.ts`,
`shared/wls-portable-replay.ts`, `shared/vm-security.ts`,
`shared/wls-build-link.ts` and `artifacts/wls-verifier/src/verifier-client.ts`.
### Whole-proof worker update

File reading, fatal UTF-8 decoding, canonical parsing, issuer signature checks,
program/record digests and the entire file-chain loop now run in one disposable
dedicated worker per attempt. It imports the **unchanged shared verifier**; there
is no alternate parser, relaxed schema or main-page verification fallback.
The File is cloned to the worker without first reading or parsing it on the page.
The existing 768 KiB input, 256 KiB program, 1,000-block and 2,048-cycle limits
remain unchanged. Replay still has its separate three-second limit.

A new **ten-second whole-verification deadline** covers startup, file read,
pin resolution, cryptographic work and final managed-trust readback. This is
an elapsed-time safety bound, not a performance target or memory ceiling.
Browser suspension can delay page timers; it is not a hard OS/process deadline.
No browser API here reserves RAM or imposes a per-worker heap cap.

The worker asks the page for exactly one issuer pin after canonical parsing.
Bundled-pin precedence and authenticated managed-checkpoint storage remain on
the page; a managed result is approved only after re-reading the current,
same-sequence checkpoint. Worker completion does not bypass expiry, rollback,
storage failure or later replay/link/audit trust checks. Structured-cloned claim
objects are re-frozen before approval. Only Preview test tools may retain an
already verified bundled-key build's source text for the existing altered-copy
download; the release build does not return that text.

Cancel verification keeps the selected file for an explicit retry and clears
any result. Replacing the selection, changing displayed trust, clearing the
page or unmounting aborts the current attempt. Completion, cancellation, timeout,
startup/clone error, worker error and unreadable messages terminate the worker.
Late result/pin/trust continuations cannot approve an abandoned attempt. No
automatic retry, upload, new telemetry or proof persistence is introduced.
The isolated verification browser check also delays the verification client's
actual initial issuer-lookup and final authenticated trust-read promises. This
is a test-build-only wrapper, not a production hook or a delayed worker message.
Both unchanged-trust controls must succeed. The additional 120-cancellation run
alternates 1,000-block file lookups and 256 KiB program approval readbacks,
keeping four cancelled approvals outstanding before releasing or rejecting them.
Native workers must close before release; late lookups must not post pins, and
late results/errors must leave a newer synthetic proof approved. A fresh proof
and replay must still work in that same page.

`generated-artifacts/wls-verification-approvals-<engine>.json` records the
separate approval run. Chromium uses the existing fixed retained-heap/DOM
budgets at a warm baseline and six post-release checkpoints. WebKit reports
functional checks without inventing a retained-memory verdict when its runner
has no precise collection/heap diagnostic. These measurements exclude worker
transient heaps and process RAM; they are not physical-device certification.
Separate small block-link/reference imports and trust-update imports are not
moved into this proof worker.

Reproduce the isolated browser and lifecycle checks:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/wls-verifier-verification-job.test.ts scripts/wls-verifier-resources.test.ts \
  scripts/wls-portable-proof.test.ts scripts/wls-portable-replay.test.ts
node_modules/.bin/node --import tsx scripts/check-wls-verifier-verification-browser.ts chromium
node_modules/.bin/node --import tsx scripts/check-wls-verifier-trust-browser.ts chromium
node_modules/.bin/node --import tsx scripts/check-wls-verifier-verification-browser.ts webkit
node_modules/.bin/node --import tsx scripts/check-wls-verifier-trust-browser.ts webkit
```

The first browser command builds a disposable candidate under ignored
`generated-artifacts/`, uses only in-memory disposable signing authority and
strictly allows loopback shell GETs. It exercises all resource fixtures through
the actual UI, including the exact program ceiling and 1,000-block chain, plus
late-chain tampering, noncanonical bytes and deeply nested hostile record data.
Native successful events are held and delivered to their original handlers to
test cancellation, replacement by a freshly verified selection and timeout.
Page timers and controls must remain usable and every created worker must be
terminated; these are functional controls, **not a phone latency benchmark**.
The second browser command additionally holds a native managed-proof result
while independently expiring, replacing or making its stored checkpoint
unreadable, with periodic UI refresh paused. Only unchanged trust may publish it.

Desktop Chromium passed these controls. WebKit initially could not launch
within the existing browser launch timeout. On 2026-11-29, the disposable
desktop WebKit environment recovered without changing that timeout or the app;
both requested suites passed on WebKit 27.2. See the
[native WebKit evidence and recovery limits](wls-verifier-webkit-check.md).
This does not establish fresh-cache startup reliability. No physical-device
support, RAM tier or performance certification follows from these checks.

## 3. Proposed feature-specific device targets

These are **test-entry hypotheses**, not enforced RAM/OS gates or measured
minimums. Do not buy hardware or run physical tests without separate approval.
Use existing or borrowed hardware first; no purchase was made for this work.

| Tier | Proposed hardware / environment | Candidate workload | Status |
| --- | --- | --- | --- |
| Very low cost | 2 GB physical RAM / 32 GB storage, Android Go device with an updated browser and still-supported OS security | Prepare/reload, small build proof/replay and 1/100-block file proofs first; attempt larger fixtures separately | Untested; memory pressure, 32-bit runtime, storage and background process killing are risks |
| Low cost | 4 GB physical RAM / 64–128 GB storage, supported Android security updates, current stable Chrome | Same controls plus maximum compiled-program, cycle and 1,000-block chain cases | Untested proposed reference tier, not a requirement to purchase a newer phone |
| Already owned older phone | Record exact model, physical RAM, Android version, security patch and browser build | Synthetic local checks only until security status and separate authorization are known | Untested; computational success cannot repair an unsupported OS |

Use one foreground verifier tab. For the first authorized trial, reserve
**100 MiB free local storage as a provisional operating margin**, not a measured
minimum or guaranteed origin quota. Measure actual shell-cache bytes, free disk
and repeated-run growth instead of treating total phone storage as available
space. Do not count virtual RAM as physical RAM. No minimum CPU core count,
frequency or advertised total RAM proves that a browser will receive enough
memory.

### Available hardware candidates, not devices in this workspace

Public pages checked 2026-11-27. Listings identify obtainable product classes;
availability, price, regional RAM variants and update policy need reconfirmation
before any separately approved acquisition.

| Candidate | Sourced specification / availability | Security constraint and evidence status |
| --- | --- | --- |
| Samsung Galaxy A17 5G | [NZ retailer listing](https://www.techcrazy.co.nz/products/samsung-galaxy-a17-4gb-128gb-5g-dual-sim-black-brand-new): 4 GB / 128 GB, NZ$339 sale / NZ$429 RRP, listed for pickup; parallel import | [Samsung A-series page](https://www.samsung.com/us/smartphones/galaxy-a-series/) lists 4 GB / 128 GB A17 and six-year update messaging; confirm exact regional SKU, delivered patch and update end date. Not owned or measured here |
| HMD Key | [Manufacturer specifications](https://www.hmd.com/en_int/hmd-key/specs): 2 GB / 32 GB, Unisoc 9832E, Android 14 Go; current catalogue page, local stock/price not established | Two years of quarterly security updates from global launch, not purchase; check remaining support. Virtual RAM is not additional physical capacity. Not owned or measured here |
| Nokia G22, already-owned/used comparison only | [Manufacturer specifications](https://www.hmd.com/en_int/nokia-g-22/specs): 4 GB / 64 GB, Unisoc T606, shipped Android 12 | Three years security updates from global launch, not resale; current patch coverage not established. Not a secure-use recommendation or verified available used stock |

No Galaxy S8/legacy compatibility work is reopened. If an older owned handset
cannot receive supported browser/OS fixes, list it as **unsupported for the
proposed secure-use baseline**, even if a synthetic calculation works.

## 4. Supported, unsupported and untested must stay separate

**Supported by the implementation, subject to trusted distribution and the
measured environment:** the bounded local proof/profile operations above.
Existing accepted Samsung recordings demonstrate specific offline checks only;
they did not establish an affordable-device timing/RAM baseline.

**Unsupported:** oversize proofs/programs/chains; unknown profiles or malformed
instructions; skipped signature/hash/trust checks; replay of external effects;
server verification/upload fallback for private proofs; live revocation or
complete history while disconnected; reconstructing lost private proofs from
an audit summary. Insecure HTTP/non-secure contexts cannot prepare this app.
The proposed secure-use baseline excludes unsupported OS/browser security
versions; this is a security classification, not a newly implemented version gate.

**Untested:** each hardware candidate above; Android Go; low-RAM and 32-bit
Android browsers; Samsung Internet/Firefox/in-app WebViews; private-mode
persistence; thermal/battery-saver/background behavior; browser-process restart,
reboot, quota denial, OS eviction and prolonged offline retention on those phones.
Do not promote a phone from this group merely because desktop Chromium passed.

Browser constraints, checked against external documentation:

- [Google Chrome requirements](https://support.google.com/chrome/a/answer/7100626?hl=en)
  currently specify Android 10 or later. This is Chrome's floor, not a verifier
  compatibility or security guarantee; Android 10 alone does not mean the OS is
  still patched. No historical browser installation or downgrade is recommended.
- [SubtleCrypto](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto)
  and [service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)
  require an appropriate secure context. Loopback is a development exception,
  not permission to disable TLS, CSP, browser sandboxing or certificate checks
  on a phone. A downloaded `file://` HTML is not this prepared offline app.
- The ES2022 bundle requires a compatible JS engine, including `Object.hasOwn`,
  UTF-8 fatal decoding, File/Blob reads, inline dedicated workers under the
  shipped CSP, service workers, Cache Storage and (for managed trust) IndexedDB.
  Checking an API name exists is insufficient: exercise the actual algorithms,
  worker start/termination and committed storage operations.
- [Storage and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria):
  quota estimates are not reservations; best-effort caches and IndexedDB may be
  evicted and private-mode data may disappear on exit. Home-screen installation
  and a ready badge do not guarantee retention. Do not clear stored trust merely
  to get past a rollback, expiration or quota error.

## 5. Separately authorized physical-device protocol

**No new physical-device evidence was collected or authorized by this task.**
The following is a proposed protocol, not a request to resume native transport.
Use only synthetic proofs and disposable, separately delivered trust. Do not
enable USB debugging, attach a personal phone, purchase devices, install a
different OS/browser, publish a release or collect private footage without the
owner's explicit approval.

1. Record only model/SKU, physical RAM, CPU/architecture if known, OS version,
   security patch date, full browser build, free storage, battery/temperature
   state and verifier release digest/origin. Omit serials, IMEI, accounts and
   personal filenames. Record how the release/trust digest was authenticated
   separately from NexusOS; shared-origin Preview cannot establish independence.
2. While online, prepare the app and save synthetic proof + exact same-receipt
   block-link/reference files locally. Confirm cache readiness. Record preparation
   elapsed time and cached shell bytes separately from verification.
3. Turn off Wi-Fi and mobile data, explicitly inspect those settings, then reload
   the prepared URL. Re-select files. Verify the original, replay MATCH for each
   profile, and independently compare the saved public block fields when a
   link claim is present. An offline browser cannot open live Explorer.
4. Measure cold first import/replay, then two warmups and ten consecutive runs
   per size/cycle tier; record p50/p95, maximum, UI responsiveness, cancellation,
   timeouts and memory measurement method. If browser memory tools are unavailable,
   write **not measured**, never infer memory from advertised phone RAM. Test all
   rejection controls before accepting a tier. Signature mismatch must be paired
   with the exact locally copied original, not a proof retyped through a note app.
5. Keep the three-second replay deadline. Proposed usability target: each supported
   replay finishes inside that deadline, verification p95 below two seconds for
   small cases and below five seconds for the 1,000-block case; these are approval
   criteria to evaluate, not results. Report large cases failing the target
   separately; do not label the whole phone unable to verify small proofs.
6. After separate consent for disruptive tests, background/resume, terminate and
   reopen the browser, and reboot without reconnecting. On a disposable browser
   profile only, exercise storage loss/denial and trust expiration/rollback.
   Record lost selection, cache readiness, retained trust floor, recoverability
   and any forced process death. Never clear a participant's real trust store.
7. On cache loss, no guaranteed offline cold start exists: preserve the saved
   proof, reconnect only when permitted, authenticate a current release/trust
   externally and prepare again. On expired/compromised trust, get an authenticated
   update; never reset roots in-band, backdate the clock or remove expiry checks.
   On replay timeout, report incomplete; retry the same local file once in a
   foreground idle tab, then stop or use an already approved capable device.

Retain results locally. Share only an approved aggregate row: case label, bytes,
block/cycle count, outcome, timing, measurement method and recovery behavior.
No private proof, program, output, hashes identifying participant records, trust
opening values or recordings belong in telemetry, issues or public benchmarks.
Support approval must name the exact feature, device/browser/release and tested
conditions; it must not promise universal Android compatibility.

## 6. Results

The companion [synthetic measurement record](wls-verifier-resource-results.md)
records this task's actual engine and browser outcomes. It is intentionally
separate from the future physical-device acceptance table, which has **no new
rows**. This proposal does not close Stage 0, establish independent distribution,
authorize publication or resume Bluetooth/legacy native work.
