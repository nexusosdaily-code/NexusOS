# Development source-cache retention

## Finding

The earlier fixes bounded Tailwind discovery, ignored workspace tool changes,
and made the entry version stable per server. They remain in place. Repeated
documents alone did not reproduce large retained growth.

Distinct `?v=` URLs on application CSS did reproduce it. The installed
`@tailwindcss/vite` plugin owns a long-lived Map whose `get(id)` constructs a
compiler/scanner/candidate-set owner per full stylesheet ID. Vite also retains
a module node and transformed output per ID. Closing the browser does not close
the server or these caches.

In a separate transform diagnostic, 15 invalidations of the **same** entry CSS
kept post-GC heap near 58 MiB. Fifteen distinct version queries raised it to
332 MiB. The browser regression below reproduces this with the real editor
and source changes. This identifies a reproducible retained allocation source,
not an exact reconstruction of the earlier 4 GiB crash: there is no historical
heap snapshot/request trace establishing which URLs preceded that crash.

## Fix and boundaries

`previewSourceCache` gives app-owned JS/TS/CSS a canonical server-side identity
for the non-semantic `v` cache-buster. It covers HTTP requests, HTML speculative
pretransforms, and relative/aliased imports resolved during import analysis.

- Browser entry versions still change on server restart.
- Source watching, fresh HTML reads, React refresh, CSS HMR, and native Vite
  reconnect remain enabled.
- Other query bytes, including bare `raw`, `inline`, `direct`, and HMR `t`
  flags, are preserved. Do not serialize bare flags as `raw=`.
- Dependency optimizer version queries are untouched.
- Original request URLs and all upstream authentication/private-path checks
  remain untouched. The policy grants no filesystem access.
- No heap-limit increase, production changes, provider writes, or financial
  data operations are part of this fix.

## Repeatable checks

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project server \
  server/vite-source-cache.test.ts server/vite-entry-version.test.ts \
  server/vite-hmr.test.ts server/vite-preview-client.test.ts \
  server/request-path-security.test.ts server/browser-policy.test.ts \
  server/founder-access.test.ts server/financial-background-policy.test.ts
npm run test:development-source-cache
node_modules/.bin/node --import tsx scripts/probe-development-memory.ts 20 0 5
npm run test:browser-development-hmr
npm run check:types
```

The native transform regression was run before the fix: 12 source requests
retained 12 modules instead of one. It now checks source-import edits as well
as direct HTTP/pretransform requests and native raw/inline/direct responses.

The heap probe launches credential-free children, never the API or storage.
Each has the same 1 GiB heap cap, separate optimizer cache, real app plugins,
actual CE–SE editor, 20 CSS cache-buster requests, five native edits of a
disposable copy of the 80 KiB editor module, five editor reloads, browser close,
and two post-GC samples. Assertions require the old-behavior control to grow
by more than 150 MiB and the fixed child to stay within 32 MiB heap,
128 MiB RSS, two graph entries, and exactly one CSS identity at every burst.
The original editor files are never changed.

The separate workspace probe performs five bursts of rewrite/add/unlink/atomic
rename operations in seven tool/output trees. Independent native filesystem
events prove writes occurred; the ignored case must not cause Vite events,
transforms, reloads, or module growth. Real TS and CSS edits must still reach
Chromium afterward. The three-tab native HMR check retains its original
deadlines, update/reload/restart assertions; independent edit rounds are spaced
75 ms apart to avoid Chokidar's 50 ms same-file change-event suppression.

## Bounded evidence

One local run with the large editor source copy:

| Measurement | Old-behavior control | Fixed |
| --- | ---: | ---: |
| Post-GC heap, warm → browser closed | 107.91 → 468.84 MiB | 90.92 → 90.76 MiB |
| RSS, warm → browser closed | 516.01 → 823.67 MiB | 446.46 → 367.78 MiB |
| Module graph | 326 → 346 | 325 → 325 |
| Entry CSS identities | 2 → 22 | 1 → 1 |
| Retained transformed text | 4.77 → 19.55 MiB | 4.03 → 4.03 MiB |

The excess heap is much larger than retained transformed text, consistent with
the per-ID Tailwind compiler ownership above. Allocator high-water RSS differs
between children; compare retained post-GC growth, not just absolute RSS.

The bounded workspace case completed 23 samples, including TS/CSS positive
controls, with about 0.57 MiB post-GC heap growth and no tool-triggered reloads.
The real development proxy returned HTTP 200 on eight browser navigations;
the editor accepted local text edits and eight cache-busted CSS requests without
JS exceptions or failed modules. Private server/scripts/tool/cache-metadata URLs
returned 403; anonymous `/api/auth/me` stayed 401. No sign-in bypass was used.

Generated counter reports and the public editor screenshot are under
`generated-artifacts/development-source-cache/`; watcher/navigation reports are
under `generated-artifacts/development-memory/`. These outputs are excluded from
Git and deployment. Measurements are a bounded development regression, not an
overnight soak or proof that no other memory-retention source exists.

## Separate opt-in Chromium renderer retention

**The server numbers above do not measure browser heap.** A server plateau must
never be used as evidence that editor/browser memory is bounded.

```sh
# Short native stable/leak sensitivity and cleanup check (not a long soak)
npm run test:development-renderer:smoke

