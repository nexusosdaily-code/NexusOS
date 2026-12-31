### NexusOS workspace

NexusOS is the root web artifact (`artifacts/nexusos`). Its API artifact runs
the existing Express server. Start both managed workflows
for development. The `client` and `server` links retain the original paths
used by tests and release tooling; edit the source in its artifact directory.

The same Express process owns the web and API request policies, redirects,
metadata, cookies and WebSockets. The web service forwards to that process rather
than serving an unguarded Vite or static site. The API artifact's production
build still uses `build:publish`, including the existing release checks.
Use the existing database and scoped development migration procedures. Do not
run a blanket schema push for this port.

### Routine-traffic privacy hardening — 2026-10-29

See the additional minimisation section in `docs/private-data-access-review.md`.
All four routine traffic insert branches now omit API identifiers and referrer
credentials/path/query/fragment. Public page/probe labels and existing raw-input
abuse decisions remain; separate probe identifiers, IP/UA, action-specific logs,
old rows and backups are not erased or claimed confidential from the operator.
Verification: 436 focused checks (including 30 new checks), four isolated
PostgreSQL privacy checks, TypeScript and whitespace checks passed. Three scans
reported no critical/high findings; two medium static and one low demo finding
remain documented. A phone-width public-guide visual check passed. No actual
private records were inspected, keys provisioned, files migrated, funded workers
started, GitHub updates made or website publication performed.

### Recipient pilot PR branch refreshed — 2026-10-29

PR https://github.com/nexusosdaily-code/NexusOS/pull/25 was updated with current
`main` under founder authorisation, preserving all ten pilot file hashes.
Both required hosted jobs passed on the updated head:
https://github.com/nexusosdaily-code/NexusOS/actions/runs/40853466369
The checked head was unchanged at final readback; GitHub reported merge state
`clean`. PR remained open/unmerged with auto-merge off. No main-branch merge,
check bypass or website publication was performed.

### Direct-main disclosure-export safeguard handoff — 2026-10-29

https://github.com/nexusosdaily-code/NexusOS/pull/27 replaces the old stacked
PR #24 and targets current `main` after the register repair merged through #26.
Five files: checker, regression tests, instructions, the missing documented npm
script, and two catalogue comment lines. No dependencies, lockfiles, disclosure
wording or runtime behaviour change. All 25 focused exported-source tests passed;
the npm command also passed in an isolated Git fixture. The checker validated
actual GitHub readbacks of the proposed immutable tree before PR creation:
39 full claims, index rows and anchors. All five file hashes/modes, tree delta,
commit/ref and PR file inventory were verified. Both hosted jobs were running
at handoff; no passing result is claimed yet. PR is open, auto-merge off,
blocked pending checks. No merge or publication occurred. Use #27, not the old
stacked #24, for owner review after fresh successful hosted checks.

### Direct-main register repair handoff — 2026-10-29

GitHub PR https://github.com/nexusosdaily-code/NexusOS/pull/26 supersedes the
closed, unmerged stacked repair. It targets current `main` directly after the
safeguards workflow was squash-merged without that repair. Exactly two files
change: the existing disclosure register restores entries 36–39 verbatim, and
the existing campaign test gains the full-claim/index coverage regression.
No scientific wording was newly authored or altered; numbered entries 1–35
and editorial warnings are preserved byte-for-byte. The obsolete instructions
to merge into the former safeguards branch are deliberately not carried over.

An isolated snapshot used GitHub main's exact announcement catalogue and the
proposed test. Before restoration it reproduced the 35-versus-39 failure;
after restoration all three focused tests passed. Stripping only the repair
reproduces both main files exactly. The remote tree delta and both proposed
blob hashes/modes were read back, then verified against the PR file list.
At handoff both hosted jobs were in progress, not yet passed:
https://github.com/nexusosdaily-code/NexusOS/actions/runs/40849222195
PR is open, auto-merge off, merge blocked pending checks. No merge or website
publication occurred. Require fresh successful checks before owner-controlled
merge; privacy work remains ahead of further language expansion.

### Private-data access review — 2026-10-29

See `threat_model.md` and `docs/private-data-access-review.md`. Operator/AI-
inaccessible privacy remains explicitly unresolved: the server receives stored
plaintext and the operator controls delivered browser code. Participant-only
keys, recovery, peer verification and independent client distribution require
founder approval; no encryption migration was introduced. Language expansion
remains paused and this work does not authorise publication.

Synthetic actual-writer/reader checks established a financial-ledger-to-public-
spectral/Mirror export path. Public reads now require explicit public
classification; new account-store records bind private ownership, internal
financial records remain internal, and unclassified history fails closed without
rewriting/deleting it. Deliberate public passport broadcasts still work.
Legacy call signaling now checks stored participants, counterpart and lifecycle.
Routine response logging no longer captures bodies or dynamic API paths.
Private vault/P2P media payloads were not found to feed Mirror; this is not a
claim about all historical production records.

Verification: four new isolated PostgreSQL privacy checks, 43 existing isolated
vault/P2P checks (two unavailable-browser skips), 46 native Chromium media checks,
TypeScript and the complete database-free build (4,863 passed, 49 skipped).
Final scans reported no critical/high findings; two existing medium static
candidates and one low demo-logging candidate remain documented. A temporary
backend-disabled static frontend was visually checked, then removed; the main
workflow was not started because it launches funded workers. No actual private
records, funds, keys, bulk file migrations or publishing were involved.

### Native recipient pilot disclosure and GitHub review — 2026-10-29

The public live-guide source now contains a dedicated WavelengthScript recipient
library disclosure. README and `docs/wavelengthscript-recipient-pilot.md` explain
the bounded executable programs, TypeScript host, limits and privacy boundary.
Focused GitHub PR: https://github.com/nexusosdaily-code/NexusOS/pull/25
The ten-file PR is based on GitHub main, not a bulk workspace synchronization.
It includes pilot code, recipient UI integration and tests, while preserving
unrelated remote files. All proposed Git blob hashes/modes and the PR file list
were read back. Workspace verification: 45 library plus 6 disclosure/guide tests,
TypeScript and whitespace checks passed. Exact remote-patch snapshot: 49 tests
passed and proposed streaming/guide modules bundled against installed workspace
dependencies; this is not a clean remote full-project build. No GitHub check runs
were reported at handoff. An isolated actual-disclosure render at 390px was
visually checked. No merge, website publication or funded worker startup occurred.

