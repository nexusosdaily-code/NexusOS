# Unified transaction coverage register

Revision 1.0 — 2026-11-29. **Partial host-adapter coverage; mandatory WLS execution and independent authentication are not delivered.**

New internal-finance, NXT-only bundle and reviewed funded-staking actions require atomic address-public receipts. Prospective Bitcoin entitlement segregation exists without a live incoming-owner adapter; new external reservations remain closed. Other discovered paths are paused or explicitly unreviewed, not verified.

Contract: `NEXUS_TRANSACTION_INTEGRATION/1`. Source base: `cfffd3c3f8d4c2cbb7a7ec8e6c361a0e5041f916`. SHA-256 file pins plus every candidate and unresolved trace are in [the machine-readable register](transaction-coverage-census.json).

Source pins include workspace changes atop that base; neither is a deployed-revision claim.

## Status vocabulary

- active-covered: satisfies every applicable integration gate (no current family claims this).
- active-partially-covered: named host adapter enforces some checks, but mandatory WLS and independent checking remain gaps.
- paused-unintegrated: restricted, not a delivered transparent workflow.
- recovery-only: retained obligations only, no new financial authority.
- synthetic-only: isolated fixtures/scaffolding, no live evidence adapter.
- unreviewed: unresolved candidate; unknown never becomes verified.

## Mandatory gates for every financial family

- **scope:** Every economic-effect family and caller: direct transfers, indirect read/storage/API fees, VM/contract child effects, administrative callers, provider events, startup and background jobs. No exceptions for non-wallet origins.
- **verification:** Before any new effects: reviewed exact WLS financial profile, mandatory execution-time verification of original intent, versions, authority, state, fees and complete flattened effects. Current host checks are partial, never universal WLS coverage.
- **recording:** Internal effects and required address-public receipts/readback commit atomically or all roll back. Wallet addresses are the only participant links. Downloads and manual comparison are not substitutes.
- **external:** Irreversible settlement requires durable reservation and persisted one-shot attempt before provider contact; unknown confirmation preserves holds and original identity; evidence-based recovery only.
- **resolution:** Exact public evidence and request commitments replay through Explorer, Verifier and inert Mirror. Missing, unsupported, mismatching and conflicting evidence cannot pass. Preserve originals and append reasons/support/correction references; no self-consistent report confers correction authority.
- **release:** Trace each remaining candidate writer and all indirect callers to a family migration below, or keep explicitly unreviewed and ineligible for any coverage claim. Require numeric-profile parity, atomicity, replay/refusal, privacy, no-side-effect comparison and measured resource evidence plus existing approvals before opt-in release.

## Discovery and residual limits

- Static discovery is a bounded change detector, not a proof of runtime reachability, complete call graphs or database enforcement. Unknown rows are unreviewed, never verified.
- All literal server route registrations and client API literals are retained, including apparently nonfinancial ones. All discovered SQL mutation literals, ORM writers, monetary helper calls, provider mutation candidates and background registrations are retained. False positives require review, not automatic financial classification.
- Computed SQL, aliases, custom wrappers, stored procedures, triggers outside scanned source, runtime plugin code, external services, omitted languages and manual database access can escape discovery. Hashes pin scanned files, not production bytes or a complete ecosystem.
- Family reviews describe named source paths only; they never certify every candidate assigned to that family. Each census row retains its own unresolved trace fields until reviewed.
- SQL posting scopes and HTTP pauses restrict execution; they are not WLS execution, independent authentication, reserves, finality or delivered transparent workflows.
- No live funds, provider writes, migrations, backfills, authority changes, Bluetooth restart, publication or GitHub push is authorised.

Scanned 1029 production/source-tool files; retained 4968 candidate occurrences (not distinct financial workflows). 185 route occurrences link to bounded family assessments and lexical calls/literal mutation targets; all other candidates remain individually unreviewed. Family status concerns the economic workflow: it does not imply metadata-only GET routes are paused, establish runtime reachability, or certify indirect callers. Candidate traces inherit unresolved fields from traceDefaults or the explicitly referenced family; source/line plus lexicalCalls and literalMutationTargets locate direct writers without claiming a complete transitive call graph. No row is active-covered.

## Internal address transfers, founding conversion and reviewed WNUSD

**Status:** active-partially-covered.

**entry:** registerInternalFinance: state/public/quote/post/review; InternalFinance browser controls; chargeServiceFee for API-key, file-upload and secure-document fees (GET /api/service-fees/quote)

