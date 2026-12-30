# WLS streaming SHA-256: matched-work benchmark

Run `npm run benchmark:wls-streaming` for the retained Node comparison.
Run `npm run benchmark:browser-wls-streaming` for actual Chromium, Firefox and
WebKit, or `npm run benchmark:browser-wls-streaming -- --max` for the inclusive
8 MiB/five-round browser experiment.

These are bounded synthetic experiments, not a new dependency release or
an integration into Wave Vault, private files, wallets or live P2P. SHA-256
remains established Node/OpenSSL or TypeScript host code, not a WLS-written
cryptographic primitive.

## What actually runs

Three implementations hash the same deterministic 4 MiB byte input, in three
measured rounds:

1. Node/OpenSSL incremental SHA-256.
2. Existing `BoundedSha256` TypeScript host adapter.
3. Actual compiled/interpreted `WLS-BINARY-STREAM/1` source, including admission,
   instruction handling and finalisation:

```text
WLS-BINARY-STREAM/1
SHA256_STREAM ["digest","input"]
RETURN ["digest"]
```

Each uses 64 KiB chunks, one owned copy per pending chunk, an ordinary timer
task before each update, and chunk clearing before acknowledgement. Direct
host lanes reproduce the interpreter's snapshot/yield policy. No lane queues
the whole workload as pending chunks. This compares the scheduled interfaces,
**not maximum raw cryptographic throughput**.

Input generation, independent whole-input Node digest calculation and equal
one-chunk warm-up are outside measured intervals. The measured execution order
rotates each round to avoid always measuring WLS last. Verification happens
after each measured operation and must pass before publishing a successful
report. WLS byte counts, instruction trace, completed state and zero retained
owned bytes/active hash are asserted.

The callable harness limits experiments to 8 MiB and five rounds; the command
uses fixed defaults, accepts no user file path and makes no network/database
requests. `generated-artifacts/wls-streaming-benchmark/result.json` is reset
to RUNNING and becomes PASS only after every measurement verifies, or FAIL
when the experiment throws. Generated reports are ignored by Git/deployment.

## Initial local measurement — 3 November 2026

| Implementation | Median elapsed time | Sample range |
|---|---:|---:|
| Node/OpenSSL, matched scheduling | 83.61 ms | 79.10–99.68 ms |
| Bounded TypeScript host | 103.66 ms | 95.89–104.42 ms |
| Compiled WLS streaming execution | 100.43 ms | 99.47–108.84 ms |

All lanes produced:

```text
a117210941a0b00dcb2d8577e680d84b6fa0eaf760d2afc654c953b9859d54fa
```

Each run used 64 chunks and at most 65,536 logical owned chunk bytes. This
excludes the caller-owned 4 MiB input, cryptographic internal state, runtime
heap/GC overhead and other jobs; it is not a process-memory measurement.

Three samples on one host do **not** establish that WLS is faster than the
bounded host, or explain the small difference between those two medians.
The observed spread overlaps. That original Node run provides no browser,
physical-phone, cloud-storage or end-to-end P2P throughput evidence. The desktop
browser experiment below is separate evidence, not a reinterpretation of the
Node timings.

## Actual desktop browser experiment

`scripts/benchmark-browser-wls-streaming.ts` serves a loopback-only static
fixture bundled from `scripts/fixtures/wls-streaming-benchmark-browser.ts`.
The browser-safe implementation in `scripts/wls-streaming-browser-benchmark.ts`
is also exported by `scripts/wls-streaming-benchmark.ts`; the retained Node
lanes are unchanged. The fixture does not import or start the application.

Both browser lanes run on the page's main thread:

1. Existing `BoundedSha256` TypeScript host.
2. Actual source compilation and execution through
   `createStreamingBinaryExecution`, with the `WLS-BINARY-STREAM/1` program above.

The same deterministic bytes, 64 KiB owned copies, per-copy ordinary timer
yields, clearing, byte/chunk budgets and finalisation checks apply to both.
Compiler/admission overhead is inside WLS elapsed time. Input generation,
independent Node/OpenSSL oracle generation, equal one-chunk warm-ups, an idle
responsiveness baseline and safety/negative controls are outside measured
samples. Only one lane/sample runs at a time and the two-lane order rotates
each round. Both lanes ultimately use the same existing TypeScript SHA-256
host implementation; this is not WLS-written cryptography.

