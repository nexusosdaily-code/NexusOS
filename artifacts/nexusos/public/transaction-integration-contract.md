# Unified transparent transaction integration contract

Version **NEXUS_TRANSACTION_INTEGRATION/1**, 2026-11-27.
Status: proposed convergence interface with a bounded executable **read-only**
comparison harness, not an enabled financial execution profile. The eventual
destination is whole-project WLS source, including dependencies; host adapters
are migration stages, not that destination.

The [coverage register](transaction-coverage-register.md) and its machine-readable
source pins are authoritative for this assessment, not older absence statements.
No current family meets all gates. Family assessments and candidate-level
unresolved traces are different levels of evidence.

## Mandatory versus independently checkable

The additive [practical comparison and resolution interface](transaction-reconciliation.md)
preserves this contract and its profiles. Mandatory gates apply to **every**
financial family, including indirect read/storage/API fees, all VM/contract child
effects, administrative callers, provider events and background/startup writers.
The coverage register now assigns an explicit migration/release gate to each
family and requires practical discrepancy diagnosis and evidence-based resolution.
No exception is implied by the location of a caller outside a wallet screen.

Every prospective economic origin must eventually follow:
**canonical intent → current authority and complete source → exact effect plan →
mandatory verification → one execution → atomic financial/public evidence →
Explorer → bounded Verifier check**. Optional receipt downloads supplement this
workflow; they never replace execution-time checks. Existing new internal-finance,
bundle and staking adapters implement host checks and required address-public
receipts, not mandatory WLS-authored financial execution.

Before effects, require a supported contract/policy/profile, exact owner/request
binding, active accounts and current holds, locked state and sufficient resources,
current unconsumed approval, correct fees and rounding, complete bounded lineage,
supported subeffects, and the ability to append required receipts in the same
transaction. Approval of a parent contract never authorises an unlisted child
transfer. Recursively flatten and bind ordered child effects before dispatch.
Unknown effects, stale review, incomplete history and missing budgets reject.

After execution, reconstruct effects from actual immutable journals, validate
authority linkage and source/after commitments, append private evidence and the
strict public financial projection and read them back before commit. Failure
rolls back **all internal effects and receipts together**. Public record absence
is not a successful financial operation. A mere posting scope is not verification.
The harness does not test transaction atomicity itself; existing isolated
PostgreSQL adapter suites cover that behavior.

Supplied-record arithmetic and hash checking are locally repeatable today.
Authenticated customer/provider reads are service assertions. Shared Explorer/
Verifier checker code is not an independently implemented checker; a coherent
hash chain is not authoritative history. Independent wallet/issuer authentication,
source provenance, authenticated distribution and externally witnessed history
are distinct future gates. No reserves, consensus, finality or trustlessness
claim follows from this interface.

## Canonical envelope and commitments

The executable proposal is `shared/transaction-integration.ts`. Its JSON boundary
is strict and bounded; unsupported keys/versions fail. Its old-profile inputs are
the unchanged public `NEXUS_INTERNAL_FINANCE/1` and
`NEXUS_PUBLIC_ADAPTER_FINANCE/2` envelopes. Domain-separated SHA-256 commitments
must use their original canonical bytes. New contract fields use the existing
portable canonical JSON encoding (sorted object keys, retained array order,
no binary64 monetary values), wrapped as `{domain: "NEXUS_TRANSACTION_INTEGRATION/1", value: ...}`
before hashing. Existing receipt hashes retain their original domains and bytes.

Required fields:

| Field | Binding / privacy |
| --- | --- |
| contract, financialProfile, policyVersion, sourceProfile | Exact supported version identifiers; no implicit latest |
| requestDigest | Existing saved request identity/fields digest, compared to caller's separately pinned expected digest; raw owner/request/approval IDs stay private |
| intent / intentDigest | Operation, addresses, asset, positive units, fee and terms digest; canonical digest binds every term |
| effects / planDigest | Full exact signed units, address, asset and ledger account; normalized ordering is bytewise, not locale-dependent; no duplicate/invented effects |
| authority | Kind, intent/plan/source commitments and expiry; current prototype labels service assertion explicitly, not an independent signature |
| sourceStateCommitment | Opaque commitment to private snapshot/lineage; comparison input must separately pin it |
| resultingStateCommitment | Opaque commitment to reconstructed outcome; supplied comparison context is not independent evidence of its truth |
| lifecycle / evidence | Distinguishes prepared, internal-posted and external-uncertain; original strict profile evidence retained without reinterpretation |