**authority:** Authenticated owner and owner header; explicit prospective disclosure; current locked snapshot; founder review for historical claims and exact reward source; holds rechecked

**effects:** NXT/SATS transfers and conversion; reviewed principal return/reward; original-ratio WNUSD mint/redeem; exact sats service fees (payer -> public reserve, never burned); no other service fee; no Bitcoin entitlement

**writer:** createInternalFinance.post -> verifiedPosting -> serialized transaction; wallets, lightning_wallets, sats_stakes, wnusd_positions, wnusd_transactions, transaction journals and audit_logs; chargeServiceFee runs the paid action on the same transaction connection

**receipt:** NEXUS_INTERNAL_FINANCE/1 plus monetary_internal_receipt_v3; source and public inclusion readback in same transaction

**public:** Strict financeRecordSchema address/effect/terms projection; no user identity; prospective only

**verifier:** verifyFinanceEvidence checks supplied arithmetic/commitments; server outcome checks authoritative rows; both remain service-dependent

**restrictions:** WLS-authored financial execution absent; independent wallet/issuer signature and authenticated history absent; bounded histories reject overflow

**recovery:** Same request/quote recovers immutable evidence; durable not_posted tombstone prevents delayed execution; missing evidence remains unresolved

**Mandatory migration and release gate:** Migrate pure transfer/fee planner, then ratio mint/redeem and reviewed claim kernels after exact-unit profile acceptance; retain request tombstones, holds and atomic receipt rollback evidence. All mandatory gates above apply.

**Source fingerprints:** `server/internal-finance.ts` (32f046e700f4f7f094baf6620ba6965ec8538abf694e593fe415a77a8f438bb3) · `shared/internal-finance.ts` (5f59a571e79a95b0c87f7d22d468dcd262a4e7945d0c44a048959bc328b6ffd9) · `server/internal-monetary-restoration.ts` (e73a18b0188b3d904c39cd3318e62a4b25da38154e25d94c131170969aa9c321) · `docs/internal-monetary-restoration.md` (1deaf3e1844474c9f395a3bfbfaa8e4c6ceb17037c6ce4b208448c593532eec5)

## NXT-only bundles and individually approved funded staking

**Status:** active-partially-covered.

**entry:** POST /api/spectral-bundles/create; POST /api/verified-sats-staking; bundle/staking browser controls

**authority:** Authenticated owner, explicit address-public disclosure, account holds and wallet locks; exact current founder approval and separate reward funding for staking

**effects:** Bundle NXT debit/collateral classification and WNUSD valuation issuance, zero SATS/Rune custody; stake principal escrow, funded NXT reward escrow/release and treasury penalty, never burn; fee zero

**writer:** createSpectralBundleHandler / createVerifiedStakingHandler -> verifiedPosting -> database transaction -> balances, positions, journals, audit and monetary blocks

**receipt:** Private monetary_receipt_v1 or monetary_staking_receipt_v2 plus required monetary_public_adapter_v2, atomic inclusion/readback

**public:** NEXUS_PUBLIC_ADAPTER_FINANCE/2 strict effects with available/collateral/principal/reward/treasury accounts; opaque source/parent commitments

**verifier:** verifyAdapterEvidence shared by Explorer and Verifier; server reconstructs source; opaque source cannot independently prove funding or authority

**restrictions:** Not WLS-authored; no independent signature/history; no unsupported collateral, linked historical WNUSD release or new provider reservation

**recovery:** Exact saved identity before later hold checks; never republish old private receipts; staking persists refusal after savepoint rollback; bundle errors remain uncertain

**Mandatory migration and release gate:** Migrate bundle half-up valuation and funded staking time/escrow/penalty kernels after exact-unit acceptance; require separate adapter parity and atomic public-receipt tests. All mandatory gates above apply.

**Source fingerprints:** `server/spectral-bundle-create-handler.ts` (c10e1b0733dcdf99d10d208da99e69a33d169ead203d9cd8367ab3f2e911ee26) · `server/verified-sats-staking.ts` (380a63c6ee37ce89771911bcf469ab461fa24a8a7fb46d323b910b2d846189f6) · `server/adapter-public-finance.ts` (533d8344df47cee15ed09bf4f54a54fa48352472e11ff7bfeca623350b34bae9) · `shared/adapter-finance.ts` (386e36923e7560ed6d9fe3ff67798299491cd6fbb4c8d1bdaa5d9b9b512c6ce6) · `docs/public-adapter-finance.md` (c782fd02db1e517ef9521fc952e6542d6117744fee8e1d4f1615ab23c5ae68c6)

