# Development Disclosures & Scope Archive

> Retained text from earlier versions of the README. Some of it is out of date; the [README](../README.md) is current.

> Verbatim archive of dated development disclosures and scope notes previously inlined in the main [README](../README.md). For newer or superseding status, check [CHANGELOG](../CHANGELOG.md), [RESEARCH_STATUS](./RESEARCH_STATUS.md), and [PROJECT_DIRECTION](./PROJECT_DIRECTION.md).

> **Standing boundary across all entries:** Documentation updates do not automatically synchronise application source, deploy the public website, establish completed independent consensus, or certify live funds.

---

## Transparent development disclosure — 27 November to 4 December 2026

Read the [full 27 November – 4 December 2026 disclosure](development-disclosure-20261204.md) covering everything completed since our late-November disclosure through today's Dependabot security update (`51dd9c2e`, PR #51) and live `wnsp.io` publish:

- **Security maintenance:** Dependabot alert #86 (`minimatch` 11.0.10, `ws` 8.23.1, `fast-xml-parser` 5.12.1) merged in PR #51 — 0 open Dependabot alerts, 0 npm audit vulnerabilities.
- **Stage 0 & Stage 1 acceptance:** 947 reviewed registrations, device resource baseline, and Stage 1 conformance (93 positive / 29 negative fixtures, 454 supplementary checks).
- **Separate static verifier hosting (`wls-verify.live`):** [Public mirrors & live checks](wls-verifier-mirrors.md) — moved off NexusOS to zero-cookie Replit Static hosting, physical-device offline contract (block #28) and finance (block #31) verification, with explicit same-account and offline-reload boundaries.
- **Stage 3 WLS migrations (20 completed):** [Stage 3 migration ledger](wls-stage3-migrations.md) — band, ledger, RGB, and UI rules authored in WavelengthScript with parity checks, empty-capability bounds, and legacy fallback switches.
- **Stage 4 step 1 (scoped) offline history check:** [Photonic Ledger history export](photonic-ledger-history.md) — standalone verifier checker verified offline on desktop and Android Chrome.
- **Exact reversible character-to-wavelength source map:** [WLS-SRC-CHAR/1](wls-source-characters.md) — per-character reversible coordinates across all program-building pages.
- **Marketplace expansion & community stewardship:** Live on `wnsp.io/marketplace` with WLS Builder Apps, Mirror & Observer Bounties, Verifiable Document Proofs, Community Governance & Code Stewardship framing (handover not yet enacted), and Multi-Operator Release Co-Signing (`/api/wls-mirrors/release-cosigns`).

This documentation PR preserves `main`'s application source, lockfile, and CI workflows unchanged and separates live production observations from open trust-reduction milestones.
## NexusOS enhancements and the WLS Verifier — 27 November 2026

Read the [software disclosure](nexusos-wls-verifier-disclosure.md) for supported CE–SE, Compiler and VM receipts, exact Explorer linkage, accepted Samsung offline recordings and altered-proof rejection. The [version 1.0 WLS source and trust roadmap](wls-source-trust-roadmap.md) defines gated whole-project application-source and trust-reduction work. Further Bluetooth development, Android legacy expansion and native BLE testing are stopped unless explicitly restarted by the founder; existing implementation, historical evidence, online sharing and offline verification are preserved within existing access and release boundaries. This documentation update does not synchronise application source or claim production availability, a completed WLS rewrite, independent consensus or physical BLE delivery.

## Development disclosure — 19 November 2026

Read the [development record](development-record.md) and the [release coverage review](release-coverage-20261119.md). They cover WLS hashing and integrity, the participant-demonstrated PC/iPad file workflow and Explorer receipt, connected navigation, transfer feedback, balance freshness and synthetic bundle recovery.

The website counterpart is [NexusOS Development Record](https://wnsp.io/development-record). The disclosure distinguishes development observations from production verification. This documentation update does not synchronise application source or certify live funds.


## WavelengthScript dependency documentation

See the [complete dependency documentation index](wavelengthscript-dependencies.md)
for native library releases through 0.7.0, bounded collections, Maps and
map-backed string Sets, offline tools,
dependency manifests and source-integrity locks. The index distinguishes
workspace implementation evidence from this documentation-only disclosure.

---

## P2P, Wave Vault and live broadcasting — 28 October 2026

### WavelengthScript recipient collection pilot — 29 October 2026

Private broadcast recipient preparation now uses executable `WLS-COLLECTION/1`
programs for unique add, remove and count; the library also provides indexed
lookup. Directory and manual selections use the same bounded implementation.
The engine and primitive operations remain TypeScript: this is the first
focused native-library pilot, not a whole-project dependency rewrite.

See [implementation, limits and reproducible tests](wavelengthscript-recipient-pilot.md).
The public live guide contains the corresponding disclosure. Coordinates do
not replace authentication or encryption. Operator-inaccessible privacy remains
unresolved; privacy review and remediation precede further language expansion.

The current implementation includes:

- **P2P file sharing** by registered wave-channel address, recipient selection
  through the directory, transfer acceptance/acknowledgement and broadcast mute.
- **Wave Vault** private whole-file storage, virtual folders, an incoming
  **Shared with me** view and explicit, revocable read grants. Original bytes
  are stored in private App Storage; PostgreSQL indexes the files and grants.
  Knowing a wave coordinate alone does not grant access.
- **Spectral Broadcast** public or privately invited live rooms, linked from
  P2P and Wave Vault. Sign-in and server-side authorization remain required.
  Camera-only broadcasters can switch front/rear video while keeping the room
  and microphone; switching is unavailable during recording or Screen/Both mode.
- A public **[live streaming guide](https://wnsp.io/live-guide)** explaining
  sender/receiver steps, permissions, sound controls and compatibility limits.
  Source updates and website publication are separate operations.

**Physical-device evidence reported by the project owner on 28 October 2026:**
Wave Vault sharing was successfully tested in both directions between iPhone
and Samsung, with an additional iPad sharing test. Live iPhone Chrome → Samsung
Chrome delivered visible video and audible voice/TV sound on the same Wi-Fi.
Live **iPhone Safari → iPad Safari** was also confirmed; audio and front/rear
camera switching were not separately confirmed for that test.

These are specific working-software results, not universal compatibility,
physical-photonic transmission or guaranteed emergency delivery. The earlier
Safari-to-Samsung failure remains unresolved. Live media uses direct WebRTC
without a TURN relay fallback. Wave Vault is server-stored private sharing,
not direct WebRTC file delivery or end-to-end encryption. Files and live rooms
have separate permissions; revocation cannot erase already downloaded copies.

**Sats commerce remains gated:** listings and buyer-acceptance settlement code
exist, but new P2P purchases and tips remain disabled pending the wider financial
audit. This update does not authorize moving real funds or clearing that gate.

Details and reproducible checks:
[P2P file exchange](p2p-file-exchange.md) ·
[Wave Vault](wave-vault.md) ·
[Live access and sats commerce](p2p-live-commerce.md) ·
[Native live-video verification](live-video-browser-verification.md) ·
[Shared sats writer audit](shared-sats-writer-audit.md).

## Current software scope and multilingual transparency

The development workspace now includes **23 curated language/script presets**
and a reversible, versioned Unicode-to-coordinate profile. Modern examples
include Hindi, Japanese, Korean, Tamil, Thai and Amharic; historical examples
include Egyptian hieroglyphs, Sumerian/Akkadian cuneiform, Ancient Greek,
Old Persian, Runic, Ogham and Linear B.

The merged workspace catalogue uses **Unicode 17.0.0** properties to browse
assigned characters, look up code points, search official character names and
typed aliases, and append selected characters into a text sequence.
These are **encoding and software tools**, not human-language translation,
ancient-script decipherment, a new Unicode standard or evidence of native
photonic execution. The same script may serve several languages.

The executable source-language path is a **defined Python subset** translated
to WavelengthScript and run in the VM. Unsupported syntax and libraries remain
unsupported; other source-language encoding previews must not be described as
complete compilers or runtimes.

**Release boundary:** These statements describe implemented and tested
development-workspace capabilities. Check the source branch and pull request
for implementation changes; documentation alone does not establish what has
merged into `main`, publish packages, deploy the website or establish that the
public website contains the latest changes.
Existing legacy coordinates, account identities and ledger addresses are not
reassigned by the opt-in Unicode profile.

Read the [multilingual software status and verification boundaries](MULTILINGUAL_TRANSPARENCY.md)
for the mapping, complete preset list, catalogue scope, test evidence,
unfinished work and the unresolved security-scanner discrepancy.

---

## Bounded WavelengthScript numerical learning

The repository now includes working, local numerical vectors, fixed-point decimals, integer-unit measurements, bounded perceptron learning and fractional learning, plus fitted feature scaling. These execute real WLS instructions in the pure VM; they are not placeholders or a general AI framework.

- [Numerical vectors](wavelengthscript-numeric-vectors.md)
- [Fixed-point decimals](wavelengthscript-fixed-point.md) and [integer-unit measurements](wavelengthscript-fixed-point-units.md)
- [Learning feasibility](wavelengthscript-learning-feasibility.md) and [fractional learning](wavelengthscript-fractional-learning.md)
- [Fitted feature scaling and completed browser audit](wavelengthscript-feature-scaling.md)
- [Complete website dependency guide](../public/wavelengthscript-dependencies.html)

Native Chromium, Firefox and WebKit audits exercise preprocessing directly, check independent reference outputs and intermediate training parameters, and reject deliberately incorrect programs. Scope remains bounded synthetic experiments, not physical-device certification or large-model capability.
