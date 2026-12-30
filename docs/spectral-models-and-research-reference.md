# Spectral Models, Encoding Stack & Research Reference

> Retained text from earlier versions of the README. Some of it is out of date; the [README](../README.md) is current.

> This document holds the detailed technical models, historical claim tables, and long-term research context referenced from the main [README](../README.md). For current evidence boundaries, read [Research status, evidence and corrections](./RESEARCH_STATUS.md) and the [Project direction](./PROJECT_DIRECTION.md) first.

## Explicit Engineering & Security Boundaries (Original Wording)

- **Software representation, not physical laser resolution:** Physical lasers do not resolve `2^-43 nm`; this is an exact IEEE-754 software coordinate space.
- **Encoding ≠ cryptography:** None of the spectral-gap layers are encryption ciphers. Confidentiality, authenticity, and integrity remain 100% delegated to **X-Wing (ML-KEM-768 + X25519)**, **AES-256-GCM**, **ML-DSA-65**, and **SHA-256**.
- **Preprint status:** The technical papers are verified in-repository engineering preprints, not externally peer-reviewed publications.
- **Reinstituted prior-art software bridge:** All 21 disclosures in [`docs/prior-art-q51-engineering-bridge.md`](prior-art-q51-engineering-bridge.md) are engineered strictly as classical deterministic pure-WLS/TypeScript software algorithms on silicon CPUs — zero foreign languages, frozen assets untouched, and audited cryptography (`X-Wing`, `AES-256-GCM`, `ML-DSA-65`, `SHA-256`) 100% intact.

---

### Complete 39-of-39 Prior-Art & Q51 Software Integrations (Built & Verified)

> **Why `WLS-CORE-GAP/1` was the keystone:** Answering *"what is between the 3.125 nm?"* with an exact 51-bit uniform IEEE-754 coordinate space (`Q51`) gave us the deterministic software substrate that unlocked all 21 previously theoretical prior-art claims — once `WLS-CORE-GAP/1` existed, every capability below followed cleanly on top of it in pure WavelengthScript / TypeScript.

All **39 of 39** numbered disclosures in `PRIOR_ART.md` are now realized as pure WavelengthScript / TypeScript software mechanisms running on standard silicon CPUs (zero foreign languages inside WavelengthScript; audited cryptography and frozen assets untouched). **18 claims** (`#1, #4–#8, #10, #13, #15–#17, #19–#25`) form our core spectral addressing, physics accounting, and VM foundation, and **all 21 reinstituted claims** (`#2, #3, #9, #11, #12, #14, #18, #26–#39`) are now engineered and verified across six sequential phases:

| Phase & Claims | Engineered Software Integration | Primary Modules | How It Advances Our Code |
|---|---|---|---|
| **Foundation (18 Claims)** `#1, #4–#8, #10, #13, #15–#17, #19–#25` | 51-bit `Q51` grid, 59-bit Hilbert tuples, lossless `±40` Planck octave ladder, compile-time lane isolation (`LaneFrame<1..5>`), WLS-native self-verifier & RFC 6962 Merkle Key Transparency | `shared/wls-spectral-gap.ts`, `shared/wls-spectral-physics.ts`, `shared/wls-spectral-lane-typecheck.ts`, `shared/wls-key-transparency.ts` | Replaces untyped byte blobs with deterministic, totally ordered 51-bit/59-bit coordinates, catches cross-lane bugs before a single VM step executes, and lets anyone verify proofs and key transparency offline at `wls-verify.live`. |
| **Phase 1** `#2, #3, #18` | `O(1)` Q51 sub-manifold bitmask registry (`#3`), minimum-entropy noise-floor gate with fixed `gapValue = 0` vacuum heartbeat (`#2`), and `O(1)` structural DoS pre-filter (`#18`) | `shared/wls-spectral-physics.ts`, `shared/wls-spectral-lane-typecheck.ts`, `shared/wls-spectral-gap-v2.ts` | Rejects malformed, off-grid, bad-syndrome, or weight-mismatched frames in nanoseconds *before* `SHA-256` or `ML-DSA-65` spends CPU cycles (strictly a pre-filter, never replacing cryptography); prevents empty/idle packets from wasting parity or storage. |
| **Phase 2** `#33, #34, #35, #39` | Negotiated variable squeezing profiles (`r = 0`: 47/0, `r = 1`: 41/6 Hamming, `r = 2`: 35/12 `BCH(47,35,t=2)`) inside the 47 interior bits of `Q51` (`#33–#35`) + invertible `det = 1` over `GF(2)^51` two-mode chunk mixing (`#39`) | `shared/wls-spectral-gap-v2.ts`, `shared/wls-spectral-resilience.ts`, `shared/wls-spectral-gap-runtime.ts`, `shared/p2p-adaptive-telemetry.ts` | Dynamically trades payload bits for 0, 1, or 2-bit per-word error correction on rough mobile/TURN links and splits short burst losses across coupled chunk pairs so bursts do not wipe out contiguous chunks, while keeping frozen `16 KiB` / `r = 1` legacy fallback. |
| **Phase 3** `#9, #14, #36, #38` | Continuous Bogoliubov-dispersion backpressure curve (`#38`), unified 4-cost routing potential (`#9`) with hyperbolic `cosh(2r)` stress weighting (`#36`), and deterministic hop/retry path-history phase (`#14`) | `shared/p2p-adaptive-telemetry-core.ts`, `shared/p2p-adaptive-telemetry.ts`, `shared/wls-spectral-channel.ts`, `artifacts/nexusos/src/lib/p2p-file-transfer.ts` | Eliminates abrupt 3-step `RTCDataChannel` oscillation with smooth linear-to-quadratic congestion pacing, coordinates latency/loss/buffer/relay cost through one deterministic controller, and weights route freshness without mutating the 51-bit carrier. |
| **Phase 4** `#11, #12, #29` | Standing-wave bidirectional `+k̂ / −k̂` ack-latch (`#11`), ordered lossless sliding window with `GF(2^41)` parity (`#12`), and resumable `(Q51 index, Merkle anchor, parity state)` checkpoints (`#29`) | `shared/wls-spectral-gap-tuples.ts`, `shared/wls-spectral-gap-frames.ts`, `shared/wls-spectral-resilience.ts`, `artifacts/nexusos/src/lib/p2p-file-transfer.ts` | Suppresses duplicate delivery via matched forward/reverse tuple pairs, delivers ordered zero-drop streams over lossy WebRTC/TURN links, and resumes interrupted P2P or Wave Vault transfers from the exact verified word boundary after disconnects or reloads. |
| **Phase 5** `#26, #27, #30, #32, #37` | Telemetry coherence bound `T₂ ≤ 2T₁` (`#26`), comb-indexed buffer cap `M = ⌊Γ/Δ⌋` (`#27`), reserved quarantine lanes + repulsive anti-herd retry spacing (`#30`), canonical `created − consumed = in_flight` queue conservation (`#32`), and fail-closed parametric retry-storm circuit breaker (`#37`) | `shared/wls-spectral-channel.ts`, `shared/wls-spectral-lane-typecheck.ts`, `shared/p2p-adaptive-telemetry-core.ts`, `shared/wls-spectral-gap-runtime.ts` | Stops stale network stats from driving active links, prevents messaging/P2P/livestream buffers from starving each other, isolates suspicious frames for audit without mixing into live lanes, prevents queue leaks, and halts exponential retry storms fail-closed. |
| **Phase 6** `#28, #31` | Heralded `Q51` session commitment handshake (`#28`) + blind `A XOR B` linear network coding over `GF(2^41)` at relays (`#31`) | `shared/wls-spectral-resilience.ts`, `artifacts/api-server/server/p2p-file-channel.ts`, `artifacts/nexusos/src/lib/p2p-file-transfer.ts` | Confirms both peers' session commitments before allocating bulk P2P/TURN buffers and lets relays combine opaque encrypted frames to cut recovery round trips without ever decrypting `WLS_PQ_ENVELOPE/2`. |

