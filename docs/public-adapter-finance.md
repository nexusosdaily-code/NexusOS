# Prospective public bundle and staking receipts

Cross-project coverage and remaining mandatory WLS/independent-checking gaps:
[unified register](transaction-coverage-register.md) and
[versioned integration contract](transaction-integration-contract.md). These
public adapters are present, but do not establish universal transaction coverage.

## Versions and consent

The earlier private bundle (`monetary_receipt_v1`) and funded staking
(`monetary_staking_receipt_v2`) formats remain unchanged. They are not public
evidence files. New actions require `confirmPublic: true` after disclosure.
An existing committed request can be recovered without giving retrospective
consent. No migration or background job publishes old records.

Each newly disclosed action atomically commits its authoritative ledgers,
private receipt, and separate public receipt (`monetary_public_adapter_v2`)
with monetary-chain inclusion. Public inclusion failure aborts the financial
transaction. The public receipt has a new random identity; its source commitment
is the blinded private receipt commitment. Private source openings never leave
the server. Descendants of disclosed stakes require their parent's public
receipt as well as its private, authoritative source and inclusion.

## Strict public format

`.wlsfinance` envelope version **2** uses the domain
`NEXUS_PUBLIC_ADAPTER_FINANCE/2`. It supports `bundle`, `stake`, `extend`,
`staking_claim`, and `unstake`. Version 1 `NEXUS_INTERNAL_FINANCE/1` remains a
distinct format for the existing internal-finance adapter.

The allowlist is executable in `shared/adapter-finance.ts`. Every nested object
is strict. Participant links are NXT wallet addresses only. No account IDs,
stake/position IDs, names, wave addresses, approval/request IDs, package/file
metadata, evidence notes, or raw private source records are exported. Request
IDs and approved intent are bound by a digest, not disclosed. Amounts are exact
integer strings; NXT and WNUSD have eight decimal places, SATS has zero.

Effects distinguish `available`, `bundle_collateral`, `principal_escrow`,
`reward_escrow`, and `treasury`. Escrow and treasury effects are internal ledger
classifications attached to the owner's address, **not invented wallets** or
claims that a treasury wallet received an external transfer.

## Arithmetic and trust limits

Bundle checks recompute half-up NXT-to-sats valuation at 1 NXT = 1,000 internal
sats, then half-up 150% collateral-ratio WNUSD issuance using the exact price
quote. SATS/Rune custody remains zero; valuation is not custody.

Staking checks recompute principal movement, period-specific funded rewards,
maturity, claim/extension eligibility, remaining-time half-up penalty, maximum
penalty consent, and every reserve/release/treasury effect. Rewards are reserved
from the separately approved founder's available NXT, never minted or burned.
Historical linked WNUSD is not repaired or redeemed through these adapters.

Explorer and the offline verifier share the arithmetic implementation. A fresh
hash on incorrect arithmetic or extra private fields is rejected. An offline
success establishes only supplied-record integrity and arithmetic. Source and
parent commitments are opaque. They do **not** independently establish custody,
funding history, owner/issuer authentication, complete history, checkpoints,
consensus, external Bitcoin settlement, or USD redemption. Authentication is
explicitly service-asserted, not an independent wallet signature.

## Recovery and holds

New effects recheck existing account restrictions, wallet locks, review expiry,
funding, and maturity inside the debit transaction. Read-only recovery precedes
spending checks, including for held owners. Recovery never appends a replacement
public receipt or repeats a debit. Missing or inconsistent mandatory evidence
requires reconciliation, not a new financial intent.

The browser retains the original retry identity through uncertain responses.
For newly disclosed requests it verifies the public evidence, original request
digest, private source commitment, and operation before clearing recovery data.
Old saved requests remain recovery-only and are never silently upgraded.
External-provider reservation routes remain closed by the existing policy.

Staking refusals are persisted after rolling back tentative effects to a
savepoint, under the same owner/request serialization. Only an exact,
digest-bound `not_posted` tombstone permits the browser to retire an unposted
request and accept a replacement approval. The tombstone prevents delayed
execution even if eligibility later changes. Raw HTTP errors, invalid proofs
and failed refusal persistence remain uncertain and retain recovery data.
