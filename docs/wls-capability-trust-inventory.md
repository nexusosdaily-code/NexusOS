# Stage 0 capability and trust inventory

Inventory revision 1.8 — 28 November 2026. **Complete.**

Source capability/trust inventory across every discovered registration and all 12 capability classes, with authored-language/host provenance and explicit evidence gaps. Every financial and non-financial operation is in the target unified workflow; this Stage 0 source review does not implement migration or certify runtime, physical-device or independent behavior.

Source base commit: `cfffd3c3f8d4c2cbb7a7ec8e6c361a0e5041f916`. Source fingerprints are in [the census](../shared/wls-capability-census.json).

The companion census pins a workspace base commit and SHA-256 fingerprints of reviewed source files and discovered route-registration files. It is not a production fingerprint or proof that this revision is on GitHub. Changed source requires explicit recapture and review; a passing drift check does not approve the new behavior.

## Boundaries

- This revision changes disclosure and checking only. It grants no execution, wallet, authentication, governance, transport or publication authority.
- The eventual goal is whole-project WLS-authored application logic. TypeScript, JavaScript, React, Node.js, browser APIs, PostgreSQL, native adapters, build tooling and device operating systems remain host dependencies today.
- Accepted Samsung recordings show the recorded offline proof, replay and exact-block-link checks, including altered-proof rejection. They are participant device evidence, not an independent implementation, independent distribution or consensus audit. Private footage is not included.
- Further Bluetooth work remains stopped. Retained native code is not evidence of physical delivery. Affordable older Android devices are intended users, not a tested compatibility promise.
- Public source does not permit access to private runtime output, stored state or wallet balances. Private non-financial proof export and public block inclusion remain separate opt-in actions. Prospective financial effects instead require mandatory address-only disclosure and execution-time verification; current host-adapter coverage and WLS/independence gaps are in the unified transaction register.

## Initial component review

### WLS execution — CE–SE, Compiler and WNSP VM

Entry points: `/ce-se-pipeline`, `/wavelength-lang`, `/wnsp-vm`.

**Implementation:** Implemented bounded reviewed-build and private-receipt paths; not every editor mode or encoded language is executable or proof eligible.

**Demonstrated:** Accepted Samsung footage records Python-entry block #30 and native VM block #33, offline replay and altered-signature rejection. See the dated disclosure; raw evidence remains private.

**Profiles:** WLS-PY/1, WLS-CORE/1 and WLS-CORE-LAUNCH/2 only for the disclosed portable build replay. Encoding previews and external effects are not equivalent.

**Host:** React/TypeScript UI; TypeScript parser, compiler and bounded interpreter; JavaScript workers/browser and Node.js server; PostgreSQL receipt persistence; host cryptography and issuing key.

**Authority:** User reviews the program and authorizes its launch. Server authorizes ownership, stores the receipt and signs eligible proofs. The bounded launch must not acquire filesystem, network or wallet effects by virtue of this inventory.

**Distribution:** Project compiler/runtime, website host, toolchain, browser/OS and issuer remain trusted. Local replay reuses the project runtime; it is not a second independently implemented VM.

**Privacy:** Original source, attachments and private receipt are not public Explorer payloads. Proof export is optional; attachments are checked at launch but not consumed by the VM. Public inclusion requires separate consent.

**Gaps:** No complete editor-mode parity audit, independently authored checker, whole-project WLS rewrite, universal language support, affordable physical-device resource evidence or independently authenticated production distribution is established. The separately founder-approved device/resource policy baseline does not establish new device compatibility.

**Capabilities:** computation, network, persistence, cryptography, identity, public-inclusion.

**Source evidence (fingerprinted):** [client/src/pages/learn.tsx](../client/src/pages/learn.tsx) · [client/src/pages/wavelength-lang.tsx](../client/src/pages/wavelength-lang.tsx) · [client/src/pages/wnsp-vm.tsx](../client/src/pages/wnsp-vm.tsx) · [shared/wls-build-launch.ts](../shared/wls-build-launch.ts) · [shared/wls-core-runtime.ts](../shared/wls-core-runtime.ts)

**Disclosure evidence:** [docs/nexusos-wls-verifier-disclosure.md](../docs/nexusos-wls-verifier-disclosure.md) · [docs/development-record.md](../docs/development-record.md)

### Spectral Mirror

Entry points: `/spectral-mirror`.

**Implementation:** Implemented server-backed public transmission feed and aggregate spectral metadata, refreshed by the browser.

**Demonstrated:** Source and synthetic privacy regression evidence only for this inventory; no new physical-device or independent-witness acceptance is claimed.

**Profiles:** Spectral metadata and CE encoding are not a portable WLS execution receipt profile.

**Host:** React/TypeScript, TanStack Query and browser fetch; Express/Node.js routes and database-backed archive. Wavelength and Ψ labels are software metadata.

**Authority:** The server decides which eligible public records and aggregates it returns. Shared server records are not independent witnesses of one another.

**Distribution:** The website, API, database operator, encoding implementation and browser/OS remain trusted. A domain name or continuous archive date does not establish independent control or authoritative history.

**Privacy:** Public feed only; private vault grants must not enter its cache. Stored communications, sender metadata and public eligibility require separate privacy review. Historical public wording must not be read as permission to expose every transmission.

**Gaps:** Not an offline Explorer replica, independent chain witness, physical optical transmitter or proof of collision-resistant identifiers. Full field-by-field data lineage and historical disclosure consistency remain to be reviewed.

**Capabilities:** network, persistence, public-feed.

**Source evidence (fingerprinted):** [client/src/pages/spectral-mirror.tsx](../client/src/pages/spectral-mirror.tsx) · [client/src/hooks/use-spectral-mirror.ts](../client/src/hooks/use-spectral-mirror.ts) · [server/routes.ts](../server/routes.ts) · [server/spectral-privacy.postgres.integration.test.ts](../server/spectral-privacy.postgres.integration.test.ts)

**Disclosure evidence:** [docs/nexusos-wls-verifier-disclosure.md](../docs/nexusos-wls-verifier-disclosure.md)

### Nexus Explorer

Entry points: `/nexus-explorer`.

**Implementation:** Implemented public block views and owner-authorized private receipt views, including optional exact build-proof linkage.

**Demonstrated:** Accepted Samsung recordings compare saved proof and block-link evidence for the same receipt. The historical block #25 reference is a comparison, not an independent checkpoint.

**Profiles:** Record domains and block versions are distinct from WLS executable profiles. Matching one supported build link does not validate every chain or legacy block.

**Host:** React/TypeScript and browser fetch; Express/Node.js, PostgreSQL, Drizzle, canonical hashes and project block readers.

**Authority:** API/database operator serves history; owner checks protect private receipts; explicit inclusion creates a public commitment. Public linkage is not Bitcoin settlement, reserves or independent finality.

**Distribution:** Project block readers, database integrity, issuer and delivered UI remain assumptions. No independently authenticated later checkpoint or reviewed consensus/finality rule is supplied by this inventory.

**Privacy:** Public block uses blinded commitments, not private source or attachments. Exporting a private proof does not itself authorize a public opening or publication.

**Gaps:** Whole-history export, independent checkpoint authenticity, deletion/truncation/fork resistance and all record-domain reader coverage remain unproven here. Existing source tests are not a fresh live-data audit.

**Capabilities:** network, persistence, identity, public-inclusion, cryptography.