See [`docs/prior-art-q51-engineering-bridge.md`](prior-art-q51-engineering-bridge.md) for the complete item-by-item claim register and verification status.

---

## The direction has not changed

**WavelengthScript and the blockchain have always been the project's primary
focus.** WavelengthScript is the vehicle for developing the blockchain, supported
by WNSP's spectral-coordinate encoding and protocol work. This is a clarification
of the longstanding direction, not a new pivot.

The wider NexusOS vision is a century-long project looking toward 2126, for
future generations to continue building. Photonic hardware and other additions
are future development, not today's delivered capabilities or prerequisites
for progressing the language and blockchain. They can add credibility as they
are implemented, tested and supported by reproducible evidence and independent
review—not merely because they are proposed.

[Read the project direction and present/future scope](PROJECT_DIRECTION.md).

[![npm](https://img.shields.io/npm/v/nexusos-ce-encoder?label=nexusos-ce-encoder&color=5c3eec)](https://www.npmjs.com/package/nexusos-ce-encoder)
[![Disclosures](https://img.shields.io/badge/research-numbered%20disclosures-blueviolet)](../PRIOR_ART.md)
[![Changelog](https://img.shields.io/badge/changelog-v2.0.0-22c55e)](../CHANGELOG.md)

> **Hardware fundraising and promotional broadcasts are on hold.**
> [Engineering review and complete reference-system requirements](HARDWARE_ENGINEERING_REVIEW.md)
> distinguish current conventional-host software from unvalidated photonic concepts.
> Independent engineering review, a costed BOM, physical tests and explicit founder
> approval are required before release. Documentation is not hardware validation.
> This is a founder directive; live runtime enforcement must be deployed and verified.
>
> **Hardware correction:** Earlier descriptions, including AI-assisted explanations,
> overstated what the hardware evidence established. Reported electrical coil tests
> are not proof of photonic computation or a complete SNIC/PHR-1 system.
> See the [hardware evidence and correction record](HARDWARE_EVIDENCE.md).

> **Start here: [Research status, evidence and corrections](RESEARCH_STATUS.md).**
> NexusOS currently runs as software on conventional computers. Its spectral
> models and proposed photonic architecture are not a demonstrated photonic
> processor, force unification or gravity-control system.
> [Mapping distinctions](RESEARCH_STATUS.md#mapping-profiles) ·
> [Act-by-Act evidence limits](RESEARCH_STATUS.md#act-by-act-evidence-boundaries)

---

## What distinguishes WavelengthScript/WNSP?

> **WavelengthScript is the core language technology driving NexusOS blockchain development,
> alongside WNSP spectral-coordinate encoding. The current focus is working software
> on conventional computers; wider developments belong to a century-long vision.**

WavelengthScript is the programming-language component; WNSP is the associated
encoding, addressing and protocol research. The design philosophy assigns
supported human-readable characters to agreed spectral coordinates. The
contribution being investigated is the particular combination of these rules,
not the invention of colour alphabets, optical symbol encoding, photonic
programming or interoperability individually.

Earlier colour alphabets, wavelength-shift keying, Blackbird/Strawberry Fields,
Perceval interoperability and ITU optical grids overlap with different parts.
They are not automatically exact equivalents; their existence also means that
broad "first language for light" or "first assignment of letters to light"
claims are not substantiated here.

Read the [sourced differentiation and comparison](WAVELENGTHSCRIPT_POSITIONING.md)
for actual mapping examples, differences from earlier work and the tests still
needed. This initial comparison does not establish historical priority,
patentability, native photonic execution or universal interoperability.
The [website transparency record](https://wnsp.io/research-transparency)
is intended to use the same positioning; website changes require publication separately.

---

## Physics Sequence — 20 Acts

A research sequence combining established equations, software models and
proposed extensions. It does not establish a first cosmic oscillation or a
unified physical theory. Historical titles are retained below; read them with
the [current evidence qualifications](RESEARCH_STATUS.md#act-by-act-evidence-boundaries).

| Act | Title | Equation | Route |
|-----|-------|----------|-------|
| 1 | Theory of Compression States | Λ=hf/c² | [/oscillating-quanta](https://wnsp.io/oscillating-quanta) |
| 2 | The Universal ONE | f₀ derives Λ | [/universal-one](https://wnsp.io/universal-one) |
| 3 | Unified Compression Theory | Proposed force-scale organisation; not established unification | [/unified-compression-theory](https://wnsp.io/unified-compression-theory) |
| 4 | The Mechanism | ΔE=hf₀(2ⁿ²−2ⁿ¹) | [/matter-protocol](https://wnsp.io/matter-protocol) |
| 5 | The Address | Finite spectral namespace; not a unique address for every physical state | [/universal-address](https://wnsp.io/universal-address) |
| 6 | The Catalogue | n=log₂(mc²/E₀) | [/element-catalogue](https://wnsp.io/element-catalogue) |
| 7 | The Trap | Standing-wave proposal; superposition is not a tensor product | [/standing-wave-trap](https://wnsp.io/standing-wave-trap) |
| 8 | The Lossless Channel | Low-loss proposal; no measured α=0 or universal ZPE noise-power floor | [/lossless-channel](https://wnsp.io/lossless-channel) |
| 9 | The Cavity | WGM resonance, r_c | [/resonance-cavity](https://wnsp.io/resonance-cavity) |
| 10 | The Exchange | Ω_R=2g, polariton | [/polariton-exchange](https://wnsp.io/polariton-exchange) |
| 11 | The Emitter | F_p=(3/4π²)(λ/n)³(Q/V) | [/the-emitter](https://wnsp.io/the-emitter) |
| 12 | The Network | ω(k)=ω₀−2J·cos(ka) | [/the-network](https://wnsp.io/the-network) |
| 13 | The Observer | χ=g²/Δ | [/the-observer](https://wnsp.io/the-observer) |
| 14 | The Memory | T₂≤2T₁ | [/the-memory](https://wnsp.io/the-memory) |
| 15 | The Void | Proposed void-scale comparisons; not a measured universal boundary | [/cosmic-lattice](https://wnsp.io/cosmic-lattice) |
| 16 | The Entangler | \|Φ⁺⟩=(|00⟩+\|11⟩)/√2 | [/the-entangler](https://wnsp.io/the-entangler) |
| 17 | The Field | [â,â†]=1 | [/the-field](https://wnsp.io/the-field) |
| 18 | The Coherent State | â\|α⟩=α\|α⟩ | [/the-coherent-state](https://wnsp.io/the-coherent-state) |
| 19 | The Squeezed State | ΔX₁·ΔX₂≥¼ | [/the-squeezed-state](https://wnsp.io/the-squeezed-state) |
| 20 | The Bogoliubov Transform | S†âS=â·cosh(r)−â†·sinh(r) | [/the-bogoliubov-transform](https://wnsp.io/the-bogoliubov-transform) |

Act 20 explores Bogoliubov transformations and a proposed compression-state
interpretation. Related transformations occur in multiple established theories,
but bosonic and fermionic cases have different constraints. Their mathematical
use does not establish that gravity is an octave boundary or that the project
has experimentally unified these phenomena.

### Historical numbered disclosures

See [`PRIOR_ART.md`](../PRIOR_ART.md) for the register and its stated disclosure
dates, rather than relying on an old claim-count summary. The original numbered
wording is preserved. Publication does not establish experimental truth,
independent validation, novelty, patentability or legal priority.

See [research attribution and corrections](RESEARCH_STATUS.md) for the
role of AI assistance and qualifications to earlier explanations.

---

## Account channel derivation is not authentication

The channel coordinator assigns Ψ addresses deterministically using SHA-256. The derivation pipeline is public and requires no running code to verify:

```
digest = SHA-256(input)
wdm = digest[0]
oam = digest[1] % 50
pol = H if digest[2] % 2 == 0 else V
wavelength_nm = 380 + wdm * (400 / 255)
```

Verify in one line, no dependencies beyond Python's standard library:

```bash
python3 -c "
import hashlib
h = hashlib.sha256(b'NEXUSOS').digest()
wdm, oam, pol = h[0] % 256, h[1] % 50, h[2] % 2
print(f'Psi({wdm}, {oam}, {\"V\" if pol else \"H\"})')
"
```

This illustrates one account-mapping profile, not a universal genesis address.
Reserved service coordinates and other encoders follow their own rules.
Although SHA-256 is collision-resistant, projecting its output into a small
coordinate set is not: different inputs can share an address. Reproducing a
public coordinate does not prove identity, origin or which code is running.

---

## Compression-state bookkeeping

```
Λ = hf/c²
```

- `Λ` — the project's name for photon energy expressed as a mass equivalent (kg)
- `h` — Planck's constant: 6.626 × 10⁻³⁴ J·s
- `f` — frequency (Hz)
- `c` — speed of light: 2.998 × 10⁸ m/s

This combines `E = hf` with the conversion `E/c²`; it does not give a photon
rest mass or specify compression pressure or volume. At the selected 555 THz
reference, the mass equivalent is approximately `4.09 × 10⁻³⁶ kg`.
That frequency is not an observed first oscillation.

The Russell-inspired model `f_n = 2^n f_0`, `Λ_n = 2^n Λ_0` organises scales
by octaves. Interpreting those coordinates as material stability or force
unification is an additional, unverified hypothesis. Spectral fees and
authority categories are software policies, not measured transaction energy
consumption or privileges enforced by fundamental physics.

---

## The encoding stack

Two layers, both running:

### Layer 1 — WNSP-CE v1.0 (Character Encoding)

Projects characters into spectral tokens using a selected mapping profile:

```
"authenticate(user)" → ordinals [97, 117, 116, ...] → normalised [0.38, 0.46, 0.45, ...]
```

The 128-entry CE table maps ASCII positions deterministically. Modulo projection
can alias non-ASCII characters; retain the original payload when lossless text
transport is required. Account, character, name and proposed optical-bin
mappings are distinct; see [mapping profiles](RESEARCH_STATUS.md#mapping-profiles).

### Layer 2 — WNSP-SE v1.0 (Spectral Encoding)

Maps CE tokens to numerical frame descriptions. The following illustrates
field names, not a calibrated physical measurement or a normative test vector:

```python
{
  "wavelength_start_nm": 520.0,
  "wavelength_end_nm":   564.9,
  "frequency_start_hz":  5.31e14,
  "frequency_end_hz":    5.77e14,
  "energy_joules":       3.52e-19,
  "lambda_mass_kg":      3.92e-36,
  "psi_channel":         "Ψ(55, 26, V)",
  "band":                "CORE"
}
```

The legacy Ψ label has three coordinates:

```
Ψ(wdm, oam, pol)

wdm — Wavelength Division Multiplexing index (0–255 → 380–780 nm)
oam — Orbital Angular Momentum mode (0–49)
pol — Polarisation state (H or V)
```

The extended model adds two propagation directions:
**256 × 50 × 2 × 2 = 51,200 nominal coordinate combinations**.
This is not measured simultaneous optical capacity. Physical mode independence,
loss and crosstalk must be established for a particular device.

### WASCII v2.0 — Spectral Fingerprinting

Every message encoded through WNSP generates a spectral vector: a histogram of character-wavelengths across 100 WDM bands. Output includes centroid, bandwidth, spectral entropy, dominant band, and compression range. This enables spectral similarity search — finding related content by proximity in frequency space rather than exact string match.

---

## The Hilbert space channel density equation

```
D_WNSP = N_λ · N_OAM · N_Pol · R_sym · M
```

| Symbol | Meaning | Current value |
|---|---|---|
| N_λ | WDM wavelength channels | 256 |
| N_OAM | Orbital angular momentum modes | 50 |
| N_Pol | Polarisation states | 2 |
| R_sym | Symbols per channel per cycle | 2 |
| M | Modulation depth | 1 |

With the listed inputs the model calculates **51,200 symbols/cycle**.
This is a configured arithmetic output, not a measured hardware rate. The
factor `R_sym` here must not be confused with the direction count above.

This label-counting model does not supersede Shannon capacity. Physical
capacity depends on bandwidth, noise, power and usable modes:

```
Shannon: C = B · log₂(1 + SNR) for the stated channel assumptions
Multiple channels: account for each usable channel and shared resource limits
```

An illustrative future parameter choice gives
256 × 50 × 2 × R₁₆ × M₆₄ = **26,214,400 symbols/cycle**.
It is a proposal, not a benchmark.

Energy-normalised density (connects to Λ=hf/c²):

```
D_energy = D_WNSP · λ / (h · c)
```

`λ/(hc)` has units of inverse photon energy. The expression is a model
normalisation, not a wall-plug energy-efficiency measurement; source, detection,
conversion, control and thermal overheads must be included in a real benchmark.

Live API: `GET /api/wnsp/density?r_sym=2&m=1&wavelength_nm=550`

---

## Spectral authority bands

```
WDM 0–63    │ 380–449 nm │ violet/UV    │ SYSTEM   — OS core, kernel, process management
WDM 64–127  │ 450–489 nm │ blue         │ KERNEL   — authentication, sessions, security
WDM 128–191 │ 490–564 nm │ cyan/green   │ USER     — application logic, computation
WDM 192–255 │ 565–780 nm │ yellow/red   │ GUEST    — storage, external agents
```

These are historical software classifications, not a universal physical
permission boundary or a single shared mapping across all profiles.
Authorisation is enforced by application controls; wavelength alone does not
prevent an unauthorised request.

---

## The AI OS Kernel

A software agent coordinator models boot phases, persistent agent records,
watchdog events and heartbeats. A boot log does not establish autonomous
general intelligence or physical optical execution:

```
PHASE 1 — SCHEMA     Database tables created / verified
PHASE 2 — RESTORE    Agents restored from persistent state
PHASE 3 — CORE       Core agents registered on Ψ channels
PHASE 4 — WATCHDOG   Dead-agent monitoring daemon started
PHASE 5 — EVENTS     KernelEventBus open, BOOT event logged
PHASE 6 — HEARTBEAT  Agent heartbeat active — pulsing every 120s
```

Illustrative historical agent labels (not authentication credentials or a
guarantee of the current deployment's state):

```
os_kernel         → Ψ(20, 39, H)   [SYSTEM band — 380–449nm]
bus_router        → Ψ(19, 39, V)   [SYSTEM band]
scheduler_daemon  → Ψ(161, 30, V)  [USER band]
watchdog_daemon   → Ψ(198, 31, H)  [GUEST band]
auth_gateway      → Ψ(135, 1, H)   [USER band]
blockchain_auditor→ Ψ(42, 7, H)    [SYSTEM band]
```

Kernel event types:

```
AGENT_REGISTERED  · AGENT_DEGRADED    · AGENT_RECLAIMED
FRAME_TRANSMITTED · AUTHORITY_VIOLATION · KERNEL_PANIC
WATCHDOG_TICK     · COHERENCE_LOSS
```

Dead agents are marked DEGRADED after TTL expiry, then RECLAIMED. SYSTEM-band agents are exempt from reclamation — they are the substrate.

---

## What photonic hardware still needs

Optical channels can support useful parallelism for selected workloads, but
they do not remove the need for timing, storage, scheduling, synchronisation,
security or finite-resource management. Propagation speed in a material is not
generally the vacuum speed `c`, and propagation alone is not computation.

The proposed architecture must demonstrate a useful instruction mapping,
interfaces and an end-to-end advantage against a relevant electronic or hybrid
baseline. Existing operating systems are not rendered meaningless by the use
of optical components.

---

## WNSP-URI v1.0

An application-level spectral URI convention, not a replacement for HTTPS
transport security:

```
wnsp://Ψ(wdm,oam,pol)/path

Path example (illustrative coordinate, not a verified service identity):
wnsp://Ψ(20,39,H)/kernel
```

Current software uses conventional networking and a registry/bridge model.
Native optical routing is proposed future work; it has not been demonstrated
by the URI format. Resolution still requires infrastructure and access controls.

Software/hardware compatibility must be established experimentally; it is not
guaranteed that future devices can execute existing applications unchanged.

---

## Why investigate photonics?

Electronic scaling faces leakage, power, thermal, interconnect and fabrication
constraints. Node names are not literal dimensions of every transistor feature,
and there is no established universal date at which all electronic switching
fails. Photonics is a promising complement for some tasks, not a demonstrated
universal replacement. NexusOS investigates one proposed software/hardware
approach within that wider engineering effort.

---

## Proposed monetisation model

The following are planning figures, not evidence of delivered hardware,
guaranteed service levels, available commercial licensing rights or investment
entitlements. Actual offers require their own applicable terms.

```
Protocol          →  Free forever. AGPL-3.0.
                     Fork it. Run it. Build on it.
                     Subject to applicable licence terms.

Managed kernel    →  Reserved Ψ channels, SLA, persistent agents
                     $49 – $499/month

Hardware rights   →  Commercial Lambda Gate firmware for photonic ASICs
                     $25,000 – $250,000 + strategic equity tier
```

The project explores managed services and hardware-related commercial
arrangements alongside open-source software. This is not a claim of a
validated business valuation or independently confirmed commercial rights.

**Support the build:**
- [Campaign — lab funding tiers](https://wnsp.io/campaign)
- [Crowdfund — project funding information](https://wnsp.io/crowdfund)
- [Referral — earn NXT tokens via Replit](https://replit.com/refer/nexusosdaily)

---

## Core goal and long-term vision

The core development goal has always been **WavelengthScript and the blockchain**.
The wider proposals below are work for future generations; they do not replace
that priority or establish what is available today.

**Long-term aspiration: Kardashev Type I** — a civilisation that harnesses all
energy available on its home planet.

The project's long-term proposals include:
- A planetary communications mesh (WNSP Spectral Relay Mesh)
- Distributed photonic compute (Lambda Gate ASICs)
- Spectral energy models (not measured whole-system energy accounting)
- An open, non-proprietary OS standard (AGPL-3.0)

The repository implements software models and services; it does not establish
planetary infrastructure, a photonic ASIC or Kardashev-scale energy use.
The vision extends towards 2126 as an ambition, not a guaranteed delivery date.
Human-life safeguards and accountable AI operation are design objectives;
proposed governance is not automatically enacted or globally enforceable law.

---

Developed under the founder's direction with AI assistance, including Replit
Agent, in code and research explanations. Earlier AI-assisted overstatements
are acknowledged in the [research record](RESEARCH_STATUS.md).

---

**NexusOS · AGPL-3.0 · https://github.com/nexusosdaily-code/NexusOS**

## Bounded WavelengthScript numerical learning

The repository now includes working, local numerical vectors, fixed-point decimals, integer-unit measurements, bounded perceptron learning and fractional learning, plus fitted feature scaling. These execute real WLS instructions in the pure VM; they are not placeholders or a general AI framework.

- [Numerical vectors](wavelengthscript-numeric-vectors.md)
- [Fixed-point decimals](wavelengthscript-fixed-point.md) and [integer-unit measurements](wavelengthscript-fixed-point-units.md)
- [Learning feasibility](wavelengthscript-learning-feasibility.md) and [fractional learning](wavelengthscript-fractional-learning.md)
- [Fitted feature scaling and completed browser audit](wavelengthscript-feature-scaling.md)
- [Complete website dependency guide](../public/wavelengthscript-dependencies.html)

Native Chromium, Firefox and WebKit audits exercise preprocessing directly, check independent reference outputs and intermediate training parameters, and reject deliberately incorrect programs. Scope remains bounded synthetic experiments, not physical-device certification or large-model capability.
