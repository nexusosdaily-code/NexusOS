# Prospective Bitcoin funding entitlements

The [unified register](transaction-coverage-register.md) traces this scaffolding
separately from live adapter availability. The
[integration contract](transaction-integration-contract.md) specifies future
exact-unit WLS and independent-checking gates without opening settlement.

Status: implemented for isolated verification; **new external reservations stay
closed**. No live funding adapter is installed. Nothing here authorises
publication, provider writes, a historical adjustment or reopening real spending.

## Credit and consumer trace used to choose the model

The trace followed direct SQL/Drizzle balance writes, `changeLegacySats`,
`changeLegacyNxt`, `storage.updateWalletBalance`, and their callers, rather than
relying on transaction labels or deposit counters:

| Source / consumer family | Code reviewed | Consequence |
| --- | --- | --- |
| Historical registration/founder issuance, genesis NXT and sats allocations; current zero-only registration | `storage.ts`, `genesis_user.ts`, `founding-owner-service.ts` | Internal issuance, not customer Bitcoin funding. A founding-owner seat payment is an internal NXT transfer. |
| NXT rewards, airdrops, treasury allocations, creator/read fees, mining/reward and admin/developer credit paths | `routes.ts`, `storage.ts`, `kernel_agents.ts`, `btc-wallet-sentinel.ts` | NXT may move or be issued independently of a customer deposit. Corrections and sentinel-derived NXT are not independent funding proof. |
| Founding NXT↔sats conversion, pipeline NXT→sats and Rune↔sats conversions | `routes.ts`, `legacy-sats.ts`, `internal-finance.ts`, `shared/internal-finance.ts` | Conversion, even exactly 1 NXT = 1,000 internal sats, cannot produce external entitlement. |
| Incoming Lightning checks/rechecks, provider-balance synchronisation, watched BTC credits, BTC/Rune bridge credits | `routes.ts`, `legacy-invoice-settlement.ts`, `wnsp-io-liquidity.ts`, `btc-wallet-sentinel.ts` | Existing deposit history remains private and unchanged. Even a completed old deposit or total-deposited counter cannot be imported as new funding. Aggregate Blink balances cannot identify customer ownership. |
| Internal sats/NXT transfers, P2P purchases/tips/holds/refunds and order transfers | `routes.ts`, `p2p-commerce.ts`, `internal-finance.ts` | Shared balances and holds mix sources; an internal recipient receives no Bitcoin entitlement. |
| Sats staking principal/returns and NXT rewards; WNUSD/WSATS mint/redemption; spectral bundles; LP deposits/withdrawals/swaps | `routes.ts`, `verified-sats-staking.ts`, `spectral-bundle-create-handler.ts`, `internal-finance.ts` | Returned principal or nominal collateral/valuation does not establish external Bitcoin ownership. Existing independent operation profiles remain unchanged. |
| API/governance/community fees, upload/document/workspace fees, contracts and contract-wallet execution | `routes.ts`, `storage.ts`, `legacy-wallet-transaction.ts`, `monetary-policy.ts` | These consume internal units under their existing gates, never the new funding sources. |
| Lightning invoice sends, Lightning-address batches, automatic sweeps, on-chain withdrawals and queues | `routes.ts`, `legacy-lightning-payments.ts`, `btc-withdrawal-processor.ts`, `verified-lightning.ts` | New legacy HTTP writers stay paused. Automatic financial jobs remain disabled by `financial-background-policy.ts`. Exact existing-obligation recovery is preserved. |
| Historical balance corrections, outgoing reconciliation and unused verified fee returns | `lightning-balance-correction.ts`, `withdrawal-reconciliation.ts`, `verified-lightning.ts` | Preserve exact historical authority and reservations; no automatic refund, reclassification, replay or write-off. |

This inventory includes dormant consumers; it is not permission to activate
them. There is no safe way to infer the provenance of an existing mixed balance.

## Selected segregation model

Use **a separate prospective BTC entitlement ledger, not a backing flag on the
mixed sats balance**. It is the sole balance for future externally funded sends.
New funding does not also credit internal sats; new funded sends do not debit
internal sats. This avoids double-crediting a deposit into two spendable ledgers.
Internal transfers, NXT swaps, rewards, claims and collateral releases cannot
move, mint or consume this entitlement.

`external_funding_sources` records original integer sats, remaining integer sats,
owner, public wallet address, asset/network/provider evidence and immutable
incoming event identity. `external_payment_holds` retains each intent's exact
allocations, authorised total, receipt links and eventual actual consumption.
Never delete settled allocations or recycle them as a new deposit. All numeric
values crossing application boundaries are canonical decimal integer strings;
arithmetic uses bigint and the database uses bigint with nonnegative checks.

The monetary SQL boundary protects both tables. Funding admission, allocation,
intent creation and required public receipt/inclusion readback commit or roll
back together. Admission and preparation serialize on the existing owner lock.
Provider reads occur outside transactions. A provider event is globally unique
by network/payment hash and by provider/reference, not just per owner or retry.

