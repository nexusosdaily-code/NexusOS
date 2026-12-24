# NexusOS blockchain explorer

Prepared source enhancement, 18 November 2026. Publication is a separate action.

## Purpose

`/nexus-explorer` and `/blockchain` now use the same read-only explorer. Inspect
blocks, monetary commitments, explicitly public contracts, execution summaries
and owner-only receipt evidence. Search block numbers (with optional `#`),
UUIDs, lowercase SHA-256 hashes/commitments and public contract slugs. Details
use stable query links, for example
`/nexus-explorer?view=blocks&type=block&id=5`.

Record count, highest block number and gaps are separate. Legacy spectral
labels are not hashes. VM execution, internal posting, provider settlement and
NexusOS inclusion are distinct claims.

Details show the supported monetary envelope version only when the envelope
can be parsed; legacy or malformed records do not inherit a guessed version.
Block/receipt/source links and neighboring-record links remain read-only.
Invalid requests, missing public records, expired sessions, changed accounts
and unavailable reads have distinct messages. Aged observations are labelled,
and failed refresh hides earlier successful evidence.

## Read interfaces

All responses are `Cache-Control: no-store`; failed reads are unavailable,
not empty or freshly verified.

| GET path | Projection |
|---|---|
| `/api/explorer/overview` | Block record count, highest number, numbering gaps, monetary block count and eligible public execution count |
| `/api/explorer/blocks` | Bounded privacy-safe block headers |
| `/api/explorer/blocks/:id` | Block number, block UUID or verified monetary/build block hash |
| `/api/explorer/receipts` | Bounded public monetary commitment rows |
| `/api/explorer/receipts/:id` | Public receipt UUID or blinded commitment |
| `/api/explorer/executions` | Deployed, explicitly public contract execution summaries; optional public `slug` |
| `/api/explorer/execution/:id` | Eligible public execution summary, not raw output/state/caller |
| `/api/explorer/contracts` | Public deployed contract metadata, not balances or source |
| `/api/explorer/contracts/:id` | Public contract UUID or slug |
| `/api/explorer/search?q=...` | Supported public identifier matches |
| `/api/explorer/owned?id=...` | Authenticated owner's latest 50 internal receipts and latest 50 payment intents, or exact UUID lookup |
| `/api/explorer/owned-builds?id=...` | Authenticated owner's latest 50 build receipts, or one exact receipt (expected owner header required) |
| `/api/app/:slug/executions` | Legacy public-app history now returns the same paginated public execution-summary envelope, never output/registers/state |
| `/api/app/:slug/state` | Session- and expected-owner-bound private state for the owning deployed-public-contract account; never a public wallet read |

Lists use `limit` 1–100 (default 25), `offset` 0–100,000 (default 0).
Each list and its total share a repeatable-read, read-only database snapshot.
Queries have a five-second local statement timeout. Views refreshed separately
can observe different snapshots; their observation times are not a common
cross-request checkpoint.

Private app-state reads return at most 50 recent keys and an explicit
`truncated` flag, with key/value limits of 256/8,192 UTF-8 bytes. Oversized
evidence is unavailable, not silently replaced with empty state or zero.
The owner panel is mounted only in the private-state tab, separates query caches
by owner, consumes request cancellation, and hides cached values while
revalidating or after errors/account changes. Public app history offers a link
to the explorer's bounded pagination. Explicitly published contract source
remains public; it must not contain secrets.

Owned reads require both the authenticated session and `X-Monetary-Owner`
matching the account displayed in the requesting tab. Unknown/private direct
public lookups return 404. Private address or coordinate history is not a
public search oracle; use My receipts. No raw private nonce, account, amount,
destination, input/output, state, authorisation snapshot or financial aggregate
is part of a public record.

## Launch a WavelengthScript build

1. In **CE–SE Pipeline**, compile the supported Python subset, or choose
   **Pure build example** in **WavelengthScript → Compiler → Bytecode**, compile,
   and open it in the VM. In either tool, inspect the exact compiled program.
2. Sign in, check the review confirmation, and select **Launch build**. An ordinary
   local run stays local. A launch independently recompiles the source, checks it
   against the reviewed bytecode digest and runs it with no host capabilities.
3. Open **My receipts**. A saved receipt means that run completed; a failed or
   exhausted run has no receipt. If a launch response is lost, **Retry same build**
   uses the same action ID. The exact build link keeps its private ID in the
   browser fragment, and the receipt is still checked against the active owner.
4. To add public evidence, open that exact receipt and explicitly select
   **Include in NexusOS block**. The public block contains an independently
   generated public identifier and a blinded commitment, not the private ID,
   identity, source or result. **Blocks** shows checked linkage in this record
   domain, not an independent replay, settlement, consensus or a hosted app.

Initial launch supports top-level `WLS-CORE/1` without custom inputs or host
effects, and the local executable `WLS-PY/1` Python subset. Unsupported encoding
previews cannot launch. Existing limits remain: 64 KiB of UTF-8 source and
2,048 VM cycles. Builds do not use file-sharing, wallet or contract queues.

## Evidence and limits

- `public_linkage_checked`: the current bounded monetary segment passes the
  existing envelope/hash, block-number, membership, zero-reward and preceding
  monetary-link checks. It does **not** validate the hidden financial source.
- `legacy_unverified`: no new cryptographic inclusion claim is made.
- `reconciliation_required`: malformed, inconsistent or over-capacity evidence
  cannot support a public linkage claim.
- Owner-only internal receipts reuse the existing source/authorisation verifier.
  Provider-settled Lightning evidence reuses the existing independently checked
  settlement reader, without contacting a provider or sending any payment.
- The monetary verifier's 10,000-block bound remains. Over-capacity hash lookup
  is unavailable, not an authoritative “not found.” Owner lists are windows,
  not exhaustive lifetime statements.
- The application operator controls the application and database. No
  independently distributed consensus, trusted external head, completeness
  witness, Bitcoin anchor or proof of reserves is introduced.

Legacy `/api/blockchain/chain` is a bounded compatibility projection with
`blocks`, `items`, `total` and `blockCount`. `height` and `latestPsi` are null
because those old meanings conflated counts and spectral labels with chain
evidence. Use overview for the highest block number. The legacy single-block
reader uses the same safe projection. Legacy mempool inspection returns 503,
not an empty queue; no queue is cleared. The old explorer statistics alias no
longer returns global NXT totals or other private financial aggregates.

The explorer cannot post, mine, backfill, submit, reconcile, retry or refund.
Existing outgoing locks and monetary route/database protections remain in
force. Financial adapter enablement is documented in the
[rollout audit](../client/public/monetary-verification-audit.html).

See the [development record](development-record.md) and
[enhancement audit](../client/public/explorer-audit.html) for disclosure history,
run-specific verification and remaining release conditions.
