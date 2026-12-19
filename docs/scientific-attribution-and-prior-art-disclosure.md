# Scientific Attribution, Prior Art Integration & Software-Engineering Disclosure

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25299578.svg)](https://doi.org/10.5281/zenodo.25299578) [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25362862.svg)](https://doi.org/10.5281/zenodo.25362862)

**Document type:** Public Transparency & Attribution Disclosure (Engineering Record)  
**Date:** 17 December 2026  
**Project:** NexusOS / WavelengthScript (`https://wnsp.io`)  
**Related Preprints:** Zenodo DOI [10.5281/zenodo.25299578](https://doi.org/10.5281/zenodo.25299578) (`docs/wls-spectral-gap-comparative-paper.md`) & Follow-Up Zenodo DOI [10.5281/zenodo.25362862](https://doi.org/10.5281/zenodo.25362862) (`docs/wls-spectral-gap-followup-paper.md`)  
**Governance & Evidence Alignment:** Consistent with `docs/RESEARCH_STATUS.md`, `docs/WAVELENGTHSCRIPT_POSITIONING.md`, `docs/p2p-file-exchange.md`, and **[`docs/prior-art-q51-engineering-bridge.md`](docs/prior-art-q51-engineering-bridge.md)** (21 reinstituted Q51 software-engineering prior arts).

---

## 1. Purpose and Commitment to Honesty

NexusOS and WavelengthScript (`WLS-CORE-GAP/1`) stand on the shoulders of generations of physicists, mathematicians, computer scientists, cryptographers, and optical-communications engineers. This disclosure documents, in one transparent place:

1. **Every scientist, mathematician, and research group** whose established laws, mathematical tools, standards, or experimental findings we integrated into our software;
2. **How our software engineering combines those foundations** into working capabilities inside our existing applications (messaging, P2P file sharing, Wave Vault, and WavelengthScript); and
3. **Explicit scientific, cryptographic, and hardware boundaries** — separating established science and verified software behavior from unverified hypotheses, historical inspirations, and future hardware goals.

We do **not** claim to have invented the underlying physical laws, finite-field error-correcting codes, floating-point standards, post-quantum cryptographic algorithms, or physical laboratory optical links listed below. Our contribution is **software-engineering synthesis**: uniting these established disciplines into a deterministic, auditable, wavelength-addressed software architecture on conventional computers today.

---

## 2. Attribution and Accountability Within NexusOS

- **Founder direction & design philosophy:** Te Rata Pou (Founder, NexusOS) established the human-language-to-spectrum framing, the WavelengthScript design question (*"what is between the 3.125 nm?"*), the focus on advancing core user-facing applications (messaging, video calling, livestream, P2P file sharing), and the standing requirement for transparent scientific credit and pre-publish verification.
- **Software engineering & documentation collaboration:** Reference TypeScript/Python implementations, test suites, literature cross-references, and technical disclosures were developed in collaboration with Replit Agent.
- **Accountability:** Historical assistant-generated overstatements (such as earlier claims conflating software wavelength encoding with physical hardware execution or cryptographic secrecy) are explicitly corrected in `docs/RESEARCH_STATUS.md` and `docs/HARDWARE_EVIDENCE.md`. Numbered historical prior-art disclosures are preserved as dated project records without being rewritten into claims of independent scientific validation or granted patents.

---

## 3. Credited Scientists, Mathematicians, and Prior Researchers

### 3.1 Classical & Quantum Physics Foundations (Software-Modeled Equations)

| Scientist / Researcher | Established Contribution | How NexusOS Integrates It in Software | Explicit Boundary |
|---|---|---|---|
| **James Clerk Maxwell** (1865) | Classical electromagnetic wave theory and wave relation $f = c / \lambda$. | Deterministic frequency derivation from visible-spectrum wavelengths (`380–780 nm`) in `shared/wnsp-model.ts` and `shared/wls-spectral-physics.ts`. | Software calculation on silicon CPUs; does not generate physical optical carriers. |
| **Max Planck** (1900) | Energy quantization $E = h f$, reduced constant $\hbar = h/(2\pi)$, and natural Planck scales ($\ell_P, m_P$). | Deterministic photon energy calculations, Planck-length tick indexing, and lossless power-of-two octave scaling (`WLS_SPECTRAL_PHYSICS/1`). | Derived software accounting metrics; no claim of physical Planck-length or $2^{-43}\text{ nm}$ hardware resolution. |
| **Albert Einstein** (1905) | Special relativity and mass–energy equivalence $E = m c^2$. | Relativistic energy-equivalent mass $\Lambda = E / c^2 = h / (c \lambda)$ and normalized unit-mass ratios in `shared/wls-spectral-physics.ts`. | Photons have **zero rest mass ($m_0 = 0$)**; $\Lambda$ is strictly energy-equivalent mass ($E/c^2$), not rest mass. |
| **Claude E. Shannon** (1948) | Mathematical theory of communication, information entropy, and channel capacity. | Information-theoretic framing for bit capacity (`51 bits` per wavelength, `59 bits` per Hilbert tuple) and adaptive channel stress/parity sizing. | Does not claim to exceed Shannon channel capacity bounds. |
| **Nikola Tesla** | Historical engineering inspiration in electrical resonance and coil systems. | Referenced in the project's origin lineage and educational materials. | Electrical coil experiments are **not** experimental proof of photonic computing, optical-mode isolation, or propulsion. |
| **Walter Russell** | Historical 8-tone octave harmonic conceptual framework. | Used strictly as a symmetric 8-tone × 16-bin (`128`-bin) software indexing convention (`russellHarmonic` in `shared/wls-spectral-physics.ts`). | **Historical conceptual inspiration only** — explicitly not an experimentally established cosmology or physical law. |
| **Nikolai Bogoliubov** (1947/1958), **Roy J. Glauber**, **Carlton M. Caves**, and quantum-optics pioneers | Coherent states, squeezed states, and Bogoliubov canonical transformations. | Educational/mathematical visualization pages (Acts 17–20) and documented R&D framing. | Software simulations and mathematical disclosures only; not physical quantum-optical hardware execution. |

### 3.2 IEEE-754 Floating-Point Representation & Bit-Packing Prior Art

| Scientist / Researcher | Established Contribution | How NexusOS Integrates & Differentiates It |
|---|---|---|
| **William Kahan** & the **IEEE 754 Working Group** (IEEE 754-1985 / 2019) | Standardized `binary64` floating-point format (1 sign, 11 exponent, 52 significand bits). | `WLS_SPECTRAL_GAP/1` operates strictly inside valid, finite, totally ordered `binary64` numbers in $[380, 780)\text{ nm}$ using a uniform $2^{-43}\text{ nm}$ step across the `512 nm` ULP boundary. |
| **David Gudeman** (1993) | *Representing Type Information in Dynamically Typed Languages* (TR 93-27) — formalization of dynamic value tagging. | Informed our comparison of tagged 64-bit value layouts while keeping every `WLS_SPECTRAL_GAP` value a valid real wavelength rather than a tagged pointer. |
| **Mike Pall** (LuaJIT), **Mozilla SpiderMonkey**, and **WebKit JavaScriptCore** teams | Popularization of **NaN-boxing** (packing 48–51 payload bits into quiet-`NaN` bit patterns). | NexusOS explicitly diverges from `NaN`-boxing: every packed value remains a finite, ordered visible wavelength backward-compatible with legacy 7-bit CE128 tables. |
| **Olivier Melançon, Manuel Serrano & Marc Feeley** (2024–2025, OOPSLA 2025) | **Float Self-Tagging** (`doi:10.1145/3763108`) — superimposing type tags onto frequent IEEE-754 bit patterns. | Cross-referenced in our comparative preprint; NexusOS combines valid finite-float packing with 4-bit security-domain lane headers and per-word Hamming(47,41). |
| **Carina Heßeling** (FernUniversität in Hagen, EICC 2022) | *Pareto-Optimal Covert Channels in Sensor Data Transmission* (`doi:10.1145/3528580.3532844`) — sub-interval mantissa encoding. | Explicitly credited for bounded-interval mantissa partitioning; NexusOS **rejects** steganography and covert secrecy in favor of an open, deterministic, fail-closed grid strictly separated from cryptography. |

### 3.3 Algebraic Error-Correcting Codes & Color Science

| Scientist / Researcher | Established Contribution | How NexusOS Integrates & Differentiates It |
|---|---|---|
| **Évariste Galois** (1830s) | Finite-field algebra ($GF(p^n)$). | Algebraic foundation for our binary extension field $GF(2^{41})$ (primitive polynomial $x^{41} + x^3 + 1$). |
| **Richard W. Hamming** (1950) | *Error Detecting and Error Correcting Codes* (*Bell System Technical Journal*) — single-error-correcting Hamming codes. | Embedded directly as `Hamming(47,41)` inside each 51-bit wavelength word (`4` lane bits + `41` payload bits + `6` parity bits) in `shared/wls-spectral-gap-v2.ts`. |
| **Irving S. Reed & Gustave Solomon** (1960) | *Polynomial Codes Over Certain Finite Fields* (*J. SIAM*) — systematic polynomial erasure and error-correcting codes. | Aligned directly over $GF(2^{41})$ to the 41-bit lane word (`shared/wls-spectral-resilience.ts`) so parity symbols are themselves valid lane-tagged visible wavelengths; parity budget adapts dynamically to live WebRTC link telemetry (`shared/p2p-adaptive-telemetry.ts`). |
| **Gaurav Sharma, Wencheng Wu & Edul N. Dalal** (2005) & **CIE** | *The CIEDE2000 Color-Difference Formula* (*Color Research & Application*). | Used to enforce $\Delta E_{00} \ge 15$ perceptual separation on human verification swatches (`shared/wls-spectral-swatches.ts`), strictly decoupled from the exact 51-bit carrier. |

### 3.4 Multi-Dimensional Optical Multiplexing (Physical Photonics Prior Art)

| Researchers | Established Contribution | How NexusOS Integrates & Differentiates It |
|---|---|---|
| **Hao Huang, Guodong Xie, Yan Yan, Nisar Ahmed, Yongxiong Ren, Yang Yue, Dvora Rogawski, Moshe J. Willner, Baris I. Erkmen, Kevin M. Birnbaum, Samuel J. Dolinar, Martin P. J. Lavery, Miles J. Padgett, Moshe Tur & Alan E. Willner** (*Optics Letters*, 2014) | Demonstrated a $100\text{ Tbit/s}$ physical free-space optical link multiplexing WDM, orbital angular momentum (OAM), and polarisation. | Credited as foundational physical-layer photonics prior art. NexusOS models those exact orthogonal degrees of freedom $(\lambda_0, m, p, \pm\hat{k})$ as deterministic 59-bit software coordinates (`WLS_SPECTRAL_GAP_TUPLES/1`) without claiming physical laser execution. |
| **Kaiheng Zou, Kai Pang, Hao Song, Jintao Fan, Zhe Zhao, Haoqian Song, Runzhou Zhang, Huibin Zhou, Amir Minoofar, Cong Liu et al.** (*Nature Communications*, 2022) | Demonstrated high-capacity mid-infrared wavelength- and mode-division optical multiplexing (`doi:10.1038/s41467-022-35327-w`). | Credited as physical mid-IR multiplexing prior art; informs our software medium-calibration grammar $(T, P, v, t)$ in `WLS_SPECTRAL_CHANNEL/1`. |

### 3.5 Cryptography, Integrity & Real-Time Networking Standards (Never Replaced by Spectral Encoding)

| Scientists / Standards Bodies | Established Contribution | Role in NexusOS |
|---|---|---|
| **Joppe Bos, Léo Ducas, Eike Kiltz, Tancrède Lepoint, Vadim Lyubashevsky, John M. Schanck, Peter Schwabe, Gregor Seiler, Damien Stehlé** & **NIST (FIPS 203)** | ML-KEM (CRYSTALS-Kyber) post-quantum key encapsulation. | Post-quantum confidentiality inside `WLS_PQ_ENVELOPE/1` and `/2` (`shared/wls-pq-envelope.ts`, `shared/wls-pq-envelope-v2.ts`). |
| **Léo Ducas, Eike Kiltz, Tancrède Lepoint, Vadim Lyubashevsky, Peter Schwabe, Gregor Seiler, Damien Stehlé** & **NIST (FIPS 204)** | ML-DSA (CRYSTALS-Dilithium) post-quantum digital signatures. | Document and receipt signing (`ML-DSA-65`) across NexusOS and `.wlsproof` files. |
| **Daniel J. Bernstein** (X25519) & **Manuel Barbosa, Deirdre Connolly, João Diogo Duarte, Aaron Kaiser, Peter Schwabe, Karolin Varner, Bas Westerbaan** (X-Wing) | Hybrid post-quantum + classical KEM (`X-Wing = ML-KEM-768 + X25519`). | Hybrid key encapsulation in `WLS_PQ_ENVELOPE/2`. |
| **Joan Daemen & Vincent Rijmen** (AES), **David McGrew & John Viega** (GCM), **NIST (FIPS 180-4 SHA-256)**, **Hugo Krawczyk** (HKDF, RFC 5869), **Ralph Merkle** (Merkle Trees, 1979) | Authenticated symmetric encryption, cryptographic hashing, key derivation, and Merkle inclusion proofs. | All confidentiality, key derivation, file chunk integrity, and `LaneFrame` Merkle anchors remain 100% anchored to these audited standards. |
| **W3C WebRTC Working Group** & **IETF ICE / TURN Working Groups** (RFC 8445, RFC 8656) | Browser peer-to-peer `RTCDataChannel`, `RTCPeerConnection.getStats()`, ICE, and TURN relay specifications. | Transport substrate for NexusOS P2P file sharing and live telemetry-driven adaptive parity & backpressure pacing. |

---

## 4. Prior Art Integrated by Software Engineering to Innovate Our Systems

Building transparently on the credited foundations above, our three-step engineering progression integrated these primitives into verified, working software capabilities inside NexusOS and WavelengthScript:

### Step 1 — Derived Spectral Physics (`WLS_SPECTRAL_PHYSICS/1`) & Independent Python Clean-Room Verifier
- **Software modules:** `shared/wls-spectral-physics.ts`, `shared/wls-spectral-gap-runtime.ts`, `scripts/verify_spectral_gap_cleanroom.py`.
- **What we innovated:** Exposed four native WavelengthScript builtins (`spectral_gap.physics`, `spectral_gap.scale_octave`, `spectral_gap.unscale_octave`, `spectral_gap.frame_physics`) computing Maxwell/Planck/Einstein derived metrics, lossless power-of-two octave scaling (`±40` octaves), exact integer quantum weights, and Russell-inspired 8-tone harmonic positions without mutating the frozen 51-bit wire grid. Added a zero-dependency Python 3 clean-room verifier (`scripts/verify_spectral_gap_cleanroom.py`) that independently checks all 256 bin boundaries, 7 transitions across the `512 nm` ULP boundary, 38 Hilbert tuples, 4 `WLSHT001` frames, and 17 negative rejection vectors with zero TypeScript code shared.

### Step 2 — Live WebRTC Telemetry-Driven Adaptive `GF(2^41)` Parity & Dynamic Backpressure Pacing
- **Software modules:** `shared/p2p-adaptive-telemetry-core.ts`, `shared/p2p-adaptive-telemetry.ts`, `artifacts/nexusos/src/lib/p2p-file-transfer.ts`, `artifacts/nexusos/src/components/p2p-file-exchange.tsx`.
- **What we innovated:** Connected live `RTCPeerConnection.getStats()` telemetry (packet loss, RTT, jitter, and direct vs. TURN-relay route) directly into our Layer 3/5 `WLS_SPECTRAL_CHANNEL/1` adaptive `GF(2^41)` Reed-Solomon parity recommender and dynamic `RTCDataChannel` backpressure thresholds (`64/32/16 KiB` low-water; `256/128/64 KiB` high-water). Preserves the frozen `16 KiB` wire chunk size, `WLS_PQ_ENVELOPE/1` & `/2` encryption formats, and strict 35 KB gzip entry-bundle budget.

### Step 3 — Compile-Time Static Lane-Brand Type Checking (`WLS_SPECTRAL_LANE_CHECK/1`)
- **Software modules:** `shared/wls-spectral-lane-typecheck.ts`, `shared/wls-spectral-gap-runtime.ts`.
- **What we innovated:** Promoted orthogonal lane isolation (`LaneFrame<1>` Direct Messaging, `LaneFrame<2>` P2P File Sharing, `LaneFrame<3>` Private Calls/Streams, `LaneFrame<4>` Wave Vault, `LaneFrame<5>` Financial Receipts) from runtime handle checks into a static compiler pass over `WLS-CORE-GAP/1`. Cross-lane decodes, cross-lane comparisons, reserved lanes (`6..14`), non-text lanes (`0`, `15`), and branch-ambiguous lane reassignments are rejected at compile time with `SpectralLaneTypeError` **before a single VM instruction executes**, while keeping runtime fail-closed checks intact for defense-in-depth and leaving the SHA-256-pinned `WLS-CORE/1` parser and runtime untouched.

### Step 4 — WLS-Native Spectral-Gap Self-Verifier (`WLS_SPECTRAL_GAP_SELF_VERIFIER/1`)
- **Software modules:** `shared/wls-spectral-gap-self-verifier.ts`, `shared/wls-spectral-gap-runtime.ts`, `server/wls-spectral-gap-self-verifier.test.ts`.
- **What we innovated:** Authored a canonical self-verifying program written natively in WavelengthScript (`WLS-CORE-GAP/1`) and executed under strict compile-time lane checking (`WLS_SPECTRAL_LANE_CHECK/1`). Directly inside WavelengthScript — with **zero** Python, Rust, WebAssembly, or other foreign-language runtimes or dependencies — the self-verifier validates 51-bit IEEE-754 grid packing across all 256 bin boundaries, all 7 transitions across the `512 nm` ULP exponent boundary (`e=8 → e=9`), all 38 Hilbert-tuple wavelengths, all 4 `WLSHT001` frame wavelengths, deterministic SHA-256 frame anchors and multi-frame Merkle roots, compile-time and runtime lane isolation, and fail-closed rejection of every negative off-grid, guard-band, out-of-range, and non-finite IEEE-754 vector in 100% agreement with the zero-import clean-room verifier.

---

### Reinstituted Future Work — All 21 Previously Theoretical Prior Arts on `Q51`
- **Public Engineering Bridge:** [`docs/prior-art-q51-engineering-bridge.md`](docs/prior-art-q51-engineering-bridge.md)
- **What is disclosed:** With our deterministic `Q51` hypercube (`WLS-CORE-GAP/1`, `WLS_SPECTRAL_PHYSICS/1`, `WLS_SPECTRAL_LANE_CHECK/1`, `GF(2^41)` Reed-Solomon, and `WLS_KEY_TRANSPARENCY/1`) now built and verified, all 21 prior-art claims previously classified as theoretical-only (`#2, #3, #9, #11, #12, #14, #18, #26–#39`) have been cross-referenced into concrete, pure-WLS/TypeScript classical software algorithms (zero foreign languages, frozen assets untouched, and audited cryptography 100% intact).

---

## 5. Honest Evidence Boundaries (What This Disclosure Does Not Claim)

1. **Software engineering, not physical optical hardware:** All wavelength, octave, Hilbert-tuple, and channel-calibration operations run as deterministic IEEE-754 software on conventional silicon CPUs. Physical lasers do not resolve $2^{-43}\text{ nm}$ sub-steps.
2. **Encoding is not cryptography:** `WLS_SPECTRAL_GAP`, `Hamming(47,41)`, `GF(2^41)` Reed-Solomon, static lane checking, and `(T, P, v, t)` channel calibration provide **zero** confidentiality or sender authentication. Real security remains 100% delegated to X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.
3. **Not external peer review or patent grant:** Both this disclosure and the archived Zenodo preprint (`10.5281/zenodo.25299578`) document verified in-repository software engineering and mathematical checks; they do not represent external peer review, granted patents, or independent hardware validation.
4. **No new standalone application:** All four steps strictly advance our existing NexusOS applications (WavelengthScript runtime, P2P file sharing, messaging, and Wave Vault) in keeping with our standing product focus.
5. **WLS-only boundary inside WavelengthScript:** WavelengthScript itself (`WLS-CORE/1` and `WLS-CORE-GAP/1`) remains strictly WLS-only with zero Python, Rust, WebAssembly, or other foreign-language runtimes or dependencies.