### Independently read funding evidence

The admission service accepts an exact owner request, not a claimed balance.
A trusted `BitcoinFundingReader` must independently fetch the authenticated
provider account and exact incoming record with BTC asset, mainnet network,
RECEIVE direction, settled outcome, amount, payment hash, unique provider
reference and immutable issuance-time ownership binding. The binding covers
owner, wallet address, account, request identity, amount and payment hash.
Provider metadata added or changed after payment, an arbitrary invoice hash
supplied by a browser, an incoming payment to a common service account, an
aggregate balance, a deposit counter or a self-asserted label is insufficient.

**There is intentionally no production implementation of this new incoming
reader, invoice-issuance route or admission route.** The existing Blink outgoing
reader is not an incoming-owner verifier. Synthetic readers establish the
required interface and failure behaviour, not that Blink can supply every
required field. A future live adapter must prove a trustworthy issuance-time
binding and custody attribution before it can be wired. This implementation
does not invent independent provider signatures or independent consensus.

Existing incoming transaction hashes are refused, not historically reclassified
or re-credited. No startup backfill exists. Exact committed funding admission
replays are read-only and remain recoverable under later account holds. A
different retry payload, owner, event or receipt does not recover that admission.

### Reservation and settlement

Preparation derives the exact BOLT11 amount and payment hash. It retains owner
authority, restrictions, daily limits and global invoice-history checks. Under
the owner lock, it allocates proven remaining funding from the captured provider
account; insufficient funding rolls back the intent, transaction, allocations
and public receipt. Multiple lots can fund one intent without rounding.

The durable intent records the funding profile and original reservation receipt.
Every submit/reconcile/include checks the exact authorisation digest, source
ownership, original amounts, allocations and required receipt inclusion.
Removing a hold or corrupting its evidence leaves the original withdrawal and
deducted funding unresolved; it never releases funds or grants a second send.
Removing a funding profile cannot turn an extant funding hold into a legacy
mixed-balance reservation.

The original one-shot submission claim is retained. A lost send confirmation,
crash, missing provider read or rejection remains held and never automatically
resubmits or refunds. Exact paid evidence plus the matching preimage hash and
bounded fee is required for settlement. Only unused fees return to the original
funding lots. Actual consumption, required public settlement receipt and saved
settled state commit atomically. Private inclusion can recover separately and
cannot undo provider settlement. An over-budget fee stays unresolved.

Legacy intents without the prospective profile retain their original mixed
reservation and fee-release semantics; no new source is manufactured for them.
No legacy queue, sweep, on-chain obligation, private receipt or settled history
is rewritten by this work.

## Public receipt boundary

`GET /api/external-funding/receipts` returns only the new prospective profile,
paged by monetary block number. The Lightning interface includes a read-only
receipt list, available without signing in as well as below owned payments.
Admission, reservation and settlement receipts show a participant's public NXT
wallet address as the **only participant link**, plus BTC/mainnet amounts,
operation, opaque receipt IDs and original reservation linkage.

This address is a participant accounting address, **not a Bitcoin destination
or proof of BTC custody**. A Lightning recipient has no independently established
public wallet address here, so no destination address or real identity is
invented. The private invoice and payment hash are not public participant links.

Names, usernames, owner IDs, wave addresses, provider accounts/references,
invoice/preimage, ownership bindings and raw provider evidence are excluded
from all public fields, not merely hidden in the interface. Receipt nonce,
commitment and block number open only the already-public allowlisted record.
The service verifies stored source/hold linkage before projecting a receipt.
Legacy private records are not selected. Addresses are pseudonymous and may be
correlated; do not promise anonymity or operator-inaccessible secrecy.

## Verification and release boundary

The scoped development migration creates only two new empty tables and indexes.
Post-merge setup applies it in development; it refuses production/deployment
execution. No startup or publish hook applies SQL, and no live database was used
for implementation mutation tests.

Disposable PostgreSQL tests exercise actual constraints, indexes, transactions,
pool guards and synthetic providers, including owner/asset/network/amount
mismatches, source deduplication, internal-only funds, mixed-balance independence,
concurrent overspending, multiple lots, missing receipts/holds, lost admission/
preparation/send/settlement confirmations, fee release, exact old-obligation
recovery, holds after commitment and public privacy. Browser/component checks
use synthetic local responses, never provider writes or real customer accounts.

Reopening is a separate decision: exact founder approval must identify the
live incoming evidence adapter and its issuance binding, provider account,
assets/network, ownership/amount limits, custody reconciliation including all
old uncertain/settled obligations, and fee-overrun policy. Code readiness,
funding evidence, aggregate custody, deploying and authorising a real send are
separate events. No HTTP argument, environment variable or admin switch opens
the code-owned gate in this change.
