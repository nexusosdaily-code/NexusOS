# Source-locked streaming hashing dependency

## Local release

- Dependency: `@wls/streaming-hashing`, exact version `0.1.0`.
- Execution profile: `WLS-BINARY-STREAM/1`.
- Callable program: `stream.sha256`.
- Consumer/lock tooling: existing `WLS-PACKAGE/1` / `WLS-LOCK/1`.

This repository-local dependency packages the existing streaming compiler and
interpreter. It does not replace `@wls/binary-hashing` 0.1.0, change its
`WLS-BINARY/1` behaviour, or publish anything to a package registry.

The canonical program is
`shared/wls-binary-stream-library/0.1.0/sha256.wls`:

```text
WLS-BINARY-STREAM/1
SHA256_STREAM ["digest","input"]
RETURN ["digest"]
```

A browser/Node-safe embedded source copy is compared byte-for-byte with that file
in the package tests. The reviewed fixture lock independently pins its SHA-256
as `3c23dd2577286d76b05aa78ec7ac6144ac15945f7e04a62b35edd699c224a6d0`.
Changing either source copy without reviewing the pinned lock fails verification.
Hash equality establishes exact reviewed bytes, not authorship or cryptographic
security by itself.

## Use

The complete manifest and reviewed lock are in
`scripts/fixtures/wls-streaming-package.json` and
`scripts/fixtures/wls-streaming-package.lock.json`. Load their text through your
own trusted application boundary; the dependency does not read files or fetch
packages.

```ts
import { createLockedStreamingPackageExecution } from "./shared/wls-package-lock";

const controller = new AbortController();
const job = await createLockedStreamingPackageExecution(
  manifestText, reviewedLockText, "stream.sha256",
  { input: declaredByteCount }, { signal: controller.signal },
);
try {
  // Supply consecutive Uint8Array chunks of 1–65,536 bytes in input order.
  // Await each acknowledgement before supplying the next.
  for await (const chunk of yourTrustedProducer) await job.write("input", chunk);
  job.end("input"); // Explicit EOF is required, including for empty input.
  const result = job.finish();
  // result.value is the lowercase SHA-256 digest.
  // result.hashedBytes / declaredBytes and instruction trace are also returned.
} finally {
  job.cancel(); // Idempotent after successful completion.
}
```

The producer above belongs to the calling application, not the WLS VM. The
dependency accepts no URLs, callbacks, filenames, storage handles or network
capabilities. A lock must be reviewed and supplied explicitly; execution never
regenerates a rejected lock.

The synchronous and ordinary async whole-buffer execution APIs reject streaming
source with an explicit push-API error. They do not pretend to return a completed
hash or silently collect the entire input.

## Preserved bounds and cleanup

- The declaration is an exact plain data object with only `input`, containing
  a nonnegative safe integer no larger than 256 MiB.
- Its value is captured synchronously, before asynchronous lock verification.
  Getters, inherited declarations, symbols and extra keys are rejected.
- The exact verified source snapshot is compiled and executed; source is not
  looked up again after verification.
- Cancellation before or during verification rejects before job admission.
- The existing VM retains its 64 KiB per-chunk ownership limit, 8,192 nonempty
  chunk work limit and 256 MiB cumulative byte allowance. The chunk-count bound
  can be reached before the byte allowance if producers send very small chunks.
- Pending writes own their copy before an ordinary task yield. Caller buffers
  may be reused after submission; they are never erased by the VM.
- EOF must match the declared length. Overlapping writes, oversized chunks,
  wrong input names, incomplete EOF and operations after closure reject.
- Owned chunks are cleared and active hash state destroyed on failure,
  cancellation and completion. Job cancellation does not cancel other jobs.

The 64 KiB ownership bound is not a process-heap/RSS guarantee and excludes
caller-owned buffers, cryptographic state, other jobs and runtime overhead.
Embedders still need their own concurrent-job admission policy.

## Verification

`server/wls-streaming-package.test.ts` exercises the actual manifest, pinned
lock, source compiler and streaming execution. It checks independent Node/OpenSSL
digests at padding/chunk boundaries, an input crossing 1 MiB, strict metadata,
tampered manifest/lock/source rejection before admission, declaration/source/chunk
snapshot behaviour, cancellation during verification, independent concurrent
cancellation/recovery and explicit rejection by whole-buffer APIs.

The existing `npm run test:browser-locked-binary` gate now requires both the
retained package and this streaming package in Chromium, Firefox and WebKit.
Its parent verifier independently checks all streaming vector sizes/digests,
byte/chunk accounting, logical ownership peaks, ten rejection controls, three
cancellation controls and recovery/snapshot digests. Old evidence lacking this
streaming section no longer passes the gate. Native lifecycle and environment
tests retain their distinct synthetic-fixture scope.

The native package vectors run up to 1,048,577 bytes. They are not a new
256 MiB maximum-size run; prior streaming-VM maximum-size evidence is separate.
Desktop engines do not establish physical-phone behaviour.

## Security and performance scope

SHA-256 still executes in the established TypeScript host implementation. This
is actual WLS source compilation/execution around that host, not WLS-written
cryptography, encryption or message authentication.

The [matched-work benchmarks](wls-streaming-benchmark.md) establish no WLS speed
advantage. This dependency closes a source-integrity and reuse gap; it is not a
speed optimisation. No wallets, private files, Wave Vault or live P2P paths are
changed, and no extra whole-file prehash is added to transfers.

## Completed internal audit — 3 November 2026

- Configured `test:all` workflow: **311 files / 12,569 tests passed**, with five
  conditional files / 59 tests skipped. All 13 chained guards passed, including
  TypeScript. Database tests used the existing disposable socket-only fixture.
- Fresh `npm run build`: **297 files / 12,232 tests passed**, four conditional
  files / 54 tests skipped; client/server bundles, generated-source/documentation
  checks, bundle budgets, Wave Vault navigation, preloads and startup guards passed.
- Native Chromium, Firefox and WebKit passed both source-locked packages. Each
  engine verified 11 streaming digest vectors, ten rejection cases, three
  cancellation cases, independent recovery and pending-input/declaration snapshots.
- Native corrupt-lock and missing-engine controls passed with their specific
  expected failures, not merely any nonzero exit.
- Relocated source and asset-free ESM/CommonJS bundles ran offline with an
  independent Node digest and zero network attempts beyond the deliberate
  sensitivity probe.
- The public homepage rendered. No signed-in UI changes were made or verified.

The first broad run exposed copied fixture inventories missing new local
imports and an environment-only verifier mock needing the new export. These
were repaired while retaining actual lock/digest validation elsewhere.
A later release run hit an unrelated five-second diagnostic-scan timeout; that
scan now searches production modules rather than synthetic `.test.ts` literals.
Its assertions and deadline are unchanged, all 179 guard tests passed, and both
the fresh full workflow and release build above subsequently passed. Earlier
failed runs were not counted as successes.

These are internal engineering checks, not an independent security certification,
physical-device audit or a new maximum-size package execution measurement.
