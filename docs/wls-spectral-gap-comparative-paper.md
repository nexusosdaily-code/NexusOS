# Comparative Analysis of Exact Visible-Spectrum IEEE-754 State-Space Encoding and WavelengthScript Against Prior Work in Floating-Point Packing, Error-Correcting Codes, and Multi-Dimensional Photonics

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25299578.svg)](https://doi.org/10.5281/zenodo.25299578)

> **Follow-Up Paper Now Published (18 December 2026):** [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25362862.svg)](https://doi.org/10.5281/zenodo.25362862)  
> See how this paper's roadmap was engineered into self-verifying WavelengthScript software (`WLS_SPECTRAL_PHYSICS/1`, default-enforced `WLS_SPECTRAL_LANE_CHECK/1`, zero-foreign-dependency `WLS_SPECTRAL_GAP_SELF_VERIFIER/1` on `/wnsp-vm`, zero-copy `Float64Array`/`GF(2^41)` optimization, and negotiated over-the-wire `GF(2^41)` P2P recovery):  
> **[Read the Follow-Up Scientific Paper (`docs/wls-spectral-gap-followup-paper.md`)](./wls-spectral-gap-followup-paper.md)** · **[Zenodo Record `10.5281/zenodo.25362862`](https://doi.org/10.5281/zenodo.25362862)** · **[Scientific Attribution Disclosure](./scientific-attribution-and-prior-art-disclosure.md)**

**Document type:** Technical Preprint / Comparative Engineering Paper (not externally peer-reviewed)  
**Date:** 16 December 2026  
**DOI:** [10.5281/zenodo.25299578](https://doi.org/10.5281/zenodo.25299578)  
**Project:** NexusOS / WavelengthScript (`wnsp.io`)  
**Attribution:** Research direction, optical-computing framing, and architectural priorities by Te Rata Pou (Founder, NexusOS); literature cross-reference, mathematical formalization, reference software layers (`WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, `WLS_SPECTRAL_RESILIENCE/1`, `WLS_SPECTRAL_GAP_TUPLES/1`, `WLS_SPECTRAL_CHANNEL/1`), and comparative manuscript drafted in collaboration with Replit Agent.

---

## Abstract

Software systems that model optical-domain coordinates on classical silicon hardware sit at the intersection of three mature disciplines: IEEE-754 floating-point bit representation, algebraic error-correcting codes, and multi-dimensional photonic multiplexing. Prior work in each discipline—including NaN-boxing and float self-tagging in virtual machines, mantissa covert channels in sensor telemetry, Hamming and Reed-Solomon coding over finite fields, perceptual color-difference spaces (CIELAB), and experimental WDM–OAM–polarisation optical links—has been extensively studied in isolation.

This paper presents a structured comparative cross-reference between those established bodies of research and the five-layer spectral-gap representation implemented in NexusOS and **WavelengthScript** (`WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, `WLS_SPECTRAL_RESILIENCE/1`, `WLS_SPECTRAL_GAP_TUPLES/1`, and `WLS_SPECTRAL_CHANNEL/1`). We distinguish explicitly between inherited mathematical primitives and the architectural synthesis specific to NexusOS: (1) preserving valid, finite, order-preserving visible-spectrum wavelengths in $[380, 780)\text{ nm}$ while reclaiming 51 exact binary64 bits across a uniform $2^{-43}\text{ nm}$ grid, (2) embedding compile-time and runtime orthogonal lane isolation together with Hamming(47,41) single-bit recovery inside each scalar wavelength, (3) aligning systematic $GF(2^{41})$ Reed-Solomon parity symbols and decoupled CIELAB $\Delta E_{00}$ perceptual swatches directly to the 41-bit lane word, (4) extending the uniform 51-bit scalar into exact 59-bit Hilbert mode tuples $(\lambda_0, m, p, \pm\hat{k})$ backed by a zero-import clean-room verifier, and (5) enforcing a three-layer separation between invariant identity, orthogonal temporal framing ($t$), and opt-in physical channel calibration $(T, P, v)$. Finally, we analyze how WavelengthScript differs from conventional programming languages, state honest physical and cryptographic boundaries, and outline concrete future research directions.

---

## 1. Introduction

Conventional programming languages treat binary memory addresses, floating-point numbers, network framing, error recovery, and physical-channel calibration as unrelated abstractions scattered across hardware, operating systems, and application libraries. When software systems attempt to model visible-spectrum addressing (`380–780 nm`) on classical hardware, they commonly quantize symbols into coarse tables (such as 128 bins of $3.125\text{ nm}$), wasting 57 of every 64 bits allocated in an IEEE-754 `binary64` word.

Between 13 and 16 December 2026, NexusOS evolved its spectral-gap encoding from a single bijective 51-bit packing profile (`WLS_SPECTRAL_GAP/1`) into a five-layer software representation and runtime stack integrated directly into **WavelengthScript (`WLS-CORE-GAP/1`)**:

1. **`WLS_SPECTRAL_GAP/1` (Exact 51-bit grid):** $128 \times 2^{44} = 2^{51}$ exact binary64 states inside $[380, 780)\text{ nm}$ at uniform step $2^{-43}\text{ nm}$.
2. **`WLS_SPECTRAL_GAP/2` & `WLS_SPECTRAL_GAP_FRAMES/1` (Orthogonal lanes + zero-copy frames):** 4-bit lane header (16 lanes + 4,096 extended sub-lanes under Lane 15), per-wavelength Hamming(47,41) single-error correction, contiguous `Float64Array` frames, and SHA-256 Merkle anchors.
3. **`WLS_SPECTRAL_RESILIENCE/1` (Human & transport resilience):** Systematic Reed-Solomon over $GF(2^{41})$ (primitive polynomial $x^{41} + x^3 + 1$), perceptually spaced CIELAB $\Delta E_{00} \ge 15$ display swatches decoupled from the 51-bit carrier, and canonical non-rounding text serialization.
4. **`WLS_SPECTRAL_GAP_TUPLES/1` (Multi-coordinate Hilbert tuples + independent proof):** Exact 59-bit fixed-width tuples $(\lambda_0, m, p, \pm\hat{k})$ spanning $2^{51} \times 200 \approx 4.50 \times 10^{17}$ states, paired with golden bijection vectors and a zero-import clean-room verifier.
5. **`WLS_SPECTRAL_CHANNEL/1` (Temporal framing + physical channel calibration):** Orthogonal time-slot framing ($t$ with replay/TTL guard and deskewing) plus opt-in medium calibration $(T, P, v)$ driving closed-loop adaptive Reed-Solomon parity sizing.

To evaluate this architecture rigorously, Section 2 cross-references each layer against established prior work, Section 3 isolates our differentiating innovations, Section 4 compares WavelengthScript to conventional languages, Section 5 states explicit scientific and security boundaries, and Section 6 maps future research directions.

### 1.1 Independent Discovery and Cross-Disciplinary Convergence

Prior researchers explored unused IEEE-754 floating-point bits and multi-dimensional optical spaces long before NexusOS, each starting from a distinct discipline:
- **Gudeman (1993)**, **Pall**, the **SpiderMonkey / JavaScriptCore** teams, and **Melançon, Serrano, and Feeley (2024–2025)** approached unused binary64 bits from **dynamic-language VM optimization** (packing pointers and type tags into `NaN` or frequent float patterns).
- **Carina Heßeling (2022)** approached bounded floating-point intervals from **cybersecurity and covert sensor telemetry** (embedding payload bits inside low mantissa positions of noisy readings).
- **Huang, Willner et al. (2014)** and **Zou, Pang et al. (2022)** approached orthogonal optical axes from **experimental free-space photonics** (multiplexing physical laser beams across WDM, OAM, and polarisation).

NexusOS arrived at the same mathematical intersection independently from a software-language design question asked by founder **Te Rata Pou** while building WavelengthScript: **"what is between the 3.125 nm?"** Examining the unused numeric space between adjacent bins of the 128-bin visible-spectrum table ($380\text{–}780\text{ nm}$) directly exposed the uniform $2^{-43}\text{ nm}$ binary64 grid (`WLS_SPECTRAL_GAP/1`) and motivated its progression into lane-isolated frames, aligned finite-field error correction, exact Hilbert mode tuples, and temporal/channel calibration. That independent lines of work in VM compilers, information hiding, experimental photonics, and wave-native language engineering converge on the same IEEE-754 precision floor and orthogonal coordinate structure underscores the mathematical soundness of the shared foundation while clarifying where NexusOS extends it as software-engineering innovation.

---

## 2. Systematic Cross-Reference Against Prior Research

### 2.1 IEEE-754 Bit Packing: NaN-Boxing and Float Self-Tagging
- **Prior work:** Dynamic language and VM researchers pioneered packing metadata into unused IEEE-754 `binary64` bit patterns. **David Gudeman** (1993) formalized dynamic type-tagging tradeoffs, **Mike Pall** (LuaJIT) and the **Mozilla SpiderMonkey** and **WebKit JavaScriptCore** teams popularized **NaN-boxing** (storing 48–51 bits of pointers and tags inside IEEE-754 quiet-`NaN` bit patterns to avoid heap allocation), and **Olivier Melançon, Manuel Serrano, and Marc Feeley** (2024–2025, OOPSLA 2025 / *Proc. ACM Program. Lang.*) introduced **Float Self-Tagging**, superimposing type tags onto frequent IEEE-754 bit patterns so tagged values and numbers coexist in a single 64-bit machine word.
- **Overlap with NexusOS:** Both approaches exploit unused bit entropy inside an IEEE-754 `binary64` word to carry compact, self-describing typed payloads with zero wrapper-object overhead.
- **Key divergence:** NaN-boxed payloads are **not valid real numbers** (`NaN !== NaN`, undefined ordering, cannot be plotted or manipulated as continuous quantities). Every `WLS_SPECTRAL_GAP/1` and `/2` value is a **valid, finite, totally ordered visible-spectrum wavelength** in $[380, 780)\text{ nm}$ whose coarse bin $\lfloor(\lambda - 380)/3.125\rfloor$ remains backward-compatible with legacy 7-bit CE128 tables. Furthermore, `WLS_SPECTRAL_GAP/2` embeds both **security-domain lane isolation** (e.g., preventing a Financial Receipt frame on Lane 5 from ever entering a Messaging or auto-execution handler) and **per-word Hamming(47,41) error correction** inside the same 51-bit payload.

### 2.2 Mantissa Sub-Interval Encoding: Floating-Point Covert Channels
- **Prior work:** Information-hiding research—notably **Carina Heßeling** (FernUniversität in Hagen, EICC 2022), *Pareto-Optimal Covert Channels in Sensor Data Transmission*—formalized partitioning bounded floating-point intervals and embedding extra payload bits inside the least-significant mantissa bits of numeric readings while minimizing distortion.
- **Overlap with NexusOS:** Both partition a bounded real interval into fine binary64 sub-steps so coarse values appear unchanged while low significand bits carry additional information.
- **Key divergence:** Heßeling's covert-channel formulation targets **steganographic secrecy** inside noisy sensor readings. NexusOS explicitly rejects security-by-obscurity: `WLS_SPECTRAL_GAP` is **open, deterministic, fail-closed on off-grid inputs, and strictly non-cryptographic**. Confidentiality, authenticity, and integrity remain 100% delegated to standard post-quantum cryptography (X-Wing ML-KEM-768 + X25519, AES-256-GCM, ML-DSA-65, and SHA-256).

### 2.3 Multi-Dimensional Optical Multiplexing (WDM × OAM × Polarisation × Direction)
- **Prior work:** Experimental optical physics teams established high-capacity multiplexing across orthogonal photonic degrees of freedom—notably **Hao Huang, Guodong Xie, Yan Yan, Nisar Ahmed, Yongxiong Ren, Yang Yue, Dvora Rogawski, Moshe J. Willner, Baris I. Erkmen, Kevin M. Birnbaum, Samuel J. Dolinar, Martin P. J. Lavery, Miles J. Padgett, Moshe Tur, and Alan E. Willner** (*Optics Letters*, 2014), demonstrating a $100\text{ Tbit/s}$ free-space optical link combining orbital angular momentum (OAM), polarisation, and wavelength-division multiplexing (WDM), and **Kaiheng Zou, Kai Pang, Hao Song, Jintao Fan, Zhe Zhao, Haoqian Song, Runzhou Zhang, Huibin Zhou, Amir Minoofar, Cong Liu, et al.** (*Nature Communications*, 2022), demonstrating high-capacity mid-infrared wavelength- and mode-division multiplexing.
- **Overlap with NexusOS:** Both use the exact same physical degrees of freedom—wavelength ($\lambda$), OAM mode ($m$), polarisation ($p$), and propagation direction ($\pm\hat{k}$)—as orthogonal channel axes, and both must compensate for thermo-optic drift ($T$), stress-induced birefringence ($P$), Doppler shift, and chromatic dispersion ($v, t$).
- **Key divergence:** The teams led by **Huang / Willner (2014)** and **Zou / Pang (2022)** demonstrated **physical laboratory photonics** (lasers, spatial light modulators, optical cavities, photodetectors). NexusOS does **not** claim physical $2^{-43}\text{ nm}$ laser resolution or physical photonic ASIC execution today. Instead, `WLS_SPECTRAL_GAP_TUPLES/1` and `WLS_SPECTRAL_CHANNEL/1` pursue **software engineering innovation**: building a deterministic software coordinate system and calibration layer aligned to those physical axes so software written today speaks the exact coordinate and calibration grammar of future optical links without rewriting application logic.

### 2.4 Algebraic Error-Correcting Codes and Perceptual Color Spaces
- **Prior work:** Single-error-correcting codes (**Richard W. Hamming**, 1950), finite-field polynomial erasure/error codes (**Irving S. Reed and Gustave Solomon**, 1960), and the CIE CIEDE2000 ($\Delta E_{00}$) perceptual color-difference metric (**Gaurav Sharma, Wencheng Wu, and Edul N. Dalal**, 2005) are foundational, standard tools in telecommunications and color science.
- **Overlap with NexusOS:** NexusOS uses standard finite-field arithmetic and exact CIELAB/CIEDE2000 equations without claiming new coding-theory bounds.
- **Key divergence:** Conventional software stacks apply ECC to opaque byte arrays and treat UI colors as decorative styling. NexusOS aligns the Reed-Solomon field **$GF(2^{41})$ directly to the 41-bit payload inside Hamming(47,41)** so every parity symbol is itself a valid, lane-tagged visible wavelength in $[380, 780)\text{ nm}$. Simultaneously, human verification swatches are mapped through a verified $\Delta E_{00} \ge 15$ CIELAB palette **decoupled from the exact 51-bit carrier**, preventing visual confusion between neighboring wavelengths during side-by-side or phone-call encryption-key checks.

### 2.5 Summary Cross-Reference Matrix

| Dimension | Prior Researchers & Work | NexusOS Spectral-Gap Stack | Primary Software-Engineering Differentiation |
|---|---|---|---|
| **Float bit-packing** | **Gudeman (1993)**; **Pall / SpiderMonkey / JSC** (NaN-boxing); **Melançon, Serrano & Feeley (2024–2025)** (Float Self-Tagging) | `WLS_SPECTRAL_GAP/1 & /2` | Valid ordered real wavelengths in $[380,780)\text{ nm}$ + legacy CE128 compatibility + embedded Hamming(47,41). |
| **Mantissa sub-grid** | **Carina Heßeling (2022)** (Sensor mantissa covert channels) | Uniform $2^{-43}\text{ nm}$ sub-grid | Open, bit-exact, fail-closed across the 512 nm ULP boundary; zero security-by-obscurity claims. |
| **Optical multiplexing** | **Huang, Willner et al. (2014)**; **Zou, Pang et al. (2022)** (Physical WDM+OAM+Pol links) | `WLS_SPECTRAL_GAP_TUPLES/1` + `CHANNEL/1` | Deterministic software representation + 3-layer separation of identity, time ($t$), and medium calibration $(T,P,v)$. |
| **Error recovery & UX** | **Hamming (1950)**; **Reed & Solomon (1960)**; **Sharma, Wu & Dalal (2005)** | `WLS_SPECTRAL_RESILIENCE/1` | Native $GF(2^{41})$ wavelength parity symbols + $\Delta E_{00} \ge 15$ decoupled verification swatches + adaptive parity driven by $(T,P,v)$. |
| **Verification** | Same-codebase unit tests | `wls-spectral-gap-clean-verifier.ts` | Zero-import clean-room verifier validating frozen golden bijection vectors independently of the encoder. |

---

## 3. Core Innovations That Differentiate NexusOS

Rather than inventing new laws of physics or claiming superiority over classical coding theory, the contribution of NexusOS is **vertical architectural synthesis** across five tightly coupled properties:

1. **Exactness Across a Binary64 ULP Transition:** Choosing a uniform $2^{-43}\text{ nm}$ step across $[380, 780)\text{ nm}$ avoids variable-width bit branching across the `512 nm` exponent transition ($e=8 \to e=9$) while preserving 51 exact, zero-rounding bits per float.
2. **Domain-Level Security Isolation Inside the Data Word:** Embedding a 4-bit orthogonal lane header (`Key Control`, `Direct Messaging`, `P2P File Sharing`, `Private Calls/Streams`, `Wave Vault`, `Financial Receipts`, `Extended Escape`) enables **compile-time and runtime lane enforcement** inside `WLS-CORE-GAP/1`—turning protocol-boundary violations into immediate fail-closed type errors.
3. **Closed-Loop Physical-to-Coding Coupling (`WLS_SPECTRAL_CHANNEL/1`):** Separating canonical identity $(\lambda_0, m, p, \pm\hat{k})$ from orthogonal timeline ($t$) and physical medium state $(T, P, v)$ allows channel stress (thermal expansion, pressure birefringence, Doppler shift, dispersion skew) to **dynamically expand or contract** $GF(2^{41})$ Reed-Solomon parity overhead while keeping canonical addresses and cryptographic proofs 100% invariant.
4. **Numerical Symmetry Between Forward and Inverse Transforms:** During verification of `WLS_SPECTRAL_CHANNEL/1`, testing revealed that applying thermal/pressure shifts and Doppler scaling in two separate floating-point operations vs. inverting with one combined scale factor introduced a 1-ULP ($2^{-43}\text{ nm}$) drift on exact 51-bit recovery. Unifying the forward and inverse multiplicative factors eliminated that 1-bit drift across all 128 bins and all three modeled media (`vacuum`, `silica`, `silicon`).
5. **Independent Clean-Room Auditability:** Shipping frozen golden bijection vectors alongside a zero-import verifier establishes a clean contract that any external language (Rust, Python, C, WebAssembly, Lean) can independently validate.

---

## 4. How WavelengthScript Differs from Conventional Programming Languages

Most mainstream languages (JavaScript/TypeScript, Python, Go, Rust, C++) are **memory-address and byte-stream centric**: their primitive types (`int`, `float`, `string`, `byte[]`) carry no awareness of communication lanes, spectral addressing, temporal expiry, or physical channel drift. Those concerns are bolted on later via external libraries and conventions.

**WavelengthScript (`WLS-CORE/1` + `WLS-CORE-GAP/1`)** differs in four structural ways:

1. **Wave-Native Syntax and Execution Model:** Programs bind values to channels (`channel x := ...`), iterate across wave sequences (`propagate over waves { ... }`), and resolve deterministic final states (`collapse ...`) inside a bounded, non-Turing-runaway VM designed for verifiable execution.
2. **First-Class Spectral-Gap & Zero-Copy Frame Types:** `SpectralGapValue` and lane-branded `LaneFrame<L>` live in a bounded per-execution handle table backed by contiguous `Float64Array` buffers. Scripts cannot forge lane descriptors, mutate raw backing buffers out-of-bounds, or pass a Messaging frame into a Financial Receipt decoder.
3. **Built-In Resilience and Temporal Hygiene:** Operations such as `spectral_gap.merkle_root`, `spectral_channel.observe`, `spectral_channel.compensate`, `spectral_channel.recommend_parity`, `spectral_channel.adaptive_encode`, `spectral_channel.adaptive_decode`, and `spectral_channel.deskew` are native language primitives—bringing replay protection, TTL validity, out-of-order deskewing, and adaptive FEC directly into the language runtime.
4. **Strict Non-Overlap With Cryptography:** Unlike experimental schemes that conflate custom encodings with encryption, WavelengthScript explicitly forbids treating wavelength encoding as a cipher; all secrecy and signatures remain anchored to audited post-quantum primitives.

---

## 5. Honest Scientific, Engineering, and Security Boundaries

To maintain scientific rigor and external credibility, five boundaries must remain explicit:
- **Software representation, not physical laser resolution:** No physical optical transceiver resolves $2^{-43}\text{ nm}$ sub-steps; the 51-bit grid is an exact IEEE-754 software state space.
- **No free CPU speedup from physics simulation:** Modeling $(T, P, v)$ on silicon CPUs consumes compute rather than creating free bandwidth; it is justified only when driving real software behavior (adaptive parity, deskewing, hardware calibration).
- **Encoding $\neq$ Cryptography:** Spectral-gap frames, Hamming(47,41), Reed-Solomon, and $(T, P, v, t)$ envelopes provide zero confidentiality or authentication on their own.
- **No sensor-free physical proof:** Software-supplied $(T, P, v, t)$ values do not prove physical location, temperature, or velocity unless bound to trusted hardware sensors.
- **Not externally peer-reviewed:** This manuscript documents verified in-repository engineering and mathematical proofs; independent external review remains future work.

---

## 6. Future Research and Innovation Roadmap

Building on the frozen foundation now verified in NexusOS, six high-leverage research directions stand out:

1. **Machine-Checked Formal Proof (Lean 4 / Coq / Z3):** Translate the hand-checked bijection proof of Theorem 1 (`WLS_SPECTRAL_GAP/1`), the 59-bit Hilbert tuple bijection (`WLS_SPECTRAL_GAP_TUPLES/1`), and the forward/inverse numerical error bound of `WLS_SPECTRAL_CHANNEL/1` into a machine-checked IEEE-754 formal proof (extending libraries such as `IEEEBitEncoding.lean`).
2. **Multi-Language Clean-Room Verifiers (Rust / WebAssembly / Python):** Compile the zero-import verifier to WebAssembly and native Rust/Python packages so browsers, mobile apps, and independent auditors can verify `.wlsproof` and spectral-gap frames with zero TypeScript dependency.
3. **SIMD / WebAssembly Zero-Copy Pipelines:** Because `LaneFrame<L>` and `HilbertTupleFrame` already sit in 8-byte-aligned `Float64Array` buffers, vectorizing Hamming(47,41) syndrome checks, $GF(2^{41})$ Reed-Solomon decoding, and Merkle hashing in WebAssembly SIMD can accelerate high-throughput P2P file-chunk verification on affordable mobile devices.
4. **Live Telemetry-Driven Adaptive FEC for WebRTC & P2P Sharing:** Bind `WLS_SPECTRAL_CHANNEL/1`'s stress score directly to real WebRTC packet-loss, RTT jitter, and TURN-relay metrics so NexusOS P2P file transfers and Wave Vault syncs automatically expand or contract parity overhead on real mobile and cross-network links.
5. **Typed WavelengthScript Static Compiler & Bytecode Verification:** Promote lane brands (`LaneFrame<1>` vs `LaneFrame<5>`) from runtime handle checks into a static type-checking pass in the WavelengthScript compiler, rejecting cross-lane programs before a single VM instruction executes.
6. **Hardware-in-the-Loop Optical Calibration Bridge:** When physical WDM/spectrometer hardware or silicon-photonic testbeds are connected to the Hardware Lab, feed real measured $(\lambda_{\text{obs}}, T, P)$ readings into `compensateChannelDrift` to benchmark real thermo-optic and stress-optic calibration accuracy against the canonical 4-axis tuple grid.

---

## 7. References

1. IEEE Standards Association, *IEEE Standard for Floating-Point Arithmetic (IEEE 754-2019)*, 2019.
2. D. Gudeman, *Representing Type Information in Dynamically Typed Languages*, Technical Report TR 93-27, Department of Computer Science, University of Arizona, 1993.
3. M. Pall (LuaJIT) and the Mozilla SpiderMonkey / WebKit JavaScriptCore teams, **NaN-boxing** value representations in 64-bit IEEE-754 virtual machines.
4. O. Melançon, M. Serrano, and M. Feeley, *Float Self-Tagging*, OOPSLA 2025 / *Proceedings of the ACM on Programming Languages* (`arXiv:2411.16544`, `doi:10.1145/3763108`), 2024–2025.
5. C. Heßeling, *Pareto-Optimal Covert Channels in Sensor Data Transmission*, Proceedings of the 2022 European Interdisciplinary Cybersecurity Conference (EICC 2022), ACM (`doi:10.1145/3528580.3532844`), 2022.
6. H. Huang, G. Xie, Y. Yan, N. Ahmed, Y. Ren, Y. Yue, D. Rogawski, M. J. Willner, B. I. Erkmen, K. M. Birnbaum, S. J. Dolinar, M. P. J. Lavery, M. J. Padgett, M. Tur, and A. E. Willner, *100 Tbit/s free-space data link enabled by three-dimensional multiplexing of orbital angular momentum, polarization, and wavelength*, *Optics Letters*, Vol. 39, No. 2, pp. 197–200, 2014.
7. K. Zou, K. Pang, H. Song, J. Fan, Z. Zhao, H. Song, R. Zhang, H. Zhou, A. Minoofar, C. Liu, et al., *High-capacity free-space optical communications using wavelength- and mode-division-multiplexing in the mid-infrared region*, *Nature Communications*, Vol. 13, Article 7662 (`doi:10.1038/s41467-022-35327-w`), 2022.
8. R. W. Hamming, *Error Detecting and Error Correcting Codes*, *Bell System Technical Journal*, Vol. 29, No. 2, pp. 147–160, 1950.
9. I. S. Reed and G. Solomon, *Polynomial Codes Over Certain Finite Fields*, *Journal of the Society for Industrial and Applied Mathematics*, Vol. 8, No. 2, pp. 300–304, 1960.
10. G. Sharma, W. Wu, and E. N. Dalal, *The CIEDE2000 Color-Difference Formula: Implementation Notes, Supplementary Test Data, and Mathematical Observations*, *Color Research & Application*, Vol. 30, No. 1, pp. 21–30, 2005.
11. NIST, *FIPS 203 (ML-KEM)*, *FIPS 204 (ML-DSA)*, and *FIPS 180-4 (SHA-256)*.
12. NexusOS Technical Preprint, *Exact 51-Dimensional Spectral-Gap State-Space Encoding in IEEE-754 Binary64 (`WLS_SPECTRAL_GAP/1`)*, `docs/wls-spectral-gap-v1-paper.md`, 13 December 2026.
13. NexusOS Open Specification, *Exact Multi-Coordinate Hilbert Tuples (`WLS_SPECTRAL_GAP_TUPLES/1`)*, `docs/wls-spectral-gap-tuples-spec.md`, 16 December 2026.

---

## 8. Follow-Up Engineering Realization (18 December 2026)

Four of the six future developments proposed in Section 6 above—alongside our derived spectral physics layer (`WLS_SPECTRAL_PHYSICS/1` with `Q51` hypercube geometry and lossless `±40` Planck octave scaling)—have now been engineered and verified inside WavelengthScript (`WLS-CORE-GAP/1`) and NexusOS:

1. **Default-enforced compile-time lane checking (`WLS_SPECTRAL_LANE_CHECK/1`):** Rejects cross-lane protocol violations before a single VM instruction executes.
2. **WLS-native self-verification (`WLS_SPECTRAL_GAP_SELF_VERIFIER/1`):** Written natively in WavelengthScript with **zero foreign-language dependencies**, covering all 256 bin boundaries, `512 nm` ULP transitions, 59-bit/9-byte Hilbert tuples, `WLSHT001` frames, SHA-256 anchors, Merkle roots, and fail-closed corruption vectors—now runnable in one click on `/wnsp-vm`.
3. **Zero-copy `Float64Array` frame & `GF(2^41)` Reed-Solomon optimization:** Implemented in pure WLS-compatible TypeScript with zero WebAssembly/Rust dependencies.
4. **Negotiated over-the-wire `GF(2^41)` Reed-Solomon P2P recovery:** Driven by live `RTCPeerConnection.getStats()` telemetry with dynamic `RTCDataChannel` backpressure pacing and legacy `16 KiB` fallback.

For the full scientist-by-scientist innovation lineage, complete roadmap realization audit, and 138-test verification record, see our published Zenodo follow-up preprint:
- **[Follow-Up Scientific & Engineering Paper — Zenodo DOI `10.5281/zenodo.25362862`](https://doi.org/10.5281/zenodo.25362862)** ([in-repo copy](./wls-spectral-gap-followup-paper.md))
- **[Scientific Attribution & Prior Art Disclosure (`docs/scientific-attribution-and-prior-art-disclosure.md`)](./scientific-attribution-and-prior-art-disclosure.md)**
