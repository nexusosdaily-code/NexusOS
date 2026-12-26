# Established-hash performance work

> Current integration status: see the
> [P2P operational audit](p2p-live-integrity-audit-20261103.md).
> The source-locked worker and negotiated Merkle checks are now connected to
> normal transfers in the workspace. The full WebKit transport gate remains
> blocked; the earlier measurements below do not qualify that new integration.

## Scope and status

This work improves byte handling around established SHA-256. It does not invent
a new cryptographic hash or claim that wavelength coordinates accelerate SHA-256.
All audit inputs are synthetic. No production files, wallets, databases or
participant keys are used.

The five stages below are an initial implementation and measured investigation,
not completion of a whole-ecosystem hashing migration.

### 1. Bounded browser-worker hashing

`client/src/lib/p2p-hash-worker.ts` exposes `hashBlobInWorker(blob, options)`.
The actual worker is `client/src/workers/p2p-hash.worker.ts`.

- Maximum file size: 256 MiB.
- At most one 64 KiB transferable input chunk awaiting acknowledgement per job.
- Reads remain in the originating page; cross-worker Blob reads failed in the
  tested Linux WebKit host. Actual transferred ArrayBuffers work in all three
  tested engines.
- Fresh worker per job; 60-second absolute deadline by default.
- Cancellation, worker/message errors, bad protocol responses and timeout
  terminate the owned worker and reject the operation.
- No silent main-thread fallback and no partial digest returned as success.
- Limits are per job, not an application-wide admission/concurrency controller.

This adapter is **not enabled in live P2P transfers**. A separate whole-file pass
would add work to the existing single-pass transfer. Cold workers were not
consistently faster than an equivalent 64 KiB main-thread Blob reader.

### 2. P2P reads, copies and retained memory

The existing sender now reads up to **64 KiB per Blob slice**, then sends
**16 KiB binary wire chunks** using views of that batch. It does not allocate an
extra sliced ArrayBuffer for every outgoing wire chunk.

SHA-256 remains incremental over exactly the bytes sent. The completion message,
ordered channel, per-wire-chunk backpressure, transfer cancellation, inactivity
timeout and progress ceiling remain in place. Four wire chunks share each full
local read: large-file Blob read count is reduced by approximately 75%.

This is fewer local reads, **not proof of a 4x transfer-speed increase**. Network
conditions, recipient work and RTC queues still affect end-to-end performance.

The receiver still retains the entire file pending verification. The logical
pending-payload limit is 256 MiB per transfer, up to four active transfers:
**1 GiB**, excluding Blob backing storage, input data, RTC queues and runtime
overhead. This audit does not claim a reduction in receiver memory. Streaming
unverified bytes to a user-visible file is not an acceptable shortcut.

### 3. Wave Vault integrity stream

Wave Vault already uses optimised Node SHA-256 and streaming backpressure.
The existing local synthetic 16 MiB stream benchmark measured roughly 15 ms
without a delayed sink and 43 ms with asynchronous sink backpressure in this run.
Observed queues peaked at 196,608 bytes, excluding the retained tail and runtime
overhead. These are not cloud-storage or production throughput measurements.

No Wave Vault implementation change is justified by these results.
New tests protect exact bytes, empty/boundary-sized files, corruption,
truncation, oversize rejection, backpressure and ownership of the retained tail.
Removing its copy would allow a reused upstream buffer to change pending output.

The stream withholds its last pending chunk until verification succeeds.
Earlier chunks can already have been streamed; it is not an all-file
confidentiality, authenticity or all-or-nothing delivery guarantee.

### 4. Experimental Merkle chunk verification

`shared/experimental-file-merkle.ts` provides a working **synthetic-only**
builder, proof generator and verifier:

- 64 KiB leaves, maximum 8 MiB input.
- SHA-256 leaf prefix `0x00`; internal-node prefix `0x01`.
- Ordered children; an unpaired node is duplicated.
- Exact index, leaf size, proof depth and canonical duplicate-sibling checks.
- Caller must independently trust both expected root and file size.

A 4 MiB file's proof contains six 32-byte siblings (192 binary bytes; a hex/JSON
encoding is larger). In the browser fixture, building the tree took about
61–102 ms and verifying one chunk about 1–1.2 ms. Building the tree is additional
work, useful if future resumable or selective-chunk verification needs it.

It is not a deployed wire format, resumable transfer feature, signature,
encryption scheme or authorisation mechanism. Roots/proofs are not published.
Plaintext hashes or deduplication indexes can reveal possession of known files.

### 5. WLS binary/hashing host foundation

`shared/wls-binary-hash-host.ts` defines `WLS-BINARY-HOST/1` and exports:

- `boundedBinaryView`: normalises binary views without invoking shadowed byte
  metadata accessors; rejects shared backing memory.
