# Exact-receipt NXT bundle returns — approval proposal

**Status: design and synthetic proof only; NOT approved for activation.**
The current `POST /api/spectral-bundles/:id/unwrap` must continue returning
`409 BUNDLE_REDEMPTION_PAUSED`. This proposal does not authorise a migration,
historical reconciliation, release of restrictions, payment, or redemption.

## Decision requested

Approve (or reject) a separate implementation review for **full returns of
prospectively posted, internally debited NXT only**. A later activation requires
explicit founder approval of the evidence contract, schema changes, integrated
tests and deployment plan. Approval of this document is not activation approval.
No partial returns, transfers to another wallet, price-based settlement, fees,
Rune custody, sats custody or external payment provider calls are proposed.

## Observed boundaries

Reviewed `docs/financial-posting-boundaries.md`,
`server/spectral-bundle-create-handler.ts`, the bundle/position/wallet/transaction
definitions in `shared/schema.ts`, the paused route in `server/routes.ts`, and
`server/founder-wallet-lock.ts`.

The current creation handler conditionally debits NXT and atomically inserts:

1. an active bundle with zero Rune/sats locked;
2. an exact active WNUSD position with zero sats collateral;
3. a `bundle_mint` journal entry with zero sats delta;
4. a confirmed, zero-fee `spectral_bundle_collateral` transaction whose
   `fromWalletId` is the debited wallet and whose metadata identifies
   `bundleId`, `positionId`, `asset: NXT`,
   `custody: internal_wallet_debit`, `satsDebited: "0"`, `runesDebited: "0"`;
5. a successful `spectral_bundle_nxt_posted` audit entry identifying that bundle,
   position, receipt, exact NXT principal and resulting wallet balance.

These are internal ledger records, **not blockchain receipts**. `totalSatsEq`,
BTC price, USD valuation, matching NXT amounts, timestamps and active status
alone never establish custody or a relationship. WNUSD is represented here by
position/journal accounting; do not invent a transferable WNUSD wallet balance
or treat an unrelated user's WNUSD as repayment.

Current schema gaps: no immutable, typed, unique posting linkage or single-use
return record; metadata and audit text are not relational constraints.
The current handler also computes valuations using JavaScript numbers.
Any later implementation must use database/exact fixed-point quantities for
principal and stored WNUSD retirement, never recalculate principal from prices.
This task changes neither posting nor valuation behavior.

## Eligibility and admission

Use only server-resolved records, never caller-supplied amounts, owner IDs,
wallet destinations, position IDs or receipt IDs. A future request supplies
only the bundle ID and an owner-scoped idempotency key, under existing
authentication and same-origin/CSRF controls.

- Select by exact bundle ID and authenticated owner; return the same not-found
  response for missing and other-owner bundles. Admin role is not an owner bypass.
- Require exactly one committed prospective posting chain. The debit's metadata,
  posting audit's `resourceId`, `positionId`, `receiptId`, `nxtDebited`, and wallet
  ownership must agree, as must the exact linked mint journal, owner and amount.
  Missing, multiple, conflicting, modified or partially stored evidence fails
  closed. Never select a candidate by amount, date proximity or `LIMIT 1`.
- Bundle and position must both be active; position must not be stake-backed,
  sats-backed, previously retired, liquidated, pledged, disputed or otherwise
  encumbered. Require zero Rune/sats components, zero sats collateral, zero
  NXT fee sent, positive principal and positive stored WNUSD liability. Require
  confirmed debit type/custody/asset, zero fee, no debit destination, and
  original owner wallet as source. Require one matching `bundle_mint`, zero
  sats delta, zero NXT fee and equal positive stored WNUSD amount.
- All monetary comparisons use exact `numeric(20,8)` or 1e-8 integer units.
  Equality is a consistency check **after ID linkage**, never a lookup key.
- Do not admit legacy active rows or nominal historical collateral. Absence of
  evidence is not a zero balance, permission to repair, or permission to backfill.

**Proposed admission rule:** introduce an immutable `nxt_bundle_postings`
record written atomically by an approved future creation handler. No backfill.
Until separately reviewed, even earlier rows made by today's receipt-writing
handler remain paused: they have useful evidence but no automatic admission.
The founder must explicitly decide whether any such earlier prospective cohort
may be reviewed individually. Do not use a timestamp cutoff to grant eligibility.

## Proposed durable records (not migrations in this task)

`nxt_bundle_postings`:

- primary ID and evidence version, authenticated owner, source wallet;
- `bundle_id UNIQUE`, `position_id UNIQUE`, `debit_receipt_id UNIQUE`,
  `mint_journal_id UNIQUE`, `posting_audit_id UNIQUE`;
- positive exact NXT principal and positive exact WNUSD liability;
- committed creation time and immutable evidence snapshot/version.

Use foreign keys to real rows with `ON DELETE RESTRICT`, owner-consistent
composite references where available and transaction-time semantic validation
for JSON metadata. Unique per-column keys are required: uniqueness of a tuple
alone does not prevent reuse of one receipt or position with another bundle.
Reject updates/deletes to admitted linkage and financial receipt semantics
with restricted database permissions/triggers. All competing position writers,
including liquidation and unstaking, must participate in the locking/conditional
state protocol. Adding this table does not verify old data.

`nxt_bundle_returns` (append-only, committed records only):

- return ID, evidence version, posting ID UNIQUE;
- bundle, position, original debit receipt, mint journal, owner and wallet;
  each reusable collateral identity also has its own UNIQUE constraint;
- owner-scoped request key UNIQUE `(owner_id, request_key)`;
- exact NXT returned, exact WNUSD retired, balance before/after;
- credit transaction ID UNIQUE, retirement journal ID UNIQUE, audit ID UNIQUE,
  committed time, decision/approval version and original evidence snapshot.