### Responsiveness measurement

An independent native `setInterval(..., 1)` runs during each measured sample.
Each timer task activates a real fixture button and its event handler records
progress. The report includes:

- scheduling-inclusive elapsed milliseconds;
- timer-task and button-handler counts;
- maximum and nearest-rank p95 inter-task gaps, including the final gap from
  the last timer task to sample completion;
- a separate approximately 100 ms idle baseline with the same observer.

The timer and handler overhead is included equally in both lanes. Native
timer clamping, clock precision, OS scheduling, background load, JIT and GC
affect these measurements. Button activation is **timer-driven synthetic
activation**, not trusted physical input, input-to-paint latency, frame rate
or a measured human interaction. Positive progress alone does not prove that
controls never pause; inspect the gap measurements as well as elapsed time.
There is no universal latency threshold or production responsiveness claim.
Samples of at least 16 chunks must show timer and control progress; shorter
ones can complete before an independently clamped native timer fires.

Cancellation is not timed as a successful hash. Pre-aborted jobs reject before
allocation; pending and after-first-chunk aborts must reject on an ordinary
timer task, release owned bytes, destroy any live hash and allow independent
recovery. Every host path clears its owned chunk and destroys the hash in
`finally`; every WLS path calls `cancel()` in `finally`, including an abandoned
idle job. Borrowed caller input is not erased by either lane. The synthetic
caller input is cleared after the full experiment.

### Native isolation and fail-closed evidence

The runner follows `scripts/test-browser-wls-binary.ts`: Nix Chromium uses its
own `/repl/tools/bin/chromium` executable without downloaded-browser library
overrides. Only downloaded Firefox and WebKit receive the realised, pinned
closure from `scripts/browser-host-libraries.nix` and its software-renderer
settings. Browser children receive a narrow non-application environment, fresh
nonpersistent contexts and no application credentials or account state.

The server has a strict CSP: default-deny, self-only scripts, no connections,
workers, forms, base URL changes or framing. Its only valid resources are the
fixture HTML and bundle. Context routing also rejects other resource requests.
No application files are served, user files read, production state changed,
wallet actions performed or network services called. Service workers are
blocked and empty native worker inventories are required before context close.

The report at
`generated-artifacts/wls-streaming-browser-benchmark/result.json` points to a new
RUNNING report **before argument validation, bundling or native engine startup**.
Concurrent runs use a latest-admitted-attempt policy: admission is the atomic
replacement of this relative symlink. Each attempt atomically updates only its
own `attempt-<uuid>.json` alongside it. An older run's eventual PASS or FAIL can
never replace the newer run's evidence, including if the newer process is killed.
There is no stale lock to clear before retrying. Keep the target file with the
pointer when copying a report directory, or dereference the pointer to export
just the current JSON. Attempt reports remain local diagnostic output until the
directory is removed.
PASS requires the exact requested engine inventory in order, every digest
verified by the independent Node/OpenSSL oracle, exact WLS trace/accounting,
finite timing evidence and all native controls. Errors, including unavailable
engines, update that attempt's report with FAIL and produce a nonzero exit. An abruptly
terminated run can leave RUNNING, never valid PASS evidence for that attempt.
Reports are ignored by Git and deployment.

All three engines run by default. An explicit engine subset is permitted for
diagnosis, for example `npm run benchmark:browser-wls-streaming -- firefox`;
its report says `fullMatrix: false` and is not three-engine evidence. Unknown
or duplicate engine names fail. `--preview` keeps the isolated fixture on
loopback port 5001 for 60 seconds after the audit for visual inspection; extra
visits do not enter benchmark evidence.

Each engine must pass these native negative controls before measurement:

- an incorrect expected digest and a deliberately corrupted host digest are
  rejected against the independent oracle;
- substituting microtasks for ordinary chunk timer yields starves the
  independent native interval/control observer and must reject the sample;
