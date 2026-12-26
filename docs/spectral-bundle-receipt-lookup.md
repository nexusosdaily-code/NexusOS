# Bundle receipt lookup scaling

## Scope and decision

Added a non-unique partial B-tree on `(user_id, (details->>'requestId'))`
for `action = 'spectral_bundle_nxt_posted'`. It covers only bundle receipts,
not every audit event or every JSON field. The index is an access path, not a
new financial constraint: it neither deduplicates nor rewrites existing rows.
Its build reads existing receipts without changing their contents.

The handler retains bound account and request IDs and uses a **fixed SQL
literal** for this internal action. That lets PostgreSQL prove the partial-index
predicate even with generic prepared plans; parameterizing the action would
not provide that guarantee. There is no user interpolation into SQL.

Account/wallet row locks, outgoing-authority checks, exact decimal payload
binding, stored JSON responses and the transaction commit boundary are unchanged.
Recovery still reads the durable receipt, including its original response,
instead of rebuilding a result from current prices or mutable financial rows.

## Reproduce safely

From the workspace, with PostgreSQL tools on PATH:

```sh
env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
  DATABASE_URL=postgresql://synthetic:synthetic@127.0.0.1:1/forbidden \
  node_modules/.bin/node node_modules/vitest/vitest.mjs run --project database \
  server/spectral-bundle-lookup.postgres.integration.test.ts \
  server/legacy-wallet.postgres.integration.test.ts
```

Both fixtures create disposable PostgreSQL clusters with TCP disabled and
explicit Unix-socket clients. The command strips application/provider
credentials from test workers and child servers. No application startup,
configured database, production data or financial provider is used.

The scaling test obtains the actual handler-generated query, not a manually
simplified equivalent, and runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for a
receipt hit and miss before and after the actual migration. It also checks a
forced generic prepared plan, schema/migration agreement, valid/non-unique
index metadata, and a whole-audit-history content fingerprint.

For contention, eight independent transactions first queue behind an account
row lock. After PostgreSQL reports all eight waiting, the blocker releases.
Each waiter acquires the account lock, performs the actual receipt query and
commits. This isolates lookup-induced serialization; it is **not** a full
HTTP/provider latency benchmark.

Full plans, index size and individual wait/lookup/lock-held samples are written
to the ignored `generated-artifacts/spectral-bundle-lookup.json`.

## Observed results

Initial local run: PostgreSQL 16.10; 1,000,003 synthetic audit rows, comprising
300,000 target-account history rows, 400,000 bundle-action history rows, plus
three exact/near-match sentinels. Baseline indexes were the schema's separate
account, action and creation-time indexes.

| Measurement | Separate indexes | Bundle-intent index |
| --- | ---: | ---: |
| Matching lookup execution | 55.194 ms | 0.026 ms |
| Missing lookup execution | 43.165 ms | 0.016 ms |
| Matching lookup shared buffers | 21,382 | 4 |
| Missing lookup shared buffers | 21,378 | 3 |
| Eight-waiter queue drain | 439.929 ms | 26.282 ms |
| Average account-lock wait | 197.644 ms | 13.789 ms |
| Average lock-held interval | 54.751 ms | 2.974 ms |

Baseline used a parallel account-index scan with request/action filtering;
indexed hit/miss plans used the exact-intent index. Its measured size was
25,403,392 bytes (about 24.2 MiB) for roughly 400,000 receipts. These observations
warrant the index, but do not establish production throughput, cold-cache
performance, sustained write cost or future growth limits. Cache state differs
between phases, and index creation itself warms pages. Regression assertions
use planner choice and a large buffer reduction, **not** fragile timing limits.

The focused run passed **95 tests** across both files. Coverage includes actual
handler replay after a lost HTTP or commit acknowledgement, exact decimal
conflicts, account scoping, more concurrent requests than pool connections,
atomic posting/rollback, zero-spendable-balance replay, and outgoing holds.
No signed-in UI or main application workflow was started for this backend-only
assessment, because normal startup can process funded work.

## Applying later

The standalone SQL is
`migrations/20261117_spectral_bundle_receipt_lookup.sql`.
It was applied **only to disposable synthetic databases** during this work.
Application to a funded or production database requires separate review.

Use `psql -v ON_ERROR_STOP=1 -f <migration>` against the explicitly approved
target, outside a transaction. `CREATE INDEX CONCURRENTLY` avoids blocking
ordinary audit writers, but still consumes I/O/disk and may wait for old
transactions; schedule and monitor it. Keep the existing indexes.

Afterward, verify `pg_index.indisvalid`, inspect `pg_get_indexdef` for the exact
expression/predicate, and confirm the lookup plan. `IF NOT EXISTS` makes a
successful repeat harmless, but does **not** validate or repair a pre-existing
invalid or differently defined index with the same name. If interrupted, stop
and inspect it before any separately reviewed repair. Do not drop indexes
blindly or alter financial records to force an index build to succeed.