**Source evidence (fingerprinted):** [client/src/pages/nexus-explorer.tsx](../client/src/pages/nexus-explorer.tsx) · [server/explorer.ts](../server/explorer.ts) · [server/wls-build-block.ts](../server/wls-build-block.ts) · [server/explorer.test.ts](../server/explorer.test.ts)

**Disclosure evidence:** [docs/nexusos-wls-verifier-disclosure.md](../docs/nexusos-wls-verifier-disclosure.md) · [docs/wls-source-trust-roadmap.md](../docs/wls-source-trust-roadmap.md)

### WLS Verifier

Entry points: `/wls-verifier/`.

**Implementation:** Implemented local saved-proof signature/integrity checks, bounded replay and optional exact build block-link comparison in the prepared development pilot.

**Demonstrated:** Accepted Samsung footage shows checks with Wi-Fi and mobile data switched off, replay MATCH, exact linkage and rejection of an altered signed value. Preparation is required before going offline.

**Profiles:** Replay supports WLS-PY/1, WLS-CORE/1 and WLS-CORE-LAUNCH/2. File acknowledgements are signed evidence, not executable builds or proof a person read the file.

**Host:** TypeScript/React compiled to JavaScript; browser File API, Web Crypto, worker, service-worker cache and IndexedDB trust-checkpoint storage; shared project WLS runtime.

**Authority:** User selects saved files locally. An accepted issuer key authenticates the signed assertion, not universal truth. An offline verifier applies only trust restrictions already received.

**Distribution:** Pilot is shared-origin Preview with disposable issuer trust. Reproducible standalone candidate trusts synthetic examples only. Independent origin ownership, authenticated bootstrap, release review and issuer policy remain release gates; production notice is not the pilot.

**Privacy:** Selected proofs and block-link files are checked locally, not uploaded; users reselect private files after reload. Trust-checkpoint persistence and application caching are not storage of the private selected proof.

**Gaps:** Synthetic Node resource measurements and desktop offline-browser controls inform the founder-approved device/resource policy baseline; they are not Android performance evidence or approval of the earlier proposed physical-device tiers. No independent VM implementation, independent production distribution, live offline revocation discovery, complete history/finality, all-device compatibility or fresh physical-device performance baseline is established.

**Capabilities:** computation, local-files, cryptography, local-cache, trust-updates.

**Source evidence (fingerprinted):** [artifacts/wls-verifier/src/App.tsx](../artifacts/wls-verifier/src/App.tsx) · [artifacts/wls-verifier/src/verifier-client.ts](../artifacts/wls-verifier/src/verifier-client.ts) · [artifacts/wls-verifier/src/BuildBlockLinkCheck.tsx](../artifacts/wls-verifier/src/BuildBlockLinkCheck.tsx) · [artifacts/wls-verifier/src/replay.worker.ts](../artifacts/wls-verifier/src/replay.worker.ts) · [artifacts/wls-verifier/src/trust-checkpoint-store.ts](../artifacts/wls-verifier/src/trust-checkpoint-store.ts)

**Disclosure evidence:** [docs/nexusos-wls-verifier-disclosure.md](../docs/nexusos-wls-verifier-disclosure.md) · [docs/wls-source-trust-roadmap.md](../docs/wls-source-trust-roadmap.md) · [docs/wls-verifier-affordable-device-baseline.md](../docs/wls-verifier-affordable-device-baseline.md) · [docs/wls-verifier-resource-results.md](../docs/wls-verifier-resource-results.md)

## Bounded service authority reviews

17 source-reviewed service registrations; 9 initial component-associated registrations; 0 registrations remain pending. Counts describe source coverage, not runtime verification.

### Reviewed WLS builds, private attachments and proof export

| Method | Effective source-traced path | Action |
| --- | --- | --- |
| POST | `/api/wls/builds/launch` | Owner-bound, explicitly consented effect-free launch; persists or recovers the same request's private receipt. |
| POST | `/api/wls/builds/assets/reserve` | Reserves a bounded private attachment manifest for an active owner and exact request. |
| PUT | `/api/wls/builds/assets/:requestId/:id` | Streams a length-bounded private attachment; session cancellation and disconnect abort admission. |
| POST | `/api/wls/builds/:id/include` | Separate owner consent includes a blinded build commitment; does not publish source or attachment bytes. |
| POST | `/api/wls/builds/:id/block-link` | Exports the selected owner's eligible exact block-link opening under the configured issuer time boundary. |
| POST | `/api/wls/builds/:id/portable-proof` | Replays supplied compiled bytes against the owner's stored result before sealing an eligible portable proof. |
| GET | `/api/explorer/owned-builds` | Reads only the active owner's private build receipts; optional exact receipt selection. |

**mounts:** server/routes.ts passes the same legacy Express app directly to registerWlsBuildRoutes. Its local constant /api/wls/builds is not mounted beneath another /api prefix. server/index.ts installs the buildInputBoundary before the global body parser; the registrar also receives the global monetary boundary. Source tracing is not a fresh deployed-reachability test.

**background:** The registrar creates an unref'd 60-second attachment sweep when blob storage is present, and the HTTP server close handler disposes it. WlsBuildAssets.sweep takes bounded expired/retry rows with SKIP LOCKED, removes immutable generation-bound objects, and preserves retry state on uncertain deletion. This background deletion is an operation in the universal inventory, not proof of a unified receipt for every maintenance action.

**providers:** PrivateVaultBlobStore supplies managed private object storage for optional attachments. Host PostgreSQL, cryptography and the configured portable issuer are trusted dependencies. No payment or publishing provider is invoked by the reviewed launch/proof routes. Storage readiness/probe behavior and operator/provider billing are separate host concerns.

**identity:** Every listed route applies the existing authenticate handler and an exact X-WLS-Build-Owner/session-user binding; POST/PUT also apply same-origin/media checks. WlsBuildRecords rechecks active ownership within bounded database transactions. Upload cancellation subscribes to existing session/user lifecycle events. This introduces no new login path, issuer policy or authentication authority.

**storage:** WlsBuildRecords uses bounded PostgreSQL read/write transactions and owner/request locks. Launch retains source/program/result digests, profile, cycles, blinded-link material and optional private asset bindings; it does not publish original source. Asset reserve/upload/sweep use a separate private manifest and managed blob store. Inclusion locks the build, shares global block-number allocation and retains its own record-domain linkage. Provider/SQL crash atomicity beyond the cited boundaries is not newly demonstrated here.

**financial:** The selected launch profiles have no filesystem, network or wallet capabilities and do not acquire them from this inventory. The reviewed receipt/attachment path does not authorize financial dispatch or VM monetary children. Fees, funded VM effects and unrelated shared-wallet/background writers remain subject to their own mandatory financial authority and receipt gates.

**privacy:** Responses are no-store; owner receipts, source/program inputs, attachment metadata, blob identities and proof openings remain private. Public inclusion is a separate consented blinded commitment, not disclosure of raw contents. Public inventory exports source references and aggregate review facts only, never actual account or receipt identifiers.

**evidence:** Source trace of registrar, launch/replay/read/include and bounded attachment-transaction/sweep boundaries. The expanded pinned reference suite supplies computation evidence; earlier Samsung recordings remain separately dated participant evidence. No fresh production write, storage probe, private proof export, funds operation or physical-device test was performed for this review.

