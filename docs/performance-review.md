# Performance review — 28 October 2026

Second implementation batch: see [database, streaming and cold-load verification](performance-stage-two.md).

## Scope and evidence

Reviewed translator/VM execution, frontend loading, Unicode search, polling,
Wave Vault listing/storage and live-video diagnostics/topology. This is a
targeted review, not an exhaustive audit of every route or background worker.
No production load test, database mutation, provider payment or application
restart was performed. No application performance changes were made.

Run the repeatable, synthetic CPU baseline with:

```sh
WNSP_PUBLISH_BUILD=1 DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
  node_modules/.bin/tsx scripts/performance-baseline.ts
```

The benchmark imports pure computational modules, never dispatches collected VM
effects and checks expected results before timing. It uses eight warmups and
31 samples per workload. Results below are one local Linux x64 run on Node
v22.23.4; warm timings exclude module loading and are not mobile/browser,
production latency, throughput or before/after improvement measurements.

| Synthetic workload | Median ms | Sample p95 ms |
|---|---:|---:|
| Compile 100 WLS emissions | 0.069 | 0.808 |
| Execute 100 precompiled WLS emissions | 0.047 | 0.352 |
| Compile and run 100 WLS emissions | 0.143 | 2.390 |
| Compile 400 WLS emissions | 0.130 | 0.225 |
| Execute 400 precompiled WLS emissions | 0.181 | 0.802 |
| Compile and run 400 WLS emissions | 0.291 | 2.094 |
| Compile 800 WLS emissions | 0.185 | 2.180 |
| Execute 800 precompiled WLS emissions | 1.075 | 21.067 |
| Compile and run 800 WLS emissions | 1.120 | 3.163 |
| Translate Python subset: 100 increments and conditional | 0.864 | 4.269 |
| Compile and execute that translated program | 1.267 | 3.432 |
| Unicode name search: CUNEIFORM, first page | 19.117 | 25.526 |

Short measurements are noisy: GC, JIT and competing work affect outliers.
Separate benchmark phases do not add up to a reliable total. Do not infer a
site-wide bottleneck or a speedup factor from these samples.

## Ranked opportunities

### 1. Unicode name search: measured local responsiveness opportunity

`shared/unicode-character-names.ts` scans the assigned ranges and constructs
names to calculate an exact total, even for a single page. Paging repeats this
scan. `client/src/components/unicode-name-search.tsx` already submits explicitly
and memoizes current query/page results; it does not search on every keystroke.

Consider a Web Worker to move search off the UI thread, followed by a bounded
cache of matching code points or an index. A worker primarily improves UI
responsiveness, not necessarily total elapsed time. Preserve exact substring
and alias semantics, scalar order, totals and pinned Unicode version. Test
worker loading under the real CSP. Measure on Safari and Samsung before
selecting a caching/indexing strategy.

### 2. Polling: code-derived request reduction opportunity

`client/src/pages/spectral-mirror.tsx` fetches two endpoints every 15 seconds:
eight scheduled requests/minute per mounted tab, plus its initial pair.
Its interval has no explicit page-visibility guard; browsers may throttle it.
Wave Vault has a 10-second interval with background polling disabled and
explicit focus/reconnect/pageshow refreshes to address receiver freshness.

Consider visibility-aware mirror refresh, deduplication/backoff and, where
useful, authenticated invalidation events. Keep an initial/focus/reconnect
refresh and bounded fallback polling. Do not restore stale incoming-file lists
or cache private responses across accounts. This predicts fewer requests, not
measured server latency savings.

### 3. VM: avoid cumulative copying and repeat compilation

`server/wnsp_vm.ts` copies register, agent, output and dirty-state containers on
every step. Growing output/state can cause cumulative copying. `runToHalt`
also recompiles each invocation; Python-subset execution reparses its translated
source. Existing small synthetic runs are already fast.