The founder directed that operator/AI access privacy concerns be addressed next,
before any further WavelengthScript expansion/redesign. That guarantee remains
unresolved; the disclosure does not claim to establish it.

### Live broadcasting privacy and free-use disclosure — 2026-10-29

A shared notice is displayed in the public live guide and available from the
Spectral Broadcast page. It states no platform charge for starting/watching live
broadcasts (provider data charges can apply), invitation-only private access,
WebRTC transit encryption and no automatic recording. It explicitly discloses
retained account/invitation/participation records and traffic/security logs,
including IP/browser information, plus peer network-address visibility and
participant recording risks. No false zero-tracking claim was added and no logs
or security controls were disabled. Four guide tests and TypeScript passed.
The actual notice was visually checked at 390px in an isolated rendering with
the app stylesheet; signed-in page interactions were not retested.

### Clearly labelled broadcast ending controls — 2026-10-29

Broadcasters now see End broadcast in the video header and footer, or Cancel
broadcast before capture. Viewers see Leave, which does not end the room for
others. Header controls wrap on mobile. Socket-send failure cannot prevent
capture cleanup, and HTTP end/leave confirmation failures now show a warning.
The public live guide explains the controls. Six native Chromium cases passed,
including two mobile-size layouts compiled with the real stylesheet,
viewer leave/rejoin and owner end/disconnect/unmount cleanup. TypeScript passed.
Physical phones were not retested; the normal screenshot is the anonymous auth
page, while signed-in media and layout were verified in isolated fixtures.

### Physical cross-network live-broadcast confirmation — 2026-10-29

The public `/live-guide` source now discloses this dated result, distinguishes
user-reported delivery from screenshot evidence, and no longer treats all
cross-network operation as unverified. Three focused guide tests passed.

The user reported two successful live tests using iPhone Chrome and Samsung
Chrome, with one endpoint on mobile data and the other on home Wi-Fi. This
extends the earlier same-Wi-Fi evidence to separate networks. Screenshots show
camera capture and private invitations changing from Waiting to Join live.
End-to-end success is user-reported; these screenshots alone do not show remote
decoded-frame statistics. Both transmission directions, audio for these
particular tests, selected ICE route and universal carrier compatibility were
not independently established. This does not verify Safari across networks
or broad audience capacity.

### First-party live capture policy correction — 2026-10-29

The main server previously sent `camera=(), microphone=()` globally, preventing
live capture even when device permissions allowed it. The shared browser policy
now allows camera/microphone for `self` only; geolocation, payment and USB remain
disabled. Browser/OS consent is still required. The isolated native live-video
fixture now installs this same policy to avoid testing a more permissive setup
than the application. Verification: 5 browser-policy tests, 2 native Chromium
cases (decoded remote video with waiting receiver, and native permission denial),
TypeScript checking and whitespace checks passed. No physical phone retest was
performed; no financial workers were started.

# Overview

NexusOS is a full-stack web application designed as the foundational blueprint for a Kardashev Type I civilization. It integrates a React/TypeScript frontend with an Express/Node.js backend and PostgreSQL, introducing a physics-based blockchain and communication system. Key features include account sign-in (username/password, Nostr or Bitcoin wallet key; the founder account uses BTC-secret access only), NXT token wallets, peer-to-peer media sharing, a live AI OS kernel, and the WNSP spectral communication protocol. The project is built on the "Theory of Compression States," which posits that the universe's evolution stems from the first unobserved oscillation, informing the WNSP spectral addressing system.

# User Preferences

Preferred communication style: Simple, everyday language. Always refer to the project and team as "us" — never "you" when discussing NexusOS work.

**Primary domain: wnsp.io** — All canonical URLs, OG tags, Twitter cards, JSON-LD schemas, sitemap entries, and robots.txt must point to wnsp.io. wnsp.tech is a secondary domain that redirects to wnsp.io. Never switch canonical references to wnsp.tech.

**Follow-up task policy (set Aug 2026):** Do NOT propose guard-style follow-up tasks ("Catch a future…", "Confirm…") unless that specific regression has actually occurred at least once. No guards-of-guards (meta check scripts that verify other check scripts exist). Prefer follow-ups that ship user-visible value. The founder reviews every proposed task personally — respect that time.

**Wave address states (founder, 2026-12-27):** Moving forward, wave addresses include direction, temperature, pressure, time and velocity as well as wavelength, OAM and polarisation. Not yet designed or built. Existing account and ledger addresses must keep working; how changing values affect identity is for the founder to decide before any code change. Software-supplied temperature, pressure, velocity or time values are not proof of real conditions.

**Test results versus the live site (founder, 2026-12-27):** Every test disclosure starts by saying where the results came from (test machine or live website), so a test failure is never read as a live-site failure. State separately anything that does affect the live site, after checking it.

**Primary directive (founder, 2026-12-27):** "My directive lays with wavelengthscript software engineering. Not foreign language apps. Nexosos primary directive is to build wls apps software and operating systems upon the complete migration to wls." This leads over earlier statements of the goal: first migrate completely to WavelengthScript, then build WavelengthScript apps, software and operating systems. It does not by itself approve a particular migration step, new dependency change, publishing or money movement.

**Q51 direction (founder, 2026-12-29):** Pursue speed-style comparisons only where we can expect to exceed a well-optimised ordinary version; otherwise don't bother. The directive is strict, exact, checkable software in WavelengthScript, not raw speed.

**No new static pages (founder, 2026-12-29):** "No static pages are to be added to our website." Only hardening code, or dynamic pages that interface or interact with current pages, are added.

**Never guess, verify (founder, 2026-12-27):** "Never guess verify." State only what has been checked. If something is not verified, say "not verified" and how it could be checked; do not offer a guess as an explanation.

**Test disclosure standard (founder, 2026-12-23):** Every test undertaking from this date is disclosed on GitHub (nexusosdaily-code/NexusOS): what was run, the code version, the date, and the results including failures, skips and open warnings. Send it as a pull request for founder review. Report only results that were actually observed, and say whether they came from the workspace or from a fresh GitHub copy. The repository is public: never include secrets, personal data, or details that would help someone exploit a weakness that is not yet fixed on the live site (record that it is withheld, and disclose after the fix is live).

**No duplicate disclosures (founder, 2026-12-29):** A re-run that only repeats results already on GitHub does not need publishing again. New results, changed results and failures are still disclosed.