## Segregated prospective Bitcoin funding and allocation

**Status:** synthetic-only.

**entry:** bitcoinFundingService.admit has no live route/reader/timer; public GET /api/external-funding/receipts exists

**authority:** Required issuance-time owner binding and exact authenticated incoming BTC/mainnet evidence; no production incoming reader

**effects:** Distinct external_funding_sources remaining sats and external_payment_holds allocations, not mixed internal sats

**writer:** admit / reserveBitcoinFunding / settleBitcoinFunding -> verifiedPosting transaction and required public receipt

**receipt:** prospective_bitcoin_entitlement v1 / external_entitlement_receipt_v1

**public:** Strict address-only participant, BTC/mainnet amount, fee, operation and opaque receipt links; private invoice/provider proof excluded

**verifier:** Server source/hold and inclusion checks; synthetic readers are not live evidence; provider-independent signature absent

**restrictions:** No incoming-owner adapter or admission route; new external reservations closed; internal sats cannot authorise Bitcoin funding

**recovery:** Unique incoming event and exact request; reservations/settlement receipt atomic; no historical reclassification or automatic refund

**Mandatory migration and release gate:** No live adapter authorised. Require reviewed incoming ownership evidence, aggregate custody/old obligations, exact BTC profile and durable lot reservation/settlement evidence before a separately approved release. All mandatory gates above apply.

**Source fingerprints:** `server/external-funding.ts` (73a3f48a1af6d094fee5cf0091adc0c0443ffd6654a474ecb82f6ececbde2e11) · `shared/external-funding.ts` (17397524411dcf0d1eed41fd1928f48981d76d926a181d56e31a0faa42aaa4e5) · `docs/external-bitcoin-entitlements.md` (dc94675de1c13fda4f6cf6401c648a659627f6b31082cc78b038aefd97c08a67)

## Existing reserved provider obligations

**Status:** recovery-only.

**entry:** Existing verified-payments submit/reconcile/include actions; exact retained intents only

**authority:** Owned retained intent, existing authorisation/reservation, provider account and exact outcome evidence; no new preparation

**effects:** One-shot external send may be irreversible; proven settlement and bounded unused fee return; no speculative refund

**writer:** verifiedLightningService -> durable intent/attempt -> provider -> evidence reconciliation; funding lots only for prospective profile

**receipt:** Retained verified Lightning private monetary receipt; prospective funding receipt only when original profile requires it

**public:** Legacy private obligations not republished; prospective entitlement projection exists but is not universal provider coverage

**verifier:** Authenticated provider readback/preimage and fee checks; service and custody remain trusted

**restrictions:** Not universal address-public or WLS coverage; no new external settlement provider enabled

**recovery:** Uncertain outcome stays held; durable one-shot attempt never automatically resends; receipt failure cannot roll back Bitcoin

**Mandatory migration and release gate:** Recovery-only. Require exact authenticated provider identity/outcome, original one-shot reservation and immutable receipt inclusion. Never turn missing confirmation into retry/refund permission. All mandatory gates above apply.

**Source fingerprints:** `server/verified-lightning.ts` (38ebd5249ed8371c0e42e5de6fb14e154c7bb6e3d7746135f1a7bc1b111322f4) · `server/verified-lightning-provider.ts` (b7e097e2a97134cb005ccb7492737477aec049008d28cdff0c7a24936ba99924) · `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/monetary-policy.ts` (bad38f535781ea85fc1fe5ef5e7a4c99882f2999bfee28e878f452ed6fb711ab)

## Legacy transfers, conversions and provider deposits

**Status:** paused-unintegrated.

**entry:** Legacy wallet/lightning routes, invoice GET checks/rechecks, sync-balance and process-queue; hidden read-triggered credits

**authority:** Legacy authenticated owner/provider and limit logic; does not satisfy unified contract

**effects:** SATS/NXT debit/credit, queue/invoice settlement, conversion fees and counters

**writer:** routes/storage -> changeLegacySats/changeLegacyNxt/updateWalletBalance/settleLegacyInvoice and legacy Lightning queue

**receipt:** Legacy journals/audits are not required prospective public transaction receipts

**public:** No universal address-public projection; historical private records remain private

**verifier:** Legacy guards and SQL scope are restrictions only

**restrictions:** monetaryRequestBoundary blocks old routes including monetary GETs; pool boundary rejects protected writes outside approved scopes

**recovery:** Existing records preserved; no automated queue retry/refund; use separately reviewed retained obligations only