Consider a separate mutable run-to-completion core while preserving immutable
single-step/debugger behaviour, then a bounded cache of validated immutable
instructions keyed by source and compiler version. Never cache balances,
execution state, authorisation decisions or side effects. Keep cycle/source
limits, truncation rollback and post-halt commit semantics. Compare increasing
output, register and state-write workloads; this baseline covers emissions,
not every opcode or function call.

### 4. Frontend delivery: existing split chunks, further cold-load measurement

`client/src/App.tsx` already lazy-loads route pages; the Unicode catalogue also
loads name data dynamically. Existing build artifacts from 10:00 UTC contain
a Unicode names chunk of 1,771,029 raw bytes (375,546 gzip), a main index chunk
of 375,150 bytes (110,566 gzip), and a React chunk of 193,060 bytes (60,568 gzip).
These are local artifact sizes, not observed transferred bytes, current source
rebuild results or a claim that every route downloads the Unicode data.

Capture mobile cold-load waterfalls and parse/main-thread time before changing
chunking. Consider separating optional catalogue data only if it improves
actual routes without excessive extra requests. Avoid eager preloading.

### 5. Wave Vault: measure queries and storage readiness separately

`server/wave-vault-service.ts` already runs its listing/quota queries concurrently;
listing returns at most 400 rows. The route also resolves the wave address and
checks storage readiness concurrently. Private storage verification is cached
for 30 seconds with an in-flight check shared by concurrent calls.
Uploads use stream pipelines and downloads use CRC-validated read streams.
These protections and streaming behaviour should be retained.

Next measurements: list query plans at realistic file/grant counts, database
round trips, warm versus verification-due request latency, upload/download
throughput and memory, and slow-client backpressure. Consider indexes or
keyset pagination only after observing plans; none was added by this review.
Never trade privacy verification, grant/revocation checks, checksums or quota
locks for speed.

### 6. Live P2P: network capacity, not just VM/CPU

`client/src/components/VideoStreaming.tsx` maintains per-peer connections and
samples their statistics every two seconds with an overlapping-sample guard.
Fan-out can multiply broadcaster upload/encoding costs. As an illustration,
ten 2.5-Mbit/s video streams would require roughly 25 Mbit/s of upload before
audio/protocol overhead; actual negotiated rates can differ.

Measure frames, bitrate, loss, RTT and CPU on independent physical devices.
Consider adaptive bitrate/resolution and bounded diagnostic sampling first.
A media-forwarding service (SFU) would be a larger, separately scoped change;
a TURN relay improves reachability but does not by itself remove broadcaster
fan-out. Retain session revocation, recipient permissions and received-frame
evidence. Existing Safari/Samsung compatibility results remain direction- and
network-specific.

## Next order

Start with mobile Unicode-search measurement and visibility-aware public
polling, then isolated VM improvements. Measure API/database/storage timing and
multi-viewer streaming before larger infrastructure changes. Add acceptance
checks for result equivalence, memory, p50/p95, mobile responsiveness and
revocation/freshness alongside each optimisation.

## First implementation batch

Spectral Mirror now uses shared, cancellable public queries instead of its own
unconditional interval. Hidden-tab polling pauses, reconnect/focus/pageshow
refreshes remain available, duplicate observers share requests and failures are
disclosed without discarding the last successful data. Wave Vault's private
receiver queries and grant checks were not changed.

The server VM now reuses its private state during run-to-completion rather than
copying all accumulated output/dirty state at every instruction. Public
single-step calls still produce independent debugger snapshots. Instructions,
results, state and effects are not cached or shared between executions.
Compilation caching is deferred: measure repeat-program demand before adding
another cache and its memory/invalidation costs. Python/browser execution
engines are unchanged.

The updated benchmark alternates the legacy/revised runner order, with 16
paired warmups and 31 paired samples. One same-process local run measured:

| Emissions | Former full-run median ms | Revised full-run median ms |
|---|---:|---:|
| 100 | 0.098 | 0.052 |
| 400 | 0.325 | 0.212 |
| 800 | 1.005 | 0.321 |

This is evidence for this synthetic server workload, not a fixed production
speedup or a mobile result. Strict comparisons preserve output, instruction and
effect ordering, dirty-state representation, register replacement, initial
state isolation and cycle-limit commit/rollback behaviour.

Verification: TypeScript passed; 102 focused server checks and six public-query
lifecycle checks passed. The full build passed 4,701 database-free checks with
24 skipped, frontend/server compilation, size limits, Wave Vault navigation,
preload checks and the startup-correction guard. The actual public component
was captured at 402px width in an isolated frontend-only fixture; Chromium
checks at 402px and 1280px confirmed rendering, no horizontal overflow,
failed-refresh disclosure, retained cached data and pageshow recovery. No
unexpected API or mutation requests occurred. This is not physical iOS testing
or verification of signed-in interfaces.

Unicode-search work is handled independently; these changes do not claim that
it has already been integrated. Database/storage timing, cold mobile page loads
and multi-viewer physical streaming remain subsequent measurement work, not
implemented infrastructure changes.
## Unicode search implementation addendum — 28 October 2026

The review above is the original baseline; this addendum records the subsequent
change and its evidence. `scripts/performance-baseline.ts` remains unchanged.

### Reproduce without application/backend startup

```sh
npm run test:browser-unicode-search
# Correctness/CSP only, skipping timings:
npm run test:browser-unicode-search -- --checks-only
# Computation-only synchronous reference:
npm run test:browser-unicode-search -- --baseline
# Optional visual fixture on port 5000:
npm run test:browser-unicode-search -- --serve
```

Requires the installed `playwright-core` Chromium engine (or the existing
`/repl/tools/bin/chromium`). The runner production-builds the real component,
worker and pinned catalogue into ignored `generated-artifacts/unicode-search`,
serves them with the **unchanged production CSP**, and uses a 390×844 CSS-pixel
viewport. It never imports the application server, authenticates, or uses a
database/provider. API and other-origin browser requests are blocked and asserted
absent. Stop any other fixture using port 5173 first (or port 5000 for `--serve`). The ordinary app workflow
is not required and should not be started for this measurement.

### Evidence and interpretation

Local Linux x64 Chromium **152.0.7977.64**; eight warmups and 31 samples per
workload, sorted sample p95 at index 29. Timings are diagnostic, not CI thresholds.
The initial pre-change scan measured 18.5 ms median / 22.4 ms p95; at 4× main-target
CPU throttling it measured 85.7 / 94.5 ms. The completed-fixture reference below
retains the synchronous API and matching loop for comparison:

| CUNEIFORM workload | Main-target throttle | Main-thread dispatch/scan median / p95 ms | Queued UI-task delay median / p95 ms | Request roundtrip median / p95 ms |
|---|---:|---:|---:|---:|
| Synchronous scan (alternating pages) | 1× | 18.3 / 22.4 | 18.5 / 22.4 | same synchronous call |
| Fresh worker (startup + uncached scan) | 1× | 0.2 / 0.4 | 0.3 / 0.5 | 54.3 / 66.4 |
| Worker cached paging | 1× | 0.0 / 0.1 | 0.0 / 0.1 | 0.1 / 0.1 |
| Synchronous scan (alternating pages) | 4× | 80.6 / 87.1 | 81.6 / 88.2 | same synchronous call |
| Fresh worker (startup + uncached scan) | 4× | 1.1 / 2.3 | 1.9 / 2.9 | 56.0 / 65.5 |
| Worker cached paging | 4× | 0.0 / 1.0 | 0.1 / 1.1 | 0.1 / 1.1 |

