# Public finance snapshot scaling

## Scope and isolation

This measures the server's public receipt reader, not browser rendering, mobile
performance, production throughput or real-money settlement. No configured
database or payment provider was used. The integration fixture starts an empty
PostgreSQL 16.10 instance with TCP disabled (`listen_addresses=''`), a unique
Unix socket directory and an allowlisted environment. The worker also receives
only host-tool settings and an unreachable placeholder database URL. The owned
server is shut down and its directory removed after the tests.

The workload contains:

- 75 synthetic, prospectively disclosed staking operations in one lineage;
- a 50-record page containing the newest 15 staking receipts (60–74 parent
  edges) and 35 independently posted internal sats transfers;
- 4,000 valid linked monetary blocks, including synthetic padding;
- exact public schema, arithmetic and privacy assertions outside timing.

Padding consists of valid blinded block commitments without extra public audit
records, so it increases segment verification cost without changing pagination.
The staking history is synthetic historical evidence, not real funded operations.

## Results

Measured locally on 29 November 2026 with PostgreSQL on a Unix socket. Timings
are end-to-end calls to `publicRecords()`, including connection acquisition,
transaction setup, database reads, source reconstruction, ancestry verification,
hashing and public projection. Counts include transaction control statements,
not just SELECTs. Fixture setup and independent output assertions are excluded.

Each timed series uses one full unreported warmup followed by three samples:

| Reader | Queries per page | Full segment reads | Samples (ms) | Median (ms) |
| --- | ---: | ---: | --- | ---: |
| Original reader | 16,421 | 1,021 | 30,992.5 / 29,182.5 / 29,227.2 | 29,227.2 |
| Snapshot-scoped reader | 986 | 1 | 955.3 / 967.2 / 837.6 | 955.3 |

This is a 94.0% reduction in queries and a 96.7% reduction in median latency
(about 30.6× faster) for this local workload.

An additional uncached control ran after the optimized series on the **identical
seeded database**, bypassing only the snapshot reuse wrapper: 16,421 queries,
1,021 segment reads, 29,593.2 ms. Its entire public page was deeply equal to the
optimized page, including cursor, notices, records, effects and commitments.
The optimized median in that control run was 920.3 ms; the table uses the final
regression run after preserving the API's original 423 bounded-history response.
This control helps check timing/order effects but is not a broad performance
distribution. Local socket timings do not predict remote-database latency.
Source arithmetic and ancestor traversals still scale with history length; this
change removes repeated I/O and full-segment reviews, not that CPU work.

## Mixed-owner page

The deep-history benchmark concentrates ancestry in one staking owner. A second
benchmark, on a fresh database, fills one 50-record page from 25 distinct owners:

- 20 internal sats transfers from 10 owners (two each);
- 10 NXT bundle receipts from 10 other owners, written through the production
  bundle receipt and public adapter inclusion functions;
- 20 disclosed staking receipts from 5 further owners (four each), each lineage
  starting with two private legacy receipts that have no public receipt;
- the three kinds interleaved on the chain and padded to 4,000 linked blocks.

Measured locally on 29 November 2026 (one warmup, then three samples each):

| Reader | Queries per page | Full segment reads | Samples (ms) | Median (ms) |
| --- | ---: | ---: | --- | ---: |
| Uncached control | 1,336 | 101 | 2,811.6 / 2,794.6 / 2,825.6 | 2,811.6 |
| Snapshot-scoped reader | 473 | 1 | 158.4 / 179.2 / 167.9 | 167.9 |

Every cached and uncached page was deeply equal. The test asserts one segment
read per cached page, fewer cached than uncached queries, and fewer than 600
cached queries; it does not impose a latency threshold. It also checks that:

- the page holds exactly the 50 seeded public receipts with 25 distinct
  `from` addresses;
- each receipt names only its own owner's address and its own counterparties
  (recipient or reward funder), never another owner's address;