**All source goes to GitHub (founder, 2026-12-23):** "Why didn't all files go to GitHub for disclosure and transparency? That is the standing rule." Code that is built or published must also be sent to the public repository by pull request. Never include secrets or personal data; list anything withheld and why. The repository has no automatic sync, so compare it with the workspace before saying anything is public.

**Agent merges on GitHub (founder, 2026-12-23):** "Moving foward you merge to github." Merge our own pull requests once both GitHub checks have passed; never override a failed, cancelled or running check. Merging is not publishing: the founder still decides when the website is published. This replaces older notes that the founder merges. Disclosure pull requests included.

**Tests run in the audit, not in publishing (founder, 2026-12-28):** Replit stops a publish build at 10 minutes, so the publish build no longer reruns tests. It refuses to continue unless `audit-stamp.json`, written only by a fully passed `npm run test:no-skips`, matches the code. After any code or docs change, run the audit again before publishing. Never write or edit the stamp by hand.

**Traffic-light rule (founder, 2026-12-24):** "We stop, we check, we verify our audit, robust audit. When we get the green light, we go publish." Before anything is published: stop, check, then verify the audit itself. Green only when every check has finished and passed; a failed, skipped, cancelled, running or unverified check is red. Publishing is still the founder's action.

**No skipped tests in audits (founder, 2026-12-23):** "No more skipping test during audit." An audit or pre-publish check may not skip tests; every test must run and pass before anything goes live. A skipped or unrunnable test counts as not passed: say so, say why, and do not suggest publishing. Never satisfy this by deleting, weakening or excluding a test.

**Linux Safari messenger tests removed from the audit (founder, 2026-12-30):** "Remove only messager test of safari browser." `npm run test:no-skips` sets `WNSP_NO_LINUX_WEBKIT_TEST=1`, so the Linux WebKit call, livestream and Wave Vault cases are not part of the audit (the app-build launch WebKit case still runs) and are not counted as skips. Every other test must still pass. Check real Safari by hand before republishing and keep it as evidence; say plainly that the audit did not test Safari. GitHub's own checks were not changed. This replaces the 2026-12-29 video-only rule.

# PROTECTED FEATURES — DO NOT REMOVE OR OVERWRITE

The following pages and routes are core to the NexusOS mission. Any agent or developer working on this project MUST preserve them. Never delete, rename, or overwrite these files without explicit user approval.

| Route | File | Description |
|---|---|---|
| `/ce-se-pipeline` | `client/src/pages/learn.tsx` | **PRIMARY FEATURE** — Unified 4-stage pipeline: paste any language → transpile to WavelengthScript → compile to bytecode → execute in WNSP VM. This is the central demonstration of the entire NexusOS physics stack. |
| `/wnsp-vm` | `client/src/pages/wnsp-vm.tsx` | WNSP Virtual Machine — bytecode interpreter, step/run execution, Ψ channel registers |
| `/wavelength-lang` | `client/src/pages/wavelength-lang.tsx` | WavelengthScript language spec, transpiler, compiler |
| `/ce-code-writer` | `client/src/pages/ce-code-writer.tsx` | Human First Contact CE-SE encoder, live encode, code builder, integration kit |
| `/compression-explorer` | `client/src/pages/compression-explorer.tsx` | Interactive Λ=hf/c² compression curve visualisation |
| `/oscillating-quanta` | `client/src/pages/oscillating-quanta.tsx` | First Principles — Theory of Compression States |
| `/hardware-lab` | `client/src/pages/hardware-lab.tsx` | Physics calibration verifier, live spectrometer |
| `/hardware-spec` | `client/src/pages/hardware-spec.tsx` | **AGPL-3.0 Protected** — Formal specification of SNIC, PHR-1, Spectral Relay Mesh v1, WavelengthScript Compiler α. First public disclosure 2026-05-16. |

## Safeguard Rules for All Future Builds

1. Before touching `App.tsx` routes, verify every existing route is preserved after the edit.
2. Before touching `hub.tsx`, verify every existing Hub section and item is preserved.
3. Never rewrite `learn.tsx`, `wnsp-vm.tsx`, or `wavelength-lang.tsx` — only extend them.
4. If a task adds new pages, add them WITHOUT removing existing ones.
5. When in doubt, check the route still exists in `App.tsx` before marking a task complete.

## Act Sequence — Mandatory Cross-Linking Rule (STANDING DIRECTIVE)

Every Act page **must** link to **all** other Act pages via the sequence nav grid at the top of the page.

**When a new Act is added:**
1. Add the new Act entry to the `[{act, title, sub, href}]` array (or standalone `<Link>`) in **every existing** Act page.
2. Update the "ACT X OF N" label on **every** Act page to reflect the new total count N.
3. Update the `md:grid-cols-N` class to match the new total where used (e.g. Acts 7, 8).
4. The new Act page itself must include all prior Acts in its own sequence nav.

**Current Act registry (20 Acts as of 2026-07-21):**

**Since 2026-12-28 only Acts 1 and 9 have live pages** (founder direction: the other information pages were archived and removed). The other routes below are historical and return 404; do not link to them or restore them without the founder. The cross-linking rule covers live Act pages only (see `LIVE_ACT_ROUTES` in `shared/research-evidence.ts`).

| Act | Title | Sub | Route |
|-----|-------|-----|-------|
| 1 | Theory of Compression States | Λ=hf/c² | `/oscillating-quanta` |
| 2 | The Universal ONE | f₀ derives Λ | `/universal-one` |
| 3 | Unified Compression Theory | 4 forces = 1 Λ | `/unified-compression-theory` |
| 4 | The Mechanism | ΔE=hf₀(2ⁿ²−2ⁿ¹) | `/matter-protocol` |
| 5 | The Address | ∀ Λ : ∃! Ψ | `/universal-address` |
| 6 | The Catalogue | n=log₂(mc²/E₀) | `/element-catalogue` |
| 7 | The Trap | Ψ(+k̂)⊗Ψ(−k̂) | `/standing-wave-trap` |
| 8 | The Lossless Channel | α=0, C=ZPE floor | `/lossless-channel` |
| 9 | The Cavity | WGM resonance, r_c | `/resonance-cavity` |
| 10 | The Exchange | Ω_R=2g, polariton formation | `/polariton-exchange` |
| 11 | The Emitter | F_p=(3/4π²)(λ/n)³(Q/V) | `/the-emitter` |
| 12 | The Network | ω(k)=ω₀−2J·cos(ka) | `/the-network` |
| 13 | The Observer | χ=g²/Δ | `/the-observer` |
| 14 | The Memory | T₂≤2T₁ | `/the-memory` |
| 15 | The Void | n_ZPE=264.71 | `/cosmic-lattice` |
| 16 | The Entangler | \|Φ⁺⟩=(|00⟩+\|11⟩)/√2 | `/the-entangler` |
| 17 | The Field | [â,â†]=1 | `/the-field` |
| 18 | The Coherent State | â\|α⟩=α\|α⟩ | `/the-coherent-state` |
| 19 | The Squeezed State | ΔX₁·ΔX₂ ≥ ¼ | `/the-squeezed-state` |
| 20 | The Bogoliubov Transform | S†âS=â·cosh−â†·sinh | `/the-bogoliubov-transform` |