Each reference must point to the same posting's identities; use a composite
reference/constraint, not merely independent foreign keys to unrelated rows.
No `pending` row outside the financial transaction may count as a return.
The credit receipt is a new internal `spectral_bundle_nxt_return`, zero-fee,
with `toWalletId` equal to the original debit wallet, no `fromWalletId`, and
explicit posting/return/original-debit links. Do not repurpose the debit.
Retirement journal is a new `bundle_retire` record, exact negative stored WNUSD,
zero sats delta, zero NXT fee. Audit all successful changes in the same commit.
No NXT burn, treasury transfer or invented on-chain transaction is involved.

## Proposed atomic transaction

1. Authenticate and check current outgoing policy before work. Begin a database
   transaction using a **single connection**; no provider calls.
2. Lock the owner user row first, then owner wallet, posting, bundle and position
   in a documented common order. All hold/release writers must take the same
   user lock; all competing financial writers must share the wallet/state locks.
   Recheck current outgoing, founder, agreement and encumbrance policy on this
   transaction connection. An unavailable policy check is a denial.
3. Resolve any existing return under the same owner. Same bundle and same key:
   return its committed receipt without mutation. Same key for another bundle:
   conflict. Already returned under another key: conflict, with no new credit.
   Owner checks precede replay lookup; do not leak receipts to another owner.
4. Validate the entire exact posting chain and current eligibility under locks.
   Require original wallet still present and owned by the same owner.
5. Conditionally retire **only the linked position**:
   `WHERE id = posting.position_id AND user_id = owner AND status = 'active'`
   plus validated liability/collateral/encumbrance conditions.
   Require exactly one affected row. Conditionally mark **only that bundle**
   unwrapped using the equivalent active/owner predicate; require one row.
   Consume the full stored liability, not a revalued or client-provided amount.
6. Insert the unique return claim within the transaction. Conditionally credit
   only the original wallet by the exact original NXT debit principal:
   `balance = balance + principal`, guarded by wallet/owner identity, current
   policy and `balance <= 999999999999.99999999 - principal`. Require one row.
   Never create a missing wallet, clamp, overwrite a snapshot balance, clear
   `locked_balance`, unlock the account or credit a replacement destination.
7. Insert linked credit receipt, negative WNUSD retirement journal, return
   evidence and success audit; validate before/after arithmetic. Cyclic evidence
   references may use generated IDs and deferred FKs within this transaction.
   Failure of any conditional update, unique constraint, receipt or audit must
   roll back **all** state changes including the return claim.
8. Commit before responding. A timeout/unknown commit result is not success or
   proof of rollback. Retry with the same owner/key; read committed evidence
   after lock acquisition. No compensating credit or automatic second attempt
   with a new key. Deadlock/serialization retries must be bounded and reuse
   the same identities. No post-commit balance writes.

Concurrent requests serialize on owner/state locks, while unique posting,
bundle, position and debit constraints independently prevent replay. Separate
equal-valued positions stay independent; no `collateral_sats = value` search.

### Holds and release semantics

A return is collateral conversion/retirement, not an ordinary incoming deposit.
Keep unrelated incoming credits allowed, but reject this operation when the
owner has an outgoing block, founder indefinite hold, unresolved agreement,
locked NXT, position dispute or collateral encumbrance. Missing/ambiguous
agreement evidence fails closed; absent flags or restart are not fulfilment.
An agreement requires its authorised fulfilment evidence; an indefinite hold
requires explicit founder release under the existing verified session and
confirmation process. This design grants no release authority. Hold/release
races must linearize on the user lock, not a preflight-only API check.

## Evidence visibility and failure responses

Owner-only return lookup must provide committed return ID, bundle/position/
original-debit links, exact NXT, exact WNUSD retirement, time and status. Keep
wallet balances, agreement evidence and audit detail private. Never publish
these through Mirror/public spectral records. Structured denial reasons should
distinguish paused (409), unavailable/ambiguous evidence (409), held (423),
not found/not owner (404), key conflict (409), and storage/policy unavailable
(503), without exposing another owner's records.

Original records and committed return evidence must survive restart and retries.
Restrict evidence mutation/deletion; retain with normal ledger backup/restore.
Database durability is not independent cryptographic proof or operator secrecy.
Reconciliation is read-only: report missing credit/journal/audit or arithmetic
disagreement for review; never “repair” by crediting again.

## Synthetic verification and remaining activation gates

Run:

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --project database server/nxt-bundle-return-design.integration.test.ts
```

The test-only SQL model creates its own socket-only disposable PostgreSQL with
synthetic IDs, no application imports, environment database URLs or providers.
It demonstrates concurrent/serial single-use returns, distinct equal-valued
positions, wrong-owner/link/hold denial, overflow, rollback on durable evidence
failure and committed retry after a lost response. It also checks the real
paused route remains a non-mutating rejection.
**It is not a live handler test, deployed migration, full receipt admission
validator, complete hold system or evidence of historical/external custody.**

Before any activation, separately require:

1. founder approval of scope, future-only admission and exact evidence contract;
2. reviewed additive constraints/permissions and prospective writer changes,
   with no old-row updates or receipt backfill;
3. actual-writer/handler PostgreSQL tests for each insert/update failure,
   all evidence-field mismatches, hold/release and liquidation races, restart/
   unknown commit recovery and authenticated owner-only receipt access;
4. independent financial/evidence review of how full WNUSD liability is retired,
   including any other route that could spend or encumber it;
5. explicit activation approval and operational rollback plan. Re-pausing must
   preserve committed returns and evidence, never undo them by balance edits.

Rune/sats custody and historical admission each remain a separate evidence
review and explicit approval, not an extension silently enabled by this plan.