The harness compares supplied expected state commitments; it does **not**
reconstruct a database, authenticate the comparison context, or establish that
the service asserted the right source state. Future signed authority must bind
the domain, network, request digest, canonical intent/plan, versions, source,
expiry, nonce, limits and public-disclosure policy. Its signature scheme, keys,
revocation and distribution need separate approval; none are invented here.

Public fields are allowlisted by existing receipt schemas: wallet addresses as
the only participant links, assets, exact amounts/fees/effects, safe financial
terms, random public receipt IDs, blinded source/parent commitments and public
block openings. Ledger accounts are classifications, not invented wallets.
Do not publish names, user IDs, wave addresses, files/builds/notes, provider
accounts/references, invoices, payment hashes/preimages, secret source openings
or historical identity joins. Addresses are correlatable, not anonymous.
Mandatory financial disclosure does not authorise private non-financial build
inclusion or retrospective publication.

## Exact financial units and WLS compatibility

SATS/internal and BTC/mainnet sats are **different assets/provenance domains**,
both scale 0; NXT and WNUSD scale 8. No implicit conversion, negative zero,
exponent, leading-zero ambiguity, NaN/Infinity, fractional atomic unit or
floating-point money. JSON amounts are canonical integer strings, arithmetic is
exact bigint. Each persisted signed delta and resulting balance must fit its
declared storage bound (proposal symmetric ±9,223,372,036,854,775,807);
nonnegative balances/escrows and policy caps also apply. Reject intermediate
overflow in a future fixed-width VM, divide-by-zero, non-exact division without
an explicit operation rule, and unsupported or duplicated effects.

| Current / proposed profile | Numeric behavior | Financial consequence |
| --- | --- | --- |
| WLS-PY/1 | Exact-safe integer semantics, absolute integer ≤ 2^53−1; unsafe results rejected | Cannot hold scale-8 NXT ceiling 2,100,000,000,000,000,000 or all allowed DB deltas; do not lower through Number |
| WLS-CORE/1 and WLS-CORE-LAUNCH/2 | Finite binary64 arithmetic, safe-integer guards on integer results; fractional operations remain binary64 | Finite fractions are not exact decimal money; mathematical conservation is insufficient if rounding differs |
| WLS-FIN-EXACT/1-proposal | Retained transaction-envelope proposal; unchanged historical bytes | Not an enabled financial VM profile |
| WLS-FIN-EXACT/1 | [Capability-free numeric reference semantics](wls-fin-exact.md), canonical integer strings, checked exact intermediates, explicit rounding/storage/policy bounds and 12-instruction meter | Pure instruction library and shadow comparison only; not registered in historical VMs; independent review, compiler/runtime integration and approval still required before financial execution |

Existing profiles, canonicalizers and historical readers stay unchanged.
Proposal support in the comparison harness is not VM implementation.
Unknown financial profiles/effects fail closed; portable build replay continues
to deny financial effects. Never rescale or resign historical records.

Preserve the operation's recorded rounding, rather than normalizing all profiles:
founding conversion is exactly 1 NXT = 1,000 internal sats with divisibility
required for whole sats; original-ratio mint uses floor(C × I₀ / C₀);
redemption uses cumulative floor differences to prevent repeated rounding gain;
bundles use nonnegative half-up valuation and 150% issuance against a retained
price; staking uses integer funded rates and remaining-time half-up penalty
bounded by explicit maximum consent. Zero or subminimum issuance rejects.
Fees must be explicit effects to their authorised destination (NXT never burned),
including indirect read/storage/API charges; today’s representative profiles
charge zero service fee. Provider fee reserves and actual fees are separate
BTC amounts, not internal-rate conversions.

## Lifecycle, idempotency and irreversible outcomes

Normative future lifecycle:
`draft → prepared → authorised → reserved → attempted → internal-posted |
external-uncertain → settled → included`; a pre-effect terminal refusal is
`not-posted`. Unsupported transitions reject. Internal-only operations omit
provider states. Inclusion is part of internal commit, not an optional later step.
Existing private external-obligation inclusion may recover later because a
settled provider payment cannot be rolled back.

Request identity is owner/domain-scoped and binds payload, quote/approval and
versions. Same exact committed request returns its original evidence before
later spending holds; changed payload conflicts. A consumed approval cannot
create another request. Persisted refusal tombstones serialize with execution;
a raw error or timeout is not `not-posted`. The bounded harness checks a supplied
consumed-digest set and exact receipt digest; it deliberately owns no mutable
replay database. Atomic concurrent consumption remains a production-adapter gate.