**Mandatory migration and release gate:** Trace every transfer, conversion, deposit, withdrawal, hidden fee and queue caller; replace only with reviewed exact planners and atomic public receipts after parity. Existing pauses remain. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/storage.ts` (cef761790de260025407fba814fa8ac912505264ec23da476b6434514e7bb5f7) · `server/legacy-sats.ts` (9a558daaf37ef08511726a1e542a111aa047456575094883313c4d01f6c00372) · `server/legacy-invoice-settlement.ts` (b786c4b3b5cc4e875954f3889a9e9daf3e6c446f1709c0631ea22321144f8a55) · `server/legacy-lightning-payments.ts` (86afe89652aea831b6b1e9654a4a0649028025930448406635b944eb85e1d5fa) · `server/legacy-wallet-transaction.ts` (a68461eddb4067fa074075769507f8ff99319a85b598f888ccf253719a693cdc)

## Legacy staking, WNUSD, WSATS and liquidity

**Status:** paused-unintegrated.

**entry:** Legacy staking/wnusd/wsats/lp routes; auto-mint/backfill and liquidity callers

**authority:** Old route authority is not a current transparent approval

**effects:** Principal/reward, wrapped issuance/return, LP deposit/withdraw/swap and NXT mint fees to orbital treasury

**writer:** routes -> legacy balance helpers; lp-pools -> pool/position writers

**receipt:** Legacy journals/position rows; no universal required public receipt

**public:** Only separately named new profiles are public; old history not projected

**verifier:** Unintegrated legacy arithmetic; no WLS or independent checker

**restrictions:** Legacy HTTP and financial background jobs paused; no rate/cap/hold changes

**recovery:** Preserve positions; historical claim/ratio review only via named internal-finance adapter

**Mandatory migration and release gate:** Trace staking, WNUSD/WSATS, liquidity and all recovery writers; migrate each ratio/reward kernel with full retained lineage and existing approvals. No automatic historical repair. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/lp-pools.ts` (faba5a7a21e1693c5c330c5d3c6b95959015ef7b408910a84d3fec08556fe2b6) · `server/financial-background-policy.ts` (779366f6793c8def279043613e8a41b82d8ac34ad4fd907945ca61dca601e3c2)

## P2P purchases, tips, paid delivery and held orders

**Status:** paused-unintegrated.

**entry:** Commerce routes and P2P file purchase/hold/release/refund controls

**authority:** Buyer/seller membership, explicit acceptance/refund and active/held account checks

**effects:** Purchase debit/hold, seller release, buyer refund, tips; financial effects can originate in file delivery

**writer:** purchase/orderAction/tip -> raw PoolClient transaction -> lightning_wallets, p2p_orders/tips/events, lightning_transactions; storage file purchase writers

**receipt:** Order/request journals not unified public transaction receipts

**public:** No approved public order/note/identity projection

**verifier:** Transactional guards only, no unified WLS verification

**restrictions:** Monetary commerce routes paused; SQL guard still applies to raw pool callers; free P2P is not reopened finance

**recovery:** Preserve holds and exact order/request identities; no automatic release/refund

**Mandatory migration and release gate:** Trace purchase, tip, escrow, mute/refund/release and shared-wallet callers; migrate exact buyer-approved plans with atomic hold/receipt tests. Preserve all existing hold authority. All mandatory gates above apply.

**Source fingerprints:** `server/p2p-commerce.ts` (536d86ef65abb1466bac3ece1a2b087bf68728bccc64be655353bba91ad94b7a) · `server/p2p-commerce-routes.ts` (a0cee4f4a17b8192013a0a23015d6140b40caf22816b2cc47ff6b70318f543e7) · `server/p2p-file-routes.ts` (f8a36a483eb5142d05a570e37db5472c9ab7e2563250dfde6c50b7b49bb492e0) · `server/storage.ts` (cef761790de260025407fba814fa8ac912505264ec23da476b6434514e7bb5f7)

## Paid uploads, reads, storage, workspaces and API access

**Status:** active-partially-covered.

**entry:** POST /api/keys, /api/files/upload (>5 MB, signed in), /api/secure-documents via internal-finance chargeServiceFee; paid document reads (POST /api/secure-documents/:docId/read) via internal-finance chargePaidRead, reader -> creator 90% / public reserve 10% (founder-approved); spectral-db writes/deletes/audit, workspace video, agent-bus and dev-message remain paused

**authority:** Legacy session/key/access policy; free metadata access must not be mistaken for an authorised charge