**gaps:** Other editor modes, file/offline registrars, transitive storage readiness and all other background writers remain outside this bounded review. Universal workflow enforcement is not established by the existing private receipt path. Prospective strict import remains an explicit separate choice, not a silently changed service default. Independent issuer/distribution/history and affordable physical-device acceptance remain separate.

**Capability classes:** computation, network, persistence, cryptography, identity, public-inclusion, local-files

**Source evidence (fingerprinted):** [server/wls-build-routes.ts](../server/wls-build-routes.ts) · [server/wls-build-records.ts](../server/wls-build-records.ts) · [server/wls-build-assets.ts](../server/wls-build-assets.ts) · [server/routes.ts](../server/routes.ts) · [server/index.ts](../server/index.ts) · [server/session-lifecycle.ts](../server/session-lifecycle.ts) · [server/wave-vault-storage.ts](../server/wave-vault-storage.ts) · [shared/wls-build-launch.ts](../shared/wls-build-launch.ts) · [shared/wls-portable-replay.ts](../shared/wls-portable-replay.ts) · [server/wls-build-block.ts](../server/wls-build-block.ts)

### Manual Instagram and YouTube publishing

| Method | Effective source-traced path | Action |
| --- | --- | --- |
| GET | `/api/manual-social` | Owner overview; reads configured destinations, accounts and job summaries. |
| POST | `/api/manual-social/connect/:provider` | Creates expiring, session-bound OAuth state; returns provider consent URL. |
| GET | `/api/manual-social/connect/:provider` | Consumes OAuth state and exchanges code; stores encrypted member-bound connection; redirects with a fixed outcome. |
| DELETE | `/api/manual-social/accounts/:id` | Deletes local connection/state subject to busy-job checks; does not revoke provider tokens or delete published media. |
| POST | `/api/manual-social/jobs` | Reserves exact-byte job; verifies owner draft and media; sends approved bytes and metadata to the chosen provider. |
| POST | `/api/manual-social/jobs/:id/check` | May refresh Google access, probe an upload or read provider status; for a ready Reel, claims and sends the single approved Meta publish request. Not read-only. |

**mounts:** NexusOS site-ingress forwards unchanged request paths to the legacy server on port 8080. server/index.ts passes the same Express app to registerRoutes; registerManualSocialRoutes receives that app directly after registerWaveVaultRoutes. The prefix constant is /api/manual-social, with no extra /api mount. Global browser-session, traffic, input and monetary guards precede the registrar. The separate artifacts/api-server/src/app.ts health router mount is not this service; its presence does not prove these routes are served. Runtime deployment reachability is not tested here.

**background:** No timer, retry worker or startup caller of ManualSocial was found in the reviewed service and legacy startup/registration sources. Submission/check requests drive writes; stale busy jobs are presented as unknown rather than replayed. OAuth start removes expired connect rows; finish consumes/deletes its state. Existing social-broadcast agents, post scheduler and promotion bridge start separately in server/index.ts; their call graphs and legacy writers remain unreviewed, not covered by this row.

**providers:** Browser consent uses Facebook or Google Accounts. Server calls Google OAuth token and YouTube Data/upload APIs, Meta Graph v27.0 and the exact Meta resumable upload endpoint. The provider adapter uses manual redirects, timeouts, bounded response parsing and validated upload-session destinations; it does not automatically resend uncertain writes. Google recovery is a zero-byte status PUT, not a second media upload. Provider app eligibility, permissions, readback truth and deletion/retention remain external trust.

**identity:** Default authenticate accepts active-user sessions or eligible non-founder API keys; founder access remains BTC-secret session only. Connect and callback additionally require req.session.id; API-key identity alone is insufficient there. OAuth state is hashed, expiring, single-use and owner/session/provider-bound; Google uses PKCE. Queries bind owner and account revision; active-owner/account locks order connection changes and the publish claim. No alternate login is introduced.

**storage:** PostgreSQL manual_social_connect/accounts/jobs hold OAuth state, encrypted credentials/upload handles, exact-byte job identity and provider outcome metadata. AES-256-GCM contexts bind credentials to owner/provider/account/revision; the application operator still holds the key. Owner-only WaveVault.file/download reads private App Storage draft bytes through PrivateVaultBlobStore, verifies length/SHA-256 and narrow MP4 structure before outbound upload (32 MiB maximum). Storage readiness is not necessarily read-only: after denied bucket metadata, a recognised managed bucket uses random probe write/read, anonymous storage.googleapis.com HEAD and generation-bound cleanup before admitting bytes. SDK custody and objectStorage client configuration remain host assumptions. Rate-limit counters also write through storage. Backups, retention, concurrent vault deletion and all other vault writers are not fully audited.

**financial:** The reviewed ManualSocial service/provider/media path contains no wallet debit, ledger credit, settlement or WLS effect dispatch. It does perform irreversible external publication under explicit exact-draft approval, separate from P2P audience selection. The global monetary hold does not classify these paths as monetary; this is not permission to publish or lift promotional holds. Provider quota/cost policy and unrelated financial/background writers remain outside this review.

**privacy:** Private/no-store responses and fixed provider errors reduce exposure. OAuth secrets, tokens, selected draft bytes, account identities, captions, filenames and private job rows are excluded from this inventory. Actual approved bytes/metadata leave the operator-controlled vault for Meta/Google; this is not operator-inaccessible secrecy. Disconnect removes local credentials, not remote media or provider retention.

**evidence:** Source review only; no provider calls, account connection, publication, funds movement or new physical-device acceptance performed. Durable exact-byte reservations, account-revision checks, uncertain outcomes and provider readback are implementation evidence, not a fresh real-provider success demonstration.

**gaps:** Real-provider eligibility and end-to-end readback remain unverified here, especially Instagram professional-account Reels. Global guard/storage helper semantics, API-key policy, concurrent disconnect/delete and all legacy scheduler/provider writers need their own bounded denial and failure tests. Key custody/rotation, remote revocation, retention and independently authenticated distribution remain open.

**Capability classes:** network, persistence, cryptography, identity, local-files, financial-external-effects, native-and-media

**Source evidence (fingerprinted):** [artifacts/nexusos/site-ingress.mjs](../artifacts/nexusos/site-ingress.mjs) · [artifacts/nexusos/development-ingress.mjs](../artifacts/nexusos/development-ingress.mjs) · [artifacts/api-server/src/app.ts](../artifacts/api-server/src/app.ts) · [artifacts/api-server/src/routes/index.ts](../artifacts/api-server/src/routes/index.ts) · [server/index.ts](../server/index.ts) · [server/routes.ts](../server/routes.ts) · [server/auth.ts](../server/auth.ts) · [server/monetary-policy.ts](../server/monetary-policy.ts) · [server/manual-social-routes.ts](../server/manual-social-routes.ts) · [server/manual-social-service.ts](../server/manual-social-service.ts) · [server/manual-social-provider.ts](../server/manual-social-provider.ts) · [server/manual-social-media.ts](../server/manual-social-media.ts) · [server/wave-vault-routes.ts](../server/wave-vault-routes.ts) · [server/wave-vault-service.ts](../server/wave-vault-service.ts) · [server/wave-vault-storage.ts](../server/wave-vault-storage.ts) · [shared/wave-vault.ts](../shared/wave-vault.ts)

### Built-in WLS channel simulator comparison

| Method | Effective source-traced path | Action |
| --- | --- | --- |
| GET | `/api/wls/channel-lab/:scenario` | Runs one of three built-in scenarios; unknown/inherited names reject with 404. No caller source is executed. |

