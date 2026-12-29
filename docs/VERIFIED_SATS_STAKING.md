# Reviewed sats staking

This is a prospective internal-accounting path. It does not establish external
reserves or resolve disputed historical balances. No approvals are installed at
startup; an account with no reviewed approval has no enabled staking action.
No providers, live funds or publishing are needed to test it.

## Approval boundary

The existing audit ledger holds an operator-recorded founder approval, as with
the existing approved-correction process. There is deliberately no unrestricted
HTTP approval writer and no approval generated from a wallet balance alone.
Before recording an approval, the founder must separately review attributable
principal backing and the reward-funding provenance and consent to the exact
owner, operation, principal, period and snapshot. Do not infer this review from
an active stake, price valuation or a historic mint. If evidence cannot be
reviewed, **do not record an approval**.

An approval is an audit row with action `sats_staking_approved`, resource
`sats_staking`, resource ID equal to the staking owner ID, status `success`, and
user ID of the approving `Nexus` account with role `admin`. Its `details` must
pass `stakingApprovalSchema` in `server/verified-sats-staking.ts`:

- version 2, owner ID, exact operation intent, expiry;
- snapshot hash from `monetaryDigest(await stakingSnapshot(tx, owner, stakeId))`
  in a consistent read-only snapshot;
- reward-funding owner equal to the approving founder, distinct from the
  staking owner (no third-party debit authority);
- explicit backing/funding review attestations and private evidence references,
  plus no-historical-repair and no-linked-issuance acknowledgements.

This is a trusted application/operator record, not a cryptographic founder BTC
signature or independent reserve attestation. Database operators remain trusted.
Do not add a public approval writer or substitute a development password for
protected founder BTC proof in a future approval-management interface.

Each approval authorises one exact operation against one snapshot and expires
if unused. It cannot authorise a second operation under a fresh retry ID.
Changes since review, unavailable funding, wallet restrictions, missing backing
lineage, or linked historical WNUSD make it unavailable. No approval releases an
account hold. There is no automated balance correction or historical backfill.

## Effects and terms

The six existing term rates are retained, but are now **funded NXT rewards**,
not newly minted yield: sats × rate-percent × 1,000 gives NXT base units.
All arithmetic is integer arithmetic. Fees are exactly zero sats and zero NXT.

- **Stake:** debit principal sats into the new position; debit the entire
  promised NXT reward from the approving founder into the position's reserve.
  Issue no WNUSD or other linked asset.
- **Claim:** at maturity, release only the remaining funded NXT reward; keep
  principal locked and set the remaining reward reserve to zero.
- **Extend:** at maturity, release any remaining reward and debit funding for
  the new period into the reserve. Reset maturity from the posting time.
- **Unstake:** release principal once; divide the remaining reserved reward
  between owner and treasury. Penalty = reward × remaining milliseconds /
  original period milliseconds, capped at the full reserve, rounded half-up to
  one NXT base unit. Matured penalty is zero. Treasury NXT is never burned.

The owner sees exact sats/reward amounts. Early-exit confirmation binds a
maximum penalty in integer units; the final time-based penalty may decrease,
never exceed that consent. No extra reward accrues beyond the funded reserve.

## Receipt and recovery boundary

The POST body at `/api/verified-sats-staking` contains an approval ID, UUID
request ID and exact intent; unstake also requires `maximumPenaltyUnits`.
All reads and writes bind `X-Monetary-Owner` to the signed-in account.

The transaction serialises staking requests, locks owner/funding accounts and
wallets, then takes the existing monetary-chain append lock. This preserves the
V1 account-before-chain lock order. Principal, funding debits, owner rewards,
treasury penalties, position state, operation authorisation, source journals
and blinded NexusOS inclusion commit together. A receipt readback failure
rolls everything back. No response reports success before COMMIT.

Retry the **same full body** after a lost response, lost COMMIT acknowledgement
or HTTP 5xx. The saved owner-specific request is written before posting. GET
offers include committed recovery bodies for recovery from a new browser.
Recovery returns the original result only after re-verifying evidence, not by
re-running payouts. It remains available after approval expiry or changed
wallet balances; it does not perform another financial operation.

V2 staking source adapters are separate from the original V1 bundle canonical
receipt. V1 bytes, canonicalisation and blinded block envelope remain unchanged.
Verification reconstructs source entries, approval, deterministic transitions,
parent source/inclusion and penalty treasury entries. Historical wallet totals
are not compared to today's balances. An altered or missing journal, approval
or inclusion produces reconciliation-required, not automatic repair.
Verification is bounded to 100 ancestors and the existing 10,000-block segment;
reaching a bound requires a reviewed verifier upgrade, never a silent pass.

NexusOS is an application-managed integrity record. Internal posting and
verified inclusion are **not** Bitcoin confirmation, external settlement,
independent consensus or proof of reserves. The code cannot perform an
independent review of the private evidence references.

The existing treasury summaries can expose aggregate amounts and recent penalty
entries to their existing audience. New staking penalty rows use a generic
depositor label, never the owner's account ID, username or stake ID in those
display fields. Exact owner authorisation and receipt links remain in the
owner-scoped evidence path. This is not a claim of operator-inaccessible secrecy.
