# NexusOS — Wavelength Operating System

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25299578.svg)](https://doi.org/10.5281/zenodo.25299578) [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25362862.svg)](https://doi.org/10.5281/zenodo.25362862) [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25449294.svg)](https://doi.org/10.5281/zenodo.25449294)
[![npm](https://img.shields.io/npm/v/nexusos-ce-encoder?label=nexusos-ce-encoder&color=5c3eec)](https://www.npmjs.com/package/nexusos-ce-encoder)

**AGPL-3.0 · WavelengthScript language & VM · WNSP encoding · Blockchain & P2P software**
[Live app: wnsp.io](https://wnsp.io) · [Independent offline verifier: wls-verify.live](https://wls-verify.live) · [Telegram](https://t.me/nexusosdaily)

NexusOS is a TypeScript/Node.js application and research stack exploring **WavelengthScript** (a spectral-coordinate programming language and VM), **WNSP** character/spectral encoding, and a blockchain ledger—alongside working P2P file transfer, private file storage (**Wave Vault**), and live rooms (**Spectral Broadcast**). It runs today as software on conventional computers.

> **New to WavelengthScript?** Read **[WavelengthScript for Dummies](docs/wavelengthscript-for-dummies.md)** — a 2-minute plain-English guide starting from *"a wavelength is a word of 51 bits."*

> **WavelengthScript is the core language technology driving NexusOS blockchain development, alongside WNSP spectral-coordinate encoding. The current focus is working software on conventional computers; wider developments belong to a century-long vision.**

---

## Evidence & scope — read first

- **Conventional software today, not photonic hardware.** NexusOS runs on standard CPUs. Its spectral models and proposed photonic architecture are **not** a demonstrated photonic processor, force unification, or gravity-control system. Read [Research status, evidence and corrections](docs/RESEARCH_STATUS.md) and [Project direction and present/future scope](docs/PROJECT_DIRECTION.md).
- **Software coordinates, not physical laser resolution.** The 51-bit `Q51` grid is an exact IEEE-754 binary64 coordinate space (`2^-43 nm` uniform step across `2^51` ordered states). Physical lasers do not resolve `2^-43 nm`.
- **Encoding ≠ cryptography.** Spectral layers provide addressing and encoding, **not** encryption. Confidentiality, authenticity, and integrity are delegated to **X-Wing (ML-KEM-768 + X25519)**, **AES-256-GCM**, **ML-DSA-65**, and **SHA-256**. Coordinates alone never grant access or prove identity.
- **Preprints & prior art.** Published Zenodo papers are verified in-repository **engineering preprints, not externally peer-reviewed publications**. Earlier colour alphabets and wavelength encoding exist; broad "first language for light" claims are not substantiated here (see [positioning and comparison](docs/WAVELENGTHSCRIPT_POSITIONING.md)). Original disclosures are preserved in [`PRIOR_ART.md`](PRIOR_ART.md) and accounted for in the [Q51 engineering bridge](docs/prior-art-q51-engineering-bridge.md).
- **Hardware on hold; earlier claims corrected.** Hardware fundraising and promotions are paused pending independent engineering review, a costed BOM, physical tests, and explicit founder approval. Earlier AI-assisted descriptions overstated coil-test evidence—see the [hardware evidence and correction record](docs/HARDWARE_EVIDENCE.md) and [engineering review](docs/HARDWARE_ENGINEERING_REVIEW.md).
- **Sats commerce remains gated.** New P2P purchases and tips are disabled pending the wider financial audit. Documentation updates do not automatically merge code into `main`, publish packages, or deploy `wnsp.io`.

---

## Verify the core in 2 minutes (no database or account required)

Asking *"what is between the 3.125 nm?"* in a 128-bin visible-spectrum table (`380–780 nm`) led to a 51-bit IEEE-754 bijection and a five-layer encoding stack. Test it directly:

### 1. Run the zero-import clean-room bijection verifier (~1 s)

Uses raw 64-bit `DataView` / `BigInt` rational arithmetic with **zero imports** from the encoder to check the committed golden vectors in `docs/wls-spectral-gap-bijection-vectors.json`:

```bash
npm install
npx tsx scripts/wls-spectral-gap-bijection-vectors.ts --check
```

### 2. Run the 5-layer spectral-gap test suite (84 tests)

Covers `WLS_SPECTRAL_GAP/1` and `/2`, Hamming(47,41), Merkle frames, `GF(2^41)` Reed-Solomon, CIEDE2000 swatches, 59-bit Hilbert tuples, and channel calibration:

```bash
npx vitest run --project server \
  server/wls-spectral-gap.test.ts \
  server/wls-spectral-gap-v2.test.ts \
  server/wls-spectral-gap-frames.test.ts \
  server/wls-spectral-resilience.test.ts \
  server/wls-spectral-gap-bijection.test.ts \
  server/wls-spectral-channel.test.ts
```

### 3. Verify signed proofs offline in a browser

Open **[wls-verify.live](https://wls-verify.live)** (static, zero-cookie verifier) to replay `.wlsproof` files offline. Zenodo readers can find thesis tests in [`zenodo/thesis-tests`](zenodo/thesis-tests/README.md).

---

## Run the full app locally

### Prerequisites
- **Node.js 22.23.4** (the version we run; the server refuses known-unpatched releases)
- **PostgreSQL 14+**

### Setup

```bash
git clone https://github.com/nexusosdaily-code/NexusOS.git
cd NexusOS

npm install

# Point DATABASE_URL at your local PostgreSQL database
export DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/nexusos"

npm run dev
```

One Node.js/Express server starts on **port 5000** (auth/sessions, NXT wallet, P2P media, blockchain API, and spectral/WLS requests). Configure credentials privately; never commit secrets or production data.

### Try the development endpoints

```bash
# Encode an instruction — returns calculated spectral fields, not emitted light
curl -X POST http://localhost:5000/api/nexus/dev/encode \
  -H "Content-Type: application/json" \
  -d '{"instruction": "function authenticate(user, password)", "label": "auth"}'

# Query the configured channel-density model (arithmetic model, not measured hardware throughput)
curl "http://localhost:5000/api/wnsp/density?r_sym=2&m=1&wavelength_nm=550"
```

---

## What the software includes today

- **P2P file sharing** by registered wave-channel address, with transfer acceptance/acknowledgement. Media connects directly (WebRTC) where possible, with a Cloudflare TURN relay fallback when a direct path cannot connect; the relay sees connection metadata. See [P2P file exchange](docs/p2p-file-exchange.md).
- **Private messages** sent now are locked on the sender's device and the server stores no readable text. It can still see who messaged whom, when and how large; a lost key means those messages cannot be opened; and users still rely on us to deliver the app and keys honestly. Earlier messages are marked "Not encrypted". See [live test](docs/test-disclosures/2026-12-30-live-message-locking.md).
- **Wave Vault** private whole-file storage with folders and revocable read grants. Files can be **locked on the device** before upload; files uploaded without that, and older files, are stored as they are and protected by account access. Revocation cannot erase already-downloaded copies. See [Wave Vault](docs/wave-vault.md).
- **Spectral Broadcast** public or invited live rooms (sign-in and server authorization required). Device test notes and limits: [live-video verification](docs/live-video-browser-verification.md) · [Live access and sats commerce](docs/p2p-live-commerce.md).
- **WavelengthScript VM & bounded source translation.** Browser-native bytecode VM plus a **defined Python subset** translated to WLS. Unsupported syntax/libraries remain unsupported; this is not an "any language" compiler. Explore at [wnsp.io/wnsp-vm](https://wnsp.io/wnsp-vm) and [wnsp.io/ce-se-pipeline](https://wnsp.io/ce-se-pipeline).
- **Multilingual Unicode profile.** 23 curated script presets and a versioned Unicode 17.0.0 character catalogue. This is encoding tooling—not language translation or ancient-script decipherment. See [multilingual status](docs/MULTILINGUAL_TRANSPARENCY.md).
- **Bounded numerical & learning primitives in WLS.** Local vectors, fixed-point decimals, integer-unit measurements, perceptron/fractional learning, and feature scaling run in the pure VM for synthetic experiments (not a general AI framework). See the [numerical learning notes](docs/project-updates-archive.md#bounded-wavelengthscript-numerical-learning) and [dependency documentation index](docs/wavelengthscript-dependencies.md).

## Recorded WLS-PY/2 evidence (17 November 2026, historical)

The **WLS-PY/2** compatibility workflow runs one identified Python source file as a WLS representation in the browser. It is not unrestricted Python, and not a protocol written wholly in native WLS. Recorded then: Chromium, Firefox and WebKit runs, and a build with 325 files / 12,726 tests passing and four files / 54 tests explicitly skipped. A one-off test command had omitted Nix settings. These are dated results, not the current audit. Read [implementation, limits and full evidence](reports/wls-protocol-execution.md) and the [dependency documentation index](docs/wavelengthscript-dependencies.md).

## Published CE encoder packages

```bash
# npm — CJS + ESM + TypeScript types
npm install nexusos-ce-encoder

# Python — bit-identical output to the npm package
pip install git+https://github.com/nexusosdaily-code/NexusOS#subdirectory=packages/ce-encoder-py
```

Both use `CE_TABLE[charCode % 128]` (128 bands, 380–780 nm, 3.125 nm/band). Modulo projection can alias non-ASCII characters, so retain the original payload for lossless text transport.

---

## Architecture & code map

Stack: **React / Vite / TypeScript / Tailwind / TanStack Query / Radix UI** client → **Node.js / Express** server (port 5000) → **PostgreSQL** via **Drizzle ORM**.

```
┌─────────────────────────────────────────────────────┐
│                    Client (React)                    │
│         Vite · TypeScript · Tailwind CSS             │
│    TanStack Query · React Hook Form · Radix UI       │
└───────────────────────┬─────────────────────────────┘
                        │ HTTP / WebSocket
              ┌─────────▼──────────┐
              │  Node.js / Express │
              │  Port 5000         │
              │  · Auth / sessions │
              │  · NXT wallet      │
              │  · P2P media       │
              │  · Blockchain      │
              │  · Spectral kernel │
              │    (WavelengthScript)
              └─────────┬──────────┘
              ┌─────────▼──────────┐
              │    PostgreSQL      │
              └────────────────────┘
```

**Key entry points:** `server/routes.ts` (API wiring), `server/spectral-service.ts` (spectral/kernel requests), `shared/schema.ts` (Drizzle schema), `client/src/pages/` (UI pages).

### Key Modules, Specs & Preprints

| Layer / Document | Path | What It Contains |
|---|---|---|
| **Layer 1: 51-Bit Bijection** | [`shared/wls-spectral-gap.ts`](shared/wls-spectral-gap.ts) | Uniform `2^-43 nm` grid, single-wavelength Unicode, 6-wavelength SHA-256 key checks, HKDF carrier |
| **Layer 2: Lanes & Frames** | [`shared/wls-spectral-gap-v2.ts`](shared/wls-spectral-gap-v2.ts), [`shared/wls-spectral-gap-frames.ts`](shared/wls-spectral-gap-frames.ts) | 4-bit Orthogonal Lane Header (16 lanes + 4,096 sub-lanes), Hamming(47,41), zero-copy `Float64Array` frames, SHA-256 Merkle anchors |
| **Layer 3: Resilience & Swatches** | [`shared/wls-spectral-resilience.ts`](shared/wls-spectral-resilience.ts) | Systematic `GF(2^41)` Reed-Solomon (`x^41 + x^3 + 1`), decoupled CIELAB ΔE00 ≥ 15 swatches, canonical `WLS2:` text format |
| **Layer 4: 59-Bit Hilbert Tuples** | [`shared/wls-spectral-gap-tuples.ts`](shared/wls-spectral-gap-tuples.ts), [`shared/wls-spectral-gap-clean-verifier.ts`](shared/wls-spectral-gap-clean-verifier.ts) | Exact `(λ₀, m, p, ±k̂)` 59-bit tuples (`4.50 × 10^17` states), 9-byte binary layout, zero-import clean-room verifier |
| **Layer 5: Time & Channel Calibration** | [`shared/wls-spectral-channel.ts`](shared/wls-spectral-channel.ts) | Orthogonal `t` slots (replay/TTL guard, deskewing) + opt-in `(T, P, v)` drift compensation & adaptive RS parity |
| **Comparative Preprint & Prior Art** | [`docs/wls-spectral-gap-comparative-paper.md`](docs/wls-spectral-gap-comparative-paper.md) · [DOI](https://doi.org/10.5281/zenodo.25299578) | Full cross-reference crediting Gudeman, Pall/SpiderMonkey/JSC, Melançon/Serrano/Feeley, Heßeling, Huang/Willner et al., Zou/Pang et al., Hamming, Reed & Solomon, Sharma/Wu/Dalal |
| **Core Bijection Preprint & Tuple Spec** | [`docs/wls-spectral-gap-v1-paper.md`](docs/wls-spectral-gap-v1-paper.md), [`docs/wls-spectral-gap-tuples-spec.md`](docs/wls-spectral-gap-tuples-spec.md) | Theorem 1 proof, fail-closed rules, and frozen golden-vector contract |
| **Q51 Prior-Art Engineering Bridge (39 of 39)** | [`docs/prior-art-q51-engineering-bridge.md`](docs/prior-art-q51-engineering-bridge.md) | Complete 39-of-39 software-engineering accounting: 18 already integrated in running code + 21 reinstituted (#2, #3, #9, #11, #12, #14, #18, #26–#39) as pure-WLS/TS algorithms on Q51 (zero foreign languages; frozen assets & cryptography untouched) |

---

## Research, specifications & preprints

- **Paper 1 — Comparative Architecture:** [`docs/wls-spectral-gap-comparative-paper.md`](docs/wls-spectral-gap-comparative-paper.md) · [DOI `10.5281/zenodo.25299578`](https://doi.org/10.5281/zenodo.25299578)
- **Paper 2 — Engineering Realization:** [`docs/wls-spectral-gap-followup-paper.md`](docs/wls-spectral-gap-followup-paper.md) · [DOI `10.5281/zenodo.25362862`](https://doi.org/10.5281/zenodo.25362862)
- **Monograph — WavelengthScript Language Engineering:** [`docs/thesis/README.md`](docs/thesis/README.md) · [DOI `10.5281/zenodo.25449294`](https://doi.org/10.5281/zenodo.25449294)
- **Specs:** [Bijection & fail-closed proof (`wls-spectral-gap-v1-paper.md`)](docs/wls-spectral-gap-v1-paper.md) · [59-bit tuple spec](docs/wls-spectral-gap-tuples-spec.md)
- **Attribution & claims:** [Scientific attribution disclosure](docs/scientific-attribution-and-prior-art-disclosure.md) · [`PRIOR_ART.md`](PRIOR_ART.md) · [Q51 prior-art engineering bridge (39 of 39)](docs/prior-art-q51-engineering-bridge.md)
- **Detailed models & moved reference sections:** [Spectral models, encoding stack & research reference](docs/spectral-models-and-research-reference.md) — 39-of-39 phase tables, Ψ address derivation, CE/SE encoding stack, WASCII fingerprinting, Hilbert density model, spectral authority bands, AI OS kernel, WNSP-URI, the historical 20-act physics sequence and its evidence limits, hardware context, long-term vision, and planning-only monetisation figures.

## Public project pages

Public project pages are listed below. Availability of an application page is
not evidence that the proposed physical hardware works; some services require
authentication or configuration.

| Page | What it does |
|---|---|
| [Campaign status](https://wnsp.io/campaign) | Hardware fundraising and promotions on hold; not a current solicitation |
| [Crowdfund](https://wnsp.io/crowdfund) | Project funding information; this README does not establish investment or ownership rights |
| [Videos](https://wnsp.io/videos) | Auto-published Telegram video feed |
| [WavelengthScript for Dummies](docs/wavelengthscript-for-dummies.md) | Plain-English introduction |
| [Hardware requirements](https://wnsp.io/hardware-spec) | Engineering hold, draft conventional-host architecture, missing evidence and archived unvalidated concepts |
| [CE-SE Pipeline](https://wnsp.io/ce-se-pipeline) | Source-encoding and VM demonstrations; executable language support is bounded, not “any language” |
| [WNSP VM](https://wnsp.io/wnsp-vm) | Browser-native bytecode interpreter, step/run execution |
| [Compression Explorer](https://wnsp.io/compression-explorer) | Interactive Λ=hf/c² compression curve visualisation |
| [Theory of Compression States](https://wnsp.io/oscillating-quanta) · [The Cavity](https://wnsp.io/resonance-cavity) | The two live pages of the earlier physics sequence; the others have been archived |

**Telegram video feed:** Every video sent to the Telegram bot is auto-published to [`/videos`](https://wnsp.io/videos); the bot webhook proxies video bytes server-side so the bot token is never exposed to the browser.

---

## Development disclosures & project records

For dated implementation records and verification boundaries (including Stage 3 migrations, WLS verifier updates, and shared-wallet audits), see:

- [Development disclosure — 4 Dec 2026](docs/development-disclosure-20261204.md) · [NexusOS enhancements and the WLS Verifier — 27 Nov 2026](docs/nexusos-wls-verifier-disclosure.md) · [Development record — 19 Nov 2026](docs/development-record.md) and [release coverage review](docs/release-coverage-20261119.md)
- [WLS 1.0 source and trust roadmap](docs/wls-source-trust-roadmap.md) · [Verifier mirrors & offline checks](docs/wls-verifier-mirrors.md) · [Stage 3 migrations](docs/wls-stage3-migrations.md) · [Shared sats writer audit](docs/shared-sats-writer-audit.md)
- Full archive of dated notes moved from this README: **[Development disclosures & scope archive](docs/project-updates-archive.md)**
- Project history and citations: [`CHANGELOG.md`](CHANGELOG.md) · [`CITATION.cff`](CITATION.cff)

---

## Licensing

NexusOS is licensed under **GNU AGPL-3.0** (see [`LICENSE`](LICENSE); consult full licence terms and third-party notices). Software licensing does not by itself establish exclusive rights over physical laws, independent implementations, hardware, or AI training.

---

*Developed under the founder's direction with AI assistance (including Replit Agent). Earlier AI-assisted overstatements are acknowledged in the [research attribution and corrections record](docs/scientific-attribution-and-prior-art-disclosure.md).*