- `BoundedSha256`: bounded incremental hashing with exact declared byte count,
  maximum 64 KiB update and terminal success/error/cancellation state.
- `hashBlobHost`: one bounded Blob slice at a time, with AbortSignal checks.

These remain **TypeScript host APIs using the existing SHA-256 dependency**,
not native WLS implementations of cryptographic algorithms or a new hash.
The later [bounded WLS binary runtime](wavelengthscript-binary.md) connects
real compiled `WLS-BINARY/2` source to this adapter. That separate, opt-in
library execution profile adds owned byte values and a `SHA256` instruction;
it does not grant hashing to contract/Python VMs or retained collection
packages. It has stricter per-value and aggregate limits than this host API.
No wallet, live-transfer or privacy protocol adopts the new profile.

The retained [callable binary package](wls-binary-hashing.md) continues using
`WLS-BINARY/1`, with its original synchronous runtime, literal slice endpoints,
1 MiB aggregate budget and trace format. The richer `/2` interface does not
redefine that package or its profile. Earlier host-only results do not by
themselves verify either callable runtime.

The native binary-runtime verification is separate from the measurements
below. It checks compiled source, all byte values and offset views, SHA-256
padding/chunk boundaries, malformed source/inputs, memory/work limits,
cancellation and recovery in Chromium, Firefox and WebKit. These are
correctness/isolation checks, not new throughput measurements.

## Measurements and verification

Native Chromium, Firefox and WebKit each passed:

- Exact independent Node SHA-256 comparisons at 0, 1 MiB and 4 MiB.
- One warmup plus three timed samples per mode/size, alternating mode order.
- Cancellation after an actual worker target appears, then fresh-job recovery.
- Invalid sizes, chunk-before-start and premature-finish rejection.
- Actual ArrayBuffer transfer/detachment and a known `abc` SHA-256 vector.
- Nineteen actual worker jobs, expected worker-script identity and served asset
  requests, and zero remaining workers **before** closing the browser context.

The isolated fixture allows only its page and built scripts. CSP prohibits
connections; no application shell, real account, storage or network API runs.

Median 4 MiB Blob-read/hash elapsed times in this run:

| Engine | Main thread, 16 KiB reads | Main thread, 64 KiB reads | Cold worker, 64 KiB reads |
| --- | ---: | ---: | ---: |
| Chromium | 1123 ms | 360 ms | 430 ms |
| Firefox | 231 ms | 129 ms | 223 ms |
| WebKit | 4094 ms | 1087 ms | 1280 ms |

This comparison includes asynchronous Blob I/O and worker overhead, not RTC
delivery. Larger read batches and moving work to a worker are different changes;
do not attribute their combined difference entirely to worker execution.
First-task delay and maximum heartbeat gaps are recorded separately, not treated
as whole-UI rendering or physical-device evidence. The synchronous CPU-batch mode
is deliberately a stress comparison, not the live receiver's event timing.

The focused unit/integration audit passed **69 tests**. The existing native
Chromium UI test additionally transferred an 8 MiB binary file, checked exact
downloaded bytes and tested broadcast mute. The latter exercises the actual
updated P2P sender, not just the experimental worker.

Linux WebKit is not physical iPhone/iPad Safari. These results do not establish
mobile responsiveness, cross-network speed, a complete privacy programme,
absence of every vulnerability, or a passing whole-project release build.

## Reproduce

```sh
# Host, worker ownership, Merkle, stream and sender regression tests:
WNSP_PUBLISH_BUILD=1 DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  server/bounded-file-hashing.test.ts server/hash-vault-stream-audit.test.ts \
  server/p2p-batched-reads.test.ts server/p2p-file-integrity.test.ts \
  server/wls-package-lock.test.ts --maxWorkers=1

# All three native engines; no unavailable engine is counted as a pass:
node_modules/.bin/node --import tsx scripts/audit-hash-browser.ts

# Optional focused rerun; report explicitly lists only requested engines:
node_modules/.bin/node --import tsx scripts/audit-hash-browser.ts webkit

node_modules/.bin/node --import tsx scripts/audit-hash-memory.ts
node_modules/.bin/node --import tsx scripts/performance-vault-stream.ts

WNSP_P2P_BROWSER_TEST=1 WNSP_PUBLISH_BUILD=1 \
  DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run \
  server/p2p-files.browser.test.ts --maxWorkers=1
```

Browser engines and the existing pinned Nix host libraries must be installed.
The Nix-only distro preflight workaround does not bypass native execution.
Reports are written under ignored `generated-artifacts/hashing/`; the current
`browser.json` is reset to RUNNING at the start and becomes PASS only after all
requested engines pass. Older engine-specific files are not completion evidence.