- pre-cancellation, pending cancellation, after-first-chunk cancellation,
  successful recovery, owned-copy clearing and hash destruction are checked
  independently for each lane, plus explicit disposal of idle WLS execution;
- invalid experiment bounds are rejected before input allocation;
- dynamic evaluation, a forbidden fetch and forbidden worker creation are
  rejected by native CSP, with observed violation directives. These controls
  run from an ordinary page task, not debugger evaluation. Worker denial may
  arrive as an asynchronous native error event, not a constructor exception.

The parent independently rejects incomplete/reordered engines, bad digests,
missing samples/controls/CSP evidence, invalid timings, missing control
progress, excessive owned bytes and inconsistent summary statistics. Missing
engine handling was also exercised with an intentionally absent downloaded
browser cache: Firefox startup failed, exit was nonzero, and a previous PASS
report was replaced by FAIL rather than reused.

### Local maximum-bound browser measurement

An isolated run on 3 November 2026 used 8 MiB, five rounds and 128 chunks per
sample in every engine. No other CPU test ran during these measurements.

| Desktop engine | Lane | Median elapsed | Elapsed range | Worst timer gap |
|---|---|---:|---:|---:|
| Chromium 152.0.7977.64 | Bounded host | 651.50 ms | 642.70-686.40 ms | 10.10 ms |
| Chromium 152.0.7977.64 | Compiled WLS | 646.40 ms | 645.00-676.60 ms | 7.30 ms |
| Firefox 157.0 | Bounded host | 740.00 ms | 722.00-775.00 ms | 21.00 ms |
| Firefox 157.0 | Compiled WLS | 754.00 ms | 715.00-756.00 ms | 11.00 ms |
| WebKit 27.2 | Bounded host | 1024.00 ms | 1024.00-1037.00 ms | 18.00 ms |
| WebKit 27.2 | Compiled WLS | 1024.00 ms | 1024.00-1026.00 ms | 10.00 ms |

Each sample had at most 65,536 logical owned bytes and matched the independent
Node/OpenSSL digest. Timer-driven button handlers ran in every measured sample:
160-171 tasks for Chromium, 128 for Firefox, and 128-129 for WebKit. Per-sample
p95 task gaps were 4.5-5.0 ms, 6-7 ms and 8 ms respectively. The larger maximum
gaps are reported rather than hidden by the medians. All 17 native safety and
negative controls passed per engine. The default 4 MiB/three-round matrix also
passed separately.

The elapsed ranges overlap within each engine: **no WLS speed advantage is
established**. Five synthetic samples from one desktop host do not establish
statistical superiority, cross-engine rankings, or universal pause limits.

## Audit and next decision

Tests cover empty input, SHA-256 padding boundaries, 64 KiB chunk boundaries,
the inclusive 8 MiB experiment maximum, exact digest/byte accounting and cleanup,
rotated order, odd/even median calculation, rejected sizes/round counts and an
incorrect host digest. The latter must fail against the independent Node oracle,
not silently produce a timing result.

The browser-focused unit tests additionally cover digest padding/chunk
boundaries, copy clearing and disposal after injected host errors, cancellation
and recovery, bounds, rotated order, responsiveness fields, and rejection of
forged/incomplete parent-side evidence. Run both suites with:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  scripts/wls-streaming-benchmark.test.ts \
  scripts/wls-streaming-browser-benchmark.test.ts
```

Keep production hashing unchanged. Native desktop browser execution is an audit
of this local experiment, **not evidence of physical-phone performance**,
mobile Safari/Chrome behaviour, live file-transfer responsiveness, cloud-storage
or end-to-end P2P throughput. No production integration is recommended from
these measurements. Preserve cancellation, bounded ownership, ordinary-task
yields and the existing single-pass transfer contract. Do not remove safety
yields for a favourable score, infer a speed advantage from overlapping sample
ranges, or add a whole-file prehash to production transfers.

### Separate reuse work

The subsequent [source-locked streaming package](wls-streaming-package.md)
packages this existing execution profile as `@wls/streaming-hashing` 0.1.0.
That is a separately identified dependency and integrity interface, not a
benchmark speed improvement. The retained non-streaming package and production
transfer paths remain unchanged.