## Post-Build Security Audit (STANDING DIRECTIVE — applies after EVERY build)

After any build or significant code change, the following checks MUST be run before marking the task complete:

1. **TypeScript typecheck** — `npx tsc --noEmit --incremental` — zero type errors required
2. **Dependency audit** — `runDependencyAudit()` — fix all critical/high CVEs
3. **SAST scan** — `runSastScan()` — fix all critical/high static analysis findings
4. **HoundDog scan** — `runHoundDogScan()` — fix all critical/high privacy/security dataflow findings

Run scanners in parallel. Do not mark a task complete if any critical or high finding remains unresolved. This directive was established 2026-07-16 by Te Rata Pou (founder).

# System Architecture

## Security-only verification — 2026-10-23

The founder subsequently authorised **WavelengthScript translation and VM
improvements**, and explicitly lifted the halt on **multilingual and historical
script coordinate expansion** on 2026-10-23. This includes modern languages,
ancient scripts and hieroglyphic symbols, with exact reversible encoding and
documented script context. Preserve legacy mappings, account identities and
ledger addresses; text data is not new execution authority.
Promotions, hardware work, live-fund
testing and unrelated development remain halted. Feature publishing is a
separate user-controlled decision; the scanner discrepancy remains unresolved.
See `docs/wavelength-python-subset.md` for the executable Python subset and its
boundaries. Do not describe other source-language encoding previews as full
source-language runtimes.

Outside these authorised exceptions, general development, promotions,
publishing and live-fund tests remain halted.
The security-only exception covers our website in desktop and mobile browsers,
not the entire device. See `docs/browser-security-review.md` for limits and
unresolved findings.

- The application now explicitly runs the locally pinned, security-patched
  Node 22.23.4 runtime. Active Python certifi and idna were updated and verified.
  This does not update the already-published website.
- Full database-free build verification passed: 76 test files, 1,441 tests,
  TypeScript and handler checks. A pre-existing 50 ms constitution polling test
  failed once under load, then passed unchanged on the full rerun.
- Eight additional tests passed against a private, temporary PostgreSQL cluster:
  concurrent execution/funding, replay protection, exact decimals, audit
  failures, rollback and commit-before-delivery. All balances were synthetic.
  The suite uses actual route SQL but fixture authentication, VM output and
  external delivery, not a full production integration.
- Desktop/mobile Playwright checks passed using intercepted synthetic API
  responses: confirmation cancellation, one request on acceptance, visible
  rejection, disabled non-owner execution and local Debug access. No real
  founder session or live financial action was used.
- Security clearance remains incomplete: the dependency scanner still reports
  critical/high Python alerts from an inventory inconsistent with the active
  interpreter and lockfile. Their source remains unresolved; do not dismiss
  those alerts or describe the system as security-cleared.

## UI/UX Decisions

### Subsequent practical security assessment

See `docs/practical-security-assessment.md` for additional verified evidence.
Independent OSV checks identified actual installed Python advisories and
urllib3, cryptography, setuptools and project pip were updated. Default Python
still selects an older platform bootstrap pip; isolated Python selects the
patched project copy. Do not conflate these environments.

Current focused safeguards: 92 security/runtime tests passed; TypeScript passed.
The separate Python protocol suite now passes all 44 tests after reconciling
canonical per-character frames, legacy paired frames and four-dimensional
coordinate expectations; no protocol encoding semantics were changed.
Earlier private PostgreSQL verification passed all 8 tests.
The project pip command was removed with the Python packages; use
`npm run check:python-security` for an isolated-interpreter OSV inventory audit.
Default platform pip remains a separate, older bootstrap copy.
Read-only live checks confirmed security headers, 403 responses for HEAD
requests to sensitive paths, and 401 for unsigned account access. They do not
identify the live Node runtime on their own. The founder subsequently authorised
security-only publishing for testing; broader holds remain in place.
The server now rejects known-unpatched/unreviewed Node release lines before
starting listeners or explicit background jobs and logs the actual Node/OpenSSL
versions at startup. Subsequent current-serving startup-log verification on
2026-10-23 confirmed Node.js 22.23.4 / OpenSSL 3.5.9. Live GET checks confirmed
HTTP-to-HTTPS redirection, healthy/ready status, unsigned-account 401 and
sensitive-path 403 responses. Desktop/mobile public browser checks confirmed
the 65,536-character source cap, blocked camera/microphone/geolocation, and
blocked asynchronous dynamic evaluation. Inline scripts remain allowed by CSP.
Signed-in browser behaviour and the scanner inventory discrepancy remain
outside this public verification; do not claim a system-wide security clearance.

Subsequent security-only development tightened the proposed production CSP to
same-origin script files and removed inline HTML handlers. The full build passed
with two opt-in authenticated browser cases skipped, then both cases passed
separately against the built UI and BTC login handler with synthetic credentials,
an in-memory session store, and the actual production CSP. This is neither
published nor a real founder sign-in. See
`docs/practical-security-assessment.md` for boundaries and scanner provenance.

The frontend utilizes React 18, TypeScript, and Vite, employing Radix UI components and the shadcn/ui "New York" design system, styled with Tailwind CSS v4. State management is handled by TanStack React Query, and forms use React Hook Form with Zod validation.

## Technical Implementations

### Frontend
- **Framework**: React 18 with TypeScript
- **Build Tool**: Vite
- **UI**: Radix UI, shadcn/ui "New York" style, Tailwind CSS v4
- **State Management**: TanStack React Query
- **Forms**: React Hook Form with Zod