**effects:** Exact sats fee from payer to NXT-PUBLIC-RESERVE atomically with the paid action; existing NXT fee expressed in sats (1 NXT = 1,000 sats, rounded up); no creator/reader transfer

**writer:** createInternalFinance.chargeServiceFee -> verifiedPosting -> serialized transaction; action runs inside walletScope outside posting authority

**receipt:** NEXUS_INTERNAL_FINANCE/1 fee record with terms.serviceFee {service, reference commitment}; monetary_internal_receipt_v3 block

**public:** Never expose private file/build contents or identity to satisfy financial disclosure

**verifier:** verifyFinanceEvidence checks fee arithmetic (payer -n, reserve +n, feeUnits = amountUnits); .wlsproof and block link export as for other finance records

**restrictions:** Exact confirmed quote and stable request ID required; mismatch returns 409 and charges nothing; paid reads closed; other metered routes paused; legacy direct writers guarded by balance-writer-guard test

**recovery:** Same request ID returns the existing receipt without re-running the action; failure of the action rolls back the fee; no historical repair or re-charge

**Mandatory migration and release gate:** Trace upload, read, storage, workspace and API charges including read-triggered effects; migrate exact fee planners and destination effects with atomic evidence, private-file isolation and no silent bypass. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/storage.ts` (cef761790de260025407fba814fa8ac912505264ec23da476b6434514e7bb5f7) · `server/monetary-policy.ts` (bad38f535781ea85fc1fe5ef5e7a4c99882f2999bfee28e878f452ed6fb711ab) · `server/service-fees.ts` (33788dfff5b9626023275f810b383cab795410ec2bca6bf21ba66cee4055cb42)

## Rune, inscription, bridge and pipeline operations

**Status:** paused-unintegrated.

**entry:** rune/rune-swap, btc/btc-bridge, fractal/nxt-fb, ordinal transmit and pipeline routes

**authority:** Legacy owner/admin/provider and UTXO rules; separate financial approval required

**effects:** NXT/SATS debits, mint/bridge credits, fees and irreversible Bitcoin transactions

**writer:** routes -> Rune/bridge/withdrawal modules -> protected mint/swap/deposit/queue rows and external providers

**receipt:** Legacy journals/on-chain references; no unified contract coverage

**public:** No new historical projection or invented custody evidence

**verifier:** Protocol/UTXO safeguards are not independent transaction authentication

**restrictions:** HTTP families and automation paused; no live mint/send test

**recovery:** Retain queue/UTXO evidence; reconcile uncertain outcomes before any separately approved action

**Mandatory migration and release gate:** Trace mint, swap, inscription, bridge and queue writers; require exact asset/network/UTXO plans, irreversible one-shot reservation and independent settlement evidence. No live funding or restart authorised. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/btc-withdrawal-processor.ts` (42dc99441bb7992c603eb40dc90849a89abcbaf233fcdd541a77765365533034) · `server/financial-background-policy.ts` (779366f6793c8def279043613e8a41b82d8ac34ad4fd907945ca61dca601e3c2)

## Governance fees, community minting, donations and airdrops

**Status:** paused-unintegrated.

**entry:** governance/proposals, community/mint, campaign/donate, crowdfund/zap-goal and airdrop

**authority:** Existing owner/governance/founder rules; protected changes still require separate independent approvals

**effects:** Proposal/community fees, mint allocations, donations and reward transfers

**writer:** routes/storage -> wallets, transactions, community_mints and airdrop tables

**receipt:** Legacy events not mandatory unified public receipts

**public:** No disclosure of voter/member identities or historical donations authorised

**verifier:** No integrated WLS transaction execution

**restrictions:** Monetary routes paused; no enactment of governance or new issuance

**recovery:** Preserve approvals, allocations and claims; no replay or automatic campaign restart