- each staking receipt's source and parent commitments come from its own
  owner's lineage, including the first receipt after private legacy history;
- owner IDs, usernames, private receipt, approval, request, quote, bundle and
  position IDs, and private legacy notes do not appear anywhere on the page;
- a separate single-receipt read of each record equals its page entry.

The first disclosed staking receipt still publishes its own `before` state and
parent commitment, as designed; the legacy receipts' contents stay private.

## Mixed-owner second page

A third benchmark seeds 90 mixed public receipts so the `before` cursor is
exercised: 40 internal transfers from 10 owners, 40 disclosed staking receipts
from 5 owners (eight each after two private legacy receipts), and 10 bundles from
10 owners, interleaved and padded to 4,000 blocks. Page one holds the newest 50,
so every staking lineage has a parent on page two and its child on page one.

Measured locally on 29 November 2026 for the 40-record second page:

| Reader | Queries per page | Full segment reads | Samples (ms) | Median (ms) |
| --- | ---: | ---: | --- | ---: |
| Uncached control | 1,037 | 78 | 2,769.7 / 2,709.6 / 2,806.7 | 2,769.7 |
| Snapshot-scoped reader | 389 | 1 | 169.6 / 184.1 / 162.7 | 169.6 |

The test asserts one segment read per cached second page, cached/uncached deep
equality, fewer cached than uncached queries and fewer than 600 cached queries.
It also checks that the page holds exactly the 40 oldest public receipts in
order with no further cursor; that no owner IDs, usernames, private IDs or
legacy notes appear; that each receipt names only its own owner and
counterparties with its own lineage's commitments; that each record equals its
single-receipt read; and that each of the five staking lineages links a page-two
parent to a page-one child of the same owner.

## Implementation boundaries

- A new read executor exists only inside a caller-owned repeatable-read,
  read-only transaction and expires at callback exit.
- Identical SQL and parameters reuse raw rows. Rows are cloned before returning
  to a verifier. Lazy Drizzle results are materialized into actual promises.
- One freshly read and verified monetary segment is shared inside that scope,
  including any refusal. Nothing is reused across requests.
- The existing source reconstruction, founder authority, ledgers, ancestry,
  private inclusion, public ancestor inclusion, projection allowlist and
  arithmetic checks still execute. No stored verification flags become authority.
- Posting and recovery executors are not wrapped, so same-transaction writes
  remain visible to their original readback checks.
- The 10,000-block and 100-parent-edge bounds are unchanged. An oversized
  segment or deeper lineage is refused, not truncated or silently verified.
- No migration, index, wire-format, consent or disclosure changes were made.

## Reproduction and regression checks

Run from the workspace root, with no live credentials inherited:

```sh
env -i PATH="$PATH" HOME="$HOME" LANG=C \
  NIX_PATH="${NIX_PATH:-}" NIX_CONFIG="${NIX_CONFIG:-}" \
  DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/fixture \
  WNSP_FINANCE_BASELINE=1 \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run --project database \
  server/internal-finance.postgres.integration.test.ts
```

Omit `WNSP_FINANCE_BASELINE=1` for the ordinary faster regression; the
mixed-owner benchmark always runs its uncached control. The deep-history benchmark
asserts one segment read and fewer than 1,500 queries rather than imposing a
host-dependent latency threshold.

Additional checks cover changed off-page ancestor authority, sats and NXT
journals, private/public receipts, missing public ancestry and corrupted block
membership after a successful read; a concurrent committed change stays outside
the current snapshot but causes the next request to refuse; the exact depth and
segment boundaries remain enforced. Unit checks exercise lazy-read reuse,
parameter/owner separation, row mutation isolation, executor expiry and the
absence of cross-request/write-executor segment reuse.

The existing legacy-wallet and service-fee socket-only PostgreSQL suites and the
public finance proof suites were also run. No full application startup, funded
queue processing, publication or browser preview was needed or performed.