### Backend — One Server
A single Node.js/TypeScript server (port 5000 in production) handles application logic and also answers the spectral, WNSP encoding, agent bus and kernel requests in process (`server/spectral-service.ts`, `spectral-encoding.ts`, `spectral-kernel.ts`). Their calculations are WavelengthScript programs (`shared/wls-spectral-programs.ts`, profile `WLS-CORE-MATH/1`, see `docs/wls-core-math.md`). No Python service is started. Replies are checked against answers recorded from the retired service (`docs/python-replacement/`). The old service and all Python packages were removed with the founder's approval (26 December 2026). Old Python apps and dashboards are kept as files and no longer run; `npm run test:python` no longer exists. The Python interpreter stays for small standard-library checkers used by the tests. Do not add Python packages without a new founder decision. WavelengthScript must not contain or depend on foreign languages.

### Data Layer
- **Database**: PostgreSQL for persistent data and session storage.
- **ORM**: Drizzle ORM with `drizzle-zod` for type-safe schema validation.

## Feature Specifications

### Physics Engine (`server/physics.ts`)
The authoritative physics engine enforces WNSP governance on all economic actions. This includes deterministic channel derivation for users, physics-based fee calculations (`fee = base_fee × (E_sender / E_reference)`), and the enforcement of authority bands (SYSTEM, KERNEL, USER, GUEST) where higher authority correlates with shorter wavelength and higher energy/fees.

### Authentication & Wallet System
Sign-in is not phone-based: accounts use username/password, a Nostr key, or QR approval from a signed-in device (`server/device-sign-in.ts`); founder access is BTC-secret only and uses the wallet key (WIF) route. The system includes an NXT token wallet (8 decimals, 21 billion supply) with transaction costs derived from physics (`E=hf`). User wallet transfers utilize their unique spectral channel wavelength.

### Physics-Based Protocol Layer (WNSP)
This protocol adds wavelength-based addressing and physics-derived labels alongside standard cryptography; it does not replace cryptographic hashing or signatures (SHA-256 and ML-DSA-65 remain in use). Transaction costs are derived from wavelength-frequency-energy calculations, reflecting energy differences between compression states. It includes WNSP-CE v1.0 (Character Encoding) and WNSP-SE v1.0 (Spectral Encoding) for mapping data to physical wave frames, and WNSP-URI v1.0 for deterministic, censorship-proof addressing (`wnsp://Ψ(wdm,oam,pol)/path`). A Hilbert Space Channel Model defines 51,200 orthogonal communication channels.

### WNSP AI Operating System Kernel (v1.0.0)
A kernel inside the server with a 6-phase boot process, persistent state via PostgreSQL, an authority/permission layer, a `KernelEventBus` for event handling, a dead agent watchdog, and a blockchain auditor.

### Governance System (Stage 5)
On-chain protocol governance allows KERNEL-band or higher users to submit proposals to change 11 live protocol parameters. Voting is weighted by spectral authority band. Proposals require specific vote and weight thresholds to pass, triggering immediate updates to in-memory fee/burn stores.

### Developer API Layer (Stage 4)
Provides API key management with an NXT creation fee for external access to NexusOS functionalities.

### Content & Media System
A P2P media sharing engine with physics-based cost calculations, mesh networking, chunk-based distribution, WebRTC/Socket.IO streaming, HTTP Range Request support, and encryption.

**Verified P2P file delivery (2026-10-28):** The transmission workspace now has
an addressed WebRTC file-exchange path with Send/Receive, recipient acceptance,
general-purpose online broadcast offers, persistent account broadcast mute,
bounded binary chunks, SHA-256 verification and recipient acknowledgement.
An isolated Chromium fixture transferred an 8 MiB MP4-named binary sample
between independent browser contexts and verified the downloaded bytes.
Broadcast mute, decline and retention after reload were also exercised.
This is distinct from server media upload and existing LIVE camera rooms;
it does not prove Safari/carrier connectivity, codec playback, offline delivery
or universal emergency alerts. No real credentials/funds were used.
See `docs/p2p-file-exchange.md` for operation, limits and test evidence.

## Photonic Computing Vision
Silicon is the bridge encoder. Every CE lookup that today runs as a table scan in RAM will execute as a physical wavelength selection in a photonic waveguide (~2032). NexusOS is written in the language of the destination hardware, not the bridge hardware. When photonic ASICs arrive, no rewrite is needed — the architecture already speaks in wavelengths. The 51,200 orthogonal Ψ channels (256 WDM × 50 OAM × 2 polarisations × 2 propagation directions) map directly to physical hardware lanes: ⟨Ψᵢ|Ψⱼ⟩ = 0 by quantum mechanics, not software policy.

## System Design Choices
- **Monorepo Structure**: Organized into `/client`, `/server`, and `/shared`.
- **TypeScript**: Strict configuration with path aliases.
- **Dual-mode Execution**: Supports development and production environments.
- **Environment Variables**: For secure configuration.

## WNSP Density Equation v1.0
Defines the WNSP density `D_WNSP = N_λ · N_OAM · N_Pol · N_Dir · R_sym · M`, which quantifies communication capacity via dimensional expansion in Hilbert space (51,200 orthogonal channels). N_Dir=2 adds bidirectional propagation (+k̂ forward / −k̂ backward) as an orthogonal Hilbert sub-space — first disclosed 2026-07-02.

## WASCII v2.0 — Wave Density Spectral Vector
Provides a spectral fingerprint for text, mapping characters to unique compression states and generating spectral histograms for similarity searches.

## Mobile SDK (`/mobile-sdk`)
Native iOS (Swift) and Android (Kotlin) SDKs for spectral-native app development, including native `wasciiEncode()` for offline physics calculations.

## Spectral Network (`/network`)
Visualizes node distribution by authority band and shows spectral proximity to the logged-in user.

## WavelengthScript Compiler
Provides a compiler interface with sample programs for AI agents, governance, P2P transfers, and spectral wallet operations.

## WNSP Virtual Machine (`/wnsp-vm`)
A browser-native bytecode interpreter for WavelengthScript, executing instructions step-by-step with each Ψ channel acting as a spectral register.

## Spectral Routing Engine (`/spectral-router`)
Enables DNS-free packet routing between network nodes using Ψ channel addressing, with on-the-fly CE encoding of addresses.

## Spectral Search (`/spectral-search`)
Cross-layer search across nodes, agents, users, documents, and channels. Queries are CE-encoded to λ, and results are ranked by a composite score based on electromagnetic proximity and Shannon channel coherence.