**mounts:** The same NexusOS ingress and legacy server app mount chain applies. registerRoutes calls registerWlsChannelLabRoute directly after the global monetary boundary, before authenticated build registrars. CHANNEL_LAB_API resolves to /api/wls/channel-lab; no nested prefix is added. The /wnsp-vm browser component offers the comparison separately from custom local editing. Source mounting is established, not production reachability.

**background:** Built-in programs compile on module load; requests instantiate fresh VM occupations and collect traces. No timer, persistent writer or background channel claim appears in this flow. Global server logging/GeoIP and unrelated jobs still exist and are not certified by a read-only handler.

**providers:** Browser fetch requests a built-in scenario on the same-origin API. The handler/shared simulator calls no outbound provider and receives no network, wallet or storage adapter. Browser and server share the project runtime; matching traces are not independent implementations.

**identity:** No authenticate middleware on this handler; it is public subject to earlier global request guards. Scenario selection uses an own-property allowlist. This grants no private build/receipt or live channel authority.

**storage:** Only request-local VM state and returned JSON trace; Cache-Control no-store. Custom source, imported scenarios and unsaved edits stay in the browser and are not request input to this endpoint. Device downloads and global request telemetry are separate host boundaries, not proof of zero storage everywhere.

**financial:** observe/emit update simulated occupations only. No payment, live resource lock, public block inclusion, persistent state or financial dispatch is supplied. The reviewed server build-launch profile separately rejects these effects; this comparison does not expand it.

**privacy:** Only built-in scenario identifiers need cross the comparison boundary, not custom drafts or local trace files. Software coordinate labels are not participant identifiers, physical delivery or consensus evidence.

**evidence:** server/wls-channel-lab.test.ts supplies loopback HTTP checks for all three built-ins, unknown/inherited rejection, POST refusal, no-store, trace parity and unchanged server-launch limits. These are synthetic/source tests, not device/network delivery or independent VM validation.

**gaps:** Whole browser-editor/import/export lifecycle, all global middleware telemetry and shared-runtime distribution remain outside this endpoint review. No physical locking, independent consensus, universal device compatibility or Bluetooth claim follows.

**Capability classes:** computation, network, local-files

**Source evidence (fingerprinted):** [artifacts/nexusos/site-ingress.mjs](../artifacts/nexusos/site-ingress.mjs) · [artifacts/nexusos/development-ingress.mjs](../artifacts/nexusos/development-ingress.mjs) · [server/index.ts](../server/index.ts) · [server/routes.ts](../server/routes.ts) · [server/monetary-policy.ts](../server/monetary-policy.ts) · [server/wls-channel-lab-route.ts](../server/wls-channel-lab-route.ts) · [shared/wls-channel-lab.ts](../shared/wls-channel-lab.ts) · [shared/wls-core-runtime.ts](../shared/wls-core-runtime.ts) · [client/src/components/wls-channel-lab.tsx](../client/src/components/wls-channel-lab.tsx) · [server/wls-channel-lab.test.ts](../server/wls-channel-lab.test.ts)

### Address-public internal financial restoration

| Method | Effective source-traced path | Action |
| --- | --- | --- |
| GET | `/api/internal-finance/public` | Pages through strict address-only financial records after authoritative ledger and monetary-chain readback. No owner or private history is projected. |
| GET | `/api/internal-finance/state` | Reads current owner balances and reconciliation eligibility. The founder may inspect active historical stakes by wallet address; not a public owner directory. |
| POST | `/api/internal-finance/:action` | The exact registrar loop allows quote, post and review only. Quote previews; founder review records a snapshot-bound approval without balance effects; post commits the owner's confirmed intent or a durable refusal. |

**mounts:** registerRoutes mounts the registrar immediately after the global monetary boundary on the existing same-origin API service. /stake-earn and the wallet Swap tab use generated hooks; /nexus-explorer?view=finance reads the public projection. Source association does not establish deployment.

**background:** No financial timer, provider call or startup reconciliation is added. Browser state refetches are reads. Existing unintegrated financial background writers remain paused.

**providers:** Internal database accounting only. NXT converts at 1 NXT = 1,000 internal sats; WNUSD uses an explicitly recorded original-position ratio. New external reservations are closed because the prior Blink preparation adapter shares this sats balance without independent source-funding provenance. Existing reserved obligations retain their evidence and exact prior actions; no refund or replay occurs automatically.

**identity:** Owned state and actions require authenticated session ownership and X-Monetary-Owner equality; writes also enforce same origin. Founder review requires the active Nexus admin. A funded reward requires its own founder funding wallet; protocol issuance requires a new explicit exact-reward review and current issuer authority. Authentication is service-asserted, not an independently verified wallet signature.

**storage:** Exact-unit balances, authoritative entries, public receipt, monetary block and request identity commit atomically. Snapshot-bound reviews expire. Unknown requests retain browser recovery data; durable refusals prohibit delayed execution. Evidence pages are bounded; extended histories fail closed.

**financial:** Transfers, conversions, mature reviewed claims and original-ratio WNUSD issuance/returns are covered. Reward source is explicitly reviewed: funded-wallet transfer or newly authorised exact internal NXT issuance. Issuance atomically checks positive wallet balances plus locks against the unchanged 21 billion NXT ceiling; this bounded measure is not an independent whole-ecosystem supply audit. Duplicate principal returns, over-cap issuance, changed source/reward, insufficient selected funding, account holds and conflicting linked issuance reject. No live adjustment, external withdrawal or automatic repair is authorised by this source review.

**privacy:** New public envelopes contain wallet addresses, asset-unit effects and commitment material only. Names, user IDs, wave addresses, private historical receipts and reconciliation notes are excluded. Only purpose-created public receipt openings are released; older private openings stay private. Addresses are pseudonymous, not anonymous.

**evidence:** Synthetic isolated PostgreSQL and HTTP tests cover atomic rollback, lost-response idempotency, durable refusals, historical review, WNUSD reversals, holds, address-only projection and pagination. Native Chromium fixtures use real generated hooks and local financial checking with offline mode. These are not physical-device acceptance, independently authored verification or live-fund execution.

**gaps:** New NXT-only bundle and reviewed funded-staking actions now have separate mandatory address-public profiles; legacy private receipts remain private and recovery-only. Prospective Bitcoin funding segregation and strict public receipts are implemented for isolated verification, but no live incoming-owner adapter is installed and new external reservations remain closed. Existing reserved provider obligations retain their own recovery profile. The unified transaction register distinguishes these foundations from remaining paused and unreviewed paths. Mandatory WLS-authored financial execution, independent issuer/wallet authentication and authoritative independent history are not established. Firefox/WebKit financial acceptance, large-history scaling and production deployment remain separate verification boundaries.

**Capability classes:** computation, network, persistence, cryptography, identity, public-inclusion, public-feed, local-files, local-cache, financial-external-effects

