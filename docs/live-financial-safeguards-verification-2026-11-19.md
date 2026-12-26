# Live financial safeguards: post-publication verification

Observation date: 19 November 2026 (UTC).

**Result: the published revision reported the financial worker holds at startup,
and the public explorer checks passed.** This is a bounded observation, not a
financial reconciliation or a statement about every worker or future restart.

## Serving revision

The owner confirmed publication was live before these checks. Deployment
metadata reported a successful public VM serving `https://spectralmirror.io`
with `https://wnsp.io` among its aliases. The investigation identified the
successful serving revision as `bd92e22e-d039-4161-b44b-0769f4b8e05a`
(created `2026-11-19T11:07:08.493Z`, updated `2026-11-19T11:23:07.970Z`).
The build metadata did not expose a source commit. This result relies on the
serving revision's runtime output and the observed public HTTP behavior, not on
claiming an exact source commit from deployment metadata.

## Positive runtime evidence

The read-only telemetry investigation scoped its queries to that revision for
`11:21–11:26 UTC`. It observed these startup messages:

| Time (UTC) | Message |
|---|---|
| `11:22:46.262` | `[Development safety] Lightning queue auto-processor paused.` |
| `11:22:46.347` | `[Monetary verification] Unintegrated financial background jobs paused in all environments; existing funds and queues preserved.` |

The general hold message matches the guarded startup path in `server/index.ts`;
the Lightning message matches the disabled queue timer in `server/routes.ts`.
Successful, untruncated searches found no contradictory bridge, auto-fulfil,
withdrawal, payout, or settlement worker messages in that revision and window.
That is supporting evidence, not proof by absence. A BTC deposit table readiness
message was not counted as deposit processing. The broad log page was paginated,
and the targeted searches do not cover arbitrary messages or later activity.
The November 2 revision's logs in the [pre-publication record](live-financial-safeguards-verification-2026-11-18.md)
were not mixed into this result.

## Public read-only checks

At approximately `11:26 UTC`, 14 anonymous `GET` checks passed without cookies
or credentials. Every response was JSON with `Cache-Control: no-store`. The
check compared field sets and expected response shapes without retaining public
row identifiers or raw response bodies.

| Check | Observed result |
|---|---|
| Public overview on both domains | `200`, documented block counts, highest block number, gaps, eligible execution count, and observation time |
| Public block page, detail and search on the primary domain | `200`, bounded safe header and link projections; a listed public block was found in detail and search |
| Public receipt, execution and contract pages on the primary domain | `200`, documented pagination envelopes; all three sample pages were empty |
| Legacy chain and block detail on the primary domain | `200`, bounded safe projections; the chain's old `height` and `latestPsi` fields were `null` |
| Anonymous `/api/explorer/owned` on both domains | `401`, error only; no owned records returned |
| Legacy `/api/blockchain/mempool` on both domains | `503`, explicit inspection-unavailable error, not an empty queue response |

The empty public pages did not exercise populated receipt, execution or
contract detail projections or per-app routes. They do not establish that there
is no private or historical data. Authenticated behavior, provider settlement,
balances, queue contents, completed transfers, and historical inclusion were
not verified.

No provider-funded tests, payments, private-wallet probes, restarts, replays,
submissions, repairs, or infrastructure or schema changes were performed for
this check. Historical reconciliation remains separate.