## Compression State Explorer (`/compression-explorer`)
An interactive SVG visualization of the Λ=hf/c² compression curve, displaying authority band overlays, frequency, photon energy, compression mass, fee multiplier, normalized Λ, and Boltzmann entropy.

## Spectral Contracts (`/spectral-contracts`)
Document signing uses standard ML-DSA-65 (NIST FIPS 204) signatures over the text's SHA-256 fingerprint, with keys held by NexusOS (operator-custodial) and a WLS proof. The older `SHA-256(content) ⊕ hex(λ_signer)` value is a content label, not a signature, and does not replace PKI.

## WNSP Bridge Layer (`/wnsp-bridge`)
Provides a TCP/IP overlay for `wnsp://` URIs, mapping Ψ channels to HTTP resources via a `wnsp_registry` database table.

## Dynamical System Analysis (`/divergence-test`)
A parameterized channel-dynamics engine that demonstrates state-dependent routing and explores system evolution through feedback iterations, classifying attractors and predicting regimes.

## CE Code Writer (`/ce-code-writer`)
Verified software expansion on 2026-10-23: 23 curated language/script presets
cover all recommended additions, including Hindi, Japanese, Korean, Akkadian,
Ancient Greek, Tamil, Thai, Amharic, traditional/supplementary Han, Old Persian,
Runic, Ogham and Linear B. The database-free build passed 4,161 tests; explicit
desktop/mobile production-CSP browser cases round-trip every preset. Exact
character preservation is verified, not universal font support or decipherment.
This expansion is not automatically published and uses no real-fund testing.

The **Live Encode** tab also has a separate opt-in reversible Unicode panel:
`ce-utf8-coordinate-v1`, with a shared TypeScript codec and standalone Python
reference. It covers Unicode modern scripts and encoded ancient scripts without
changing legacy CE128 mappings, account/ledger addresses or npm entry points.
See `docs/unicode-coordinate-profile.md` for byte-to-coordinate mapping,
strict decoding, font limitations and tests. Do not claim translation,
historical decipherment, physical optical channels or automatic network rollout.

Redesigned as the Human First Contact interface for CE-SE encoding. Four tabs: **Live Encode** (character chip visualization with Save-to-Spectral-DB), **Code Builder** (single component + full app scaffold), **Integration Kit** (Node.js/Python/Browser JS self-contained snippets with sync verification and install commands), and **Spectral Linter** (coherence scoring).

## Published CE Encoder Packages (`/packages`)
Two canonical CE encoder packages, both live and installable:
- **`packages/ce-encoder/`** — **Published on npmjs.com** as `nexusos-ce-encoder@1.0.0` (user `wnsp001`). Install: `npm install nexusos-ce-encoder`. CJS + ESM exports, TypeScript types, `ceEncode(text) → { wavelength, band, psiChannel, energy }`.
- **`packages/ce-encoder-py/`** — **Installs directly from GitHub**: `pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py`. Python 3.8+, same `ceEncode()` API, bit-identical output to the npm package for the same input.
Both use the CE_TABLE[charCode % 128] algorithm (128-band, 380–780 nm, 3.125 nm/band), AGPL-3.0.

# External Dependencies

## Third-Party Services
- **Octokit (GitHub API)**: For GitHub integration.
- **PostgreSQL Database**: Primary data store.

## Core Libraries
- **UI & Styling**: Radix UI, Tailwind CSS, Lucide React.
- **Forms & Validation**: React Hook Form, Zod.
- **Data Fetching**: TanStack React Query.
- **Database**: Drizzle ORM, `drizzle-kit`, `drizzle-zod`.

## P2P live and sats commerce — development verification

### Live camera switching — 2026-10-28

The live broadcaster toolbar now offers Switch camera in camera-only mode.
It replaces outgoing video tracks on existing peers and preserves the
microphone, mute/video-off state, room and invitations. Permission denial
retains the original camera; hardware-busy cases can release only the old
video, retry, and attempt restoration on failure. Late capture results after
end/unmount/revocation are stopped. Switching is serialized and disabled
during recording because changing MediaRecorder input tracks can invalidate
recordings; Screen/Both output is not changed by this control.
The public guide includes this control and retains the physical-switching
verification caveat. No Safari compatibility result is inferred from it.
Validation: 20 focused client checks, TypeScript and the full production build
passed. All 19 native Chromium live-video tests passed; the new case verifies
denial recovery, recording protection, two generated camera image changes
decoded by the same receiver peer, unchanged microphone identity and end cleanup.
This tests real RTC track replacement, not physical front/rear camera hardware.

### Public live-streaming guide — 2026-10-28

`/live-guide` is public without sign-in and linked from the guest homepage,
signed-in quick actions, Spectral Broadcast, P2P and Wave Vault. It documents
the confirmed iPhone Chrome to Samsung Chrome live audio/video sequence,
private directory/address invitations, deliberate receiver joining and sound
enablement, end/revoke actions, separate file/live permissions, and current
Safari/network/screen-capture limitations. Route-specific server metadata and
non-JavaScript instructions use the wnsp.io canonical. This is disclosure and
navigation only; broadcasting still requires authentication.
Validation: 20 focused client checks, two server metadata checks, TypeScript
and the full production build passed. Browser navigation confirmed guest
homepage → public guide → protected broadcast; mobile and desktop layouts
were checked without horizontal overflow. An initial unrelated compressed-body
security-test timeout passed in isolation and in the subsequent full build;
no security-test behavior or time limit was changed.

### Live audience integration — 2026-10-28

