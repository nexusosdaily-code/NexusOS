# Prospective financial posting boundaries

These safeguards concern new requests. They do not verify historical collateral,
repair historical principal, create original payment receipts or establish a
blockchain event.

## Balance corrections

`POST /api/admin/fix-ln-balance` is retired and rejects all requests, including
administrator requests. Its underlying route is non-mutating even without the
legacy route wrapper.

The separate `scripts/correct-lightning-balance.ts` process still requires
recorded founder-admin approval, reviewed evidence, a matching current snapshot,
unexpired approval and explicit correction-key confirmation. It records a signed
correction adjustment, not a deposit or withdrawal, and protects against replay.
No real correction is required or authorised to test these safeguards.

## New spectral bundles

- Nonzero sats or Rune components are rejected before price requests or writes.
  There is no supported custody/debit path for those components.
- NXT-only submissions remain subject to outgoing holds and locked NXT.
- NXT is deducted conditionally from the current database balance, in the same
  transaction as the bundle, WNUSD position, NXT debit receipt and audit entry.
  Failure to store any required record rolls the entire posting back.
- Each new NXT debit receipt links the exact bundle and position identifiers.
  The receipt describes an internal NXT wallet debit, not an on-chain transfer.
- Sat-equivalent values are valuations only. New NXT-backed WNUSD positions
  record zero sats collateral, and their `bundle_mint` records have zero sats
  delta. No historical rows are rewritten.
- A valid price is required; the server does not silently post at a fallback
  price.

## Redemption hold

Bundle unwrapping is paused. The former handler could return an unproven
balance and identify positions by equal collateral value rather than an exact
relationship.

Ordinary WNUSD sats redemption requires a committed mint-request receipt linked
to its negative sats journal entry, for the exact owner, position and amount.
Stake-backed positions must still use unstaking. Unproven historical and bundle
positions fail closed, without returning value or changing their status.

Restoring bundle redemption or admitting old collateral requires a separately
approved evidence review. Do not backfill a payment, debit historical holdings,
release an agreement hold or infer custody from a nominal collateral field.

The approval proposal in [Exact-receipt NXT bundle returns](nxt-bundle-return-design.md)
defines prospective-only admission, single-use retirement and durable internal
NXT return evidence. Its disposable synthetic transaction tests are not a live
redemption implementation or permission to enable this endpoint.

## Verification boundary

Financial regression tests use disposable socket-only PostgreSQL and synthetic
accounts. They cover rejection without writes, rollback at each required insert,
concurrent overspending attempts and one-time correction replay. UI tests use
synthetic query data. These checks do not contact payment providers, move real
funds or independently verify the incomplete historical sats path.