# Separate long profile: 180 minutes by default, bounded to 120–360 minutes
npm run test:development-renderer -- --duration-minutes=120
```

`scripts/probe-development-renderer.ts` reuses the credential-free disposable
Vite child from `probe-development-source-cache.ts`, with the fixed cache policy.
It never starts the API, reads application secrets, changes the editor source,
or changes the existing server probe, thresholds or trends. Browser contexts use
fresh temporary profiles, block service workers, and restrict HTTP requests to
the disposable origin with no API access, plus one exact local cross-site frame
fixture endpoint. The fixture is served by a separately owned loopback HTTP
server; it contains no application data.

The stable case keeps a **single document** open, repeatedly fills and reads back
the native CE–SE editor input, makes real cache-busted app CSS requests, and
requires native watched-source and stylesheet HMR changes to reach the page.
It warms three interaction rounds before measuring. There are 20 ticks in smoke
mode and one tick per minute in the long mode. It does not reload the page to
hide document retention. It is a single-editor baseline, not a multi-tab or
multi-engine qualification.

Three independent synthetic cases repeat the same interactions but retain a
1 MiB plain JavaScript numeric array per tick in, respectively, the main editor
target, a dedicated worker, and an out-of-process cross-site frame (OOPIF),
capped at 20 ticks per case. Each case uses a fresh browser/server and is
compressed to about 20 seconds, not another multi-hour run.
It must show a post-GC heap trend above 16 MiB/hour **and** a tail-window delta
above 4 MiB, while its total observed growth remains below the existing 32 MiB
short-test allowance. The independently sampled server must still plateau.
Thus a renderer-only leak cannot be masked by the server result.
The worker and frame also exist without allocations during the stable window
and the other leak windows, providing independent native stable controls.
Allocations are sent only to the exact synthetic fixture target, never to
an arbitrary application worker/frame. Chromium site isolation is explicitly
enabled; a same-process iframe is not accepted as OOPIF coverage.

### What is measured

- The main editor target's numeric V8 `Runtime.getHeapUsage.usedSize`, immediately
  after native `HeapProfiler.collectGarbage` completes. No heap snapshot,
  allocation recording, script/source capture or tracing command is used.
- Separately labelled numeric post-GC heaps for discovered workers (including
  shared/service workers if exposed) and OOPIF targets in the exclusive browser
  context. The private CDP transport gives each target its own command stream.
  Each target has its own trend and numeric slot; heaps are not summed into the
  main editor number. Discovery runs at each tick, with at most 32 extra targets.
  A disappearing target fails rather than silently resetting the baseline.
  Late arrivals also fail the complete-window sample requirement.
- RSS summed over CDP-reported renderer processes, validated against the launched
  browser's native Linux PPID ancestry and process start-time identities.
- RSS over all owned browser descendants, reported separately from renderer RSS.
  Native `/proc/<pid>/smaps_rollup` supplies byte counts without assuming page size.
  Shared pages can be counted in multiple process RSS values; this is not PSS.
- Separate numeric Vite heap/RSS/module trends, explicitly labelled as **not
  proving renderer bounds**. Server samples are never substituted for heap data.

The main-target V8 number is not total renderer memory or all-frame heap.
Only exposed, owned worker/OOPIF targets with working GC/heap commands have
individual heap evidence. Missing categories, unsupported discovery/attachment
or target GC/heap commands remain explicitly `UNVERIFIED`, with null/absent
measurements rather than zeros. Each report includes a separate synthetic-control
verdict; the summary's `targetCoverage` only says `VERIFIED_CONTROLS` if both the
independent stable and leaking fixtures were measured successfully. A report's
`PASS` means its available checks passed, not that unverified categories passed.
DOM/native and GPU allocations, same-process child-frame attribution and
unexposed worker types remain outside individual heap coverage; owned RSS
provides broader but noisier coverage. An unsupported target cannot mask growth
in a different, supported target.
Unsupported GC/heap commands are explicitly reported as unsupported and yield
`INCONCLUSIVE`, never a heap plateau or a passing profile. Other protocol errors,
missing renderer ownership/RSS, failed editor/CSS updates, page errors and
incomplete samples fail the run.

Renderer and owned-browser RSS use the existing trend thresholds (96 MiB/hour
plus 64 MiB tail-window delta), independently. A stable run must also stay within
32 MiB heap and 128 MiB renderer/owned RSS growth relative to its first sample.
Trend fitting discards the first third of samples to avoid warmup bias.
`BOUNDED_WINDOW` describes only this finite measured interval, not a proof that
memory is indefinitely bounded. Smoke timing magnifies hourly rates and only
validates sensitivity; run the long profile for long-duration evidence.

### Evidence and cleanup

Reports live only under the Git/deployment-ignored
`generated-artifacts/development-renderer/{smoke,soak}/` directory, separate
from existing server reports. Each stable/leak report contains bounded numeric
samples, fixed status/stage labels, separate main/worker/frame trends and server
evidence. Target URLs, titles, protocol IDs and script contents are never saved.
Reports are capped at 256 KiB, rewritten rather than appended, and cleared at the
start of the next run. No page contents, console messages, credentials, source,
heap snapshots or screenshots are saved in evidence.

Both profiles share the existing source-cache lock, so they cannot race over
disposable fixtures. The outer owned-descendant supervisor retains the original
200 ms PPID/start-time discovery, interrupt handling and forced-cleanup failure
rules, including detached Chromium processes. This profile adds no time to the
server probe: its own total deadline is the requested stable duration plus six
minutes for startup, compressed sensitivity and cleanup. Fixture IPC is bounded
to 60 seconds, browser interactions to 30 seconds, extra-target protocol commands
to 10 seconds and fixture shutdown to 10 seconds.
Normal shutdown detaches extra-target sessions and closes context/browser,
the local frame HTTP server and the Vite child; the outer
supervisor rejects emergency cleanup and removes disposable source/cache files
and the lock. A failed or interrupted run cannot leave an overall passing summary.