**Mandatory migration and release gate:** Trace proposal fees, community mint, campaigns, airdrops and donations; migrate exact issuance/fee/destination kernels with caps, governance approvals and atomic receipts. No authority changes. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/storage.ts` (cef761790de260025407fba814fa8ac912505264ec23da476b6434514e7bb5f7) · `server/monetary-policy.ts` (bad38f535781ea85fc1fe5ef5e7a4c99882f2999bfee28e878f452ed6fb711ab)

## Contract funding, execution and VM-dispatched subcalls

**Status:** paused-unintegrated.

**entry:** contracts, app/:id/run and dev contract controls; nested VM financial effects

**authority:** Owner guards, contractAmount exact decimal parser and transaction locks are necessary, not unified verification

**effects:** Contract wallet funding/withdrawal, child transfers, state and execution journals; recursively account for every subcall fee/effect

**writer:** routes contractTransaction / VM dispatch -> contract_wallets, contract_executions, spectral_contracts, contract_state, wallets and chain

**receipt:** Legacy execution/logging is not a WLS-authored verified transaction receipt

**public:** Public source is not permission to expose private runtime outputs or state

**verifier:** Portable effect-free replay denies financial effects; it must never invoke live dispatch

**restrictions:** Execution routes paused; unsupported-effect denial preserved

**recovery:** No replay of financial VM calls; preserve original execution evidence

**Mandatory migration and release gate:** Flatten every VM/contract child effect and indirect charge into a versioned exact plan before dispatch; deny unknown children; require owner authority and atomic journal/receipt parity. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/contract-security.ts` (8d2a0c3a3be9deb00627882b8bf75fe39709bd8eda9c36d2315a5bf27b9a2b90) · `server/wnsp_vm.ts` (5b0b4caa75c9919a0a9a34543370c5e8e17d55892ad02e1744b57adf618a667f) · `shared/vm-security.ts` (46fdfbcc62f081409d667caff180c97b83d7d6dcc028c835d576e2c84d062b30)

## Treasury, grants, genesis, admin, startup and scheduled writers

**Status:** paused-unintegrated.

**entry:** Admin correction/reconcile/orders/watched-wallet routes; developer mint/pay/transfer; startup, sentinel, reward and timer callers; founding-owner-gift raw writer

**authority:** Retained founder/admin/job authority is not permission to issue, repair or release held funds

**effects:** Balance correction, genesis/seat allocations, treasury fees/grants/rewards, provider sync and Bitcoin queue settlement

**writer:** routes, storage, genesis_user, founding-owner-service, kernel_agents, sentinel and withdrawal jobs -> helpers/raw SQL/ORM. executeOwnerGift directly debits/credits wallets, records owner_reassignment and deactivates the old seat; it has no verifiedPosting scope

**receipt:** Legacy audits are not universal mandatory financial receipts

**public:** Prospective address-only policy does not authorise historical identity export

**verifier:** automaticFinancialJobsAllowed always false; protected pool scopes restrict writes but do not prove WLS execution

**restrictions:** No financial automation or historical repair authorised; per-candidate raw callers not proven blocked merely by family membership. POST /api/admin/founding-owner-gift is not URL-paused, but its protected wallet UPDATE rejects at the installed monetary pool boundary without a posting scope; no unified public receipt is supplied. This is a blocked old writer, not a delivered transparent seat workflow

**recovery:** Retain obligations/holds and exact prior evidence; manual reconciliation requires separate approval

**Mandatory migration and release gate:** Trace raw database, treasury/grant/reward, admin, startup and timer writers individually; migrate bounded exact plans with existing authority, NXT treasury destinations and mandatory atomic public receipts. No administrative bypass. All mandatory gates above apply.

**Source fingerprints:** `server/routes.ts` (725ff8d569b9fcd3135b3c2fafa2deae6c33677e41b7a04cd01dcf3bcefed88a) · `server/genesis_user.ts` (608c214e021463adf2d81c2c395e6fb3a75474880707080255b50980e3a9da01) · `server/founding-owner-service.ts` (66c7d10165415734c0b887a86290bdcd9de8973415b07f2882b15c7d832679e2) · `server/kernel_agents.ts` (56649701d066553d3c6a03bd7ea30d9c9d451e78610da7590b72a2eba7472253) · `server/btc-wallet-sentinel.ts` (31bfcc957ceb42e91f1d674d548b584ab6be28310c309514c601ae429b103f74) · `server/wnsp-io-liquidity.ts` (5390df90f5b5f3b63b697bb56807fd01ecb8e0c6a3873f0d3a7f33fc8aeafe7b) · `server/financial-background-policy.ts` (779366f6793c8def279043613e8a41b82d8ac34ad4fd907945ca61dca601e3c2) · `server/monetary-policy.ts` (bad38f535781ea85fc1fe5ef5e7a4c99882f2999bfee28e878f452ed6fb711ab)

## Integration and convergence

See [the versioned contract and migration gates](transaction-integration-contract.md). Run `node scripts/transaction-coverage.mjs --check` and the transaction-integration conformance tests. Explicit `--capture` refreshes fingerprints and candidates after source review; it does not certify candidate coverage or approve execution.