Queued delay uses a `MessageChannel` task scheduled immediately before the
operation. Worker dispatch includes construction/postMessage but not result
rendering. Fresh-worker samples terminate/recreate the worker each time;
“cold” means fresh worker execution, **not** an empty browser HTTP cache or
real-network download. Cached samples retain one worker. Zero-rounded timings
are below timer precision, not zero work.

Chromium main-target `TaskDuration` deltas averaged 1.863 / 6.471 ms per fresh
worker operation (1× / 4×), and 0.109 / 0.620 ms per cached request, including all
39 operations, runner tasks, response handling and GC. These are total main-thread
task costs, not single-task blocking durations. Main-target throttling does not
establish equivalently throttled worker execution: worker roundtrips barely
changed while synchronous scan timings scaled. Do not interpret the 4× worker
roundtrip as phone throughput.

A separate **whole-component cached paging** check includes the native button
click, React updates, inspection/rendering of 64 result labels, worker response,
and automation overhead. Main-target task deltas per page were 11.450 ms median /
19.255 ms p95 at 1× and 46.402 / 57.366 ms at 4×. Automation-observed elapsed times
were 63.354 / 72.753 ms and 65.563 / 84.191 ms respectively. These aggregate task
deltas are not long-task or frame-duration measurements. Removing the scan does
not make rendering free; the sub-millisecond worker dispatch is not the total UI
cost. Contention and GC can influence local samples. The fixture also asserts
the real component's computed button sizing, so missing Tailwind utilities cannot
silently turn these rendering measurements into an unstyled-DOM benchmark.

This supports off-thread scans and cached paging, not a claim of faster first
results. Fresh-worker elapsed time is higher than the old warm synchronous scan.
The standalone worker is approximately 1.78 MB uncompressed and loads/holds its
own name data in addition to the existing UI inspection catalogue. No network
latency, heap profile, full-app initial loading, production traffic, real Safari,
Samsung browser, physical-phone performance or device battery result is claimed.

### Implementation and safeguards

- `shared/unicode-character-names.ts` retains the synchronous API and shares the
  same exact matching traversal with the worker's full-match collector. No
  catalogue generation, version, coordinate, wallet or access code changed.
- A same-origin, Vite-bundled static worker performs scans, never inline/blob
  executable source or `eval`. Production script/worker policies were not widened.
- Each mounted component has one lazy worker and an ephemeral LRU cache, at most
  **two normalized queries AND 200,000 scalar slots (800,000 typed-array data
  bytes)**. This is a cap on retained result buffers, not total heap. Oversized
  result sets remain searchable but are not cached. Pages are fresh arrays of at
  most 64 points; totals derive from the complete match set. The cache contains
  public, immutable pinned metadata, never account/private information.
- Completed-query paging reuses the worker; a superseding active query terminates
  its worker rather than queuing behind an obsolete scan. Cancel and unmount also
  terminate it. Request IDs and UI generations reject stale replies/errors.
- Explicit submission is preserved. Pending/error results cannot be inspected or
  paged as if current. Search remains available to supersede a pending request.
  Failures show an error/retry action, never silently fall back to UI-thread scans.
  Main/worker catalogue versions must agree.
- Focused tests cover empty/no-match queries, query edits and resets, both paging
  directions, final/out-of-range pages, bounded cache eviction, cancellation,
  unmount, out-of-order replies/errors, load/decoding errors and retries, and
  version mismatch. Unicode checks include typed control/correction aliases,
  algorithmic CJK/Tangut/Hangul, supplementary Egyptian scalars, logical
  non-Latin input and no accent/combining-mark normalization.
- The native browser fixture checks worker loading and failure/retry under real
  production CSP, plus blocked dynamic-code execution from ordinary asynchronous
  page **and worker** tasks (not debugger evaluation). The full production build
  emits the same hashed worker asset. Entry/react size and preload checks pass.

Physical Safari/Samsung responsiveness and Firefox/WebKit worker lifecycle/CSP
checks remain separate follow-up evidence, not implied by Chromium emulation.