**Source evidence (fingerprinted):** [server/routes.ts](../server/routes.ts) · [server/internal-finance.ts](../server/internal-finance.ts) · [server/internal-monetary-restoration.ts](../server/internal-monetary-restoration.ts) · [server/monetary-policy.ts](../server/monetary-policy.ts) · [server/monetary-verification.ts](../server/monetary-verification.ts) · [server/founder-wallet-lock.ts](../server/founder-wallet-lock.ts) · [shared/internal-finance.ts](../shared/internal-finance.ts) · [shared/monetary-verification.ts](../shared/monetary-verification.ts) · [client/src/components/internal-finance-panel.tsx](../client/src/components/internal-finance-panel.tsx) · [client/src/pages/stake-earn.tsx](../client/src/pages/stake-earn.tsx) · [client/src/pages/lightning-wallet.tsx](../client/src/pages/lightning-wallet.tsx) · [client/src/pages/nexus-explorer.tsx](../client/src/pages/nexus-explorer.tsx) · [artifacts/wls-verifier/src/FinancialEvidenceCheck.tsx](../artifacts/wls-verifier/src/FinancialEvidenceCheck.tsx) · [server/internal-finance.postgres.integration.test.ts](../server/internal-finance.postgres.integration.test.ts) · [server/internal-finance-proof.test.ts](../server/internal-finance-proof.test.ts) · [docs/internal-monetary-restoration.md](../docs/internal-monetary-restoration.md)

## Project-wide source boundary review

991/991 registration boundaries have source-level semantic mappings. This is an inventory, not an independently validated runtime/security audit. Delegated implementations, physical-device evidence and later-stage release gates remain explicitly qualified.

Download the [registration reviews](wls-stage0-registration-reviews.json), [12 capability assessments](wls-stage0-assessments.json) and [authored-source/host catalog](wls-stage0-source-catalog.json). Founder accepted the scope and exclusions on 28 November 2026; Stage 0 is complete. Stage 1 acceptance is governed by its separate supported-profile evidence and readiness record.

## Capability inventory and remaining evidence limits

All 12 capability classes have source-backed inventory assessments. This does not remove their recorded future-stage trust assumptions or release gates.


## External and host capability register

### Bounded computation (`computation`)

**Host:** Project TypeScript/JavaScript VM, compiler, workers and host CPU.

**Authority:** Profile/version and resource limits constrain instructions; no effect authority is implied.

**Privacy:** Inputs/results may be private even when source is public.

**Evidence gap:** Per-mode conformance, independently implemented semantics and measured device budgets remain open.

### HTTP, sockets and remote services (`network`)

**Host:** Browser fetch/WebSocket/WebRTC, Node.js and external providers.

**Authority:** Route authorization, provider policy and network access are separate from deterministic replay.

**Privacy:** Endpoints and connection metadata can leave the device; no blanket operator-inaccessible secrecy claim.

**Evidence gap:** Census records literal registrations, not complete mount resolution, outbound call graph, provider inventory or verified denial behavior.

### Database and managed object storage (`persistence`)

**Host:** PostgreSQL, filesystem/build artifacts, object-storage SDK and operator-controlled infrastructure.

**Authority:** Owner/role checks and storage policy govern reads/writes; runtime hosts remain trusted.

**Privacy:** Access control is not end-to-end encryption; private data must not enter the public inventory.

**Evidence gap:** Per-table, bucket, retention, backup and recovery authority mapping remains pending.

### Hashes, signatures and key custody (`cryptography`)

**Host:** Host crypto libraries, browser Web Crypto, issuer and release tooling.

**Authority:** A valid signature authenticates accepted key use; it does not establish consensus, correct external facts or safe key distribution.

**Privacy:** Never export secrets, proof-opening values, private fixtures or signed private payloads with this inventory.

**Evidence gap:** Complete key ownership, rotation, compromise and independent reproducibility review remains pending.

### Identity, ownership and roles (`identity`)

**Host:** Existing website sessions, server authorization and database identity.

**Authority:** Founder-approved access and existing owner/role restrictions remain unchanged.

**Privacy:** No account identifiers, credentials or private identity evidence are inventoried publicly.

**Evidence gap:** Every protected route and cross-service identity boundary needs semantic review; no alternate login is authorized.

### Receipts and public block inclusion (`public-inclusion`)

**Host:** Project receipt/block code, API, database and issuer.

**Authority:** Private launch, export and public inclusion are separate permissions; no backfill or historical authority upgrade.

**Privacy:** Public blinded commitments do not authorize private payload or opening disclosure.

**Evidence gap:** All writers/readers, record domains, checkpoints and recovery paths are not yet mapped.

### Public transmission feed (`public-feed`)

**Host:** Server filtering, database archive and browser query cache.

**Authority:** Server supplies assertions; Mirror and Explorer under shared control are not independent witnesses.

**Privacy:** Only eligible public records may be returned; no private grants in a shared cache.

**Evidence gap:** Complete historical public/private lineage review remains open.

### Local file selection and download (`local-files`)

**Host:** Browser File/Blob/download APIs and device filesystem.

**Authority:** User selects a file; selection grants no server upload or execution permission.

**Privacy:** Verifier checks saved private files locally; inventory contains no selected file contents.

**Evidence gap:** Device/browser file limits and every export surface require separate review.

### Offline application and trust cache (`local-cache`)

**Host:** Browser service worker, Cache Storage, IndexedDB and device clock.

**Authority:** Prepared cached application is distinct from independently authenticated distribution.

**Privacy:** Private proof selection is not persisted by the verifier; local trust state has separate retention.

**Evidence gap:** All browser versions, eviction, cold-start and recovery behavior are not certified.

### Trust checkpoints and recovery (`trust-updates`)

**Host:** Signed update readers, pinned roots, IndexedDB and release process.

**Authority:** Issuer, checkpoint and distribution authority must remain distinct; no in-band self-authorized root reset.

**Privacy:** Public trust metadata is not private proof evidence.

**Evidence gap:** Test-key rehearsals do not approve production trust governance or independent custody.

### Wallets, settlement and other external effects (`financial-external-effects`)

**Host:** Existing financial services, provider APIs, database transactions and native adapters.

**Authority:** Existing holds and separate approvals remain; offline replay must not repeat payments or external actions.

**Privacy:** No balances, wallet secrets, provider credentials or private receipts disclosed.

**Evidence gap:** Writer-by-writer authority, financial reconciliation and external attestation inventory remain pending; no live-fund testing authorized.

### Native transport, device permissions and media (`native-and-media`)

**Host:** Retained mobile/BLE code, OS permissions, camera/microphone, browser media and platform build/signing tools.

**Authority:** Bluetooth expansion stays stopped; user permission and separate approval are required for native or media effects.

**Privacy:** Raw recordings, device identifiers and private media are excluded.

**Evidence gap:** No physical BLE delivery is established; device/OS compatibility, media and hardware claims need separate evidence.

## Coverage gaps and completion gate

- Stage 0 inventory scope and exclusions were accepted by the founder on 28 November 2026. Stage 0 is complete; separately accepted Stage 1 semantics/conformance does not broaden this inventory's assurance claims.
- Full language grammar/boundary acceptance belongs to Stage 1 and is unchanged by this inventory.
- Independent checking/distribution, whole-project WLS migration, history/finality and external validation remain Stages 2–5 release obligations, not completed Stage 0 capabilities.
- Explicit source findings and imported/provider/runtime uncertainty remain visible in the registration and capability downloads; inventory completion is not a security certification.

## Application and server registration census

Every discovered registration is listed below and has a corresponding source-boundary mapping in the review download. Repeated registrations, retained scaffolds and fixtures are explicit, not presumed live endpoints. USE entries may be middleware or unresolved mounts. Source literals are not guaranteed full mounted URLs. Local handler effects remain subject to upstream authority and hold checks.