External funding needs durable reservations from proven ownership lots, with
all old uncertain/settled obligations and fee exposure separately reconciled.
Persist a one-shot attempt **before** contacting the provider. A mirror never
calls the provider. Disconnect/crash/unknown outcome preserves holds and the
original identity; never automatically resubmit, refund or infer failure.
Reconcile with authenticated exact asset/network/account/direction/amount/
payment identity/preimage and bounded-fee evidence. Proven unused fee returns
only to the original lot, atomically with settlement evidence. A correct
prospective lot is not proof that aggregate custody can meet old obligations.
There is no live incoming-owner adapter here and no permission to install one.

## Side-effect-free Spectral Mirror boundary

`compareTransactionJson` accepts inert JSON and a strict bounded fixture context.
It cannot receive functions, connections or effect dispatchers. It imports only
public record checking, not server execution. The mirror may compare immutable
captured inputs, proposed plans, original receipts and resulting commitments.
It must never rerun the financial handler, replay contract subcalls, post a
second receipt, allocate a hold or submit a payment. Outputs say
`shadow-comparison-matched` or `recover-existing-evidence-only`, never “WLS
executed” or “independently authenticated.” Mismatch stops the migration claim,
not the retained old reader.

The fixture harness covers internal transfer, bundle valuation and new funded
stake; adversarial altered amounts/effects, unknown versions/effects, stale
approval, missing receipt, duplicate requests, held owner, incomplete history,
state mismatch and uncertain external outcomes. These are synthetic fixtures
of existing public adapters, not live transactions or universal operation parity.

## Contract signatures (non-financial kind `wls_contract`)

Spectral Contracts signing follows the same evidence workflow as the other
kinds: a signed `.wlsproof` plus a block link, checked offline in the WLS
Verifier and compared with the Explorer record online.

- **Who signs.** `POST /api/wls/contract-signatures/sign` (same-origin, signed in,
  `X-Monetary-Owner` boundary, explicit `consent:true`, idempotent per
  `requestId`) signs for the authenticated account only. The ML-DSA-65 key is
  derived and held by the operator (operator-custodial), never by the user.
  Without a configured `WNSP_LATTICE_SECRET` the endpoint returns 503
  `LATTICE_SECRET_REQUIRED` before any write; there is no fallback to the old
  browser-only `WNSP-SIG-v1` string.
- **Signed message.** Canonical `[NEXUS-WLS-CONTRACT-SIGNATURE-V1, receiptId,
  signerKeyId, contentHash, signedAt]`; `signerKeyId = SHA-256(publicKey hex)`.
  The receipt ID inside the message blocks replay under another receipt or time.
- **Privacy.** Contract text is hashed and discarded. The public Explorer record
  (`/api/explorer/contract-signatures`, `/api/explorer/receipt/wls_contract/:id`)
  holds the receipt ID, content SHA-256, time, scheme and a blinded commitment to
  the private signed record — no text, account, username, wave address or key.
  The content hash is public, so anyone holding the same text can match it.
- **Chain.** A zero-value `NEXUS_WLS_CONTRACT_V1:` block on the shared numbering
  (its own hash chain, appended only through the single-use non-financial scope
  under the shared chain lock) commits to the public record.
- **Owner exports.** `/:receiptId/portable-proof` (issuer-signed proof kind
  `contract` carrying the public and private signed records) and
  `/:receiptId/block-link` (`wls-contract-block-link/1`, carrying the opening for
  the blinded commitment). Other accounts get the same 404 as a missing receipt.
- **Verifier.** `verifyAnyPortableProof` routes `contract` proofs to the contract
  checker and every other format to the unchanged Stage 1 verifier. The block
  link check recomputes the block hash and opens the commitment to the exact
  signer key and signature.
- **Claim boundary.** Integrity of the exact text plus identity of the
  operator-held account key at the recorded time. Not legal enforceability,
  counter-signature, user-held key custody or independent consensus. No fee.
  Old `WNSP-SIG-v1` strings remain checkable as a labelled legacy format that
  anyone can reproduce from a username and text, so they prove no identity.

## Staged convergence matrix

Budgets below are **proposed release ceilings**, not measured device support.
Measure against a recorded pinned revision, isolated Node reference and native
Chromium, then separately approved affordable Android hardware. No hardware
test or browser claim is inferred from Node.