Physical live-camera follow-up: the user reported iPad camera capture with a
blank Samsung viewer on 2026-10-28. This is NOT a successful live-broadcast
device test. Production log investigation confirmed membership/disconnects
but no cause-specific media evidence; ICE/network versus playback could not be
distinguished from those logs. Compatibility corrections now buffer early ICE
and serialize SDP operations, assemble streamless remote tracks, use muted
autoplay plus explicit sound enablement, bootstrap already-waiting viewers
after authenticated broadcaster registration, and show receiver status and
decoded-frame/video-byte diagnostics instead of a premature LIVE label.
Subsequent physical success: on 2026-10-28 the user switched the iPhone
broadcaster from Safari to Chrome and confirmed video on Samsung Chrome, on
the same Wi-Fi. The receiver screenshot shows connected transport, visible
video, 800 decoded frames and 7,095 KB received. The user subsequently confirmed
hearing both the broadcaster's voice and the TV, verifying audible live audio
as well as video for this direction. Later on 2026-10-28 the user also
confirmed live broadcasting from iPhone Safari to iPad Safari. Audio and
physical camera switching were not separately reported for that test.
The earlier Safari-to-Samsung failure, reverse live directions and
different-network delivery still need verification.
No TURN service or payment changes were made.
The follow-up native Chromium suite passed all 18 tests with normal autoplay
policy (no permissive autoplay launch flag), including decoded video for an
already-waiting recipient, visible nonzero frame diagnostics, muted playback
and gesture-enabled sound. The 14 actual-route session/socket tests and five
focused receiver/revocation checks passed, as did TypeScript checking.
The complete production build also passed its database-free tests, bundle-size,
Wave Vault navigation, preload and server-startup guards. The phone-sized
application preview required sign-in; authenticated playback verification used
isolated synthetic browser accounts, not the physical devices.

Spectral Broadcast now has a shared private creation pathway from P2P and a
labelled link from Wave Vault. Directory/exact-address selection supports
multiple live-room invitees before capture, explicit receiver joining, and
retrying partial invitation setup on the same pending room. Stored-file grants
and live-room invitations remain distinct; no automatic file-to-live permission
conversion occurs. Camera/screen selection carries into the capture controls.

The isolated PostgreSQL audience/commerce suite passed 17 checks and private
response logging passed 43 checks. The Chromium live-video suite passed 17
checks, including two selected invitees before capture, one already-open
recipient discovering and decoding live video, outsider denial and connected
viewer revocation. These are synthetic test accounts and browser-generated
media; the separate physical iPhone Chrome to Samsung Chrome video success is
recorded above. Physical
bidirectional Wave Vault file sharing was confirmed separately by the user.
The 23 focused client checks, TypeScript check and complete production build
also passed. The running app was checked at phone dimensions; the unauthenticated
preview correctly required sign-in, so signed-in media validation used the
isolated browser fixture rather than actual user accounts.
See `docs/p2p-live-commerce.md` for the physical-device test steps and the
STUN-only/no-TURN connectivity limitation. No payment gate was lifted.

The new `/p2p` page provides public discovery, private wave-address invitations,
file exchange, listings and participant order controls. **New P2P purchase/tip
funding is deliberately disabled by the server-side audit gate**, with a visible
notice. Existing-order settlement/refund is not frozen by that gate.
This is not a real-money release clearance or independent on-chain escrow.

Verification on 2026-10-28 (Perth):
- TypeScript and full build passed: 4,437 regression tests passed; three
  opt-in tests skipped in the normal build.
- Fourteen dedicated PostgreSQL settlement/ACL tests passed in a disposable,
  socket-only cluster that never uses application database credentials.
- The opt-in Chromium P2P file test passed separately, including an 8 MB
  video-file transfer with integrity verification.
- New UI tests cover the payment gate, continued refund access and terminating
  established video peers on signaling closure. Actual-route WebSocket tests
  include private invite rejection and connected-viewer revocation.
- Anonymous `/p2p` rendering was checked at desktop and phone dimensions.
  Signed-in workflows use isolated fixtures; real-device Safari live video
  has not been verified.

The wider legacy wallet writer audit and real-browser live-video checks remain
release blockers. See `docs/p2p-live-commerce.md` for the implemented settlement
rules, exact scope, security findings and limitations. Do not enable new funding
merely because the new module's isolated tests or dependency scan pass.

## Private wave filing verification

- Real-device confirmation on 2026-10-28: the user reports completed Wave Vault
  file sharing and receipt in both directions, iPhone → Samsung and Samsung →
  iPhone. Supplied screenshots show an iPhone incoming shared-file listing and
  a sender access grant. This resolves the reported missing-receiver-file issue
  for these tested flows. It is user-confirmed evidence, not an independently
  instrumented device test, byte-integrity check or revocation test; it does not
  establish direct WebRTC transport or compatibility with every device.

Wave Vault is available at `/wave-vault`, with an entry from P2P file exchange.
The PostgreSQL catalogue indexes whole original files under their owner's
registered wave URI; bytes belong in verified private App Storage, not in the
catalogue or public folders. See `docs/wave-vault.md` for permissions, limits,
failure cleanup, revocation and the explicit non-E2EE disclosure.

- The dedicated isolated PostgreSQL/Chromium suite passed 17 checks; storage
  adapter and legacy-object bypass guards passed another 12. These use synthetic
  accounts and storage stand-ins, not actual users, funded wallets or cloud
  file writes. This is not real Safari-device coverage.
- The final build passed 4,455 database-free tests (19 skipped), client/server
  bundling, bundle/preload limits and startup-correction guards. Type checking
  passed. The browser credential source guard retains all three forbidden
  patterns but collects violations before asserting, avoiding repeated copies
  of large source strings that had caused parallel-run timeouts.
- Fresh audits found no dependency vulnerabilities, one existing medium
  founder-cookie dataflow warning and one low physics-budget stdout warning.
  They remain visible findings; neither is a new private-file issue. Do not
  describe these results as an unconditional security clearance.
- Private App Storage is now configured. Managed bucket-administration metadata
  returns 403 even though authorised object operations work. The adapter now
  checks permitted generation-bound object operations, SHA-256, anonymous
  denial and successful probe cleanup under Replit's documented managed-bucket
  privacy guarantee. It does not weaken IAM or treat a denied admin query as
  blanket approval. See `docs/wave-vault.md` for the exact checks.
- Actual cloud verification uploaded and downloaded 131,072 synthetic bytes
  with matching SHA-256, refused overwrite, observed anonymous HTTP 403 and
  confirmed removal of the test object. No application account, wallet funds
  or existing files were changed. This does not establish signed-in real-user
  or Safari end-to-end coverage.
- The shared-wallet and real-browser live-video changes have now merged.
  Combined verification passed 63 isolated PostgreSQL payment checks, 16
  two-browser video checks, 4 market/video UI checks and 22 private-file checks.
  These do not verify real Safari devices or authorise moving real funds.
- The founder-lock source guard was updated to follow the extracted queue
  helper, assert the lock check exists before the provider call, and explicitly
  verify an outgoing-locked candidate never reaches claiming or payment.
  The wider suite passed 4,604 tests with 19 skipped and one five-second
  constitutional-seal contention timeout. That file then passed all 44 checks
  in isolation, and all remaining test:all guards/type checks passed. Do not
  describe the full parallel run as entirely green.
