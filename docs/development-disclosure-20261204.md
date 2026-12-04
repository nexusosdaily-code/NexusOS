# NexusOS Transparent Development Disclosure — 27 November to 4 December 2026

**Date:** 4 December 2026  
**Scope:** Developments completed between our last major GitHub disclosure (`7e905586` / `89ea4a4e`, 26–27 November 2026) and today's live production publish on `wnsp.io`, including today's Dependabot security update (`51dd9c2e`, PR #51).  
**Nature of this PR:** Documentation disclosure only. It preserves `main`'s application source, lockfile, and CI workflows unchanged. Workspace code, GitHub documentation exports, CI checks, and live website publication are distinct events; this document separates what is live on `wnsp.io` / `wls-verify.live`, what was verified in workspace builds, and what remains open.

---

## 1. Security Maintenance — Dependabot Alert #86 Cleared (4 December 2026)

Merged in PR #51 (`51dd9c2e`) directly on `main`:

- `minimatch`: `11.0.1` → `11.0.10` (resolves High `GHSA-cf2h-pxjq-68xw` / `CVE-2026-140008`, Dependabot alert #86, and `GHSA-c859-jr93-m5j4`).
- `ws`: `^8.21.0` → `8.23.1` with `overrides.ws = "$ws"` (resolves High `GHSA-37g9-w4hg-h9qr`).
- `fast-xml-parser`: `^5.12.0` → `^5.12.1` (resolves Moderate `GHSA-7cfw-w2rf-f3jc`).
- **Verification:** `npm audit` reported **0 vulnerabilities** on the merged manifest/lockfile pair, both required GitHub Actions jobs passed (`Types and isolated release build` and `Disposable PostgreSQL and native browser safeguards`), and open Dependabot alerts on `main` are **0**.

---

## 2. Stage 0 & Stage 1 Acceptance — Capability Inventory and Reference Semantics (27–29 November 2026)

- **Stage 0 capability inventory:** Reached revision `1.8` with **947** reviewed route/handler registrations, **0** pending semantic reviews, and **0** unreviewed capability classes (`founder-approved`).
- **Device resource baseline:** Revision `1.0` approved by the founder on 28 November 2026 as a documentation-and-test baseline (no runtime authority change).
- **Stage 1 reference semantics and conformance:** Accepted on 29 November 2026 (revision `1.0`, record SHA-256 `7fa75683669a28facb94262ae4b43d91ea54949ac6ac085cfceab06a9fdfcabc`). Conformance manifest revision `1.2` covers **93 positive** and **29 negative** fixtures plus **454 supplementary checks**, with full opcode coverage across `WLS-PY/1`.
- **Boundary:** These are hand-authored assertions against a shared implementation, not an independently maintained interpreter, physical-device certification, or a whole-project WLS rewrite.

---

## 3. WLS Verifier Hosted Separately at `wls-verify.live` and Financial Proof Support (30 November – 1 December 2026)

See [WLS Verifier: public mirrors](wls-verifier-mirrors.md) for the full dated record.

- **Separate static hosting:** `wls-verify.live` was disconnected from the NexusOS web deployment and moved to a dedicated Replit **Static** project serving only the reproducible static verifier release archive.
- **No-cookie privacy priority:** Replit Autoscale hosting made offline service-worker caching work, but injected a Google Frontend `GAESA` routing cookie (`Set-Cookie: GAESA=...`) on every response. On 1 December 2026 the founder chose to return `wls-verify.live` to **Static** hosting so zero cookies are set, accepting and publicly disclosing that "Prepare offline" shows Unavailable on Static (proofs still verify offline while the page stays open; full offline reload without cookies is supported by self-hosted Caddy mirrors using the mirror kit's `start.sh`).
- **Physical-device contract proof verification (1 December 2026):** On a Samsung Android phone in Chrome with Wi-Fi and mobile data off, `wls-verify.live` verified a real NexusOS contract proof (ML-DSA-65 signature and integrity verified) and matched its block link to Explorer block #28.
- **Financial transfer proofs (1 December 2026):** At the founder's direction, the pinned NexusOS live issuer key was enabled for `contract` and `finance` proofs only (build, receipt, and file proofs remain refused under that key). Rebuilt twice with byte-identical archive SHA-256 `8b7b39318301b919a87a5311298fec0709f60d55c09d5dce6a5a4a9974958959`, passed Chromium 155 and WebKit 27.2 browser checks, and verified a real transfer proof (Explorer block #31) on a phone.
- **Block-link file picker fix (1 December 2026):** Fixed the chosen-file label so the selected filename stays visible (`Selected: <file name>`), reproducible archive SHA-256 `fbba3dcd24456bd7fb337ffc2499b8f30ba548c18b42cce027d9ef6701a7f658`.
- **Boundary:** `wls-verify.live` is operated from the founder's Replit account and is **not** independently operated. The release archive is not cryptographically signed; authenticity rests on independent rebuilds matching the pinned SHA-256.

---

## 4. Stage 3 Migrations — Application Logic Authored in WavelengthScript (2–4 December 2026)

See [Stage 3 migration ledger](wls-stage3-migrations.md) for every migration's parity checks, capability bounds, and rollback switches.

- Began Stage 3 on 2 December 2026 under scoped Stage 2 acceptance.
- **20 migrations completed:**
  1. Spectral band name and colour (`WLS-CORE/1`)
  2. Hardware Spec band reference table
  3. WLS Files delivery status messages
  4. `WLS-CORE/2` character functions + Photonic Ledger OAM channel number
  5. Photonic Ledger coherence check
  6. Photonic Ledger WDM channel number
  7. Photonic Ledger block wavelength anchor
  8. Photonic Ledger 380–780 nm reading-range check
  9. Compression Explorer colour and band label
  10. Contract App band label and register colour
  11. Encoding Lab wavelength description
  12. Element Catalogue wavelength and colour
  13. Hardware Lab RGB colour, band label, and GPIO PWM rules
  14. CE Code Writer RGB colour, band card, and acoustic bridge
  15. Shared seven-band label and colour consumers
  16. Shared seven-band label and colour consumers (core pipeline, VM & IDE)
  17. Shared visible-spectrum RGB consumers
  18. Shared seven-band label consumers (router, search & SOP)
  19. Shared `SpectralVisuals` RGB colour rule
  20. Shared dimmed-edge visible-spectrum RGB colour rule
- **Photonic Ledger shared proof workflow (2 December 2026):** Added per-block **Export proof** through the existing build launch → private receipt → `.wlsproof` flow (Preview pilot key, `CORE/1` cycle budget).
- **Safeguards:** Each migration includes differential parity testing, real-execution proof (mutating the WLS source changes the output), empty-capability denial, and a retained TypeScript rollback switch.
- **Boundary:** Whole-project WLS is **not** reached. Most application logic remains TypeScript/JavaScript, React, Node.js, PostgreSQL, and native host code, running on conventional CPUs and browsers.

---

## 5. Stage 4 Step 1 (Scoped) — Offline Photonic Ledger History Verification (2–3 December 2026)

See [Photonic Ledger history export — PHOTONIC-LEDGER-HISTORY/1](photonic-ledger-history.md).

- Added **Export history** on the Photonic Ledger page and a separate, self-contained **Check history** checker inside WLS Verifier (`history-check.ts`, importing zero NexusOS code, enforcing canonical JSON encoding and pinned genesis `8e2457063ed3a6dac0d76d64e6562f691b609a877290b8fe9bddc98359c899d5`).
- Reproducible verifier archive SHA-256 `38c4b9cc1be4e7acb9ac745c86c6b21398fd81fac775668d8cd4c443f99f57cb` (republished and verified on `wls-verify.live` via `check.mjs` with zero cookies and strict CSP; current live mirror pin on `wnsp.io` is `f4335835837b493c21457c488cb94b4bf058e53fc7845019e8e2fb3306d4567f`).
- **Verified offline across three environments (3 December 2026):** headless Chromium, Windows desktop Chrome, and Android phone Chrome — confirming consistent history extension, tamper detection (`"Block #1 was changed"`), and truncation detection against disposable-key checkpoints.
- **Boundary:** Demonstration blocks only (no money, wallets, accounts, or server records). Consistency against a disposable checkpoint is **not** consensus, finality, or independent audit.

---

## 6. Exact Reversible Character-to-Wavelength Source Map (`WLS-SRC-CHAR/1`, 3 December 2026)

See [WLS-SRC-CHAR/1 specification](wls-source-characters.md).

- Built on `ce-utf8-coordinate-v1` so every character of any program source (any language, symbol, or writing system) receives reversible per-character coordinates and wavelengths formatted as comment-only `WLS-SRC-CHAR/1` lines, with exact round-trip rebuild verification.
- Deployed as a collapsible **Character → wavelength map** panel across all program-building and encoding pages (`/ce-se-pipeline`, Spectral IDE, `/wnsp-vm`, `/wavelength-lang`, `/app/:slug`, `/ce-code-writer`, `/encode`), computed locally on-device with nothing sent to a server.
- **Boundary:** Comment-only, non-executable representation. Legacy averaged identifier labels (`vm-printable-ascii-average-v1`), account addresses, ledger mappings, and saved proofs are unchanged.

---

## 7. Marketplace Expansion, Community Stewardship & Multi-Operator Release Co-Signing (4 December 2026)

Expanded `/marketplace` on `wnsp.io` with three live WLS utility tabs alongside BTC Assets:

1. **WLS Builder Apps (Earn Sats)** (`/api/wls-apps`) — directory of reviewed WLS builds where creators can receive direct sats payments/tips.
2. **Mirror & Observer Bounties** (`/api/wls-mirrors`) — directory for independent `wls-verify.live` static mirrors and checkpoint observers, pinned release SHA-256 verification, 3-step onboarding guide, and transparent sats bounties funded by real verified transfers (never unbacked printing).
3. **Verifiable Document Proof Service** (`/api/wls-proofs`) — SHA-256 document timestamping/proofs backed by the public reserve address (`NXT-PUBLIC-RESERVE`).
4. **Community Governance & Code Stewardship of `wls-verify.live`:** Added explicit public stewardship disclosure on `/marketplace` covering **One Person, One Vote**, **Reproducible Co-Signing**, and **Current Boundary** (handover is **not** yet enacted; registering builds a public track record today and does not yet transfer domain, repo, or signing control).
5. **Multi-Operator Release Co-Signing** (`/api/wls-mirrors/release-cosigns`): Registered mirror and observer operators can independently rebuild `wls-verify.live` from source and submit strictly **one SHA-256 attestation per account per release**, with both matching and divergent hashes displayed publicly plus downloadable attestation bundles (`.json`).

**Live production verification (4 December 2026):**
- Full release publish build passed (**468 test files / 17,909 tests passed, 0 failed**, client/server bundles, bundle budget, Wave Vault, preloads, and startup safety checks).
- Confirmed live `200 OK` responses on `wnsp.io` for `/api/health`, `/api/wls-mirrors`, `/api/wls-mirrors/release-cosigns`, `/api/wls-apps`, and `/api/wls-proofs`.
- Visually confirmed on mobile Chrome at `https://wnsp.io/marketplace`.

---

## 8. Explicit Boundaries and Open Items

- **No source bulk-sync in this PR:** This PR discloses developments transparently without overwriting GitHub `main`'s application source or CI baseline.
- **Independent operation still open:** `wls-verify.live` remains on the founder's Replit account; two independently controlled builders, an independently maintained checker, a disposable key-compromise rehearsal, and independent release/security reviewers remain open.
- **Governance handover not enacted:** Community stewardship of `wls-verify.live` is disclosed as an intended governance pool; no domain, repository, or signing-key transfer has occurred.
- **Hardware and Bluetooth boundaries unchanged:** Photonic hardware remains future research (current execution runs on conventional CPUs/browsers). Further Bluetooth/BLE expansion remains stopped per founder direction.