Observed workspace baseline on 2026-11-27, Node v22.23.4: 100 warmed synthetic
comparisons across the three fixtures, p95 **1.634 ms**, observed end-minus-start
heap delta **756,080 bytes**, largest input **3,210 bytes**. This is not peak-memory
measurement, a maximum-input stress test, independently reproduced evidence or
device/browser acceptance. Reproduce with `npm run benchmark:transaction-foundation`;
results vary with host load. The proposed peak/device ceilings remain release gates.

| Bounded module / stage | Dependencies and mandatory acceptance | Performance/evidence ceiling | Residual authority |
| --- | --- | --- | --- |
| Register + inert comparison (this foundation) | Source-pinned entry/writer census, unknown-is-unreviewed, existing strict profiles and adversarial vectors; no effects | 256 KiB input, 12 effects, 1000 replay keys; comparison target p95 ≤100 ms warmed Node over 100 fixtures; incremental heap ≤32 MiB; tests record measured Node baseline | Service provides authority, state and history; shared checker/distributor |
| Exact-unit financial kernel, no writes | New financial profile specification and independently authored vectors at signed-unit bounds; full floor/half-up/divisibility parity; existing profile regression suite; no financial capabilities | p95 ≤50 ms / 12 effects, ≤16 MiB incremental heap, ≤256 KiB proof | Compiler/runtime/toolchain and source distributor |
| Pure transfer and fee planner in WLS | Accepted kernel; owner-approved migration; capture existing host input/plan; shadow-only parity including hidden fees, holds and rejection; ≥10,000 deterministic/adversarial vectors, zero unexplained differences | p95 ≤100 ms, ≤32 MiB, ≤256 KiB evidence, ≤12 effects | Host authentication/locks/persistence; no independent authority yet |
| Ratio conversion, redemption and bundle valuation | Transfer planner gate; retained quote/price/rounding and lineage; source/result commitments; atomic missing-public-receipt rollback tests per adapter | p95 ≤150 ms, ≤32 MiB; ≤100 lineage steps / 256 KiB; excess history explicitly stops | Price source, historical review, storage operator |
| Funded staking transition kernel | Accepted exact profile; maturity/expiry/time assumptions, rewards/escrow/penalty/maturity vectors; founder-approved bounded migration; no linked historical repair | p95 ≤200 ms, ≤32 MiB; ≤100 ancestors / 256 KiB | Founder funding/review, trusted time and host writer |
| Atomic WLS-plan host bridge | All affected candidate callers traced; mandatory verification before every effect; actual journals/public receipt readback before commit; concurrency/refusal/lost-confirmation rollback tests; optional bypass impossible; exact release review | DB lock wait ≤5 s, statement ≤10 s; p95 local internal post ≤500 ms excluding waiting; exceed budget fails closed, not skipped verification | Database and service locks, account authority; WLS host effects |
| Independently implemented/distributed checker | Separate implementation/maintainers/builders, reproducible authenticated bytes, wallet/issuer authentication with approved trust/revocation/recovery; all parity/adversarial vectors pass | Offline check p95 ≤1 s and ≤64 MiB on explicitly tested device; evidence ≤1 MiB | Browser/OS/hardware, keys and approved distribution |
| Public history/checkpoints | Domain/genesis identity, bounded complete ranges, authenticated independent checkpoints, reject gaps/truncation/forks; separately reviewed quorum/finality threat model | ≤100 records or 1 MiB/page; p95 local page check ≤1 s; explicit continuation, never claim partial history complete | Approved witnesses/history authority and availability; no consensus enacted |
| External settlement adapter (not authorised here) | Live incoming ownership and aggregate custody/old-obligation review, exact provider evidence, durable lots/one-shot attempts, privacy and all separate financial/protected approvals | Provider deadline ≤10 s then uncertain; no retry; receipt ≤256 KiB; no transaction lock across network | Provider custody, external Bitcoin network and authorised reconciler |
| Wider project modules/dependencies | Repeat source inventory → WLS module parity → effect bridge → independent evidence for metered services, P2P, governance and remaining dependencies; separate protected approvals | Module-specific measured budgets before opt-in release | Every remaining host/native component named, never hidden by orchestration |

For every migration, keep immutable old receipts/readers, rollback routing to the
previous reviewed implementation without changing balances or trust floors,
and stop the new path on parity/privacy/performance/evidence failures. No
performance optimisation may skip verification, weaken holds or return
synthetic success. Safe pause is not completed migration. Publication, deployment,
fund movements, trust-root changes and protected authority enactment are separate
decisions and remain outside this task.
