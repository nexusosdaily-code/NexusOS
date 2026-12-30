# Performance: second implementation batch — 28 October 2026

## Wave Vault listing

The combined owner-or-grantee predicate could examine unrelated files. Listing
now unions two indexable ID lookups, then fetches/sorts the visible rows.
It uses the already-declared owner/status and grantee indexes. No schema change
was introduced or applied; existing target-database indexes were not inspected.

A disposable PostgreSQL fixture has 30,000 files, 150 synthetic owners and 7,505
grants. Seven measured paired requests follow three paired warmups, alternating
query order. Median client roundtrip was **9.67 ms before / 4.91 ms after** in
one run, and **7.81 ms / 2.64 ms** in the final focused verification.
EXPLAIN confirmed both lookup indexes. These are local measurements, not
production latency or a universal speed multiplier. PostgreSQL legitimately
preferred a sequential scan for the initial five-row grant fixture; indexes
were not forced.

Exact result comparisons cover owned files, self-grant deduplication, incoming
grants, inactive owners, pending/deleted statuses, next-request revocation and
the unchanged 400-row display cap. No private-data cache was added. Quota,
integrity, authorization and active-transfer revocation rules are unchanged.

## Live encoder limits

The bitrate slider previously sent metadata without setting an encoder limit.
Broadcasters now apply the requested limit with native sender parameters for
new and existing viewers. Live changes are debounced; sender transactions are
serialized and retrieve fresh parameters after previous transactions complete.
Each peer's video budget is divided across video tracks and active encodings.
Audio is unchanged. Closed/ended media is skipped, rejected updates can recover,
and unsupported browsers show a warning without preventing negotiation.

An isolated Chromium broadcaster process delivered to two authenticated
receiving contexts. Both decoded video. Native sender readback confirmed
2.5 Mbit/s, then 500 kbit/s after changing the actual settings slider.
Playback continued; revoking one receiver session closed its connection.

This is not physical-device, Safari, WAN, TURN or capacity evidence. A selected
video limit is a browser request, not guaranteed wire throughput. Each viewer
still needs its own outgoing connection; aggregate demand grows with viewers,
and audio/protocol overhead is additional. No relay/infrastructure was enabled.

## File integrity stream baseline

`scripts/performance-vault-stream.ts` runs the actual integrity transform with
1 MiB and 16 MiB synthetic streams, including a yielding/backpressured sink.
Byte count and SHA-256 checks pass. At 16 MiB, local medians were 17.87 ms
without yielding and 48.28 ms with yielding. Observed stream queues remained
192 KiB at both sizes. This excludes the internally retained tail and runtime
overhead; it is not a total-memory bound or cloud/network throughput estimate.
There was no upload/download implementation change.

## Cold public-page baseline

After building, run `node_modules/.bin/tsx scripts/performance-cold-page.ts`.
It serves the actual production client with synthetic anonymous APIs, gzip,
off-origin requests blocked and a cold browser cache. No application server,
database, provider or real account is used. Three samples per profile gave:

| Profile | Median first contentful paint | Median observed ready time |
| --- | ---: | ---: |
| Local unthrottled | 148 ms | 638 ms |
| 4x main-thread throttle, 1.6 Mbit/s, 100 ms latency | 1,636 ms | 2,777 ms |

Resource transfer was about 334 KB; decoded JavaScript was 790 KB. Throttled
median total long-task duration was 320 ms, with a 159 ms maximum task across
samples. Ready time is the test's heading/card observation after animation
frames, not LCP. These do not measure physical phones, real API/CDN latency or a
before/after loading improvement. Further loading work should target initial
JavaScript/CSS while preserving the critical-preload checks.

## Verification and boundaries

- Merged Unicode work: 14 focused client/component/cache tests and production-CSP
  Chromium search/paging/failure checks passed.
- Wave Vault/directory PostgreSQL suite: 22 passed, two lifecycle checks skipped
  because Firefox/WebKit binaries are unavailable. The final display-cap
  comparison also passed in a focused rerun.
- Encoder helper: 12 focused checks passed, including multi-track budgeting.
- New native two-viewer scenario passed. The complete opt-in live-video suite
  was attempted but exceeded the 300-second command budget; a completed full
  native streaming regression run is not claimed.
- TypeScript and the full database-free build passed: 4,723 checks, 25 skipped.
  Bundle budgets, navigation, modulepreloads and startup guards passed.
- Built public page visually verified at 390×844 with synthetic data. Its
  expected anonymous-session 401 is not a service outage.
- No funded application startup, provider operation, financial change, payment
  gate change, private cache, live DDL or public load test.
