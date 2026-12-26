# Development server memory investigation

Development-only investigation, 24 November 2026. No production changes,
credential inspection, receipt requests, heap dumps or public disclosure.

## Confirmed finding and change

The development HTML middleware generated a fresh `main.tsx?v=…` URL for
every document. Vite retains arbitrary query variants in its module graph.
Those entries remained after browser closure and explicit garbage collection
in the disposable probe.

The entry version is now created **once per Vite server lifetime**. Documents
still read the current HTML from disk, server restarts still get a fresh
version, and Vite's normal source invalidation/HMR remains available.
The API-client source version, private-file guards, and existing scanning
limits were not relaxed.

## Method

`scripts/probe-development-memory.ts` starts three separate Vite-only child
processes. It uses the actual site config and browser source, separate
dependency caches, a synthetic identifier to enable the development plugins,
and an allowlisted environment without application credentials. The probe
disables dotenv loading. It never imports the API server or storage.

Each process idles for 30 seconds, then Chromium performs 100 signed-out
navigations among `/auth`, `/`, `/wls-files`, and `/ce-se-pipeline`. Protected
routes may display their access gate; this is not an authenticated workflow
test. API calls return a local 401 fixture; external browser requests are
blocked. HMR is disabled for the deterministic comparison, and no source or
workspace-tool edits are induced.

At checkpoints the disposable process reports RSS, heap after explicit GC,
module counts, and watched-directory counts. It does not report source,
request bodies, identities or heap contents. RSS includes native allocator
memory and is not interchangeable with retained JavaScript heap.

The two controls idle for a further 30 seconds after closing the browser.
The fixed run remains under observation for six minutes after closing it.
The ordinary development workflow is observed separately through `/proc`
RSS samples and signed-out page requests, without inspecting its live heap.

Reproduce with the pinned project Node:

```sh
node_modules/.bin/node --import tsx scripts/probe-development-memory.ts 100 30 360
```

Raw counters, caches and screenshots stay under the already ignored
`generated-artifacts/development-memory/`, not in Git or deployment inputs.

## Results

The 100-navigation data is retained in that directory's `long-run/` archive.
These are single isolated runs, not confidence intervals or a memory budget.

| Isolated run | Total duration | Entry URL variants retained | Total client modules | Final heap after GC | Final RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Without scanning limits; per-document entry URL | 151.8 s | 100 | 444 | 82.08 MiB | 263.79 MiB |
| With scanning limits; per-document entry URL | 154.0 s | 100 | 444 | 83.41 MiB | 275.16 MiB |
| With scanning limits; per-server entry URL | 482.9 s | **1** | **345** | 83.50 MiB | 269.08 MiB |

The fixed entry count stayed at one at every loading checkpoint. During
the six-minute post-load idle period, heap after GC stayed approximately
83.49–83.50 MiB. The 99 removed entries are duplicate entry-module variants,
not 99 copies of the entire application. No page JavaScript exceptions were
recorded.

The ordinary development API/Vite process was sampled 49 times over
**720 seconds without restarting**. Sampled RSS ranged from **321.84 to
421.77 MiB**, ending at **369.27 MiB**. All 13 periodic signed-out `/auth`
requests returned HTTP 200. A browser screenshot near the end still showed
the rendered sign-in form. This does not establish authenticated-page
stability or flat memory indefinitely.

Six additional development HTML responses shared exactly one entry URL.
A short rerun of all three probe modes also passed the probe's final
cardinality assertions after the dotenv guard and assertions were added.

## Verification

- Six tests passed across entry versioning, API-client versioning, and native
  HMR handshakes. The new regression exercises Vite's real module graph and
  includes distinct arbitrary-query URLs as a sensitive control.
- Eighty existing request-path/privacy guard and startup-response tests passed.
- Root TypeScript check passed after rebuilding the existing shared-library
  declaration outputs; no application API contract was changed.
- The standalone probe's TypeScript check and `git diff --check` passed.
- Managed development services were restarted once after the application
  change. No heap limit increase, production publish or data migration was used.
- The first full completion suite found one stale research-transparency
  integration assertion among 13,396 executed tests. It still expected the
  previous project-direction paragraphs. Only that test was updated to check
  the existing current development/future/evidence boundary component; no
  disclosure text or application UI was changed. All 43 focused tests for the
  page and shared component then passed.

## Interpretation and limits

The controls demonstrate that source-scanning limits **alone do not prevent
per-document module retention**. The new lifetime version prevents that
deterministic growth; it does not bound arbitrary attacker-chosen development
URLs or prove that all possible caches are bounded.

Neither isolated control reproduced the previously captured roughly 4 GiB
Node heap exhaustion. The retained-heap difference over 100 navigations is
small. It would be incorrect to attribute that entire historical spike to
the entry URL, or to claim that the scanning changes caused a large memory
reduction in this quiet fixture.

Tool-refresh storms, concurrent tabs during source edits, authenticated
workflows and multi-hour endurance are separate unmeasured conditions.
An offline proof or receipt transfer was not needed for this investigation.