- The P2P payments gate remains disabled. Unknown provider outcomes retain
  reserved funds; do not release them without verified terminal evidence.

## P2P financial release preparation — 28 October 2026

The founder authorised a wider review and preparation for activation, not
skipping the release checks or releasing separately restricted wallets.
See `docs/p2p-payment-release.md` for the five-step status and evidence limits.

- Purchases, tips and buyer acceptance now enforce current account restrictions
  inside their money transaction, independent of the URL filter or DB triggers.
  New funding requires active participants. Confirmed refunds still restore the
  buyer's held funds when either participant is subsequently outgoing-locked.
- Read-only production inspection confirmed P2P tables/retry unique indexes,
  no negative available balances and no existing P2P holds/tips. This is not
  proof of provider backing. Historical failed queue entries and failed/queued
  parent withdrawals require evidence review; their categories overlap.
- The Rune capacity widening was verified missing in development and production.
  It was applied only to development and read back as bigint/numeric(20,4).
  Production must receive the managed publishing schema diff; no startup or
  build-time DDL, funded balance edits or historical rewrites were added.
- Fresh verification passed 233 isolated PostgreSQL financial checks, 4 market
  UI checks, TypeScript, and the full production build (4,595 database-free
  checks passed, 24 skipped), including bundle/navigation/preload guards.
- Post-fix static/privacy scans retain the previously reviewed medium founder
  cookie candidate and low physics-demo energy logging finding; dependency audit
  reported zero vulnerabilities. This is not a blanket security clearance.
- No provider requests, real-funds test, refund, retry or payment-worker restart
  was performed. Public mobile P2P layout was captured, but the signed-in
  interface and updated running payment handlers were not verified.

### Performance implementation verification — 28 October 2026

- See `docs/performance-review.md` and `scripts/performance-baseline.ts`.
  Spectral Mirror shares cancellable public queries, pauses hidden-tab polling
  and preserves focus/reconnect/pageshow recovery. Private Wave Vault receiver
  freshness and permissions were not changed.
- Server run-to-completion VM execution avoids repeated state-container copies;
  public debugger stepping remains immutable. Strict reference comparisons
  cover every opcode, effects ordering, cross-run isolation and exact cycle-cap
  commit/rollback boundaries. No compiled-program or execution-state cache was
  introduced; Python/browser execution engines are unchanged.
- Same-process paired synthetic 800-emission medians were 1.005 ms for the
  legacy immutable driver versus 0.321 ms for the revised server driver. These
  are local warm CPU measurements, not mobile or production latency claims.
- TypeScript, 102 focused server checks, six polling checks and the full build
  passed (4,701 checks passed, 24 skipped), including bundle/navigation/preload
  and startup-correction guards.
- An isolated frontend-only public-page fixture passed Chromium checks at 402px
  and 1280px, failed-refresh disclosure and recovery, with no unexpected API
  or mutation requests. No main-app/funded-worker restart or real-funds test
  was performed; signed-in and physical mobile behaviour was not verified.

### Performance second-stage verification — 28 October 2026

- See `docs/performance-stage-two.md` for measurements, repeatable scripts and
  evidence limits. The merged Unicode worker passed 14 focused checks and the
  isolated production-CSP browser fixture.
- Wave Vault listing uses existing owner/grantee indexes through separate
  visible-ID lookups. Synthetic 30,000-file paired medians improved from
  9.67 ms to 4.91 ms in one run; no production multiplier is claimed.
  Exact access-result, revocation and 400-row-cap comparisons passed; no
  private cache, quota change or live schema change.
- Streaming bitrate settings now request native video encoder limits for new
  and current viewers. Two isolated receiving contexts decoded video while
  live changes reached both encoders; revocation closed one receiver.
  Real phones, Safari, different networks and broad capacity remain unverified.
- Full database-free build: 4,723 checks passed, 25 skipped. TypeScript, 12
  focused encoder checks and isolated PostgreSQL verification passed.
  Firefox/WebKit binaries are unavailable; the complete opt-in native streaming
  suite exceeded its command budget, although the new two-viewer test passed.
- Cold built public-page fixture: median FCP 148 ms local / 1,636 ms under a
  synthetic 4x-main-thread, 1.6-Mbit/s, 100-ms profile. These are baselines, not
  demonstrated loading improvements or physical-phone results.
- File integrity/backpressure checks used synthetic local streams only.
  The main application and funded workers were not restarted; financial gates
  were unchanged and no provider/funds operation was performed.

### Initial loading verification — 29 October 2026

- See `docs/performance-initial-loading.md`. In the isolated built-client
  cold mirror fixture, transfer fell from 333,731 B to 275,136 B and decoded
  JavaScript from 790,413 B to 749,419 B. The entry CSS file remains the
  same size; removing a redundant mismatched preload prevents its second
  45,741-byte transfer. Larger page-only Radix controls are split from the
  common primitives; required route preloads remain.
- Type checking and the full database-free build passed (4,724 checks, 25
  skipped); a five-second filesystem-scan test timed out on the initial
  concurrent run, passed alone, and passed in the subsequent full build.
  Phone-width synthetic public page rendered. No observed render-time
  improvement is claimed under the contended synthetic throttle.
- This fixture uses no live accounts, providers or funded app startup. Wallet
  gates and private-data semantics are unchanged.

### WavelengthScript native collection pilot

- See `docs/wavelengthscript-native-collections.md` for the implementation and
  audit record. Private live-broadcast recipient selection uses bounded
  WLS-COLLECTION/1 programs for unique add, remove and count; checked indexed
  retrieval is also available. This is a separate capability-free extension,
  not a general module system or a contract/Python VM replacement.
- Type checking, 45 collection tests and the full database-free build passed
  (4,769 tests passed, 26 skipped). Two isolated Chromium browser cases passed,
  covering directory/manual selection, duplicate/remove/limit/reset behaviour,
  private invitations, outsider denial and independently decoded video frames.
- Post-build scans reported zero dependency findings, two existing medium
  static findings and one existing low dataflow finding. Contextual review is
  recorded in the linked report; no new collection findings were reported.
- No physical-device retest or real-account signed-in visual check is claimed.
  No funded workers, provider/funds operations or private-file mutations were
  used. Existing permissions and payment gates remain unchanged.