| Method | Source path / route literal | Registration source | Review coverage |
| --- | --- | --- | --- |
| USE | `(dynamic path or middleware — review pending)` | `artifacts/api-server/src/app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `artifacts/api-server/src/app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `artifacts/api-server/src/app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `artifacts/api-server/src/app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api` | `artifacts/api-server/src/app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/healthz` | `artifacts/api-server/src/routes/health.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `artifacts/api-server/src/routes/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `(fallback)` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `(fallback)` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/admin/orders` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/agent-bus` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/airdrop` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/announcements` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/announcements/substrate-v2` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/app/:slug` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/apps` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/auth` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/bitcoin-ordinals` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/blockchain` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/blockchain` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/btc-assets-sentinel` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/btc-sentinel` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/build-catalogue` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/build` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/campaign` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/campaign` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ce-code-writer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ce-code-writer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ce-se-pipeline` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ce-se-pipeline` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ce-writer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/charter` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/chronicle` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/coinsniper` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/comms` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/communication` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/community-elections` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/community-mint` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/community` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/compression-explorer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/compression-explorer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/computing-alternatives` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/connect/:username` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/constitution` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/constitution/compliance` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/contact` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/cosmic-lattice` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/crowdfund` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer-matrix` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer-matrix` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer-matrix/docs` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer-matrix/docs` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/developer/keys` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/development-record` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/directory` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/divergence-test` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/divergence-test` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/docs` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/docs/:section` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ecosystem` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ecosystem` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/element-catalogue` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/encode` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/encoding-lab` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/etch-rune` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/evidence` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/evidence` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/founders-charity` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/founders` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/fractal-bitcoin` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/fractal-btc` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/friends` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/fund` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/github` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/governance` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-lab` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-lab` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-results` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-spec` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-spec` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-treasury` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hardware-treasury` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/how-to-plug-in` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/hub` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/inbox` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/indiegogo` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/join-community` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/joint-venture` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/k1` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/k1/orchestration` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/kernel-genesis` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/kernel` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/labs` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/learn` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/learning-lab` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ledger` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/lightning-wallet` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/lightning` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/live-guide` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/live/:streamId` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/lossless-channel` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/lp-pools` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/market` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/marketplace` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/matter-protocol` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/media-library` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/mempool` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/messages` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/mobile-sdk` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/mobile-sdk` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/network` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/network` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-analytics` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-analytics` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-command` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-command` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-explorer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-explorer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-hardware-os` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-hardware-os` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus-spectral` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nexus/dev` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nostr-bridge` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nostr-relay` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nostr` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nxt-campaign` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/nxt-fb-swap` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/octave-layers` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/open` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/orbital-treasury` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/orbital-treasury` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/ordinal-registry` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/oscillating-quanta` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/oscillating-quanta` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/p2p-sync-simulator` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/p2p-terminal` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/p2p` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/paper` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/passport` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/phonebook` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/photonic-dev` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/photonic-ledger` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/pipeline` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/planck-alignment` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/planck-alignment` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/poc` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/polariton-exchange` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/polariton-exchange` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/portfolio` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/pricing` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/profile/:username` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/proof` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/protocol` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/psi-board` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/quantum-threshold` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/quest` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/quora` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/receive` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/reddit` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/replit-template` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/reposed-theory` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/reposed-theory` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/research-presentation` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/research-presentation` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/research-presentation/developer-matrix` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/research-presentation/developer-matrix` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/research-transparency` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/resonance-cavity` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/resonance-cavity` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/resonance-propulsion` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/roadmap` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/rune-etching` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/rune-mint` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/rune-pipeline` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/rune-staking` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/rune-swap` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/secure-docs` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/settings` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/shared-workspace-audit` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/shareholders` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/silicon-bridge` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/snic` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/social-broadcast` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/sop` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-audit` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-bundle` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-contracts` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-contracts` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-db` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-db` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-ide` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-library` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-library` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-mirror` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-router` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-router` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-search` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-search` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-uri` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-video` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/spectral-workspace` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/stablecoin` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/stake-earn` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/standing-wave-trap` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/start` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/stewards` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/streaming` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/streaming/:streamId` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/telegram-hub` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-bogoliubov-transform` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-coherent-state` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-emitter` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-emitter` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-entangler` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-field` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-memory` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-memory` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-network` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-network` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-observer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-observer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/the-squeezed-state` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/transmission` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/unified-compression-theory` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/universal-address` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/universal-one` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/v10` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/v6` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/v7` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/v8` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/v9` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/videos` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/videos/:id` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/visualizer` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wallet` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wave-agreement` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wave-agreement` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wave-vault` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wavelength-lang` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wavelength-lang` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wavelength-os` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-bridge` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-bridge` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-ordinals` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-paper` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-staking` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-uri` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-vm` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp-vm` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp/bridge` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp/bridge` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp/coordinator` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp/kernel` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wnsp/ordinals` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/analytics` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/coordinator` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/encoding` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/k1` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/matrix` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/orchestration` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/research` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/transmission` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/wavefield` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/workspace/wls-files` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PAGE | `/wsats` | `client/src/App.tsx` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/agent-prompts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/agent-prompts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/chain-receipts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/chain-receipts` | `server/chain-receipts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/receipt/:kind/:receiptId` | `server/chain-receipts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/community-election-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/coordinator/jobs` | `server/coordinator-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/coordinator/summary` | `server/coordinator-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/coordinator-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/app/:slug/executions` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/app/:slug/state` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/blockchain/block/:number` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/blockchain/chain` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/blockchain/mempool` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/blocks` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/blocks/:id` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/contracts` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/contracts/:id` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/execution/:id` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/executions` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/overview` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/owned` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/receipts` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/receipts/:id` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/search` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/stats` | `server/explorer.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/hardware/readiness` | `server/hardware-review-hold.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/hardware-review-hold.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/apple-app-site-association` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/assetlinks.json` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/security.txt` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/health` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/dev-auth` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api/auth` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api/private-trusts` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api/wave-vault` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api/wls/builds` | `server/index.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/internal-finance.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/internal-finance/public` | `server/internal-finance.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/internal-finance/public/:receiptId` | `server/internal-finance.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/internal-finance/recipient-wallet` | `server/internal-finance.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/internal-finance/state` | `server/internal-finance.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/internal-finance.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `(dynamic path or middleware — review pending)` | `server/manual-social-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/manual-social-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/manual-social-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/manual-social-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/manual-social-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/manual-social-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/p2p/listings/:id` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/p2p/live/:streamId/guests/:userId` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/account` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/listings` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/live` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/live/:streamId/guests` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/payments-policy` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/p2p/listings` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/p2p/listings/:id/buy` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/p2p/live/:streamId/guests` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/p2p/orders/:id/action` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/p2p/tips` | `server/p2p-commerce-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/files/settings` | `server/p2p-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/files/signaling-health` | `server/p2p-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/p2p/files/settings` | `server/p2p-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/private-trust-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/public-broadcasts/admin/queue` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/public-broadcasts/media/:id` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/public-broadcasts/mine` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/public-broadcasts/public` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/public-broadcasts` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/public-broadcasts/admin/:id/decision` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/public-broadcasts/admin/promo-pane` | `server/public-broadcasts.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/public/connect/:username` | `server/public-lane-invites.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/public-treasury` | `server/public-treasury.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/admin/watched-wallets/:address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/btc/deposit/address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/contracts/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/files/:fileId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/friends/:friendshipId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/keys/:keyId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/lightning/address-book/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/nostr/link-npub` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/profile/credentials/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/scheduled-posts/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/secure-documents/:docId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/social/broadcasts/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/spectral-db/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/spectral-workspace/video/:id/shares/:shareId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/streams/:streamId/call-invitation/:invitationId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/nostr.json` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/nostr/whitepaper-preview` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/orders` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/wallet-lock/uncjuddy` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/watched-wallets` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/watched-wallets/history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/wnsp-io-history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/admin/wnsp-io-status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/agent-bus/agents` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/agent-bus/events` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/agent-bus/history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/agent-bus/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/airdrop/campaigns` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/airdrop/my-claims` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/airdrop/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/analytics/countries` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/analytics/telemetry-report` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/analytics/traffic` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/app/:slug` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/audit-logs` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/auth/me` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/blockchain-auditor/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/anchor` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/fee-rate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/inscription/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/inscriptions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/names` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/queue` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/resolve/:name` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/runes` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/runes/band-art/:band` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/unisat-bridge` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc-bridge/wallet` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/assets-sentinel` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/assets-sentinel/stream` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/deposit/address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/deposit/info` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/deposits` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/etch/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/mempool/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/sentinel` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/sentinel/stream` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/verify-inscription/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/verify-rune/:utxo` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/wallet/mempool` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/wnsp-btc/etch-status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/btc/wnsp-wavelengthscript/etch-status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/build-catalogue` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/build-catalogue/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/call-invitations` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/calls/:callId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/calls/history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/campaign/history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/campaign/preview/:slotId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/campaign/state` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/community/mints` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/community/mints/all` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/constitution/seal` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/constitution/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/contracts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/contracts/:id/executions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/crowdfund/geyser-content` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/crowdfund/indiegogo-content` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/crowdfund/indiegogo-update` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/czc/applications` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/czc/coherence` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/czc/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/dev/ce-encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/dev/physics/:username` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/dev/public/ce-encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/dev/rune` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/dev/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/dev/wallet` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/directory` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/directory/recipients` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/ecosystem/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/external-funding/receipts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/feed` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/files` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/files/:fileId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/founding-owners` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/fractal/balance/:address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/fractal/fee-rate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/fractal/inscriptions/:address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/friends` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/ghost-nodes` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/github/activity` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/github/adoption` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/github/profile` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/github/repos` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/governance/params` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/governance/proposals` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/governance/proposals/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/hardware/spectrometer/read` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/health` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/identity/channel/:psiChannel` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/k1/simulator/sync` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/k1/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/k1/telemetry` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/agents` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/authority` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/boot` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/events` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/genesis` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/state` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/kernel/watchdog` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/keys` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/labs` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/ledger` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/address-book` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/balance` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/invoice/:hash` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/invoice/check` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/queue/:txId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/stakes` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/sweep-status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/transactions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lightning/verified-payments` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lp/pools` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lp/positions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/lp/quote` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/market/price` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/marketplace/listings` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/marketplace/my-listings` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/marketplace/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/mempool/arbitrage` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/mempool/live` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/mempool/miner-score` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/messages/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/messages/inbox` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/messages/sent` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/messages/thread/:userId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/messages/unread-count` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/mirror/public-stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/mirror/transmissions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/monetary-verification/receipts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/monetary-verification/receipts/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/monetary-verification/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/network/nodes` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/network/nodes/mine` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/nexus/dev/spec` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/nostr/dm-log` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/nostr/feed` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/nostr/global` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/nostr/my-npub` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/nostr/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/orbital-treasury` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/orbital-treasury/cost-preview` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/ordinals/registry` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/p2p/receipts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/passport` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/phonebook` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/physics/ghost-bands` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/physics/my` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/physics/squeezed` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/platform/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/portfolio/summary` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/profile/:username` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/profile/:username/credentials` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/profile/credentials/:id/download` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/psi-board/activity` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/psi-board/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/recordings` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/rune-swap/history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/rune-swap/rate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/rune/info` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/rune/my-mints` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/rune/my-stakes` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/safety/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/scheduled-posts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/secure-documents` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/secure-documents/:docId/download` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/secure-documents/:docId/read-quote` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/secure-documents/upload-url` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/settings/profile` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/social/agent` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/social/broadcasts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-bundles` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/audit-status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/channel/:psi` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/record/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/records` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/scan` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/search` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-db/text-search` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-workspace/video/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-workspace/video/:id/shares` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-workspace/video/:id/stream` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral-workspace/videos` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral/capacity` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral/channel-lookup` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral/constants` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral/health` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/spectral/my-canonical` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/stablecoin/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/staking/positions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/staking/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/streams/:streamId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/streams/:streamId/viewers` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/streams/live` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/streams/my` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/swap/history` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/swap/rate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/swap/stats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/telegram/video/:fileId/stream` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/telegram/video/:fileId/thumb` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/telegram/videos` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/telegram/webhook-info` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/tg-nostr/log` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/tg-nostr/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/transmission/reports` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/user/default-btc-address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/user/lightning-address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/users/:userId/online` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/verified-sats-staking` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/versions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/versions/:version` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wallet` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wallet/balance` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wallet/pin/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/agent/log` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/agent/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/bus/status` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/channel/directions/:agentId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/density` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/genesis` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/preview` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/protocol` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/registry` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/resolve` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/se/orthogonality` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/sectors` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/spectral-vector` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/user/:username` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnsp/wascii/table` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnusd/positions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wnusd/supply` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wsats/positions` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/admin/orders/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/btc-bridge/queue/:id/confirm` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/contracts/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/settings/profile` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/spectral-workspace/video/:id/visibility` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/streams/:streamId/settings` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/user/default-btc-address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/block-withdrawals` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/fix-ln-balance` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/founding-owner-gift` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/nostr/broadcast-whitepaper` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/nostr/sign-note` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/nostr/sign-whitepaper` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/reconcile-ledger` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/reset-password` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/wallet-lock/uncjuddy` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/admin/watched-wallets` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/agent-bus/dispatch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/agent-bus/emit` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/agent-bus/receive` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/agent-bus/send` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/airdrop/campaigns` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/airdrop/claim/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/analytics/telemetry-report/run` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/app/:slug/run` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/login` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/logout` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/nostr` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/nsec-login` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/recover` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/register` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/auth/wif-login` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/blockchain-auditor/config` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/blockchain-auditor/trigger` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/blockchain/mine` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/blockchain/transact` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/anchor` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/brc20/deploy` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/brc20/mint` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/brc20/transfer` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/inscribe-manual` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/inscribe/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/inscriptions/:key` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/names` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/processor/toggle` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/queue/trigger` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/runes/etch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/runes/inscribe-art` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc-bridge/runes/mint` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/broadcast` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/deposit/claim` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/deposit/register` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/scan-stakes` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/track-settlement` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/wnsp-btc/force-etch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/wnsp-btc/reset-etch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/btc/wnsp-wavelengthscript/force-etch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/build-catalogue` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/calls/initiate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/campaign/broadcast` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/campaign/donate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/campaign/fire` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/campaign/start` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/campaign/stop` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/community/apply` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/community/mint` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/constitution/amendments` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/contracts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/contracts/:id/deploy` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/contracts/:id/fund` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/crowdfund/fire-promo` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/crowdfund/zap-goal` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/czc/bind` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/czc/iterate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/czc/reset` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/czc/sync` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/czc/unbind` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/dev/message` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/dev/transpile` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/developer/verify-gate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/files/upload` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/fractal/inscribe` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/friends/accept` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/friends/reject` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/friends/request` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/governance/proposals` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/governance/proposals/:id/tally` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/governance/proposals/:id/vote` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/guide/ask` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/ide/transpile` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/k1/evolve` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/k1/reset` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/k1/simulator/inject` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/k1/simulator/reset` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/kernel/authority/check` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/kernel/events/emit` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/kernel/watchdog/scan` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/keys` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/labs/register` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/address-book` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/extend/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/get-invoices` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/invoice` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/invoice/recheck-pending` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/pay` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/queue/retry/:txId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/send-to-ln-address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/send` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/stake` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/swap/to-nxt` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/swap/to-sats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/sync-blink-balance` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/tip` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/unstake/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/verified-pay` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/verified-payments/:id/:action` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lightning/withdraw-to-btc` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lp/add` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lp/remove` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/lp/swap` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/marketplace/buy/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/marketplace/cancel/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/marketplace/list` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/marketplace/psbt/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/messages/:id/decode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/messages/:id/read` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/messages/send` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/network/nodes/:nodeKey/beacon` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/network/nodes/register` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/nexus/dev/build` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/nexus/dev/encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/nostr/bot-session` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/nostr/broadcast` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/nostr/link-npub` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/nostr/publish` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/p2p/receipt` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/passport/broadcast` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/pipeline/step2` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/profile/credentials` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/quest/submit` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune-swap/nxt-to-rune` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune-swap/rune-to-nxt` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune-swap/rune-to-sats` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune-swap/sats-to-rune` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune/claim/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune/mint` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune/stake` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/rune/unstake/:id` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/scheduled-posts` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/scheduled-posts/:id/fire-now` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/secure-documents` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/secure-documents/:docId/read` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/secure-documents/:docId/verify` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/settings/password` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/social/queue/:videoId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/social/retry/:broadcastId` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-bundles/:id/unwrap` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-bundles/create` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-db/audit-backfill` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-db/audit-mine` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-db/encode-preview` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-db/store-file` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-db/store` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-workspace/video` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral-workspace/video/:id/shares` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral/char-to-wavelength` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral/encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral/register-canonical` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/spectral/wavelength-to-frequency` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/staking/claim` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/staking/stake` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/staking/unstake` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/call-invitation` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/end` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/heartbeat` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/join` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/leave` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/recordings` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/streams/:streamId/start` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/swap/fb-to-nxt` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/swap/nxt-to-fb` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/telegram/setup-webhook` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/telegram/webhook` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/tg-nostr/start` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/tg-nostr/stop` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/tg-nostr/sync` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/transmission/report` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/transmit/ordinal` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/verified-sats-staking` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wallet/pin/set` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wallet/pin/verify` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wallet/transfer` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/agent/allocate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/agent/dispatch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/agent/map` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/agent/release` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/agent/schedule` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/auto-register-me` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/bus/dispatch` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/bus/receive` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/bus/send` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/ce/char` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/ce/encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/density` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/quanta/oscillate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/register` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/se/encode` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/se/simulate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/se/wavelength` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/sop/negotiate` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/spectral-vector` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/transmit` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnsp/wascii/lookup` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnusd/backfill` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnusd/mint` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wnusd/redeem` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wsats/mint` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wsats/redeem` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/admin/wnsp-io-address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/user/admin-btc-wallet` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/user/lightning-address` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `/api/spectral-db` | `server/routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/v1/check` | `server/safety/authority-app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/v1/events` | `server/safety/authority-app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/v1/status` | `server/safety/authority-app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/safety/authority-app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/safety/authority-app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/safety/authority-app.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/service-fees/quote` | `server/service-fees.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/social-broadcast.browser.fixture.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/p2p/files/settings` | `server/social-broadcast.browser.fixture.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/social-broadcast.browser.fixture.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/apple-app-site-association` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/assetlinks.json` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/.well-known/security.txt` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/llms.txt` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/robots.txt` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/sitemap.xml` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `*` | `server/static.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/vite.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `*` | `server/vite.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wallet-wave-handler.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wave-agreements.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/wave-vault/:id` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/wave-vault/:id/grants/:userId` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/wave-vault/:id/upgrade/:replacementId` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/wave-vault/device-links/:linkId` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| DELETE | `/api/wave-vault/pq-bundle` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wave-vault` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wave-vault/:id/content` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wave-vault/:id/grants` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wave-vault/device-links/:linkId` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wave-vault/pq-bundle/lookup` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PATCH | `/api/wave-vault/:id` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/:id/grants` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/:id/grants/:userId/complete` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/:id/upgrade` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/:id/upgrade/:replacementId/commit` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/device-links` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/device-links/:linkId/collect` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/device-links/:linkId/confirm` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/device-links/:linkId/deliver` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/device-links/:linkId/join` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wave-vault/pq-bundle` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/wave-vault/:id/content` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `/api/wave-vault/:id/upgrade/:replacementId/content` | `server/wave-vault-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/owned-builds` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| PUT | `(dynamic path or middleware — review pending)` | `server/wls-build-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-apps` | `server/wls-builder-apps.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-apps/mine` | `server/wls-builder-apps.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-apps` | `server/wls-builder-apps.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-apps/:id/archive` | `server/wls-builder-apps.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-apps/:id/record-payment` | `server/wls-builder-apps.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-channel-lab-route.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-contract-signatures.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-contract-signatures.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/explorer/contract-signatures` | `server/wls-contract-signatures.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-contract-signatures.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-proofs` | `server/wls-document-proofs.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-proofs/lookup/:sha256` | `server/wls-document-proofs.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-proofs/mine` | `server/wls-document-proofs.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-proofs` | `server/wls-document-proofs.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-file-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-mirrors` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-mirrors/mine` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `/api/wls-mirrors/release-cosigns` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-mirrors` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-mirrors/:id/record-bounty` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-mirrors/:id/retire` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `/api/wls-mirrors/release-cosigns` | `server/wls-mirror-directory.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| GET | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| POST | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |
| USE | `(dynamic path or middleware — review pending)` | `server/wls-offline-routes.ts` | Source boundary reviewed with explicit evidence gaps; see registration-review download |

## Other named application surfaces

| Surface | Current coverage |
| --- | --- |
| WLS Verifier `/wls-verifier/` | Initial component review above; separate app, distribution gates remain |
| API Server | Literal registration census above; jobs, outbound calls and effective mounts need review |
| NexusOS Offline Sharing native app | Retained code; Bluetooth work stopped, no new device evidence |
| Canvas / mockup sandbox | Development-only design surface; semantic and permission review pending |

## Maintaining this inventory

Run `npm run check:development-record` for inventory/source drift and disclosure parity. Run `npm run test:browser-wls-inventory` against the running development preview for public-page details, keyboard access, downloads, narrow layouts and enlarged text. For the actual disclosure component without starting the application shell, database, storage probes or background publishers, use `node scripts/test-browser-wls-inventory.mjs --isolated`; this is not full-page or deployed-route verification. After reviewing source drift, `node scripts/wls-inventory.mjs --capture` refreshes only the source census/fingerprints, review associations and generated Markdown; it does not approve any behavior or close gaps. Update the shared component/capability record and increment the inventory revision for a substantive future review. Do not replace dated evidence or infer production deployment from a source check.
