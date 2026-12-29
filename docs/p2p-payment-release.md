# P2P payment release review

## Decision — 28 October 2026

The founder authorised wider review and preparation for enabling P2P purchases
and tips. **Release remains blocked on evidence, not on missing authorisation
to investigate.** Do not turn `P2P_PAYMENTS_RELEASED` on merely because tests
pass or the application builds.

This review made no transfers, refunds, withdrawal retries, provider calls or
changes to funded balances. Read-only production queries checked schema,
constraints/indexes, wallet signs, P2P obligations and historical withdrawals.
They do not independently establish custody backing or final provider outcomes.

## Five release checks

| Check | Result and remaining work |
| --- | --- |
| Target schema | P2P tables and purchase/tip retry-identity unique indexes exist in production. The Rune capacity widening was missing in both databases. The reviewed, lossless widening was applied to development only. Production must receive the managed schema diff through Publish and then be checked read-only. Do not overwrite production data or add startup/build migrations. |
| Accounting and old obligations | No negative available wallet balances, active P2P holds or existing P2P tips were found in the read-only snapshot. Historical failed queue entries and failed/queued parent withdrawals still need evidence review. These categories overlap: do not add their counts or amounts together. Provider reserves, other custodians and staked principal/yield liabilities have not been independently reconciled against spendable balances. Nonnegative balances do not prove solvency. |
| Financial safeguards | The isolated PostgreSQL suite verifies concurrent debits/holds, duplicate requests, rollback, provider uncertainty and reconciliation. The wider review found and fixed a P2P account-hold bypass: buy/tip and buyer acceptance now inspect current account restrictions within the money transaction. Active participants are required for new funding. Preserve these checks even if a database trigger or HTTP middleware is absent. |
| Customer rules | Buyer sats are held until explicit acceptance. Seller delivery is a statement, not proof of receipt. A seller may refund; neither side can settle an order twice. Disputes have no automatic expiry, payout, administrator seizure or third-party arbitration, so money can remain held indefinitely. Tips transfer immediately, separately from purchases. These are application-ledger obligations, not independent on-chain escrow or Lightning HTLCs. |
| Activation and acceptance | Not released. Only after the above checks and any necessary corrections have evidence: review the final gate change, publish, verify `/api/p2p/payments-policy`, and obtain an agreed amount/accounts for a capped real-funds acceptance test. Generic release permission is not permission to release a separately restricted wallet, rewrite old transactions or invent evidence for a refund. |

## Account-hold boundary

- Lock participant wallets in stable order before account locks.
- Read current active-account and outgoing-hold state inside the transaction;
  a session snapshot or URL-only restriction is insufficient.
- Buying and tipping also match the existing HTTP spending filter.
- Buyer acceptance releases held buyer value and therefore rechecks the buyer's
  outgoing hold. A failed check leaves the order and all journals unchanged.
- Incoming credits remain allowed for an active outgoing-restricted recipient.
- A separately confirmed seller refund returns the buyer's own held funds even
  if either participant now has an outgoing restriction.
- Keep the founder's existing indefinite/agreement-based wallet restrictions.

## Reconciliation and custody

Use the existing founder-reviewed workflow in
[`withdrawal-reconciliation.md`](withdrawal-reconciliation.md). Inspect the
original obligation and fresh authenticated outgoing provider evidence; a
`failed` label, timeout, invoice expiry or missing record is not proof of rejection.
Never reset historical rows to queued or refund an uncertain payment blindly.
The original amount, identities and independently verified proof must agree.

Provider backing review must include all relevant custodians, available user
sats, staked principal, held orders and outstanding withdrawal obligations,
without double-counting amounts already debited/reserved or paid. Document
uncertain and non-redeemable items separately rather than treating them as cash.
No provider-balance or all-funds reconciliation was established by this review.

## Repeatable, non-funded verification

```sh
node_modules/.bin/node node_modules/vitest/vitest.mjs run --config vitest.p2p-security.config.ts
npm run test:client -- client/src/components/p2p-market-safety.test.tsx
npm run check:types
npm run build
```

The PostgreSQL configuration uses temporary Unix-socket-only databases and
synthetic providers, not the application database. Do not restart the complete
application merely to test this change: startup can run funded payment workers.
Read the shared wallet audit for stopped legacy capabilities and evidence limits.
