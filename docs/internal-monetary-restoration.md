# Internal monetary restoration and WNUSD reconciliation

See the [unified transaction register](transaction-coverage-register.md) and
[integration contract](transaction-integration-contract.md) for cross-project
coverage, mandatory WLS gaps and independent-checking prerequisites.

Status: internal execution and browser workflows implemented for verification.
This is not a publication, live balance adjustment or approval of any particular
historical claim.

## Implemented internal workflow

- `/stake-earn` and the Lightning wallet's Swap tab expose the same owned
  internal-finance controls. The six wallet tabs remain intact. Old stake,
  swap and liquidity mutation controls are not presented as restored pathways.
- Internal NXT or sats transfers and conversions show exact-unit public effects
  before the owner separately confirms posting. One NXT converts to 1,000
  internal sats, without incrementing an external-deposit counter.
- The founder can inspect an exact historical stake/account snapshot, supply
  reconciliation evidence and explicitly choose either a reward-funding wallet
  or new internal protocol reward issuance.
  Reviews last at most 24 hours and move no balances. They are new reconciliation
  attestations, not recreated original historical receipts.
- Claims require a mature, unclaimed stake, unchanged reviewed evidence, no
  earlier principal return and the exact separately authorised NXT reward source.
  A funding-wallet transfer requires real available NXT from the approving founder,
  distinct from the claimant. Protocol issuance instead requires an explicit
  new review approving the stake's exact recorded reward; no prior funded review
  is silently converted to an issuance approval.
  Existing account holds still apply. Retaining linked WNUSD retains its
  encumbrance; retirement requires the owner's explicit choice and an exact
  one-position, one-original-issuance lineage.
- Protocol issuance is checked under the existing transaction's global wallet
  lock. The sum of positive NXT wallet balances and positive locked wallet balances,
  plus the exact new reward, must not exceed **21,000,000,000 NXT**. Quote and
  receipt disclose this `positive_wallet_balances_and_locks_v1` measure, its
  before/after values and the ceiling. It is a bounded, service-reported
  wallet-circulation check, not proof of total ecosystem supply, unissued reserve
  custody, Bitcoin backing or an amendment to the constitutional cap.
  Any changed source, reviewed reward or wallet-circulation evidence invalidates
  an unposted quote. A posted request recovers its original result, never a
  second issuance. Failed receipt inclusion rolls the issuance back.
- Active stakes with an existing review can be reviewed again to change the
  reward source. This creates a new explicit attestation, invalidates old quotes,
  preserves the old audit record and does not pay anything by itself.
- Optional new standalone WNUSD lots use a reviewed owned reference ratio and
  liquid internal sats. Partial and complete returns use cumulative exact-unit
  rounding; the final return releases the remaining collateral. Stake-linked
  historical positions use the reviewed full-claim route, not an early-exit
  redemption shortcut. Transferred, ambiguous or conflicting old claims remain
  unresolved rather than being silently cleared.
- `/nexus-explorer?view=finance` pages through new address-only financial
  records. Each can be downloaded as `.wlsfinance` and checked locally there or
  in WLS Verifier's separate financial section. Private old audit records,
  account identifiers and reconciliation notes are not exported.
- Balances, original ledger entries, public receipt, chain inclusion and durable
  request identity commit together. Required-receipt failure rolls everything
  back. A saved request recovers the original result after a lost confirmation.
  A definitive refusal creates a permanent request tombstone, preventing a
  delayed copy from posting after the interface has accepted that refusal.

### Exact trust claim and coverage

Financial file checks validate the supplied commitment, block-envelope hash and
the supported operation's arithmetic, including original-ratio cumulative
redemption. A response is matched to the owner's saved intent before recovery
data is cleared. The server also reads back authoritative ledger entries and
the recorded owner-authorisation request.

**Authentication is currently a service assertion, not an independently
verifiable wallet-owner signature.** A self-consistent supplied file does not
establish independent issuer identity, authoritative block history, consensus,
Bitcoin custody or external USD settlement. An approved independently pinned
financial issuer or wallet-signing profile is not invented by this change.

### Internal units cannot authorise new external spending

Pre-cutover Blink reservations used the same sats balance as internal
conversion. Provider settlement evidence alone does not establish that the
customer's source balance was externally funded. Consequently **new external
payment reservations are closed** at both the HTTP boundary and the reservation
handler. The interface also disables new preparation.

Existing reserved-payment records, one-shot submission rights for those prior
obligations and reconciliation/inclusion remain intact. Nothing is deleted,
automatically resent, refunded or relabelled as backed. The prospective
segregated model is now implemented for isolated verification: see
[Bitcoin funding entitlements](external-bitcoin-entitlements.md) for the
source/consumer trace, evidence contract, allocation and receipt rules.
There is no live incoming-evidence adapter or admission route. New reservations
remain code-closed, as well as closed at HTTP/UI boundaries, pending separate
exact founder approval. Neither a 1:1,000 internal conversion nor a deposit
counter can substitute for funding evidence.

The new address-public profile covers the newly restored internal pathways.
Previously approved NXT-only bundles, existing reserved Blink obligations and
new reviewed staking keep their separate profiles; this is **not a claim that every
older adapter has already migrated to this public address profile**. Their
private history is not republished. Global profile convergence remains part of
the incremental trust roadmap, not an excuse to label old records as newly
verified.

## Approved direction

The founder requested restoration of internal ecosystem financial operations
and explicitly included WNUSD reconciliation. Historical registration grants
must be assessed as internal NXT issuance, not rejected for lacking an external
Bitcoin purchase or deposit. The founding conversion is 1 NXT = 1,000 internal
sats. This conversion is not evidence of externally spendable Bitcoin.

Future financial operations are to be publicly traceable by wallet address.
Names, wave addresses, account identities, credentials and private signing
material must not enter the public projection. Addresses are pseudonymous,
not guaranteed anonymous. This direction does not authorise retrospectively
publishing private account histories or non-financial build evidence.

## Repair boundaries

- Reuse the existing monetary receipt, posting, authorisation and chain systems.
  Do not simply reopen legacy mutation endpoints or disable SQL safeguards.
- Reconcile original issuance, conversions, stake creation, extensions, prior
  claims and linked WNUSD before accepting a historical settlement.
- Keep observed historical facts separate from newly approved reconciliation.
  A new receipt must identify itself as reconciliation, not an original
  historical payment confirmation.
- Preview exact principal, NXT reward and WNUSD effects for founder review.
  Review must bind to the current account snapshot and expire. Activity after
  review invalidates it.
- Account-specific restrictions, disputed-wallet holds and existing authority
  checks remain effective. This work does not approve external Bitcoin or
  Lightning withdrawals.
- No startup repair, automatic historical issuance, guessed source allocation,
  duplicate principal return or silent write-off is authorised.

## Linked WNUSD requirements

For each linked position, establish the exact original issuance and subsequent
transactions, ownership and outstanding claim. A denomination or USD valuation
alone does not establish asset custody. Do not infer debt cancellation from a
zero balance, or burn a user's WNUSD merely because a stake is mature.

A settlement proposal must state whether linked WNUSD is retained, repaid or
otherwise resolved, the exact units affected, and the principal remaining
encumbered. Unsupported, transferred, conflicting or incompletely evidenced
claims remain explicitly unresolved. Any write-off or replacement issuance
needs its own explicit approval; including reconciliation in scope does not
choose that policy.

### Selected conversion model

The founder delegated the model choice while reiterating mandatory financial
verification and Explorer recording. Preserve each verified original issuance
ratio for historical positions. Future optional issuance must show and retain
its exact, versioned collateral/issuance ratio before authorisation, rather
than silently inheriting a market price or an arbitrary fixed peg.

The redemption quotation uses exact integer units. For original collateral
`C`, original WNUSD issuance `I` and cumulatively returned units `R`, the
cumulative released internal sats are `floor(C * R / I)`. Each partial return
releases the difference from the already recorded cumulative release. A final
complete return releases all remaining collateral. Reject inconsistent prior
releases, returns exceeding outstanding units and returns too small to release
one internal sat; never silently debit a zero-result return.

This quotation is not executable authorisation. Actual ownership, available
returned WNUSD, source lineage, snapshot freshness, maturity, remaining
encumbrances and account holds still require transactional checks. Different
original ratios must not be pooled as interchangeable backing. Minting stays
optional; converting back does not erase prior ledger events or automatically
unstake locked principal. No externally redeemable USD value is guaranteed.

All new accepted financial operations require authoritative verification
receipts and an address-only Explorer record. Failure to persist a required
receipt prevents posting. Unknown outcomes recover the same request's original
result, never submit a second financial effect.

## Execution and verification requirements

1. Validate owner authorisation, founder approval where required, account holds,
   immutable evidence references, snapshot freshness and exact asset units.
2. Commit principal, rewards, linked WNUSD changes, consumed approval, durable
   retry identity and authoritative receipt atomically.
3. On retry, recover the original outcome. Do not run the settlement again.
   Concurrent claims, lost confirmations and chain-inclusion retries must not
   produce duplicate value.
4. Separate internal posting, public inclusion and verification states.
   Inclusion failure cannot erase a posted outcome or trigger another payment.
5. Publish only the reviewed address-only financial projection. Bind public
   amounts, effects and authorisation evidence cryptographically; never disclose
   private reconciliation material through an alternate API or export.
6. WLS checking must state whether it verifies a signature, arithmetic,
   authorisation rule or record linkage. It must not claim independent
   consensus, real-world identity or external settlement from those checks.
7. Show actual eligibility and fresh claimed state in every affected interface.
   Maturity alone must not enable an unavailable operation. Avoid raw JSON
   errors and offer an understandable reconciliation reason.

## Release gates

Use synthetic isolated accounts and databases for mutation tests. Cover
duplicate claims, rollback, stale approvals, linked-claim conflicts, wrong
owners, restricted accounts, concurrent sessions, missing receipts and failed
confirmation delivery. Check public-data minimisation and verify the affected
browser flows before running the required regression build.

Code readiness, publishing, GitHub merging and live reconciliation are separate
events. No production balance-changing reconciliation is to be executed merely
to test the implementation. Exact live effects require separate review and
execution approval.
